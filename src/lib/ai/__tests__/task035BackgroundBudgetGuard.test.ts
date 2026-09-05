/**
 * task-035 QA 회귀 가드 — "값이 아니라 결합"을 고정한다.
 *
 * 이 라운드의 핵심 위험은 예산(`resolveBackgroundLlmTimeoutMs`)과 고아 판정 임계
 * (`ASK_STALL_MS`·`ANALYSIS_STALL_MS`)가 **함께** 움직여야 한다는 것이다. 누군가 예산만
 * 올리고 임계를 안 올리면 아직 살아서 도는 작업을 고아로 오판해 마감·환불한다.
 *
 * 그래서 아래 단언은 전부 **부등식**이고 **실제 상수를 import**한다 — 숫자를 손으로 적으면
 * 상수가 바뀔 때 가드가 조용히 무의미해진다(이번에 발견된 "로컬 복제 상수" 사고와 같은 계열).
 */
import { KB_DEFAULT_TIMEOUT_MS } from '@/lib/ai/kbClient'
import {
  LLM_BACKGROUND_MAX_TIMEOUT_MS,
  resolveBackgroundLlmTimeoutMs,
  resolveLlmTimeoutMs,
  LLM_MAX_TIMEOUT_MS,
} from '@/lib/ai/llmBudget'
import { ASK_STALL_MS } from '@/lib/ask/orphanCleanup'
import { ANALYSIS_STALL_MS } from '@/lib/recordings/progressStages'

describe('G1 — 고아 임계는 실제 최대 실행시간보다 커야 한다(결합 가드)', () => {
  test('ASK_STALL_MS > KB 검색 상한 + LLM 백그라운드 상한 (여유가 양수)', () => {
    // 우변은 runAskJob의 실제 최악 합법 실행시간(KB 검색 1회 + LLM 호출 1회)이다.
    // 이 부등식이 깨지면 아직 큐에서 기다리는 정상 답변을 고아로 마감·환불할 수 있다.
    expect(ASK_STALL_MS).toBeGreaterThan(KB_DEFAULT_TIMEOUT_MS + LLM_BACKGROUND_MAX_TIMEOUT_MS)
  })

  test('ANALYSIS_STALL_MS > 2 × LLM_BACKGROUND_MAX_TIMEOUT_MS (스키마 위반 시 재시도 1회 고정)', () => {
    // 우변은 runJsonAnalysis의 실제 최악 합법 실행시간(1차 시도 + 재시도 1회, 각자 새 예산).
    expect(ANALYSIS_STALL_MS).toBeGreaterThan(2 * LLM_BACKGROUND_MAX_TIMEOUT_MS)
  })
})

describe('G2 — 동기 경로 예산 불변 (중복 작성하지 않음)', () => {
  // `resolveLlmTimeoutMs`의 값 자체는 `src/lib/ai/__tests__/llmBudget.test.ts`가 이미
  // 실측 회귀·바닥값·천장·nginx/undici 관계까지 촘촘히 못 박고 있다(해당 파일 확인 완료).
  // 여기서 같은 값을 다시 단언하면 두 파일이 같은 상수를 두 번 고정하는 것뿐이라 중복이다.
  // 대신 이 파일에서는 "동기 예산이 백그라운드 예산의 계산에도 그대로 재사용되는가"만
  // 확인한다(G3에서 실제로 검증됨) — 값 자체의 재확인은 하지 않는다.
  test('sanity: resolveLlmTimeoutMs는 여전히 LLM_MAX_TIMEOUT_MS를 천장으로 갖는다', () => {
    // 값을 다시 못 박지 않고, G3가 의존하는 전제(천장 관계)만 최소 확인한다.
    expect(resolveLlmTimeoutMs(Number.MAX_SAFE_INTEGER)).toBe(LLM_MAX_TIMEOUT_MS)
  })
})

describe('G3 — 백그라운드 예산은 항상 동기 예산보다 크다', () => {
  test.each([
    ['바닥값 근처(작은 값)', 1],
    ['중간 크기', 9_000],
    ['실사용 최대 프롬프트', 27_000],
    ['재시도 프롬프트 크기', 36_000],
    ['천장 근처(매우 큰 값)', 1_000_000],
    ['천장을 한참 넘는 값', Number.MAX_SAFE_INTEGER],
  ])('%s (promptChars=%p) — background > sync', (_label, chars) => {
    expect(resolveBackgroundLlmTimeoutMs(chars)).toBeGreaterThan(resolveLlmTimeoutMs(chars))
  })

  test('배율이 아니라 정확히 대기 1건분(LLM_QUEUE_ALLOWANCE_MS = LLM_MAX_TIMEOUT_MS)만큼 유도된다', () => {
    // 천장에 걸리지 않는 크기에서는 "background - sync"가 정확히 대기 1건분이어야 한다.
    // 발명값이 아니라 유도값이라는 사양(§ai/llmBudget.ts 헤더)을 구조로 고정한다.
    const chars = 9_000
    expect(resolveBackgroundLlmTimeoutMs(chars) - resolveLlmTimeoutMs(chars)).toBe(LLM_MAX_TIMEOUT_MS)
  })
})
