/**
 * `subscription.ts` 단위테스트 — task-010 analyst 산출물3 상태전이표(lazy 전이 포함) +
 * 불법 전이 거부(IGNORED 대상) 검증.
 */
jest.mock('@/lib/db', () => ({
  prisma: { subscription: { update: jest.fn() } },
}))

import { prisma } from '@/lib/db'
import {
  applyBillingKeyDeleted,
  applyPaidEvent,
  applyPaymentFailedEvent,
  computeGraceUntil,
  periodStart,
  requestCancelAtPeriodEnd,
  resolveEffectiveState,
} from '../subscription'

function makeTxSubscription(overrides: Record<string, unknown> = {}) {
  const store = new Map<string, Record<string, unknown>>()

  /** production 코드는 `where: { userId }`(applyPaidEvent 등)와 `where: { id }`
   *  (resolveEffectiveState — 이미 조회해 둔 sub 레코드를 그대로 갱신) 두 형태를 섞어
   *  쓴다 — 실제 Prisma는 둘 다 PK/유니크 키로 단건을 찾을 수 있으니, mock도 userId로
   *  1차 조회하고 못 찾으면 id로 스캔한다. */
  function findKeyFor(where: { userId?: string; id?: string }): string | undefined {
    if (where.userId !== undefined) return store.has(where.userId) ? where.userId : undefined
    if (where.id !== undefined) {
      for (const [key, val] of store.entries()) {
        if (val.id === where.id) return key
      }
    }
    return undefined
  }

  return {
    subscription: {
      findUnique: jest.fn(async ({ where }: { where: { userId: string } }) => store.get(where.userId) ?? null),
      update: jest.fn(async ({ where, data }: { where: { userId?: string; id?: string }; data: Record<string, unknown> }) => {
        const key = findKeyFor(where)
        if (key === undefined) throw new Error('not found')
        const next = { ...store.get(key), ...data }
        store.set(key, next)
        return next
      }),
      upsert: jest.fn(
        async ({
          where,
          update,
          create,
        }: {
          where: { userId: string }
          update: Record<string, unknown>
          create: Record<string, unknown>
        }) => {
          const cur = store.get(where.userId)
          const next = cur ? { ...cur, ...update } : { id: `sub-${where.userId}`, userId: where.userId, ...create }
          store.set(where.userId, next)
          return next
        },
      ),
    },
    seed(userId: string, sub: Record<string, unknown>) {
      store.set(userId, { id: `sub-${userId}`, userId, ...sub })
    },
    ...overrides,
  }
}

beforeEach(() => {
  jest.clearAllMocks()
})

describe('computeGraceUntil / periodStart', () => {
  test('computeGraceUntil — 기준 시각 + 7일', () => {
    const from = new Date('2026-08-26T00:00:00.000Z')
    expect(computeGraceUntil(from)).toEqual(new Date('2026-09-02T00:00:00.000Z'))
  })

  test('periodStart — currentPeriodEnd에서 1개월을 뺀다', () => {
    const end = new Date('2026-09-15T00:00:00.000Z')
    expect(periodStart({ currentPeriodEnd: end })).toEqual(new Date('2026-08-15T00:00:00.000Z'))
  })

  test('periodStart — currentPeriodEnd가 없으면 now 기준', () => {
    const now = new Date('2026-08-26T00:00:00.000Z')
    expect(periodStart({ currentPeriodEnd: null }, now)).toEqual(new Date('2026-07-26T00:00:00.000Z'))
  })
})

describe('resolveEffectiveState — lazy 전이', () => {
  test('sub이 없으면 NONE', async () => {
    expect(await resolveEffectiveState(null)).toBe('NONE')
  })

  test('ACTIVE이고 기간이 안 지났으면 그대로 ACTIVE(DB 갱신 없음)', async () => {
    const tx = makeTxSubscription()
    const future = new Date(Date.now() + 10 * 24 * 60 * 60 * 1000)
    const sub = { id: 'sub-1', status: 'ACTIVE', currentPeriodEnd: future, cancelAtPeriodEnd: false, graceUntil: null }
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const state = await resolveEffectiveState(sub as any, new Date(), tx as any)
    expect(state).toBe('ACTIVE')
    expect(tx.subscription.update).not.toHaveBeenCalled()
  })

  test('ACTIVE인데 기간이 지났고 유예 안 끝났으면 PAST_DUE로 전이 + DB 반영', async () => {
    const tx = makeTxSubscription()
    tx.seed('user-1', { status: 'ACTIVE', currentPeriodEnd: new Date('2026-08-20T00:00:00Z'), cancelAtPeriodEnd: false, graceUntil: null })
    const sub = await tx.subscription.findUnique({ where: { userId: 'user-1' } })
    const now = new Date('2026-08-22T00:00:00Z') // periodEnd+2일, grace(+7일)는 아직
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const state = await resolveEffectiveState(sub as any, now, tx as any)
    expect(state).toBe('PAST_DUE')
    expect(tx.subscription.update).toHaveBeenCalledWith({
      where: { id: sub!.id },
      data: { status: 'PAST_DUE', graceUntil: new Date('2026-08-27T00:00:00Z') },
    })
  })

  test('ACTIVE인데 기간+유예까지 전부 지났으면 곧바로 CANCELED로 전이(PAST_DUE를 거치지 않음)', async () => {
    const tx = makeTxSubscription()
    tx.seed('user-1', { status: 'ACTIVE', currentPeriodEnd: new Date('2026-01-01T00:00:00Z'), cancelAtPeriodEnd: false, graceUntil: null })
    const sub = await tx.subscription.findUnique({ where: { userId: 'user-1' } })
    const now = new Date('2026-08-26T00:00:00Z') // 몇 달 지남
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const state = await resolveEffectiveState(sub as any, now, tx as any)
    expect(state).toBe('CANCELED')
    expect(tx.subscription.update).toHaveBeenCalledWith({ where: { id: sub!.id }, data: { status: 'CANCELED', graceUntil: null } })
  })

  test('ACTIVE + cancelAtPeriodEnd=true, 기간 지남 → 유예 없이 바로 CANCELED', async () => {
    const tx = makeTxSubscription()
    tx.seed('user-1', { status: 'ACTIVE', currentPeriodEnd: new Date('2026-08-20T00:00:00Z'), cancelAtPeriodEnd: true, graceUntil: null })
    const sub = await tx.subscription.findUnique({ where: { userId: 'user-1' } })
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const state = await resolveEffectiveState(sub as any, new Date('2026-08-21T00:00:00Z'), tx as any)
    expect(state).toBe('CANCELED')
  })

  test('PAST_DUE이고 graceUntil이 안 지났으면 그대로 PAST_DUE', async () => {
    const tx = makeTxSubscription()
    const future = new Date(Date.now() + 3 * 24 * 60 * 60 * 1000)
    const sub = { id: 'sub-1', status: 'PAST_DUE', currentPeriodEnd: new Date(0), cancelAtPeriodEnd: false, graceUntil: future }
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const state = await resolveEffectiveState(sub as any, new Date(), tx as any)
    expect(state).toBe('PAST_DUE')
    expect(tx.subscription.update).not.toHaveBeenCalled()
  })

  test('PAST_DUE이고 graceUntil이 지났으면 CANCELED로 전이 + DB 반영', async () => {
    const tx = makeTxSubscription()
    tx.seed('user-1', { status: 'PAST_DUE', currentPeriodEnd: new Date('2026-08-01T00:00:00Z'), cancelAtPeriodEnd: false, graceUntil: new Date('2026-08-08T00:00:00Z') })
    const sub = await tx.subscription.findUnique({ where: { userId: 'user-1' } })
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const state = await resolveEffectiveState(sub as any, new Date('2026-08-26T00:00:00Z'), tx as any)
    expect(state).toBe('CANCELED')
    expect(tx.subscription.update).toHaveBeenCalledWith({ where: { id: sub!.id }, data: { status: 'CANCELED', graceUntil: null } })
  })
})

describe('applyPaidEvent — SUB_INIT/SUB_RENEWAL 전이', () => {
  test('SUB_INIT: NONE → ACTIVE, currentPeriodEnd=+1개월', async () => {
    const tx = makeTxSubscription()
    const now = new Date('2026-08-26T00:00:00Z')
    const result = await applyPaidEvent(tx as unknown as Parameters<typeof applyPaidEvent>[0], {
      userId: 'user-1',
      kind: 'SUB_INIT',
      planCode: 'SUB_BASIC',
      now,
    })
    expect(result.applied).toBe(true)
    if (result.applied) {
      expect(result.sub.status).toBe('ACTIVE')
      expect(result.sub.planCode).toBe('SUB_BASIC')
      expect(result.sub.currentPeriodEnd).toEqual(new Date('2026-09-26T00:00:00Z'))
    }
  })

  test('SUB_INIT: 이미 ACTIVE인 상태에서는 불법 전이 → applied:false', async () => {
    const tx = makeTxSubscription()
    tx.seed('user-1', { status: 'ACTIVE', planCode: 'SUB_BASIC', currentPeriodEnd: new Date(), cancelAtPeriodEnd: false, graceUntil: null })
    const result = await applyPaidEvent(tx as unknown as Parameters<typeof applyPaidEvent>[0], {
      userId: 'user-1',
      kind: 'SUB_INIT',
      planCode: 'SUB_BASIC',
    })
    expect(result).toEqual({ applied: false, reason: expect.stringContaining('NONE/CANCELED') })
  })

  test('SUB_RENEWAL: ACTIVE → ACTIVE, currentPeriodEnd 연장', async () => {
    const tx = makeTxSubscription()
    tx.seed('user-1', {
      status: 'ACTIVE',
      planCode: 'SUB_BASIC',
      currentPeriodEnd: new Date('2026-08-26T00:00:00Z'),
      cancelAtPeriodEnd: false,
      graceUntil: null,
    })
    const result = await applyPaidEvent(tx as unknown as Parameters<typeof applyPaidEvent>[0], {
      userId: 'user-1',
      kind: 'SUB_RENEWAL',
      planCode: 'SUB_BASIC',
      now: new Date('2026-08-26T00:00:00Z'),
    })
    expect(result.applied).toBe(true)
    if (result.applied) expect(result.sub.currentPeriodEnd).toEqual(new Date('2026-09-26T00:00:00Z'))
  })

  test('SUB_RENEWAL: CANCELED 상태에 수신되면 불법 전이(analyst "CANCELED→SUB_RENEWAL Paid" 예시)', async () => {
    const tx = makeTxSubscription()
    tx.seed('user-1', { status: 'CANCELED', planCode: 'SUB_BASIC', currentPeriodEnd: new Date(), cancelAtPeriodEnd: false, graceUntil: null })
    const result = await applyPaidEvent(tx as unknown as Parameters<typeof applyPaidEvent>[0], {
      userId: 'user-1',
      kind: 'SUB_RENEWAL',
      planCode: 'SUB_BASIC',
    })
    expect(result).toEqual({ applied: false, reason: expect.stringContaining('ACTIVE/PAST_DUE') })
  })

  test('SUB_RENEWAL: PAST_DUE 상태에서 성공하면 ACTIVE로 복귀 + graceUntil=null', async () => {
    const tx = makeTxSubscription()
    tx.seed('user-1', {
      status: 'PAST_DUE',
      planCode: 'SUB_BASIC',
      currentPeriodEnd: new Date('2026-08-01T00:00:00Z'),
      cancelAtPeriodEnd: false,
      graceUntil: new Date('2026-08-08T00:00:00Z'),
    })
    const result = await applyPaidEvent(tx as unknown as Parameters<typeof applyPaidEvent>[0], {
      userId: 'user-1',
      kind: 'SUB_RENEWAL',
      planCode: 'SUB_BASIC',
      now: new Date('2026-08-05T00:00:00Z'),
    })
    expect(result.applied).toBe(true)
    if (result.applied) {
      expect(result.sub.status).toBe('ACTIVE')
      expect(result.sub.graceUntil).toBeNull()
    }
  })
})

describe('applyPaymentFailedEvent', () => {
  test('ACTIVE → PAST_DUE, graceUntil=+7일', async () => {
    const tx = makeTxSubscription()
    tx.seed('user-1', { status: 'ACTIVE', planCode: 'SUB_BASIC', currentPeriodEnd: new Date(), cancelAtPeriodEnd: false, graceUntil: null })
    const now = new Date('2026-08-26T00:00:00Z')
    const result = await applyPaymentFailedEvent(tx as unknown as Parameters<typeof applyPaymentFailedEvent>[0], 'user-1', now)
    expect(result.applied).toBe(true)
    if (result.applied) {
      expect(result.sub.status).toBe('PAST_DUE')
      expect(result.sub.graceUntil).toEqual(new Date('2026-09-02T00:00:00Z'))
    }
  })

  test('구독이 없거나 ACTIVE가 아니면 불법 전이', async () => {
    const tx = makeTxSubscription()
    const result = await applyPaymentFailedEvent(tx as unknown as Parameters<typeof applyPaymentFailedEvent>[0], 'user-1')
    expect(result).toEqual({ applied: false, reason: expect.any(String) })
  })
})

describe('applyBillingKeyDeleted / requestCancelAtPeriodEnd', () => {
  test('BillingKey.Deleted — 상태 유지, billingKeyRef만 null', async () => {
    const tx = makeTxSubscription()
    tx.seed('user-1', { status: 'ACTIVE', planCode: 'SUB_BASIC', billingKeyRef: 'bk-1', currentPeriodEnd: new Date(), cancelAtPeriodEnd: false, graceUntil: null })
    const result = await applyBillingKeyDeleted(tx as unknown as Parameters<typeof applyBillingKeyDeleted>[0], 'user-1')
    expect(result.applied).toBe(true)
    if (result.applied) {
      expect(result.sub.billingKeyRef).toBeNull()
      expect(result.sub.status).toBe('ACTIVE') // 상태는 유지
    }
  })

  test('구독이 없으면 IGNORED 대상', async () => {
    const tx = makeTxSubscription()
    const result = await applyBillingKeyDeleted(tx as unknown as Parameters<typeof applyBillingKeyDeleted>[0], 'user-1')
    expect(result).toEqual({ applied: false, reason: expect.any(String) })
  })

  test('requestCancelAtPeriodEnd — ACTIVE에서만 허용, cancelAtPeriodEnd=true로만 바뀌고 status는 ACTIVE 유지', async () => {
    const tx = makeTxSubscription()
    tx.seed('user-1', { status: 'ACTIVE', planCode: 'SUB_BASIC', currentPeriodEnd: new Date(), cancelAtPeriodEnd: false, graceUntil: null })
    const result = await requestCancelAtPeriodEnd(tx as unknown as Parameters<typeof requestCancelAtPeriodEnd>[0], 'user-1')
    expect(result.applied).toBe(true)
    if (result.applied) {
      expect(result.sub.cancelAtPeriodEnd).toBe(true)
      expect(result.sub.status).toBe('ACTIVE')
    }
  })
})

// prisma import를 실제로 쓰지 않지만(테스트가 전부 tx 인자를 직접 넘김), 최상단 jest.mock 대상
// 모듈이 로드되는지 자체를 문서화하는 스모크 체크.
test('@/lib/db는 mock되어 있고 실제 DB에 연결하지 않는다', () => {
  expect(prisma.subscription.update).toBeDefined()
})
