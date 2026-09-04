/**
 * Recording 파생물(vault 노트 · Ask KB 청크) 재생성 트리거 — task-015 IMP-002/IMP-002b,
 * analyst §2·§4-4.
 *
 * **왜 별도 모듈인가**: `noteBuilder`(vault)와 `syncRecordingToKb`(ai/KB)는 지금까지
 * analyze 라우트가 각각 독립적으로 fire-and-forget 호출했다. 전사 수정(IMP-002)·화자명
 * 수정(IMP-002b)이라는 새 트리거가 생기면서 **같은 recordingId에 대해 서로 다른 경로에서
 * 동시에** 재생성이 시작될 수 있게 됐고, 두 재생성이 겹치면 각각이 자기 시점의 DB 스냅샷을
 * 읽으므로 늦게 시작한 쪽이 먼저 끝나 옛 상태를 최종본으로 남길 수 있다(analyst §4-4).
 * 그래서 "두 파생물 재생성을 하나의 단위로 묶고, 그 단위를 recordingId별로 직렬화하는"
 * 지점을 한 곳에 모았다 — 모든 호출 경로(analyze DONE / 세그먼트 수정 / context 저장)가
 * 이 함수만 쓰면 서로 자동으로 줄을 선다.
 *
 * 락 키는 `recording-sync:${recordingId}` — `noteBuilder` 내부가 쓰는
 * `recording:${recordingId}`, `mocBuilder`가 쓰는 `moc:${userId}`와 모두 다른 키다.
 * 중첩 획득 순서가 항상 `recording-sync:` → `recording:` → `moc:` 한 방향뿐이라 역방향
 * 대기(교착)가 생길 수 없다.
 *
 * **멱등·수렴 전제**: `noteBuilder`/`syncRecordingToKb` 둘 다 실행 시점에 DB를 다시 읽으므로
 * 마지막 실행이 항상 최신 상태로 수렴한다. 따라서 이 직렬화는 정합성의 최후 방어선이 아니라
 * "중간 상태가 최종본으로 남는" 창을 없애는 장치다.
 *
 * **실패 격리**: 두 재생성은 서로 독립적이라 한쪽 실패가 다른 쪽을 건너뛰게 하면 안 된다
 * (예: vault 디스크 오류로 KB 색인까지 통째로 누락되는 사고). 각각 개별 catch로 로깅만 하고
 * 계속 진행한다 — 호출측의 fire-and-forget 계약(`.catch(...)`)은 그대로 유지된다.
 */
import { noteBuilder } from '@/lib/vault/noteBuilder'
import { withUserLock } from '@/lib/vault/userLock'
import { syncRecordingToKb } from '@/lib/ai/kbSync'

export function recordingSyncLockKey(recordingId: string): string {
  return `recording-sync:${recordingId}`
}

/**
 * 해당 녹음의 결정적 파생물(vault 노트 + Ask KB 청크)을 현재 DB 상태 기준으로 다시 만든다.
 * LLM을 전혀 호출하지 않으므로 과금이 발생하지 않는다(analyst §2 — Analysis/MindMap 같은
 * LLM 파생물은 여기서 재실행하지 않고 stale 표시 + 사용자 수동 재분석으로 처리한다).
 *
 * @param ctx 로그 접두어에 쓰는 호출 경로 식별자(예: `api/recordings/[id]/analyze`).
 */
export function regenerateRecordingDerivatives(recordingId: string, ctx: string): Promise<void> {
  return withUserLock(recordingSyncLockKey(recordingId), async () => {
    await noteBuilder(recordingId).catch((e) => {
      console.error(`[${ctx}] vault 노트 동기화 실패 recording=${recordingId}`, e)
    })
    await syncRecordingToKb(recordingId).catch((e) => {
      console.error(`[${ctx}] KB 동기화 실패 recording=${recordingId}`, e)
    })
  })
}

/**
 * **vault 노트만** 다시 만든다(KB 재색인 없음) — `PATCH /api/recordings/[id]`의 노트북
 * 이동 전용(task-031 §3).
 *
 * **왜 KB를 건드리지 않는가**: 노트북 이동은 전사 텍스트를 한 글자도 바꾸지 않으므로
 * 재색인해도 임베딩 결과가 동일하다 — 달라지는 것은 Qdrant payload의 `metadata.notebookId`
 * 하나뿐이고, home-m4-api `/v1/kb/*`에는 "payload만 갱신"하는 경로가 없어 재색인은 곧
 * 전체 재임베딩(비용)이다. 그리고 이 metadata가 stale해지는 것은 이 경로가 처음 만드는
 * 상황이 아니다 — Notebook 삭제 시 `Recording.notebookId`가 `SetNull`되는 경로에서도
 * 이미 그대로 두고 있고, 그래서 모든 검색 경로가 **Qdrant를 후보 생성기로만 쓰고 권한·
 * 표시 근거는 DB에서 다시 읽도록**(`/v1/knowledge/search` §T′, `/api/search` 불변식1)
 * 설계돼 있다. 같은 계약을 여기서도 유지한다.
 *
 * **왜 vault는 즉시 다시 만드는가**: 노트북은 vault에서 **파일이 실제로 놓이는 폴더**이자
 * frontmatter(`notebookId`)·태그(`notebook/<slug>`)·MOC 목록의 근거라(`noteBuilder.ts`
 * `buildRecordingNoteRelPath`), 이동 후 재생성하지 않으면 옛 노트북 폴더에 노트가 남는다.
 * `noteBuilder`는 LLM을 전혀 부르지 않는 순수 DB→파일 변환이고 옛 경로 스윕
 * (`cleanupStaleNoteFiles`)과 MOC 재생성까지 스스로 하므로 과금 없이 한 번에 수렴한다.
 * 분석이 하나도 없는 녹음이면 `noteBuilder`가 조용히 no-op한다 — 파생 노트가 애초에
 * 없으므로 옳은 동작이다(그런 녹음은 MOC에도 실리지 않는다 — `mocBuilder`의
 * `analyses: { some: { status: 'DONE' } }` 조건).
 *
 * 락은 위 `regenerateRecordingDerivatives`와 **같은 키**를 쓴다 — 두 재생성이 겹칠 때
 * 늦게 시작한 쪽이 먼저 끝나 옛 스냅샷을 최종본으로 남기는 창을 없애기 위함이며,
 * 획득 순서도 `recording-sync:` → `recording:` → `moc:`로 동일해 교착이 생기지 않는다.
 */
export function regenerateRecordingVaultNote(recordingId: string, ctx: string): Promise<void> {
  return withUserLock(recordingSyncLockKey(recordingId), async () => {
    await noteBuilder(recordingId).catch((e) => {
      console.error(`[${ctx}] vault 노트 동기화 실패 recording=${recordingId}`, e)
    })
  })
}
