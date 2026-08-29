/**
 * `Subscription` 상태전이 — task-010 analyst 산출물3 상태표 그대로 구현.
 * "전이는 웹훅 처리기 + usageMeter의 lazy 판정 두 곳에서만"(analyst) — 이 파일이 그 두
 * 경로가 공유하는 단일 진실원천이다(웹훅의 명시적 전이 함수와 usageMeter의 lazy 판정
 * 함수가 서로 다른 GRACE_DAYS/쿼터 값을 들고 있으면 어긋날 수 있다).
 *
 * 불법 전이(예: CANCELED 상태에 SUB_RENEWAL Paid 수신)는 여기서 예외를 던지지 않고
 * `{ applied: false, reason }`을 반환한다 — 호출부(`/api/billing/webhook`)가 이를
 * `BillingEvent.status = 'IGNORED'` + `errorMessage`로 기록한다(analyst 규칙 그대로).
 */
import { prisma } from '@/lib/db'
import type { Subscription } from '@prisma/client'
import type { PrismaOrTx } from './tokenLedger'

export type SubscriptionState = 'NONE' | 'ACTIVE' | 'PAST_DUE' | 'CANCELED'

/** null = 활성 기간 내 무제한, 숫자 = 월 쿼터(VVT). analyst 산출물2 초안값(참고용 — 실 가격/
 *  쿼터 확정은 사용자 몫). `usageMeter.checkAndCharge`의 SUBSCRIPTION 분기가 참조하는
 *  유일한 진실원천 — 실제 판매가 확정 시 이 표만 바꾸면 된다. */
export const PLAN_QUOTAS: Record<string, number | null> = {
  SUB_BASIC: 600,
  SUB_PRO: 1500,
}

/** PAST_DUE 유예 기간(일) — analyst 산출물3 상태표 "graceUntil = +7일". */
export const GRACE_DAYS = 7

function addDays(from: Date, days: number): Date {
  return new Date(from.getTime() + days * 24 * 60 * 60 * 1000)
}

function addOneMonth(from: Date): Date {
  const next = new Date(from)
  next.setMonth(next.getMonth() + 1)
  return next
}

/** 갱신 실패 시점 기준 유예 종료 시각. */
export function computeGraceUntil(from: Date = new Date()): Date {
  return addDays(from, GRACE_DAYS)
}

/**
 * 이번 결제 주기의 시작 시각 — 쿼터 합산 집계의 시작 경계(산출물4 의사코드 `periodStart(sub)`).
 * `currentPeriodEnd`에서 1개월을 빼 근사한다 — 갱신 시각을 별도 컬럼으로 기록하지 않으므로
 * "갱신 주기는 정확히 1개월"이라는 전제를 깔고 있다(v1 근사치, Reviewer가 인지해야 할 지점).
 */
export function periodStart(sub: Pick<Subscription, 'currentPeriodEnd'>, now: Date = new Date()): Date {
  const end = sub.currentPeriodEnd ?? now
  const start = new Date(end)
  start.setMonth(start.getMonth() - 1)
  return start
}

/** lazy 전이가 발생했을 때 `Subscription` 행에 반영해야 하는 변경분. */
export interface EffectiveStateTransition {
  status: 'PAST_DUE' | 'CANCELED'
  graceUntil: Date | null
}

export interface EffectiveStateResolution {
  state: SubscriptionState
  /** 저장된 status가 이미 실효 상태와 같으면 null(= DB 쓰기 없음). */
  transition: EffectiveStateTransition | null
}

/**
 * 실효 상태 **판정만** 하는 순수 함수 — DB를 읽지도 쓰지도 않는다(task-023 라운드 D §2-3).
 *
 * 이 파일 상단 계약이 "상태 전이는 웹훅 처리기 + usageMeter 두 곳에서만"이라고 못박고
 * 있는데, `/profile` **조회**가 `resolveEffectiveState`를 부르면 그 조회 한 번이 세 번째
 * 전이 지점이 된다(GET이 상태를 바꾸는 것 자체도 나쁘다). 그래서 판정과 쓰기를 갈라,
 * 화면은 이 함수만 쓰고 쓰기는 `resolveEffectiveState`에 그대로 남긴다.
 *
 * **동작 불변이 이 추출의 전제다** — `resolveEffectiveState`는 아래에서 이 함수의
 * `transition`을 그대로 `update`의 `data`로 넘기므로, 이전 구현이 하던 update 호출
 * (인자 포함)과 완전히 동일하다(기존 테스트가 그 인자를 정확히 단언한다).
 */
export function computeEffectiveStateWithTransition(
  sub: Subscription | null,
  now: Date = new Date(),
): EffectiveStateResolution {
  if (!sub) return { state: 'NONE', transition: null }

  if (sub.status === 'ACTIVE') {
    if (!sub.currentPeriodEnd || now <= sub.currentPeriodEnd) return { state: 'ACTIVE', transition: null }

    // 기간이 지났는데 아직 갱신 웹훅이 반영되지 않은 상태 — lazy 전이 트리거.
    if (sub.cancelAtPeriodEnd) {
      return { state: 'CANCELED', transition: { status: 'CANCELED', graceUntil: null } }
    }
    const graceUntil = computeGraceUntil(sub.currentPeriodEnd)
    if (now > graceUntil) {
      return { state: 'CANCELED', transition: { status: 'CANCELED', graceUntil: null } }
    }
    return { state: 'PAST_DUE', transition: { status: 'PAST_DUE', graceUntil } }
  }

  if (sub.status === 'PAST_DUE') {
    if (sub.graceUntil && now > sub.graceUntil) {
      return { state: 'CANCELED', transition: { status: 'CANCELED', graceUntil: null } }
    }
    return { state: 'PAST_DUE', transition: null }
  }

  // NONE | CANCELED — 그대로(둘 다 usageMeter 입장에선 "비활성"으로 동일 취급되지만 값 자체는 보존).
  return { state: sub.status === 'CANCELED' ? 'CANCELED' : 'NONE', transition: null }
}

/** 위 함수의 상태만 필요한 호출부(읽기 전용 화면)용 얇은 래퍼. */
export function computeEffectiveState(sub: Subscription | null, now: Date = new Date()): SubscriptionState {
  return computeEffectiveStateWithTransition(sub, now).state
}

/**
 * 저장된 status에 lazy 전이를 반영한 "실효 상태"를 계산한다(산출물4 의사코드
 * `effectiveState`). 전이가 발생하면 DB도 함께 갱신한다 — 호출부(usageMeter)는 반환된
 * 상태만 보고 판정하면 된다. 락 없이 호출된다(analyst "쿼터는 soft limit — 감수" 승인
 * 사항, 산출물4 참조 — 동시 요청이 경계에서 겹치면 이 갱신도 살짝 늦게 반영될 수 있지만
 * 보호 장치이지 과금이 아니므로 v1은 그대로 둔다).
 *
 * **이 함수는 쓰기를 하므로 "전이 지점"이다.** 상태만 알고 싶은 읽기 경로는 반드시
 * `computeEffectiveState`를 쓸 것.
 */
export async function resolveEffectiveState(
  sub: Subscription | null,
  now: Date = new Date(),
  client: PrismaOrTx = prisma,
): Promise<SubscriptionState> {
  const { state, transition } = computeEffectiveStateWithTransition(sub, now)
  if (sub && transition) {
    await client.subscription.update({ where: { id: sub.id }, data: transition })
  }
  return state
}

export type TransitionResult = { applied: true; sub: Subscription } | { applied: false; reason: string }

/**
 * `Transaction.Paid` 웹훅 반영 — analyst 상태표 "NONE/CANCELED → SUB_INIT → ACTIVE",
 * "ACTIVE/PAST_DUE → SUB_RENEWAL → ACTIVE". 웹훅 트랜잭션의 `tx`로 호출해야 한다(호출부
 * `/api/billing/webhook`이 `BillingEvent` 기록과 한 트랜잭션으로 묶는다).
 */
export async function applyPaidEvent(
  tx: PrismaOrTx,
  params: { userId: string; kind: 'SUB_INIT' | 'SUB_RENEWAL'; planCode: string; now?: Date },
): Promise<TransitionResult> {
  const { userId, kind, planCode, now = new Date() } = params
  const sub = await tx.subscription.findUnique({ where: { userId } })
  const status = sub?.status ?? 'NONE'

  if (kind === 'SUB_INIT') {
    if (status !== 'NONE' && status !== 'CANCELED') {
      return { applied: false, reason: `SUB_INIT은 NONE/CANCELED 상태에서만 허용됩니다(현재 ${status})` }
    }
    const updated = await tx.subscription.upsert({
      where: { userId },
      update: {
        status: 'ACTIVE',
        planCode,
        currentPeriodEnd: addOneMonth(now),
        cancelAtPeriodEnd: false,
        graceUntil: null,
      },
      create: { userId, status: 'ACTIVE', planCode, currentPeriodEnd: addOneMonth(now) },
    })
    return { applied: true, sub: updated }
  }

  // SUB_RENEWAL
  if (status !== 'ACTIVE' && status !== 'PAST_DUE') {
    return { applied: false, reason: `SUB_RENEWAL은 ACTIVE/PAST_DUE 상태에서만 허용됩니다(현재 ${status})` }
  }
  // sub는 위 status 체크를 통과했으므로 반드시 존재.
  const base = sub!.currentPeriodEnd && sub!.currentPeriodEnd > now ? sub!.currentPeriodEnd : now
  const updated = await tx.subscription.update({
    where: { userId },
    data: { status: 'ACTIVE', currentPeriodEnd: addOneMonth(base), graceUntil: null },
  })
  return { applied: true, sub: updated }
}

/**
 * `Transaction.Failed` 웹훅 반영(갱신 실패) — analyst 상태표 "ACTIVE → 갱신실패 → PAST_DUE".
 * SUB_INIT 결제 실패(구독이 아직 생성된 적 없음)는 여기 대상이 아니다 — 호출부가 order.kind로
 * 구분해 SUB_RENEWAL 실패일 때만 이 함수를 부른다.
 */
export async function applyPaymentFailedEvent(
  tx: PrismaOrTx,
  userId: string,
  now: Date = new Date(),
): Promise<TransitionResult> {
  const sub = await tx.subscription.findUnique({ where: { userId } })
  if (!sub || sub.status !== 'ACTIVE') {
    return { applied: false, reason: `갱신 실패 처리는 ACTIVE 상태에서만 허용됩니다(현재 ${sub?.status ?? 'NONE'})` }
  }
  const updated = await tx.subscription.update({
    where: { userId },
    data: { status: 'PAST_DUE', graceUntil: computeGraceUntil(now) },
  })
  return { applied: true, sub: updated }
}

/**
 * `BillingKey.Deleted` 웹훅 반영 — analyst 상태표 "any → BillingKey.Deleted → 상태유지,
 * billingKeyRef=null". 구독이 아예 없으면(첫 결제 전) 처리할 대상이 없어 IGNORED.
 *
 * ⚠️ **현재 웹훅 디스패처(`/api/billing/webhook/route.ts`)는 이 함수를 호출하지 않는다** —
 * REV-010(Reviewer) 대응으로 `BillingKey.*` 이벤트에서 `userId`를 안전하게 역매핑할 방법이
 * 없다고 밝혀져(포트원 V2 웹훅에 그런 필드가 없음) 그 경로 자체를 no-op으로 되돌렸다. 이
 * 함수는 로직 자체는 유효하므로 미래에 매핑 계층(예: 발급요청 시 PaymentOrder.id를 커스텀
 * 데이터로 실어보내는 방식)이 만들어지면 그대로 재사용할 수 있게 남겨 둔다(route.ts의 TODO
 * 주석 참고).
 */
export async function applyBillingKeyDeleted(tx: PrismaOrTx, userId: string): Promise<TransitionResult> {
  const sub = await tx.subscription.findUnique({ where: { userId } })
  if (!sub) return { applied: false, reason: '구독이 존재하지 않아 billingKeyRef를 지울 대상이 없습니다' }
  const updated = await tx.subscription.update({ where: { userId }, data: { billingKeyRef: null } })
  return { applied: true, sub: updated }
}

/** 사용자 해지 신청(analyst 상태표 "ACTIVE → 사용자 해지 신청 → ACTIVE(cancelAtPeriodEnd=true)").
 *  이번 라운드에는 이를 호출하는 API 라우트가 없다(결제 UI는 Phase 10) — 상태전이표 구현
 *  범위에 포함되어 있어 함수만 준비해 둔다. */
export async function requestCancelAtPeriodEnd(tx: PrismaOrTx, userId: string): Promise<TransitionResult> {
  const sub = await tx.subscription.findUnique({ where: { userId } })
  if (!sub || sub.status !== 'ACTIVE') {
    return { applied: false, reason: `해지 신청은 ACTIVE 상태에서만 허용됩니다(현재 ${sub?.status ?? 'NONE'})` }
  }
  const updated = await tx.subscription.update({ where: { userId }, data: { cancelAtPeriodEnd: true } })
  return { applied: true, sub: updated }
}
