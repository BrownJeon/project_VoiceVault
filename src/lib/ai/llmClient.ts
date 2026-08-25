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

export interface LlmCallOptions {
  /** 호출 타임아웃(ms). 기본 90000. */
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
    const timeoutMs = opts?.timeoutMs ?? 90_000
    const ctrl = new AbortController()
    const timer = setTimeout(() => ctrl.abort(), timeoutMs)

    try {
      const res = await fetch(`${this.base}/v1/chat`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-API-Key': this.apiKey,
        },
        body: JSON.stringify({
          model: opts?.model ?? this.defaultModel,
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
