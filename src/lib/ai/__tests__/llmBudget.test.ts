/**
 * task-021 R1-a 회귀 테스트 — LLM 호출 상한을 **작업량에서 유도**한다는 규칙 고정.
 *
 * 고정하는 것은 특정 상수값 자체가 아니라 세 가지 성질이다:
 *  ① 바닥값이 라이브에서 초과가 확인된 120초보다 확실히 크다(그 아래로 되돌리면 RED).
 *  ② 프롬프트가 길수록 예산이 **단조 증가**한다(고정 상수로 되돌리면 RED).
 *  ③ 비정상 입력에서 0/NaN으로 무너지지 않는다 — `setTimeout(NaN)`이 즉시 발화해 상한이
 *    사실상 0이 되던 함정(task-018 REV-018 L-3)의 재발 방지.
 */
import {
  LLM_BASE_TIMEOUT_MS,
  LLM_MAX_TIMEOUT_MS,
  LLM_MS_PER_1K_PROMPT_CHARS,
  countPromptChars,
  resolveLlmTimeoutMs,
} from '../llmBudget'
import type { LlmMessage } from '../llmClient'

describe('countPromptChars', () => {
  test('보낼 messages의 content 총 길이를 센다', () => {
    const messages: LlmMessage[] = [
      { role: 'system', content: 'a'.repeat(100) },
      { role: 'user', content: 'b'.repeat(250) },
    ]
    expect(countPromptChars(messages)).toBe(350)
  })

  test('빈 배열은 0', () => {
    expect(countPromptChars([])).toBe(0)
  })

  test('content가 문자열이 아닌 항목은 건너뛴다(런타임 오염 방어)', () => {
    const messages = [
      { role: 'user', content: 'ok' },
      { role: 'user', content: undefined },
      { role: 'user' },
      null,
    ] as unknown as LlmMessage[]
    expect(countPromptChars(messages)).toBe(2)
  })

  test('배열이 아니면 0', () => {
    expect(countPromptChars(undefined as unknown as LlmMessage[])).toBe(0)
  })
})

describe('resolveLlmTimeoutMs', () => {
  test('바닥값은 라이브에서 초과가 확인된 120초보다 크다(60초·90초·120초 고정값 복귀 차단)', () => {
    // 실측 근거: 완주 최대 80.8초 + 120초 상한을 넘긴 호출 1건(llmBudget.ts 헤더).
    expect(LLM_BASE_TIMEOUT_MS).toBeGreaterThan(120_000)
  })

  test('프롬프트가 없거나 비정상이면 바닥값으로 떨어진다(0·NaN 상한 방지)', () => {
    expect(resolveLlmTimeoutMs(0)).toBe(LLM_BASE_TIMEOUT_MS)
    expect(resolveLlmTimeoutMs(-1)).toBe(LLM_BASE_TIMEOUT_MS)
    expect(resolveLlmTimeoutMs(Number.NaN)).toBe(LLM_BASE_TIMEOUT_MS)
    expect(resolveLlmTimeoutMs(Number.POSITIVE_INFINITY)).toBe(LLM_BASE_TIMEOUT_MS)
  })

  test('프롬프트 1,000자마다 예산이 늘어난다', () => {
    expect(resolveLlmTimeoutMs(1_000)).toBe(LLM_BASE_TIMEOUT_MS + LLM_MS_PER_1K_PROMPT_CHARS)
    expect(resolveLlmTimeoutMs(10_000)).toBe(LLM_BASE_TIMEOUT_MS + 10 * LLM_MS_PER_1K_PROMPT_CHARS)
  })

  test('1,000자 미만의 나머지도 한 단위로 올림한다(짧다고 예산이 0이 되지 않게)', () => {
    expect(resolveLlmTimeoutMs(1)).toBe(LLM_BASE_TIMEOUT_MS + LLM_MS_PER_1K_PROMPT_CHARS)
  })

  test('프롬프트가 길수록 예산이 단조 증가한다(고정 상수 회귀 차단)', () => {
    const short = resolveLlmTimeoutMs(2_500) // recommend-template 규모(전사 head 1,500자)
    const long = resolveLlmTimeoutMs(30_000) // analyze 규모(전사 앞16k+뒤8k)
    expect(long).toBeGreaterThan(short)
  })

  test('두 호출부가 실제로 서로 다른 예산을 받되 둘 다 관측 최대(80.8초)를 크게 웃돈다', () => {
    // 이 라운드의 원 결함은 "추천 60초 / 분석 120초"라는 손으로 고른 비대칭이었다.
    expect(resolveLlmTimeoutMs(2_500)).toBeGreaterThan(120_000)
    expect(resolveLlmTimeoutMs(30_000)).toBeGreaterThan(120_000)
  })

  test('아무리 길어도 천장을 넘지 않는다(사실상 상한 없음 방지)', () => {
    expect(resolveLlmTimeoutMs(100_000_000)).toBe(LLM_MAX_TIMEOUT_MS)
  })
})
