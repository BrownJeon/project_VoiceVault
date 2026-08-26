/**
 * `previewRateLimit.ts` — Reviewer 전체 감사 HIGH 지적("preview에 빈도 제한 없음") 대응
 * 회귀 방어. `attempts` Map이 모듈 스코프 전역 상태라 테스트 간 격리를 위해 매 케이스마다
 * 서로 다른 userId를 쓴다(jest.resetModules는 쓰지 않음 — 모듈을 다시 불러오면 그때마다
 * `attempts` Map도 새로 생겨 오히려 상태 격리가 더 꼬인다).
 */
import { checkAndRecordPreviewAttempt, decidePreviewRateLimit, PREVIEW_HOURLY_LIMIT } from '../previewRateLimit'

let seq = 0
function freshUserId(): string {
  seq += 1
  return `preview-rl-user-${seq}`
}

describe('decidePreviewRateLimit — 순수 판정 함수', () => {
  test('상한 미만이면 허용', () => {
    expect(decidePreviewRateLimit(0)).toEqual({ allowed: true })
    expect(decidePreviewRateLimit(PREVIEW_HOURLY_LIMIT - 1)).toEqual({ allowed: true })
  })

  test('상한에 도달하면(이번 시도 포함) 차단', () => {
    expect(decidePreviewRateLimit(PREVIEW_HOURLY_LIMIT)).toEqual({ allowed: false })
    expect(decidePreviewRateLimit(PREVIEW_HOURLY_LIMIT + 100)).toEqual({ allowed: false })
  })
})

describe('checkAndRecordPreviewAttempt — 인메모리 슬라이딩 윈도우', () => {
  test(`같은 사용자가 ${PREVIEW_HOURLY_LIMIT}회까지는 허용되고 그다음부터 차단된다`, () => {
    const userId = freshUserId()
    const now = Date.parse('2026-08-26T10:00:00Z')
    for (let i = 0; i < PREVIEW_HOURLY_LIMIT; i++) {
      expect(checkAndRecordPreviewAttempt(userId, now + i).allowed).toBe(true)
    }
    // 무한 반복 호출 — Reviewer가 지적한 바로 그 시나리오.
    expect(checkAndRecordPreviewAttempt(userId, now + PREVIEW_HOURLY_LIMIT).allowed).toBe(false)
    expect(checkAndRecordPreviewAttempt(userId, now + PREVIEW_HOURLY_LIMIT + 1).allowed).toBe(false)
  })

  test('서로 다른 사용자는 서로의 카운트에 영향을 주지 않는다', () => {
    const a = freshUserId()
    const b = freshUserId()
    const now = Date.parse('2026-08-26T11:00:00Z')
    for (let i = 0; i < PREVIEW_HOURLY_LIMIT; i++) {
      checkAndRecordPreviewAttempt(a, now + i)
    }
    expect(checkAndRecordPreviewAttempt(a, now + PREVIEW_HOURLY_LIMIT).allowed).toBe(false)
    // b는 한 번도 시도한 적 없으니 여전히 허용돼야 한다.
    expect(checkAndRecordPreviewAttempt(b, now + PREVIEW_HOURLY_LIMIT).allowed).toBe(true)
  })

  test('1시간이 지나면 오래된 시도가 윈도우에서 빠져 다시 허용된다', () => {
    const userId = freshUserId()
    const now = Date.parse('2026-08-26T12:00:00Z')
    for (let i = 0; i < PREVIEW_HOURLY_LIMIT; i++) {
      checkAndRecordPreviewAttempt(userId, now + i)
    }
    expect(checkAndRecordPreviewAttempt(userId, now + 60 * 60 * 1000 - 1).allowed).toBe(false)
    // 가장 오래된 기록(now+0)이 정확히 1시간을 넘긴 시점 — 그만큼 슬롯이 하나 빈다.
    expect(checkAndRecordPreviewAttempt(userId, now + 60 * 60 * 1000 + 1).allowed).toBe(true)
  })

  test('거부된 시도는 기록되지 않는다(윈도우가 자연히 오래된 항목을 밀어내는 것으로 충분)', () => {
    const userId = freshUserId()
    const now = Date.parse('2026-08-26T13:00:00Z')
    for (let i = 0; i < PREVIEW_HOURLY_LIMIT; i++) {
      checkAndRecordPreviewAttempt(userId, now + i)
    }
    // 상한을 넘긴 뒤 여러 번 더 호출해도(거부만 반복) 이후 판정이 더 나빠지지 않는다 —
    // 윈도우가 지나면 정확히 원래 상한대로 다시 열린다.
    for (let i = 0; i < 50; i++) {
      expect(checkAndRecordPreviewAttempt(userId, now + PREVIEW_HOURLY_LIMIT + i).allowed).toBe(false)
    }
    expect(checkAndRecordPreviewAttempt(userId, now + 60 * 60 * 1000 + 1).allowed).toBe(true)
  })
})
