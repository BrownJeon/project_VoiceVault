/**
 * OAuth 설정 — Google 전용 (계획서 "인증 & 가입 게이트" 절).
 *
 * TheThinker(`src/lib/oauth/config.ts`)는 google/github 대칭 지원용으로 `[provider]`
 * 동적 세그먼트를 쓰지만, VoiceVault 계획서 디렉토리 구조는 `api/auth/google/callback`
 * 고정 경로만 명시한다 — 다른 프로바이더 계획이 없으므로 동적 세그먼트를 들이지 않는다.
 *
 * 값은 매 호출 시점에 `process.env`에서 읽는다 — 모듈 top-level 캡처는 pm2
 * `--update-env`로 값을 넣어도 이미 뜬 프로세스가 옛 값을 계속 들고 있게 만든다.
 */

function readEnv(name: string): string | null {
  const v = process.env[name]
  if (typeof v !== 'string') return null
  const t = v.trim()
  return t.length > 0 ? t : null
}

/** 콜백 베이스 URL. 끝의 `/`는 제거 — `${base}/api/auth/google/callback`이 `//api/...`가 되면
 * Google Cloud Console에 등록한 redirect_uri와 문자열이 어긋나 인증이 통째로 실패한다. */
export function getCallbackBase(): string | null {
  const raw = readEnv('OAUTH_CALLBACK_BASE')
  return raw === null ? null : raw.replace(/\/+$/, '')
}

export interface OAuthCredentials {
  clientId: string
  clientSecret: string
}

/** Google 자격증명. 하나라도 비면 null(=미설정). 값 자체는 어디에도 로그하지 않는다. */
export function getGoogleCredentials(): OAuthCredentials | null {
  const clientId = readEnv('GOOGLE_CLIENT_ID')
  const clientSecret = readEnv('GOOGLE_CLIENT_SECRET')
  if (clientId === null || clientSecret === null) return null
  return { clientId, clientSecret }
}

/** 로그인 화면에 Google 버튼을 노출할지 판단(콜백 베이스+자격증명 모두 있어야 함). */
export function isGoogleLoginEnabled(): boolean {
  return getCallbackBase() !== null && getGoogleCredentials() !== null
}

/** Google 콘솔에 등록해야 하는 redirect_uri. 리다이렉트·토큰교환 양쪽이 같은 값을 써야 한다. */
export function buildGoogleRedirectUri(base: string): string {
  return `${base}/api/auth/google/callback`
}
