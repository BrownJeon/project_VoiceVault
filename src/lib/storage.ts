/**
 * 녹음 파일 저장 경로 헬퍼 — `bjj-trainning/backend/src/services/storage.js` 패턴 이식
 * (task-002 지시사항: "파일 저장은 `files/voicevault/users/<userId>/recordings/<id>/
 * original.<ext>`, bjj `storage.js` 패턴"). bjj는 `DEFAULT_USER` 문자열 하드코딩이
 * 있었지만 VoiceVault는 멀티유저라 userId를 항상 필수 인자로 받는다(bjj의
 * `getLongVideoFramesDir` 패턴과 동일 — 신규 함수는 필수 인자로 시작).
 */
import path from 'node:path'
import fs from 'node:fs/promises'
import { USERS_ROOT, assertSafePathSegment } from '@/lib/dataPaths'

/**
 * REV-017 M-1 — `userId`·`recordingId`는 **둘 다 경로 구성요소**이므로 둘 다 검증한다.
 *
 * task-017 전까지 이 함수의 무검증은 사실상 무해했다. 하지만 vault가
 * `users/<userId>/knowledge-vault/`로 들어오면서 녹음 디렉터리와 vault가 **같은 부모를
 * 공유**하게 됐고, 그 결과 `recordingId`에 `../knowledge-vault` 류가 들어오면
 * `api/recordings/[id]/route.ts:114`의 `fs.rm(..., { recursive: true })`가 vault를 통째로
 * 지울 수 있는 **형태**가 처음 생겼다(현재는 DB 소유권 검증이 앞서서 도달 불가 —
 * 실제 악용 경로는 확인되지 않았다. 이건 심층 방어다).
 *
 * 더 현실적인 이유는 **비대칭 제거**다: `vault/paths.ts`는 규칙을 벗어나면 fail-closed로
 * 멈추는데 이쪽만 무엇이든 그대로 쓰면, id 체계가 바뀌었을 때 녹음은 계속 저장되는데
 * vault 동기화만 조용히 끊기는 상태가 된다.
 *
 * 판정 규칙은 `@/lib/dataPaths`가 단독 소유한다 — 규칙이 두 벌로 갈라지면 한쪽만 완화됐을 때
 * 조용히 약해지기 때문이다.
 *
 * `ext`는 검증 대상에 넣지 않았다: 유일한 호출부(`api/recordings/route.ts:118`)가
 * `safeExt()`로 `ALLOWED_EXT` 화이트리스트를 이미 통과시킨 값만 넘긴다(불일치 시 `.m4a`로
 * 폴백). 이번 라운드 범위(userId·recordingId) 밖이기도 하다.
 */
export function getRecordingDir(userId: string, recordingId: string): string {
  return path.join(
    USERS_ROOT,
    assertSafePathSegment(userId, 'userId'),
    'recordings',
    assertSafePathSegment(recordingId, 'recordingId'),
  )
}

/** `ext`는 점 포함/미포함 둘 다 허용(`.wav` 또는 `wav`). */
export function getOriginalPath(userId: string, recordingId: string, ext: string): string {
  const normalizedExt = ext.startsWith('.') ? ext : `.${ext}`
  return path.join(getRecordingDir(userId, recordingId), `original${normalizedExt}`)
}

export async function ensureRecordingDir(userId: string, recordingId: string): Promise<string> {
  const dir = getRecordingDir(userId, recordingId)
  await fs.mkdir(dir, { recursive: true })
  return dir
}
