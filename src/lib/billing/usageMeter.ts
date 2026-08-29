/**
 * 사용량 과금 판정 — task-010 analyst 산출물4 의사코드 그대로. `checkAndCharge`가 이
 * 프로젝트에서 STT/LLM/ASK 액션을 실행하기 **전에** 반드시 거쳐야 하는 유일한 게이트다
 * (업로드 route/analyze route/ask messages route 3곳 + 향후 mindmap/recommend/share
 * AI 포맷팅 라우트도 같은 헬퍼를 재사용).
 *
 * ## COST_TABLE — 유일한 진실원천
 *
 * analyst 산출물1 표를 그대로 상수화했다. quantity → cost 함수형으로 정의해 두는 이유는
 * analyst 메모 그대로: home-m4-api `/v1/chat` 응답에 usage(토큰 수)가 없어 v1은 요청당
 * 고정가(+STT만 분당 종량)를 쓰지만, 나중에 usage가 노출되면 이 함수만 바꾸면 되게 하려는
 * 것이다.
 */
import { prisma } from '@/lib/db'
import { appendLedgerEntry, getTokenBalance, refundTokens, withTokenLedgerLock } from './tokenLedger'
import { PLAN_QUOTAS, periodStart, resolveEffectiveState } from './subscription'

export type MeterAction = 'STT' | 'LLM_ANALYZE' | 'LLM_MINDMAP' | 'LLM_RECOMMEND' | 'LLM_SHARE_FORMAT' | 'ASK'

type UsageEventType = 'STT' | 'LLM' | 'ASK'

function typeOf(action: MeterAction): UsageEventType {
  if (action === 'STT') return 'STT'
  if (action === 'ASK') return 'ASK'
  return 'LLM'
}

/**
 * VVT 소비표(analyst 산출물1). STT는 `quantity`를 "분"으로 받아 `ceil` 후 최소 1을 보장한다
 * (durationSec/60을 소수로 넘겨도 안전). 나머지는 "요청 1회" 고정가이므로 `quantity`(기본 1)에
 * 비례한다 — 미래에 한 호출에서 여러 건을 한꺼번에 청구할 일이 생기면 그대로 확장된다.
 */
export const COST_TABLE: Record<MeterAction, (quantity: number) => number> = {
  STT: (minutes) => Math.max(1, Math.ceil(minutes)),
  LLM_ANALYZE: (quantity) => 2 * quantity,
  LLM_MINDMAP: (quantity) => 2 * quantity,
  LLM_RECOMMEND: (quantity) => 1 * quantity,
  LLM_SHARE_FORMAT: (quantity) => 1 * quantity,
  ASK: (quantity) => 1 * quantity,
}

export type ChargeErrorCode = 'INSUFFICIENT_TOKENS' | 'SUBSCRIPTION_INACTIVE' | 'SUBSCRIPTION_QUOTA_EXCEEDED'

export interface ChargeDeniedBody {
  error: ChargeErrorCode
  message: string
  required?: number
  balance?: number
  quota?: number
  used?: number
  billingUrl: string
}

export interface ChargeSuccess {
  allowed: true
  /** 이 충전이 어느 경로로 통과했는지 — 실패 시 환불 여부를 결정하는 데 쓰인다
   *  (`refundCharge` 참고. OWNER/SUBSCRIPTION은 원장에 손대지 않으므로 환불도 no-op). */
  plan: 'OWNER' | 'SUBSCRIPTION' | 'TOKEN'
  action: MeterAction
  cost: number
  usageEventId: string
}

export interface ChargeDenied {
  allowed: false
  status: 402
  body: ChargeDeniedBody
}

export type ChargeResult = ChargeSuccess | ChargeDenied

/**
 * 402 응답이 사용자를 보낼 화면. task-023 라운드 D §2-4 — 이전 값 `/billing`은 **존재한 적
 * 없는 페이지**라, MEMBER가 잔액 부족·구독 만료로 402를 받으면 죽은 URL로 안내됐다.
 * 이 라운드가 결제 표기의 실체로 `/profile`을 만들었으므로 그쪽을 가리킨다.
 */
const BILLING_URL = '/profile'

function deny(body: Omit<ChargeDeniedBody, 'billingUrl'>): ChargeDenied {
  return { allowed: false, status: 402, body: { ...body, billingUrl: BILLING_URL } }
}

/**
 * 액션 실행 전 반드시 호출한다. 반환값이 `allowed: false`면 호출부는 액션을 실행하지 말고
 * `NextResponse.json(result.body, { status: result.status })`를 그대로 응답해야 한다
 * (analyst "402 응답 계약").
 *
 * - OWNER: 무조건 통과, UsageEvent만 costTokens=0으로 기록(운영 통계용).
 * - plan=SUBSCRIPTION: 기간 활성(+PAST_DUE 유예 중 포함) + 쿼터(설정된 경우) 확인. 원장
 *   차감 없음 — 쿼터 합산은 **락 없이** 수행한다(soft limit, analyst 스펙 승인 사항 —
 *   `subscription.ts`의 `resolveEffectiveState` 주석 및 산출물4 "⚠️ 쿼터 합산은 잠금 없이
 *   수행" 참고. Reviewer가 이 트레이드오프를 판단할 수 있도록 링크만 남긴다).
 * - TOKEN(및 plan 미선택): 잔액은 hard limit이므로 `withTokenLedgerLock`으로 User 행을
 *   FOR UPDATE 잠가 TOCTOU를 차단한 뒤 잔액 확인 → 차감 → UsageEvent 기록을 한 트랜잭션에서
 *   수행한다.
 */
export async function checkAndCharge(userId: string, action: MeterAction, quantity = 1): Promise<ChargeResult> {
  const user = await prisma.user.findUnique({ where: { id: userId }, select: { role: true, plan: true } })
  if (!user) throw new Error(`checkAndCharge: user not found (${userId})`)

  // ① OWNER — 무조건 통과.
  if (user.role === 'OWNER') {
    const usageEvent = await prisma.usageEvent.create({
      data: { userId, type: typeOf(action), quantity, costTokens: 0 },
    })
    return { allowed: true, plan: 'OWNER', action, cost: 0, usageEventId: usageEvent.id }
  }

  const cost = COST_TABLE[action](quantity)

  // ② SUBSCRIPTION
  if (user.plan === 'SUBSCRIPTION') {
    const sub = await prisma.subscription.findUnique({ where: { userId } })
    const state = await resolveEffectiveState(sub, new Date())
    if (state !== 'ACTIVE' && state !== 'PAST_DUE') {
      return deny({ error: 'SUBSCRIPTION_INACTIVE', message: '구독이 활성 상태가 아닙니다.' })
    }

    const quota = sub?.planCode ? PLAN_QUOTAS[sub.planCode] : undefined
    if (quota != null && sub) {
      const agg = await prisma.usageEvent.aggregate({
        _sum: { costTokens: true },
        where: { userId, createdAt: { gte: periodStart(sub) } },
      })
      const used = agg._sum.costTokens ?? 0
      if (used + cost > quota) {
        return deny({
          error: 'SUBSCRIPTION_QUOTA_EXCEEDED',
          message: '이번 결제 주기의 사용량 한도를 초과했습니다.',
          quota,
          used,
        })
      }
    }

    const usageEvent = await prisma.usageEvent.create({
      data: { userId, type: typeOf(action), quantity, costTokens: cost },
    })
    return { allowed: true, plan: 'SUBSCRIPTION', action, cost, usageEventId: usageEvent.id }
  }

  // ③ TOKEN 및 plan 미선택(웰컴 VVT 소진형) — 동일 판정. 잔액은 hard limit → 반드시 직렬화.
  return withTokenLedgerLock(userId, async (tx) => {
    const balance = await getTokenBalance(userId, tx)
    if (balance < cost) {
      return deny({
        error: 'INSUFFICIENT_TOKENS',
        message: `토큰 잔액이 부족합니다. (필요 ${cost} VVT, 잔액 ${balance} VVT)`,
        required: cost,
        balance,
      })
    }
    await appendLedgerEntry(tx, userId, -cost, action)
    const usageEvent = await tx.usageEvent.create({
      data: { userId, type: typeOf(action), quantity, costTokens: cost },
    })
    return { allowed: true, plan: 'TOKEN', action, cost, usageEventId: usageEvent.id }
  })
}

/**
 * 선차감 후 액션이 실패했을 때 호출하는 보상 환불(analyst "선차감 + 실패 시 자동 환불").
 * `plan: 'TOKEN'`일 때만 실제로 원장에 되돌려준다 — OWNER는 애초에 costTokens=0이라
 * 되돌릴 게 없고, SUBSCRIPTION은 원장을 건드리지 않는 쿼터 방식이라 마찬가지로 no-op이다
 * (SUBSCRIPTION 실패 요청이 쿼터를 소진한 채 남는 것에 대해서는 analyst 스펙에 명시가
 * 없어 이번 라운드는 손대지 않는다 — Developer 진행 기록에 별도로 남김).
 */
export async function refundCharge(userId: string, charge: ChargeSuccess, reason: string): Promise<void> {
  if (charge.plan !== 'TOKEN' || charge.cost <= 0) return
  await refundTokens(userId, charge.cost, reason)
}
