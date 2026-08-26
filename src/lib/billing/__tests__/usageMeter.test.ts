/**
 * `usageMeter.checkAndCharge` 단위테스트 — task-010 analyst 산출물6 "usageMeter 단위테스트
 * 데이터(6케이스)" 그대로 + TOCTOU 동시성 케이스(#6)는 실제 FOR UPDATE 직렬화를 흉내 낸
 * mock으로 검증한다(아래 `RowLock` 참고).
 *
 * `@/lib/db`만 mock한다. `subscription.ts`/`tokenLedger.ts`는 실제 구현 그대로 사용해,
 * `checkAndCharge`가 그 모듈들과 맞물려 동작하는 실제 흐름을 검증한다.
 */
jest.mock('@/lib/db', () => ({
  prisma: {
    user: { findUnique: jest.fn() },
    subscription: { findUnique: jest.fn(), update: jest.fn() },
    usageEvent: { create: jest.fn(), aggregate: jest.fn() },
    tokenLedgerEntry: { findFirst: jest.fn(), create: jest.fn() },
    $transaction: jest.fn(),
  },
}))

import { prisma } from '@/lib/db'
import { checkAndCharge, refundCharge, type ChargeSuccess } from '../usageMeter'

/** `withTokenLedgerLock`이 여는 `prisma.$transaction` 콜백에 넘길 최소 tx 스텁 — 잠금
 *  없이 즉시 통과시킨다(동시성이 필요 없는 케이스 1~5, 7 전용). `tx.*`가 top-level
 *  `prisma.*`와 같은 jest.fn()을 가리키게 해서 테스트에서 mock 설정을 한 곳에서만 하면 되게 한다. */
function installSequentialTransaction(): void {
  ;(prisma.$transaction as jest.Mock).mockImplementation(async (cb: (tx: typeof prisma) => Promise<unknown>) => {
    const tx = { ...prisma, $queryRaw: jest.fn().mockResolvedValue([{ id: 'locked' }]) }
    return cb(tx as unknown as typeof prisma)
  })
}

/**
 * 사용자 행 FOR UPDATE 잠금을 흉내 내는 프로세스 내 큐 — `withTokenLedgerLock`의 실제
 * MySQL 의미론(트랜잭션이 끝날 때까지 잠금 유지)을 재현한다. `src/lib/vault/userLock.ts`의
 * `withUserLock`과 동일한 프라미스 체이닝 기법이지만, 여기서는 "잠금을 언제 거는지"
 * (프로덕션 코드의 `tx.$queryRaw` 호출 시점)가 테스트의 핵심 검증 대상이므로 production
 * 코드를 재사용하지 않고 테스트 로컬로 둔다 — production `withUserLock`을 그대로 쓰면
 * 이 테스트가 "checkAndCharge가 실제로 FOR UPDATE를 거치는지"가 아니라 "userLock.ts가
 * 도네"만 증명하게 된다.
 */
class RowLock {
  private tail: Promise<void> = Promise.resolve()

  acquire(): Promise<() => void> {
    let release!: () => void
    const next = new Promise<void>((r) => {
      release = r
    })
    const prevTail = this.tail
    this.tail = prevTail.then(() => next)
    return prevTail.then(() => release)
  }
}

/** `prisma.$transaction`을 `RowLock` 기반으로 wiring — `tx.$queryRaw`가 실제로 호출돼야만
 *  잠금이 걸리고, 그 트랜잭션의 콜백(cb)이 끝나야만 다음 대기자가 진행된다(콜백이
 *  $queryRaw를 호출하지 않으면 잠금 자체가 걸리지 않는다 — 코드가 FOR UPDATE를 빼먹으면
 *  이 테스트가 통과하지 못하게 만드는 지점). */
function installConcurrentTransaction(rowLock: RowLock): void {
  ;(prisma.$transaction as jest.Mock).mockImplementation(async (cb: (tx: typeof prisma) => Promise<unknown>) => {
    let release: (() => void) | undefined
    const tx = {
      ...prisma,
      $queryRaw: jest.fn(async () => {
        release = await rowLock.acquire()
        return [{ id: 'locked' }]
      }),
    }
    try {
      return await cb(tx as unknown as typeof prisma)
    } finally {
      release?.()
    }
  })
}

/** 원장 상태를 in-memory로 흉내 낸다 — `findFirst`는 마지막 항목을, `create`는 넘어온
 *  `balanceAfter`를 그대로 기록한다(잠금 없이 호출되면 두 호출이 같은 "마지막 항목"을
 *  보고 잘못된 balanceAfter를 계산해 곧바로 모순이 드러난다). */
function installLedgerState(initialBalance: number): { entries: Array<{ id: string; balanceAfter: number; createdAt: Date }> } {
  const state = { entries: [{ id: 'seed', balanceAfter: initialBalance, createdAt: new Date(0) }] }
  let seq = 0
  ;(prisma.tokenLedgerEntry.findFirst as jest.Mock).mockImplementation(async () => state.entries[state.entries.length - 1])
  ;(prisma.tokenLedgerEntry.create as jest.Mock).mockImplementation(
    async ({ data }: { data: { userId: string; delta: number; reason: string; balanceAfter: number } }) => {
      seq += 1
      const entry = { id: `entry-${seq}`, balanceAfter: data.balanceAfter, createdAt: new Date() }
      state.entries.push(entry)
      return entry
    },
  )
  return state
}

beforeEach(() => {
  jest.clearAllMocks()
})

describe('checkAndCharge — OWNER (analyst 산출물6 #1)', () => {
  test('OWNER는 무조건 통과하고 UsageEvent는 costTokens=0으로 기록되며 원장은 건드리지 않는다', async () => {
    installSequentialTransaction()
    ;(prisma.user.findUnique as jest.Mock).mockResolvedValue({ role: 'OWNER', plan: null })
    ;(prisma.usageEvent.create as jest.Mock).mockResolvedValue({ id: 'ue-1' })

    const result = await checkAndCharge('owner-1', 'LLM_ANALYZE')

    expect(result).toEqual({ allowed: true, plan: 'OWNER', action: 'LLM_ANALYZE', cost: 0, usageEventId: 'ue-1' })
    expect(prisma.usageEvent.create).toHaveBeenCalledWith({
      data: { userId: 'owner-1', type: 'LLM', quantity: 1, costTokens: 0 },
    })
    expect(prisma.tokenLedgerEntry.create).not.toHaveBeenCalled()
  })
})

describe('checkAndCharge — TOKEN (analyst 산출물6 #2, #3)', () => {
  test('#2: 잔액 10, STT 3분(=3 VVT) → allowed, ledger(delta=-3, balanceAfter=7)', async () => {
    installSequentialTransaction()
    installLedgerState(10)
    ;(prisma.user.findUnique as jest.Mock).mockResolvedValue({ role: 'MEMBER', plan: 'TOKEN' })
    ;(prisma.usageEvent.create as jest.Mock).mockResolvedValue({ id: 'ue-2' })

    const result = await checkAndCharge('user-1', 'STT', 3)

    expect(result).toEqual({ allowed: true, plan: 'TOKEN', action: 'STT', cost: 3, usageEventId: 'ue-2' })
    expect(prisma.tokenLedgerEntry.create).toHaveBeenCalledWith({
      data: { userId: 'user-1', delta: -3, reason: 'STT', balanceAfter: 7 },
    })
  })

  test('#3: 잔액 1, LLM_ANALYZE(=2 VVT) → 402 INSUFFICIENT_TOKENS {required:2, balance:1}, 원장 무변화', async () => {
    installSequentialTransaction()
    installLedgerState(1)
    ;(prisma.user.findUnique as jest.Mock).mockResolvedValue({ role: 'MEMBER', plan: 'TOKEN' })

    const result = await checkAndCharge('user-1', 'LLM_ANALYZE')

    expect(result).toEqual({
      allowed: false,
      status: 402,
      body: {
        error: 'INSUFFICIENT_TOKENS',
        message: '토큰 잔액이 부족합니다. (필요 2 VVT, 잔액 1 VVT)',
        required: 2,
        balance: 1,
        billingUrl: '/billing',
      },
    })
    expect(prisma.tokenLedgerEntry.create).not.toHaveBeenCalled()
    expect(prisma.usageEvent.create).not.toHaveBeenCalled()
  })

  test('plan 미선택(null)도 TOKEN과 동일 판정을 탄다(analyst 산출물4 "③ TOKEN 및 plan 미선택")', async () => {
    installSequentialTransaction()
    installLedgerState(5)
    ;(prisma.user.findUnique as jest.Mock).mockResolvedValue({ role: 'MEMBER', plan: null })
    ;(prisma.usageEvent.create as jest.Mock).mockResolvedValue({ id: 'ue-3' })

    const result = await checkAndCharge('user-1', 'ASK')

    expect(result).toEqual({ allowed: true, plan: 'TOKEN', action: 'ASK', cost: 1, usageEventId: 'ue-3' })
  })
})

describe('checkAndCharge — SUBSCRIPTION (analyst 산출물6 #4, #5)', () => {
  test('#4: status=CANCELED → 402 SUBSCRIPTION_INACTIVE', async () => {
    installSequentialTransaction()
    ;(prisma.user.findUnique as jest.Mock).mockResolvedValue({ role: 'MEMBER', plan: 'SUBSCRIPTION' })
    ;(prisma.subscription.findUnique as jest.Mock).mockResolvedValue({
      id: 'sub-1',
      userId: 'user-1',
      status: 'CANCELED',
      planCode: 'SUB_BASIC',
      billingKeyRef: null,
      currentPeriodEnd: null,
      cancelAtPeriodEnd: false,
      graceUntil: null,
    })

    const result = await checkAndCharge('user-1', 'LLM_ANALYZE')

    expect(result).toEqual({
      allowed: false,
      status: 402,
      body: { error: 'SUBSCRIPTION_INACTIVE', message: '구독이 활성 상태가 아닙니다.', billingUrl: '/billing' },
    })
    expect(prisma.usageEvent.create).not.toHaveBeenCalled()
  })

  test('#5: SUB_BASIC(쿼터 600), 당월 used=599, LLM_ANALYZE(2) → 402 SUBSCRIPTION_QUOTA_EXCEEDED {quota:600, used:599}', async () => {
    installSequentialTransaction()
    const future = new Date(Date.now() + 10 * 24 * 60 * 60 * 1000)
    ;(prisma.user.findUnique as jest.Mock).mockResolvedValue({ role: 'MEMBER', plan: 'SUBSCRIPTION' })
    ;(prisma.subscription.findUnique as jest.Mock).mockResolvedValue({
      id: 'sub-1',
      userId: 'user-1',
      status: 'ACTIVE',
      planCode: 'SUB_BASIC',
      billingKeyRef: 'bk-1',
      currentPeriodEnd: future,
      cancelAtPeriodEnd: false,
      graceUntil: null,
    })
    ;(prisma.usageEvent.aggregate as jest.Mock).mockResolvedValue({ _sum: { costTokens: 599 } })

    const result = await checkAndCharge('user-1', 'LLM_ANALYZE')

    expect(result).toEqual({
      allowed: false,
      status: 402,
      body: {
        error: 'SUBSCRIPTION_QUOTA_EXCEEDED',
        message: '이번 결제 주기의 사용량 한도를 초과했습니다.',
        quota: 600,
        used: 599,
        billingUrl: '/billing',
      },
    })
    expect(prisma.usageEvent.create).not.toHaveBeenCalled()
  })

  test('PAST_DUE 유예 중에는 이용을 허용한다(analyst 상태표 "유예 중에는 이용 허용")', async () => {
    installSequentialTransaction()
    const periodEndPast = new Date(Date.now() - 24 * 60 * 60 * 1000) // 이미 지남
    const graceFuture = new Date(Date.now() + 5 * 24 * 60 * 60 * 1000) // 유예는 아직 안 끝남
    ;(prisma.user.findUnique as jest.Mock).mockResolvedValue({ role: 'MEMBER', plan: 'SUBSCRIPTION' })
    ;(prisma.subscription.findUnique as jest.Mock).mockResolvedValue({
      id: 'sub-1',
      userId: 'user-1',
      status: 'PAST_DUE',
      planCode: 'SUB_BASIC',
      billingKeyRef: 'bk-1',
      currentPeriodEnd: periodEndPast,
      cancelAtPeriodEnd: false,
      graceUntil: graceFuture,
    })
    ;(prisma.usageEvent.aggregate as jest.Mock).mockResolvedValue({ _sum: { costTokens: 0 } })
    ;(prisma.usageEvent.create as jest.Mock).mockResolvedValue({ id: 'ue-4' })

    const result = await checkAndCharge('user-1', 'ASK')

    expect(result).toEqual({ allowed: true, plan: 'SUBSCRIPTION', action: 'ASK', cost: 1, usageEventId: 'ue-4' })
  })
})

describe('checkAndCharge — TOCTOU 동시성 (analyst 산출물6 #6)', () => {
  test('#6: 잔액 2, ASK(1 VVT) 동시 3건 → 정확히 2건 allowed·1건 402, 최종 balanceAfter=0(음수 절대 불가)', async () => {
    const rowLock = new RowLock()
    installConcurrentTransaction(rowLock)
    const ledger = installLedgerState(2)
    ;(prisma.user.findUnique as jest.Mock).mockResolvedValue({ role: 'MEMBER', plan: 'TOKEN' })
    ;(prisma.usageEvent.create as jest.Mock).mockImplementation(async () => ({ id: `ue-${Math.random()}` }))

    const results = await Promise.all([
      checkAndCharge('user-1', 'ASK'),
      checkAndCharge('user-1', 'ASK'),
      checkAndCharge('user-1', 'ASK'),
    ])

    const allowedCount = results.filter((r) => r.allowed).length
    const deniedCount = results.filter((r) => !r.allowed).length
    expect(allowedCount).toBe(2)
    expect(deniedCount).toBe(1)

    // FOR UPDATE 직렬화가 실제로 걸렸다는 증거 — 3건 모두 잠금을 거쳤어야 한다.
    expect(prisma.$transaction).toHaveBeenCalledTimes(3)

    const finalBalance = ledger.entries[ledger.entries.length - 1].balanceAfter
    expect(finalBalance).toBe(0)
    expect(ledger.entries.some((e) => e.balanceAfter < 0)).toBe(false)
  })
})

describe('refundCharge', () => {
  test('TOKEN 충전은 실제로 원장에 +cost 환불 항목을 남긴다', async () => {
    installSequentialTransaction()
    installLedgerState(7)

    const charge: ChargeSuccess = { allowed: true, plan: 'TOKEN', action: 'STT', cost: 3, usageEventId: 'ue-x' }
    await refundCharge('user-1', charge, 'REFUND_STT_FAILED')

    expect(prisma.tokenLedgerEntry.create).toHaveBeenCalledWith({
      data: { userId: 'user-1', delta: 3, reason: 'REFUND_STT_FAILED', balanceAfter: 10 },
    })
  })

  test('OWNER/SUBSCRIPTION 충전은 환불이 no-op이다(원장에 손대지 않는다)', async () => {
    const ownerCharge: ChargeSuccess = { allowed: true, plan: 'OWNER', action: 'STT', cost: 0, usageEventId: 'ue-y' }
    const subCharge: ChargeSuccess = { allowed: true, plan: 'SUBSCRIPTION', action: 'STT', cost: 3, usageEventId: 'ue-z' }

    await refundCharge('user-1', ownerCharge, 'REFUND_STT_FAILED')
    await refundCharge('user-1', subCharge, 'REFUND_STT_FAILED')

    expect(prisma.$transaction).not.toHaveBeenCalled()
    expect(prisma.tokenLedgerEntry.create).not.toHaveBeenCalled()
  })
})

describe('COST_TABLE — STT 최소 1 VVT 보장', () => {
  test('짧은 오디오(10초=1/6분)도 최소 1 VVT 청구된다', async () => {
    installSequentialTransaction()
    installLedgerState(5)
    ;(prisma.user.findUnique as jest.Mock).mockResolvedValue({ role: 'MEMBER', plan: 'TOKEN' })
    ;(prisma.usageEvent.create as jest.Mock).mockResolvedValue({ id: 'ue-5' })

    const result = await checkAndCharge('user-1', 'STT', 10 / 60)

    expect(result).toMatchObject({ allowed: true, cost: 1 })
  })
})
