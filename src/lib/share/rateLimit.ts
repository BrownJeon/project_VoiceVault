/**
 * 공유 발송 빈도 제한 — task-009 "오남용 방지: `ShareLog` 카운트로 사용자당 시간당/일당
 * 발송 건수 제한(Redis 없이 DB 카운트)". `knowledge-api/rateLimit.ts`(ExternalApiKey rate
 * limit)와 같은 사상이지만, 그쪽은 `ExternalApiUsage` 전용 버킷 테이블 + 원자적 증가
 * SQL 트릭을 쓰는 반면 여기는 `ShareLog`가 이미 매 발송 시도마다 한 행씩 쌓이는 로그
 * 테이블이라 **그 로그 자체를 카운터로 재사용**한다(새 버킷 테이블 불필요) — `count()`로
 * 창(window) 안의 행 수를 세는 방식.
 *
 * `count()`→ 조건부 `create()` 사이에는 TOCTOU 레이스가 있다(동시 요청 두 개가 서로의
 * in-flight 행을 못 봄) — `knowledge-sources` POST가 `checkDuplicate`에 `withUserLock`을
 * 두른 것과 동일한 이유로, 호출부(`api/recordings/[id]/share/route.ts`)가
 * `withUserLock('share:'+userId, ...)`으로 "카운트 확인→ShareLog 생성" 구간 전체를
 * 감싸 우회를 막는다(이 모듈 자체는 락을 모른다 — 순수하게 카운트·판정만 담당).
 */
import { prisma } from '@/lib/db'

/** 시간당 상한. Reviewer 확인 필요 — 초기값은 임의 추정치(task-009에 구체적 수치가
 *  없어 developer가 보수적으로 정함). 운영 중 조정 대상. */
export const SHARE_HOURLY_LIMIT = 10
/** 일당 상한. */
export const SHARE_DAILY_LIMIT = 30

export interface ShareRateLimitDecision {
  allowed: boolean
  /** 차단 시 안내용 — 'HOUR' | 'DAY' 중 어느 창에 걸렸는지. 허용 시 null. */
  blockedBy: 'HOUR' | 'DAY' | null
}

/** 순수 판정 함수(DB 접근 없음) — `hourCount`/`dayCount`는 "이번 시도 포함 이전" 값
 *  (증가 전 카운트)이어야 한다. `count(...) >= limit`이면 "이번 시도까지 하면 초과"이므로
 *  이번 시도를 막는다. */
export function decideShareRateLimit(hourCount: number, dayCount: number): ShareRateLimitDecision {
  if (hourCount >= SHARE_HOURLY_LIMIT) return { allowed: false, blockedBy: 'HOUR' }
  if (dayCount >= SHARE_DAILY_LIMIT) return { allowed: false, blockedBy: 'DAY' }
  return { allowed: true, blockedBy: null }
}

/** `userId`의 최근 1시간/24시간 `ShareLog` 행 수를 세어 판정한다. 채널·성공 여부와
 *  무관하게 모든 시도(SENT/FAILED/SKIPPED)를 센다 — 실패로 위장한 무제한 재시도를
 *  막기 위함(SKIPPED만 빼면 자격증명 미설정 상태에서도 무제한 시도가 가능해진다). */
export async function checkShareRateLimit(userId: string, now: Date = new Date()): Promise<ShareRateLimitDecision> {
  const hourAgo = new Date(now.getTime() - 60 * 60 * 1000)
  const dayAgo = new Date(now.getTime() - 24 * 60 * 60 * 1000)

  const [hourCount, dayCount] = await Promise.all([
    prisma.shareLog.count({ where: { userId, createdAt: { gte: hourAgo } } }),
    prisma.shareLog.count({ where: { userId, createdAt: { gte: dayAgo } } }),
  ])

  return decideShareRateLimit(hourCount, dayCount)
}
