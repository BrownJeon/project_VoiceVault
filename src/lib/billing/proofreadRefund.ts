/**
 * 교정(task-038) 실패 환불 판정 — **러너와 고아 정리가 공유하는 단일 헬퍼**.
 *
 * ## 왜 헬퍼 하나여야 하는가
 *
 * 사용자가 확정한 규칙은 "부분 실패도 전액 환불. 단 **연속 3회 환불 후에는 더 이상 환불하지
 * 않는다**"다. 이 상한을 러너와 고아 정리가 각자 구현하면 **고아 경로로만 상한이 새어나간다** —
 * 무한 재시도로 M4를 점유하며 토큰을 되돌려받는 경로가 정확히 그렇게 열린다. `refundReasonFor`
 * 단일 출처(`usageMeter.ts`)와 `orphanRefund.ts`(task-032)가 같은 이유로 태어났고, 이 파일은
 * 그 계열의 세 번째다.
 *
 * `billing/`에 둔 이유도 `orphanRefund.ts`와 같다: 호출부가 이미 전부 `usageMeter`/`tokenLedger`를
 * import하므로 새 의존 간선이 생기지 않고, 반대 방향(`recordings/`에 두기)은 러너가
 * `whisper/pipeline`의 `node:child_process`를 전이로 끌어오게 만든다.
 *
 * ## 반드시 `withTokenLedgerLock`이 연 트랜잭션의 `tx`로 호출한다
 *
 * 카운트·환불·`refundedAt` 기록이 **한 잠금 구간 안**에 있어야 동시 실행 시 상한이 새지 않는다.
 * 그래서 이 함수는 `refundCharge`(자기 안에서 다시 `withTokenLedgerLock`을 여는 함수)를 쓰지
 * 않고 `appendLedgerEntry`를 직접 부른다 — 그쪽을 쓰면 중첩 트랜잭션이 되어 원자성이 깨진다.
 */
import type { Prisma } from '@prisma/client'
import { appendLedgerEntry } from './tokenLedger'
import { alreadyRefunded, resolveRefundPlan } from './orphanRefund'
import {
  COST_TABLE,
  orphanRefundReasonsFor,
  refundReasonFor,
  type ChargeSuccess,
  type RefundReasonKind,
} from './usageMeter'

/** 사용자 확정값. *마지막 무결함 DONE 이후* 환불된 job이 이만큼 쌓이면 다음부터는 환불하지 않는다. */
export const PROOFREAD_REFUND_LIMIT = 3

/** 상한에 걸려 환불하지 않았을 때 `errorMessage`에 덧붙이는 고지. **조용히 넘어가지 않는다** —
 *  돈이 돌아오지 않은 이유를 사용자가 알아야 한다(계획서 §4). */
export const PROOFREAD_REFUND_CAPPED_NOTICE = `반복 실패(${PROOFREAD_REFUND_LIMIT}회)로 이번 요청은 환불되지 않았습니다.`

/** 환불이 **실제로 실행된 경우에만** 덧붙이는 문장. OWNER/SUBSCRIPTION에 붙이면 차감이 없었거나
 *  원장 무관인데 "환불되었습니다"라고 말하는 거짓말이 된다(`orphanAnalysisRefundSuffix` 관례). */
export function proofreadRefundSuffix(cost: number): string {
  return `차감된 토큰 ${cost} VVT는 환불되었습니다.`
}

export interface JudgeProofreadRefundInput {
  userId: string
  recordingId: string
  /** 상관키 — `ProofreadJob.id`. */
  jobId: string
  /** 환불액 재구성용(`COST_TABLE.LLM_PROOFREAD(totalBatches)`). `charge`가 있으면 쓰지 않는다. */
  totalBatches: number
  /** 러너는 `'LLM_FAILED'`, 고아 정리는 `'ORPHAN_PROOFREAD'`. */
  reasonKind: Extract<RefundReasonKind, 'LLM_FAILED' | 'ORPHAN_PROOFREAD'>
  /**
   * 러너만 갖고 있는 **정확한** 차감 결과. 고아 정리 시점에는 메모리와 함께 사라졌으므로
   * 없이 호출하고, 그때는 plan을 다시 판정하고 cost를 결정적으로 재구성한다
   * (`orphanRefund.resolveRefundPlan` docstring의 잔존 오차 설명이 그대로 적용된다).
   */
  charge?: ChargeSuccess
}

export type ProofreadRefundOutcome =
  | { kind: 'refunded'; cost: number }
  /** 상한 소진 — 환불하지 않았고, 호출부가 `PROOFREAD_REFUND_CAPPED_NOTICE`를 고지해야 한다. */
  | { kind: 'capped'; refundedCount: number }
  | { kind: 'skipped'; reason: 'NOT_TOKEN_PLAN' | 'ALREADY_REFUNDED' }

/**
 * *마지막 무결함 DONE 이후* 환불된 job 수를 센다.
 *
 * "무결함 DONE" = `status:'DONE' && failedBatches === 0`. 성공하면 카운터가 리셋된다는 규칙이
 * 곧 이 쿼리다 — 별도 카운터 컬럼을 두지 않는 이유는 그 컬럼이 곧 두 번째 진실원천이 되고,
 * 이미 있는 두 값(`status`/`failedBatches`)에서 같은 답이 나오기 때문이다.
 *
 * 현재 job 자신은 아직 `refundedAt`이 null이라 자연히 제외된다.
 */
async function countRefundsSinceLastCleanDone(
  tx: Prisma.TransactionClient,
  recordingId: string,
  jobId: string,
): Promise<number> {
  const lastClean = await tx.proofreadJob.findFirst({
    where: { recordingId, status: 'DONE', failedBatches: 0 },
    orderBy: { createdAt: 'desc' },
    select: { createdAt: true },
  })
  return tx.proofreadJob.count({
    where: {
      recordingId,
      id: { not: jobId },
      refundedAt: { not: null },
      ...(lastClean ? { createdAt: { gt: lastClean.createdAt } } : {}),
    },
  })
}

/**
 * 환불 여부를 판정하고, 환불하는 경우 원장 기록과 `ProofreadJob.refundedAt`을 **같은 트랜잭션
 * 안에서** 남긴다.
 *
 * 순서가 중요하다: ① plan 확인 → ② **이미 환불됐는지**(상관키) → ③ 상한. ②를 ③보다 먼저 두는
 * 이유는 멱등성이 상한보다 우선이어야 하기 때문이다 — 같은 job에 대한 재실행이 "상한 1회 소진"
 * 으로 잘못 계산되면 안 된다.
 */
export async function judgeAndRefundProofread(
  tx: Prisma.TransactionClient,
  input: JudgeProofreadRefundInput,
): Promise<ProofreadRefundOutcome> {
  const plan = input.charge ? input.charge.plan : await resolveRefundPlan(tx, input.userId)
  const cost = input.charge ? input.charge.cost : COST_TABLE.LLM_PROOFREAD(input.totalBatches)
  if (plan !== 'TOKEN' || cost <= 0) return { kind: 'skipped', reason: 'NOT_TOKEN_PLAN' }

  if (await alreadyRefunded(tx, input.userId, orphanRefundReasonsFor('PROOFREAD', input.jobId))) {
    return { kind: 'skipped', reason: 'ALREADY_REFUNDED' }
  }

  const refundedCount = await countRefundsSinceLastCleanDone(tx, input.recordingId, input.jobId)
  if (refundedCount >= PROOFREAD_REFUND_LIMIT) return { kind: 'capped', refundedCount }

  await appendLedgerEntry(tx, input.userId, cost, refundReasonFor(input.reasonKind, input.jobId))
  await tx.proofreadJob.update({ where: { id: input.jobId }, data: { refundedAt: new Date() } })
  return { kind: 'refunded', cost }
}
