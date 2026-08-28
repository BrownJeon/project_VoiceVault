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
 */

import { countPromptChars, resolveLlmTimeoutMs } from './llmBudget'

export interface LlmCallOptions {
  /**
   * 호출 타임아웃(ms) **override**. 생략하면 보낼 프롬프트 길이에서 유도한다
   * (`llmBudget.resolveLlmTimeoutMs`) — task-021 R1-a.
   *
   * 호출부는 원칙적으로 이 값을 넘기지 않는다. 호출부마다 손으로 고른 상수 6개가 서로 다르고
   * 그중 둘이 라이브에서 실제로 터진 것이 이 라운드의 원인이었다(llmBudget.ts 헤더 참고).
   * 남겨둔 이유는 테스트가 짧은 상한으로 중단 경로를 검증할 수 있어야 하기 때문이다.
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

function readDefaultModel(): string {
  return process.env.AI_API_MODEL?.trim() || 'glm-4.7-flash'
}

function readDefaultTemperature(): number {
  const raw = process.env.AI_API_TEMPERATURE
  const n = raw ? Number(raw) : NaN
  return Number.isFinite(n) ? n : 0.3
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
    const ctrl = new AbortController()
    const timer = setTimeout(() => ctrl.abort(), timeoutMs)
    const startedAt = Date.now()

    try {
      const res = await fetch(`${this.base}/v1/chat`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-API-Key': this.apiKey,
        },
        body: JSON.stringify({
          model,
          messages,
          options: { temperature: opts?.temperature ?? this.defaultTemperature },
        }),
        signal: ctrl.signal,
        cache: 'no-store',
      })

      if (!res.ok) {
        const body = await res.text().catch(() => '')
        throw new Error(`HTTP ${res.status}: ${body.slice(0, 200)}`)
      }

      const data = (await res.json()) as { message?: { content?: string } }
      const content = data?.message?.content ?? ''
      if (!content) throw new Error('empty content from home-m4-api')

      // 예산 계수(180초 + 2초/1k자)는 실측 6회의 분포에서 정한 값이고 프롬프트 항은 아예
      // 측정된 적이 없다(llmBudget.ts 헤더). 이 줄이 그 데이터를 만든다 — 다음 라운드가
      // 추측 대신 이 로그로 계수를 조정한다. LLM 호출은 초 단위 간헐 호출이라 호출당 한 줄의
      // 비용이 무시할 만하고, 성공까지 기록해야 분포의 몸통(꼬리만이 아니라)이 남는다.
      console.info(
        `[llmClient] /v1/chat 완료 — model=${model} promptChars=${promptChars} ` +
          `elapsed=${Date.now() - startedAt}ms budget=${timeoutMs}ms`,
      )
      return content
    } catch (e) {
      // 우리 상한에 걸린 중단만 감싼다. 그 밖의 실패(HTTP 5xx·네트워크·빈 응답)는 원본
      // 메시지가 진단의 유일한 근거라 절대 가리지 않는다(task-019 R3와 같은 원칙).
      if (ctrl.signal.aborted) {
        throw new LlmTimeoutError(timeoutMs, Date.now() - startedAt, promptChars, e)
      }
      throw e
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
