/**
 * task-021 R1-c + **task-022 R2·R3** 회귀 테스트 — 분석 실패 **사유와 환불**이 응답 밖에서도
 * 끝까지 도달하는지 고정한다.
 *
 * 원 결함(task-021): 어떤 실패든 응답이 `error: '분석에 실패했습니다'` 한 줄이라 시간 초과와
 * 스키마 위반을 구분할 수 없었다 — 재시도가 유효한 경우와 그렇지 않은 경우라 사용자가 취할
 * 행동이 정반대다.
 *
 * task-022에서 그 응답 자체가 사라졌다(202 즉시 반환). 그래서 이 파일은 **라우트를 통과하는
 * 실제 백그라운드 경로**를 그대로 실행한다 — `runAnalysisJob`을 스텁으로 바꾸지 않고
 * `jest.requireActual`로 감싸 반환 프라미스만 붙잡아 기다린다. 스텁으로 대체하면 "라우트가
 * 넘긴 인자로 실제 실패 처리가 도는가"라는 이번 라운드의 핵심이 검증에서 빠진다.
 *
 * 고정하는 계약:
 *  · 응답(202)은 실패를 **기다리지 않는다** — 반환 시점에 아직 아무 실패 기록이 없다.
 *  · 그럼에도 실패 사유가 `Analysis.errorMessage`에 분류된 채 남는다(폴링이 읽는 유일한 채널).
 *  · **환불이 실행된다** — 응답이 끝난 뒤라 이 경로가 유일한 환불 지점이다(R3).
 *  · 상태 복귀(TRANSCRIBED)로 재시도가 막히지 않는다.
 */
jest.mock('@/lib/auth', () => ({ auth: jest.fn() }))
jest.mock('@/lib/db', () => ({
  prisma: {
    recording: { findUnique: jest.fn(), update: jest.fn() },
    template: { findUnique: jest.fn() },
    analysis: { create: jest.fn(), findFirst: jest.fn(), update: jest.fn() },
    $transaction: jest.fn(),
  },
}))
jest.mock('@/lib/ai/promptBuilder', () => ({ buildAnalysisMessages: jest.fn(() => []), buildVars: jest.fn(() => ({})) }))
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
// 부수효과가 있는 둘(`checkAndCharge`·`refundCharge`)만 스텁하고 **나머지는 실제 구현**을
// 쓴다 — task-025가 환불 `reason` 상관키를 `refundReasonFor`로 단일 출처화했으므로, 포맷을
// 흉내 낸 가짜를 넣으면 실제 포맷이 바뀌어도 이 테스트가 옛 포맷으로 통과해 버린다
// (`@/lib/db`는 위에서 이미 mock이라 requireActual이 실 DB를 잡지 않는다).
jest.mock('@/lib/billing/usageMeter', () => ({
  ...jest.requireActual('@/lib/billing/usageMeter'),
  checkAndCharge: jest.fn(),
  refundCharge: jest.fn(),
}))
// 실제 구현을 그대로 실행하되 반환 프라미스를 붙잡을 수 있게만 감싼다(스텁 아님).
jest.mock('@/lib/recordings/analysisRunner', () => {
  const actual = jest.requireActual('@/lib/recordings/analysisRunner')
  return {
    ...actual,
    runAnalysisJob: jest.fn((params: unknown) => actual.runAnalysisJob(params)),
  }
})

import { NextRequest } from 'next/server'
import { auth } from '@/lib/auth'
import { prisma } from '@/lib/db'
import { runJsonAnalysis, AnalysisSchemaError } from '@/lib/ai/schemaValidate'
import { regenerateRecordingDerivatives } from '@/lib/recordings/derivatives'
import { checkAndCharge, refundCharge } from '@/lib/billing/usageMeter'
import { LlmTimeoutError } from '@/lib/ai/llmClient'
import { runAnalysisJob, SCHEMA_FAILURE_HEADLINE } from '@/lib/recordings/analysisRunner'
import { POST } from '../route'

const SESSION = { user: { id: 'user-1', email: 'o@e.com', name: null, role: 'OWNER' } }
const CHARGE = { allowed: true, plan: 'TOKEN', action: 'LLM_ANALYZE', cost: 2, usageEventId: 'ue-1' }

function call() {
  const req = new NextRequest('http://localhost/api/recordings/rec-1/analyze', {
    method: 'POST',
    body: JSON.stringify({ templateId: 'tpl-1' }),
    headers: { 'Content-Type': 'application/json' },
  })
  return POST(req, { params: Promise.resolve({ id: 'rec-1' }) })
}

/** 라우트가 `await` 없이 띄운 백그라운드 작업이 끝날 때까지 기다린다. */
function backgroundJob(): Promise<void> {
  const results = (runAnalysisJob as jest.Mock).mock.results
  expect(results).toHaveLength(1)
  return results[0].value as Promise<void>
}

/** `$transaction([...])`에 넘어간 `analysis.update` 인자에서 저장될 errorMessage를 꺼낸다. */
function persistedErrorMessage(): string {
  return (prisma.analysis.update as jest.Mock).mock.calls[0][0].data.errorMessage as string
}

describe('POST /api/recordings/[id]/analyze — 비동기 실패 노출·환불', () => {
  let errorSpy: jest.SpyInstance

  beforeEach(() => {
    jest.clearAllMocks()
    errorSpy = jest.spyOn(console, 'error').mockImplementation(() => {})
    ;(auth as jest.Mock).mockResolvedValue(SESSION)
    ;(prisma.recording.findUnique as jest.Mock).mockResolvedValue({
      id: 'rec-1',
      userId: 'user-1',
      title: '회의',
      createdAt: new Date(),
      status: 'TRANSCRIBED',
      topic: null,
      purpose: null,
      issues: null,
      speakers: [],
      transcript: { id: 'tr-1', contentVersion: 1, segments: [] },
    })
    ;(prisma.template.findUnique as jest.Mock).mockResolvedValue({
      id: 'tpl-1',
      isSystem: true,
      userId: null,
      name: '회의록',
      promptTemplate: 'p',
      outputSchema: { type: 'object' },
    })
    ;(checkAndCharge as jest.Mock).mockResolvedValue(CHARGE)
    ;(refundCharge as jest.Mock).mockResolvedValue(undefined)
    ;(prisma.analysis.findFirst as jest.Mock).mockResolvedValue(null)
    ;(prisma.analysis.create as jest.Mock).mockImplementation(async ({ data }) => ({ id: 'an-1', ...data }))
    ;(prisma.recording.update as jest.Mock).mockResolvedValue({})
    ;(prisma.analysis.update as jest.Mock).mockImplementation((args) => args)
    ;(prisma.$transaction as jest.Mock).mockResolvedValue([{ id: 'an-1', status: 'FAILED' }])
    ;(regenerateRecordingDerivatives as jest.Mock).mockResolvedValue(undefined)
  })

  afterEach(() => {
    errorSpy.mockRestore()
  })

  test('R1·R2 — 202를 먼저 돌려주고, 실패는 그 뒤에 FAILED로 기록된다', async () => {
    // LLM 결과를 테스트가 직접 쥐고 있다가 응답을 확인한 **뒤에** 실패시킨다. "응답이 실패를
    // 기다리지 않는다"를 타이밍 우연이 아니라 순서로 고정하기 위함.
    let failLlm: (e: unknown) => void = () => {}
    ;(runJsonAnalysis as jest.Mock).mockReturnValue(
      new Promise((_resolve, reject) => {
        failLlm = reject
      }),
    )

    const res = await call()
    expect(res.status).toBe(202)
    expect(prisma.analysis.update).not.toHaveBeenCalled() // 아직 아무 실패도 기록되지 않았다
    expect(refundCharge).not.toHaveBeenCalled()

    failLlm(new LlmTimeoutError(200_000, 200_003, 24_000))
    await backgroundJob()

    expect((prisma.analysis.update as jest.Mock).mock.calls[0][0].data.status).toBe('FAILED')
    expect(persistedErrorMessage()).toContain('3분') // 200초 상한 → 분 단위 표기(task-035 §5)
  })

  test('R2 — 시간 초과 사유가 errorMessage에 남는다(폴링이 읽는 유일한 채널)', async () => {
    ;(runJsonAnalysis as jest.Mock).mockRejectedValue(new LlmTimeoutError(200_000, 200_003, 24_000))

    await call()
    await backgroundJob()

    expect(persistedErrorMessage()).toContain('3분') // 200초 상한 → 분 단위 표기(task-035 §5)
    expect(persistedErrorMessage()).toContain('다시 시도')
    expect(persistedErrorMessage()).not.toBe('분석 중 오류가 발생했습니다')
  })

  test('R2 — 스키마 위반은 헤드라인 + 위반 전문이 함께 남는다(동기 응답이 하던 분류를 대신한다)', async () => {
    ;(runJsonAnalysis as jest.Mock).mockRejectedValue(
      new AnalysisSchemaError(['summary: 필수 필드 누락', 'items: 타입 오류'], '{"bad":1}'),
    )

    await call()
    await backgroundJob()

    const saved = persistedErrorMessage()
    expect(saved).toContain(SCHEMA_FAILURE_HEADLINE)
    expect(saved).toContain('summary: 필수 필드 누락')
    expect(saved).toContain('items: 타입 오류')
    // task-035 §5 이후 시간 초과 문구는 "상한(3분)을 넘겨 중단됐습니다"라 '초를 넘겨'가
    // 더는 그 문구의 지문이 아니다. 대조 대상을 실제로 남는 꼬리말로 바꾼다(의도 동일).
    expect(saved).not.toContain('넘겨 중단됐습니다') // 시간 초과 문구와 섞이지 않는다
  })

  test('R2 — 원인을 특정할 수 없는 실패는 아무것도 단정하지 않는다', async () => {
    ;(runJsonAnalysis as jest.Mock).mockRejectedValue(new Error('boom'))

    await call()
    await backgroundJob()

    expect(persistedErrorMessage()).toBe('분석 중 오류가 발생했습니다')
  })

  test('R3 — 비동기 실패에서도 선차감분이 환불된다(응답이 끝난 뒤라 여기가 유일한 환불 지점)', async () => {
    ;(runJsonAnalysis as jest.Mock).mockRejectedValue(new LlmTimeoutError(200_000, 200_003, 24_000))

    await call()
    await backgroundJob()

    expect(refundCharge).toHaveBeenCalledTimes(1)
    // reason에 붙은 `:an-1`은 task-025의 **멱등 상관키**다 — 사후 고아 정리가 "이미 환불된
    // 고아"를 식별하는 유일한 근거라 값이 정확히 이 포맷이어야 한다(접미사가 빠지면
    // orphanCleanup의 조회가 못 찾아 이중 환불이 된다). 단언 강도는 그대로 정확 일치다.
    expect(refundCharge).toHaveBeenCalledWith('user-1', CHARGE, 'REFUND_LLM_FAILED:an-1')
  })

  test('실패해도 상태는 TRANSCRIBED로 되돌아간다(ANALYZING에 갇히지 않는다)', async () => {
    ;(runJsonAnalysis as jest.Mock).mockRejectedValue(new Error('boom'))

    await call()
    await backgroundJob()

    // 1회차는 접수 시 ANALYZING 진입, 2회차는 실패 트랜잭션 안의 복귀.
    const statuses = (prisma.recording.update as jest.Mock).mock.calls.map((c) => c[0].data.status)
    expect(statuses).toEqual(['ANALYZING', 'TRANSCRIBED'])
  })

  test('성공하면 DONE·ANALYZED로 기록하고 환불하지 않으며 파생물을 재생성한다', async () => {
    ;(runJsonAnalysis as jest.Mock).mockResolvedValue({ data: { summary: 's' }, attempts: 1 })
    ;(prisma.$transaction as jest.Mock).mockResolvedValue([{ id: 'an-1', status: 'DONE' }])

    await call()
    await backgroundJob()

    expect((prisma.analysis.update as jest.Mock).mock.calls[0][0].data.status).toBe('DONE')
    expect((prisma.recording.update as jest.Mock).mock.calls.map((c) => c[0].data.status)).toEqual([
      'ANALYZING',
      'ANALYZED',
    ])
    expect(refundCharge).not.toHaveBeenCalled()
    expect(regenerateRecordingDerivatives).toHaveBeenCalledTimes(1)
    expect((regenerateRecordingDerivatives as jest.Mock).mock.calls[0][0]).toBe('rec-1')
  })

  test('LLM 호출부는 timeoutMs를 손으로 넘기지 않는다(상한은 llmBudget이 유도)', async () => {
    ;(runJsonAnalysis as jest.Mock).mockResolvedValue({ data: {}, attempts: 1 })
    ;(prisma.$transaction as jest.Mock).mockResolvedValue([{ id: 'an-1', status: 'DONE' }])

    await call()
    await backgroundJob()

    const callOpts = (runJsonAnalysis as jest.Mock).mock.calls[0][0].callOpts
    expect(callOpts).not.toHaveProperty('timeoutMs')
  })
})
