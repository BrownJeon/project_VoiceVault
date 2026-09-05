/**
 * task-035 QA 가드(G4 보강) — `runJsonAnalysis`의 `resolveTimeoutMs` 훅이 **시도마다 그 시도의
 * 실제 프롬프트로 재계산**되는지, 실제 재시도 흐름(스키마 위반 → 재시도 → 성공)을 그대로
 * 실행해 고정한다.
 *
 * `schemaValidate.test.ts`(task-003)의 "callOpts를 1차·재시도 두 호출 모두에 그대로 전달한다"
 * 테스트는 `resolveTimeoutMs`를 **지정하지 않았을 때**의 불변(동일 참조 전달)을 이미 고정한다.
 * 이 파일은 그 반대 경우 — `resolveTimeoutMs`를 **지정했을 때** 재시도 프롬프트(원본 + 1차
 * 원문 truncate + 재시도 지시, ≈+9,000자 실사용 규모)에 맞춰 값이 실제로 달라지는지를
 * 고정한다. `analysisRunner.ts`가 넘기는 콜백과 동일한 형태
 * (`(messages) => resolveBackgroundLlmTimeoutMs(countPromptChars(messages))`)를 그대로 쓴다 —
 * `llmBudget`을 mock하지 않고 실제 함수를 그대로 실행한다.
 */
import { runJsonAnalysis } from '@/lib/ai/schemaValidate'
import { countPromptChars, resolveBackgroundLlmTimeoutMs } from '@/lib/ai/llmBudget'
import type { LlmMessage } from '@/lib/ai/llmClient'
import { TPL_MEETING, A_VIOLATION, A_VALID } from './fixtures'

describe('runJsonAnalysis + resolveTimeoutMs — 재시도가 그 시도의 프롬프트로 재계산되는가', () => {
  test('1차 시도(작은 프롬프트)와 재시도(원본+원문+재시도지시, 훨씬 큰 프롬프트)가 서로 다른 timeoutMs를 받는다', async () => {
    // 1차 프롬프트를 의도적으로 작게(900자) 잡는다 — 재시도가 더해지는 원문(raw1)·재시도
    // 지시문만으로도 1,000자 버킷 경계를 넘어서게 하기 위해서다(아래 단언에서 실측으로 확인).
    const originalMessages: LlmMessage[] = [
      { role: 'system', content: 'S'.repeat(500) },
      { role: 'user', content: 'U'.repeat(400) },
    ]

    const chatFn = jest.fn().mockResolvedValueOnce(A_VIOLATION).mockResolvedValueOnce(A_VALID)
    const resolveTimeoutMs = (messages: LlmMessage[]) => resolveBackgroundLlmTimeoutMs(countPromptChars(messages))

    const result = await runJsonAnalysis({
      messages: originalMessages,
      schema: TPL_MEETING.outputSchema,
      chatFn,
      resolveTimeoutMs,
    })

    // 전제 확인: 재시도가 실제로 일어났다(1차가 스키마 위반이라 재시도 경로를 탔는가).
    expect(result.attempts).toBe(2)
    expect(chatFn).toHaveBeenCalledTimes(2)

    const [call1Messages, call1Opts] = chatFn.mock.calls[0] as [LlmMessage[], { timeoutMs?: number }]
    const [call2Messages, call2Opts] = chatFn.mock.calls[1] as [LlmMessage[], { timeoutMs?: number }]

    // 1차 호출은 원본 messages 그대로 받는다.
    expect(call1Messages).toBe(originalMessages)
    // 재시도 프롬프트는 원본보다 커야 한다(원본 + truncate(raw1,8000) + 재시도 지시).
    expect(countPromptChars(call2Messages)).toBeGreaterThan(countPromptChars(call1Messages))

    // 핵심 가드 — 각 시도의 timeoutMs가 **그 시도가 실제로 보낸 messages**로 계산된 값과
    // 정확히 일치한다(하드코딩된 숫자가 아니라 실제 llmBudget 함수로 재계산해 비교).
    expect(call1Opts.timeoutMs).toBe(resolveBackgroundLlmTimeoutMs(countPromptChars(call1Messages)))
    expect(call2Opts.timeoutMs).toBe(resolveBackgroundLlmTimeoutMs(countPromptChars(call2Messages)))

    // 1차 값을 재사용했다면(버그) 아래가 실패한다 — 재시도가 더 큰 예산을 받아야 정상이다.
    expect(call2Opts.timeoutMs).toBeGreaterThan(call1Opts.timeoutMs!)
  })
})
