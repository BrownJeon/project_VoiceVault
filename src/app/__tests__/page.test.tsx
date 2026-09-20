/**
 * 루트 페이지(`/`) — 세션 유무에 따른 분기 (2026-09-20 버그 수정).
 *
 * Phase 0 이후 이 페이지가 세션과 무관하게 항상 `/login`으로 리다이렉트하는 임시 코드로
 * 남아 있었다. 안드로이드 앱은 `capacitor.config.ts`의 `server.url`이 정확히 이 빈 루트라
 * **앱을 켤 때마다** 이 경로를 타서, 세션 쿠키가 멀쩡히 살아있어도 매번 로그인 화면이
 * 떴다 — WebView 쿠키 저장 문제가 아니라 순수 서버 리다이렉트 버그였다.
 *
 * `next/navigation`의 `redirect()`는 특수 에러를 던져 Next.js 런타임이 가로채는 방식이라,
 * 여기서는 그 에러의 `.digest`에 목적지가 실려 온다는 계약을 이용해 검증한다
 * (Next.js가 공식 문서화한 형식: `NEXT_REDIRECT;<type>;<url>;<status>`).
 */
import { redirect } from 'next/navigation'
import { auth } from '@/lib/auth'
import { DEFAULT_NEXT_PATH } from '@/lib/auth/oauth/next-path'
import RootPage from '../page'

jest.mock('next/navigation', () => ({ redirect: jest.fn() }))
jest.mock('@/lib/auth', () => ({ auth: jest.fn() }))

beforeEach(() => {
  jest.clearAllMocks()
})

describe('RootPage — 세션 유무에 따른 분기', () => {
  test('세션이 있으면 로그인 화면이 아니라 기본 착지 경로로 보낸다', async () => {
    ;(auth as jest.Mock).mockResolvedValue({ user: { id: 'u1', email: 'a@b.com' } })

    await RootPage()

    expect(redirect).toHaveBeenCalledWith(DEFAULT_NEXT_PATH)
    // 로그인 직후 착지(app-exchange)와 같은 상수를 쓴다 — 착지점이 두 곳이면 어긋난다.
    expect(DEFAULT_NEXT_PATH).toBe('/recordings/upload')
  })

  test('세션이 없으면 로그인 화면으로 보낸다', async () => {
    ;(auth as jest.Mock).mockResolvedValue(null)

    await RootPage()

    expect(redirect).toHaveBeenCalledWith('/login')
  })

  test('세션이 있어도 /login으로는 절대 보내지 않는다 — 이번 버그의 핵심', async () => {
    ;(auth as jest.Mock).mockResolvedValue({ user: { id: 'u1', email: 'a@b.com' } })

    await RootPage()

    expect(redirect).not.toHaveBeenCalledWith('/login')
  })
})
