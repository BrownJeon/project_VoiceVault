/**
 * task-035 QA 가드(G4) — `runAskJob`이 `chatMessages`에 **백그라운드 예산**
 * (`resolveBackgroundLlmTimeoutMs`)을 `timeoutMs`로 실제로 넘기는지 고정한다.
 *
 * `askRunner.test.ts`(task-032)는 성공/실패 경로와 환불 상관키를 고정하지만 `timeoutMs`
 * 값 자체는 단언하지 않는다. 이 파일은 그 배선만 따로 떼어 검증한다 — `chatMessages`는
 * mock하지만(실제 home-m4-api 호출 없음), **`llmBudget`은 mock하지 않고 실제 함수를
 * 그대로 실행**해 값을 비교한다(하드코딩된 숫자로 비교하지 않는다).
 */
jest.mock('@/lib/db', () => ({
  prisma: {
    qaMessage: { updateMany: jest.fn() },
  },
}))
jest.mock('@/lib/ai/kbClient', () => ({
  ...jest.requireActual('@/lib/ai/kbClient'),
  kbSearch: jest.fn(),
}))
jest.mock('@/lib/ai/llmClient', () => ({
  ...jest.requireActual('@/lib/ai/llmClient'),
  chatMessages: jest.fn(),
}))
jest.mock('@/lib/billing/usageMeter', () => ({
  ...jest.requireActual('@/lib/billing/usageMeter'),
  refundCharge: jest.fn(),
}))

import { prisma } from '@/lib/db'
import { kbSearch } from '@/lib/ai/kbClient'
import { chatMessages } from '@/lib/ai/llmClient'
import { countPromptChars, resolveBackgroundLlmTimeoutMs, resolveLlmTimeoutMs } from '@/lib/ai/llmBudget'
import type { ChargeSuccess } from '@/lib/billing/usageMeter'
import type { AskJobParams } from '../askRunner'
import { runAskJob } from '../askRunner'

const CHARGE: ChargeSuccess = { allowed: true, plan: 'TOKEN', action: 'ASK', cost: 1, usageEventId: 'ue-1' }

function params(overrides: Partial<AskJobParams> = {}): AskJobParams {
  return {
    assistantMessageId: 'msg-assistant-1',
    threadId: 'thread-1',
    userId: 'user-1',
    charge: CHARGE,
    question: '질문입니다',
    kbFilter: undefined,
    history: [],
    ctx: 'test',
    ...overrides,
  }
}

describe('runAskJob → chatMessages의 timeoutMs 배선', () => {
  beforeEach(() => {
    jest.clearAllMocks()
    ;(prisma.qaMessage.updateMany as jest.Mock).mockResolvedValue({ count: 1 })
    ;(kbSearch as jest.Mock).mockResolvedValue([])
    ;(chatMessages as jest.Mock).mockResolvedValue('답변')
  })

  test('timeoutMs가 실제로 전달된다(undefined면 이 가드가 즉시 잡는다)', async () => {
    await runAskJob(params())

    const [, opts] = (chatMessages as jest.Mock).mock.calls[0]
    expect(typeof opts.timeoutMs).toBe('number')
  })

  test('timeoutMs === resolveBackgroundLlmTimeoutMs(countPromptChars(실제로 보낸 messages)) — 정확히 일치', async () => {
    await runAskJob(params({ question: '짧은 질문' }))

    const [sentMessages, opts] = (chatMessages as jest.Mock).mock.calls[0]
    const expected = resolveBackgroundLlmTimeoutMs(countPromptChars(sentMessages))
    expect(opts.timeoutMs).toBe(expected)
    // 동기 예산이 아니라 백그라운드 예산이라는 것도 같은 자리에서 확인한다 — 이 부등식이
    // 깨지면 누군가 resolveLlmTimeoutMs로 되돌린 것이다(이번 라운드가 고치려던 바로 그 결함).
    expect(opts.timeoutMs).toBeGreaterThan(resolveLlmTimeoutMs(countPromptChars(sentMessages)))
  })

  test('질문·대화 이력이 길어지면(프롬프트가 커지면) timeoutMs도 그 실제 프롬프트 크기로 다시 계산된다', async () => {
    ;(chatMessages as jest.Mock).mockClear()
    await runAskJob(params({ question: '짧다' }))
    const [shortMessages, shortOpts] = (chatMessages as jest.Mock).mock.calls[0]

    ;(chatMessages as jest.Mock).mockClear()
    const longHistory = Array.from({ length: 20 }, (_, i) => ({
      role: (i % 2 === 0 ? 'user' : 'assistant') as 'user' | 'assistant',
      content: 'x'.repeat(1_000),
    }))
    await runAskJob(params({ question: '짧다', history: longHistory }))
    const [longMessages, longOpts] = (chatMessages as jest.Mock).mock.calls[0]

    expect(countPromptChars(longMessages)).toBeGreaterThan(countPromptChars(shortMessages))
    expect(shortOpts.timeoutMs).toBe(resolveBackgroundLlmTimeoutMs(countPromptChars(shortMessages)))
    expect(longOpts.timeoutMs).toBe(resolveBackgroundLlmTimeoutMs(countPromptChars(longMessages)))
    expect(longOpts.timeoutMs).toBeGreaterThan(shortOpts.timeoutMs)
  })
})
