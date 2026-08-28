/**
 * home-m4-api `/v1/chat` 호출 1회의 응답 대기 예산(상한) 계산 — task-021 R1-a.
 *
 * ── 왜 이 모듈이 따로 있나 ───────────────────────────────────────────────────
 * 지금까지 상한은 **호출부마다 손으로 고른 상수**였다(추천 60초 · 분석 120초 · Ask 60초 ·
 * 마인드맵 90초 · 공유 포맷 60초 · 클라이언트 기본값 90초). 여섯 개가 서로 다른데 어느
 * 하나도 실측에서 나오지 않았고, 2026-08-28 라이브에서 그중 둘이 실제로 터졌다:
 *
 * ```
 * 20:44:57 [recommend-template] 추천 실패(조용히 폴백) AbortError   ← 60초 상한
 * 20:46:10 [analyze] 분석 실패 template=tpl-personal AbortError      ← 120초 상한
 * 20:50:08 [recommend-template] 추천 실패(조용히 폴백) AbortError   ← 60초 상한
 * ```
 *
 * 이 프로젝트에서 "짧은 작업 기준 값이 긴 작업에 조용히 적용된다"는 결함이 반복해서 났고
 * (nginx 1MB · undici 300초/소켓 5초 → task-018 · Prisma 트랜잭션 5초 → task-019 ·
 * 세그먼트 수정 → task-020), 그때마다의 교훈은 **상수를 키우는 것만으로는 부족하다**는
 * 것이었다. 그래서 `txBudget.ts`·`client.ts:resolveDiarizeTimeoutMs`와 같은 형태로
 * ① 예산을 작업량에서 유도하고 ② 튜닝 지점을 한 곳에 모으고 ③ 초과 시 숫자와 함께
 * 드러나게(`LlmTimeoutError`) 한다.
 *
 * ── 다만 이 경로에서는 "작업량 유도"가 약하다 (정직하게) ─────────────────────
 * DB 트랜잭션에서는 행 수가 비용을 사실상 결정했지만, LLM 호출은 다르다:
 *
 *  1. **프롬프트 크기가 이미 상수로 잘려 있다.** 분석은 `promptBuilder.truncateTranscript`가
 *     앞 16,000자 + 뒤 8,000자로, 추천은 `templateRecommend`가 앞 1,500자로 자른다.
 *     즉 전체 호출부의 프롬프트는 대략 1k~30k자 사이에 갇혀 있어 변동폭이 유계다.
 *  2. **실패가 작업량을 따라가지 않았다.** 위 로그에서 터진 두 경로 중 하나는 프롬프트가
 *     가장 작은 `recommend-template`(≈2~3k자)이다. 크기가 원인이었다면 가장 먼저 터질
 *     곳이 아니다.
 *  3. **지배적인 변동 요인은 생성 길이와 서버 부하**인데 둘 다 호출 전에 알 수 없다.
 *     Leader 실측 6회가 13.8 / 16.8 / 32.4 / 56.5 / 68.1 / 80.8초로 **6배** 출렁였고,
 *     콜드 스타트는 배제됐다(1회차 16.8 / 2회차 13.8초). 남은 유력 후보는 M4(24GB)를
 *     다른 프로젝트와 공유하는 데서 오는 부하 변동이지만 **확정하지 못했다.**
 *
 * 그래서 아래 값은 바닥값이 지배적이다. 프롬프트 항은 "길수록 오래 걸린다"는 확실한
 * 방향만 반영하는 보조항이고, 이 항이 바닥값을 유의미하게 흔들지 못한다는 사실 자체를
 * 기록해 둔다(분석 최대 프롬프트 30k자에서도 +60초, 바닥값의 1/3).
 *
 * ── 값의 근거 ────────────────────────────────────────────────────────────────
 * - `LLM_BASE_TIMEOUT_MS = 180초`: 완주한 관측 최대치가 80.8초이고, 그와 별개로 **120초
 *   상한을 넘긴 호출이 최소 1건** 실제로 있었다(위 20:46 로그). 즉 분포의 꼬리는 120초
 *   너머까지 간다. 180초는 "완주 관측 최대의 2.2배 / 초과가 확인된 120초의 1.5배"다.
 *   더 크게 잡을수록 헛실패는 줄지만 사용자가 실패를 알기까지 더 오래 기다린다 — 분석은
 *   사용자가 화면 앞에서 기다리는 동기 호출이고, `runJsonAnalysis`의 재시도까지 감안하면
 *   최악 대기가 이 값의 **2배**라는 점이 상한을 무한정 키우지 못하게 하는 제약이다.
 * - `LLM_MS_PER_1K_PROMPT_CHARS = 2초`: **측정값이 아니다.** 명목 prefill 속도(1k자 ≈
 *   400~650토큰, 부하 시 수백 tok/s)에 수 배 여유를 얹은 어림값이다. 실제 계수는 아래
 *   `llmClient`가 호출마다 남기는 `elapsed=`/`budget=`/`promptChars=` 로그로만 교정할 수
 *   있다 — 그 로그가 이 파일의 추측을 데이터로 바꾸기 위한 유일한 입력이다.
 * - `LLM_MAX_TIMEOUT_MS = 10분`: 예산이 사실상 "상한 없음"이 되는 것을 막는 천장
 *   (`txBudget.TX_MAX_TIMEOUT_MS`와 같은 값·같은 목적). 현재 계수에서 이 천장에 닿으려면
 *   프롬프트가 410k자여야 해서 실사용에서는 닿지 않는다.
 *
 * **이 값들을 "이번엔 맞게 골랐다"고 주장하지 않는다.** 이전 네 번과 다른 점은 값이 아니라
 * ① 근거가 실측 분포라는 것 ② 여섯 곳이 아니라 한 곳이라는 것 ③ 넘으면 `AbortError` 대신
 * 숫자가 붙은 오류로 드러난다는 것 ④ 다음 조정에 쓸 로그가 남는다는 것이다.
 */
import type { LlmMessage } from './llmClient'

/** 프롬프트 길이와 무관한 바닥값 — 생성 길이·서버 부하 변동 몫. */
export const LLM_BASE_TIMEOUT_MS = 180_000
/** 프롬프트 1,000자당 추가 예산(prefill 몫). */
export const LLM_MS_PER_1K_PROMPT_CHARS = 2_000
/** 상한의 상한. */
export const LLM_MAX_TIMEOUT_MS = 10 * 60 * 1000

/** 예산 산정에 쓰는 작업량 지표 — 보낼 messages의 content 총 길이(자). */
export function countPromptChars(messages: LlmMessage[]): number {
  if (!Array.isArray(messages)) return 0
  let total = 0
  for (const m of messages) {
    if (typeof m?.content === 'string') total += m.content.length
  }
  return total
}

/**
 * `min(LLM_MAX_TIMEOUT_MS, LLM_BASE_TIMEOUT_MS + ceil(chars/1000) × LLM_MS_PER_1K_PROMPT_CHARS)`.
 *
 * `promptChars`가 유한한 양수가 아니면 바닥값으로 떨어진다 — `setTimeout(NaN)`이 즉시
 * 발화해 "상한이 사실상 0"이 되던 함정(task-018 REV-018 L-3)과 같은 계열을 미리 막는다.
 */
export function resolveLlmTimeoutMs(promptChars: number): number {
  if (!Number.isFinite(promptChars) || promptChars <= 0) return LLM_BASE_TIMEOUT_MS
  const scaled = Math.ceil(promptChars / 1000) * LLM_MS_PER_1K_PROMPT_CHARS
  return Math.min(LLM_MAX_TIMEOUT_MS, LLM_BASE_TIMEOUT_MS + scaled)
}
