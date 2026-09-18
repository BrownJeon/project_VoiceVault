/**
 * GET /api/auth/google/callback — Google OAuth 콜백.
 *
 * ★ TheThinker `src/app/api/auth/[provider]/callback/route.ts`와 동일 원칙으로 공유
 *   패키지 어댑터(`adapters/nextjs.js`)의 `?token=` 리다이렉트를 쓰지 않는다 —
 *   localStorage 토큰은 XSS로 읽히고, URL 쿼리에 실리면 브라우저 히스토리·Referer·
 *   nginx 액세스 로그에 30일짜리 로그인 자격증명이 평문으로 남는다. 여기서
 *   `setSessionCookie()`로 기존 httpOnly 쿠키 세션을 그대로 발급한다.
 *
 * ★ StockInvest T-009의 판정 순서(계정 탈취 방지 핵심)를 그대로 따른다:
 *   1) (provider, oauthId) 일치 → 로그인
 *   2) 미검증 이메일 → 연결도 생성도 거부(fail-closed)
 *   3) 검증된 이메일이 기존 계정과 일치 → 연결 후 로그인(Owner seed 계정이 이 경로로 매칭)
 *   4) 그 외(신규) → 계정을 여기서 만들지 않는다. 초대코드 대기 쿠키를 발급하고
 *      `/invite` 화면으로 보낸다 — `POST /api/auth/complete`가 초대코드를 통과시켜야만
 *      비로소 계정이 생성된다(`oauth/complete-gate.ts`).
 *
 * ★ task-039 — `platform=app`(state에 서명돼 있음)이면 성공 시 세션 쿠키 대신 60초·1회용
 *   `AppAuthCode`를 발급하고 `voicevault://auth/callback?code=`로 302한다. Custom Tab에서
 *   발급한 쿠키는 앱 WebView로 오지 않기 때문이다. 신규 가입은 앱에서도 `/invite`(Custom Tab
 *   안)를 거치고, 딥링크 전환은 `POST /api/auth/complete`가 담당한다.
 */
import { NextResponse } from 'next/server'
import type { NextRequest } from 'next/server'
import { setSessionCookie } from '@/lib/session'
import {
  buildAppCallbackDeepLink,
  buildGoogleRedirectUri,
  getCallbackBase,
  getGoogleCredentials,
} from '@/lib/auth/oauth/config'
import { fetchGoogleProfile } from '@/lib/auth/oauth/providers'
import { getClearOAuthStateCookieOptions, OAUTH_STATE_COOKIE, verifyOAuthState } from '@/lib/auth/oauth/state'
import { getPendingCookieOptions, OAUTH_PENDING_COOKIE, signPendingSignup } from '@/lib/auth/oauth/pending'
import { findUserByEmail, findUserByOAuth, linkOAuthToUser, maskEmail } from '@/lib/auth/oauth/users'
import { issueAppAuthCode } from '@/lib/auth/oauth/app-code'
import type { AuthPlatform } from '@/lib/auth/oauth/next-path'

export const dynamic = 'force-dynamic'

/** 공개 canonical 주소(OAUTH_CALLBACK_BASE)를 우선 쓴다 — nginx 리버스 프록시 뒤에서
 * `req.nextUrl.origin`이 내부 바인딩 주소로 잡힐 가능성을 배제하기 위함. */
function internalUrl(req: NextRequest, path: string): URL {
  const base = getCallbackBase()
  return new URL(path, base ?? req.nextUrl.origin)
}

function clearState(res: NextResponse): NextResponse {
  res.cookies.set({ name: OAUTH_STATE_COOKIE, value: '', ...getClearOAuthStateCookieOptions() })
  return res
}

/**
 * 커스텀 스킴 302. `NextResponse.redirect()`를 쓰지 않는다 — 그 헬퍼는 인자를 `new URL()`로
 * 재파싱해 검증하는데, http(s)가 아닌 스킴에 대한 동작이 Next 버전에 묶인 계약이다.
 * `Location` 헤더를 직접 세팅하면 그 의존이 사라진다(값은 `buildAppCallbackDeepLink`가
 * 스킴 문법까지 검증해 조립한 문자열뿐이다).
 */
function deepLinkRedirect(url: string): NextResponse {
  return new NextResponse(null, { status: 302, headers: { Location: url } })
}

/**
 * 실패는 고정 코드로만 알린다. provider 원문 오류 메시지는 URL에 절대 싣지 않는다(서버 로그에만).
 * 앱 흐름이면 웹 로그인 화면 대신 딥링크로 오류를 돌려준다 — Custom Tab에 웹 로그인 화면을
 * 남기면 사용자가 앱과 분리된 세션을 만들게 된다.
 */
function failRedirect(req: NextRequest, code: string, platform: AuthPlatform = 'web'): NextResponse {
  if (platform === 'app') {
    return clearState(deepLinkRedirect(buildAppCallbackDeepLink({ error: code })))
  }
  const url = internalUrl(req, '/login')
  url.searchParams.set('oauth_error', code)
  return clearState(NextResponse.redirect(url))
}

/**
 * 로그인 성공 — 웹은 세션 쿠키, 앱은 1회용 코드 딥링크.
 * 앱 경로에서 세션 쿠키를 심지 않는 것이 핵심이다: 이 응답을 받는 것은 Custom Tab이지
 * 앱 WebView가 아니라서, 쿠키를 심어도 앱은 로그아웃 상태인 채 브라우저에만 세션이 남는다.
 */
async function loginRedirect(
  req: NextRequest,
  user: { id: string; email: string },
  nextPath: string,
  platform: AuthPlatform,
): Promise<NextResponse> {
  if (platform === 'app') {
    const code = await issueAppAuthCode(user.id)
    return clearState(deepLinkRedirect(buildAppCallbackDeepLink({ code })))
  }
  const res = clearState(NextResponse.redirect(internalUrl(req, nextPath)))
  setSessionCookie(res, { userId: user.id, email: user.email })
  return res
}

export async function GET(req: NextRequest) {
  const sp = req.nextUrl.searchParams

  // state 검증 전에는 platform을 알 수 없다 — 그 전 단계의 실패는 웹 흐름으로 수렴시킨다.
  // (실패를 앱 딥링크로 돌리려면 "이 요청이 앱에서 시작됐다"가 서명으로 확인돼야 하는데,
  //  state가 깨진 시점에는 그 근거가 없다.)
  const stateCheck = verifyOAuthState(sp.get('state'), req.cookies.get(OAUTH_STATE_COOKIE)?.value ?? null)
  const platform: AuthPlatform = stateCheck.ok ? stateCheck.platform : 'web'

  const base = getCallbackBase()
  const creds = getGoogleCredentials()
  if (base === null || creds === null) return failRedirect(req, 'not_configured', platform)

  // 사용자가 동의 화면에서 취소한 경우도 여기로 온다 — 오류가 아니라 취소로 안내한다.
  const providerError = sp.get('error')
  if (providerError) {
    console.warn(`[oauth] google 제공자 오류/취소: ${providerError}`)
    return failRedirect(req, providerError === 'access_denied' ? 'cancelled' : 'failed', platform)
  }

  const code = sp.get('code')
  if (!code) return failRedirect(req, 'failed', platform)

  if (!stateCheck.ok) {
    console.warn(`[oauth] google state 검증 실패: ${stateCheck.reason}`)
    return failRedirect(req, 'invalid_state', platform)
  }

  try {
    const profile = await fetchGoogleProfile({
      code,
      clientId: creds.clientId,
      clientSecret: creds.clientSecret,
      redirectUri: buildGoogleRedirectUri(base),
    })

    // 1) 이미 이 Google 신원으로 가입된 회원
    const byOAuth = await findUserByOAuth(profile.providerId)
    if (byOAuth) {
      return await loginRedirect(req, byOAuth, stateCheck.nextPath, platform)
    }

    // 2) 미검증 이메일 — 연결·생성 모두 거부(fail-closed, 계정 탈취 방지 핵심)
    if (!profile.emailVerified) {
      console.warn(`[oauth] google 미검증 이메일 거부 (${maskEmail(profile.email)}) — 연결·생성 모두 차단`)
      return failRedirect(req, 'email_unverified', platform)
    }

    // 3) 검증된 이메일이 기존 계정과 일치 → 연결(Owner seed 계정이 최초 로그인 시 여기로 매칭)
    const byEmail = await findUserByEmail(profile.email)
    if (byEmail) {
      const linked = await linkOAuthToUser(byEmail.id, profile)
      console.log(`[oauth] google 계정 연결 user=${linked.id} role=${linked.role} (${maskEmail(profile.email)})`)
      return await loginRedirect(req, linked, stateCheck.nextPath, platform)
    }

    // 4) 신규 — 계정을 여기서 만들지 않는다(초대코드 게이트, complete-gate.ts).
    //    앱에서도 이 화면은 Custom Tab 안에서 뜬다. 딥링크 전환은 가입이 실제로 끝나는
    //    `POST /api/auth/complete`가 맡으므로, 여기서는 platform을 대기 토큰에 실어만 둔다.
    const res = clearState(NextResponse.redirect(internalUrl(req, '/invite')))
    res.cookies.set({
      name: OAUTH_PENDING_COOKIE,
      value: signPendingSignup(profile, stateCheck.nextPath, platform),
      ...getPendingCookieOptions(),
    })
    console.log(`[oauth] google 신규 — 초대코드 대기 (${maskEmail(profile.email)}) platform=${platform}`)
    return res
  } catch (e) {
    // 제공자 원문 오류는 서버 로그에만. 사용자에겐 고정 코드만 준다.
    console.error('[oauth] google 콜백 실패:', e instanceof Error ? e.message : String(e))
    return failRedirect(req, 'failed', platform)
  }
}
