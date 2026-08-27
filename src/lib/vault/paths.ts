/**
 * Obsidian vault 루트 + 경로 탈출 방지 2차 방어선.
 *
 * `storage.ts`(`FILES_ROOT`)와 동일한 이유로 절대경로를 하드코딩한다 — 실행 cwd는
 * `~/.node-local/voicevault`이지만(top-of-repo CLAUDE.md "빌드/실행" 절) vault는 고정
 * 위치에 있어야 Obsidian이 열 수 있다 — cwd 상대경로에 의존하지 않는다.
 *
 * 2026-08-27 위치 변경: `VoiceVault/knowledge-vault/`(소스 트리 안) →
 * `files/voicevault/knowledge-vault/`(원본 음성과 같은 데이터 루트). 사용자 지시이며
 * 근거도 분명하다 — vault는 런타임에 쌓이는 **데이터**이지 소스가 아니라서, 원본 음성
 * (`FILES_ROOT`)과 같은 곳에 둬야 백업·이관·용량 관리가 한 덩어리로 움직인다. 소스
 * 트리 안에 두면 git 추적 대상 경로에 데이터가 섞여 `.gitignore`로 계속 막아야 한다.
 */
import path from 'node:path'

export const VAULT_ROOT = '/home/brownjeon/NFS/homes/brownjeon/project/files/voicevault/knowledge-vault'

/**
 * `VAULT_ROOT` 하위 경로만 만들어내는 방어적 resolver — developer.md 지시("경로 탈출
 * 방지가 최우선")에 따른 2차 안전장치. `slugFile`(1차 방어)이 이미 세그먼트 안에
 * 경로 구분자·`..`/`.` 단독 세그먼트를 만들 수 없게 하지만, 상위 계층의 실수(예: slug를
 * 거치지 않은 원본 문자열을 실수로 전달)를 가정해 여기서도 최종 절대경로를 검증한다.
 */
export function resolveVaultPath(...segments: string[]): string {
  const resolved = path.resolve(VAULT_ROOT, ...segments)
  const rootWithSep = VAULT_ROOT.endsWith(path.sep) ? VAULT_ROOT : `${VAULT_ROOT}${path.sep}`
  if (resolved !== VAULT_ROOT && !resolved.startsWith(rootWithSep)) {
    throw new Error(`[vault] 경로 탈출 시도 차단: ${segments.join('/')}`)
  }
  return resolved
}
