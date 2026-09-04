/**
 * GET /api/ask/threads/[threadId] — 폴링 지점 + lazy sweep 배선 회귀 테스트(task-032).
 * sweep 판정 자체(시효·CAS·상관키)는 `lib/ask/__tests__/orphanCleanup.test.ts`가 맡는다.
 * 여기서 고정하는 것은 "GET이 sweep 결과에 따라 재조회하는지 · 실패해도 200을 지키는지"다.
 */
jest.mock('@/lib/auth', () => ({ auth: jest.fn() }))
jest.mock('@/lib/db', () => ({
  prisma: {
    qaThread: { findUnique: jest.fn(), delete: jest.fn() },
    qaMessage: { findMany: jest.fn() },
  },
}))
jest.mock('@/lib/ask/orphanCleanup', () => ({ sweepAskThreadOrphans: jest.fn() }))

import { NextRequest } from 'next/server'
import { auth } from '@/lib/auth'
import { prisma } from '@/lib/db'
import { sweepAskThreadOrphans } from '@/lib/ask/orphanCleanup'
import { GET } from '../route'

const SESSION = { user: { id: 'user-1', email: 'o@e.com', name: null, role: 'OWNER' } }

function call(threadId = 'thread-1') {
  const req = new NextRequest(`http://localhost/api/ask/threads/${threadId}`)
  return GET(req, { params: Promise.resolve({ threadId }) })
}

beforeEach(() => {
  jest.clearAllMocks()
  ;(auth as jest.Mock).mockResolvedValue(SESSION)
  ;(prisma.qaThread.findUnique as jest.Mock).mockResolvedValue({ id: 'thread-1', userId: 'user-1', title: null })
})

describe('GET /threads/[threadId] — S4 lazy sweep 배선', () => {
  test('고아 없음(sweep=false) → 재조회 없이 최초 목록 그대로 반환(정상 경로 추가 쿼리 0)', async () => {
    const initial = [{ id: 'm1', status: 'DONE' }]
    ;(prisma.qaMessage.findMany as jest.Mock).mockResolvedValueOnce(initial)
    ;(sweepAskThreadOrphans as jest.Mock).mockResolvedValue(false)

    const res = await call()
    const body = (await res.json()) as { ok: boolean; messages: unknown[] }

    expect(res.status).toBe(200)
    expect(body.messages).toEqual(initial)
    expect(prisma.qaMessage.findMany).toHaveBeenCalledTimes(1)
    expect(sweepAskThreadOrphans).toHaveBeenCalledWith('user-1', initial)
  })

  test('고아 발견(sweep=true) → 재조회해서 최신 목록(FAILED로 바뀐 행 포함)을 반환', async () => {
    const stale = [{ id: 'm1', status: 'RUNNING' }]
    const refreshed = [{ id: 'm1', status: 'FAILED', errorMessage: '시효 초과' }]
    ;(prisma.qaMessage.findMany as jest.Mock).mockResolvedValueOnce(stale).mockResolvedValueOnce(refreshed)
    ;(sweepAskThreadOrphans as jest.Mock).mockResolvedValue(true)

    const res = await call()
    const body = (await res.json()) as { ok: boolean; messages: unknown[] }

    expect(body.messages).toEqual(refreshed)
    expect(prisma.qaMessage.findMany).toHaveBeenCalledTimes(2)
  })

  test('재조회가 실패해도 원본 목록으로 200을 응답한다(정리 실패가 폴링 화면을 죽이지 않는다)', async () => {
    const initial = [{ id: 'm1', status: 'RUNNING' }]
    ;(prisma.qaMessage.findMany as jest.Mock).mockResolvedValueOnce(initial).mockRejectedValueOnce(new Error('db down'))
    ;(sweepAskThreadOrphans as jest.Mock).mockResolvedValue(true)

    const res = await call()
    const body = (await res.json()) as { ok: boolean; messages: unknown[] }

    expect(res.status).toBe(200)
    expect(body.messages).toEqual(initial)
  })
})
