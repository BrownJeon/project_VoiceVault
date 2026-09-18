/**
 * `judgeAndRefundProofread` — 교정 실패 환불 판정의 **유일한 진실원천**을 직접 검증한다.
 *
 * ## 왜 러너 테스트로는 부족한가
 *
 * `proofreadRunner.test.ts`는 `@/lib/billing/proofreadRefund`를 auto-mock 한다. 그래서 그쪽은
 * "러너가 환불 헬퍼를 부르는가 / 결과에 따라 고지를 붙이는가"까지만 볼 수 있고, **상한 자체는
 * 한 줄도 실행되지 않는다.** 사용자가 확정한 규칙("부분 실패도 전액 환불, 단 연속 3회 환불 후
 * 중단")이 실제로 지켜지는지는 여기서만 증명된다.
 *
 * ## 부수효과만 스텁한다
 *
 * `appendLedgerEntry`(원장 쓰기)와 `alreadyRefunded`/`resolveRefundPlan`(다른 모듈의 조회)만
 * 가짜로 두고, **`refundReasonFor`/`orphanRefundReasonsFor`는 실제 구현을 쓴다**(`requireActual`).
 * 상관키 포맷을 흉내 내면 실제 포맷이 바뀌어도 테스트가 옛 포맷으로 통과해, 단일 출처화가
 * 막으려던 드리프트를 테스트가 되살린다(`analysisRunner.test.ts`가 같은 이유로 같은 선택을 한다).
 */
jest.mock('../tokenLedger', () => ({
  appendLedgerEntry: jest.fn().mockResolvedValue(undefined),
}))

jest.mock('../orphanRefund', () => ({
  alreadyRefunded: jest.fn().mockResolvedValue(false),
  resolveRefundPlan: jest.fn().mockResolvedValue('TOKEN'),
}))

import { appendLedgerEntry } from '../tokenLedger'
import { alreadyRefunded, resolveRefundPlan } from '../orphanRefund'
import {
  judgeAndRefundProofread,
  proofreadRefundSuffix,
  PROOFREAD_REFUND_LIMIT,
  PROOFREAD_REFUND_CAPPED_NOTICE,
} from '../proofreadRefund'
import { COST_TABLE, orphanRefundReasonsFor, refundReasonFor, type ChargeSuccess } from '../usageMeter'

const RECORDING_ID = 'rec-1'
const USER_ID = 'user-1'
const JOB_ID = 'job-now'

/** TOKEN 플랜의 정확한 차감 결과 — 러너가 갖고 있는 값. */
const tokenCharge = { plan: 'TOKEN', cost: 8 } as unknown as ChargeSuccess

/**
 * `tx` 대역. `lastCleanAt`은 "마지막 무결함 DONE"의 createdAt(없으면 null),
 * `refundedCount`는 그 이후 환불된 job 수다 — 구현이 이 둘을 어떤 where로 묻는지까지
 * 함께 고정하기 위해 호출 인자를 보관한다.
 */
function makeTx(opts: { lastCleanAt?: Date | null; refundedCount?: number } = {}) {
  const findFirst = jest.fn().mockResolvedValue(
    opts.lastCleanAt === undefined || opts.lastCleanAt === null ? null : { createdAt: opts.lastCleanAt },
  )
  const count = jest.fn().mockResolvedValue(opts.refundedCount ?? 0)
  const update = jest.fn().mockResolvedValue({})
  return { proofreadJob: { findFirst, count, update } } as any
}

const baseInput = {
  userId: USER_ID,
  recordingId: RECORDING_ID,
  jobId: JOB_ID,
  totalBatches: 8,
  reasonKind: 'LLM_FAILED' as const,
}

beforeEach(() => {
  jest.clearAllMocks()
  ;(alreadyRefunded as jest.Mock).mockResolvedValue(false)
  ;(resolveRefundPlan as jest.Mock).mockResolvedValue('TOKEN')
  ;(appendLedgerEntry as jest.Mock).mockResolvedValue(undefined)
})

describe('환불 실행 — 상한 미만', () => {
  test('환불 0회 상태에서는 전액 환불하고 refundedAt을 남긴다', async () => {
    const tx = makeTx({ refundedCount: 0 })

    const outcome = await judgeAndRefundProofread(tx, { ...baseInput, charge: tokenCharge })

    expect(outcome).toEqual({ kind: 'refunded', cost: 8 })
    // 양수(=되돌려주는 금액)로 기록되어야 한다. 음수면 차감이 한 번 더 일어난다.
    expect(appendLedgerEntry).toHaveBeenCalledTimes(1)
    expect(appendLedgerEntry).toHaveBeenCalledWith(tx, USER_ID, 8, refundReasonFor('LLM_FAILED', JOB_ID))
    expect(tx.proofreadJob.update).toHaveBeenCalledWith(
      expect.objectContaining({ where: { id: JOB_ID }, data: { refundedAt: expect.any(Date) } }),
    )
  })

  test('상한 직전(2회)까지는 계속 환불한다', async () => {
    const tx = makeTx({ refundedCount: PROOFREAD_REFUND_LIMIT - 1 })

    const outcome = await judgeAndRefundProofread(tx, { ...baseInput, charge: tokenCharge })

    expect(outcome).toEqual({ kind: 'refunded', cost: 8 })
    expect(appendLedgerEntry).toHaveBeenCalledTimes(1)
  })

  test('charge가 없으면(고아 경로) COST_TABLE로 환불액을 재구성한다', async () => {
    const tx = makeTx({ refundedCount: 0 })

    const outcome = await judgeAndRefundProofread(tx, {
      ...baseInput,
      totalBatches: 5,
      reasonKind: 'ORPHAN_PROOFREAD',
    })

    expect(outcome).toEqual({ kind: 'refunded', cost: COST_TABLE.LLM_PROOFREAD(5) })
    expect(appendLedgerEntry).toHaveBeenCalledWith(
      tx,
      USER_ID,
      COST_TABLE.LLM_PROOFREAD(5),
      refundReasonFor('ORPHAN_PROOFREAD', JOB_ID),
    )
  })
})

describe('★ 환불 상한 — 사용자 확정 규칙', () => {
  test(`${PROOFREAD_REFUND_LIMIT}회 소진 후에는 환불하지 않고 capped를 돌려준다`, async () => {
    const tx = makeTx({ refundedCount: PROOFREAD_REFUND_LIMIT })

    const outcome = await judgeAndRefundProofread(tx, { ...baseInput, charge: tokenCharge })

    expect(outcome).toEqual({ kind: 'capped', refundedCount: PROOFREAD_REFUND_LIMIT })
    // 돈이 움직이지 않아야 한다 — 이게 이 기능 전체에서 가장 중요한 단언이다.
    expect(appendLedgerEntry).not.toHaveBeenCalled()
    // refundedAt도 남기지 않는다. 남기면 환불하지 않은 job이 다음 카운트를 부풀린다.
    expect(tx.proofreadJob.update).not.toHaveBeenCalled()
  })

  test('상한을 넘어선 뒤(4회)에도 계속 거절한다', async () => {
    const tx = makeTx({ refundedCount: PROOFREAD_REFUND_LIMIT + 1 })

    const outcome = await judgeAndRefundProofread(tx, { ...baseInput, charge: tokenCharge })

    expect(outcome.kind).toBe('capped')
    expect(appendLedgerEntry).not.toHaveBeenCalled()
  })

  test('고아 경로에도 같은 상한이 적용된다 — 한쪽으로만 새면 안 된다', async () => {
    const tx = makeTx({ refundedCount: PROOFREAD_REFUND_LIMIT })

    const outcome = await judgeAndRefundProofread(tx, { ...baseInput, reasonKind: 'ORPHAN_PROOFREAD' })

    expect(outcome.kind).toBe('capped')
    expect(appendLedgerEntry).not.toHaveBeenCalled()
  })

  test('고지 문구가 상한 횟수를 실제로 담고 있다', () => {
    expect(PROOFREAD_REFUND_CAPPED_NOTICE).toContain(String(PROOFREAD_REFUND_LIMIT))
  })
})

describe('★ 카운터 리셋 — 성공하면 다시 환불된다', () => {
  test('무결함 DONE이 있으면 그 이후 환불만 센다', async () => {
    const lastCleanAt = new Date('2026-09-10T00:00:00Z')
    const tx = makeTx({ lastCleanAt, refundedCount: 0 })

    const outcome = await judgeAndRefundProofread(tx, { ...baseInput, charge: tokenCharge })

    expect(outcome).toEqual({ kind: 'refunded', cost: 8 })
    // 리셋 규칙이 곧 이 where다: 마지막 무결함 DONE **이후** 생성된 것만 센다.
    expect(tx.proofreadJob.count).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          recordingId: RECORDING_ID,
          refundedAt: { not: null },
          createdAt: { gt: lastCleanAt },
        }),
      }),
    )
  })

  test('무결함 DONE 판정은 status DONE + failedBatches 0이다', async () => {
    const tx = makeTx({ refundedCount: 0 })

    await judgeAndRefundProofread(tx, { ...baseInput, charge: tokenCharge })

    expect(tx.proofreadJob.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { recordingId: RECORDING_ID, status: 'DONE', failedBatches: 0 },
        orderBy: { createdAt: 'desc' },
      }),
    )
  })

  test('무결함 DONE이 없으면 녹음 전체 기간의 환불을 센다', async () => {
    const tx = makeTx({ lastCleanAt: null, refundedCount: 0 })

    await judgeAndRefundProofread(tx, { ...baseInput, charge: tokenCharge })

    const where = tx.proofreadJob.count.mock.calls[0][0].where
    expect(where.createdAt).toBeUndefined()
  })

  test('현재 job 자신은 카운트에서 제외된다', async () => {
    const tx = makeTx({ refundedCount: 0 })

    await judgeAndRefundProofread(tx, { ...baseInput, charge: tokenCharge })

    const where = tx.proofreadJob.count.mock.calls[0][0].where
    expect(where.id).toEqual({ not: JOB_ID })
  })
})

describe('멱등성이 상한보다 먼저다', () => {
  test('이미 환불된 job은 상한을 세기 전에 skipped로 끝난다', async () => {
    ;(alreadyRefunded as jest.Mock).mockResolvedValue(true)
    const tx = makeTx({ refundedCount: 0 })

    const outcome = await judgeAndRefundProofread(tx, { ...baseInput, charge: tokenCharge })

    expect(outcome).toEqual({ kind: 'skipped', reason: 'ALREADY_REFUNDED' })
    expect(appendLedgerEntry).not.toHaveBeenCalled()
    // 순서가 뒤바뀌면 같은 job의 재실행이 "상한 1회 소진"으로 잘못 계산된다.
    expect(tx.proofreadJob.count).not.toHaveBeenCalled()
  })

  test('멱등 조회는 상관키 단일 출처를 그대로 쓴다', async () => {
    const tx = makeTx({ refundedCount: 0 })

    await judgeAndRefundProofread(tx, { ...baseInput, charge: tokenCharge })

    expect(alreadyRefunded).toHaveBeenCalledWith(tx, USER_ID, orphanRefundReasonsFor('PROOFREAD', JOB_ID))
  })
})

describe('TOKEN 플랜이 아니면 환불 대상이 아니다', () => {
  test('OWNER는 차감이 없었으므로 skipped', async () => {
    const tx = makeTx({ refundedCount: 0 })

    const outcome = await judgeAndRefundProofread(tx, {
      ...baseInput,
      charge: { plan: 'OWNER', cost: 0 } as unknown as ChargeSuccess,
    })

    expect(outcome).toEqual({ kind: 'skipped', reason: 'NOT_TOKEN_PLAN' })
    expect(appendLedgerEntry).not.toHaveBeenCalled()
  })

  test('SUBSCRIPTION은 원장 무관이므로 skipped', async () => {
    const tx = makeTx({ refundedCount: 0 })

    const outcome = await judgeAndRefundProofread(tx, {
      ...baseInput,
      charge: { plan: 'SUBSCRIPTION', cost: 8 } as unknown as ChargeSuccess,
    })

    expect(outcome).toEqual({ kind: 'skipped', reason: 'NOT_TOKEN_PLAN' })
    expect(appendLedgerEntry).not.toHaveBeenCalled()
  })

  test('charge가 없으면 plan을 다시 판정한다(고아 경로)', async () => {
    ;(resolveRefundPlan as jest.Mock).mockResolvedValue('OWNER')
    const tx = makeTx({ refundedCount: 0 })

    const outcome = await judgeAndRefundProofread(tx, { ...baseInput, reasonKind: 'ORPHAN_PROOFREAD' })

    expect(resolveRefundPlan).toHaveBeenCalledWith(tx, USER_ID)
    expect(outcome).toEqual({ kind: 'skipped', reason: 'NOT_TOKEN_PLAN' })
  })
})

describe('환불 고지 문구', () => {
  test('실제 환불된 경우에만 붙는 문장이 금액을 담는다', () => {
    expect(proofreadRefundSuffix(8)).toContain('8')
  })
})
