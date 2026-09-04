/**
 * askRunner 단위테스트 — task-032. `runAskJob`의 성공/실패 경로와 §4 환불 상관키
 * (`refundReasonFor('LLM_FAILED', assistantMessageId)`)를 고정한다. 통합(라우트 경유)
 * 경로는 `messages/__tests__/route.test.ts`가 맡는다.
 *
 * `@/lib/billing/usageMeter`는 `refundCharge`만 스텁하고 나머지는 실제 구현을 쓴다
 * (`refundReasonFor` 자체가 검증 대상이라 — `analysisRunner.test.ts`와 동일 관례).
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
import { kbSearch, ASK_KB_COLLECTION } from '@/lib/ai/kbClient'
import { chatMessages, LlmTimeoutError } from '@/lib/ai/llmClient'
import { refundCharge, refundReasonFor } from '@/lib/billing/usageMeter'
import type { ChargeSuccess } from '@/lib/billing/usageMeter'
import type { AskJobParams } from '../askRunner'
import { runAskJob, classifyAskFailure, ASK_GENERIC_FAILURE_MESSAGE, KB_TOP_K } from '../askRunner'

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

describe('classifyAskFailure', () => {
  test('LlmTimeoutError는 상한 초 수를 담는다', () => {
    const msg = classifyAskFailure(new LlmTimeoutError(60_000, 60_050, 100))
    expect(msg).toContain('60초')
  })

  test('그 밖의 실패는 일반 문구로 통일한다', () => {
    expect(classifyAskFailure(new Error('boom'))).toBe(ASK_GENERIC_FAILURE_MESSAGE)
    expect(classifyAskFailure('문자열도 올 수 있다')).toBe(ASK_GENERIC_FAILURE_MESSAGE)
  })
})

describe('runAskJob — S6 성공 경로', () => {
  beforeEach(() => {
    jest.clearAllMocks()
    ;(prisma.qaMessage.updateMany as jest.Mock).mockResolvedValue({ count: 1 })
  })

  test('KB 검색+LLM 성공 → CAS로 DONE 저장, content·citations을 채운다', async () => {
    ;(kbSearch as jest.Mock).mockResolvedValue([
      {
        id: 'h1',
        score: 0.9,
        text: '녹음 발췌',
        metadata: { sourceType: 'recording', recordingId: 'rec-1', recordingTitle: '회의', startSec: 10, endSec: 20 },
      },
    ])
    ;(chatMessages as jest.Mock).mockResolvedValue('답은 [출처1]에 있습니다.')

    await runAskJob(params())

    expect(kbSearch).toHaveBeenCalledWith(ASK_KB_COLLECTION, '질문입니다', { topK: KB_TOP_K, filter: undefined })
    expect(refundCharge).not.toHaveBeenCalled()

    const call = (prisma.qaMessage.updateMany as jest.Mock).mock.calls[0][0]
    expect(call.where).toEqual({ id: 'msg-assistant-1', status: 'RUNNING' })
    expect(call.data.status).toBe('DONE')
    expect(call.data.content).toBe('답은 [출처1]에 있습니다.')
    expect(call.data.errorMessage).toBeNull()
    expect(call.data.citations).toEqual([
      { sourceType: 'RECORDING', sourceId: 'rec-1', title: '회의', snippet: '녹음 발췌', startSec: 10, endSec: 20 },
    ])
  })

  test('인용된 출처가 없으면 citations은 배열이 아닌 JsonNull 값이다', async () => {
    ;(kbSearch as jest.Mock).mockResolvedValue([])
    ;(chatMessages as jest.Mock).mockResolvedValue('근거 없이 답합니다.')

    await runAskJob(params())

    const call = (prisma.qaMessage.updateMany as jest.Mock).mock.calls[0][0]
    expect(call.data.status).toBe('DONE')
    expect(Array.isArray(call.data.citations)).toBe(false)
  })

  test('KB 검색 실패는 출처 없음으로 폴백하고 LLM 호출은 계속한다(장애 격리, task-008)', async () => {
    ;(kbSearch as jest.Mock).mockRejectedValue(new Error('qdrant down'))
    ;(chatMessages as jest.Mock).mockResolvedValue('그래도 답합니다.')
    const errorSpy = jest.spyOn(console, 'error').mockImplementation(() => {})

    await runAskJob(params())

    expect(chatMessages).toHaveBeenCalledTimes(1)
    const call = (prisma.qaMessage.updateMany as jest.Mock).mock.calls[0][0]
    expect(call.data.status).toBe('DONE')
    expect(refundCharge).not.toHaveBeenCalled()
    errorSpy.mockRestore()
  })

  test('CAS 패배(이미 다른 경로가 마감) → 덮어쓰지 않고 경고만 남긴다', async () => {
    ;(prisma.qaMessage.updateMany as jest.Mock).mockResolvedValue({ count: 0 })
    ;(kbSearch as jest.Mock).mockResolvedValue([])
    ;(chatMessages as jest.Mock).mockResolvedValue('늦게 도착한 답')
    const warnSpy = jest.spyOn(console, 'warn').mockImplementation(() => {})

    await expect(runAskJob(params())).resolves.toBeUndefined()

    expect(warnSpy).toHaveBeenCalled()
    expect(refundCharge).not.toHaveBeenCalled()
    warnSpy.mockRestore()
  })
})

describe('runAskJob — S7 실패 경로: 환불 상관키(§4)', () => {
  beforeEach(() => {
    jest.clearAllMocks()
    ;(prisma.qaMessage.updateMany as jest.Mock).mockResolvedValue({ count: 1 })
    ;(kbSearch as jest.Mock).mockResolvedValue([])
  })

  test('LLM 실패 → refundCharge가 refundReasonFor("LLM_FAILED", assistantMessageId)로 정확히 1회 호출된다', async () => {
    ;(chatMessages as jest.Mock).mockRejectedValue(new Error('llm down'))
    ;(refundCharge as jest.Mock).mockResolvedValue(undefined)
    const errorSpy = jest.spyOn(console, 'error').mockImplementation(() => {})

    await runAskJob(params())

    expect(refundCharge).toHaveBeenCalledTimes(1)
    expect(refundCharge).toHaveBeenCalledWith('user-1', CHARGE, refundReasonFor('LLM_FAILED', 'msg-assistant-1'))

    const call = (prisma.qaMessage.updateMany as jest.Mock).mock.calls[0][0]
    expect(call.where).toEqual({ id: 'msg-assistant-1', status: 'RUNNING' })
    expect(call.data.status).toBe('FAILED')
    expect(typeof call.data.errorMessage).toBe('string')
    errorSpy.mockRestore()
  })

  test('시간 초과 실패는 errorMessage에 상한 초 수가 그대로 담긴다', async () => {
    ;(chatMessages as jest.Mock).mockRejectedValue(new LlmTimeoutError(90_000, 90_010, 500))
    ;(refundCharge as jest.Mock).mockResolvedValue(undefined)
    const errorSpy = jest.spyOn(console, 'error').mockImplementation(() => {})

    await runAskJob(params())

    const call = (prisma.qaMessage.updateMany as jest.Mock).mock.calls[0][0]
    expect(call.data.errorMessage).toContain('90초')
    errorSpy.mockRestore()
  })

  test('환불 → FAILED 기록 순서(환불이 먼저 — 뒤집으면 중간 상태가 사후 정리를 피해간다)', async () => {
    ;(chatMessages as jest.Mock).mockRejectedValue(new Error('llm down'))
    const order: string[] = []
    ;(refundCharge as jest.Mock).mockImplementation(async () => {
      order.push('refund')
    })
    ;(prisma.qaMessage.updateMany as jest.Mock).mockImplementation(async (args: { data: { status: string } }) => {
      order.push(args.data.status === 'FAILED' ? 'persist' : 'other')
      return { count: 1 }
    })
    const errorSpy = jest.spyOn(console, 'error').mockImplementation(() => {})

    await runAskJob(params())

    expect(order).toEqual(['refund', 'persist'])
    errorSpy.mockRestore()
  })

  test('환불 자체가 실패해도 FAILED 기록은 계속된다(실패가 통째로 사라지지 않게)', async () => {
    ;(chatMessages as jest.Mock).mockRejectedValue(new Error('llm down'))
    ;(refundCharge as jest.Mock).mockRejectedValue(new Error('ledger down'))
    const errorSpy = jest.spyOn(console, 'error').mockImplementation(() => {})

    await expect(runAskJob(params())).resolves.toBeUndefined()

    const call = (prisma.qaMessage.updateMany as jest.Mock).mock.calls[0][0]
    expect(call.data.status).toBe('FAILED')
    errorSpy.mockRestore()
  })

  test('실패 기록마저 실패해도, 어떤 경로로도 reject하지 않는다(응답이 이미 나간 뒤라 받아줄 호출자가 없다)', async () => {
    ;(chatMessages as jest.Mock).mockRejectedValue(new Error('llm down'))
    ;(refundCharge as jest.Mock).mockRejectedValue(new Error('ledger down'))
    ;(prisma.qaMessage.updateMany as jest.Mock).mockRejectedValue(new Error('db down'))
    const errorSpy = jest.spyOn(console, 'error').mockImplementation(() => {})

    await expect(runAskJob(params())).resolves.toBeUndefined()

    const logged = errorSpy.mock.calls.map((c) => String(c[0])).join('\n')
    expect(logged).toContain('msg-assistant-1')
    expect(logged).toContain('RUNNING')
    errorSpy.mockRestore()
  })
})
