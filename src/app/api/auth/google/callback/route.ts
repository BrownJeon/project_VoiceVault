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
 */
import { NextResponse } from 'next/server'
import type { NextRequest } from 'next/server'
import { setSessionCookie } from '@/lib/session'
import { buildGoogleRedirectUri, getCallbackBase, getGoogleCredentials } from '@/lib/auth/oauth/config'
import { fetchGoogleProfile } from '@/lib/auth/oauth/providers'
import { getClearOAuthStateCookieOptions, OAUTH_STATE_COOKIE, verifyOAuthState } from '@/lib/auth/oauth/state'
import { getPendingCookieOptions, OAUTH_PENDING_COOKIE, signPendingSignup } from '@/lib/auth/oauth/pending'
import { findUserByEmail, findUserByOAuth, linkOAuthToUser, maskEmail } from '@/lib/auth/oauth/users'

export const dynamic = 'force-dynamic'

/** 공개 canonical 주소(OAUTH_CALLBACK_BASE)를 우선 쓴다 — nginx 리버스 프록시 뒤에서
 * `req.nextUrl.origin`이 내부 바인딩 주소로 잡힐 가능성을 배제하기 위함. */
function internalUrl(req: NextRequest, path: string): URL {
  const base = getCallbackBase()
  return new URL(path, base ?? req.nextUrl.origin)
}

/** 실패는 고정 코드로만 알린다. provider 원문 오류 메시지는 URL에 절대 싣지 않는다(서버 로그에만). */
function failRedirect(req: NextRequest, code: string): NextResponse {
  const url = internalUrl(req, '/login')
  url.searchParams.set('oauth_error', code)
  const res = NextResponse.redirect(url)
  res.cookies.set({ name: OAUTH_STATE_COOKIE, value: '', ...getClearOAuthStateCookieOptions() })
  return res
}

export async function GET(req: NextRequest) {
  const base = getCallbackBase()
  const creds = getGoogleCredentials()
  if (base === null || creds === null) return failRedirect(req, 'not_configured')

  const sp = req.nextUrl.searchParams

  // 사용자가 동의 화면에서 취소한 경우도 여기로 온다 — 오류가 아니라 취소로 안내한다.
  const providerError = sp.get('error')
  if (providerError) {
    console.warn(`[oauth] google 제공자 오류/취소: ${providerError}`)
    return failRedirect(req, providerError === 'access_denied' ? 'cancelled' : 'failed')
  }

  const code = sp.get('code')
  if (!code) return failRedirect(req, 'failed')

  const stateCheck = verifyOAuthState(sp.get('state'), req.cookies.get(OAUTH_STATE_COOKIE)?.value ?? null)
  if (!stateCheck.ok) {
    console.warn(`[oauth] google state 검증 실패: ${stateCheck.reason}`)
    return failRedirect(req, 'invalid_state')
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
      const res = NextResponse.redirect(internalUrl(req, stateCheck.nextPath))
      res.cookies.set({ name: OAUTH_STATE_COOKIE, value: '', ...getClearOAuthStateCookieOptions() })
      setSessionCookie(res, { userId: byOAuth.id, email: byOAuth.email })
      return res
    }

    // 2) 미검증 이메일 — 연결·생성 모두 거부(fail-closed, 계정 탈취 방지 핵심)
    if (!profile.emailVerified) {
      console.warn(`[oauth] google 미검증 이메일 거부 (${maskEmail(profile.email)}) — 연결·생성 모두 차단`)
      return failRedirect(req, 'email_unverified')
    }

    // 3) 검증된 이메일이 기존 계정과 일치 → 연결(Owner seed 계정이 최초 로그인 시 여기로 매칭)
    const byEmail = await findUserByEmail(profile.email)
    if (byEmail) {
      const linked = await linkOAuthToUser(byEmail.id, profile)
      console.log(`[oauth] google 계정 연결 user=${linked.id} role=${linked.role} (${maskEmail(profile.email)})`)
      const res = NextResponse.redirect(internalUrl(req, stateCheck.nextPath))
      res.cookies.set({ name: OAUTH_STATE_COOKIE, value: '', ...getClearOAuthStateCookieOptions() })
      setSessionCookie(res, { userId: linked.id, email: linked.email })
      return res
    }

    // 4) 신규 — 계정을 여기서 만들지 않는다(초대코드 게이트, complete-gate.ts).
    const url = internalUrl(req, '/invite')
    const res = NextResponse.redirect(url)
    res.cookies.set({ name: OAUTH_STATE_COOKIE, value: '', ...getClearOAuthStateCookieOptions() })
    res.cookies.set({
      name: OAUTH_PENDING_COOKIE,
      value: signPendingSignup(profile, stateCheck.nextPath),
      ...getPendingCookieOptions(),
    })
    console.log(`[oauth] google 신규 — 초대코드 대기 (${maskEmail(profile.email)})`)
    return res
  } catch (e) {
    // 제공자 원문 오류는 서버 로그에만. 사용자에겐 고정 코드만 준다.
    console.error('[oauth] google 콜백 실패:', e instanceof Error ? e.message : String(e))
    return failRedirect(req, 'failed')
  }
}
