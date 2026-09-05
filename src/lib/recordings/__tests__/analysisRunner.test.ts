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
// `refundCharge`(부수효과)만 스텁하고 **나머지는 실제 구현을 그대로 쓴다** — task-025가
// 환불 `reason` 상관키 생성을 `refundReasonFor`로 단일 출처화했기 때문이다. 여기서 포맷을
// 흉내 낸 가짜를 넣으면 실제 포맷이 바뀌어도 이 테스트가 옛 포맷으로 계속 통과해, 단일
// 출처화가 막으려던 드리프트를 테스트가 되살린다(`@/lib/db`는 위에서 이미 mock이라 안전).
jest.mock('@/lib/billing/usageMeter', () => ({
  ...jest.requireActual('@/lib/billing/usageMeter'),
  refundCharge: jest.fn(),
}))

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
  // task-035 §5: 백그라운드 예산이 커지면서 상한 표기가 120초 이상은 분 단위가 됐다
  // (`LlmTimeoutError.timeoutLabel`). 검증 의도는 그대로 — "어느 상한에 걸렸는지"와
  // "다시 시도하면 된다"가 저장 문구에 함께 남는가.
  test('시간 초과는 상한 표기와 재시도 안내를 담는다', () => {
    const msg = classifyAnalysisFailure(new LlmTimeoutError(200_000, 200_003, 24_000))
    expect(msg).toContain('3분') // 200초 → 분 단위 표기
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
    // `:an-1` 접미사는 task-025의 멱등 상관키(orphanCleanup이 "이미 환불됨"을 식별하는 키).
    // 이 테스트의 원 의도(환불이 FAILED 기록보다 **먼저** 일어난다)는 그대로 두고 대상
    // 문자열만 새 계약에 맞춘다 — 정확 일치 단언도 유지한다.
    expect(refundCharge).toHaveBeenCalledWith('user-1', CHARGE, 'REFUND_LLM_FAILED:an-1')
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
