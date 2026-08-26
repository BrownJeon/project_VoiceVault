/**
 * ExternalApiKey rate limit — home-m4-api `app/ratelimit.py`(분당/일당 버킷)와 동일 사상을
 * 옮기되, Redis가 아니라 MariaDB 카운터로 시작한다(task-007 "MVP는 Redis 없이 MariaDB
 * 카운터로 시작" 지시, `prisma/schema.prisma`의 `ExternalApiUsage` 모델).
 *
 * 두 층으로 분리한다(task-007 "rate limit 카운터 로직을 mock 기반으로 검증" 요구를 만족하기
 * 위함 — DB 접근 없는 순수 함수만 직접 단위 테스트한다):
 * 1) 버킷 키 계산 + 임계값 판정(`minuteWindowKey`/`dayWindowKey`/`decideRateLimit`) — 순수 함수.
 * 2) DB 카운터 증가(`incrementCounter`, `checkRateLimit`) — Prisma raw SQL.
 */
import { randomUUID } from 'node:crypto'
import { prisma } from '@/lib/db'

export type WindowType = 'MIN' | 'DAY'

/** UTC 기준 "yyyyMMddHHmm" — home-m4-api `now.strftime("%Y%m%d%H%M")`와 동일 형식. */
export function minuteWindowKey(now: Date): string {
  const y = now.getUTCFullYear().toString().padStart(4, '0')
  const mo = (now.getUTCMonth() + 1).toString().padStart(2, '0')
  const d = now.getUTCDate().toString().padStart(2, '0')
  const h = now.getUTCHours().toString().padStart(2, '0')
  const mi = now.getUTCMinutes().toString().padStart(2, '0')
  return `${y}${mo}${d}${h}${mi}`
}

/** UTC 기준 "yyyyMMdd". */
export function dayWindowKey(now: Date): string {
  return minuteWindowKey(now).slice(0, 8)
}

export interface RateLimitDecision {
  allowed: boolean
  /** 차단 시 재시도까지 남은 초(허용 시 0). */
  retryAfterSec: number
}

/**
 * home-m4-api `check_rate_limit()`의 임계값 판정 로직 그대로(분당 우선 체크 → 일당 체크).
 * `minuteCount`/`dayCount`는 "이번 요청까지 포함해 증가된 이후" 값이어야 한다(increment-then-check).
 */
export function decideRateLimit(minuteCount: number, dayCount: number, rpm: number, rpd: number, now: Date): RateLimitDecision {
  if (minuteCount > rpm) {
    return { allowed: false, retryAfterSec: 60 - now.getUTCSeconds() }
  }
  if (dayCount > rpd) {
    const elapsedSec = now.getUTCHours() * 3600 + now.getUTCMinutes() * 60 + now.getUTCSeconds()
    return { allowed: false, retryAfterSec: 24 * 3600 - elapsedSec }
  }
  return { allowed: true, retryAfterSec: 0 }
}

/**
 * `(apiKeyId, windowType, windowKey)` 행을 원자적으로 증가시키고 증가 후 값을 반환한다.
 *
 * MariaDB에 Redis의 `INCR`에 해당하는 원자적 카운터 반환 명령이 없어(`INSERT ... ON
 * DUPLICATE KEY UPDATE`만으로는 갱신된 값을 직접 돌려받지 못함), "카운터 값을
 * `LAST_INSERT_ID(expr)`로 세션에 실어 보내고 같은 커넥션에서 `SELECT LAST_INSERT_ID()`로
 * 회수"하는 MySQL/MariaDB 매뉴얼의 표준 원자적 카운터 트릭을 쓴다. `prisma.$transaction`의
 * interactive transaction은 콜백 전체를 단일 커넥션에 고정하므로(Prisma 문서 보장)
 * `LAST_INSERT_ID()`가 세션 스코프여도 안전하게 같은 값을 읽는다. 신규 행(INSERT 분기)도
 * `LAST_INSERT_ID(1)`로 명시해야 세션 값이 채워진다 — AUTO_INCREMENT 컬럼이 아니라서 INSERT
 * 만으로는 자동으로 세팅되지 않는다.
 */
async function incrementCounter(apiKeyId: string, windowType: WindowType, windowKey: string): Promise<number> {
  return prisma.$transaction(async (tx) => {
    await tx.$executeRaw`
      INSERT INTO \`ExternalApiUsage\` (id, apiKeyId, windowType, windowKey, count, updatedAt)
      VALUES (${randomUUID()}, ${apiKeyId}, ${windowType}, ${windowKey}, LAST_INSERT_ID(1), NOW())
      ON DUPLICATE KEY UPDATE count = LAST_INSERT_ID(count + 1), updatedAt = NOW()
    `
    const rows = await tx.$queryRaw<{ n: bigint | number | null }[]>`SELECT LAST_INSERT_ID() AS n`
    return Number(rows[0]?.n ?? 0)
  })
}

/** `apiKeyId`의 분당/일당 카운터를 증가시키고 rpm/rpd 기준으로 허용 여부를 판정한다.
 *  두 카운터 모두 결과와 무관하게 항상 증가한다(home-m4-api와 동일 — 분당 초과로 막힌
 *  요청도 일당 카운트에는 반영). */
export async function checkRateLimit(apiKeyId: string, rpm: number, rpd: number, now: Date = new Date()): Promise<RateLimitDecision> {
  const minuteCount = await incrementCounter(apiKeyId, 'MIN', minuteWindowKey(now))
  const dayCount = await incrementCounter(apiKeyId, 'DAY', dayWindowKey(now))
  return decideRateLimit(minuteCount, dayCount, rpm, rpd, now)
}
