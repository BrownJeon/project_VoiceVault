/**
 * GET /api/auth/google — Google 인가 화면으로 리다이렉트.
 * TheThinker `src/app/api/auth/[provider]/route.ts` 패턴을 Google 단일 프로바이더로 고정.
 *
 * 쿼리: `callbackUrl`(로그인 후 돌아갈 내부 경로), `platform=web|app`(task-039).
 * 두 값 모두 **서명된 state 안에** 실어 보낸다 — 콜백 URL은 Google이 그대로 되돌려주는
 * 값이라 사용자가 조작할 수 있으므로, 앱 분기 판단을 위조 불가능한 곳에 둔다.
 */
import { NextResponse } from 'next/server'
import type { NextRequest } from 'next/server'
import { buildGoogleRedirectUri, getCallbackBase, getGoogleCredentials } from '@/lib/auth/oauth/config'
import { buildGoogleAuthorizeUrl } from '@/lib/auth/oauth/providers'
import { createOAuthState, getOAuthStateCookieOptions, OAUTH_STATE_COOKIE } from '@/lib/auth/oauth/state'
import { parsePlatform, sanitizeNextPath } from '@/lib/auth/oauth/next-path'

export const dynamic = 'force-dynamic'

export async function GET(req: NextRequest) {
  const base = getCallbackBase()
  const creds = getGoogleCredentials()
  if (base === null || creds === null) {
    return NextResponse.json(
      { error: 'Google OAuth is not configured', code: 'NOT_CONFIGURED' },
      { status: 503 },
    )
  }

  const nextPath = sanitizeNextPath(req.nextUrl.searchParams.get('callbackUrl'))
  const platform = parsePlatform(req.nextUrl.searchParams.get('platform'))
  const { state, nonce } = createOAuthState(nextPath, platform)

  const authorizeUrl = buildGoogleAuthorizeUrl({
    clientId: creds.clientId,
    redirectUri: buildGoogleRedirectUri(base),
    state,
  })

  const res = NextResponse.redirect(authorizeUrl)
  res.cookies.set({ name: OAUTH_STATE_COOKIE, value: nonce, ...getOAuthStateCookieOptions() })
  return res
}
