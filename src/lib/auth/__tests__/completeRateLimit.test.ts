/**
 * `completeRateLimit.ts` — task-011 [HIGH] 항목2 회귀 방어. `attempts` Map이 모듈 스코프
 * 전역 상태라 테스트 간 격리를 위해 매 케이스마다 서로 다른 키(IP)를 쓴다
 * (`previewRateLimit.test.ts`와 동일 격리 전략).
 */
import {
  checkAndRecordCompleteAttempt,
  clientIpKey,
  decideCompleteRateLimit,
  COMPLETE_HOURLY_LIMIT,
  UNKNOWN_IP_KEY,
} from '../completeRateLimit'

let seq = 0
function freshIp(): string {
  seq += 1
  return `203.0.113.${seq % 255}`
}

describe('clientIpKey — x-real-ip 우선, 없으면 x-forwarded-for 마지막 항목', () => {
  test('x-real-ip가 있으면 그 값을 그대로 쓴다', () => {
    const headers = new Headers({ 'x-real-ip': '198.51.100.7', 'x-forwarded-for': '1.1.1.1, 2.2.2.2' })
    expect(clientIpKey(headers)).toBe('198.51.100.7')
  })

  test('x-real-ip가 없으면 x-forwarded-for의 "마지막" 항목을 쓴다(첫 항목은 클라이언트가 조작 가능)', () => {
    const headers = new Headers({ 'x-forwarded-for': '1.1.1.1, 2.2.2.2, 203.0.113.9' })
    expect(clientIpKey(headers)).toBe('203.0.113.9')
  })

  test('x-forwarded-for가 공백 포함 단일 값이어도 trim되어 반환된다', () => {
    const headers = new Headers({ 'x-forwarded-for': '  198.51.100.20  ' })
    expect(clientIpKey(headers)).toBe('198.51.100.20')
  })

  test('둘 다 없으면 단일 unknown 버킷으로 모은다', () => {
    const headers = new Headers()
    expect(clientIpKey(headers)).toBe(UNKNOWN_IP_KEY)
  })
})

describe('decideCompleteRateLimit — 순수 판정 함수', () => {
  test('상한 미만이면 허용', () => {
    expect(decideCompleteRateLimit(0)).toEqual({ allowed: true })
    expect(decideCompleteRateLimit(COMPLETE_HOURLY_LIMIT - 1)).toEqual({ allowed: true })
  })

  test('상한에 도달하면(이번 시도 포함) 차단', () => {
    expect(decideCompleteRateLimit(COMPLETE_HOURLY_LIMIT)).toEqual({ allowed: false })
    expect(decideCompleteRateLimit(COMPLETE_HOURLY_LIMIT + 100)).toEqual({ allowed: false })
  })
})

describe('checkAndRecordCompleteAttempt — 인메모리 슬라이딩 윈도우', () => {
  test(`같은 IP가 ${COMPLETE_HOURLY_LIMIT}회까지는 허용되고 그다음부터 차단된다(초대코드 무차별대입 시나리오)`, () => {
    const ip = freshIp()
    const now = Date.parse('2026-08-26T10:00:00Z')
    for (let i = 0; i < COMPLETE_HOURLY_LIMIT; i++) {
      expect(checkAndRecordCompleteAttempt(ip, now + i).allowed).toBe(true)
    }
    expect(checkAndRecordCompleteAttempt(ip, now + COMPLETE_HOURLY_LIMIT).allowed).toBe(false)
    expect(checkAndRecordCompleteAttempt(ip, now + COMPLETE_HOURLY_LIMIT + 1).allowed).toBe(false)
  })

  test('서로 다른 IP는 서로의 카운트에 영향을 주지 않는다', () => {
    const a = freshIp()
    const b = freshIp()
    const now = Date.parse('2026-08-26T11:00:00Z')
    for (let i = 0; i < COMPLETE_HOURLY_LIMIT; i++) {
      checkAndRecordCompleteAttempt(a, now + i)
    }
    expect(checkAndRecordCompleteAttempt(a, now + COMPLETE_HOURLY_LIMIT).allowed).toBe(false)
    expect(checkAndRecordCompleteAttempt(b, now + COMPLETE_HOURLY_LIMIT).allowed).toBe(true)
  })

  test('1시간이 지나면 오래된 시도가 윈도우에서 빠져 다시 허용된다', () => {
    const ip = freshIp()
    const now = Date.parse('2026-08-26T12:00:00Z')
    for (let i = 0; i < COMPLETE_HOURLY_LIMIT; i++) {
      checkAndRecordCompleteAttempt(ip, now + i)
    }
    expect(checkAndRecordCompleteAttempt(ip, now + 60 * 60 * 1000 - 1).allowed).toBe(false)
    expect(checkAndRecordCompleteAttempt(ip, now + 60 * 60 * 1000 + 1).allowed).toBe(true)
  })

  test('거부된 시도는 기록되지 않는다(윈도우가 자연히 오래된 항목을 밀어내는 것으로 충분)', () => {
    const ip = freshIp()
    const now = Date.parse('2026-08-26T13:00:00Z')
    for (let i = 0; i < COMPLETE_HOURLY_LIMIT; i++) {
      checkAndRecordCompleteAttempt(ip, now + i)
    }
    for (let i = 0; i < 50; i++) {
      expect(checkAndRecordCompleteAttempt(ip, now + COMPLETE_HOURLY_LIMIT + i).allowed).toBe(false)
    }
    expect(checkAndRecordCompleteAttempt(ip, now + 60 * 60 * 1000 + 1).allowed).toBe(true)
  })
})
