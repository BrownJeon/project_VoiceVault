/**
 * task-035 QA 가드(G4) — `runAnalysisJob`이 `runJsonAnalysis`에 실제로 `resolveTimeoutMs`를
 * 넘기고, 그 콜백이 **백그라운드 예산**(`resolveBackgroundLlmTimeoutMs`)을 돌려주는지 고정한다.
 *
 * Developer 보고(task-035): "`failureSurface.test.ts:235`의 '`timeoutMs`를 손으로 넘기지
 * 않는다' 가드가 이제 부분적이다 — `callOpts`에 `timeoutMs`가 없는지만 보므로 새
 * `resolveTimeoutMs` 배선이 사라져도 통과한다." 이 파일은 그 배선 자체를 검증 대상으로
 * 삼는다 — `runJsonAnalysis`는 mock하지만(실제 home-m4-api 호출 없음), **`llmBudget`은
 * mock하지 않고 실제 함수를 그대로 실행**해 콜백의 산출값을 검증한다.
 */
jest.mock('@/lib/db', () => ({
  prisma: {
    recording: { update: jest.fn() },
    analysis: { update: jest.fn() },
    $transaction: jest.fn(),
  },
}))
jest.mock('@/lib/ai/schemaValidate', () => ({
  runJsonAnalysis: jest.fn(),
  AnalysisSchemaError: class AnalysisSchemaError extends Error {},
}))
jest.mock('@/lib/recordings/derivatives', () => ({ regenerateRecordingDerivatives: jest.fn() }))
jest.mock('@/lib/billing/usageMeter', () => ({
  ...jest.requireActual('@/lib/billing/usageMeter'),
  refundCharge: jest.fn(),
}))

import { prisma } from '@/lib/db'
import { runJsonAnalysis } from '@/lib/ai/schemaValidate'
import { regenerateRecordingDerivatives } from '@/lib/recordings/derivatives'
import { refundCharge } from '@/lib/billing/usageMeter'
import { countPromptChars, resolveBackgroundLlmTimeoutMs, resolveLlmTimeoutMs } from '@/lib/ai/llmBudget'
import type { LlmMessage } from '@/lib/ai/llmClient'
import type { ChargeSuccess } from '@/lib/billing/usageMeter'
import { runAnalysisJob } from '../analysisRunner'

const CHARGE: ChargeSuccess = {
  allowed: true,
  plan: 'TOKEN',
  action: 'LLM_ANALYZE',
  cost: 2,
  usageEventId: 'ue-1',
}

function params() {
  return {
    analysisId: 'an-1',
    recordingId: 'rec-1',
    templateId: 'tpl-1',
    userId: 'user-1',
    charge: CHARGE,
    messages: [{ role: 'user' as const, content: 'p' }],
    schema: { type: 'object' },
    ctx: 'test',
  }
}

describe('runAnalysisJob → runJsonAnalysis의 resolveTimeoutMs 배선', () => {
  beforeEach(() => {
    jest.clearAllMocks()
    ;(prisma.analysis.update as jest.Mock).mockImplementation((args) => args)
    ;(prisma.recording.update as jest.Mock).mockImplementation((args) => args)
    ;(prisma.$transaction as jest.Mock).mockResolvedValue([])
    ;(refundCharge as jest.Mock).mockResolvedValue(undefined)
    ;(regenerateRecordingDerivatives as jest.Mock).mockResolvedValue(undefined)
    ;(runJsonAnalysis as jest.Mock).mockResolvedValue({ data: {}, attempts: 1 })
  })

  test('resolveTimeoutMs 콜백이 실제로 전달된다(undefined면 이 가드가 즉시 잡는다)', async () => {
    await runAnalysisJob(params())

    const opts = (runJsonAnalysis as jest.Mock).mock.calls[0][0]
    expect(typeof opts.resolveTimeoutMs).toBe('function')
  })

  test.each([
    ['작은 프롬프트', 500],
    ['1차 시도 규모(≈20,896자 실사용 실패 지점)', 20_896],
    ['재시도 프롬프트 규모(1차+≈9,000자)', 29_896],
  ])('%s(chars=%p) — 콜백이 resolveBackgroundLlmTimeoutMs(countPromptChars(...))를 그대로 돌려준다', async (
    _label,
    chars,
  ) => {
    await runAnalysisJob(params())

    const opts = (runJsonAnalysis as jest.Mock).mock.calls[0][0]
    const syntheticMessages: LlmMessage[] = [{ role: 'user', content: 'x'.repeat(chars) }]

    const actual = opts.resolveTimeoutMs(syntheticMessages)
    const expected = resolveBackgroundLlmTimeoutMs(countPromptChars(syntheticMessages))
    expect(actual).toBe(expected)
    // 백그라운드 예산이지 동기 예산이 아니라는 것도 같은 자리에서 확인한다(G3와 같은 관계,
    // 여기서는 "이 배선이 실제로 그 관계를 쓰는가"를 본다).
    expect(actual).toBeGreaterThan(resolveLlmTimeoutMs(countPromptChars(syntheticMessages)))
  })

  test('두 시도(작은 프롬프트 vs +9,000자 재시도 규모)를 같은 콜백에 넣으면 서로 다른 값이 나온다(캐시·고정값 아님)', async () => {
    await runAnalysisJob(params())

    const opts = (runJsonAnalysis as jest.Mock).mock.calls[0][0]
    const firstAttempt: LlmMessage[] = [{ role: 'user', content: 'x'.repeat(900) }]
    const retryAttempt: LlmMessage[] = [{ role: 'user', content: 'x'.repeat(900 + 9_000) }]

    const firstTimeout = opts.resolveTimeoutMs(firstAttempt)
    const retryTimeout = opts.resolveTimeoutMs(retryAttempt)

    expect(firstTimeout).toBe(resolveBackgroundLlmTimeoutMs(countPromptChars(firstAttempt)))
    expect(retryTimeout).toBe(resolveBackgroundLlmTimeoutMs(countPromptChars(retryAttempt)))
    expect(retryTimeout).toBeGreaterThan(firstTimeout)
  })
})
