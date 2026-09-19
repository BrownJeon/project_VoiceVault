/**
 * home-m4-api 클라이언트 — Mac M4 FastAPI 허브(계획서 "LLM 연동" 절).
 *
 * TradingInvest `src/lib/llm/home-m4-api.ts`의 `HomeM4ApiCaller` 클래스와 동일 인터페이스.
 * 엔드포인트: POST {base}/v1/chat, 인증: X-API-Key 헤더(AI_API_KEY).
 *
 * ⚠️ **`kb_collections` 자동주입을 쓰지 않는다** — `home-m4-api/app/routes/chat.py`의 KB
 * 자동주입 경로는 `app/auth.py`의 `assert_collection_scope()` 검사를 거치지 않아
 * `allowed_collections` scope를 우회할 수 있는 것으로 확인됐다(계획서 "LLM 연동" 절,
 * developer.md forbidden 항목). Ask Q&A는 `/v1/kb/{coll}/search`를 별도로 직접 호출해
 * 검색 결과를 프롬프트에 수동으로 넣는 방식만 쓴다(Phase 7에서 구현).
 *
 * 이 모듈이 VoiceVault 전체에서 home-m4-api를 호출하는 **유일한 경로**다 — 다른 코드는
 * 이 클래스나 `chatCompletion()`을 거치지 않고 직접 fetch/httpx로 home-m4-api를 부르면
 * 안 된다(developer.md 계약).
 *
 * ## 왜 전역 `fetch`가 아니라 `node:http`인가 (task-021 4라운드)
 *
 * Node의 전역 `fetch`(undici)에는 `AbortSignal`과 **무관하게** 동작하는 `headersTimeout`
 * (기본 300초)이 있다. `/v1/chat`은 스트리밍이 아니라 **생성이 끝나야 응답 헤더가 나오므로**,
 * 한 호출이 300초를 넘기면 우리 `AbortController` 예산이 얼마든 `UND_ERR_HEADERS_TIMEOUT`으로
 * 무조건 끊겼다. 더 나쁜 것은 그게 `ctrl.signal.aborted`가 **아니라서** 아래
 * `LlmTimeoutError`로 감싸지지 않는다는 점이다 — 사용자에게는 `TypeError: fetch failed`
 * 한 줄만 남고, task-021 2라운드에서 만든 "몇 초 상한을 넘었다"는 한국어 안내가 통째로
 * 무력화된다. Node v20.20.2에서 300,898ms / `UND_ERR_HEADERS_TIMEOUT`으로 로컬 실측했다.
 *
 * 이건 `whisper/client.ts`가 task-018에서 **같은 이유로 이미 부딪혀 `node:http`로 우회한**
 * 바로 그 벽이고, 여기서도 같은 처방을 그대로 이식했다(그쪽과 달리 본문이 multipart가 아니라
 * JSON이라 더 단순하다). `node:http`에는 그런 암묵적 헤더/바디 타임아웃이 없다. 단 하나
 * 주의할 게 `http.globalAgent`의 `timeout: 5000`(Node 19+ 기본값)인데, 소켓 유휴 타임아웃이라
 * in-flight 요청을 죽이진 않고 `'timeout'` 이벤트만 쏜다("리스너가 없어서 안 죽는다"에
 * 기대는 건 위험하다). 그래서 아래 `timeout: 0` 전용 Agent를 쓴다 — 타이머 자체를 안 건다.
 * **결과적으로 이 모듈의 유일한 시간 상한은 `llmBudget`이 유도한 예산이다.**
 */

import { Agent as HttpAgent, request as httpRequest, type IncomingMessage, type RequestOptions } from 'node:http'
import { Agent as HttpsAgent, request as httpsRequest } from 'node:https'

import { countPromptChars, resolveLlmTimeoutMs } from './llmBudget'

export interface LlmCallOptions {
  /**
   * 호출 타임아웃(ms) **override**. 생략하면 보낼 프롬프트 길이에서 유도한다
   * (`llmBudget.resolveLlmTimeoutMs`) — task-021 R1-a.
   *
   * 호출부는 원칙적으로 이 값을 넘기지 않는다. 호출부마다 손으로 고른 상수 6개가 서로 다르고
   * 그중 둘이 라이브에서 실제로 터진 것이 이 라운드의 원인이었다(llmBudget.ts 헤더 참고).
   * 남겨둔 이유는 테스트가 짧은 상한으로 중단 경로를 검증할 수 있어야 하기 때문이다.
   *
   * **task-035 예외 — 백그라운드 두 경로는 항상 넘긴다**: Ask(`ask/askRunner.ts`)와
   * 분석(`recordings/analysisRunner.ts` → `schemaValidate.runJsonAnalysis`의 `resolveTimeoutMs`)은
   * `resolveBackgroundLlmTimeoutMs`로 **큐 대기 몫을 더한** 예산을 명시적으로 넘긴다. 이건
   * "손으로 고른 상수"가 아니라 같은 파일에서 유도되는 값이고, 두 경로만 nginx 600초 밖에
   * 있어서(fire-and-forget) 동기 경로와 천장이 다르기 때문이다. 위 "원칙"은 **동기 경로**에
   * 대한 것이다 — 동기 경로에 이 값을 넘기면 사용자는 우리 안내 대신 nginx 504를 본다.
   */
  timeoutMs?: number
  /** 모델을 요청별로 override. 미지정 시 `AI_API_MODEL`(또는 기본값) 사용. */
  model?: string
  /** temperature override. 미지정 시 `AI_API_TEMPERATURE`(또는 기본값) 사용. */
  temperature?: number
}

export interface LlmMessage {
  role: 'system' | 'user' | 'assistant'
  content: string
}

/**
 * 우리 쪽 `AbortController` 상한을 넘겨 중단된 호출 — task-021 R1-a "넘었을 때 드러나게".
 *
 * 이전에는 `AbortError`(DOMException)가 맨몸으로 나가서 로그에 `AbortError` 다섯 글자만
 * 남았다. 그래서 **어느 상한이 · 얼마 만에 · 얼마짜리 프롬프트에서** 걸렸는지 사후에 알
 * 방법이 없었다. `whisper/client.ts:postMultipart`가 REV-018 M-3에서 같은 이유로 이미
 * 도입한 처리를 그대로 따른다(중단 오류는 숫자를 붙여 감싼다).
 *
 * 타입으로 노출하는 이유는 호출부가 "시간 초과"와 그 밖의 실패를 **사용자에게 다르게**
 * 보여줘야 하기 때문이다(R1-b/R1-c) — 문자열 매칭으로 구분하면 조용히 깨진다.
 */
export class LlmTimeoutError extends Error {
  readonly timeoutMs: number
  readonly elapsedMs: number
  readonly promptChars: number

  constructor(timeoutMs: number, elapsedMs: number, promptChars: number, cause?: unknown) {
    super(
      `home-m4-api /v1/chat ${timeoutMs}ms 상한 초과로 중단 — elapsed=${elapsedMs}ms promptChars=${promptChars}`,
      { cause },
    )
    this.name = 'LlmTimeoutError'
    this.timeoutMs = timeoutMs
    this.elapsedMs = elapsedMs
    this.promptChars = promptChars
  }

  /** 사용자에게 보여줄 초 단위 상한(반올림). */
  get timeoutSec(): number {
    return Math.round(this.timeoutMs / 1000)
  }

  /**
   * 사용자 문구에 그대로 끼워 넣는 상한 표기 — **120초 미만은 초, 그 이상은 분**(task-035 §5).
   *
   * 백그라운드 경로의 예산에 큐 대기가 들어가면서 상한이 최대 1,140초까지 커졌고, 그걸
   * 초로 그대로 읽히면 `"상한(693초)"`처럼 사용자가 한 번에 못 읽는 숫자가 된다. 바꾸는 것은
   * **표기 형식뿐**이고 사유·구조(시간 초과와 그 밖을 가르는 분류)는 그대로다.
   *
   * 경계를 120초로 둔 이유는 그 아래에서 분으로 반올림하면 정보가 뭉개지기 때문이다
   * (예: 90초 → "2분"은 실제보다 길게 들린다).
   */
  get timeoutLabel(): string {
    const sec = this.timeoutSec
    return sec >= 120 ? `${Math.round(sec / 60)}분` : `${sec}초`
  }
}

function readBase(): string {
  const base = process.env.AI_API_BASE?.trim()
  if (!base) throw new Error('AI_API_BASE environment variable is not set')
  return base.replace(/\/+$/, '')
}

function readApiKey(): string {
  const key = process.env.AI_API_KEY?.trim()
  if (!key) throw new Error('AI_API_KEY environment variable is not set')
  return key
}

/**
 * `AI_API_MODEL`이 비었을 때 쓰는 기본 모델.
 *
 * **`glm-4.7-flash`로 되돌리지 마라 — 추론(thinking) 모델이라 이 코드에서 못 쓴다(task-034).**
 * 본문 전에 사고 과정을 먼저 생성하는데 `chat()`이 읽는 것은 `message.content`뿐이라
 * (아래 `data?.message?.content` — `empty content from home-m4-api`를 던지는 그 줄) thinking에
 * 쓴 시간은 **전부 버려진다**.
 * 실측: 라이브에서 실패한 그 프롬프트(20,433자)를 read timeout **900초**로 다시 불러도 끝내
 * 응답이 없었다(504). 앱의 절대 천장은 `LLM_MAX_TIMEOUT_MS`=570초이므로 **예산을 올려서 풀 수
 * 있는 문제가 아니다.** 라이브 1시간 50분 창에서 `/v1/chat` 27건 중 **17건이 시간 초과**로
 * 죽었고(`recommend-template`만 14건 중 13건), 그중에는 promptChars=337짜리도 있었다 —
 * 프롬프트 크기가 아니라 모델이 원인이라는 뜻이다.
 *
 * thinking을 끌 통로도 없다: `options.think:false`도 `/nothink` 지시도 무시된다(home-m4-api가
 * Ollama `/api/chat` 본문을 `{model,messages,stream,options}`로 하드코딩해 최상위 `think`를
 * 실을 수 없고, `options`의 미지 키는 Ollama가 조용히 버린다). `options`에 `num_predict`를
 * 걸어 잘라도 content가 빈 문자열로 나올 뿐이다 — 넣지 마라.
 *
 * 그래서 `qwen2.5:14b-instruct`(instruct·비추론)다. 같은 20,433자 프롬프트를 **136.1초**
 * (해당 프롬프트 예산 436.5초의 31%)에 끝냈고 `extractJson`·ajv 통과, 한국어 품질도 합격이었다.
 * 더 빠른 `llama3.1:8b`(53.4초)는 핵심개념으로 `엉덩이`·`무릎`을 뽑아 품질 미달이라 폴백
 * 후보로만 남기고, `llama3.3`(70.6B/42.5GB)은 M4의 24GB RAM을 넘어 애초에 돌지 않는다.
 *
 * 부수 이유 — M4는 공유 서버다. StockInvest·TradingInvest가 이미 `qwen2.5:14b-instruct`를
 * 쓰는데 glm 19GB + qwen 9GB = 28GB > 24GB라 서로를 축출하고 있었다. 이 기본값은 세 프로젝트를
 * 하나의 상주 모델로 정렬한다.
 */
function readDefaultModel(): string {
  return process.env.AI_API_MODEL?.trim() || 'qwen2.5:14b-instruct'
}

function readDefaultTemperature(): number {
  const raw = process.env.AI_API_TEMPERATURE
  const n = raw ? Number(raw) : NaN
  return Number.isFinite(n) ? n : 0.3
}

// `timeout: 0` = 소켓 유휴 타임아웃을 아예 안 건다(모듈 주석 참고). keepAlive도 끈다 —
// LLM 호출은 간격이 길고 요청 하나가 수 분짜리라 커넥션 재사용 이득이 없다.
const httpAgent = new HttpAgent({ keepAlive: false, timeout: 0 })
const httpsAgent = new HttpsAgent({ keepAlive: false, timeout: 0 })

/** `node:http`/`node:https` 요청 1회 — 전역 `fetch`(undici)를 쓰지 않는 유일한 이유는 모듈 주석 참고. */
function sendJson(
  url: URL,
  options: RequestOptions,
  body: Buffer,
): Promise<{ statusCode: number; body: string }> {
  return new Promise((resolve, reject) => {
    let settled = false
    const fail = (e: Error) => {
      if (settled) return
      settled = true
      reject(e)
    }

    const onResponse = (res: IncomingMessage) => {
      const chunks: Buffer[] = []
      res.on('data', (c: Buffer) => chunks.push(c))
      res.on('error', fail)
      res.on('end', () => {
        if (settled) return
        settled = true
        resolve({ statusCode: res.statusCode ?? 0, body: Buffer.concat(chunks).toString('utf8') })
      })
    }

    try {
      const req = url.protocol === 'https:' ? httpsRequest(url, options, onResponse) : httpRequest(url, options, onResponse)
      req.on('error', fail)
      req.end(body)
    } catch (e) {
      fail(e as Error)
    }
  })
}

/**
 * home-m4-api 호출자. 분석가(analyst)가 단일 프롬프트(JSON 응답 강제)를 보내는 패턴이
 * 많아 `call()`은 프롬프트 문자열 하나를, `chat()`은 멀티턴 messages 배열을 받는다.
 */
export class HomeM4ApiCaller {
  constructor(
    private readonly base: string = readBase(),
    private readonly apiKey: string = readApiKey(),
    private readonly defaultModel: string = readDefaultModel(),
    private readonly defaultTemperature: number = readDefaultTemperature(),
  ) {}

  async chat(messages: LlmMessage[], opts?: LlmCallOptions): Promise<string> {
    const promptChars = countPromptChars(messages)
    const timeoutMs = opts?.timeoutMs ?? resolveLlmTimeoutMs(promptChars)
    const model = opts?.model ?? this.defaultModel
    const url = new URL(`${this.base}/v1/chat`)
    const payload = Buffer.from(
      JSON.stringify({
        model,
        messages,
        options: { temperature: opts?.temperature ?? this.defaultTemperature },
      }),
      'utf8',
    )

    const ctrl = new AbortController()
    const timer = setTimeout(() => ctrl.abort(), timeoutMs)
    const startedAt = Date.now()

    try {
      let statusCode: number
      let raw: string
      try {
        ;({ statusCode, body: raw } = await sendJson(
          url,
          {
            method: 'POST',
            signal: ctrl.signal,
            agent: url.protocol === 'https:' ? httpsAgent : httpAgent,
            headers: {
              'content-type': 'application/json',
              'content-length': String(payload.length),
              'x-api-key': this.apiKey,
              accept: 'application/json',
            },
          },
          payload,
        ))
      } catch (e) {
        // 우리 상한에 걸린 중단만 감싼다. 그 밖의 실패(네트워크 등)는 원본 메시지가 진단의
        // 유일한 근거라 절대 가리지 않는다(task-019 R3와 같은 원칙).
        if (ctrl.signal.aborted) {
          throw new LlmTimeoutError(timeoutMs, Date.now() - startedAt, promptChars, e)
        }
        throw e
      }

      if (statusCode < 200 || statusCode >= 300) {
        throw new Error(`HTTP ${statusCode}: ${raw.slice(0, 200)}`)
      }

      let data: { message?: { content?: string } }
      try {
        data = JSON.parse(raw) as { message?: { content?: string } }
      } catch {
        throw new Error(`home-m4-api /v1/chat 응답 JSON 파싱 실패: ${raw.slice(0, 200)}`)
      }

      const content = data?.message?.content ?? ''
      if (!content) throw new Error('empty content from home-m4-api')

      // 4라운드 기준 예산 계수(90초 + 16.5초/1k자)는 실측 4점 회귀 × 여유 2.0(바닥값은 관측
      // 최대 80.8초를 덮도록 상향)에서 나왔고, 그 회귀를 만든 것이 바로 이 줄이 남긴
      // `promptChars=`/`elapsed=` 쌍이다(llmBudget.ts 헤더의 실측표 참고). 계수는 앞으로도
      // 이 로그로만 교정되므로 지우면 다음 라운드가 다시 추측으로 돌아간다. LLM 호출은 초 단위
      // 간헐 호출이라 호출당 한 줄의 비용이 무시할 만하고, 성공까지 기록해야 분포의 몸통
      // (꼬리만이 아니라)이 남는다.
      console.info(
        `[llmClient] /v1/chat 완료 — model=${model} promptChars=${promptChars} ` +
          `elapsed=${Date.now() - startedAt}ms budget=${timeoutMs}ms`,
      )
      return content
    } finally {
      clearTimeout(timer)
    }
  }

  /** 단일 프롬프트 편의 메서드 — `[{role:'user', content: prompt}]`로 감싼다. */
  async call(prompt: string, opts?: LlmCallOptions): Promise<string> {
    return this.chat([{ role: 'user', content: prompt }], opts)
  }
}

let cachedCaller: HomeM4ApiCaller | null = null

/** 모듈 전역에서 재사용할 기본 caller — 요청마다 env를 다시 읽지 않도록 lazy 캐싱. */
function getDefaultCaller(): HomeM4ApiCaller {
  if (!cachedCaller) cachedCaller = new HomeM4ApiCaller()
  return cachedCaller
}

/** 단일 프롬프트 호출 편의 함수. */
export async function chatCompletion(prompt: string, opts?: LlmCallOptions): Promise<string> {
  return getDefaultCaller().call(prompt, opts)
}

/** 멀티턴 messages 호출 편의 함수(Ask Q&A 등에서 system 프롬프트를 분리하고 싶을 때). */
export async function chatMessages(messages: LlmMessage[], opts?: LlmCallOptions): Promise<string> {
  return getDefaultCaller().chat(messages, opts)
}

/**
 * home-m4-api가 알려주는 **설치된 모델 목록** (task-040 설정 화면의 선택지).
 *
 * 목록을 코드에 박아두지 않는 이유: M4에 `ollama pull`로 모델을 새로 받으면 **코드 수정 없이**
 * 선택지에 들어와야 한다. 반대로 지운 모델이 목록에 남아 "고를 수는 있는데 쓰면 실패하는"
 * 상태도 생기지 않는다.
 *
 * 임베딩 전용 모델(`bge-m3`·`nomic-embed-text`)은 채팅에 쓸 수 없으므로 걸러낸다 — 고르면
 * 교정이 통째로 실패하는데, 그 실패를 사용자가 해석할 방법이 없다.
 *
 * 실패해도 던지지 않고 빈 배열을 준다. 설정 화면은 목록을 못 받아도 **현재 값과 기본값 선택은
 * 계속 되어야** 한다(모델 목록은 편의이지 필수 입력이 아니다).
 */
const EMBEDDING_ONLY = /(embed|bge-m3)/i

export async function listAvailableModels(timeoutMs = 10_000): Promise<string[]> {
  const url = new URL(`${readBase()}/v1/models`)
  const ctrl = new AbortController()
  const timer = setTimeout(() => ctrl.abort(), timeoutMs)
  try {
    const { statusCode, body } = await sendJson(
      url,
      {
        method: 'GET',
        signal: ctrl.signal,
        agent: url.protocol === 'https:' ? httpsAgent : httpAgent,
        headers: { 'x-api-key': readApiKey(), accept: 'application/json' },
      },
      Buffer.alloc(0),
    )
    if (statusCode < 200 || statusCode >= 300) {
      console.warn(`[llmClient] 모델 목록 조회 실패 status=${statusCode}`)
      return []
    }
    const data = JSON.parse(body) as { models?: { name?: unknown }[] }
    return (data.models ?? [])
      .map((m) => (typeof m.name === 'string' ? m.name : ''))
      .filter((n) => n && !EMBEDDING_ONLY.test(n))
      .sort()
  } catch (e) {
    console.warn('[llmClient] 모델 목록 조회 실패', e)
    return []
  } finally {
    clearTimeout(timer)
  }
}
