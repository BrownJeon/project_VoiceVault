/**
 * task-011 [HIGH] 항목2 — POST /api/auth/complete가 실제로 rate limit을 적용하는지
 * 라우트 핸들러를 직접 호출해 검증한다(코드 읽기가 아니라 실행 증거). `evaluateOAuthCompletion`
 * 을 mock해 게이트 로직 자체(별도 회귀망 있음, complete-gate 관련 테스트 참고)는 이 파일의
 * 관심사에서 제외하고, "rate limit이 게이트보다 먼저 체크되어 초과 시 게이트에 도달조차
 * 하지 못하는지"만 검증한다.
 */
jest.mock('@/lib/auth/oauth/complete-gate', () => ({
  evaluateOAuthCompletion: jest.fn(),
}))

jest.mock('@/lib/session', () => ({
  setSessionCookie: jest.fn(),
}))

jest.mock('@/lib/auth/oauth/users', () => ({
  createOAuthUser: jest.fn(),
  findUserByOAuth: jest.fn(),
  maskEmail: jest.fn((e: string) => e),
}))

import { NextRequest } from 'next/server'
import { evaluateOAuthCompletion } from '@/lib/auth/oauth/complete-gate'
import { COMPLETE_HOURLY_LIMIT, resetCompleteRateLimit } from '@/lib/auth/completeRateLimit'
import { POST } from '../route'

function completeRequest(ip: string): NextRequest {
  return new NextRequest('http://localhost/api/auth/complete', {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-forwarded-for': ip },
    body: JSON.stringify({ inviteCode: 'guess' }),
  })
}

describe('POST /api/auth/complete — 초대코드 무차별대입 방어(rate limit)', () => {
  beforeEach(() => {
    jest.clearAllMocks()
    resetCompleteRateLimit()
    // 게이트는 항상 실패(초대코드 불일치)로 응답 — rate limit 동작만 관심사.
    ;(evaluateOAuthCompletion as jest.Mock).mockReturnValue({
      ok: false,
      reason: 'invite',
      status: 403,
      error: '초대 코드가 올바르지 않습니다',
    })
  })

  test(`같은 IP로 ${COMPLETE_HOURLY_LIMIT}회까지는 게이트에 도달해 403을 받는다`, async () => {
    const ip = '203.0.113.50'
    for (let i = 0; i < COMPLETE_HOURLY_LIMIT; i++) {
      const res = await POST(completeRequest(ip))
      expect(res.status).toBe(403)
    }
    expect(evaluateOAuthCompletion).toHaveBeenCalledTimes(COMPLETE_HOURLY_LIMIT)
  })

  test(`${COMPLETE_HOURLY_LIMIT + 1}번째 시도부터는 429를 받고 게이트(evaluateOAuthCompletion)는 호출조차 되지 않는다`, async () => {
    const ip = '203.0.113.51'
    for (let i = 0; i < COMPLETE_HOURLY_LIMIT; i++) {
      await POST(completeRequest(ip))
    }
    expect(evaluateOAuthCompletion).toHaveBeenCalledTimes(COMPLETE_HOURLY_LIMIT)

    const res = await POST(completeRequest(ip))
    const body = (await res.json()) as { ok: boolean }

    expect(res.status).toBe(429)
    expect(body.ok).toBe(false)
    // 상한 초과 시도 이후에도 게이트 호출 횟수가 그대로다 — rate limit이 게이트보다 먼저 막았다.
    expect(evaluateOAuthCompletion).toHaveBeenCalledTimes(COMPLETE_HOURLY_LIMIT)
  })

  test('서로 다른 IP는 서로의 rate limit에 영향을 주지 않는다', async () => {
    const ipA = '203.0.113.60'
    const ipB = '203.0.113.61'
    for (let i = 0; i < COMPLETE_HOURLY_LIMIT; i++) {
      await POST(completeRequest(ipA))
    }
    // A는 상한 도달 — 429.
    const resA = await POST(completeRequest(ipA))
    expect(resA.status).toBe(429)

    // B는 한 번도 시도한 적 없으니 여전히 게이트까지 도달한다(403, 429 아님).
    const resB = await POST(completeRequest(ipB))
    expect(resB.status).toBe(403)
  })
})
