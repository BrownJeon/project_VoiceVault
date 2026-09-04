/**
 * 고아 마감 시 환불 판정의 공통 부품 — task-025가 `recordings/orphanCleanup.ts` 안에
 * 사설로 두었던 두 함수를, task-032가 Ask 경로에도 같은 3중 방어를 이식하면서 여기로 옮겼다.
 *
 * **왜 복붙하지 않고 옮겼나**: 이 두 함수는 "얼마를 누구에게 되돌려주는가"의 판정이라,
 * 두 벌이 되면 한쪽만 고쳐졌을 때 **예외도 타입 오류도 없이** 환불 금액·중복 판정이
 * 갈린다. 이 프로젝트가 상관키(`usageMeter.ts` "상관키 단일 출처")에서 이미 한 번 세운
 * 원칙 — 짝을 주석이 아니라 구조로 강제한다 — 을 그대로 적용한다.
 *
 * `billing/`에 둔 이유: 호출부(`recordings/orphanCleanup.ts` · `ask/orphanCleanup.ts`)가
 * 이미 전부 `usageMeter`/`tokenLedger`를 import하고 있어 새 의존 간선이 생기지 않고,
 * 반대 방향(`recordings/orphanCleanup`에 두기)은 Ask 라우트가 `whisper/pipeline`의
 * `node:child_process`를 전이로 끌어오게 만든다.
 *
 * 두 함수 모두 **`withTokenLedgerLock`이 연 트랜잭션의 `tx`로 호출해야 한다** — 판정과
 * 원장 쓰기가 같은 잠금 구간 안에 있어야 이중 환불이 구조적으로 막힌다.
 */
import type { Prisma } from '@prisma/client'

export type RefundPlan = 'OWNER' | 'SUBSCRIPTION' | 'TOKEN'

/**
 * 차감 시점의 `ChargeSuccess`는 메모리에만 있었고 프로세스와 함께 사라졌다. 원장에도
 * 상관키가 없어 복원이 불가능한데, `refundCharge`가 **실제로 쓰는 필드는 plan·cost 둘뿐**
 * 이므로(task-025 사양 §1-B) 전체를 복원할 필요가 없다 — plan은 지금 다시 판정하고 cost는
 * 결정적 재구성한다(§3-2). 잔존 오차(차감~정리 사이의 plan/가격 변경)는 사양 §3-4에
 * 명시했고, PG 라운드의 차감 스탬프(§3-5)가 도입되면 전부 사라진다.
 */
export async function resolveRefundPlan(tx: Prisma.TransactionClient, userId: string): Promise<RefundPlan> {
  const user = await tx.user.findUnique({ where: { id: userId }, select: { role: true, plan: true } })
  if (!user) {
    // FK가 `onDelete: Cascade`라 사용자가 사라지면 Recording·Analysis·QaMessage도 함께
    // 사라진다 — 도달 불가 경로다. 그래도 여기서 throw하지 않는 이유: 이 함수의 실패는 곧
    // finalize 전체의 롤백이고, 그러면 task-025가 없애려는 "영구 차단"이 그대로 남는다.
    // 마감은 진행시키고 환불만 보류하되, 조용히 지나가지 않도록 크게 남긴다.
    console.error(`[orphanRefund] user=${userId}를 찾을 수 없어 환불 판정을 건너뛴다(마감은 계속)`)
    return 'OWNER'
  }
  if (user.role === 'OWNER') return 'OWNER'
  return user.plan === 'SUBSCRIPTION' ? 'SUBSCRIPTION' : 'TOKEN'
}

/**
 * 이미 환불된 고아인지 확인한다 — **이중 환불 방지의 2차 게이트**(task-025 사양 §3-3).
 *
 * 왜 필요한가(§1-A): 러너의 실패 경로가 `refundCharge` → `FAILED` 기록 **순서**라, 고아
 * RUNNING에는 두 상태가 공존한다. ⓐ LLM 호출 중 프로세스 사망 → **환불 안 됨** ⓑ 환불은
 * 성공했는데 기록 트랜잭션만 실패(P2028 등 — 이 프로젝트에서 실재한 유형) → **이미 환불됨**.
 * 무조건 환불하면 ⓑ에서 이중 환불이다. 러너가 남긴 상관키가 그 구분을 가능하게 하는 유일한
 * 근거다(스키마를 늘리지 않고 `reason` 자유 문자열에 실었다 — §1-C).
 *
 * 조회 목록을 호출부에서 문자열로 짜지 않고 `orphanRefundReasonsFor`(=쓰는 쪽과 **같은**
 * `refundReasonFor`로 만들어진다)를 거치는 것이 이 방어의 전제다 — 주석이 아니라 구조로
 * 짝을 강제한다(usageMeter.ts "상관키 단일 출처" 절).
 */
export async function alreadyRefunded(
  tx: Prisma.TransactionClient,
  userId: string,
  reasons: string[],
): Promise<boolean> {
  const found = await tx.tokenLedgerEntry.findFirst({ where: { userId, reason: { in: reasons } }, select: { id: true } })
  return found != null
}
