/**
 * task-021 R1-a/R3 회귀 테스트 — LLM 호출 상한이 **실측 데이터를 덮는지** 고정한다.
 *
 * 2라운드에서는 "작업량에서 유도한다"는 성질만 고정했고 계수 자체는 어림값이었다. 그
 * 어림값(180초 + 2초/1k자)이 실사용에서 그대로 터졌다 — 35분 강의(524세그먼트) 분석이
 * `promptChars=20896`에서 222초 상한에 걸렸다. 그래서 이 파일은 이제 **실측 점을 직접
 * 못 박는다**: 아래 표의 어느 점이라도 덮지 못하는 계수로 되돌아가면 RED다.
 *
 * | promptChars | 실측 소요                       |
 * |-------------|--------------------------------|
 * | 2,360       | 45.4 / 49.5 / 54.3초 (3회)      |
 * | 13,052      | 138초 (1회)                     |
 * | 20,896      | 222초 초과(중단, 하한만 앎)      |
 * 별도 관측: 같은 2,360자가 다른 시점에 13.8~80.8초(약 6배 변동, 원인 미확정).
 *
 * 더불어 예산이 **우리가 통제하지 못하는 두 상한 아래**에 있는지도 고정한다 — undici
 * `headersTimeout`(300초, `AbortSignal`과 무관)과 nginx `proxy_read_timeout`(600초).
 * 이 둘을 넘기면 초과가 우리 `LlmTimeoutError`가 아니라 정체불명 오류/504로 뜬다.
 */
import {
  LLM_BASE_TIMEOUT_MS,
  LLM_MAX_TIMEOUT_MS,
  LLM_MS_PER_1K_PROMPT_CHARS,
  NGINX_PROXY_READ_TIMEOUT_MS,
  UNDICI_HEADERS_TIMEOUT_MS,
  countPromptChars,
  resolveLlmTimeoutMs,
} from '../llmBudget'
import type { LlmMessage } from '../llmClient'

/** 실측 4점 최소제곱 회귀(llmBudget.ts 헤더) — `T(c) ≈ 30.3초 + 8.26초/1k자`. */
function regressionMs(promptChars: number): number {
  return 30_300 + 8.26 * promptChars
}

/** 같은 프롬프트에서 관측된 최악/기대 비율(80.8초 ÷ 회귀 예측 49.8초). */
const OBSERVED_WORST_RATIO = 1.62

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

describe('resolveLlmTimeoutMs — 실측 점을 덮는가 (3라운드 핵심)', () => {
  test('20,896자: 실제로 터진 지점(222초)을 확실히 넘는다', () => {
    // 옛 계수(180초 + 2초/1k자)는 이 지점에서 정확히 222초였다 = 실패 그 자체.
    // "옛 계수로 복귀"를 잡는 것이 이 단언의 목적이므로 여유까지 요구한다.
    expect(resolveLlmTimeoutMs(20_896)).toBeGreaterThan(222_000)
  })

  test('13,052자: 실측 138초의 최소 2배', () => {
    // 옛 계수는 208초(=1.5배)여서 여기서도 RED가 된다.
    expect(resolveLlmTimeoutMs(13_052)).toBeGreaterThanOrEqual(2 * 138_000)
  })

  test('2,360자: 이번 실측 3회(최대 54.3초)와 과거 관측 최대(80.8초)를 모두 덮는다', () => {
    const budget = resolveLlmTimeoutMs(2_360)
    expect(budget).toBeGreaterThan(54_300)
    expect(budget).toBeGreaterThan(80_800) // 6배 변동의 상단
  })

  test('바닥값 하나만으로도 관측 최대 소요(80.8초)를 덮는다 (4라운드 판단)', () => {
    // 회귀 절편 × 여유 2.0 = 60초로 두면 최소 호출부(추천 ≈2,360자) 예산이 109.5초가 되어
    // 관측 최대와의 여유가 28.7초뿐이다. 추천은 실패해도 앱이 멈추지 않는 부가 기능이라
    // (폴백 + [다시 시도]) 여유를 두는 쪽의 대가가 "안내가 늦게 뜬다"뿐 — 비대칭이 명확하다.
    // 그래서 바닥값에 별도 하한을 건다. 60초로 되돌리면 여기가 RED다.
    //
    // **왜 기준값이 아직 80.8초인가 (task-041, 2026-09-20 재산출 후에도 유지)**
    // qwen 68건 실측에서 소형(<4k) 관측 최대는 100.5초(@2,742자)로 80.8초를 넘는다. 그런데
    // 시작시각을 역산해 보면 그 건은 14,911자 분석 뒤에 줄을 선 **큐 대기** 건이고, 동기 경로
    // 예산은 큐 대기를 *의도적으로* 모델링하지 않는다(llmBudget 헤더 §백그라운드 천장).
    // 즉 100.5초는 이 단언이 지키려는 양(=생성 시간)이 아니다. 100_500으로 올리면 현행
    // 바닥값 90_000이 못 미쳐 RED가 되는데, 그건 "바닥값을 올리지 않는다"는 task-041의
    // 결론과 정면으로 모순된다. 그래서 기준값은 80.8초에 머문다.
    // 이 값을 올릴 조건: qwen 시대에 동기 경로 LlmTimeoutError(promptChars<4k)가 실제 발생.
    expect(LLM_BASE_TIMEOUT_MS).toBeGreaterThanOrEqual(80_800)
  })

  test('실사용 프롬프트 전 구간에서 예산이 회귀선 × 관측 최악비율 이상이다(변동폭 여유)', () => {
    // 4라운드에서 천장이 280초 → 570초로 올라가면서 이 구간이 17,000자에서 재시도
    // 프롬프트(≈36,000자)까지 넓어졌다. 천장을 다시 내리면 여기가 RED가 된다.
    for (const chars of [2_360, 5_000, 9_000, 13_052, 17_000, 20_896, 27_000, 32_000, 36_000]) {
      expect(resolveLlmTimeoutMs(chars)).toBeGreaterThanOrEqual(
        Math.round(regressionMs(chars) * OBSERVED_WORST_RATIO),
      )
    }
  })

  test('천장이 여유를 깎기 시작하는 지점은 실사용 범위 밖이다(약 38,900자)', () => {
    // 천장 570초 = 회귀선 × 1.62가 되는 지점이 약 38,905자. 최대 프롬프트(≈27k~32k)도
    // 재시도 프롬프트(≈36k)도 그 아래라, 실사용에서는 여유가 깎이지 않는다.
    expect(resolveLlmTimeoutMs(36_000)).toBeGreaterThanOrEqual(regressionMs(36_000) * OBSERVED_WORST_RATIO)
    expect(resolveLlmTimeoutMs(40_000)).toBeLessThan(regressionMs(40_000) * OBSERVED_WORST_RATIO)
  })
})

describe('resolveLlmTimeoutMs — 유도 규칙', () => {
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

  test('천장 아래에서는 프롬프트가 길수록 예산이 단조 증가한다(고정 상수 회귀 차단)', () => {
    const short = resolveLlmTimeoutMs(2_500) // recommend-template 규모(전사 head 1,500자)
    const mid = resolveLlmTimeoutMs(9_000)
    expect(mid).toBeGreaterThan(short)
    expect(short).toBeLessThan(LLM_MAX_TIMEOUT_MS)
    expect(mid).toBeLessThan(LLM_MAX_TIMEOUT_MS)
  })

  test('아무리 길어도 천장을 넘지 않는다(사실상 상한 없음 방지)', () => {
    expect(resolveLlmTimeoutMs(100_000_000)).toBe(LLM_MAX_TIMEOUT_MS)
  })
})

describe('천장과 외부 상한의 관계 (4라운드: undici 벽 제거 후)', () => {
  test('천장은 nginx proxy_read_timeout에서 30초를 뺀 값 — 호출 1회는 우리 오류로 끝난다', () => {
    // 30초는 같은 요청 안에서 LLM 호출 앞뒤로 도는 DB 작업·커넥션 몫.
    expect(LLM_MAX_TIMEOUT_MS).toBe(NGINX_PROXY_READ_TIMEOUT_MS - 30_000)
    expect(LLM_MAX_TIMEOUT_MS).toBeLessThan(NGINX_PROXY_READ_TIMEOUT_MS)
  })

  test('천장 > undici headersTimeout — 이건 llmClient가 node:http일 때만 성립한다', () => {
    // 3라운드까지는 이 부등식이 반대였다(천장 280초 < 300초). 전역 `fetch`로 되돌아가면
    // undici가 300초에 `UND_ERR_HEADERS_TIMEOUT`으로 끊는데, 그건 ctrl.signal.aborted가
    // 아니라 LlmTimeoutError로 감싸지지 않는다 = 실패 노출이 통째로 무력화된다.
    // 그 전제를 실제로 지키는 것은 `llmClient.test.ts`의 fetchGuard다.
    expect(LLM_MAX_TIMEOUT_MS).toBeGreaterThan(UNDICI_HEADERS_TIMEOUT_MS)
  })

  test('시간 초과 자체는 재시도를 타지 않으므로 단발 보장이 대다수 경로를 덮는다', () => {
    // runJsonAnalysis는 첫 chat이 throw하면 그대로 전파한다(재시도는 스키마·파싱 위반 전용).
    // 즉 "그냥 오래 걸려서 실패"는 항상 예산 1회분 안에서 끝난다.
    expect(resolveLlmTimeoutMs(27_000)).toBeLessThan(NGINX_PROXY_READ_TIMEOUT_MS)
    expect(resolveLlmTimeoutMs(Number.MAX_SAFE_INTEGER)).toBeLessThan(NGINX_PROXY_READ_TIMEOUT_MS)
  })
})

describe('R2 — 재시도 누적이 nginx 600초를 넘는다는 사실 자체를 고정한다', () => {
  // 이 describe는 "지금 잘 돌아간다"가 아니라 **미해결 구조 결함**을 기록하는 것이 목적이다.
  // 분석을 fire-and-forget + 폴링으로 바꿔 nginx에서 떼어내면 여기가 깨지고, 그때
  // llmBudget.ts 헤더의 R2 절도 함께 갱신되어야 한다.
  const MAX_PROMPT_CHARS = 27_000 // 전사 24,036자 + 템플릿·출력형식·규칙 오버헤드(≈27k~32k)
  /** 재시도 프롬프트 = 원본 + truncate(raw1, 8000) + 재시도 지시(≈1,000자). */
  const RETRY_OVERHEAD_CHARS = 9_000

  const cumulative = (chars: number) =>
    resolveLlmTimeoutMs(chars) + resolveLlmTimeoutMs(chars + RETRY_OVERHEAD_CHARS)

  test('최대 프롬프트는 천장에 걸리지 않는다 — 단발 예산이 유도값 그대로 나온다', () => {
    // 3라운드(천장 280초)에서는 여기가 잘렸다. 이제 505.5초가 아니라 535.5초를 온전히 받는다.
    const demanded = LLM_BASE_TIMEOUT_MS + Math.ceil(MAX_PROMPT_CHARS / 1000) * LLM_MS_PER_1K_PROMPT_CHARS
    expect(demanded).toBe(535_500)
    expect(resolveLlmTimeoutMs(MAX_PROMPT_CHARS)).toBe(demanded)
    expect(demanded).toBeLessThan(LLM_MAX_TIMEOUT_MS)
  })

  test('재시도까지 합친 누적은 8,000자까지만 600초 안에 든다', () => {
    expect(cumulative(8_000)).toBeLessThanOrEqual(NGINX_PROXY_READ_TIMEOUT_MS)
    expect(cumulative(8_001)).toBeGreaterThan(NGINX_PROXY_READ_TIMEOUT_MS)
  })

  test('최대 프롬프트에서 누적 1,105.5초 — nginx 600초를 훨씬 넘는다 (미해결)', () => {
    expect(cumulative(MAX_PROMPT_CHARS)).toBe(1_105_500)
    expect(cumulative(MAX_PROMPT_CHARS)).toBeGreaterThan(NGINX_PROXY_READ_TIMEOUT_MS)
  })

  test('실제로 터졌던 프롬프트(20,896자)도 누적으로는 여전히 초과한다', () => {
    expect(resolveLlmTimeoutMs(20_896)).toBeLessThan(NGINX_PROXY_READ_TIMEOUT_MS) // 단발은 안전
    expect(cumulative(20_896)).toBeGreaterThan(NGINX_PROXY_READ_TIMEOUT_MS) // 누적은 초과
  })
})
