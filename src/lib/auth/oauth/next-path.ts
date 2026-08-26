/**
 * OAuth `nextPath` 검증 — 서버 리다이렉트용.
 *
 * TheThinker `src/lib/oauth/next-path.ts`를 그대로 이식. URL 파서 기반(sentinel origin
 * 비교) 방식을 쓰는 이유: 리터럴 문자열 블랙리스트(`startsWith('//')` 등)는 제어문자·
 * 인코딩 우회에 취약함이 이미 지적된 바 있다(그 파일 상단 주석 참고).
 *
 * task-013 — `/login` 화면의 "Google로 계속하기" 링크가 `callbackUrl` 쿼리를 붙이지
 * 않으므로(middleware가 보호된 경로에서 리다이렉트할 때만 붙는다) 실질적으로 거의 모든
 * 로그인·신규가입이 이 기본값으로 도착한다 — 즉 이 값이 사실상 "로그인 직후 첫 화면"이다.
 * 원래 `/notebooks`였는데 그 라우트에 목록 페이지가 없어 404였다(이번 task로 페이지는
 * 생겼다). 그래도 `/recordings/upload`로 바꾼다: 신규 가입자는 노트북·녹음이 모두 0개라
 * 노트북 목록은 "새 노트북 만들기"라는 준비 단계로 이어질 뿐 핵심 가치(녹음 업로드→전사)에
 * 곧바로 닿지 못한다. 반면 업로드는 노트북 없이도(선택 입력) 바로 할 수 있는 이 앱의 첫
 * 액션이라 신규·재방문 사용자 모두에게 더 유용한 착지점이다.
 */

export const DEFAULT_NEXT_PATH = '/recordings/upload'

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
