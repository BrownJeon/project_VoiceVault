/**
 * task-021 회귀 테스트 — `llmClient.chat`의 상한 유도와 **초과 시 드러남**,
 * 그리고 4라운드의 `node:http` 전환.
 *
 * 원 결함은 세 겹이었다:
 *  ① 상한이 호출부마다 손으로 고른 상수라 실제 변동폭(13.8~80.8초, 222초 초과 1건)을 못 견뎠다.
 *  ② 넘었을 때 나가는 것이 맨몸 `AbortError`라 로그에 다섯 글자만 남았다 — 어느 상한이
 *     얼마 만에 걸렸는지 사후에 알 방법이 없었다.
 *  ③ **전역 `fetch`(undici)의 `headersTimeout` 300초가 `AbortSignal`과 무관하게 먼저 끊었다.**
 *     그건 `ctrl.signal.aborted`가 아니라서 `LlmTimeoutError`로 감싸지지도 않아, ②를 고쳐
 *     만든 한국어 안내 대신 `TypeError: fetch failed`만 떴다(Node v20.20.2 로컬 실측
 *     300,898ms / `UND_ERR_HEADERS_TIMEOUT`).
 *
 * ③의 처방은 `node:http` 전환인데, 300초를 실제로 기다려 증명할 수는 없다. 그래서
 * **"전역 `fetch`를 아예 호출하지 않는다"를 고정한다** — 아래 `fetchGuard`가 그 역할이고,
 * `fetch`로 되돌아가는 순간 이 파일의 모든 왕복 테스트가 즉시 실패한다(task-018의
 * `whisper/__tests__/client.test.ts`가 쓰는 것과 같은 방식).
 *
 * 실제 home-m4-api는 호출하지 않는다(다른 프로젝트와 공유하는 서버 — 부하 금지 제약).
 * 모든 왕복은 이 파일이 127.0.0.1에 띄우는 로컬 서버 대상이다.
 */
import http from 'node:http'
import type { AddressInfo } from 'node:net'

import { HomeM4ApiCaller, LlmTimeoutError, type LlmMessage } from '../llmClient'
import { resolveLlmTimeoutMs } from '../llmBudget'

type Handler = (req: http.IncomingMessage, res: http.ServerResponse) => void
type HttpRequestArgs = Parameters<typeof http.request>

interface CapturedRequest {
  method?: string
  url?: string
  headers: http.IncomingHttpHeaders
  body: string
}

const MESSAGES: LlmMessage[] = [
  { role: 'system', content: 's'.repeat(500) },
  { role: 'user', content: 'u'.repeat(2_000) },
]
const PROMPT_CHARS = 2_500
const DERIVED_BUDGET = resolveLlmTimeoutMs(PROMPT_CHARS)

let server: http.Server
let origin: string
let handler: Handler
let captured: CapturedRequest[] = []
let fetchGuard: jest.Mock

/** 응답 본문을 그대로 돌려주는 핸들러. */
function respond(status: number, body: string, contentType = 'application/json'): Handler {
  return (_req, res) => {
    res.writeHead(status, { 'content-type': contentType })
    res.end(body)
  }
}

/** `delayMs` 뒤에 응답하는 핸들러 — "상한 전에 오면 안 끊는다" 검증용. */
function respondAfter(delayMs: number, body: string): Handler {
  return (_req, res) => {
    setTimeout(() => {
      res.writeHead(200, { 'content-type': 'application/json' })
      res.end(body)
    }, delayMs)
  }
}

/** 영원히 응답하지 않는 핸들러 — 상한 초과 경로 검증용(home-m4-api의 긴 생성 시간 흉내). */
const hang: Handler = () => {}

const OK_BODY = JSON.stringify({ message: { content: 'answer' } })

function caller(): HomeM4ApiCaller {
  return new HomeM4ApiCaller(origin, 'key-1', 'glm-4.7-flash', 0.3)
}

beforeAll(async () => {
  server = http.createServer((req, res) => {
    const chunks: Buffer[] = []
    req.on('data', (c: Buffer) => chunks.push(c))
    req.on('end', () => {
      captured.push({
        method: req.method,
        url: req.url,
        headers: req.headers,
        body: Buffer.concat(chunks).toString('utf8'),
      })
      handler(req, res)
    })
  })
  // 서버 쪽 암묵적 상한을 전부 끈다 — 이 테스트가 재는 것은 클라이언트 상한뿐이다.
  server.headersTimeout = 0
  server.requestTimeout = 0
  server.keepAliveTimeout = 0
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
})

afterAll(async () => {
  server.closeAllConnections()
  await new Promise<void>((resolve) => server.close(() => resolve()))
})

beforeEach(() => {
  captured = []
  handler = respond(200, OK_BODY)
  jest.spyOn(console, 'info').mockImplementation(() => {})
  // task-021 4라운드 핵심 가드: 전역 fetch(undici)로 되돌아가면 즉시 터진다.
  // undici `headersTimeout` 300초는 AbortSignal로 못 늘리고, 걸리면 LlmTimeoutError가
  // 아니라 `TypeError: fetch failed`가 나가 실패 노출이 통째로 무력화된다.
  fetchGuard = jest.fn(() => {
    throw new Error('llmClient가 전역 fetch(undici)를 호출했습니다 — headersTimeout 300초 벽 재발')
  })
  global.fetch = fetchGuard as unknown as typeof fetch
})

afterEach(() => {
  jest.restoreAllMocks()
})

describe('HomeM4ApiCaller.chat — node:http 왕복', () => {
  test('정상 응답이면 content를 돌려주고, 전역 fetch는 한 번도 쓰지 않는다', async () => {
    await expect(caller().chat(MESSAGES)).resolves.toBe('answer')
    expect(fetchGuard).not.toHaveBeenCalled()
  })

  test('POST /v1/chat + X-API-Key + JSON 본문을 그대로 보낸다', async () => {
    await caller().chat(MESSAGES, { temperature: 0.7, model: 'llama3' })

    expect(captured).toHaveLength(1)
    const req = captured[0]
    expect(req.method).toBe('POST')
    expect(req.url).toBe('/v1/chat')
    expect(req.headers['x-api-key']).toBe('key-1')
    expect(req.headers['content-type']).toBe('application/json')
    // content-length를 직접 계산해 붙이므로 본문 길이와 일치해야 한다(청크 전송 아님).
    expect(Number(req.headers['content-length'])).toBe(Buffer.byteLength(req.body, 'utf8'))

    const sent = JSON.parse(req.body)
    expect(sent.model).toBe('llama3')
    expect(sent.messages).toEqual(MESSAGES)
    expect(sent.options).toEqual({ temperature: 0.7 })
  })

  test('model·temperature 미지정 시 생성자 기본값을 쓴다', async () => {
    await caller().chat(MESSAGES)

    const sent = JSON.parse(captured[0].body)
    expect(sent.model).toBe('glm-4.7-flash')
    expect(sent.options).toEqual({ temperature: 0.3 })
  })

  test('전용 Agent(keepAlive:false·timeout:0)를 쓴다 — globalAgent가 아니다', async () => {
    // globalAgent에는 이 환경에서 timeout:5000(Node 19+ 기본값)이 걸려 있어 in-flight
    // 요청에 'timeout' 이벤트를 쏜다. 전용 Agent로 그 타이머 자체를 안 걸어야 한다.
    // 원본으로 위임하는 명시적 mock 구현 — 구현 없는 spy 금지 제약을 지키면서 실제 왕복은
    // 그대로 일어나게 한다(대상은 이 테스트가 띄운 로컬 서버뿐).
    const realRequest = http.request as (...args: HttpRequestArgs) => http.ClientRequest
    const requestSpy = jest.spyOn(http, 'request') as unknown as jest.SpyInstance<http.ClientRequest, HttpRequestArgs>
    requestSpy.mockImplementation((...args: HttpRequestArgs) => realRequest(...args))

    await caller().chat(MESSAGES)

    expect(requestSpy).toHaveBeenCalledTimes(1)
    // @types/node의 Agent에는 options가 선언돼 있지 않지만 런타임에는 존재한다.
    const agent = requestSpy.mock.calls[0][1].agent as http.Agent & { options: http.AgentOptions }
    expect(agent).toBeDefined()
    expect(agent).not.toBe(http.globalAgent)
    expect(agent.options.timeout).toBe(0)
    expect(agent.options.keepAlive).toBe(false)
  })
})

describe('HomeM4ApiCaller.chat — 상한과 초과 노출 (node:http 전환 후에도 유지되는가)', () => {
  test('상한을 넘기면 AbortError가 아니라 숫자가 붙은 LlmTimeoutError가 나간다', async () => {
    handler = hang
    const err = (await caller()
      .chat(MESSAGES, { timeoutMs: 150 })
      .catch((e: unknown) => e)) as LlmTimeoutError

    expect(err).toBeInstanceOf(LlmTimeoutError)
    expect(err.name).toBe('LlmTimeoutError')
    expect(err.timeoutMs).toBe(150)
    expect(err.promptChars).toBe(PROMPT_CHARS)
    expect(err.elapsedMs).toBeGreaterThanOrEqual(150)
    expect(err.timeoutSec).toBe(0) // Math.round(150/1000)
    // 원인 특정에 필요한 세 숫자가 메시지 자체에 남아야 한다(로그에 `AbortError`만 남던 결함).
    expect(err.message).toContain('150ms 상한 초과')
    expect(err.message).toContain(`promptChars=${PROMPT_CHARS}`)
    // undici 경로로 되돌아갔다면 이 시점에 `fetch failed`가 났을 것이다.
    expect(fetchGuard).not.toHaveBeenCalled()
  })

  test('상한 전에 응답이 오면 끊지 않는다', async () => {
    handler = respondAfter(60, OK_BODY)
    await expect(caller().chat(MESSAGES, { timeoutMs: 3_000 })).resolves.toBe('answer')
  })

  test('timeoutMs를 주지 않으면 프롬프트 길이에서 유도한 상한을 쓴다(로그로 확인)', async () => {
    // 유도값이 139.5초라 실제로 기다려 확인할 수 없다. 대신 성공 로그에 실린 budget이
    // `resolveLlmTimeoutMs(promptChars)`와 같은지로 배선을 고정한다 — 호출부가 고정 상수로
    // 되돌아가면(`?? 222_000` 등) 이 값이 달라져 RED가 된다.
    const infoSpy = console.info as unknown as jest.Mock
    await caller().chat(MESSAGES)

    const line = infoSpy.mock.calls.map((c: unknown[]) => String(c[0])).join('\n')
    expect(line).toContain('[llmClient]')
    expect(line).toContain(`promptChars=${PROMPT_CHARS}`)
    expect(line).toContain(`budget=${DERIVED_BUDGET}ms`)
    expect(line).toMatch(/elapsed=\d+ms/)
  })

  test('명시적 timeoutMs override는 유도값을 이긴다(테스트·특수 호출부용 탈출구)', async () => {
    handler = hang
    const err = (await caller()
      .chat(MESSAGES, { timeoutMs: 120 })
      .catch((e: unknown) => e)) as LlmTimeoutError

    expect(err).toBeInstanceOf(LlmTimeoutError)
    expect(err.timeoutMs).toBe(120)
    expect(err.timeoutMs).not.toBe(DERIVED_BUDGET)
  })
})

describe('HomeM4ApiCaller.chat — 상한 외 실패는 감싸지 않는다', () => {
  test('HTTP 오류는 원본 메시지 그대로 — 진단 근거를 가리지 않는다', async () => {
    handler = respond(503, 'upstream busy', 'text/plain')

    const err = await caller().chat(MESSAGES).catch((e: unknown) => e)

    expect(err).toBeInstanceOf(Error)
    expect(err).not.toBeInstanceOf(LlmTimeoutError)
    expect((err as Error).message).toContain('HTTP 503')
    expect((err as Error).message).toContain('upstream busy')
  })

  test('JSON이 아닌 응답은 파싱 실패로 드러난다(시간 초과로 오인 금지)', async () => {
    handler = respond(200, '<html>gateway</html>', 'text/html')

    const err = await caller().chat(MESSAGES).catch((e: unknown) => e)

    expect(err).not.toBeInstanceOf(LlmTimeoutError)
    expect((err as Error).message).toContain('JSON 파싱 실패')
    expect((err as Error).message).toContain('<html>')
  })

  test('빈 응답도 시간 초과로 오인되지 않는다', async () => {
    handler = respond(200, JSON.stringify({ message: { content: '' } }))

    const err = await caller().chat(MESSAGES).catch((e: unknown) => e)

    expect(err).not.toBeInstanceOf(LlmTimeoutError)
    expect((err as Error).message).toContain('empty content')
  })

  test('연결 실패(중단 아님)도 감싸지 않는다', async () => {
    // 127.0.0.1:1 — 열려 있지 않은 포트. 상한(5초)에 걸리기 훨씬 전에 ECONNREFUSED가 난다.
    const err = await new HomeM4ApiCaller('http://127.0.0.1:1', 'key-1', 'm', 0.3)
      .chat(MESSAGES, { timeoutMs: 5_000 })
      .catch((e: unknown) => e)

    expect(err).not.toBeInstanceOf(LlmTimeoutError)
    expect((err as Error).message).toContain('ECONNREFUSED')
  })
})

describe('readDefaultModel() — AI_API_MODEL 환경변수 폴백', () => {
  // 모듈 캐싱 우회: cachedCaller가 모듈 수준에 캐싱되므로, process.env를 바꿔도
  // 이미 만들어진 인스턴스가 재사용된다. jest.resetModules()로 전체 모듈을 reload하고
  // 동적 import()로 새 instance를 얻어야 한다.

  let originalEnv: string | undefined

  beforeEach(() => {
    originalEnv = process.env.AI_API_MODEL
  })

  afterEach(() => {
    // 다른 테스트를 오염시키지 않도록 원래 값으로 복원
    if (originalEnv !== undefined) {
      process.env.AI_API_MODEL = originalEnv
    } else {
      delete process.env.AI_API_MODEL
    }
    jest.resetModules()
  })

  test('AI_API_MODEL이 비어 있을 때 qwen2.5:14b-instruct로 폴백한다', async () => {
    delete process.env.AI_API_MODEL
    jest.resetModules()

    // 동적 import로 모듈을 새로 로드하면 cachedCaller가 초기화된다
    const llmClient = await import('../llmClient')
    const caller = new llmClient.HomeM4ApiCaller(origin, 'key-1')

    await caller.chat(MESSAGES)

    expect(captured).toHaveLength(1)
    const sent = JSON.parse(captured[0].body)
    expect(sent.model).toBe('qwen2.5:14b-instruct')
  })

  test('AI_API_MODEL이 설정되어 있으면 그 값이 쓰인다', async () => {
    process.env.AI_API_MODEL = 'test-model-custom'
    jest.resetModules()

    const llmClient = await import('../llmClient')
    const caller = new llmClient.HomeM4ApiCaller(origin, 'key-1')

    await caller.chat(MESSAGES)

    expect(captured).toHaveLength(1)
    const sent = JSON.parse(captured[0].body)
    expect(sent.model).toBe('test-model-custom')
  })

  test('AI_API_MODEL이 공백만 있으면 qwen2.5:14b-instruct로 폴백한다', async () => {
    process.env.AI_API_MODEL = '   '
    jest.resetModules()

    const llmClient = await import('../llmClient')
    const caller = new llmClient.HomeM4ApiCaller(origin, 'key-1')

    await caller.chat(MESSAGES)

    expect(captured).toHaveLength(1)
    const sent = JSON.parse(captured[0].body)
    expect(sent.model).toBe('qwen2.5:14b-instruct')
  })

  test('AI_API_MODEL이 빈 문자열이면 qwen2.5:14b-instruct로 폴백한다', async () => {
    process.env.AI_API_MODEL = ''
    jest.resetModules()

    const llmClient = await import('../llmClient')
    const caller = new llmClient.HomeM4ApiCaller(origin, 'key-1')

    await caller.chat(MESSAGES)

    expect(captured).toHaveLength(1)
    const sent = JSON.parse(captured[0].body)
    expect(sent.model).toBe('qwen2.5:14b-instruct')
  })

  test('AI_API_MODEL이 undefined/null이 아닌 경우 trim()한 후 쓰인다', async () => {
    process.env.AI_API_MODEL = '  custom-model-with-spaces  '
    jest.resetModules()

    const llmClient = await import('../llmClient')
    const caller = new llmClient.HomeM4ApiCaller(origin, 'key-1')

    await caller.chat(MESSAGES)

    expect(captured).toHaveLength(1)
    const sent = JSON.parse(captured[0].body)
    expect(sent.model).toBe('custom-model-with-spaces')
  })

  test('polyfill: 환경변수 폴백이 실제로 || 연산자로 작동한다 (falsy 체크)', async () => {
    // 이 테스트는 구현이 process.env.AI_API_MODEL?.trim() || 'qwen2.5:14b-instruct'
    // 임을 보증한다. undefined, null, '', '   ' 모두 falsy로 취급돼 폴백이 쓰인다.
    process.env.AI_API_MODEL = ''
    jest.resetModules()

    const llmClient = await import('../llmClient')
    // 직접 테스트는 불가능하지만(readDefaultModel은 비exported), 생성자 기본값 경유로만 가능
    const caller1 = new llmClient.HomeM4ApiCaller(origin, 'key-1')
    await caller1.chat(MESSAGES)
    let sent = JSON.parse(captured[0].body)
    expect(sent.model).toBe('qwen2.5:14b-instruct')

    delete process.env.AI_API_MODEL
    jest.resetModules()
    captured = []

    const llmClient2 = await import('../llmClient')
    const caller2 = new llmClient2.HomeM4ApiCaller(origin, 'key-1')
    await caller2.chat(MESSAGES)
    sent = JSON.parse(captured[0].body)
    expect(sent.model).toBe('qwen2.5:14b-instruct')
  })

  test('여러 모델값이 모두 정확하게 이월된다 (llama3.1 폴백 후보)', async () => {
    process.env.AI_API_MODEL = 'llama3.1:8b'
    jest.resetModules()

    const llmClient = await import('../llmClient')
    const caller = new llmClient.HomeM4ApiCaller(origin, 'key-1')

    await caller.chat(MESSAGES)

    expect(captured).toHaveLength(1)
    const sent = JSON.parse(captured[0].body)
    expect(sent.model).toBe('llama3.1:8b')
  })
})
