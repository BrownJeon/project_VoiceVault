/**
 * ask/orphanCleanup 단위테스트 — task-032. `recordings/__tests__/orphanCleanup.test.ts`
 * (task-025)와 같은 3중 방어 검증 방식을 Ask 경로에 그대로 이식한다.
 *
 * `@/lib/billing/usageMeter`는 mock하지 않고 실제 구현을 쓴다 — `COST_TABLE.ASK`·
 * `refundReasonFor`·`orphanRefundReasonsFor`가 검증 대상 그 자체이기 때문이다. (이 프로젝트가
 * task-025에서 usageMeter 전체를 mock해 `refundReasonFor`가 `undefined`가 됐는데도 초록불이던
 * 실패를 반복하지 않는다.)
 */
jest.mock('@/lib/db', () => ({
  prisma: {
    qaMessage: { updateMany: jest.fn(), update: jest.fn() },
    user: { findUnique: jest.fn() },
    tokenLedgerEntry: { findFirst: jest.fn() },
  },
}))

jest.mock('@/lib/billing/tokenLedger', () => ({
  withTokenLedgerLock: jest.fn((_userId, cb) => cb(mockTx)),
  appendLedgerEntry: jest.fn(),
}))

jest.mock('@/lib/billing/usageMeter', () => ({
  ...jest.requireActual('@/lib/billing/usageMeter'),
}))

import { KB_DEFAULT_TIMEOUT_MS } from '@/lib/ai/kbClient'
import { LLM_BACKGROUND_MAX_TIMEOUT_MS } from '@/lib/ai/llmBudget'
import { withTokenLedgerLock, appendLedgerEntry } from '@/lib/billing/tokenLedger'
import { COST_TABLE, refundReasonFor } from '@/lib/billing/usageMeter'
import {
  ASK_STALL_MS,
  ORPHAN_ASK_ERROR_MESSAGE,
  orphanAskRefundSuffix,
  finalizeOrphanAskMessage,
  sweepAskThreadOrphans,
  type AskMessageSnapshot,
} from '../orphanCleanup'

const mockTx = {
  qaMessage: { updateMany: jest.fn(), update: jest.fn() },
  user: { findUnique: jest.fn() },
  tokenLedgerEntry: { findFirst: jest.fn() },
}

describe('ASK_STALL_MS — 임계 유도(§4 전제 ①②③ 문서화)', () => {
  // task-035: LLM 항이 `LLM_MAX_TIMEOUT_MS`(570초) → `LLM_BACKGROUND_MAX_TIMEOUT_MS`
  // (1,140초 = 생성 상한 + 큐 대기 1건분)로 올라갔다. `askRunner`가 그 예산으로 호출하므로
  // 임계가 따라가지 않으면 **아직 큐에서 기다리는 정상 답변을 고아로 마감·환불**한다.
  test('KB_DEFAULT_TIMEOUT_MS + LLM_BACKGROUND_MAX_TIMEOUT_MS + 60초 여유 그대로 유도된다', () => {
    expect(ASK_STALL_MS).toBe(KB_DEFAULT_TIMEOUT_MS + LLM_BACKGROUND_MAX_TIMEOUT_MS + 60_000)
  })
})

describe('finalizeOrphanAskMessage — 1차 게이트(CAS)', () => {
  beforeEach(() => {
    jest.clearAllMocks()
    ;(withTokenLedgerLock as jest.Mock).mockImplementation((_userId, cb) => cb(mockTx))
  })

  test('이미 RUNNING이 아님(CAS count=0) → already-finalized, 환불 없음', async () => {
    mockTx.qaMessage.updateMany.mockResolvedValue({ count: 0 })

    const result = await finalizeOrphanAskMessage({ messageId: 'msg-1', userId: 'user-1' })

    expect(result).toBe('already-finalized')
    expect(appendLedgerEntry).not.toHaveBeenCalled()
  })

  test('RUNNING → FAILED 마감 + OWNER는 환불 없음(costTokens 무관 대상)', async () => {
    mockTx.qaMessage.updateMany.mockResolvedValue({ count: 1 })
    mockTx.qaMessage.update.mockResolvedValue({})
    mockTx.user.findUnique.mockResolvedValue({ role: 'OWNER', plan: undefined })

    const result = await finalizeOrphanAskMessage({ messageId: 'msg-1', userId: 'user-1' })

    expect(result).toBe('finalized')
    expect(mockTx.qaMessage.updateMany).toHaveBeenCalledWith({
      where: { id: 'msg-1', status: 'RUNNING' },
      data: { status: 'FAILED', errorMessage: ORPHAN_ASK_ERROR_MESSAGE },
    })
    expect(appendLedgerEntry).not.toHaveBeenCalled()
  })

  test('RUNNING, TOKEN plan, 환불 이력 없음 → 환불 기록 + errorMessage에 환불 문구 추가', async () => {
    mockTx.qaMessage.updateMany.mockResolvedValue({ count: 1 })
    mockTx.qaMessage.update.mockResolvedValue({})
    mockTx.user.findUnique.mockResolvedValue({ role: 'MEMBER', plan: 'TOKEN' })
    mockTx.tokenLedgerEntry.findFirst.mockResolvedValue(null)

    const result = await finalizeOrphanAskMessage({ messageId: 'msg-1', userId: 'user-1' })

    expect(result).toBe('finalized')
    expect(appendLedgerEntry).toHaveBeenCalledWith(
      mockTx,
      'user-1',
      COST_TABLE.ASK(1),
      refundReasonFor('ORPHAN_ASK', 'msg-1'),
    )
    expect(mockTx.qaMessage.update).toHaveBeenCalledWith({
      where: { id: 'msg-1' },
      data: { errorMessage: expect.stringContaining(orphanAskRefundSuffix(COST_TABLE.ASK(1))) },
    })
  })
})

describe('finalizeOrphanAskMessage — S2 이중 환불 방지(상관키 2차 게이트) [최우선]', () => {
  beforeEach(() => {
    jest.clearAllMocks()
    ;(withTokenLedgerLock as jest.Mock).mockImplementation((_userId, cb) => cb(mockTx))
    mockTx.qaMessage.updateMany.mockResolvedValue({ count: 1 })
    mockTx.qaMessage.update.mockResolvedValue({})
    mockTx.user.findUnique.mockResolvedValue({ role: 'MEMBER', plan: 'TOKEN' })
  })

  /** 실제 DB의 `WHERE reason IN (...)` 조회를 흉내 낸다 — 시드로 넣어둔 원장 항목의 reason이
   *  쿼리 목록에 포함될 때만 찾는다. 쿼리 목록 자체는 프로덕션 코드(`alreadyRefunded` →
   *  `orphanRefundReasonsFor`, 둘 다 실제 구현)가 만든 값을 그대로 받는다 — 이 함수가 손으로
   *  짠 문자열이 아니라 실제 유도 결과에 반응해야 상관키 드리프트를 잡을 수 있다. */
  function seedLedgerReason(reason: string) {
    mockTx.tokenLedgerEntry.findFirst.mockImplementation(
      async ({ where }: { where: { reason: { in: string[] } } }) =>
        where.reason.in.includes(reason) ? { id: 'existing-refund-entry' } : null,
    )
  }

  test('러너가 refundReasonFor("LLM_FAILED", id)로 이미 환불한 뒤 finalize를 돌리면 — 재환불하지 않는다', async () => {
    // 시나리오(orphanRefund.ts 헤더 ⓑ): askRunner.ts catch 블록이 refundCharge(성공, 이
    // reason으로 원장에 기록됨)까지는 끝냈지만 뒤이은 FAILED 기록(updateMany)만 실패해
    // (P2028 등) 메시지가 RUNNING에 그대로 남았다. 이후 lazy sweep이 이 메시지를 발견한다.
    seedLedgerReason(refundReasonFor('LLM_FAILED', 'msg-1'))

    const result = await finalizeOrphanAskMessage({ messageId: 'msg-1', userId: 'user-1' })

    expect(result).toBe('finalized') // CAS는 통과한다(메시지가 여전히 RUNNING이었으므로)
    expect(appendLedgerEntry).not.toHaveBeenCalled() // 그러나 상관키가 이미 있어 재환불하지 않는다
  })

  test('대조군 — 원장에 이력이 전혀 없는 첫 마감은 정상적으로 환불된다', async () => {
    mockTx.tokenLedgerEntry.findFirst.mockResolvedValue(null)

    const result = await finalizeOrphanAskMessage({ messageId: 'msg-2', userId: 'user-1' })

    expect(result).toBe('finalized')
    expect(appendLedgerEntry).toHaveBeenCalledTimes(1)
  })
})

describe('finalizeOrphanAskMessage — S3 멱등(CAS 재확인, 두 번 호출해도 환불 1회)', () => {
  beforeEach(() => {
    jest.clearAllMocks()
    ;(withTokenLedgerLock as jest.Mock).mockImplementation((_userId, cb) => cb(mockTx))
  })

  test('2회 연속 호출 — 1회차 finalized(환불 1회), 2회차 CAS 실패로 already-finalized(환불 추가 없음)', async () => {
    mockTx.qaMessage.updateMany.mockResolvedValue({ count: 1 })
    mockTx.qaMessage.update.mockResolvedValue({})
    mockTx.user.findUnique.mockResolvedValue({ role: 'MEMBER', plan: 'TOKEN' })
    mockTx.tokenLedgerEntry.findFirst.mockResolvedValue(null)

    const r1 = await finalizeOrphanAskMessage({ messageId: 'msg-3', userId: 'user-1' })
    expect(r1).toBe('finalized')
    expect(appendLedgerEntry).toHaveBeenCalledTimes(1)

    // 2회차: 실제 DB라면 이제 status가 FAILED라 CAS(`updateMany where status:'RUNNING'`)가
    // count:0을 반환한다 — 그 사실을 그대로 재현한다.
    mockTx.qaMessage.updateMany.mockResolvedValue({ count: 0 })

    const r2 = await finalizeOrphanAskMessage({ messageId: 'msg-3', userId: 'user-1' })
    expect(r2).toBe('already-finalized')
    expect(appendLedgerEntry).toHaveBeenCalledTimes(1) // 여전히 1회 — 늘지 않았다
  })
})

describe('sweepAskThreadOrphans — S4 시효 판정 + 정상 경로 추가 쿼리 0', () => {
  beforeEach(() => {
    jest.clearAllMocks()
    ;(withTokenLedgerLock as jest.Mock).mockImplementation((_userId, cb) => cb(mockTx))
  })

  function msg(overrides: Partial<AskMessageSnapshot> = {}): AskMessageSnapshot {
    return { id: 'm-1', role: 'ASSISTANT', status: 'RUNNING', createdAt: new Date(), ...overrides }
  }

  test('시효 이내 RUNNING → finalize 시도하지 않는다(음성 대조군)', async () => {
    const now = Date.now()
    const changed = await sweepAskThreadOrphans('user-1', [msg({ createdAt: new Date(now - 1000) })])

    expect(changed).toBe(false)
    expect(mockTx.qaMessage.updateMany).not.toHaveBeenCalled()
  })

  test('시효 초과 RUNNING → finalize 시도(마감 후 통과 — 재기동으로 스레드가 영구 잠기지 않는다)', async () => {
    mockTx.qaMessage.updateMany.mockResolvedValue({ count: 1 })
    mockTx.qaMessage.update.mockResolvedValue({})
    mockTx.user.findUnique.mockResolvedValue({ role: 'OWNER', plan: undefined })
    const now = Date.now()

    const changed = await sweepAskThreadOrphans('user-1', [msg({ createdAt: new Date(now - ASK_STALL_MS - 1000) })])

    expect(changed).toBe(true)
    expect(withTokenLedgerLock).toHaveBeenCalled()
  })

  test('createdAt 불명(null) → 활성으로 간주해 건드리지 않는다(판정 불가를 정체로 단정하지 않음)', async () => {
    const changed = await sweepAskThreadOrphans('user-1', [msg({ createdAt: null })])

    expect(changed).toBe(false)
    expect(mockTx.qaMessage.updateMany).not.toHaveBeenCalled()
  })

  test('USER 메시지·이미 DONE인 메시지는 건드리지 않는다', async () => {
    const now = Date.now()
    const changed = await sweepAskThreadOrphans('user-1', [
      msg({ role: 'USER', status: 'DONE', createdAt: new Date(now - ASK_STALL_MS - 1000) }),
      msg({ role: 'ASSISTANT', status: 'DONE', createdAt: new Date(now - ASK_STALL_MS - 1000) }),
    ])

    expect(changed).toBe(false)
    expect(mockTx.qaMessage.updateMany).not.toHaveBeenCalled()
  })

  test('finalize 실패해도 throw하지 않는다(다음 폴링이 재시도, GET은 여전히 200)', async () => {
    ;(withTokenLedgerLock as jest.Mock).mockImplementation(() => {
      throw new Error('db down')
    })
    const errorSpy = jest.spyOn(console, 'error').mockImplementation(() => {})
    const now = Date.now()

    await expect(
      sweepAskThreadOrphans('user-1', [msg({ createdAt: new Date(now - ASK_STALL_MS - 1000) })]),
    ).resolves.toBe(false)

    expect(errorSpy).toHaveBeenCalled()
    errorSpy.mockRestore()
  })
})
