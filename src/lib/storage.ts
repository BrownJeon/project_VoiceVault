/**
 * 녹음 파일 저장 경로 헬퍼 — `bjj-trainning/backend/src/services/storage.js` 패턴 이식
 * (task-002 지시사항: "파일 저장은 `files/voicevault/users/<userId>/recordings/<id>/
 * original.<ext>`, bjj `storage.js` 패턴"). bjj는 `DEFAULT_USER` 문자열 하드코딩이
 * 있었지만 VoiceVault는 멀티유저라 userId를 항상 필수 인자로 받는다(bjj의
 * `getLongVideoFramesDir` 패턴과 동일 — 신규 함수는 필수 인자로 시작).
 */
import path from 'node:path'
import fs from 'node:fs/promises'

const FILES_ROOT = '/home/brownjeon/NFS/homes/brownjeon/project/files/voicevault'

export function getRecordingDir(userId: string, recordingId: string): string {
  return path.join(FILES_ROOT, 'users', userId, 'recordings', recordingId)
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
