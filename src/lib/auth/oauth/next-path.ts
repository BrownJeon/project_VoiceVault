/**
 * OAuth `nextPath` 검증 — 서버 리다이렉트용.
 *
 * TheThinker `src/lib/oauth/next-path.ts`를 그대로 이식. URL 파서 기반(sentinel origin
 * 비교) 방식을 쓰는 이유: 리터럴 문자열 블랙리스트(`startsWith('//')` 등)는 제어문자·
 * 인코딩 우회에 취약함이 이미 지적된 바 있다(그 파일 상단 주석 참고).
 */

export const DEFAULT_NEXT_PATH = '/notebooks'

const SENTINEL_ORIGIN = 'http://sentinel.local'

export function sanitizeNextPath(raw: unknown): string {
  if (typeof raw !== 'string' || raw.length === 0) return DEFAULT_NEXT_PATH

  // Defense in depth: 제어문자(C0 + DEL)는 파싱 시도 전에 명시적으로 거부(strip이 아니라 reject).
  if (/[\x00-\x1f\x7f]/.test(raw)) return DEFAULT_NEXT_PATH

  let parsed: URL
  try {
    parsed = new URL(raw, SENTINEL_ORIGIN)
  } catch {
    return DEFAULT_NEXT_PATH
  }

  if (parsed.origin !== SENTINEL_ORIGIN) return DEFAULT_NEXT_PATH

  const safePath = `${parsed.pathname}${parsed.search}${parsed.hash}`
  if (!safePath.startsWith('/')) return DEFAULT_NEXT_PATH

  return safePath
}
