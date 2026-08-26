/**
 * `TokenLedgerEntry`(VVT 원장) 헬퍼 — 잔액 조회 + 항목 생성(충전/차감/환불).
 * task-010 analyst 산출물4 의사코드 그대로.
 *
 * ## 왜 `client: PrismaOrTx` 파라미터를 받는가
 *
 * `usageMeter.checkAndCharge`의 TOKEN 경로는 "User 행 FOR UPDATE" 잠금이 걸린
 * `prisma.$transaction` 콜백 **안에서** 잔액을 읽고 차감 항목을 만들어야 TOCTOU를 막을 수
 * 있다(산출물4 "TOCTOU 차단 앵커" 주석). 이 파일의 함수는 그 트랜잭션 클라이언트(`tx`)를
 * 그대로 받아 같은 트랜잭션 안에서 실행되도록 설계했다 — 기본값은 전역 `prisma`(잠금이
 * 필요 없는 단순 잔액 조회 등 편의상 생략 가능한 자리에서만 기본값을 쓴다).
 */
import { prisma } from '@/lib/db'
import type { Prisma, PrismaClient } from '@prisma/client'

export type PrismaOrTx = PrismaClient | Prisma.TransactionClient

/** 사용자의 현재 VVT 잔액 — 가장 최근 원장 항목의 `balanceAfter`(없으면 0). */
export async function getTokenBalance(userId: string, client: PrismaOrTx = prisma): Promise<number> {
  const last = await client.tokenLedgerEntry.findFirst({
    where: { userId },
    orderBy: [{ createdAt: 'desc' }, { id: 'desc' }], // 동시각 tiebreak(산출물4 의사코드 그대로)
  })
  return last?.balanceAfter ?? 0
}

/**
 * 원장 항목 하나를 추가한다. `delta`가 양수면 충전/환불, 음수면 차감. **잔액 부족 검사는
 * 하지 않는다** — 그 책임은 호출부(`usageMeter.checkAndCharge`)가 `withTokenLedgerLock`
 * 안에서 미리 수행한다. 이 함수를 잠금 없이 호출해도 안전한 경우는 잔액이 음수가 될 수
 * 없는 순수 충전(웹훅의 `TOKEN_PURCHASE`처럼 자체 트랜잭션 안에서 원장을 한 번만 쓰는
 * 경로)뿐이다 — 차감·환불 목적이라면 반드시 `withTokenLedgerLock`이 제공하는 `tx`로
 * 호출해야 한다.
 */
export async function appendLedgerEntry(
  client: PrismaOrTx,
  userId: string,
  delta: number,
  reason: string,
): Promise<{ id: string; balanceAfter: number }> {
  const balance = await getTokenBalance(userId, client)
  const balanceAfter = balance + delta
  const entry = await client.tokenLedgerEntry.create({ data: { userId, delta, reason, balanceAfter } })
  return { id: entry.id, balanceAfter: entry.balanceAfter }
}

/**
 * 사용자 단위 직렬화 잠금 — 산출물4 의사코드의
 * `SELECT id FROM User WHERE id=${userId} FOR UPDATE`를 `prisma.$transaction` 콜백
 * 맨 앞에서 실행한 뒤 `fn(tx)`를 호출한다. MySQL/InnoDB의 행 잠금은 트랜잭션이 끝날 때
 * (COMMIT/ROLLBACK)까지 유지되므로, 같은 userId에 대한 동시 호출은 이 함수 호출 구간
 * 전체가 실질적으로 직렬화된다 — `usageMeter.checkAndCharge`의 TOKEN 분기와 STT/LLM
 * 실패 환불(`refundTokens`) 양쪽 모두 이 함수를 거친다(Reviewer 감사 포인트: 잔액 읽기와
 * 원장 쓰기가 항상 같은 잠금 구간 안에 있는지).
 */
export async function withTokenLedgerLock<T>(
  userId: string,
  fn: (tx: Prisma.TransactionClient) => Promise<T>,
): Promise<T> {
  return prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT id FROM User WHERE id = ${userId} FOR UPDATE`
    return fn(tx)
  })
}

/**
 * 선차감 후 액션이 실패했을 때의 보상 환불(analyst "차감 시점 원칙 — 선차감 + 실패 시
 * 자동 환불"). `withTokenLedgerLock`을 거치므로 동시 차감과 경합하지 않는다. `amount`는
 * 항상 양수(되돌려줄 VVT 수량)로 받는다 — 부호는 이 함수가 관리한다.
 */
export async function refundTokens(userId: string, amount: number, reason: string): Promise<void> {
  if (amount <= 0) return
  await withTokenLedgerLock(userId, (tx) => appendLedgerEntry(tx, userId, amount, reason))
}
