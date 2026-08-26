/**
 * `/api/billing/webhook` 통합테스트 — task-010 analyst 산출물6 "mock 웹훅 테스트 데이터"
 * 4세트(A 정상결제/B 중복재전송/C 서명위조/D 빌링키발급) 그대로 재현 + REV-010(Reviewer)
 * HIGH/MEDIUM 대응 회귀 테스트.
 *
 * `@/lib/db`를 in-memory 상태를 가진 mock으로 대체해 라우트 전체(서명검증→파싱→멱등성→
 * 트랜잭션 처리)를 실제로 통과시킨다 — 이 환경엔 실 DB가 없으므로(task 지시 "실제 적용은
 * 안 되지만 스키마 정의·generate는 가능") 이 mock이 유일한 실행 경로다.
 *
 * ⚠️ **샘플 D — REV-010(Reviewer)이 뒤집은 판단**: 최초 구현은 "`BillingKey.Issued` 웹훅에
 * `customerId`가 포함된다"고 가정하고 그 값으로 Subscription을 역매핑했다. Reviewer가
 * 포트원 V2 공식 문서를 직접 재조회해 그런 필드가 **존재하지 않음**을 확인(2회 독립 질의로
 * 재확인) — 그 가정을 제거하고 두 `BillingKey.*` 이벤트 모두 안전한 no-op(IGNORED,
 * fail-closed)으로 되돌렸다(`route.ts` `processBillingKeyIssued`/`processBillingKeyDeleted`
 * TODO 주석 참고). 아래 테스트는 이제 "크래시하지 않고 항상 IGNORED로 빠진다"만 검증한다.
 *
 * ⚠️ **REV-010 HIGH 회귀 테스트**: `PaymentOrder` 행에 `FOR UPDATE` 잠금이 없으면, 서로
 * 다른 `webhookId`로 같은 `paymentId`의 결제완료 이벤트가 동시에 들어올 때 VVT가 이중
 * 지급될 수 있다는 지적 — `$transaction` mock을 `usageMeter.test.ts`의 `RowLock`과 동일한
 * 기법으로 wiring해(`tx.$queryRaw`가 실제로 호출돼야만 잠기고, 그 트랜잭션이 끝나야 다음
 * 대기자가 진행) 이 경합을 재현·검증한다.
 */
jest.mock('@/lib/db', () => {
  type Row = Record<string, unknown>

  function build() {
    const billingEvents = new Map<string, Row>()
    const paymentOrders = new Map<string, Row>()
    const subscriptions = new Map<string, Row>()
    const ledgerEntries: Row[] = []
    let beSeq = 0
    let ledgerSeq = 0

    const billingEvent = {
      create: jest.fn(async ({ data }: { data: Row }) => {
        const webhookId = data.webhookId as string
        if (billingEvents.has(webhookId)) {
          throw Object.assign(new Error('Unique constraint failed on the fields: (`webhookId`)'), { code: 'P2002' })
        }
        beSeq += 1
        const row = { id: `be-${beSeq}`, ...data }
        billingEvents.set(webhookId, row)
        return row
      }),
      update: jest.fn(async ({ where, data }: { where: { id: string }; data: Row }) => {
        for (const [key, row] of billingEvents) {
          if (row.id === where.id) {
            const next = { ...row, ...data }
            billingEvents.set(key, next)
            return next
          }
        }
        throw new Error('billingEvent not found')
      }),
    }

    const paymentOrder = {
      findUnique: jest.fn(async ({ where }: { where: { id: string } }) => paymentOrders.get(where.id) ?? null),
      update: jest.fn(async ({ where, data }: { where: { id: string }; data: Row }) => {
        const cur = paymentOrders.get(where.id)
        if (!cur) throw new Error('paymentOrder not found')
        const next = { ...cur, ...data }
        paymentOrders.set(where.id, next)
        return next
      }),
    }

    const subscription = {
      findUnique: jest.fn(async ({ where }: { where: { userId: string } }) => subscriptions.get(where.userId) ?? null),
      update: jest.fn(async ({ where, data }: { where: { userId?: string; id?: string }; data: Row }) => {
        let key = where.userId
        if (key === undefined && where.id) {
          for (const [k, v] of subscriptions) if (v.id === where.id) key = k
        }
        if (key === undefined || !subscriptions.has(key)) throw new Error('subscription not found')
        const next = { ...subscriptions.get(key), ...data }
        subscriptions.set(key, next)
        return next
      }),
      upsert: jest.fn(async ({ where, update, create }: { where: { userId: string }; update: Row; create: Row }) => {
        const cur = subscriptions.get(where.userId)
        const next = cur
          ? { ...cur, ...update }
          : {
              id: `sub-${where.userId}`,
              userId: where.userId,
              status: 'NONE',
              planCode: null,
              billingKeyRef: null,
              currentPeriodEnd: null,
              cancelAtPeriodEnd: false,
              graceUntil: null,
              ...create,
            }
        subscriptions.set(where.userId, next)
        return next
      }),
    }

    const tokenLedgerEntry = {
      findFirst: jest.fn(async ({ where }: { where: { userId: string } }) => {
        const rows = ledgerEntries.filter((e) => e.userId === where.userId)
        return rows.length ? rows[rows.length - 1] : null
      }),
      create: jest.fn(async ({ data }: { data: Row }) => {
        ledgerSeq += 1
        const row = { id: `tle-${ledgerSeq}`, ...data }
        ledgerEntries.push(row)
        return row
      }),
    }

    // REV-010(Reviewer) HIGH 대응 회귀 검증용 — `tokenLedger.ts` `withTokenLedgerLock`과
    // 동일한 프라미스 체이닝 잠금. `tx.$queryRaw`가 실제로 호출돼야만(=production 코드가
    // `lockPaymentOrderRow`를 실제로 거쳐야만) 잠기고, 그 트랜잭션(`$transaction` 콜백)이
    // 끝나야(COMMIT/ROLLBACK 상당) 다음 대기자가 진행된다 — 잠금 호출을 빼먹으면 이
    // 게이팅 자체가 걸리지 않아 동시성 테스트가 실패하게 되는 구조다.
    let rowLockTail: Promise<void> = Promise.resolve()
    function acquireRowLock(): Promise<() => void> {
      let release!: () => void
      const next = new Promise<void>((r) => {
        release = r
      })
      const prevTail = rowLockTail
      rowLockTail = prevTail.then(() => next)
      return prevTail.then(() => release)
    }

    type TxClient = {
      billingEvent: typeof billingEvent
      paymentOrder: typeof paymentOrder
      subscription: typeof subscription
      tokenLedgerEntry: typeof tokenLedgerEntry
      $queryRaw: (...args: unknown[]) => Promise<unknown>
    }

    const $transaction = jest.fn(async (cb: (tx: TxClient) => Promise<unknown>) => {
      let release: (() => void) | undefined
      const tx: TxClient = {
        billingEvent,
        paymentOrder,
        subscription,
        tokenLedgerEntry,
        $queryRaw: jest.fn(async () => {
          release = await acquireRowLock()
          return [{ id: 'locked' }]
        }),
      }
      try {
        return await cb(tx)
      } finally {
        release?.()
      }
    })

    return {
      billingEvent,
      paymentOrder,
      subscription,
      tokenLedgerEntry,
      $transaction,
      __seedPaymentOrder: (id: string, data: Row) => paymentOrders.set(id, { id, status: 'CREATED', ...data }),
      __getPaymentOrder: (id: string) => paymentOrders.get(id) ?? null,
      __getSubscription: (userId: string) => subscriptions.get(userId) ?? null,
      __getBillingEvents: () => Array.from(billingEvents.values()),
      __getLedgerEntries: (userId: string) => ledgerEntries.filter((e) => e.userId === userId),
      // 테스트 케이스 사이에 in-memory 상태(Map들+잠금 큐)를 비운다 — `jest.clearAllMocks()`는
      // jest.fn() 호출기록만 지울 뿐 이 클로저가 들고 있는 평범한 Map/Promise 체인은 건드리지 않는다.
      __reset: () => {
        billingEvents.clear()
        paymentOrders.clear()
        subscriptions.clear()
        ledgerEntries.length = 0
        beSeq = 0
        ledgerSeq = 0
        rowLockTail = Promise.resolve()
      },
    }
  }

  return { prisma: build() }
})

import { createHmac } from 'node:crypto'
import { NextRequest } from 'next/server'
import { prisma } from '@/lib/db'
import { POST } from '../route'

type MockPrisma = typeof prisma & {
  __seedPaymentOrder: (id: string, data: Record<string, unknown>) => void
  __getPaymentOrder: (id: string) => Record<string, unknown> | null
  __getSubscription: (userId: string) => Record<string, unknown> | null
  __getBillingEvents: () => Record<string, unknown>[]
  __getLedgerEntries: (userId: string) => Record<string, unknown>[]
  __reset: () => void
}
const mockPrisma = prisma as unknown as MockPrisma

const ENV_KEYS = ['PORTONE_STORE_ID', 'PORTONE_API_SECRET', 'PORTONE_CHANNEL_KEY', 'PORTONE_WEBHOOK_SECRET'] as const
let savedEnv: Record<string, string | undefined> = {}
// analyst 산출물6 "테스트 픽스처 시크릿(가짜)"
const TEST_SECRET = 'whsec_dGVzdC1zZWNyZXQtZm9yLXZvaWNldmF1bHQ='

beforeEach(() => {
  savedEnv = Object.fromEntries(ENV_KEYS.map((k) => [k, process.env[k]]))
  process.env.PORTONE_STORE_ID = 'store-test-00000000'
  process.env.PORTONE_API_SECRET = 'api-secret-test'
  process.env.PORTONE_CHANNEL_KEY = 'channel-key-test'
  process.env.PORTONE_WEBHOOK_SECRET = TEST_SECRET
  jest.clearAllMocks()
  mockPrisma.__reset()
})

afterEach(() => {
  for (const k of ENV_KEYS) {
    if (savedEnv[k] === undefined) delete process.env[k]
    else process.env[k] = savedEnv[k]
  }
})

function signWebhook(secret: string, id: string, timestamp: string, rawBody: string): string {
  const keyB64 = secret.startsWith('whsec_') ? secret.slice('whsec_'.length) : secret
  const key = Buffer.from(keyB64, 'base64')
  const sig = createHmac('sha256', key).update(`${id}.${timestamp}.${rawBody}`).digest('base64')
  return `v1,${sig}`
}

function webhookRequest(rawBody: string, id: string, timestamp: string, signature: string): NextRequest {
  return new NextRequest('http://localhost/api/billing/webhook', {
    method: 'POST',
    headers: { 'webhook-id': id, 'webhook-timestamp': timestamp, 'webhook-signature': signature },
    body: rawBody,
  })
}

function nowSec(): string {
  return Math.floor(Date.now() / 1000).toString()
}

describe('샘플 A — 정상 결제 완료(토큰팩 500)', () => {
  test('HTTP 200, BillingEvent(PROCESSED) 1건, PaymentOrder.status=PAID, TokenLedgerEntry(+500) 1건', async () => {
    mockPrisma.__seedPaymentOrder('pay-token-500', {
      userId: 'user-1',
      kind: 'TOKEN_PACK',
      code: 'TOKEN_500',
      amountKrw: 4500,
      vvtAmount: 500,
    })

    const rawBody = JSON.stringify({
      type: 'Transaction.Paid',
      timestamp: '2026-08-26T10:00:00.000Z',
      data: { storeId: 'store-test-00000000', paymentId: 'pay-token-500', transactionId: 'tx-test-0001' },
    })
    const ts = nowSec()
    const signature = signWebhook(TEST_SECRET, 'whmsg_test_0001', ts, rawBody)

    const res = await POST(webhookRequest(rawBody, 'whmsg_test_0001', ts, signature))
    expect(res.status).toBe(200)

    const events = mockPrisma.__getBillingEvents()
    expect(events).toHaveLength(1)
    expect(events[0]).toMatchObject({ webhookId: 'whmsg_test_0001', status: 'PROCESSED' })

    expect(mockPrisma.__getPaymentOrder('pay-token-500')).toMatchObject({ status: 'PAID' })

    const ledger = mockPrisma.__getLedgerEntries('user-1')
    expect(ledger).toHaveLength(1)
    expect(ledger[0]).toMatchObject({ delta: 500, reason: 'TOKEN_PURCHASE', balanceAfter: 500 })
  })
})

describe('샘플 B — 중복 이벤트(샘플 A 재전송, 헤더·본문 완전 동일)', () => {
  test('HTTP 200 + {status:"duplicate"}, BillingEvent 추가 없음, 원장 변화 없음(A+B 합쳐 정확히 +500 1회)', async () => {
    mockPrisma.__seedPaymentOrder('pay-token-500', {
      userId: 'user-1',
      kind: 'TOKEN_PACK',
      code: 'TOKEN_500',
      amountKrw: 4500,
      vvtAmount: 500,
    })

    const rawBody = JSON.stringify({
      type: 'Transaction.Paid',
      timestamp: '2026-08-26T10:00:00.000Z',
      data: { storeId: 'store-test-00000000', paymentId: 'pay-token-500', transactionId: 'tx-test-0001' },
    })
    const ts = nowSec()
    const signature = signWebhook(TEST_SECRET, 'whmsg_test_0001', ts, rawBody)

    const first = await POST(webhookRequest(rawBody, 'whmsg_test_0001', ts, signature))
    expect(first.status).toBe(200)

    const second = await POST(webhookRequest(rawBody, 'whmsg_test_0001', ts, signature))
    expect(second.status).toBe(200)
    expect(await second.json()).toEqual({ status: 'duplicate' })

    expect(mockPrisma.__getBillingEvents()).toHaveLength(1) // 추가 없음
    const ledger = mockPrisma.__getLedgerEntries('user-1')
    expect(ledger).toHaveLength(1) // 원장도 A 한 번뿐
    expect(ledger[0]).toMatchObject({ balanceAfter: 500 })
  })
})

describe('샘플 C — 서명 위조 / 변조 / 리플레이', () => {
  const baseRawBody = JSON.stringify({
    type: 'Transaction.Paid',
    timestamp: '2026-08-26T10:00:00.000Z',
    data: { storeId: 'store-test-00000000', paymentId: 'pay-token-500', transactionId: 'tx-test-0001' },
  })

  test('무효 서명 값 → 401, BillingEvent 기록 없음, 원장 변화 없음', async () => {
    const ts = nowSec()
    const res = await POST(webhookRequest(baseRawBody, 'whmsg_test_0003', ts, 'v1,Zm9yZ2VkLXNpZ25hdHVyZQ=='))

    expect(res.status).toBe(401)
    expect(mockPrisma.__getBillingEvents()).toHaveLength(0)
    expect(mockPrisma.billingEvent.create).not.toHaveBeenCalled()
  })

  test('본문 1바이트 변조 + 원래(유효했던) 서명 → 동일하게 401', async () => {
    const ts = nowSec()
    const validSignature = signWebhook(TEST_SECRET, 'whmsg_test_0003b', ts, baseRawBody)
    const tampered = baseRawBody.replace('pay-token-500', 'pay-token-999')

    const res = await POST(webhookRequest(tampered, 'whmsg_test_0003b', ts, validSignature))
    expect(res.status).toBe(401)
    expect(mockPrisma.__getBillingEvents()).toHaveLength(0)
  })

  test('webhook-timestamp가 10분 전(리플레이 허용 오차 밖) → 401, DB 기록 없음', async () => {
    const staleTs = (Math.floor(Date.now() / 1000) - 10 * 60).toString()
    const validSignature = signWebhook(TEST_SECRET, 'whmsg_test_0003c', staleTs, baseRawBody)

    const res = await POST(webhookRequest(baseRawBody, 'whmsg_test_0003c', staleTs, validSignature))
    expect(res.status).toBe(401)
    expect(mockPrisma.__getBillingEvents()).toHaveLength(0)
  })
})

describe('샘플 D — 빌링키 발급(구독 개시 흐름) — REV-010 이후: 사용자 역매핑 불가로 안전한 no-op', () => {
  test('analyst 원본 mock 그대로 → HTTP 200(서명은 유효), BillingEvent는 IGNORED로 기록, Subscription은 손대지 않는다', async () => {
    const rawBody = JSON.stringify({
      type: 'BillingKey.Issued',
      timestamp: '2026-08-26T10:05:00.000Z',
      data: { storeId: 'store-test-00000000', billingKey: 'billing-key-test-0001' },
    })
    const ts = nowSec()
    const signature = signWebhook(TEST_SECRET, 'whmsg_test_0004', ts, rawBody)

    const res = await POST(webhookRequest(rawBody, 'whmsg_test_0004', ts, signature))
    expect(res.status).toBe(200) // 서명은 유효했고 이벤트 자체는 기록됨(IGNORED) — 재전송을 유발하지 않는다

    const events = mockPrisma.__getBillingEvents()
    expect(events).toHaveLength(1)
    expect(events[0]).toMatchObject({ status: 'IGNORED', eventType: 'BillingKey.Issued', billingKey: 'billing-key-test-0001' })
    expect((events[0].errorMessage as string) || '').toMatch(/역매핑/)

    expect(mockPrisma.__getSubscription('user-1')).toBeNull() // 아무 Subscription도 건드리지 않는다
  })

  test('payload에 낯선 필드(customerId 등)가 섞여 있어도 무시하고 동일하게 IGNORED — 크래시하지 않는다', async () => {
    const rawBody = JSON.stringify({
      type: 'BillingKey.Issued',
      timestamp: '2026-08-26T10:05:00.000Z',
      data: { storeId: 'store-test-00000000', billingKey: 'billing-key-test-0001', customerId: 'user-1' },
    })
    const ts = nowSec()
    const signature = signWebhook(TEST_SECRET, 'whmsg_test_0004b', ts, rawBody)

    const res = await POST(webhookRequest(rawBody, 'whmsg_test_0004b', ts, signature))
    expect(res.status).toBe(200)
    expect(mockPrisma.__getSubscription('user-1')).toBeNull() // customerId가 있어도 더 이상 신뢰하지 않는다(REV-010)
  })

  test('BillingKey.Deleted도 동일하게 안전한 no-op이다', async () => {
    const rawBody = JSON.stringify({
      type: 'BillingKey.Deleted',
      timestamp: '2026-08-26T10:06:00.000Z',
      data: { storeId: 'store-test-00000000', billingKey: 'billing-key-test-0001' },
    })
    const ts = nowSec()
    const signature = signWebhook(TEST_SECRET, 'whmsg_test_0004c', ts, rawBody)

    const res = await POST(webhookRequest(rawBody, 'whmsg_test_0004c', ts, signature))
    expect(res.status).toBe(200)
    const events = mockPrisma.__getBillingEvents()
    expect(events[0]).toMatchObject({ status: 'IGNORED', eventType: 'BillingKey.Deleted' })
  })
})

describe('REV-010(Reviewer) HIGH 회귀 — PaymentOrder 행 FOR UPDATE 잠금', () => {
  test('서로 다른 webhookId로 같은 paymentId의 결제완료가 동시에 전달돼도 정확히 한 번만 PROCESSED되고 VVT는 딱 500만 지급된다(이중지급 없음)', async () => {
    mockPrisma.__seedPaymentOrder('pay-race', {
      userId: 'user-1',
      kind: 'TOKEN_PACK',
      code: 'TOKEN_500',
      amountKrw: 4500,
      vvtAmount: 500,
    })

    const rawBody = JSON.stringify({
      type: 'Transaction.Paid',
      timestamp: '2026-08-26T10:00:00.000Z',
      data: { storeId: 'store-test-00000000', paymentId: 'pay-race', transactionId: 'tx-race' },
    })
    const ts = nowSec()
    // PG가 같은 결제 이벤트를 서로 다른 webhookId로 두 번 전달하는 상황(대시보드 수동
    // 재발송 등) — webhookId UNIQUE 멱등성은 이 경우를 걸러내지 못한다(REV-010 지적 그대로).
    const sigA = signWebhook(TEST_SECRET, 'whmsg_race_A', ts, rawBody)
    const sigB = signWebhook(TEST_SECRET, 'whmsg_race_B', ts, rawBody)

    const [resA, resB] = await Promise.all([
      POST(webhookRequest(rawBody, 'whmsg_race_A', ts, sigA)),
      POST(webhookRequest(rawBody, 'whmsg_race_B', ts, sigB)),
    ])

    expect(resA.status).toBe(200)
    expect(resB.status).toBe(200)

    // FOR UPDATE 잠금이 실제로 걸렸다는 직접 증거 — 두 트랜잭션 모두 잠금 시도는 했어야 한다.
    expect(mockPrisma.$transaction).toHaveBeenCalledTimes(2)

    const events = mockPrisma.__getBillingEvents().sort((a, b) => (a.webhookId as string).localeCompare(b.webhookId as string))
    expect(events).toHaveLength(2) // webhookId가 다르므로 둘 다 기록은 된다
    const processed = events.filter((e) => e.status === 'PROCESSED')
    const ignored = events.filter((e) => e.status === 'IGNORED')
    expect(processed).toHaveLength(1) // 그러나 실제 원장 반영은 정확히 한 번만
    expect(ignored).toHaveLength(1)
    expect(ignored[0].errorMessage).toMatch(/이미 PAID/)

    const ledger = mockPrisma.__getLedgerEntries('user-1')
    expect(ledger).toHaveLength(1) // 이중지급 없음 — REV-010이 지적한 사고가 재현되지 않는다
    expect(ledger[0]).toMatchObject({ delta: 500, balanceAfter: 500 })

    expect(mockPrisma.__getPaymentOrder('pay-race')).toMatchObject({ status: 'PAID' })
  })
})

describe('PG 미설정', () => {
  test('PORTONE_* 미설정이면 본문 파싱 전에 503, DB 접근 없음', async () => {
    delete process.env.PORTONE_WEBHOOK_SECRET

    const rawBody = 'not-even-json{{{'
    const res = await POST(webhookRequest(rawBody, 'whmsg_x', nowSec(), 'v1,x'))

    expect(res.status).toBe(503)
    expect(await res.json()).toEqual({ error: 'PG_NOT_CONFIGURED', message: '결제 기능이 아직 설정되지 않았습니다.' })
    expect(mockPrisma.$transaction).not.toHaveBeenCalled()
  })
})
