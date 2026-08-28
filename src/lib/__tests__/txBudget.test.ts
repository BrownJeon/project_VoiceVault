/**
 * task-019/task-020 — 행 수 유도 트랜잭션 예산의 **형식**(곡선) 검증.
 *
 * 이 파일이 고정하는 것은 "함수가 어떤 숫자를 뱉는가"이지 "그 숫자가 충분한가"가 아니다.
 * 계수의 **크기**가 실제로 필요한지는 호출부의 동작 테스트가 맡는다
 * (`whisper/__tests__/pipeline.test.ts`의 "실비용" 브래킷 테스트 — REV-019 M-1 대응).
 */
import {
  resolveRowScaledTxTimeoutMs,
  TX_BASE_TIMEOUT_MS,
  TX_MS_PER_ROW,
  TX_MAX_TIMEOUT_MS,
  TX_MAX_WAIT_MS,
} from '../txBudget'

/** Prisma 콜백형 트랜잭션의 기본값 — 이 두 값이 task-018 이후 반복된 결함의 원천이다. */
const PRISMA_DEFAULT_TX_TIMEOUT_MS = 5_000
const PRISMA_DEFAULT_MAX_WAIT_MS = 2_000

describe('resolveRowScaledTxTimeoutMs — 예산을 작업량에서 유도한다', () => {
  test('행이 없으면 바닥값(60초)', () => {
    expect(resolveRowScaledTxTimeoutMs(0)).toBe(60_000)
  })

  test('35분 녹음 규모(1000행) → 60초 + 1000×30ms = 90초', () => {
    expect(resolveRowScaledTxTimeoutMs(1000)).toBe(90_000)
  })

  test('60분(MAX_RECORDING_MIN) 규모(2000행) → 120초', () => {
    expect(resolveRowScaledTxTimeoutMs(2000)).toBe(120_000)
  })

  test('행이 늘면 예산도 반드시 늘어난다 — 고정 상수로 되돌아가면 안 된다', () => {
    expect(resolveRowScaledTxTimeoutMs(2000)).toBeGreaterThan(resolveRowScaledTxTimeoutMs(1000))
    expect(resolveRowScaledTxTimeoutMs(4000)).toBeGreaterThan(resolveRowScaledTxTimeoutMs(2000))
  })

  test('예산이 무한정 커지지 않는다 — 10분에서 clamp', () => {
    expect(resolveRowScaledTxTimeoutMs(1_000_000)).toBe(TX_MAX_TIMEOUT_MS)
    expect(TX_MAX_TIMEOUT_MS).toBe(10 * 60 * 1000)
  })

  test('clamp가 무는 지점은 실사용 범위 밖이다(60분 2000행에서는 clamp가 예산을 깎지 않는다)', () => {
    expect(resolveRowScaledTxTimeoutMs(2000)).toBeLessThan(TX_MAX_TIMEOUT_MS)
    const clampRow = (TX_MAX_TIMEOUT_MS - TX_BASE_TIMEOUT_MS) / TX_MS_PER_ROW
    expect(clampRow).toBeGreaterThan(10_000) // ≈18,000행 = 10시간 녹음 규모
  })

  test('NaN·음수·Infinity는 바닥값으로 떨어진다 (setTimeout(NaN)류의 "사실상 상한 0" 방지)', () => {
    expect(resolveRowScaledTxTimeoutMs(Number.NaN)).toBe(TX_BASE_TIMEOUT_MS)
    expect(resolveRowScaledTxTimeoutMs(-1)).toBe(TX_BASE_TIMEOUT_MS)
    expect(resolveRowScaledTxTimeoutMs(Number.POSITIVE_INFINITY)).toBe(TX_BASE_TIMEOUT_MS)
  })

  test('모든 유도 예산이 Prisma 기본값보다 크다 — 기본값에 기대는 순간 원 결함이 되살아난다', () => {
    for (const n of [0, 1, 15, 1000, 2000, 1_000_000]) {
      expect(resolveRowScaledTxTimeoutMs(n)).toBeGreaterThan(PRISMA_DEFAULT_TX_TIMEOUT_MS)
    }
    expect(TX_MAX_WAIT_MS).toBeGreaterThan(PRISMA_DEFAULT_MAX_WAIT_MS)
  })
})
