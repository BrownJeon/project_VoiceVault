/**
 * GET /api/recordings/[id] — 녹음 상세(진행률 폴링 겸용). `(main)/recordings/[id]`
 * 페이지가 status가 UPLOADED/TRANSCRIBING인 동안 이 라우트를 주기적으로 폴링해
 * `transcript.progressPct`를 읽는다 — TRANSCRIBING 단계엔 segments가 아직 없어(파이프라인
 * 마지막 트랜잭션에서만 생성) 폴링 페이로드가 가볍다.
 *
 * 이 GET은 task-025부터 **고아 정리(lazy sweep) 지점**을 겸한다 — 시효를 넘긴 `RUNNING`
 * 분석·`UPLOADED`/`TRANSCRIBING` 전사를 그 자리에서 마감(+환불)한다. 근거·계약은 아래
 * GET 본문 주석과 `lib/recordings/orphanCleanup.ts` 헤더 참고.
 *
 * PATCH /api/recordings/[id] — **노트북 소속만** 변경한다(task-031). 상세 근거는 아래
 * PATCH 핸들러 주석 참고.
 *
 * DELETE /api/recordings/[id] — 녹음 본체 삭제(task-015 IMP-001). 파일 시스템·vault·
 * Qdrant까지 연쇄 정리한다. 상세 근거는 아래 DELETE 핸들러 주석 참고.
 */
import { NextResponse } from 'next/server'
import type { NextRequest } from 'next/server'
import type { Prisma } from '@prisma/client'
import fs from 'node:fs/promises'
import { auth } from '@/lib/auth'
import { prisma } from '@/lib/db'
import { getRecordingDir } from '@/lib/storage'
import { removeRecordingNoteFile } from '@/lib/vault/noteBuilder'
import { deleteRecordingFromKb } from '@/lib/ai/kbSync'
import { sweepRecordingOrphans } from '@/lib/recordings/orphanCleanup'
import { regenerateRecordingVaultNote } from '@/lib/recordings/derivatives'

export const dynamic = 'force-dynamic'

/** GET 본조회와 sweep 후 재조회가 **반드시 같은 모양**이어야 한다 — 두 벌로 두면 정리가
 *  일어난 응답에서만 필드가 빠져 화면이 조용히 달라진다. 한 곳에서만 정의한다. */
const RECORDING_DETAIL_INCLUDE = {
  speakers: { orderBy: { label: 'asc' } },
  transcript: {
    include: { segments: { orderBy: { seq: 'asc' } } },
  },
  // task-003 — 템플릿 분석 결과 표시 UI가 이전 분석 이력을 함께 보여준다.
  analyses: {
    include: { template: { select: { id: true, name: true, category: true } } },
    orderBy: { createdAt: 'desc' },
  },
  // task-009 — 이미 생성된 마인드맵이 있으면 재생성 없이 바로 렌더링(MindMapPanel).
  mindMaps: { orderBy: { createdAt: 'desc' } },
  // task-038 — 교정 패널은 **가장 최근 job 1건만** 본다. `take: 1`이라 페이로드가 job당 항목
  // 상한(`PROOFREAD_MAX_ITEMS_PER_JOB` = 60)에 묶인다. 항목에 `segment`를 include하지 않는
  // 이유: 세그먼트 전량이 이미 같은 응답(`transcript.segments`)에 있어 `segmentId`로 매핑하면
  // 되고, include하면 같은 텍스트를 두 번 실어 보낸다.
  proofreadJobs: {
    orderBy: { createdAt: 'desc' },
    take: 1,
    include: { suggestions: { orderBy: [{ segmentId: 'asc' }, { charOffset: 'asc' }] } },
  },
} satisfies Prisma.RecordingInclude

export async function GET(_req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const session = await auth()
  if (!session) return NextResponse.json({ ok: false, error: 'unauthorized' }, { status: 401 })

  const { id } = await params
  let recording = await prisma.recording.findUnique({ where: { id }, include: RECORDING_DETAIL_INCLUDE })

  if (!recording || recording.userId !== session.user.id) {
    return NextResponse.json({ ok: false, error: 'not found' }, { status: 404 })
  }

  // ── 고아 정리(lazy sweep, task-025) ──────────────────────────────────────────
  // **이 폴링 GET이 정리 지점인 이유**(사양 §1-F): 다음 폴링 예약 여부는 응답을 처리한
  // 뒤에야 결정되므로, 정체 임계를 넘긴 뒤 반드시 폴링 GET이 1회 더 여기 도착한다. 그
  // GET에서 정리하면 응답에 이미 FAILED가 실려, 사용자는 정체 카드를 (3초 이내 깜빡임을
  // 빼면) 보지 않고 곧장 실패 사유와 되살아난 [분석 실행] 버튼을 본다. 폴링이 멈춘 뒤에는
  // [다시 확인]·새로고침의 GET이 같은 역할을 한다.
  //
  // **정상 경로 추가 쿼리 0**: 판정은 위에서 이미 읽은 스냅샷만으로 한다. 쓰기·재조회는
  // 고아를 실제로 발견했을 때만 일어나고, 그 빈도는 재기동 사건 단위다.
  // `sweepRecordingOrphans`는 계약상 throw하지 않는다 — 정리 실패가 폴링 화면 전체를
  // 에러로 덮으면 안 되기 때문이다(orphanCleanup.ts 헤더).
  const swept = await sweepRecordingOrphans({
    id: recording.id,
    userId: recording.userId,
    status: recording.status,
    durationSec: recording.durationSec,
    createdAt: recording.createdAt,
    transcriptCreatedAt: recording.transcript?.createdAt ?? null,
    analyses: recording.analyses.map((a) => ({ id: a.id, status: a.status, createdAt: a.createdAt })),
    // 교정 job의 시효 앵커는 `createdAt`이 아니라 **`updatedAt`(하트비트)**이다(task-038).
    // `?? []`는 방어다 — Prisma는 항상 배열을 주지만, 이 스냅샷 조립부는 테스트 픽스처처럼
    // include를 부분적으로만 채운 객체도 받는다(위 `transcript?.createdAt ?? null`과 같은 기조).
    proofreadJobs: (recording.proofreadJobs ?? []).map((j) => ({
      id: j.id,
      status: j.status,
      totalBatches: j.totalBatches,
      updatedAt: j.updatedAt,
    })),
  })
  if (swept) {
    // 재조회가 실패하면 원본을 그대로 응답한다 — 정리는 이미 커밋됐으므로 다음 폴링(3초)이
    // 새 상태를 본다. 여기서 500을 내면 정리에 성공하고도 화면을 죽이는 셈이다.
    const refreshed = await prisma.recording
      .findUnique({ where: { id }, include: RECORDING_DETAIL_INCLUDE })
      .catch(() => null)
    if (refreshed) recording = refreshed
  }

  // `now` — 이 응답을 만든 **서버 기준 시각**(task-023 라운드 C, 사양 §2-3).
  // 화면이 전사·분석의 경과 시간과 "정체" 여부를 `createdAt`과의 차이로 재는데, 그 기준을
  // 단말 시계로 두면 시계가 어긋난 기기에서 멀쩡히 도는 작업이 정체로 표시된다(모바일에서
  // 실제로 흔한 오차다). 클라이언트는 폴링마다 `skew = now − Date.now()`를 갱신해 보정한다.
  // DB 왕복 0(프로세스 내 `new Date()`)이고, 필드 추가라 기존 클라이언트는 무시한다.
  return NextResponse.json({ ok: true, recording, now: new Date().toISOString() })
}

/**
 * PATCH /api/recordings/[id] — 이 녹음이 속한 노트북을 바꾸거나 해제한다(task-031 §2-A).
 *
 * **본문은 `{ notebookId: string | null }` 하나뿐이고, 그 외의 어떤 필드도 이 경로로 바뀌지
 * 않는다.** 제목·상태·전사 같은 값이 이 라우트로 수정될 수 있으면 안 되므로 `data: body`
 * 류의 통과 전달을 쓰지 않고, 아래 `updateMany`의 `data`에 로컬 변수 `notebookId` **하나만**
 * 싣는다. 새 필드를 여기에 얹고 싶어지면 그건 별도 라우트여야 한다.
 *
 * **`undefined`(키 없음)와 `null`(해제)의 구분**: `body.notebookId ?? null` 같은 처리는 두
 * 경우를 같은 값으로 뭉개서, 오타·빈 요청·다른 라우트로 보내려던 PATCH가 **조용히 소속
 * 해제**로 실행된다. 키가 없으면 400으로 거부하고, 소속 해제는 사용자가 `null`을 명시적으로
 * 보냈을 때만 일어난다. 빈 문자열은 `<select>`의 `(없음)` 옵션 값이라 `null`과 같게 본다
 * (`POST /api/recordings:93`·`PATCH /api/knowledge-sources/[id]:89`와 같은 관례).
 *
 * **이중 소유권 검증**(둘 다 필수):
 *  ① 대상 Recording이 요청자 소유인가 — 아니면 404. 타 사용자 소유든 애초에 없는 id든
 *    응답이 같아 남의 녹음 id의 존재 여부를 흘리지 않는다(GET·DELETE와 같은 관례).
 *  ② `notebookId`가 null이 아니면 그 Notebook이 요청자 소유인가 — 아니면 400
 *    `notebookId가 존재하지 않습니다`. **`POST /api/recordings:95-101`(task-011 항목6)의
 *    규칙과 문구를 그대로 쓴다** — "존재하지 않음"과 "다른 사용자 소유"를 같은 응답으로
 *    돌려 타 사용자 notebookId의 존재 여부 자체를 흘리지 않기 위함이다. 여기서 404가
 *    아니라 400인 것도 그 선례 그대로다(404는 "대상 녹음이 없다"는 뜻으로 이미 쓰고 있다).
 *
 * 실제 쓰기는 `update`가 아니라 `updateMany({ where: { id, userId } })`다 — 소유권 조건을
 * 쓰기 쿼리 자체에 넣어 위 ①과의 TOCTOU를 없애기 위함(DELETE 핸들러가 `deleteMany`를 쓰는
 * 것과 같은 이유).
 *
 * 파생물 처리는 `regenerateRecordingVaultNote`(vault만, KB 재색인 없음) — 근거는 그쪽
 * docstring. `POST /api/recordings`(업로드 시 노트북 지정)는 이 시점에 vault 파생물이
 * 아직 없어(분석 0건) 아무것도 하지 않는데, 여기서도 분석이 없으면 같은 결과가 된다.
 */
export async function PATCH(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const session = await auth()
  if (!session) return NextResponse.json({ ok: false, error: 'unauthorized' }, { status: 401 })

  const { id } = await params
  const userId = session.user.id

  // ① 대상 Recording 소유권.
  const existing = await prisma.recording.findFirst({ where: { id, userId }, select: { notebookId: true } })
  if (!existing) return NextResponse.json({ ok: false, error: 'not found' }, { status: 404 })

  const parsed: unknown = await req.json().catch(() => null)
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
    return NextResponse.json({ ok: false, error: 'notebookId는 필수입니다' }, { status: 400 })
  }

  const raw = (parsed as Record<string, unknown>).notebookId
  if (raw === undefined) {
    return NextResponse.json({ ok: false, error: 'notebookId는 필수입니다' }, { status: 400 })
  }
  if (raw !== null && typeof raw !== 'string') {
    return NextResponse.json({ ok: false, error: 'notebookId는 문자열이거나 null이어야 합니다' }, { status: 400 })
  }
  const notebookId = raw === null || !raw.trim() ? null : raw.trim()

  // ② 지정하려는 Notebook의 소유권.
  if (notebookId) {
    const notebook = await prisma.notebook.findFirst({ where: { id: notebookId, userId } })
    if (!notebook) {
      return NextResponse.json({ ok: false, error: 'notebookId가 존재하지 않습니다' }, { status: 400 })
    }
  }

  // 값이 그대로면 쓰기도 파생물 재생성도 건너뛴다 — 사용자가 바꾸지 않고 [저장]만 눌러도
  // vault 전량 재생성(+MOC 스윕)이 도는 것을 막는다. 응답은 성공 그대로다.
  if (existing.notebookId === notebookId) {
    return NextResponse.json({ ok: true, recording: { id, notebookId } })
  }

  const { count } = await prisma.recording.updateMany({ where: { id, userId }, data: { notebookId } })
  if (count === 0) return NextResponse.json({ ok: false, error: 'not found' }, { status: 404 })

  // fire-and-forget — vault 재생성 실패가 이미 커밋된 소속 변경을 되돌릴 이유는 없다
  // (DELETE의 vault·KB 정리와 같은 계약). 멱등이라 다음 재생성이 자연히 복구한다.
  regenerateRecordingVaultNote(id, `api/recordings/${id}`).catch((e) => {
    console.error(`[api/recordings/${id}] 노트북 변경 후 vault 재생성 실패`, e)
  })

  return NextResponse.json({ ok: true, recording: { id, notebookId } })
}

/**
 * DELETE /api/recordings/[id] — 녹음 본체와 그 파생물 전체를 되돌릴 수 없게 삭제한다.
 *
 * **소유권**: 조회·삭제 두 쿼리 모두 `where: { id, userId }`로 스코프를 강제한다
 * (task-007에서 테넌트 경계 부재로 Critical 2건이 났던 전례). 타 사용자 소유든 애초에
 * 존재하지 않는 id든 응답은 똑같이 404 `not found`라, 남의 녹음 id의 **존재 여부조차**
 * 흘리지 않는다(GET 핸들러·publish 라우트와 같은 관례).
 *
 * **연쇄 정리 범위**(실제 스키마·라이브 DB `information_schema` 대조로 확정):
 *  - DB — 코드로 지울 것이 없다. `Speaker`/`Transcript`(→`TranscriptSegment`)/`Analysis`
 *    (→`MindMap`)/`MindMap`/`RecordingTag`/`ShareLink` 6개 FK가 전부 `ON DELETE CASCADE`로
 *    실제 걸려 있는 것을 라이브 DB에서 확인했다(`relationMode` 미지정 = MySQL 기본
 *    `foreignKeys`라 Prisma 에뮬레이션이 아니라 DB 레벨 제약). `Tag` 본체는 사용자 단위
 *    자산이라 남기고 `RecordingTag` 연결만 끊는다. `ShareLog`는 Recording과 FK가 없는
 *    발송 감사 로그라 의도적으로 보존한다.
 *  - 파일 — 업로드 원본 디렉터리 전체.
 *  - vault — 파생 노트 + 그 노트를 걸고 있던 노트북 MOC 재생성(`removeRecordingNoteFile`,
 *    `withUserLock` 경유). `.base`는 Recording을 참조하지 않아 재생성이 불필요하다.
 *  - Qdrant — `docs.voicevault`의 해당 녹음 청크(`deleteRecordingFromKb`).
 *
 * **TRANSCRIBING(처리 중) 정책 — 차단하지 않고 삭제를 허용한다.** 근거:
 *  ① 차단하면 task-002의 알려진 MEDIUM 이슈(프로세스 재시작 등으로 fire-and-forget
 *    파이프라인이 끊겨 영원히 TRANSCRIBING으로 남은 고아 레코드)를 **영구히 지울 수 없게**
 *    된다 — 이 기능이 그 정리 수단으로 기대되는데 정작 그 상태만 못 지우는 모순.
 *  ② 삭제해도 파이프라인이 레코드를 되살릴 수 없다: 이후 모든 쓰기가 "레코드 없음"이나
 *    FK 위반으로 실패하며, `pipeline.ts`가 이를 취소로 식별해 조용히 중단한다(그쪽 주석
 *    참고 — 환불 farming을 막기 위해 재던지지 않는다).
 *  ③ 원본 파일을 먼저 지워도 ffmpeg가 이미 연 fd는 유효하다(POSIX unlink 의미론)라
 *    진행 중 처리가 깨지는 것이 아니라 자연 종료된다.
 *  UI는 처리 중인 녹음에 대해 "진행 중인 전사가 취소된다"는 별도 확인 문구를 띄운다.
 *
 * **부분 실패 정의**: DB 삭제(단일 행 + CASCADE, 원자적)가 성공하면 응답은 항상 성공이다.
 * 그 뒤의 파일/vault/KB 정리는 실패해도 되돌리지 않고 로그만 남긴다 — 이미 사라진 DB
 * 레코드를 되살리는 것이 사용자에게 훨씬 나쁘고, 세 정리 모두 멱등이라 재시도로 복구
 * 가능하기 때문이다(`knowledge-sources/[id]` DELETE가 확립한 계약과 동일).
 */
export async function DELETE(_req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const session = await auth()
  if (!session) return NextResponse.json({ ok: false, error: 'unauthorized' }, { status: 401 })

  const { id } = await params
  const userId = session.user.id

  // KB 청크 수는 세그먼트가 있어야 계산할 수 있는데, 삭제 후에는 CASCADE로 함께 사라져
  // 알 방법이 없다 — 반드시 삭제 **전에** 읽어둔다(REV-008 [HIGH]와 동일한 이유).
  const recording = await prisma.recording.findFirst({
    where: { id, userId },
    select: {
      id: true,
      transcript: { select: { segments: { select: { seq: true, startSec: true, endSec: true } } } },
    },
  })
  if (!recording) return NextResponse.json({ ok: false, error: 'not found' }, { status: 404 })

  const segments = recording.transcript?.segments ?? []

  // `delete({ where: { id } })`가 아니라 `deleteMany`를 쓰는 이유는 소유권 조건을 삭제
  // 쿼리 자체에 넣기 위해서다 — 위 조회와 삭제 사이의 TOCTOU를 없앤다.
  const { count } = await prisma.recording.deleteMany({ where: { id, userId } })
  if (count === 0) return NextResponse.json({ ok: false, error: 'not found' }, { status: 404 })

  // `path.dirname(storagePath)`를 쓰지 않는다 — 업로드가 중간에 실패한 레코드는
  // `storagePath`가 빈 문자열로 남아 있어 `dirname('')`이 `'.'`(실행 cwd)로 평가된다.
  // 항상 id로 경로를 재구성해 삭제 대상이 그 녹음의 디렉터리임을 보장한다.
  //
  // REV-017 L-1 — `.catch()`가 아니라 try/catch인 이유: `getRecordingDir`은 task-017에서
  // `assertSafePathSegment` 검증이 들어가면서 **인자 평가 시점에 동기 throw**할 수 있게 됐다.
  // `fs.rm(getRecordingDir(...)).catch(...)`는 그 동기 throw를 잡지 못한다 — `.catch`는
  // `fs.rm`이 반환한 프라미스에 붙는 것이고, 인자 평가는 그 프라미스가 생기기 **전**이다.
  // 그러면 예외가 핸들러 밖으로 나가 500이 되고, DB 행은 이미 지워진 채 **뒤따르는 vault·KB
  // 정리 2건이 통째로 건너뛰어져** 이 파일이 명시한 연쇄 정리 계약이 깨진다.
  // (현재는 userId·recordingId 모두 DB 발급 cuid라 도달 불가다. 계약이 깨지는 구조를 남겨둘
  //  이유가 없어 고친 것이지, 실제 악용 경로가 확인된 것은 아니다.)
  try {
    await fs.rm(getRecordingDir(userId, id), { recursive: true, force: true })
  } catch (e) {
    console.error(`[api/recordings/${id}] 오디오 파일 정리 실패`, e)
  }

  // fire-and-forget — vault·KB 정리는 응답을 막지 않는다(knowledge-sources DELETE와 동일).
  removeRecordingNoteFile(id, userId).catch((e) => {
    console.error(`[api/recordings/${id}] vault 노트 삭제 실패`, e)
  })
  deleteRecordingFromKb(id, segments).catch((e) => {
    console.error(`[api/recordings/${id}] KB 정리 실패`, e)
  })

  return NextResponse.json({ ok: true })
}
