/**
 * task-029 QA — S8(mode 잘못된 값 → 400, 빈 q → 200) + 보너스(세션 없음 → 401).
 */
jest.mock('@/lib/auth', () => ({ auth: jest.fn() }))
jest.mock('@/lib/db', () => ({
  prisma: {
    $queryRaw: jest.fn(),
    recording: { findMany: jest.fn() },
  },
}))
jest.mock('@/lib/ai/kbClient', () => ({
  ...jest.requireActual('@/lib/ai/kbClient'),
  kbSearch: jest.fn(),
}))

import { NextRequest } from 'next/server'
import { auth } from '@/lib/auth'
import { kbSearch } from '@/lib/ai/kbClient'
import { GET } from '../route'

const SESSION = { user: { id: 'user-A', email: 'a@test.com', name: null, role: 'OWNER' } }

function req(qs: string): NextRequest {
  return new NextRequest(`http://localhost/api/search?${qs}`)
}

beforeEach(() => {
  jest.clearAllMocks()
})

describe('S8 — mode/q 입력 검증', () => {
  test('mode=fuzzy처럼 정의되지 않은 값 → 400', async () => {
    ;(auth as jest.Mock).mockResolvedValue(SESSION)

    const res = await GET(req('q=가드&mode=fuzzy'))
    const body = await res.json()

    expect(res.status).toBe(400)
    expect(body.error).toContain('mode')
    expect(kbSearch).not.toHaveBeenCalled()
  })

  test('빈 q(공백만) → 200 + 빈 결과, 레그 자체를 실행하지 않는다', async () => {
    ;(auth as jest.Mock).mockResolvedValue(SESSION)

    const res = await GET(req('q=%20%20'))
    const body = await res.json()

    expect(res.status).toBe(200)
    expect(body.ok).toBe(true)
    expect(body.results).toEqual([])
    expect(body.mode).toBeNull()
    expect(kbSearch).not.toHaveBeenCalled()
  })

  test('q 파라미터 자체가 없으면 → 200 + 빈 결과(빈 q와 동일 취급)', async () => {
    ;(auth as jest.Mock).mockResolvedValue(SESSION)

    const res = await GET(req(''))
    const body = await res.json()

    expect(res.status).toBe(200)
    expect(body.results).toEqual([])
  })
})

describe('보너스 — 세션 없음 → 401(인증 게이트는 mock으로 우회하지 않고 auth() 반환값으로 직접 검증)', () => {
  test('auth()가 null이면 401이고 어떤 DB/네트워크 호출도 하지 않는다', async () => {
    ;(auth as jest.Mock).mockResolvedValue(null)

    const res = await GET(req('q=가드'))

    expect(res.status).toBe(401)
    expect(kbSearch).not.toHaveBeenCalled()
  })
})
