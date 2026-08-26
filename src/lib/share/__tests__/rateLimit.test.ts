/**
 * 공유 발송 빈도 제한 — task-009 "발송 빈도 제한 로직" 단위테스트.
 * `knowledge-api/__tests__/rateLimit.test.ts`와 동일한 구조: 순수 함수(`decideShareRateLimit`)는
 * 직접 검증하고, DB 접근 함수(`checkShareRateLimit`)는 `@/lib/db`의 `prisma`를 mock한다.
 */
jest.mock('@/lib/db', () => ({
  prisma: {
    shareLog: { count: jest.fn() },
  },
}))

import { prisma } from '@/lib/db'
import { decideShareRateLimit, checkShareRateLimit, SHARE_HOURLY_LIMIT, SHARE_DAILY_LIMIT } from '../rateLimit'

describe('decideShareRateLimit — 순수 판정 함수', () => {
  test('시간당·일당 모두 상한 미만이면 허용', () => {
    expect(decideShareRateLimit(0, 0)).toEqual({ allowed: true, blockedBy: null })
    expect(decideShareRateLimit(SHARE_HOURLY_LIMIT - 1, SHARE_DAILY_LIMIT - 1)).toEqual({ allowed: true, blockedBy: null })
  })

  test('시간당 카운트가 상한에 도달하면(이번 시도 포함) 차단', () => {
    expect(decideShareRateLimit(SHARE_HOURLY_LIMIT, 0)).toEqual({ allowed: false, blockedBy: 'HOUR' })
  })

  test('시간당은 여유 있지만 일당 카운트가 상한에 도달하면 차단', () => {
    expect(decideShareRateLimit(1, SHARE_DAILY_LIMIT)).toEqual({ allowed: false, blockedBy: 'DAY' })
  })

  test('둘 다 초과해도 시간당 사유가 우선한다', () => {
    expect(decideShareRateLimit(SHARE_HOURLY_LIMIT, SHARE_DAILY_LIMIT)).toEqual({ allowed: false, blockedBy: 'HOUR' })
  })
})

describe('checkShareRateLimit — ShareLog count() mock 결합', () => {
  beforeEach(() => {
    jest.clearAllMocks()
  })

  test('두 창(시간당/일당) 모두 count()로 조회하고 판정에 넘긴다', async () => {
    ;(prisma.shareLog.count as jest.Mock).mockResolvedValueOnce(2).mockResolvedValueOnce(5)
    const result = await checkShareRateLimit('user-1', new Date('2026-08-26T10:00:00Z'))
    expect(result).toEqual({ allowed: true, blockedBy: null })
    expect(prisma.shareLog.count).toHaveBeenCalledTimes(2)
  })

  test('시간당 카운트가 상한 이상이면 차단', async () => {
    ;(prisma.shareLog.count as jest.Mock).mockResolvedValueOnce(SHARE_HOURLY_LIMIT).mockResolvedValueOnce(0)
    const result = await checkShareRateLimit('user-1')
    expect(result).toEqual({ allowed: false, blockedBy: 'HOUR' })
  })

  test('count() 쿼리가 userId로 스코프된다(다른 사용자 카운트가 섞이지 않아야 함)', async () => {
    ;(prisma.shareLog.count as jest.Mock).mockResolvedValue(0)
    await checkShareRateLimit('user-42', new Date('2026-08-26T10:00:00Z'))
    const calls = (prisma.shareLog.count as jest.Mock).mock.calls
    for (const [args] of calls) {
      expect(args.where.userId).toBe('user-42')
      expect(args.where.createdAt.gte).toBeInstanceOf(Date)
    }
  })

  test('시간당 창은 1시간, 일당 창은 24시간 전부터다', async () => {
    ;(prisma.shareLog.count as jest.Mock).mockResolvedValue(0)
    const now = new Date('2026-08-26T10:00:00Z')
    await checkShareRateLimit('user-1', now)
    const calls = (prisma.shareLog.count as jest.Mock).mock.calls
    const gteValues = calls.map(([args]) => (args.where.createdAt.gte as Date).getTime()).sort((a, b) => a - b)
    expect(gteValues[0]).toBe(now.getTime() - 24 * 60 * 60 * 1000)
    expect(gteValues[1]).toBe(now.getTime() - 60 * 60 * 1000)
  })
})
