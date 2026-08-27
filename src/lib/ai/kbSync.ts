/**
 * Ask Q&A(Phase 7) — Analysis 완료/KnowledgeSource 생성·수정 시 `docs.voicevault` KB
 * 컬렉션에 청크를 업서트하는 DB 연동 래퍼. `noteBuilder.ts`/`knowledgeNoteBuilder`와
 * 동일한 "OWNER 소유만, fire-and-forget, 실패해도 호출측 기능은 정상 완료" 계약을
 * 그대로 따른다(task-008 "OWNER 데이터만 — MEMBER는 no-op", "실패해도 본 기능은 정상
 * 완료").
 *
 * 이 파일이 `kbClient.ts`(HTTP)와 `kbChunk.ts`(순수 청크 생성)를 잇는 유일한 지점이다 —
 * 라우트가 직접 `kbClient`를 부르지 않고 항상 이 모듈의 `syncRecordingToKb`/
 * `syncKnowledgeSourceToKb`/`deleteKnowledgeSourceFromKb`를 fire-and-forget으로 호출한다.
 *
 * **Reviewer REV-008 [HIGH] 대응(orphan 청크 정리 방식 교체)**: 최초 구현은 청크 수가
 * 줄어들 때(PATCH로 content가 짧아지거나 DELETE) 새 청크 수 이후 고정 20개 인덱스까지만
 * best-effort로 삭제했다. `KnowledgeSource.content`가 최대 500,000자까지 허용되고
 * 6문장 고정 윈도우라 대용량 문서는 청크가 수백~수천 개일 수 있어, 20개를 초과하는
 * 부분은 "삭제/축소했는데도" KB에 영구히 남아 Ask Q&A가 계속 검색·인용하는 실질적
 * 결함이었다(Reviewer 지적). 정확한 이전 청크 수를 몰라서 어림값(lookahead)을 썼던
 * 것이 원인이라, 호출측(PATCH/DELETE 라우트)이 이미 갖고 있는 "변경 전 content"를 이
 * 모듈에 그대로 넘기도록 바꿔 `countKnowledgeChunks()`로 정확한 이전 청크 수를 계산하고
 * 그 범위 전체(0..count-1)를 정리한다 — 더 이상 근사치가 아니다.
 *
 * **Reviewer REV-008-R2 [HIGH] 대응(upsert 200개 상한 배치 분할)**: `upsertChunks()`가
 * `chunks` 전체를 단일 `kbUpsert()` 호출로 보냈는데, home-m4-api `UpsertRequest.items`는
 * Pydantic `max_length=200`(`app/routes/kb.py`)이라 200개를 넘기면 요청 전체가 422로
 * 거부된다. `KnowledgeSource.content`는 청크 수 상한이 없어(위 문단과 동일 원인) 몇십
 * 페이지 분량만 돼도 200청크를 넘을 수 있는데, 이 실패가 호출측의
 * `.catch(console.error)`로 조용히 삼켜져 "생성/수정은 성공했지만 KB 색인은 전체
 * 누락"되는 결함이었다. `KB_UPSERT_BATCH_SIZE=200` 단위로 나눠 순차 호출하도록 바꿨다 —
 * 배치 하나가 실패해도 나머지 배치는 계속 시도해 색인 커버리지를 최대화하고, 실패한
 * 배치는 각각 `sourceId`+청크 인덱스 범위와 함께 개별 로깅한 뒤 마지막에 실패 범위를
 * 모은 하나의 오류로 던져(호출측의 기존 fire-and-forget 계약은 그대로 유지) 운영자가
 * 사후에 "무엇이 얼마나 실패했는지"를 로그만으로 알 수 있게 한다.
 */
import { prisma } from '@/lib/db'
import { kbUpsert, kbDeleteItem, makeKbPointId, ASK_KB_COLLECTION } from './kbClient'
import {
  chunkRecordingSegments,
  chunkKnowledgeContent,
  countKnowledgeChunks,
  countRecordingChunks,
  type AskChunk,
  type RecordingWindowSegment,
} from './kbChunk'

/** home-m4-api `UpsertRequest.items`의 상한(`app/routes/kb.py:36`,
 *  `Field(min_length=1, max_length=200)`) — 이보다 큰 단일 요청은 Pydantic 검증에서
 *  통째로 422 거부된다. */
const KB_UPSERT_BATCH_SIZE = 200

/** `[fromIndex, toIndexExclusive)` 범위의 point를 전부 best-effort로 삭제한다. 존재하지
 *  않는 point를 지우는 것은 Qdrant delete가 멱등이라 애초에 오류로 취급되지 않지만(항상
 *  200 응답, `app/kb.py` `delete_item` 참고 — "point not found"에 대한 404는 없다), 네트워크
 *  장애 등 실제 실패는 여기서 삼킨다 — orphan 정리 실패가 이 함수를 호출한 상위 작업
 *  (upsert/생성/삭제 자체)의 성공을 되돌릴 이유는 없다(fire-and-forget 계약). */
async function deleteChunkRange(
  sourceType: 'recording' | 'knowledge',
  sourceId: string,
  fromIndex: number,
  toIndexExclusive: number,
): Promise<void> {
  const deletions: Promise<void>[] = []
  for (let i = fromIndex; i < toIndexExclusive; i++) {
    deletions.push(kbDeleteItem(ASK_KB_COLLECTION, makeKbPointId(sourceType, sourceId, i)).catch(() => {}))
  }
  await Promise.all(deletions)
}

/** `items`를 `KB_UPSERT_BATCH_SIZE`(200) 단위로 나눠 순차적으로 `kbUpsert`를 호출한다.
 *  한 배치가 실패해도 나머지 배치는 계속 시도한다(색인 커버리지 최대화 — 예: 350개 중
 *  첫 200개 배치가 일시 오류로 실패해도 나머지 150개는 정상 색인되도록). 실패한 배치는
 *  `sourceId`와 청크 인덱스 범위를 함께 개별 로깅하고, 하나라도 실패했으면 마지막에
 *  실패 범위를 모은 단일 오류를 던진다 — 호출측(`upsertChunks`)의 fire-and-forget
 *  계약(route.ts의 `.catch(console.error)`)은 그대로 유지하되, 그 로그만 보고도 "몇 번째
 *  청크 구간이 실패했는지" 바로 알 수 있게 한다(Reviewer REV-008-R2 [HIGH] 대응). */
async function upsertItemsInBatches(
  sourceType: 'recording' | 'knowledge',
  sourceId: string,
  items: Array<{ id: string; text: string; metadata: Record<string, unknown> }>,
): Promise<void> {
  const failedRanges: string[] = []

  for (let start = 0; start < items.length; start += KB_UPSERT_BATCH_SIZE) {
    const batch = items.slice(start, start + KB_UPSERT_BATCH_SIZE)
    const range = `${start}-${start + batch.length - 1}`
    try {
      await kbUpsert(ASK_KB_COLLECTION, batch)
    } catch (e) {
      console.error(`[kbSync] upsertChunks 배치 실패 — sourceType=${sourceType} sourceId=${sourceId} chunkIndex=${range}`, e)
      failedRanges.push(range)
    }
  }

  if (failedRanges.length > 0) {
    throw new Error(
      `[kbSync] upsertChunks 일부 배치 실패 — sourceType=${sourceType} sourceId=${sourceId} 실패 chunkIndex 범위: ${failedRanges.join(', ')}`,
    )
  }
}

async function upsertChunks(sourceType: 'recording' | 'knowledge', sourceId: string, chunks: AskChunk[]): Promise<void> {
  if (chunks.length === 0) return
  const items = chunks.map((c) => ({ id: makeKbPointId(sourceType, sourceId, c.chunkIndex), text: c.text, metadata: c.metadata }))
  await upsertItemsInBatches(sourceType, sourceId, items)
}

/** Analysis가 `DONE`으로 확정된 시점(`api/recordings/[id]/analyze/route.ts`)과, 전사 세그먼트
 *  수정·부가정보 수정 시점(`lib/recordings/derivatives.ts`)에 호출된다. OWNER 소유가 아니거나
 *  전사가 없으면 조용히 no-op.
 *
 *  **orphan 청크 정리를 하지 않는 근거는 "전사를 수정하는 경로가 없다"가 아니다** — task-015
 *  IMP-002가 그 경로(`PATCH /api/recordings/[id]/segments/[segmentId]`)를 실제로 만들었으므로
 *  옛 근거("업로드 파이프라인이 1회만 만든다")는 더 이상 성립하지 않는다. 지금도 정리가
 *  불필요한 **진짜 근거는 청크 경계가 텍스트 내용에 비의존**이라는 실측 성질이다(analyst §1):
 *  `kbChunk.ts`의 `groupSegmentsIntoWindows`는 flush 여부를 `(seq, startSec, endSec)`으로만
 *  판단하고 `text` 내용은 보지 않는다. 그리고 수정 범위가 `text`·`speakerId` 둘로 제한돼 있어
 *  (라우트가 `seq`/`startSec`/`endSec` 수정과 분할·병합·삭제·추가를 400으로 거부) 청크 수·
 *  경계·point ID(`makeKbPointId(sourceType, sourceId, chunkIndex)`)가 전부 불변이다. 따라서
 *  삭제 없는 순수 재업서트만으로 KB가 최신 상태로 수렴한다.
 *
 *  ⚠️ **수정 범위를 넓히는 순간 이 전제가 깨진다.** 세그먼트 분할·병합·삭제·추가, 시각
 *  (`startSec`/`endSec`) 수정, 재전사 중 어느 하나라도 허용하면 청크 수가 줄어들 수 있고,
 *  줄어든 만큼의 이전 chunkIndex point가 Qdrant에 orphan으로 남아 Ask가 **이미 사라진 문장을
 *  계속 인용**한다. 그 기능을 추가하는 사람은 반드시 이 함수에
 *  `syncKnowledgeSourceToKb`와 동일한 정리(= "이전 세그먼트 기준 정확한 청크 수"를 계산해
 *  초과분 point 삭제)를 함께 넣을 것. 위 불변식은
 *  `lib/ai/__tests__/kbChunkEditInvariant.test.ts`가 대조군까지 두고 고정하고 있다. */
export async function syncRecordingToKb(recordingId: string): Promise<void> {
  const recording = await prisma.recording.findUnique({
    where: { id: recordingId },
    include: {
      user: { select: { role: true } },
      speakers: { orderBy: { label: 'asc' } },
      transcript: { include: { segments: { orderBy: { seq: 'asc' }, include: { speaker: true } } } },
    },
  })
  if (!recording) return
  if (recording.user.role !== 'OWNER') return
  if (!recording.transcript || recording.transcript.segments.length === 0) return

  const segments = recording.transcript.segments.map((seg) => ({
    seq: seg.seq,
    startSec: seg.startSec,
    endSec: seg.endSec,
    text: seg.text,
    speakerLabel: seg.speaker ? (seg.speaker.displayName ?? seg.speaker.label) : null,
  }))
  const speakerNames = recording.speakers.map((s) => s.displayName ?? s.label)

  const chunks = chunkRecordingSegments(segments, {
    recordingId: recording.id,
    recordingTitle: recording.title,
    notebookId: recording.notebookId,
    speakerNames,
    recordedAt: recording.createdAt.toISOString(),
  })

  await upsertChunks('recording', recording.id, chunks)
}

/** Recording 삭제(`api/recordings/[id]/route.ts` DELETE, task-015 IMP-001) 시점에 호출 —
 *  삭제된 녹음의 전사 청크가 KB에 남아 Ask Q&A가 계속 검색·인용하는 것을 막는다
 *  (`deleteKnowledgeSourceFromKb`와 완전히 같은 계약, 대상만 recording).
 *
 *  `segments`는 **DB에서 Recording을 지우기 전에 호출측이 조회해둔 원본**이어야 한다 —
 *  삭제 후에는 TranscriptSegment도 CASCADE로 함께 사라져 청크 수를 계산할 방법이 없다
 *  (`deleteKnowledgeSourceFromKb`의 `content` 인자와 동일한 이유, Reviewer REV-008 [HIGH]).
 *  소유권은 호출측(DELETE 라우트)이 `where: { id, userId }`로 이미 강제했으므로 여기서
 *  다시 확인하지 않는다. `syncRecordingToKb`와 달리 OWNER role 재확인도 하지 않는다 —
 *  role이 OWNER→MEMBER로 바뀐 뒤 삭제된 녹음의 청크가 영구히 남는 것을 막기 위해 항상
 *  best-effort로 지운다(Qdrant delete는 멱등이라 없는 point를 지워도 무해). */
export async function deleteRecordingFromKb(
  recordingId: string,
  segments: RecordingWindowSegment[],
): Promise<void> {
  const count = countRecordingChunks(segments)
  await deleteChunkRange('recording', recordingId, 0, count)
}

/** KnowledgeSource 삭제(`api/knowledge-sources/[id]/route.ts` DELETE) 시점에 호출 —
 *  삭제된 소스의 청크가 KB에 남아 Ask Q&A가 계속 노출하는 것을 막는다(`removeKnowledgeNoteFile`
 *  과 동일한 목적, vault 대신 KB 대상).
 *
 *  `content`는 **DB에서 레코드를 지우기 전에 호출측이 조회해둔 원본**이어야 한다 — 삭제
 *  후에는 이전 청크 수를 알 방법이 없다(Reviewer REV-008 [HIGH] 대응, 파일 상단 주석
 *  참고). 소유자 role은 호출측(DELETE 라우트)이 이미 `loadOwned`로 검증했으므로 여기서는
 *  다시 확인하지 않는다. */
export async function deleteKnowledgeSourceFromKb(knowledgeSourceId: string, content: string): Promise<void> {
  const count = countKnowledgeChunks(content)
  await deleteChunkRange('knowledge', knowledgeSourceId, 0, count)
}

/** KnowledgeSource 생성(`api/knowledge-sources/route.ts` POST) 및 수정
 *  (`api/knowledge-sources/[id]/route.ts` PATCH) 시점에 호출. OWNER 소유가 아니면
 *  조용히 no-op.
 *
 *  `previousContent`는 PATCH일 때만 넘긴다(호출측이 업데이트 **전**에 조회해둔 원본
 *  content) — 새 청크 수보다 이전 청크 수가 많으면 그 차이만큼(정확한 범위)만 정리한다.
 *  생성(POST) 시점엔 이전 content 자체가 없으므로 인자를 생략하면 정리를 건너뛴다
 *  (Reviewer REV-008 [HIGH] 대응, 파일 상단 주석 참고). */
export async function syncKnowledgeSourceToKb(knowledgeSourceId: string, previousContent?: string | null): Promise<void> {
  const ks = await prisma.knowledgeSource.findUnique({
    where: { id: knowledgeSourceId },
    include: { user: { select: { role: true } } },
  })
  if (!ks) return
  if (ks.user.role !== 'OWNER') return

  const chunks = chunkKnowledgeContent(ks.content, {
    knowledgeSourceId: ks.id,
    title: ks.title,
    notebookId: ks.notebookId,
    createdAt: ks.createdAt.toISOString(),
  })

  await upsertChunks('knowledge', ks.id, chunks)

  if (previousContent != null) {
    const previousCount = countKnowledgeChunks(previousContent)
    if (previousCount > chunks.length) {
      await deleteChunkRange('knowledge', ks.id, chunks.length, previousCount)
    }
  }
}
