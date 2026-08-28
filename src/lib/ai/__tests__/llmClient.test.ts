/**
 * task-021 R1-a 회귀 테스트 — `llmClient.chat`의 상한 유도와 **초과 시 드러남**.
 *
 * 원 결함은 두 겹이었다:
 *  ① 상한이 호출부마다 손으로 고른 상수라 실제 변동폭(13.8~80.8초, 120초 초과 1건)을 못 견뎠다.
 *  ② 넘었을 때 나가는 것이 맨몸 `AbortError`라 로그에 `AbortError` 다섯 글자만 남았다 —
 *     어느 상한이 얼마 만에 걸렸는지 사후에 알 방법이 없었다.
 *
 * 그래서 여기서 고정하는 것은 "얼마나 기다리는가"와 "넘으면 무엇이 나오는가" 둘 다이다.
 * 실제 home-m4-api는 호출하지 않는다(다른 프로젝트와 공유하는 서버 — 부하 금지 제약).
 */
import { HomeM4ApiCaller, LlmTimeoutError, type LlmMessage } from '../llmClient'
import { resolveLlmTimeoutMs } from '../llmBudget'

/** 응답을 영원히 주지 않고, `signal`이 끊기면 undici처럼 `AbortError`로 거부하는 fetch. */
function hangingFetch(): jest.Mock {
  return jest.fn(
    (_url: string, init: RequestInit) =>
      new Promise((_resolve, reject) => {
        init.signal?.addEventListener('abort', () => {
          const err = new Error('This operation was aborted')
          err.name = 'AbortError'
          reject(err)
        })
      }),
  )
}

function okFetch(content = '{"ok":1}'): jest.Mock {
  return jest.fn(async () => ({
    ok: true,
    status: 200,
    json: async () => ({ message: { content } }),
  }))
}

const MESSAGES: LlmMessage[] = [
  { role: 'system', content: 's'.repeat(500) },
  { role: 'user', content: 'u'.repeat(2_000) },
]
const PROMPT_CHARS = 2_500
const DERIVED_BUDGET = resolveLlmTimeoutMs(PROMPT_CHARS)

function caller(): HomeM4ApiCaller {
  return new HomeM4ApiCaller('http://llm.test', 'key-1', 'glm-4.7-flash', 0.3)
}

describe('HomeM4ApiCaller.chat — 상한 유도', () => {
  let infoSpy: jest.SpyInstance

  beforeEach(() => {
    jest.useFakeTimers()
    infoSpy = jest.spyOn(console, 'info').mockImplementation(() => {})
  })

  afterEach(() => {
    jest.useRealTimers()
    infoSpy.mockRestore()
  })

  test('timeoutMs를 주지 않으면 프롬프트 길이에서 유도한 상한을 쓴다', async () => {
    global.fetch = hangingFetch() as unknown as typeof fetch
    const promise = caller().chat(MESSAGES)
    const assertion = expect(promise).rejects.toBeInstanceOf(LlmTimeoutError)

    // 상한 직전까지는 끊지 않는다 — 짧게 잡힌 상한으로 되돌리면 여기서 이미 끊긴다.
    await jest.advanceTimersByTimeAsync(DERIVED_BUDGET - 1)
    expect((global.fetch as unknown as jest.Mock).mock.calls[0][1].signal.aborted).toBe(false)

    await jest.advanceTimersByTimeAsync(1)
    await assertion
  })

  test('초과 시 AbortError가 아니라 숫자가 붙은 LlmTimeoutError가 나간다', async () => {
    global.fetch = hangingFetch() as unknown as typeof fetch
    const promise = caller().chat(MESSAGES)
    const captured = promise.catch((e: unknown) => e)

    await jest.advanceTimersByTimeAsync(DERIVED_BUDGET)
    const err = (await captured) as LlmTimeoutError

    expect(err).toBeInstanceOf(LlmTimeoutError)
    expect(err.timeoutMs).toBe(DERIVED_BUDGET)
    expect(err.promptChars).toBe(PROMPT_CHARS)
    expect(err.elapsedMs).toBeGreaterThanOrEqual(DERIVED_BUDGET)
    expect(err.timeoutSec).toBe(Math.round(DERIVED_BUDGET / 1000))
    // 원인 특정에 필요한 세 숫자가 메시지 자체에 남아야 한다(로그에 `AbortError`만 남던 결함).
    expect(err.message).toContain(String(DERIVED_BUDGET))
    expect(err.message).toContain(String(PROMPT_CHARS))
  })

  test('명시적 timeoutMs override는 유도값을 이긴다(테스트·특수 호출부용 탈출구)', async () => {
    global.fetch = hangingFetch() as unknown as typeof fetch
    const promise = caller().chat(MESSAGES, { timeoutMs: 1_000 })
    const captured = promise.catch((e: unknown) => e)

    await jest.advanceTimersByTimeAsync(1_000)
    const err = (await captured) as LlmTimeoutError

    expect(err).toBeInstanceOf(LlmTimeoutError)
    expect(err.timeoutMs).toBe(1_000)
  })

  test('성공하면 elapsed·budget·promptChars를 로그로 남긴다(계수 튜닝의 유일한 입력)', async () => {
    global.fetch = okFetch('answer') as unknown as typeof fetch

    await expect(caller().chat(MESSAGES)).resolves.toBe('answer')

    const line = infoSpy.mock.calls.map((c) => String(c[0])).join('\n')
    expect(line).toContain('[llmClient]')
    expect(line).toContain(`promptChars=${PROMPT_CHARS}`)
    expect(line).toContain(`budget=${DERIVED_BUDGET}ms`)
    expect(line).toMatch(/elapsed=\d+ms/)
  })
})

describe('HomeM4ApiCaller.chat — 상한 외 실패는 감싸지 않는다', () => {
  beforeEach(() => {
    jest.spyOn(console, 'info').mockImplementation(() => {})
  })

  afterEach(() => {
    jest.restoreAllMocks()
  })

  test('HTTP 오류는 원본 메시지 그대로 — 진단 근거를 가리지 않는다', async () => {
    global.fetch = jest.fn(async () => ({
      ok: false,
      status: 503,
      text: async () => 'upstream busy',
    })) as unknown as typeof fetch

    const err = await caller().chat(MESSAGES).catch((e: unknown) => e)

    expect(err).toBeInstanceOf(Error)
    expect(err).not.toBeInstanceOf(LlmTimeoutError)
    expect((err as Error).message).toContain('HTTP 503')
    expect((err as Error).message).toContain('upstream busy')
  })

  test('빈 응답도 시간 초과로 오인되지 않는다', async () => {
    global.fetch = okFetch('') as unknown as typeof fetch

    const err = await caller().chat(MESSAGES).catch((e: unknown) => e)

    expect(err).not.toBeInstanceOf(LlmTimeoutError)
    expect((err as Error).message).toContain('empty content')
  })

  test('네트워크 오류(중단 아님)도 감싸지 않는다', async () => {
    global.fetch = jest.fn(async () => {
      throw new Error('ECONNREFUSED')
    }) as unknown as typeof fetch

    const err = await caller().chat(MESSAGES).catch((e: unknown) => e)

    expect(err).not.toBeInstanceOf(LlmTimeoutError)
    expect((err as Error).message).toBe('ECONNREFUSED')
  })
})
