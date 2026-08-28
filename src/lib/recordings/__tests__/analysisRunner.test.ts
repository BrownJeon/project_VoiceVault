/**
 * task-022 — 요청 밖에서 도는 분석 실행부(`runAnalysisJob`)의 단위 계약.
 *
 * 라우트를 통과하는 통합 경로는 `app/api/recordings/[id]/analyze/__tests__/failureSurface.test.ts`가
 * 맡는다. 여기서 고정하는 것은 **호출자가 아무도 없을 때의 성질**이다 — 이 함수는 응답이 이미
 * 나간 뒤에 도는 유일한 코드라, 여기서 예외가 새어 나가면 아무도 받지 않는다(프로세스 레벨
 * unhandledRejection). 그리고 실패 기록마저 실패했을 때 그 사실이 로그에 남아야 한다 —
 * 그 분석은 `RUNNING`에 갇혀 사용자 화면이 영원히 "진행 중"이 되기 때문이다.
 */
jest.mock('@/lib/db', () => ({
  prisma: {
    recording: { update: jest.fn() },
    analysis: { update: jest.fn() },
    $transaction: jest.fn(),
  },
}))
jest.mock('@/lib/ai/schemaValidate', () => {
  class AnalysisSchemaError extends Error {
    violations: string[]
    raw: string
    constructor(violations: string[], raw: string) {
      super(violations.join('\n'))
      this.name = 'AnalysisSchemaError'
      this.violations = violations
      this.raw = raw
    }
  }
  return { runJsonAnalysis: jest.fn(), AnalysisSchemaError }
})
jest.mock('@/lib/recordings/derivatives', () => ({ regenerateRecordingDerivatives: jest.fn() }))
jest.mock('@/lib/billing/usageMeter', () => ({ refundCharge: jest.fn() }))

import { prisma } from '@/lib/db'
import { runJsonAnalysis, AnalysisSchemaError } from '@/lib/ai/schemaValidate'
import { regenerateRecordingDerivatives } from '@/lib/recordings/derivatives'
import { refundCharge } from '@/lib/billing/usageMeter'
import { LlmTimeoutError } from '@/lib/ai/llmClient'
import type { ChargeSuccess } from '@/lib/billing/usageMeter'
import { runAnalysisJob, classifyAnalysisFailure, SCHEMA_FAILURE_HEADLINE } from '../analysisRunner'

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

describe('classifyAnalysisFailure', () => {
  test('시간 초과는 상한 초 수와 재시도 안내를 담는다', () => {
    const msg = classifyAnalysisFailure(new LlmTimeoutError(200_000, 200_003, 24_000))
    expect(msg).toContain('200초')
    expect(msg).toContain('다시 시도')
  })

  test('스키마 위반은 헤드라인 뒤에 위반 목록을 줄바꿈으로 붙인다', () => {
    const msg = classifyAnalysisFailure(new AnalysisSchemaError(['a: 누락', 'b: 타입'], '{}'))
    expect(msg.split('\n')).toEqual([SCHEMA_FAILURE_HEADLINE, 'a: 누락', 'b: 타입'])
  })

  test('그 밖의 실패는 원인을 단정하지 않는다', () => {
    expect(classifyAnalysisFailure(new Error('boom'))).toBe('분석 중 오류가 발생했습니다')
    expect(classifyAnalysisFailure('문자열도 올 수 있다')).toBe('분석 중 오류가 발생했습니다')
  })
})

describe('runAnalysisJob', () => {
  let errorSpy: jest.SpyInstance

  beforeEach(() => {
    jest.clearAllMocks()
    errorSpy = jest.spyOn(console, 'error').mockImplementation(() => {})
    ;(prisma.analysis.update as jest.Mock).mockImplementation((args) => args)
    ;(prisma.recording.update as jest.Mock).mockImplementation((args) => args)
    ;(prisma.$transaction as jest.Mock).mockResolvedValue([])
    ;(refundCharge as jest.Mock).mockResolvedValue(undefined)
    ;(regenerateRecordingDerivatives as jest.Mock).mockResolvedValue(undefined)
  })

  afterEach(() => {
    errorSpy.mockRestore()
  })

  test('성공하면 결과를 DONE으로 저장하고 errorMessage를 지운다(재실행 시 옛 실패가 남지 않게)', async () => {
    ;(runJsonAnalysis as jest.Mock).mockResolvedValue({ data: { summary: 's' }, attempts: 2 })

    await runAnalysisJob(params())

    expect((prisma.analysis.update as jest.Mock).mock.calls[0][0].data).toEqual({
      status: 'DONE',
      resultJson: { summary: 's' },
      errorMessage: null,
    })
    expect(refundCharge).not.toHaveBeenCalled()
  })

  test('LLM이 실패하면 환불 → FAILED 기록 순으로 진행한다', async () => {
    ;(runJsonAnalysis as jest.Mock).mockRejectedValue(new Error('boom'))
    const order: string[] = []
    ;(refundCharge as jest.Mock).mockImplementation(async () => {
      order.push('refund')
    })
    ;(prisma.$transaction as jest.Mock).mockImplementation(async () => {
      order.push('persist')
      return []
    })

    await runAnalysisJob(params())

    expect(order).toEqual(['refund', 'persist'])
    expect(refundCharge).toHaveBeenCalledWith('user-1', CHARGE, 'REFUND_LLM_FAILED')
  })

  test('환불 자체가 실패해도 FAILED 기록은 계속된다(실패가 통째로 사라지지 않게)', async () => {
    ;(runJsonAnalysis as jest.Mock).mockRejectedValue(new Error('boom'))
    ;(refundCharge as jest.Mock).mockRejectedValue(new Error('ledger down'))

    await expect(runAnalysisJob(params())).resolves.toBeUndefined()

    expect((prisma.analysis.update as jest.Mock).mock.calls[0][0].data.status).toBe('FAILED')
  })

  test('실패 기록마저 실패하면 RUNNING에 남는다는 사실을 분석 id와 함께 로그로 남긴다', async () => {
    ;(runJsonAnalysis as jest.Mock).mockRejectedValue(new Error('boom'))
    ;(prisma.$transaction as jest.Mock).mockRejectedValue(new Error('db down'))

    await expect(runAnalysisJob(params())).resolves.toBeUndefined()

    const logged = errorSpy.mock.calls.map((c) => String(c[0])).join('\n')
    expect(logged).toContain('an-1')
    expect(logged).toContain('RUNNING')
  })

  test('파생물 재생성이 실패해도 분석은 DONE으로 남는다(부가 기능이 본체를 되돌리지 않는다)', async () => {
    ;(runJsonAnalysis as jest.Mock).mockResolvedValue({ data: {}, attempts: 1 })
    ;(regenerateRecordingDerivatives as jest.Mock).mockRejectedValue(new Error('vault down'))

    await expect(runAnalysisJob(params())).resolves.toBeUndefined()

    expect((prisma.analysis.update as jest.Mock).mock.calls[0][0].data.status).toBe('DONE')
    expect(refundCharge).not.toHaveBeenCalled()
  })

  test('어떤 경로로도 reject하지 않는다 — 응답이 이미 나간 뒤라 받아줄 호출자가 없다', async () => {
    ;(runJsonAnalysis as jest.Mock).mockRejectedValue(new Error('boom'))
    ;(refundCharge as jest.Mock).mockRejectedValue(new Error('ledger down'))
    ;(prisma.$transaction as jest.Mock).mockRejectedValue(new Error('db down'))

    await expect(runAnalysisJob(params())).resolves.toBeUndefined()
  })
})
