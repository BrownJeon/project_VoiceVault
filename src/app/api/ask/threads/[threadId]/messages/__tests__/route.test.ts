/**
 * POST /api/ask/threads/[threadId]/messages — 접수(202)·동시성 가드·과금 회귀 테스트(task-032).
 *
 * `@/lib/ask/orphanCleanup`는 `finalizeOrphanAskMessage`만 스텁하고 `ASK_STALL_MS`는 실제
 * 유도값을 그대로 쓴다 — 이 상수가 라우트의 시효 판정(`Date.now() - createdAt <= ASK_STALL_MS`)에
 * 직접 쓰이므로, 통째로 mock하면 라우트가 항상 "고아"로 오판해 이 파일이 고정하려는 409
 * 동시성 가드 자체가 무력화된다(`analysisRunner`류가 겪은 것과 같은 함정).
 *
 * `@/lib/vault/userLock`(`withUserLock`)은 mock하지 않는다 — 실제 프로미스 체이닝 락이
 * 동시 요청을 정말로 직렬화하는지가 이 파일의 핵심 관심사 중 하나다.
 */
jest.mock('@/lib/auth', () => ({ auth: jest.fn() }))
jest.mock('@/lib/db', () => ({
  prisma: {
    qaThread: { findUnique: jest.fn(), update: jest.fn() },
    qaMessage: { findFirst: jest.fn(), findMany: jest.fn(), create: jest.fn() },
    $transaction: jest.fn(),
  },
}))
jest.mock('@/lib/ask/askRunner', () => ({ runAskJob: jest.fn() }))
jest.mock('@/lib/ask/orphanCleanup', () => ({
  ...jest.requireActual('@/lib/ask/orphanCleanup'),
  finalizeOrphanAskMessage: jest.fn(),
}))
jest.mock('@/lib/billing/usageMeter', () => ({
  ...jest.requireActual('@/lib/billing/usageMeter'),
  checkAndCharge: jest.fn(),
}))

import { NextRequest } from 'next/server'
import { auth } from '@/lib/auth'
import { prisma } from '@/lib/db'
import { runAskJob } from '@/lib/ask/askRunner'
import { ASK_STALL_MS, finalizeOrphanAskMessage } from '@/lib/ask/orphanCleanup'
import { checkAndCharge } from '@/lib/billing/usageMeter'
import { POST } from '../route'

const SESSION = { user: { id: 'user-1', email: 'o@e.com', name: null, role: 'OWNER' } }
const THREAD = { id: 'thread-1', userId: 'user-1', title: null }

function call(threadId = 'thread-1', content = '질문입니다') {
  const req = new NextRequest(`http://localhost/api/ask/threads/${threadId}/messages`, {
    method: 'POST',
    body: JSON.stringify({ content }),
    headers: { 'Content-Type': 'application/json' },
  })
  return POST(req, { params: Promise.resolve({ threadId }) })
}

/** 정상 접수까지 이어지는 기본 mock 배선. 개별 테스트가 필요한 지점만 덮어쓴다. */
function wireHappyPath() {
  ;(auth as jest.Mock).mockResolvedValue(SESSION)
  ;(prisma.qaThread.findUnique as jest.Mock).mockResolvedValue(THREAD)
  ;(prisma.qaMessage.findMany as jest.Mock).mockResolvedValue([])
  ;(prisma.qaMessage.findFirst as jest.Mock).mockResolvedValue(null)
  ;(checkAndCharge as jest.Mock).mockResolvedValue({
    allowed: true,
    plan: 'OWNER',
    action: 'ASK',
    cost: 0,
    usageEventId: 'ue-1',
  })
  let seq = 0
  ;(prisma.qaMessage.create as jest.Mock).mockImplementation(async ({ data }: { data: { role: string } }) => {
    seq += 1
    return {
      id: data.role === 'USER' ? `msg-user-${seq}` : `msg-assistant-${seq}`,
      threadId: 'thread-1',
      citations: null,
      createdAt: new Date(),
      ...data,
    }
  })
  ;(prisma.qaThread.update as jest.Mock).mockResolvedValue({})
  ;(prisma.$transaction as jest.Mock).mockImplementation(async (ops: Promise<unknown>[]) => Promise.all(ops))
  ;(runAskJob as jest.Mock).mockResolvedValue(undefined)
}

beforeEach(() => {
  jest.clearAllMocks()
})

describe('POST /messages — S5 202 즉시 반환', () => {
  test('runAskJob이 끝나기를 기다리지 않고 202로 즉시 응답한다(RUNNING·content:"" 답변 행 포함)', async () => {
    wireHappyPath()
    // 백그라운드 작업이 끝나지 않는 상태로 둔다 — 라우트가 이걸 await하도록 되돌아가면
    // 이 테스트는 응답을 영영 못 받고 타임아웃으로 죽는다(뮤테이션 RED와 같은 원리).
    ;(runAskJob as jest.Mock).mockReturnValue(new Promise<void>(() => {}))

    const res = await call()
    const body = (await res.json()) as {
      ok: boolean
      userMessage: { status: string }
      assistantMessage: { status: string; content: string }
    }

    expect(res.status).toBe(202)
    expect(body.ok).toBe(true)
    expect(body.userMessage.status).toBe('DONE')
    expect(body.assistantMessage).toMatchObject({ status: 'RUNNING', content: '' })
    expect(runAskJob).toHaveBeenCalledTimes(1)
  })
})

describe('POST /messages — S1 이중 차감 방지(최우선)', () => {
  test('시효 안의 RUNNING이 있으면 409로 거절하고 checkAndCharge를 호출하지 않는다', async () => {
    wireHappyPath()
    ;(prisma.qaMessage.findFirst as jest.Mock).mockResolvedValue({
      id: 'running-1',
      createdAt: new Date(Date.now() - 60_000), // 1분 전 — 시효(ASK_STALL_MS) 이내
    })

    const res = await call()
    const body = (await res.json()) as { ok: boolean; error: string; messageId: string }

    expect(res.status).toBe(409)
    expect(body.ok).toBe(false)
    expect(body.messageId).toBe('running-1')
    expect(checkAndCharge).not.toHaveBeenCalled()
    expect(prisma.$transaction).not.toHaveBeenCalled()
    expect(runAskJob).not.toHaveBeenCalled()
    expect(finalizeOrphanAskMessage).not.toHaveBeenCalled()
  })

  test('동시에 같은 스레드에 두 번 요청해도 하나만 시작되고 나머지는 409다(withUserLock 직렬화, 실제 락)', async () => {
    wireHappyPath()
    let runningRow: { id: string; createdAt: Date } | null = null
    ;(prisma.qaMessage.findFirst as jest.Mock).mockImplementation(async () => runningRow)
    ;(prisma.qaMessage.create as jest.Mock).mockImplementation(async ({ data }: { data: { role: string } }) => {
      const row = { id: data.role === 'USER' ? 'msg-user-1' : 'msg-assistant-1', threadId: 'thread-1', citations: null, createdAt: new Date(), ...data }
      if (data.role === 'ASSISTANT') runningRow = { id: row.id, createdAt: row.createdAt }
      return row
    })

    const [r1, r2] = await Promise.all([call(), call()])
    const statuses = [r1.status, r2.status].sort()

    expect(statuses).toEqual([202, 409])
    expect(checkAndCharge).toHaveBeenCalledTimes(1)
    expect(runAskJob).toHaveBeenCalledTimes(1)
    expect(prisma.qaMessage.create).toHaveBeenCalledTimes(2) // USER+ASSISTANT, 한 번의 트랜잭션분만
  })

  test('잔액 부족(402)이면 RUNNING 행도 백그라운드 작업도 만들지 않는다', async () => {
    wireHappyPath()
    ;(checkAndCharge as jest.Mock).mockResolvedValue({
      allowed: false,
      status: 402,
      body: { error: 'INSUFFICIENT_TOKENS', message: '잔액 부족', billingUrl: '/profile' },
    })

    const res = await call()

    expect(res.status).toBe(402)
    expect(prisma.$transaction).not.toHaveBeenCalled()
    expect(runAskJob).not.toHaveBeenCalled()
  })
})

describe('POST /messages — S4 고아 RUNNING(시효 초과)은 마감 후 통과', () => {
  test('시효를 넘긴 RUNNING → finalizeOrphanAskMessage 호출 후 정상 접수(202) — 스레드가 영구 잠기지 않는다', async () => {
    wireHappyPath()
    ;(prisma.qaMessage.findFirst as jest.Mock).mockResolvedValue({
      id: 'orphan-1',
      createdAt: new Date(Date.now() - ASK_STALL_MS - 1000),
    })
    ;(finalizeOrphanAskMessage as jest.Mock).mockResolvedValue('finalized')

    const res = await call()

    expect(res.status).toBe(202)
    expect(finalizeOrphanAskMessage).toHaveBeenCalledWith({ messageId: 'orphan-1', userId: 'user-1' })
    expect(checkAndCharge).toHaveBeenCalledTimes(1)
    expect(runAskJob).toHaveBeenCalledTimes(1)
  })
})

describe('POST /messages — S8 대화 맥락은 DONE 메시지만 포함한다', () => {
  test('qaMessage.findMany가 status:"DONE" 필터로 호출되고, runAskJob에 넘어가는 history도 그 결과만 담는다', async () => {
    wireHappyPath()
    // 실제 DB의 WHERE 필터 + `orderBy: createdAt desc`를 흉내 내는 미니 인메모리 스토어(오래된
    // 순으로 정의) — RUNNING/FAILED 메시지가 섞여 있어도 DONE만 살아남아야 한다는 것을 쿼리
    // 인자 자체로 증명한다. 라우트가 결과를 `.reverse()`해 시간순으로 되돌리므로, 여기서도
    // 최신순(desc)으로 뒤집어 반환해야 실제 DB 응답 모양과 같아진다.
    const DB_MESSAGES = [
      { role: 'USER', content: '질문1', status: 'DONE' },
      { role: 'ASSISTANT', content: '답변1', status: 'DONE' },
      { role: 'ASSISTANT', content: '', status: 'RUNNING' },
      { role: 'ASSISTANT', content: '', status: 'FAILED' },
    ]
    ;(prisma.qaMessage.findMany as jest.Mock).mockImplementation(async ({ where }: { where: { status?: string } }) =>
      DB_MESSAGES.filter((m) => m.status === where.status).reverse(),
    )

    await call()

    expect(prisma.qaMessage.findMany).toHaveBeenCalledWith(
      expect.objectContaining({ where: { threadId: 'thread-1', status: 'DONE' } }),
    )
    const history = (runAskJob as jest.Mock).mock.calls[0][0].history
    expect(history).toEqual([
      { role: 'user', content: '질문1' },
      { role: 'assistant', content: '답변1' },
    ])
  })
})
