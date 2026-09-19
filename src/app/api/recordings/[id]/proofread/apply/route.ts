/**
 * POST /api/recordings/[id]/proofread/apply — 선택한 교정 항목을 **한 번에** 적용한다(task-038).
 * 본문 `{ jobId: string, itemIds: string[], edits?: Record<itemId, string> }`.
 *
 * `edits`는 사용자가 **제안을 직접 고쳐 쓴 값**이다(task-040). AI 제안이 늘 맞지는 않으므로
 * 그대로 받거나 버리는 두 갈래만 두지 않고, 손으로 고쳐 적용할 수 있게 한다. 저장된
 * `suggested`는 그대로 두고 **적용할 문자열만** 바꾼다 — 원래 무엇을 제안했는지는 남겨야
 * 나중에 모델 품질을 되짚을 수 있다.
 *
 * ## 왜 기존 세그먼트 PATCH를 N회 부르지 않는가
 *
 * PATCH 1회는 ① 전 세그먼트 `findMany` ② `buildFullText` ③ LongText 전문 재기록
 * ④ `contentVersion++` ⑤ `regenerateRecordingDerivatives`(vault 노트 + **KB 재임베딩** =
 * home-m4-api 실비용)를 포함한다. 30건이면 전부 30배가 되고 `contentVersion`이 +30 되어
 * stale 토스트가 30번 뜬다. 이 라우트는 ①~⑤를 **각각 정확히 1회**로 만든다.
 *
 * ## PATCH 헤더의 불변식이 여기서도 유지되는 근거
 *
 * 이 경로도 `text`(+`editedAt`)만 바꾸고 `seq`/`startSec`/`endSec`/세그먼트 개수를 건드리지
 * 않는다. 따라서 [segments/[segmentId]/route.ts](../../segments/%5BsegmentId%5D/route.ts) 헤더가
 * 설명한 결론이 그대로 성립한다 — KB 청크 경계·point ID·`#t-<startSec>` 앵커가 전부 불변이고
 * KB는 "삭제 없는 순수 재업서트"로 수렴한다. 그쪽 헤더를 **근거로 참조**하며, 같은 설명을
 * 여기 다시 쓰지 않는다(두 벌이 되면 한쪽만 낡는다).
 */
import { NextResponse } from 'next/server'
import type { NextRequest } from 'next/server'
import { auth } from '@/lib/auth'
import { prisma } from '@/lib/db'
import { buildFullText } from '@/lib/whisper/alignSpeakers'
import { resolveRowScaledTxTimeoutMs, TX_MAX_WAIT_MS } from '@/lib/txBudget'
import { regenerateRecordingDerivatives } from '@/lib/recordings/derivatives'
import { EDITABLE_STATUSES, MAX_SEGMENT_TEXT_CHARS, normalizeSegmentText } from '@/lib/recordings/segmentEditRules'
import { resolveSpan } from '@/lib/recordings/proofreadSpan'

export const dynamic = 'force-dynamic'

/** 한 요청에 담을 수 있는 항목 수. job당 항목 상한이 60이라 실사용에서는 닿지 않지만, 요청
 *  본문만으로 트랜잭션 크기가 결정되는 경로라 상한 자체가 필요하다. */
const MAX_APPLY_ITEMS = 200

/** 고쳐 쓴 대체 문자열의 상한. 러너가 제안을 폐기하는 기준(40자)과 같은 값이다 — 교정은
 *  단어 단위 정정이지 문장 재작성이 아니고, 기준이 두 벌이면 사용자 입력만 예외가 된다. */
const MAX_EDIT_CHARS = 40

export type ProofreadSkipReason = 'STALE' | 'AMBIGUOUS' | 'ALREADY_APPLIED' | 'TOO_LONG' | 'EMPTY'

function bad(error: string, status = 400) {
  return NextResponse.json({ ok: false, error }, { status })
}

export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const session = await auth()
  if (!session) return NextResponse.json({ ok: false, error: 'unauthorized' }, { status: 401 })

  const { id } = await params
  const userId = session.user.id
  const body = (await req.json().catch(() => ({}))) as {
    jobId?: unknown
    itemIds?: unknown
    edits?: unknown
  }

  const jobId = typeof body.jobId === 'string' ? body.jobId : ''
  if (!jobId) return bad('jobId가 필요합니다')
  if (!Array.isArray(body.itemIds) || body.itemIds.some((v) => typeof v !== 'string')) {
    return bad('itemIds는 문자열 배열이어야 합니다')
  }
  const itemIds = [...new Set(body.itemIds as string[])]
  if (itemIds.length === 0) return bad('적용할 항목이 없습니다')
  if (itemIds.length > MAX_APPLY_ITEMS) return bad(`한 번에 ${MAX_APPLY_ITEMS}건까지 적용할 수 있습니다`)

  /**
   * 사용자가 고쳐 쓴 대체 문자열. 검증은 **제안과 같은 기준**을 쓴다 — 여기만 느슨하면
   * 러너가 폐기하는 형태(빈 문자열·과도하게 긴 값)가 사용자 입력으로 우회해 들어온다.
   */
  const edits = new Map<string, string>()
  if (body.edits != null) {
    if (typeof body.edits !== 'object' || Array.isArray(body.edits)) return bad('edits 형식이 올바르지 않습니다')
    for (const [k, v] of Object.entries(body.edits as Record<string, unknown>)) {
      if (typeof v !== 'string') return bad('edits 값은 문자열이어야 합니다')
      const t = v.normalize('NFC').trim()
      if (t.length === 0) return bad('고쳐 쓴 단어가 비어 있습니다')
      if (t.length > MAX_EDIT_CHARS) return bad(`고쳐 쓴 단어는 ${MAX_EDIT_CHARS}자를 넘을 수 없습니다`)
      edits.set(k, t)
    }
  }

  // 소유권·게이트·트랜잭션 예산 재료를 **한 왕복으로** 얻는다(PATCH와 같은 수법 — `_count`는
  // 예산 산정용이라 트랜잭션 밖의 근사값이어도 무해하다).
  const recording = await prisma.recording.findFirst({
    where: { id, userId },
    select: {
      id: true,
      status: true,
      transcript: { select: { id: true, progressPct: true, _count: { select: { segments: true } } } },
    },
  })
  if (!recording) return NextResponse.json({ ok: false, error: 'not found' }, { status: 404 })
  if (!recording.transcript) return bad('전사가 아직 완료되지 않았습니다', 409)
  // 검출 시작 라우트와 **같은 게이트**를 쓴다(`segmentEditRules`) — 어긋나면 검출은 되는데
  // 적용이 409가 된다.
  if (!EDITABLE_STATUSES.has(recording.status)) return bad('전사가 아직 완료되지 않았습니다', 409)
  if (recording.transcript.progressPct !== 100) return bad('전사가 아직 완료되지 않았습니다', 409)

  const transcriptId = recording.transcript.id

  // job이 **이 녹음 소속**인지 확인한다 — 위에서 recording 소유권을 이미 확정했으므로 이
  // 조건만으로 남의 job을 참조할 수 없다.
  const job = await prisma.proofreadJob.findFirst({ where: { id: jobId, recordingId: id }, select: { id: true } })
  if (!job) return NextResponse.json({ ok: false, error: 'not found' }, { status: 404 })

  const suggestions = await prisma.proofreadSuggestion.findMany({
    where: { id: { in: itemIds }, jobId },
    select: { id: true, segmentId: true, original: true, suggested: true, charOffset: true, appliedAt: true },
  })

  const skipped: { id: string; reason: ProofreadSkipReason }[] = []
  const pending = suggestions.filter((s) => {
    if (s.appliedAt != null) {
      skipped.push({ id: s.id, reason: 'ALREADY_APPLIED' })
      return false
    }
    return true
  })
  // 조회에 아예 없던 id(다른 job·존재하지 않음)는 **조용히 제외**한다 — 남의 항목 id의 존재
  // 여부를 응답으로 흘리지 않기 위해서다(404 관례와 같은 이유).

  // 소유권 조건을 세그먼트 조회에도 건다 — itemIds가 가리키는 segmentId를 그대로 믿지 않는다.
  const segmentIds = [...new Set(pending.map((s) => s.segmentId))]
  const segments =
    segmentIds.length === 0
      ? []
      : await prisma.transcriptSegment.findMany({
          where: { id: { in: segmentIds }, transcript: { recordingId: id, recording: { userId } } },
          select: { id: true, text: true },
        })
  const textById = new Map(segments.map((s) => [s.id, s.text.normalize('NFC')]))

  // ── 세그먼트별로 묶어 적용 계획을 세운다 ────────────────────────────────────
  const bySegment = new Map<string, { id: string; start: number; original: string; suggested: string }[]>()
  for (const s of pending) {
    const text = textById.get(s.segmentId)
    if (text == null) {
      // 세그먼트가 사라졌거나 이 녹음 소속이 아니다 — 위치를 찾을 수 없으므로 stale과 같다.
      skipped.push({ id: s.id, reason: 'STALE' })
      continue
    }
    // **적용 시점 재검증.** 검출·표시·적용 세 곳이 같은 함수를 쓰므로 화면과 서버의 결론이
    // 어긋나지 않는다(`proofreadSpan.ts` 헤더).
    const span = resolveSpan(text, s.original, s.charOffset)
    if (!span.ok) {
      skipped.push({ id: s.id, reason: span.reason === 'AMBIGUOUS' ? 'AMBIGUOUS' : 'STALE' })
      continue
    }
    const list = bySegment.get(s.segmentId) ?? []
    // 사용자가 고쳐 썼으면 그 값이 이긴다. 저장된 `suggested`는 건드리지 않는다.
    const replacement = (edits.get(s.id) ?? s.suggested).normalize('NFC')
    list.push({ id: s.id, start: span.start, original: s.original.normalize('NFC'), suggested: replacement })
    bySegment.set(s.segmentId, list)
  }

  const applied: string[] = []
  const updates: { segmentId: string; text: string }[] = []

  for (const [segmentId, items] of bySegment) {
    const original = textById.get(segmentId) as string
    // **`start` 내림차순** — 뒤에서부터 splice하면 앞쪽 오프셋이 뒤 적용에 영향받지 않는다.
    const ordered = [...items].sort((a, b) => b.start - a.start)

    // **겹치는 span은 건너뛴다**(계획서에 없던 판단 — 근거를 남긴다): 두 제안의 구간이 겹치면
    // 내림차순 splice로도 나중 치환이 앞 제안의 대상 문자를 먹어 치워, 남은 제안이 엉뚱한
    // 문자열을 만든다. 겹침은 "어느 것을 적용해야 하는지 단정할 수 없다"는 뜻이므로
    // `AMBIGUOUS`와 같은 부류로 다룬다. 앞쪽(= 나중에 처리되는) 제안을 살리고 겹치는 쪽을
    // 버리면 동작이 정렬 순서에 의존하므로, 뒤에서부터 확정하며 겹치는 것만 버린다.
    let text = original
    let lastStart = Number.POSITIVE_INFINITY
    const segApplied: string[] = []
    for (const it of ordered) {
      if (it.start + it.original.length > lastStart) {
        skipped.push({ id: it.id, reason: 'AMBIGUOUS' })
        continue
      }
      text = text.slice(0, it.start) + it.suggested + text.slice(it.start + it.original.length)
      lastStart = it.start
      segApplied.push(it.id)
    }

    const normalized = normalizeSegmentText(text)
    // 결과가 못 쓸 상태면 **그 세그먼트 전체를 건너뛴다** — 일부만 적용해 어중간한 텍스트를
    // 남기지 않는다. 판정 규칙은 세그먼트 PATCH와 같은 모듈에서 온다.
    if (normalized.length === 0) {
      for (const itemId of segApplied) skipped.push({ id: itemId, reason: 'EMPTY' })
      continue
    }
    if (normalized.length > MAX_SEGMENT_TEXT_CHARS) {
      for (const itemId of segApplied) skipped.push({ id: itemId, reason: 'TOO_LONG' })
      continue
    }
    if (normalized === original) {
      // 실질 변경이 없으면 쓰기도 하지 않는다(교정 결과가 원문과 같아지는 경로 — 이론상
      // `original === suggested`가 러너에서 폐기되므로 도달하지 않지만 방어).
      for (const itemId of segApplied) skipped.push({ id: itemId, reason: 'STALE' })
      continue
    }

    updates.push({ segmentId, text: normalized })
    applied.push(...segApplied)
  }

  if (applied.length === 0) {
    // 아무것도 바뀌지 않았다 — `contentVersion`도 올리지 않고 파생물도 재생성하지 않는다.
    const transcript = await prisma.transcript.findUnique({
      where: { id: transcriptId },
      select: { contentVersion: true },
    })
    return NextResponse.json({
      ok: true,
      contentVersion: transcript?.contentVersion ?? 0,
      staleAnalysisCount: 0,
      applied,
      skipped,
    })
  }

  // ── 예산(task-019/020 계열의 다섯 번째 인스턴스를 새로 만들지 않는다) ─────────
  // 행 수 비례 작업이 둘이다: 전 세그먼트 `findMany`와 `transcript.update`(LongText 전문
  // 재기록). 거기에 항목 수만큼의 단일행 갱신이 더해지므로 둘을 합해 예산을 유도한다.
  const segmentCount = recording.transcript._count.segments
  const txTimeoutMs = resolveRowScaledTxTimeoutMs(segmentCount + applied.length)
  const txStartedAt = Date.now()
  const appliedAt = new Date()

  const result = await prisma
    .$transaction(
      async (tx) => {
        for (const u of updates) {
          // 소유권 조건을 **쓰기 쿼리 자체에** 넣어 조회~수정 사이 TOCTOU를 없앤다(PATCH와 동일).
          await tx.transcriptSegment.updateMany({
            where: { id: u.segmentId, transcript: { recordingId: id, recording: { userId } } },
            data: { text: u.text, editedAt: appliedAt },
          })
        }

        // **CAS** — `appliedAt: null` 조건이 연타·다중 탭 중복 요청의 최후 방어선이다. 이
        // 조건 덕에 이 경로에 별도 락이 필요 없다(두 요청 중 하나만 항목을 차지한다).
        const claimed = await tx.proofreadSuggestion.updateMany({
          where: { id: { in: applied }, appliedAt: null },
          data: { appliedAt },
        })

        const rows = await tx.transcriptSegment.findMany({
          where: { transcriptId },
          orderBy: { seq: 'asc' },
          select: { text: true },
        })
        // 파이프라인·PATCH와 **같은 함수**를 재사용한다 — 규칙이 두 벌이 되면 fullText만
        // 미묘하게 달라지는 드리프트가 조용히 생긴다.
        const fullText = buildFullText(rows)

        const transcript = await tx.transcript.update({
          where: { id: transcriptId },
          data: { fullText, contentVersion: { increment: 1 } },
          select: { contentVersion: true },
        })

        // `transcriptVersion IS NULL`(레거시 행)을 명시적으로 OR로 넣는다: SQL의 `NOT (col = X)`는
        // NULL 행에 대해 NULL로 평가돼 결과에서 빠진다(PATCH와 같은 쿼리).
        const staleAnalysisCount = await tx.analysis.count({
          where: {
            recordingId: id,
            status: 'DONE',
            OR: [{ transcriptVersion: null }, { transcriptVersion: { not: transcript.contentVersion } }],
          },
        })

        return { contentVersion: transcript.contentVersion, staleAnalysisCount, claimed: claimed.count }
      },
      { timeout: txTimeoutMs, maxWait: TX_MAX_WAIT_MS },
    )
    .catch((e) => {
      // 원본 에러는 감싸지 않고 그대로 재던진다 — Prisma P2028은 설정 상한과 경과를 스스로
      // 알려준다. Prisma가 모르는 값(행 수·항목 수)만 보탠다(task-019 R3와 같은 원칙).
      console.warn(
        `[api/recordings/proofread/apply] recording=${id} 교정 적용 트랜잭션 중단 — ` +
          `segments=${segmentCount} items=${applied.length} budget=${txTimeoutMs}ms elapsed=${Date.now() - txStartedAt}ms`,
      )
      throw e
    })

  if (result.claimed < applied.length) {
    // CAS에서 진 항목이 있다 — 다른 탭/연타가 같은 항목을 먼저 차지했다는 뜻이다. 텍스트
    // 갱신은 이미 커밋됐지만 두 번째 요청의 `resolveSpan`이 원문을 못 찾아 STALE로 떨어지므로
    // 중복 치환은 일어나지 않는다. 운영 신호로만 남긴다.
    console.warn(
      `[api/recordings/${id}/proofread/apply] CAS 경합 — 요청 ${applied.length}건 중 ${result.claimed}건만 차지`,
    )
  }

  // 커밋 후 fire-and-forget **1회** — LLM을 부르지 않으므로 과금이 없다. 실패해도 적용은 이미
  // 커밋됐고 재생성이 멱등이라 다음 트리거에서 복구된다.
  regenerateRecordingDerivatives(id, `api/recordings/${id}/proofread/apply`).catch((e) => {
    console.error(`[api/recordings/${id}/proofread/apply] 파생물 재생성 실패 recording=${id}`, e)
  })

  return NextResponse.json({
    ok: true,
    contentVersion: result.contentVersion,
    staleAnalysisCount: result.staleAnalysisCount,
    applied,
    skipped,
  })
}
