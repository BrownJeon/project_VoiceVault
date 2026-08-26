/**
 * `preview` 액션 전용 느슨한 빈도 제한 — Reviewer 전체 감사 HIGH 지적 대응(task-009,
 * "checkShareRateLimit/withUserLock을 전혀 안 거치므로 로그인 사용자가 preview를 무한
 * 반복 호출하면 매번 LLM 호출이 그대로 성공한다. VoiceVault는 AI_API_KEY를 프로젝트
 * 전체가 공유하니 마인드맵/템플릿분석/Ask Q&A까지 끌고 내려갈 수 있는 내부 가용성
 * (DoS) 이슈다").
 *
 * `preview`는 설계상 `ShareLink`/`ShareLog`를 만들지 않는 순수 조회다(부작용 없음이
 * 의도적 계약, `share/route.ts` 주석 참고) — 그래서 `rateLimit.ts`(`ShareLog` 행 수를
 * 세는 방식)를 그대로 재사용할 수 없다. `ShareLog`에 preview 시도를 억지로 기록하면
 * "SENT | FAILED | SKIPPED"로 문서화된 그 테이블의 의미(실제 발송 이력)가 오염된다.
 *
 * 대신 `vault/userLock.ts`와 동일한 프로세스 로컬 한계를 감수하는 인메모리 슬라이딩
 * 윈도우로 막는다 — Reviewer가 제안한 "별도의 느슨한 카운터"에 해당한다. `userLock.ts`
 * 헤더 주석과 동일 caveat: `ecosystem.config.js`가 Next.js를 단일 인스턴스로 기동하는
 * 현재 배포 토폴로지에서만 충분하고, 다중 인스턴스로 스케일아웃하면 인스턴스 간 공유되지
 * 않는다(그때는 Redis 등 공유 카운터로 교체 필요).
 */

const WINDOW_MS = 60 * 60 * 1000 // 1시간

/** send쪽(`SHARE_HOURLY_LIMIT=10`)보다 넉넉하다 — preview는 발송 부작용이 없어 상한을
 *  더 관대하게 잡아도 되지만, "무한 반복 호출"만은 막아야 한다는 게 이 상수의 목적이다. */
export const PREVIEW_HOURLY_LIMIT = 20

export interface PreviewRateLimitDecision {
  allowed: boolean
}

/** 순수 판정 — 이번 시도를 포함하지 않은(아직 기록 전) 윈도우 내 카운트를 받는다. */
export function decidePreviewRateLimit(countInWindow: number): PreviewRateLimitDecision {
  return { allowed: countInWindow < PREVIEW_HOURLY_LIMIT }
}

// userId → 윈도우 내 시도 타임스탬프(ms) 목록. `withUserLock`의 queues Map과 같은 구조의
// 프로세스 전역 상태 — 이 모듈 인스턴스가 살아있는 동안만 유효하다(재시작 시 리셋).
const attempts = new Map<string, number[]>()

/** 오래된 타임스탬프를 정리한다. 메모리 누수 방지 — 활성 사용자가 거의 없어도 Map이
 *  무한정 자라지 않게, 윈도우를 벗어난 항목은 즉시 버린다. */
function pruneWindow(list: number[], now: number): number[] {
  const windowStart = now - WINDOW_MS
  return list.filter((t) => t > windowStart)
}

/**
 * `userId`의 preview 시도를 판정하고, 허용된 시도만 기록한다(거부된 시도는 기록하지
 * 않는다 — 슬라이딩 윈도우가 자연히 오래된 항목을 밀어내므로 별도 페널티가 필요 없다).
 * DB를 쓰지 않는 순수 인메모리 부수효과 함수라 `checkShareRateLimit`(비동기, DB 조회)과
 * 달리 동기 함수다.
 */
export function checkAndRecordPreviewAttempt(userId: string, now: number = Date.now()): PreviewRateLimitDecision {
  const pruned = pruneWindow(attempts.get(userId) ?? [], now)
  const decision = decidePreviewRateLimit(pruned.length)
  if (decision.allowed) {
    pruned.push(now)
  }
  if (pruned.length > 0) {
    attempts.set(userId, pruned)
  } else {
    attempts.delete(userId)
  }
  return decision
}
