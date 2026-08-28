/**
 * task-021 R1-b 회귀 테스트 — 추천 실패가 **성공한 빈 목록과 구분**되는지 고정한다.
 *
 * 원 결함: 어떤 이유로 실패하든 응답이 `{ ok: true, recommendations: [] }`라, "추천할 것이
 * 없음"과 완전히 같았다. 2026-08-28 라이브에서 두 번(20:44:57 · 20:50:08) 상한 초과로
 * 실패했는데 화면에도 사용자에게도 아무 흔적이 없었다.
 *
 * 폴백을 없애는 것이 목적이 아니다(추천은 부가 기능이라 실패가 플로우를 막으면 안 된다).
 * 고정하는 것은 **폴백이 사실을 지우지 않는다**는 것 — 그래서 아래 두 축을 함께 단언한다:
 *  ① 실패해도 여전히 200 + `ok: true` + 빈 목록(플로우 비차단 계약 유지)
 *  ② 그러면서 `failed`/`reason`으로 실패 사실과 재시도 가치가 드러남
 */
jest.mock('@/lib/auth', () => ({ auth: jest.fn() }))
jest.mock('@/lib/db', () => ({
  prisma: {
    recording: { findUnique: jest.fn() },
    template: { findMany: jest.fn() },
  },
}))
jest.mock('@/lib/ai/schemaValidate', () => ({ runJsonAnalysis: jest.fn() }))
jest.mock('@/lib/ai/templateRecommend', () => ({
  buildRecommendMessages: jest.fn(() => ({ messages: [], schema: {} })),
  recommendDuplicateCheck: jest.fn(() => []),
}))

import { NextRequest } from 'next/server'
import { auth } from '@/lib/auth'
import { prisma } from '@/lib/db'
import { runJsonAnalysis } from '@/lib/ai/schemaValidate'
import { LlmTimeoutError } from '@/lib/ai/llmClient'
import { POST } from '../route'

const SESSION = { user: { id: 'user-1', email: 'o@e.com', name: null, role: 'OWNER' } }

type RecommendBody = {
  ok: boolean
  recommendations: { templateId: string; reason: string }[]
  failed?: boolean
  reason?: string
}

function call(id = 'rec-1') {
  const req = new NextRequest(`http://localhost/api/recordings/${id}/recommend-template`, { method: 'POST' })
  return POST(req, { params: Promise.resolve({ id }) })
}

describe('POST /api/recordings/[id]/recommend-template — 실패 노출', () => {
  let errorSpy: jest.SpyInstance

  beforeEach(() => {
    jest.clearAllMocks()
    errorSpy = jest.spyOn(console, 'error').mockImplementation(() => {})
    ;(auth as jest.Mock).mockResolvedValue(SESSION)
    ;(prisma.recording.findUnique as jest.Mock).mockResolvedValue({
      id: 'rec-1',
      userId: 'user-1',
      title: '회의',
      topic: null,
      purpose: null,
      speakers: [],
      transcript: { segments: [] },
    })
    ;(prisma.template.findMany as jest.Mock).mockResolvedValue([
      { id: 'tpl-1', name: 'A', description: null, category: 'meeting' },
      { id: 'tpl-2', name: 'B', description: null, category: 'personal' },
    ])
    ;(runJsonAnalysis as jest.Mock).mockResolvedValue({
      data: { recommendations: [{ templateId: 'tpl-1', reason: '회의록' }] },
      attempts: 1,
    })
  })

  afterEach(() => {
    errorSpy.mockRestore()
  })

  test('성공하면 failed 표시가 없다', async () => {
    const res = await call()
    const body = (await res.json()) as RecommendBody

    expect(res.status).toBe(200)
    expect(body.ok).toBe(true)
    expect(body.recommendations).toHaveLength(1)
    expect(body.failed).toBeUndefined()
  })

  test('상한 초과(LlmTimeoutError)면 폴백하되 reason=timeout으로 드러난다', async () => {
    ;(runJsonAnalysis as jest.Mock).mockRejectedValue(new LlmTimeoutError(280_000, 280_004, 2_500))

    const res = await call()
    const body = (await res.json()) as RecommendBody

    // ① 플로우 비차단 계약은 그대로
    expect(res.status).toBe(200)
    expect(body.ok).toBe(true)
    expect(body.recommendations).toEqual([])
    // ② 그러나 실패 사실은 남는다
    expect(body.failed).toBe(true)
    expect(body.reason).toBe('timeout')
  })

  test('그 밖의 실패는 reason=error — 시간 초과와 구분한다(재시도 가치가 다르다)', async () => {
    ;(runJsonAnalysis as jest.Mock).mockRejectedValue(new Error('HTTP 503: upstream busy'))

    const res = await call()
    const body = (await res.json()) as RecommendBody

    expect(res.status).toBe(200)
    expect(body.failed).toBe(true)
    expect(body.reason).toBe('error')
  })

  test('실패는 서버 로그에도 reason과 함께 남는다', async () => {
    ;(runJsonAnalysis as jest.Mock).mockRejectedValue(new LlmTimeoutError(280_000, 280_004, 2_500))

    await call()

    expect(errorSpy.mock.calls.map((c) => String(c[0])).join('\n')).toContain('reason=timeout')
  })

  test('전사가 없으면 실패가 아니다 — failed를 붙이지 않는다(정상 빈 목록과 혼동 금지)', async () => {
    ;(prisma.recording.findUnique as jest.Mock).mockResolvedValue({
      id: 'rec-1',
      userId: 'user-1',
      speakers: [],
      transcript: null,
    })

    const res = await call()
    const body = (await res.json()) as RecommendBody

    expect(body.ok).toBe(true)
    expect(body.recommendations).toEqual([])
    expect(body.failed).toBeUndefined()
  })

  test('후보 템플릿이 2개 미만인 것도 실패가 아니다', async () => {
    ;(prisma.template.findMany as jest.Mock).mockResolvedValue([
      { id: 'tpl-1', name: 'A', description: null, category: 'meeting' },
    ])

    const res = await call()
    const body = (await res.json()) as RecommendBody

    expect(body.recommendations).toEqual([])
    expect(body.failed).toBeUndefined()
    expect(runJsonAnalysis).not.toHaveBeenCalled()
  })

  test('LLM 호출부는 timeoutMs를 손으로 넘기지 않는다(상한은 llmBudget이 유도)', async () => {
    await call()

    const callOpts = (runJsonAnalysis as jest.Mock).mock.calls[0][0].callOpts
    expect(callOpts).not.toHaveProperty('timeoutMs')
  })
})
