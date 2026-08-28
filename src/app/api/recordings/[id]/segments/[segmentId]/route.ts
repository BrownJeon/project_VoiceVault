/**
 * PATCH /api/recordings/[id]/segments/[segmentId] — 전사 세그먼트 정정(task-015 IMP-002).
 *
 * **수정 범위는 v1에서 `text`와 `speakerId` 둘뿐이다**(analyst §3). `seq`/`startSec`/`endSec`
 * 수정과 분할·병합·삭제·추가를 전부 막는 이유는 UI 편의가 아니라 데이터 정합성이다 —
 * Ask KB 청크의 경계는 `(seq, startSec, endSec)`에만 의존하고 텍스트 내용에는 전혀 의존하지
 * 않으므로(`kbChunk.ts` `groupSegmentsIntoWindows`), 텍스트·화자만 고치는 한 청크 수·경계·
 * point ID(`makeKbPointId(recording, id, chunkIndex)`)가 모두 불변이라 **삭제 없는 순수
 * 재업서트만으로** KB가 최신 상태로 수렴한다. 시각을 고치거나 세그먼트 개수를 바꾸면 그
 * 전제가 깨져 orphan point 정리가 필요해지는데, 그 정리 경로(Qdrant point 실삭제)는 아직
 * 실환경 검증이 끝나지 않은 이월 항목이다(task-008). 같은 이유로 재생 동기화 앵커
 * (`#t-<floor(startSec)>`, `TranscriptViewer`)도 불변으로 유지된다.
 *
 * **파생물 정책**(analyst §2): `Transcript.fullText`는 같은 트랜잭션에서 동기 재계산(검색
 * 정합성 직결, 비용 0), vault 노트·KB 청크는 커밋 후 fire-and-forget 재생성, **Analysis·
 * MindMap은 자동 재실행하지 않는다** — LLM 호출은 과금 대상이고 수 초~수십 초가 걸려서,
 * 오타 하나에 분석이 통째로 다시 도는 것은 비용·시간·"결과가 멋대로 바뀜" 3중으로 사용자
 * 기대에 어긋난다. 대신 `Transcript.contentVersion`을 +1 해 기존 분석이 stale로 판정되게
 * 하고(`lib/recordings/staleness.ts`), 재분석 여부는 사용자가 배지를 보고 직접 고른다.
 */
import { NextResponse } from 'next/server'
import type { NextRequest } from 'next/server'
import { auth } from '@/lib/auth'
import { prisma } from '@/lib/db'
import { buildFullText } from '@/lib/whisper/alignSpeakers'
import { resolveRowScaledTxTimeoutMs, TX_MAX_WAIT_MS } from '@/lib/txBudget'
import { regenerateRecordingDerivatives } from '@/lib/recordings/derivatives'

export const dynamic = 'force-dynamic'

/** `TranscriptSegment.text`는 `@db.Text`(65,535 **바이트** — 한글 UTF-8 3바이트 기준 약
 *  21,800자)라 상한 없이 받으면 strict MySQL에서 500이 난다(task-011 [MEDIUM] 항목5 전례).
 *  세그먼트 하나는 원래 한 발화 단위라 5,000자면 정정 용도로 충분하고도 남는다. */
const MAX_SEGMENT_TEXT_CHARS = 5_000

/** 수정 요청에 실려 오면 곧바로 400으로 거부하는 필드(§3 "불허" 조작) — 조용히 무시하면
 *  사용자는 시각을 고쳤다고 착각한 채 반영되지 않은 결과를 보게 된다. */
const FORBIDDEN_FIELDS = ['seq', 'startSec', 'endSec', 'id', 'transcriptId'] as const

/**
 * 세그먼트 수정을 허용하는 녹음 상태.
 *
 * ⚠️ **이 집합은 설계 문서와 글자 그대로 일치하지 않는다 — 되돌리기 전에 이 주석을 읽을 것.**
 * task-015 analyst 설계의 §4-2는 게이트를 "`status ∈ {TRANSCRIBED, ANALYZED}`가 아니면 409"로
 * 적었지만, 같은 문서 §4-3은 "분석 실행 중 수정은 차단하지 않는다(`status === 'ANALYZING'`이면
 * UI 안내만)"고 명시한다. 두 조항을 동시에 구현할 수 없어, **제3의 근거인 AC-10**으로 재정했다 —
 * AC-10이 409 대상으로 열거한 것은 `TRANSCRIBING`/`UPLOADED`/`progressPct<100`뿐이고 `ANALYZING`은
 * 없다. 즉 §4-2의 열거가 오기(誤記)이고 §4-3+AC-10이 실제 의도라는 결론이다(Leader 승인,
 * 2026-08-27 — task-015 "Developer 진행 기록 — IMP-002/002b" 및 Analyst §4-2 정정 주석 참조).
 *
 *  - `UPLOADED`/`TRANSCRIBING`: 파이프라인이 세그먼트를 쓰는 중이라 경합 금지(§4-2·AC-10).
 *  - `FAILED`: 전사가 완결되지 않았다 — 고칠 대상 자체가 신뢰할 수 없는 중간 산출물이라
 *    보수적으로 막는다(두 문서 모두 언급이 없어 developer가 정하고 Leader가 승인한 부분).
 *  - `ANALYZING`: **허용한다**(§4-3). 분석 라우트는 시작 시점에 세그먼트를 이미 메모리로
 *    읽었고 그때의 `contentVersion`을 스탬프하므로, 도중에 수정이 커밋되면 완료된 분석이
 *    정의상 stale로 판정된다 — 락으로 막지 않아도 정합성이 성립한다.
 */
const EDITABLE_STATUSES = new Set(['TRANSCRIBED', 'ANALYZING', 'ANALYZED'])

function bad(error: string, status = 400) {
  return NextResponse.json({ ok: false, error }, { status })
}

export async function PATCH(
  req: NextRequest,
  { params }: { params: Promise<{ id: string; segmentId: string }> },
) {
  const session = await auth()
  if (!session) return NextResponse.json({ ok: false, error: 'unauthorized' }, { status: 401 })

  const { id, segmentId } = await params
  const body = (await req.json().catch(() => ({}))) as Record<string, unknown>

  for (const field of FORBIDDEN_FIELDS) {
    if (field in body) return bad(`${field}은(는) 수정할 수 없습니다`)
  }

  const hasText = 'text' in body
  const hasSpeaker = 'speakerId' in body
  if (!hasText && !hasSpeaker) return bad('수정할 내용이 없습니다')

  // 소유권: 세그먼트 id 하나만 믿지 않고 recording을 userId로 스코프해 먼저 확정한다
  // (`transcript → recording.userId` 체인). 타 사용자 소유든 존재하지 않는 id든 응답은
  // 똑같이 404라 id 존재 여부조차 흘리지 않는다(DELETE 핸들러와 같은 관례).
  const recording = await prisma.recording.findFirst({
    where: { id, userId: session.user.id },
    select: {
      id: true,
      status: true,
      // `_count`는 아래 트랜잭션 **예산 산정용**이다(task-020). 같은 조회에 얹으므로
      // 추가 왕복이 없고, 예산 크기 결정에만 쓰이므로 트랜잭션 밖의 근사값이어도 무해하다.
      transcript: { select: { id: true, progressPct: true, _count: { select: { segments: true } } } },
      speakers: { select: { id: true } },
    },
  })
  if (!recording) return NextResponse.json({ ok: false, error: 'not found' }, { status: 404 })

  if (!recording.transcript) return bad('전사가 아직 완료되지 않았습니다', 409)
  if (!EDITABLE_STATUSES.has(recording.status)) return bad('전사가 아직 완료되지 않았습니다', 409)
  if (recording.transcript.progressPct !== 100) return bad('전사가 아직 완료되지 않았습니다', 409)

  const data: { text?: string; speakerId?: string | null; editedAt: Date } = { editedAt: new Date() }

  if (hasText) {
    if (typeof body.text !== 'string') return bad('text는 문자열이어야 합니다')
    // NFC 정규화는 `context/route.ts`의 `nfcOrNull` 전례를 따라 저장 시점에 적용한다 —
    // 같은 한글이 자모 분리형(NFD)으로 들어오면 이후 검색·매칭에서 다른 문자열이 된다.
    const text = body.text.normalize('NFC').trim()
    // 빈 문자열 저장은 사실상 "세그먼트 삭제"이고, 삭제는 v1 불허 범위다(§3) — 청크 경계는
    // 그대로인데 내용만 사라져 KB·vault에 빈 발화가 남는 어정쩡한 상태를 만들지 않는다.
    if (text.length === 0) return bad('세그먼트 텍스트는 비울 수 없습니다')
    if (text.length > MAX_SEGMENT_TEXT_CHARS) {
      return bad(`세그먼트 텍스트는 ${MAX_SEGMENT_TEXT_CHARS}자를 넘을 수 없습니다`)
    }
    data.text = text
  }

  if (hasSpeaker) {
    const speakerId = body.speakerId
    if (speakerId !== null && typeof speakerId !== 'string') {
      return bad('speakerId는 문자열이거나 null이어야 합니다')
    }
    // 같은 녹음의 Speaker로만 재할당할 수 있다(§3) — 타 녹음/타 사용자의 화자를 붙이면
    // 전사 화면·vault 노트·KB 청크에 남의 화자 표시명이 새어 들어간다.
    if (typeof speakerId === 'string' && !recording.speakers.some((s) => s.id === speakerId)) {
      return bad('이 녹음의 화자가 아닙니다')
    }
    data.speakerId = speakerId
  }

  const transcriptId = recording.transcript.id

  // (a) 세그먼트 갱신 → (b) 전 세그먼트 seq순 재조회 후 fullText 재계산 → (c) contentVersion +1
  // 을 **하나의 트랜잭션**으로 묶는다(§4-1). `Transcript` row 갱신이 자연스러운 직렬화
  // 지점이라, 두 탭이 동시에 서로 다른 세그먼트를 고쳐도 fullText는 항상 커밋 시점의 전체
  // 상태에서 다시 계산되어 어긋나지 않는다.
  //
  // ── 예산 (task-020) ────────────────────────────────────────────────────────
  // 이 트랜잭션에는 **녹음 길이에 비례하는 작업이 2개** 있다: `findMany`(전 세그먼트 —
  // 35분 ≈ 1000행, 60분 ≈ 2000행)와 `transcript.update`(LongText 전문 재기록 — 60분 기준
  // 약 260KB). Prisma 콜백형 기본 상한 5000ms를 그대로 두면 task-019와 **같은 계열의
  // 결함**이 되고, 하필 task-019가 통과시켜 준 바로 그 긴 녹음에서만 발현된다
  // (이 라우트는 `progressPct === 100`일 때만 열리므로).
  //
  // **여기서는 "트랜잭션 안의 작업 축소"를 쓸 수 없다.** task-019에서 화자 upsert를 밖으로
  // 뺀 것과 달리, `findMany`와 `transcript.update`는 **둘 다 위 직렬화 불변식의 구성요소**다 —
  // 밖으로 빼면 "커밋 시점의 전체 상태에서 재계산"이 성립하지 않아 동시 수정 시 fullText가
  // 어긋난다. `buildFullText`만 밖으로 빼는 건 의미가 없다(2000행 실측 **0.23ms** — CPU는
  // 이 트랜잭션의 비용 요인이 아니다). 그래서 남은 유일한 지렛대가 예산이다.
  const txTimeoutMs = resolveRowScaledTxTimeoutMs(recording.transcript._count.segments)
  const txStartedAt = Date.now()

  const segmentCount = recording.transcript._count.segments

  const result = await prisma.$transaction(async (tx) => {
    // 갱신 쿼리 자체에 소유권 조건을 넣어 조회~수정 사이 TOCTOU를 없앤다(IMP-001의
    // `deleteMany({ where: { id, userId } })`와 같은 패턴).
    const updated = await tx.transcriptSegment.updateMany({
      where: { id: segmentId, transcript: { recordingId: id, recording: { userId: session.user.id } } },
      data,
    })
    if (updated.count === 0) return null

    const rows = await tx.transcriptSegment.findMany({
      where: { transcriptId },
      orderBy: { seq: 'asc' },
      select: { text: true },
    })
    // 파이프라인이 최초 생성 때 쓴 규칙과 **같은 함수**를 재사용한다 — 규칙이 두 벌이 되면
    // 수정 후 fullText만 미묘하게 달라지는 드리프트가 조용히 생긴다.
    const fullText = buildFullText(rows)

    const transcript = await tx.transcript.update({
      where: { id: transcriptId },
      data: { fullText, contentVersion: { increment: 1 } },
      select: { contentVersion: true },
    })

    const segment = await tx.transcriptSegment.findUnique({
      where: { id: segmentId },
      select: { id: true, seq: true, startSec: true, endSec: true, text: true, speakerId: true, editedAt: true },
    })

    // stale로 바뀐 DONE 분석 개수 — 저장 토스트에 "분석 N건이 수정 전 전사 기준입니다"로
    // 알린다(§5). `transcriptVersion IS NULL`(레거시 행)을 명시적으로 OR로 넣는다: SQL의
    // `NOT (col = X)`는 NULL 행에 대해 NULL로 평가돼 결과에서 빠지기 때문.
    const staleAnalysisCount = await tx.analysis.count({
      where: {
        recordingId: id,
        status: 'DONE',
        OR: [{ transcriptVersion: null }, { transcriptVersion: { not: transcript.contentVersion } }],
      },
    })

    return { segment, contentVersion: transcript.contentVersion, staleAnalysisCount }
  }, { timeout: txTimeoutMs, maxWait: TX_MAX_WAIT_MS }).catch((e) => {
    // 원본 에러는 감싸지 않고 그대로 재던진다 — Prisma P2028은 설정 상한과 경과를 스스로
    // 알려주므로 그 메시지를 가리면 안 된다(task-019 R3와 같은 원칙). Prisma가 모르는
    // 값(행 수)만 보탠다. 상한이 동적이라 이 값 없이는 원인 특정이 어렵다.
    console.warn(
      `[api/recordings/segments] recording=${id} 전사 수정 트랜잭션 중단 — ` +
        `segments=${segmentCount} budget=${txTimeoutMs}ms elapsed=${Date.now() - txStartedAt}ms`,
    )
    throw e
  })

  if (!result) return NextResponse.json({ ok: false, error: 'not found' }, { status: 404 })

  // 커밋 후 fire-and-forget — 결정적 파생물(vault 노트·KB 청크)만 다시 만든다. LLM을
  // 부르지 않으므로 과금이 발생하지 않는다(§2, AC-7). 실패해도 수정 자체는 이미 커밋됐고
  // 두 재생성 모두 멱등이라 다음 트리거에서 복구된다.
  regenerateRecordingDerivatives(id, `api/recordings/${id}/segments/${segmentId}`).catch((e) => {
    console.error(`[api/recordings/${id}/segments] 파생물 재생성 실패 recording=${id}`, e)
  })

  return NextResponse.json({ ok: true, ...result })
}
