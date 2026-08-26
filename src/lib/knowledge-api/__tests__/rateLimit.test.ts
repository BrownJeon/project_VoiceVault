/**
 * task-007 "rate limit 카운터 로직을 mock 기반으로 검증" 단위 테스트.
 * `minuteWindowKey`/`dayWindowKey`/`decideRateLimit`는 순수 함수라 직접 검증하고,
 * `checkRateLimit`는 `@/lib/db`의 `prisma`를 mock해 DB 증가값을 흉내낸 뒤 그 값으로
 * `decideRateLimit`를 올바르게 호출·조합하는지 검증한다(home-m4-api `check_rate_limit()`
 * 의 "두 카운터 모두 항상 증가, 분당 우선 체크 → 일당 체크" 순서와 동일 사상).
 */
jest.mock('@/lib/db', () => ({
  prisma: {
    $transaction: jest.fn(),
  },
}))

import { prisma } from '@/lib/db'
import { minuteWindowKey, dayWindowKey, decideRateLimit, checkRateLimit } from '../rateLimit'

describe('minuteWindowKey / dayWindowKey — UTC 버킷 문자열(home-m4-api strftime과 동일 형식)', () => {
  test('minuteWindowKey — "yyyyMMddHHmm"(UTC)', () => {
    const d = new Date(Date.UTC(2026, 7, 26, 3, 5, 59)) // 2026-08-26T03:05:59Z
    expect(minuteWindowKey(d)).toBe('202608260305')
  })

  test('dayWindowKey — "yyyyMMdd"(UTC), minuteWindowKey의 앞 8자와 동일', () => {
    const d = new Date(Date.UTC(2026, 7, 26, 23, 59, 59))
    expect(dayWindowKey(d)).toBe('20260826')
    expect(dayWindowKey(d)).toBe(minuteWindowKey(d).slice(0, 8))
  })

  test('자정 경계에서 분·시가 0으로 padding된다', () => {
    const d = new Date(Date.UTC(2026, 0, 1, 0, 0, 0))
    expect(minuteWindowKey(d)).toBe('202601010000')
  })
})

describe('decideRateLimit — home-m4-api check_rate_limit() 임계값 판정과 동일 사상', () => {
  const now = new Date(Date.UTC(2026, 7, 26, 10, 20, 30))

  test('분당 카운트가 rpm 이하면 허용', () => {
    expect(decideRateLimit(60, 100, 60, 5000, now)).toEqual({ allowed: true, retryAfterSec: 0 })
  })

  test('분당 카운트가 rpm을 초과하면 차단 + 이번 분 남은 초 반환', () => {
    const result = decideRateLimit(61, 100, 60, 5000, now)
    expect(result.allowed).toBe(false)
    expect(result.retryAfterSec).toBe(60 - now.getUTCSeconds())
  })

  test('분당은 통과했지만 일당 카운트가 rpd를 초과하면 차단 + 자정까지 남은 초 반환', () => {
    const result = decideRateLimit(10, 5001, 60, 5000, now)
    expect(result.allowed).toBe(false)
    const expectedElapsed = now.getUTCHours() * 3600 + now.getUTCMinutes() * 60 + now.getUTCSeconds()
    expect(result.retryAfterSec).toBe(24 * 3600 - expectedElapsed)
  })

  test('분당 우선 — 둘 다 초과해도 분당 사유로 차단된다(home-m4-api와 동일 순서)', () => {
    const result = decideRateLimit(61, 5001, 60, 5000, now)
    expect(result.allowed).toBe(false)
    expect(result.retryAfterSec).toBe(60 - now.getUTCSeconds())
  })

  test('경계값 — count === limit이면 아직 허용(초과가 아니라 "초과 시" 차단, home-m4-api ">" 비교와 동일)', () => {
    expect(decideRateLimit(60, 5000, 60, 5000, now).allowed).toBe(true)
  })
})

describe('checkRateLimit — DB 증가값을 mock해 decideRateLimit와의 결합을 검증', () => {
  beforeEach(() => {
    jest.clearAllMocks()
  })

  /** $transaction(callback)을 흉내내되, 콜백 안의 tx.$executeRaw/$queryRaw 호출 순서에 맞춰
   *  미리 정해둔 카운트 값을 순서대로 돌려준다(분당 먼저, 일당 다음 — checkRateLimit 구현
   *  순서와 일치해야 하는 테스트 전제). */
  function mockCounterSequence(counts: number[]) {
    let call = 0
    ;(prisma.$transaction as jest.Mock).mockImplementation(async (cb: (tx: unknown) => Promise<number>) => {
      const n = counts[call++]
      const tx = {
        $executeRaw: jest.fn().mockResolvedValue(undefined),
        $queryRaw: jest.fn().mockResolvedValue([{ n }]),
      }
      return cb(tx)
    })
  }

  test('분당 1회째 증가(1) + 일당 1회째 증가(1) — rpm/rpd 여유 있으면 허용', async () => {
    mockCounterSequence([1, 1])
    const now = new Date(Date.UTC(2026, 7, 26, 10, 0, 0))
    const result = await checkRateLimit('key-1', 60, 5000, now)
    expect(result).toEqual({ allowed: true, retryAfterSec: 0 })
    expect(prisma.$transaction).toHaveBeenCalledTimes(2) // 분당 1회 + 일당 1회
  })

  test('분당 카운트가 이미 rpm을 넘겨 돌아오면 차단', async () => {
    mockCounterSequence([61, 200])
    const now = new Date(Date.UTC(2026, 7, 26, 10, 0, 30))
    const result = await checkRateLimit('key-1', 60, 5000, now)
    expect(result.allowed).toBe(false)
    expect(result.retryAfterSec).toBe(30)
  })

  test('두 카운터 모두 항상 증가한다(분당 초과로 차단되는 요청도 일당 카운트에는 반영됨)', async () => {
    mockCounterSequence([61, 1])
    await checkRateLimit('key-1', 60, 5000, new Date())
    // $transaction이 2번(분당+일당) 호출됐다는 것 자체가 "분당 실패해도 일당 증가를 스킵하지
    // 않는다"는 것을 증명한다(스킵했다면 1번만 호출됐을 것).
    expect(prisma.$transaction).toHaveBeenCalledTimes(2)
  })
})
