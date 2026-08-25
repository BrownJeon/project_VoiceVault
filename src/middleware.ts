import { NextResponse, type NextRequest } from 'next/server'
import { SESSION_COOKIE_NAME, verifyJwt } from '@/lib/jwt'

/**
 * 인증 없이 접근 가능한 경로. 이 목록에 없는 모든 경로는 기본적으로 보호 대상이다 —
 * 화이트리스트 방식(TheThinker `src/middleware.ts` 이식)이라 앞으로 추가될 모든 화면이
 * 매처를 넓게 잡아 자동으로 보호된다(블랙리스트로 개별 라우트를 나열하면 신규 라우트
 * 추가 시 보호 누락 위험이 있음).
 *
 * `/shared/[token]`(Phase 8 ShareLink 공개 열람)은 로그인 없이 여는 게 기능 목적 자체라
 * 여기 추가한다 — Phase 0 시점엔 라우트가 아직 없어도 매처를 넓게 등록해 둔다.
 */
const PUBLIC_PATHS = new Set(['/', '/login', '/invite'])
const PUBLIC_PREFIXES = ['/shared/']

/**
 * `src/lib/jwt.ts`만 import한다 — `src/lib/auth.ts`(Prisma·`jsonwebtoken` 포함)를 여기서
 * import하면 안 된다(Edge Runtime에서 `jsonwebtoken`의 `jwt.verify()`가
 * "The edge runtime does not support Node.js 'crypto' module"로 크래시하는 것이
 * TheThinker에서 실측 확인됨 — `src/lib/jwt.ts` 상단 주석 참고).
 *
 * 미들웨어는 "유효한 토큰이 있는가"만 판단해 통과/리다이렉트를 결정하고, role 등 상세
 * 정보는 각 페이지/API 라우트가 `src/lib/auth.ts`의 `auth()`(Node.js 런타임)로 다시 확인한다.
 */
export async function middleware(req: NextRequest) {
  const { pathname } = req.nextUrl
  const isPublic = PUBLIC_PATHS.has(pathname) || PUBLIC_PREFIXES.some((p) => pathname.startsWith(p))

  const token = req.cookies.get(SESSION_COOKIE_NAME)?.value
  const payload = token ? await verifyJwt(token) : null

  if (isPublic || payload) {
    return NextResponse.next()
  }

  const loginUrl = new URL('/login', req.nextUrl.origin)
  loginUrl.searchParams.set('callbackUrl', pathname)
  return NextResponse.redirect(loginUrl)
}

export const config = {
  // API 라우트는 각 핸들러가 자체적으로 auth()로 인증하므로 미들웨어에서는 페이지
  // 라우트만 다룬다 — API에 리다이렉트 응답을 보내면 fetch 클라이언트가 JSON 대신
  // 로그인 HTML을 받게 되는 문제 방지. 정적 자산도 제외한다.
  matcher: ['/((?!api|_next/static|_next/image|favicon.ico).*)'],
}
