/**
 * POST /api/auth/complete 초대코드 무차별대입 방어 — task-011 [HIGH] 항목2.
 *
 * `src/lib/share/previewRateLimit.ts`와 동일한 인메모리 슬라이딩 윈도우 패턴을 그대로
 * 재사용한다(DB를 쓰지 않는 순수 부수효과 함수, `ecosystem.config.js`가 Next.js를 단일
 * 인스턴스로 기동하는 현재 배포 토폴로지에서만 충분 — 다중 인스턴스로 스케일아웃하면
 * Redis 등 공유 카운터로 교체 필요, previewRateLimit.ts 헤더 주석과 동일 caveat).
 *
 * 이 라우트는 초대코드 검증이 완료되기 **전** 단계이므로 세션 쿠키(userId)가 없다 —
 * StockInvest `signup-request.ts`의 `clientIpKey()` 컨벤션(x-real-ip 우선, 없으면
 * x-forwarded-for의 **마지막** 항목, 둘 다 없으면 단일 `unknown` 버킷)을 그대로 이식해
 * IP 기준으로 키를 만든다. XFF의 *첫* 항목을 쓰면 공격자가 헤더를 조작해 무제한 우회할
 * 수 있어(StockInvest 연혁 1번 폐기 사유) 반드시 리버스 프록시가 마지막에 추가한 항목을
 * 쓴다.
 */

const WINDOW_MS = 60 * 60 * 1000 // 1시간

/** 시간당 상한 — task-011 지시 "예: 5회/시간". */
export const COMPLETE_HOURLY_LIMIT = Number(process.env.AUTH_COMPLETE_HOURLY_LIMIT) || 5

/** 헤더가 없어 IP를 특정할 수 없을 때 쓰는 공용 버킷 키(LAN 내부 직결 등). */
export const UNKNOWN_IP_KEY = 'unknown'

export interface CompleteRateLimitDecision {
  allowed: boolean
}

/**
 * rate limit용 클라이언트 IP 키. 우선순위는 `x-real-ip` → `x-forwarded-for`의 **마지막**
 * 항목(StockInvest 연혁 주석 참고 — 첫 항목을 쓰는 흔한 구현은 공격자가 마음대로 채울 수
 * 있어 제한이 무력해진다).
 */
export function clientIpKey(headers: Headers): string {
  const realIp = headers.get('x-real-ip')
  if (typeof realIp === 'string' && realIp.trim().length > 0) return realIp.trim()

  const xff = headers.get('x-forwarded-for')
  if (typeof xff === 'string') {
    const parts = xff
      .split(',')
      .map((p) => p.trim())
      .filter((p) => p.length > 0)
    if (parts.length > 0) return parts[parts.length - 1]
  }
  return UNKNOWN_IP_KEY
}

/** 순수 판정(부수효과 없음) — `countInWindow`는 이번 시도를 포함하지 않은(아직 기록 전) 값. */
export function decideCompleteRateLimit(countInWindow: number): CompleteRateLimitDecision {
  return { allowed: countInWindow < COMPLETE_HOURLY_LIMIT }
}

// key(IP) → 윈도우 내 시도 타임스탬프(ms) 목록. previewRateLimit.ts의 attempts Map과
// 동일 구조 — 이 모듈 인스턴스가 살아있는 동안만 유효하다(재시작 시 리셋).
const attempts = new Map<string, number[]>()

function pruneWindow(list: number[], now: number): number[] {
  const windowStart = now - WINDOW_MS
  return list.filter((t) => t > windowStart)
}

/**
 * `key`(클라이언트 IP)의 시도를 판정하고, 허용된 시도만 기록한다(거부된 시도는 기록하지
 * 않는다 — 슬라이딩 윈도우가 자연히 오래된 항목을 밀어내므로 별도 페널티가 필요 없다).
 * 성공/실패(초대코드 불일치 등) 여부와 무관하게 이 라우트에 도달한 모든 시도를 센다 —
 * 이 라우트 자체가 초대코드를 검증하는 유일한 경로이므로 "무차별대입 시도 횟수"를
 * 세는 게 목적이지 결과를 구분할 이유가 없다.
 */
export function checkAndRecordCompleteAttempt(key: string, now: number = Date.now()): CompleteRateLimitDecision {
  const pruned = pruneWindow(attempts.get(key) ?? [], now)
  const decision = decideCompleteRateLimit(pruned.length)
  if (decision.allowed) {
    pruned.push(now)
  }
  if (pruned.length > 0) {
    attempts.set(key, pruned)
  } else {
    attempts.delete(key)
  }
  return decision
}

/** 테스트 전용 — 전체 상태 초기화. */
export function resetCompleteRateLimit(): void {
  attempts.clear()
}
