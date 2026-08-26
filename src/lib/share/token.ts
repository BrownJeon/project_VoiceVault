/**
 * `ShareLink.token` 생성 — developer.md 금기 "예측 가능한 방식(순번 등) 생성 금지 —
 * `crypto.randomBytes`류만" + `prisma/schema.prisma`의 `ShareLink.token` 주석
 * "crypto.randomBytes(24) 등 추측 불가능한 값만" 그대로 구현.
 *
 * `base64url`(RFC 4648 §5)을 쓴다 — 표준 base64의 `+`/`/`가 URL 경로(`/shared/[token]`)에
 * 그대로 들어가면 인코딩 문제가 생기므로, URL-safe 문자만 쓰는 인코딩을 선택했다. 24바이트는
 * base64url로 32자가 된다.
 */
import { randomBytes } from 'node:crypto'

const TOKEN_BYTES = 24

export function generateShareToken(): string {
  return randomBytes(TOKEN_BYTES).toString('base64url')
}
