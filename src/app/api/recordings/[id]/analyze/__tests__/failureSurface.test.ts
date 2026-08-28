/**
 * task-021 R1-c 회귀 테스트 — 분석 실패 **사유**가 응답과 DB에 도달하는지 고정한다.
 *
 * 원 결함: 어떤 실패든 응답이 `error: '분석에 실패했습니다'` 한 줄이고, 시간 초과는 DB
 * `errorMessage`에도 `'분석 중 오류가 발생했습니다'`로만 남았다. 분석은 사용자가 버튼을 눌러
 * 시작하는 명시적 동작이고, 시간 초과(재시도가 유효)와 스키마 위반(재시도해도 반복될 공산)은
 * 사용자가 취할 행동이 정반대라 구분되지 않으면 안 된다.
 *
 * 실패해도 유지돼야 하는 기존 계약(환불 · `FAILED` 기록 · 상태를 TRANSCRIBED로 되돌리기)도
 * 함께 단언한다 — 사유를 붙이면서 그쪽을 깨면 더 나쁘기 때문이다.
 */
jest.mock('@/lib/auth', () => ({ auth: jest.fn() }))
jest.mock('@/lib/db', () => ({
  prisma: {
    recording: { findUnique: jest.fn(), update: jest.fn() },
    template: { findUnique: jest.fn() },
    analysis: { create: jest.fn(), update: jest.fn() },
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
jest.mock('@/lib/billing/usageMeter', () => ({ checkAndCharge: jest.fn(), refundCharge: jest.fn() }))

import { NextRequest } from 'next/server'
import { auth } from '@/lib/auth'
import { prisma } from '@/lib/db'
import { runJsonAnalysis, AnalysisSchemaError } from '@/lib/ai/schemaValidate'
import { checkAndCharge, refundCharge } from '@/lib/billing/usageMeter'
import { LlmTimeoutError } from '@/lib/ai/llmClient'
import { POST } from '../route'

const SESSION = { user: { id: 'user-1', email: 'o@e.com', name: null, role: 'OWNER' } }

function call() {
  const req = new NextRequest('http://localhost/api/recordings/rec-1/analyze', {
    method: 'POST',
    body: JSON.stringify({ templateId: 'tpl-1' }),
    headers: { 'Content-Type': 'application/json' },
  })
  return POST(req, { params: Promise.resolve({ id: 'rec-1' }) })
}

/** `$transaction([...])`에 넘어간 `analysis.update` 인자에서 저장될 errorMessage를 꺼낸다. */
function persistedErrorMessage(): string {
  return (prisma.analysis.update as jest.Mock).mock.calls[0][0].data.errorMessage as string
}

describe('POST /api/recordings/[id]/analyze — 실패 사유 노출', () => {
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
    ;(checkAndCharge as jest.Mock).mockResolvedValue({ allowed: true })
    ;(refundCharge as jest.Mock).mockResolvedValue(undefined)
    ;(prisma.analysis.create as jest.Mock).mockImplementation(async ({ data }) => ({ id: 'an-1', ...data }))
    ;(prisma.recording.update as jest.Mock).mockResolvedValue({})
    ;(prisma.analysis.update as jest.Mock).mockImplementation((args) => args)
    ;(prisma.$transaction as jest.Mock).mockResolvedValue([{ id: 'an-1', status: 'FAILED' }])
  })

  afterEach(() => {
    errorSpy.mockRestore()
  })

  test('시간 초과면 상한 초 수와 재시도 안내가 응답에 실린다', async () => {
    ;(runJsonAnalysis as jest.Mock).mockRejectedValue(new LlmTimeoutError(200_000, 200_003, 24_000))

    const res = await call()
    const body = (await res.json()) as { ok: boolean; error: string }

    expect(res.status).toBe(502)
    expect(body.ok).toBe(false)
    expect(body.error).toContain('200초')
    expect(body.error).toContain('다시 시도')
    expect(body.error).not.toBe('분석에 실패했습니다')
  })

  test('시간 초과 사유는 DB(errorMessage)에도 남는다 — 이력 카드에서 사후 확인 가능', async () => {
    ;(runJsonAnalysis as jest.Mock).mockRejectedValue(new LlmTimeoutError(200_000, 200_003, 24_000))

    await call()

    expect(persistedErrorMessage()).toContain('200초')
    expect(persistedErrorMessage()).not.toBe('분석 중 오류가 발생했습니다')
  })

  test('스키마 위반은 시간 초과와 다른 안내를 주고 위반 전문은 이력에 저장된다', async () => {
    ;(runJsonAnalysis as jest.Mock).mockRejectedValue(
      new AnalysisSchemaError(['summary: 필수 필드 누락', 'items: 타입 오류'], '{"bad":1}'),
    )

    const res = await call()
    const body = (await res.json()) as { error: string }

    expect(body.error).toContain('형식 검증')
    expect(body.error).not.toContain('초를 넘겨')
    expect(persistedErrorMessage()).toBe('summary: 필수 필드 누락\nitems: 타입 오류')
  })

  test('원인을 특정할 수 없는 실패는 아무것도 단정하지 않는다', async () => {
    ;(runJsonAnalysis as jest.Mock).mockRejectedValue(new Error('boom'))

    const res = await call()
    const body = (await res.json()) as { error: string }

    expect(body.error).toBe('분석에 실패했습니다')
    expect(persistedErrorMessage()).toBe('분석 중 오류가 발생했습니다')
  })

  test('사유를 붙이면서 기존 실패 계약(환불·FAILED·상태 복귀)을 깨지 않는다', async () => {
    ;(runJsonAnalysis as jest.Mock).mockRejectedValue(new LlmTimeoutError(200_000, 200_003, 24_000))

    await call()

    expect(refundCharge).toHaveBeenCalledWith('user-1', { allowed: true }, 'REFUND_LLM_FAILED')
    expect((prisma.analysis.update as jest.Mock).mock.calls[0][0].data.status).toBe('FAILED')
    // recording.update 2회차 = 실패 트랜잭션 안의 상태 복귀(1회차는 ANALYZING 진입).
    const statuses = (prisma.recording.update as jest.Mock).mock.calls.map((c) => c[0].data.status)
    expect(statuses).toEqual(['ANALYZING', 'TRANSCRIBED'])
  })

  test('LLM 호출부는 timeoutMs를 손으로 넘기지 않는다(상한은 llmBudget이 유도)', async () => {
    ;(runJsonAnalysis as jest.Mock).mockResolvedValue({ data: {}, attempts: 1 })
    ;(prisma.$transaction as jest.Mock).mockResolvedValue([{ id: 'an-1', status: 'DONE' }])

    await call()

    const callOpts = (runJsonAnalysis as jest.Mock).mock.calls[0][0].callOpts
    expect(callOpts).not.toHaveProperty('timeoutMs')
  })
})
