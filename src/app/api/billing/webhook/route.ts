/**
 * POST /api/billing/webhook — 포트원(PortOne) 웹훅 수신. task-010 analyst 산출물3
 * "멱등성 처리 규칙(4단계, 순서 고정)" 그대로 구현:
 *
 *  1. 서명 검증 실패(또는 필수 헤더 누락) → 401, DB 기록 없음, console 로그만.
 *  2. `webhook-timestamp`가 현재 ±5분 밖 → 401(리플레이 방어).
 *  3. `BillingEvent` insert 시 `webhookId` 유니크 충돌 → 200 + `{status:"duplicate"}`,
 *     부수효과 전무(재전송에는 200을 줘야 PG의 재시도가 멈춘다).
 *  4. 이벤트 처리(원장 반영·구독 전이)와 `BillingEvent(status=PROCESSED)` 기록은 한
 *     트랜잭션. 처리 중 오류 시 전부 롤백 + 5xx → 멱등키도 함께 롤백되므로 PG 재전송이
 *     자연스러운 재시도가 된다(의도된 동작).
 *
 * PG 미설정(`PORTONE_*` 미설정)이면 본문 파싱 전에 즉시 503 — `PORTONE_WEBHOOK_SECRET`
 * 없이는 서명 검증이 불가능하므로 어떤 이벤트도 처리·기록하지 않는다(fail-closed,
 * analyst 산출물5 표).
 *
 * ⚠️ **서명 검증은 반드시 raw body(파싱 전 문자열)로 한다** — `request.text()`로 원문을
 * 먼저 받고, 서명이 통과한 뒤에야 `JSON.parse`한다(portone.ts `verifyWebhookSignature`
 * 주석 참고).
 *
 * (실연동 라운드 예약 — analyst 산출물3 규칙 5) `Transaction.Paid` 수신 시 포트원 REST
 * `GET /payments/{paymentId}`로 실 결제금액을 조회해 `PaymentOrder.amountKrw`와 대조해야
 * 한다 — 웹훅 페이로드의 금액을 신뢰하지 않는다. 이 환경엔 포트원 API 키가 없어 이번
 * 라운드는 구현하지 않는다(developer 작업 지시 "실제 PG 호출 금지").
 *
 * ⚠️ **REV-010(Reviewer) HIGH 대응 — PaymentOrder 행 FOR UPDATE 잠금**: `webhookId` UNIQUE
 * 멱등성만으로는 "서로 다른 webhookId로 같은 결제 이벤트가 중복 전달"되는 경우(PG 재전송이
 * 항상 같은 webhookId를 보장하지 않는 경우, PG 대시보드 수동 재발송 등)를 막지 못한다 —
 * 두 트랜잭션이 동시에 `PaymentOrder.status==='CREATED'`를 읽고 각자 PAID로 갱신+원장에
 * 이중 지급할 수 있다(TOCTOU). `tokenLedger.ts`의 `withTokenLedgerLock`(User 행 FOR UPDATE)과
 * 동일한 원리로, `processTransactionPaid`/`processTransactionFailed`가 `PaymentOrder`
 * 조회 전에 `lockPaymentOrderRow()`로 해당 행을 먼저 잠근다.
 *
 * ⚠️ **REV-010(Reviewer) MEDIUM 대응 — `BillingKey.*` customerId 가정 제거**: 이전 버전은
 * "빌링키 발급 요청 시 넘긴 customerId를 웹훅이 그대로 되돌려준다"고 가정했으나, 포트원 V2
 * 공식 문서 재확인 결과 `BillingKey.Issued`/`Deleted` 이벤트의 `data`에는 `storeId`/
 * `billingKey`뿐이고 그런 필드가 없다(`portone.ts` `PortoneWebhookPayload.data` 주석 참고).
 * 그 가정에 의존하던 사용자 역매핑 로직은 제거했고, 두 이벤트 모두 지금은 안전하게
 * no-op(IGNORED, fail-closed)으로 처리한다 — `processBillingKeyIssued`/
 * `processBillingKeyDeleted`의 TODO 주석 참고.
 */
import { NextResponse } from 'next/server'
import type { NextRequest } from 'next/server'
import type { Prisma } from '@prisma/client'
import { prisma } from '@/lib/db'
import {
  PG_NOT_CONFIGURED_RESPONSE,
  extractWebhookHeaders,
  isPgConfigured,
  parseWebhookPayload,
  verifyWebhookSignature,
  type PortoneWebhookPayload,
} from '@/lib/billing/portone'
import { appendLedgerEntry } from '@/lib/billing/tokenLedger'
import { applyPaidEvent, applyPaymentFailedEvent } from '@/lib/billing/subscription'

export const dynamic = 'force-dynamic'
export const runtime = 'nodejs'

type ProcessOutcome = { status: 'PROCESSED' } | { status: 'IGNORED'; errorMessage: string }

function stringField(data: PortoneWebhookPayload['data'], key: string): string | null {
  const v = data[key]
  return typeof v === 'string' && v.length > 0 ? v : null
}

/**
 * `PaymentOrder` 행을 `FOR UPDATE`로 잠근다 — REV-010(Reviewer) HIGH 대응. 이 트랜잭션이
 * 끝날 때(COMMIT/ROLLBACK)까지 같은 `paymentId`를 노리는 다른 트랜잭션은 이 지점에서
 * 대기한다(`tokenLedger.ts` `withTokenLedgerLock`과 동일 원리). 존재하지 않는 paymentId를
 * 잠그려는 시도는 0행에 걸리므로(잠글 게 없음) 안전 — 뒤이은 `findUnique`가 null을 반환해
 * IGNORED로 빠진다.
 */
async function lockPaymentOrderRow(tx: Prisma.TransactionClient, paymentId: string): Promise<void> {
  await tx.$queryRaw`SELECT id FROM PaymentOrder WHERE id = ${paymentId} FOR UPDATE`
}

async function processTransactionPaid(tx: Prisma.TransactionClient, payload: PortoneWebhookPayload): Promise<ProcessOutcome> {
  const paymentId = stringField(payload.data, 'paymentId')
  if (!paymentId) return { status: 'IGNORED', errorMessage: 'data.paymentId가 없습니다' }

  await lockPaymentOrderRow(tx, paymentId)
  const order = await tx.paymentOrder.findUnique({ where: { id: paymentId } })
  if (!order) return { status: 'IGNORED', errorMessage: `알 수 없는 paymentId: ${paymentId}` }
  if (order.status === 'PAID') return { status: 'IGNORED', errorMessage: '이미 PAID 처리된 주문입니다(재처리 방지)' }

  if (order.kind === 'TOKEN_PACK') {
    await appendLedgerEntry(tx, order.userId, order.vvtAmount ?? 0, 'TOKEN_PURCHASE')
    await tx.paymentOrder.update({ where: { id: order.id }, data: { status: 'PAID' } })
    return { status: 'PROCESSED' }
  }

  if (order.kind === 'SUB_INIT' || order.kind === 'SUB_RENEWAL') {
    const result = await applyPaidEvent(tx, { userId: order.userId, kind: order.kind, planCode: order.code })
    if (!result.applied) return { status: 'IGNORED', errorMessage: result.reason }
    await tx.paymentOrder.update({ where: { id: order.id }, data: { status: 'PAID' } })
    return { status: 'PROCESSED' }
  }

  return { status: 'IGNORED', errorMessage: `알 수 없는 PaymentOrder.kind: ${order.kind}` }
}

async function processTransactionFailed(tx: Prisma.TransactionClient, payload: PortoneWebhookPayload): Promise<ProcessOutcome> {
  const paymentId = stringField(payload.data, 'paymentId')
  if (!paymentId) return { status: 'IGNORED', errorMessage: 'data.paymentId가 없습니다' }

  await lockPaymentOrderRow(tx, paymentId)
  const order = await tx.paymentOrder.findUnique({ where: { id: paymentId } })
  if (!order) return { status: 'IGNORED', errorMessage: `알 수 없는 paymentId: ${paymentId}` }

  await tx.paymentOrder.update({ where: { id: order.id }, data: { status: 'FAILED' } })

  // 구독 갱신 실패일 때만 상태전이(analyst 상태표 "ACTIVE → 갱신실패 → PAST_DUE") — SUB_INIT
  // 실패는 애초에 구독이 생성된 적이 없으므로 전이 대상이 없다. TOKEN_PACK 실패도 마찬가지.
  if (order.kind === 'SUB_RENEWAL') {
    const result = await applyPaymentFailedEvent(tx, order.userId)
    if (!result.applied) return { status: 'IGNORED', errorMessage: result.reason }
  }
  return { status: 'PROCESSED' }
}

async function processBillingKeyIssued(tx: Prisma.TransactionClient, payload: PortoneWebhookPayload): Promise<ProcessOutcome> {
  // TODO(실연동 라운드): `BillingKey.Issued` 웹훅의 `data`는 `{storeId, billingKey}`뿐이라
  // 어느 User의 Subscription인지 역매핑할 필드가 없다(REV-010 — 포트원 V2 공식 문서 재확인,
  // customerId 같은 필드는 존재하지 않는다). 해결 후보: 빌링키 발급 요청(포트원 SDK
  // `requestIssueBillingKey`) 호출 시 우리가 사전 생성한 `PaymentOrder.id`(kind=SUB_INIT)를
  // issueId/커스텀 데이터로 실어보내고, 발급 완료 리다이렉트/콜백에서 되돌려받아 매핑하는
  // 방식이 유력 — 그 매핑 계층이 만들어지면 여기서 `tx.subscription.upsert({ where:{userId},
  // update:{billingKeyRef}, create:{userId, billingKeyRef} })`를 호출하면 된다. 그 전까지는
  // Subscription을 잘못된 사용자에 연결하는 사고보다 "일단 처리하지 않는다"가 안전하다
  // (fail-closed) — DB에 손대지 않고 IGNORED로 감사로그만 남긴다.
  const billingKey = stringField(payload.data, 'billingKey')
  return {
    status: 'IGNORED',
    errorMessage: `BillingKey.Issued 사용자 역매핑 미구현(REV-010 — 실연동 라운드에서 해결 예정, billingKey=${billingKey ?? 'unknown'})`,
  }
}

async function processBillingKeyDeleted(tx: Prisma.TransactionClient, payload: PortoneWebhookPayload): Promise<ProcessOutcome> {
  // TODO(실연동 라운드): 위 processBillingKeyIssued와 동일한 이유로 사용자 역매핑이
  // 불가능하다 — 매핑 계층이 만들어지면 `subscription.ts`의 `applyBillingKeyDeleted(tx,
  // userId)`를 그대로 재사용하면 된다(로직 자체는 이미 구현·테스트돼 있음). 그 전까지는
  // 처리하지 않는다(fail-closed).
  const billingKey = stringField(payload.data, 'billingKey')
  return {
    status: 'IGNORED',
    errorMessage: `BillingKey.Deleted 사용자 역매핑 미구현(REV-010 — 실연동 라운드에서 해결 예정, billingKey=${billingKey ?? 'unknown'})`,
  }
}

async function processEvent(tx: Prisma.TransactionClient, payload: PortoneWebhookPayload): Promise<ProcessOutcome> {
  switch (payload.type) {
    case 'Transaction.Paid':
      return processTransactionPaid(tx, payload)
    case 'Transaction.Failed':
      return processTransactionFailed(tx, payload)
    case 'BillingKey.Issued':
      return processBillingKeyIssued(tx, payload)
    case 'BillingKey.Deleted':
      return processBillingKeyDeleted(tx, payload)
    default:
      return { status: 'IGNORED', errorMessage: `미지원 이벤트 타입: ${payload.type}` }
  }
}

/** Prisma 유니크 제약 위반(webhookId 중복)을 덕타이핑으로 판별 — 실제 `PrismaClientKnownRequestError`
 *  뿐 아니라 테스트 mock도 동일하게 `{code:'P2002'}` 형태로 던지면 구분 없이 처리된다. */
function isUniqueConstraintError(e: unknown): boolean {
  return typeof e === 'object' && e !== null && 'code' in e && (e as { code?: unknown }).code === 'P2002'
}

export async function POST(req: NextRequest) {
  if (!isPgConfigured()) {
    return NextResponse.json(PG_NOT_CONFIGURED_RESPONSE, { status: 503 })
  }

  // 🔒 반드시 원문(raw) 그대로 받는다 — 파싱 후 재직렬화한 값은 서명 검증에 쓸 수 없다.
  const rawBody = await req.text()
  const headers = extractWebhookHeaders(req.headers)

  const verify = verifyWebhookSignature(rawBody, headers)
  if (!verify.ok) {
    if (verify.reason === 'PG_NOT_CONFIGURED') {
      return NextResponse.json(PG_NOT_CONFIGURED_RESPONSE, { status: 503 })
    }
    console.error(`[api/billing/webhook] 서명 검증 실패: ${verify.reason}`)
    return NextResponse.json({ error: 'unauthorized' }, { status: 401 })
  }

  const payload = parseWebhookPayload(rawBody)
  if (!payload) {
    console.error('[api/billing/webhook] 페이로드 파싱 실패(서명은 유효했음)')
    return NextResponse.json({ error: 'invalid payload' }, { status: 400 })
  }

  const webhookId = headers.id as string // verify.ok===true는 세 헤더가 모두 non-null임을 보장

  try {
    await prisma.$transaction(async (tx) => {
      // Phase 1 — 멱등성 앵커. webhookId UNIQUE 제약이 곧 멱등성 검사다: 이미 커밋된
      // webhookId로 다시 들어오면 이 insert 자체가 실패한다(아래 catch에서 duplicate로 처리).
      const billingEvent = await tx.billingEvent.create({
        data: {
          webhookId,
          eventType: payload.type,
          paymentId: stringField(payload.data, 'paymentId'),
          billingKey: stringField(payload.data, 'billingKey'),
          payloadJson: payload as unknown as Prisma.InputJsonValue,
          status: 'PROCESSED',
        },
      })

      // Phase 2 — 실제 비즈니스 로직. 여기서 예외가 나면 Phase 1의 insert까지 전부
      // 롤백된다(analyst 규칙 4 "멱등키도 함께 롤백" — 의도된 동작).
      const outcome = await processEvent(tx, payload)
      if (outcome.status === 'IGNORED') {
        await tx.billingEvent.update({
          where: { id: billingEvent.id },
          data: { status: 'IGNORED', errorMessage: outcome.errorMessage },
        })
      }
    })
  } catch (e) {
    if (isUniqueConstraintError(e)) {
      return NextResponse.json({ status: 'duplicate' }, { status: 200 })
    }
    console.error(`[api/billing/webhook] 이벤트 처리 실패(webhookId=${webhookId}) — 트랜잭션 롤백`, e)
    return NextResponse.json({ error: 'processing failed' }, { status: 500 })
  }

  return NextResponse.json({ status: 'ok' }, { status: 200 })
}
