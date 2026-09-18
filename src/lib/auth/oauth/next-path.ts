/**
 * OAuth `nextPath` 검증 — 서버 리다이렉트용.
 *
 * TheThinker `src/lib/oauth/next-path.ts`를 그대로 이식. URL 파서 기반(sentinel origin
 * 비교) 방식을 쓰는 이유: 리터럴 문자열 블랙리스트(`startsWith('//')` 등)는 제어문자·
 * 인코딩 우회에 취약함이 이미 지적된 바 있다(그 파일 상단 주석 참고).
 *
 * task-013 — 이 값은 "딥링크가 없을 때의 로그인 직후 첫 화면"이다. 원래 `/notebooks`였는데
 * 그 라우트에 목록 페이지가 없어 404였다(task-013에서 페이지는 생겼다). 그래도
 * `/recordings/upload`로 바꾼다: 신규 가입자는 노트북·녹음이 모두 0개라 노트북 목록은
 * "새 노트북 만들기"라는 준비 단계로 이어질 뿐 핵심 가치(녹음 업로드→전사)에 곧바로 닿지
 * 못한다. 반면 업로드는 노트북 없이도(선택 입력) 바로 할 수 있는 이 앱의 첫 액션이라
 * 신규·재방문 사용자 모두에게 더 유용한 착지점이다.
 *
 * task-015 IMP-007 — task-013 시점에는 `/login`의 "Google로 계속하기" 링크가 `callbackUrl`을
 * 전달하지 않아 middleware가 딥링크를 붙여 보내도 **모든** 로그인이 위 기본값으로 착지했다
 * (딥링크 보존이 사실상 죽은 코드). 이제 `buildGoogleAuthHref()`가 로그인 화면의 쿼리를
 * `/api/auth/google`로 이어주므로 기본값은 "딥링크가 없을 때"에만 쓰인다.
 */

export const DEFAULT_NEXT_PATH = '/recordings/upload'

/** OAuth 시작 라우트(로그인 화면 링크의 target). */
export const GOOGLE_AUTH_PATH = '/api/auth/google'

const SENTINEL_ORIGIN = 'http://sentinel.local'

/**
 * 계약: 반환값은 **단 1회 적용만으로** 안전하다 — 항상 "동일 출처 절대경로"(`/`로 시작하되
 * `//`로는 시작하지 않는 문자열)이거나 `DEFAULT_NEXT_PATH`다. 따라서 어떤 base에 붙여도
 * `new URL(반환값, base).origin === new URL(base).origin`이 성립한다.
 *
 * ★ REV-015 H1 — 이 계약이 예전에는 깨져 있었다. 경로 traversal(`/..//evil.com`,
 * `/a/../..//evil.com`, `/../\evil.com`)은 sentinel origin **안에서** 해석되므로 origin 검사를
 * 통과하는데, WHATWG URL이 pathname을 `//evil.com`으로 *정규화*하고 예전 가드
 * `safePath.startsWith('/')`가 `//`도 참으로 보아 그대로 반환했다. 그 값이 실제 base에 다시
 * 붙는 순간 프로토콜 상대 URL로 해석돼 `https://evil.com/`이 된다.
 *
 * 당시 실제 오픈 리다이렉트가 없었던 이유는 소비 지점들이 sanitize를 2회 이상 적용해
 * 2회차에서 걸러졌기 때문 — 즉 **비멱등성**에 기댄 우연한 방어였다(과거 주석이 "멱등이라
 * 안전하다"고 서술한 것은 사실과 정반대였다). 지금은 아래 `//` 가드가 그 클래스를 1회차에
 * 거부하므로 안전성이 중복 호출에 의존하지 않는다. 소비 지점의 중복 sanitize는 defense in
 * depth로 그대로 유지한다 — "이제 안전하니 한 겹 빼도 된다"는 판단은 하지 말 것.
 *
 * 부수 성질로 이제 멱등(`f(f(x)) === f(x)`)이 성립하지만, 안전 근거는 멱등성이 아니라 위
 * 단일 적용 불변식이다. 두 성질 모두 `__tests__/next-path.test.ts`가 무작위 입력으로 고정한다.
 */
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
  // 반환값 자체에 거는 가드다(중간 변수 pathname이 아니라) — 향후 safePath 조립 방식이
  // 바뀌어도 "밖으로 나가는 문자열"이 항상 검사된다. `//`는 프로토콜 상대 URL로 해석되므로
  // `startsWith('/')`만으로는 부족하다(위 REV-015 H1 설명). 백슬래시 변형(`/../\evil.com`)은
  // WHATWG URL이 special scheme에서 `\`를 `/`로 정규화하므로 같은 가드에 함께 걸린다.
  if (!safePath.startsWith('/') || safePath.startsWith('//')) return DEFAULT_NEXT_PATH

  return safePath
}

/**
 * 인증 플로우 자체의 경로 — 로그인 후 돌아갈 대상이 될 수 없다. `/login?callbackUrl=/login`
 * 같은 조작된 링크로 "로그인했는데 다시 로그인 화면"이 되는 루프를 막는다(UX 가드).
 * middleware는 보호된 경로에만 `callbackUrl`을 붙이므로 정상 흐름에서는 발생하지 않는다.
 */
function isAuthFlowPath(path: string): boolean {
  return path === '/login' || path === '/invite' || path.startsWith('/api/auth/') || path === '/api/auth'
}

export type AuthPlatform = 'web' | 'app'

/**
 * task-039 — `?platform=` 파싱. 아는 값이 아니면 전부 `web`으로 수렴한다. 앱 분기(세션 쿠키
 * 대신 1회용 코드 딥링크)는 **명시적으로 `app`이라고 말한 요청에만** 적용한다.
 *
 * 이 값이 실제로 신뢰되는 자리는 서명된 OAuth state(`state.ts`)와 서명된 대기 토큰
 * (`pending.ts`) 안이다 — 콜백 URL은 Google이 그대로 되돌려주는 값이라 사용자가 조작할 수
 * 있으므로, "앱이냐 웹이냐"라는 분기를 위조 불가능한 곳에 둔다.
 */
export function parsePlatform(raw: unknown): AuthPlatform {
  return raw === 'app' ? 'app' : 'web'
}

/**
 * task-015 IMP-007 — 로그인 화면의 "Google로 계속하기" href를 만든다.
 *
 * task-039 — `platform='app'`이면 `platform=app`을 덧붙인다. 웹 경로의 출력 문자열은
 * 이전과 **한 글자도 바뀌지 않는다**(`__tests__/next-path.test.ts`·로그인 화면 회귀 테스트가
 * 그 형태를 고정하고 있다).
 *
 * ★ 오픈 리다이렉트 방어의 최종 권한은 여전히 **서버**(`/api/auth/google`의
 *   `sanitizeNextPath` → `createOAuthState`)에 있다. 이 함수는 그 검증을 대체하거나
 *   우회하지 않고, 같은 `sanitizeNextPath`를 화면 단에서 한 번 더 적용해 애초에 위험한
 *   값이 링크에 실려 나가지 않게 하는 defense in depth일 뿐이다. 링크의 target은 항상
 *   동일 출처 `/api/auth/google` 고정이므로 `callbackUrl` 값이 무엇이든 이 anchor 자체는
 *   외부로 나갈 수 없다.
 *
 * ★ 중복 sanitize를 걷어내지 말 것(REV-015 H1) — `sanitizeNextPath`의 안전성 근거는 "이중
 *   적용해도 결과가 같다(멱등)"가 **아니라** 단일 적용 불변식이다. 그 함수 주석 참조.
 *   중복 호출은 계층별 defense in depth로 의도적으로 남겨 둔 것이며, "이미 sanitize된
 *   값이니 재검증 불필요"라는 이유로 어느 한 겹을 제거하는 것은 금지한다.
 */
export function buildGoogleAuthHref(rawCallbackUrl: unknown, platform: AuthPlatform = 'web'): string {
  const platformQuery = platform === 'app' ? 'platform=app' : null

  function withPlatform(base: string, hasQuery: boolean): string {
    if (platformQuery === null) return base
    return `${base}${hasQuery ? '&' : '?'}${platformQuery}`
  }

  if (typeof rawCallbackUrl !== 'string' || rawCallbackUrl.length === 0) {
    return withPlatform(GOOGLE_AUTH_PATH, false)
  }

  const safeNext = sanitizeNextPath(rawCallbackUrl)
  if (safeNext === DEFAULT_NEXT_PATH || isAuthFlowPath(safeNext)) {
    return withPlatform(GOOGLE_AUTH_PATH, false)
  }

  return withPlatform(`${GOOGLE_AUTH_PATH}?callbackUrl=${encodeURIComponent(safeNext)}`, true)
}
