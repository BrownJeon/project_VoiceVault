/**
 * 알림 전송 결과 타입 + 전송 구현 공통 헬퍼 — `StockInvest/src/lib/notify/result.ts` 그대로
 * 이식(task-009 "ShareResult는 StockInvest의 NotifyResult 계약을 그대로 채택").
 *
 * **예외를 던지지 않고 결과 객체를 반환한다** — 호출부(공유 발송 fire-and-forget 없이도
 * `ShareLog.status` 기록에 필요)가 성공/미시도/실패를 구분할 수 있게 하기 위함이다.
 */

export interface NotifyResult {
  /** 실제로 전달됐는가(2xx 응답 수신). */
  ok: boolean
  /**
   * 자격증명 미설정 등으로 **아예 시도하지 않음**.
   * 재시도해도 결과가 같으므로 호출부는 이것을 "재시도 가능한 실패"로 취급하면 안 된다.
   */
  skipped?: boolean
  /** 실패 사유. 토큰·비밀번호 등 비밀값은 절대 포함하지 않는다(redactSecrets 경유). */
  error?: string
}

export const NOTIFY_OK: NotifyResult = Object.freeze({ ok: true })
export const NOTIFY_SKIPPED: NotifyResult = Object.freeze({ ok: false, skipped: true })

export function notifyFailed(error: string): NotifyResult {
  return { ok: false, error }
}

/** 1회 재시도 가치가 있는 일시적 네트워크 오류인가. */
export function isTransientNetworkError(msg: string): boolean {
  return /fetch failed|ECONNRESET|ECONNREFUSED|ETIMEDOUT|ENETUNREACH|aborted|UND_ERR/i.test(msg)
}

/**
 * 에러 문자열에서 비밀값 제거.
 *  - 호출부가 아는 비밀값(SMTP 비밀번호 등) 문자열 일치 제거
 *  - 텔레그램 `bot<숫자>:<토큰>` 패턴 제거(향후 TELEGRAM 채널 구현 대비)
 */
export function redactSecrets(msg: string, ...secrets: string[]): string {
  let out = msg
  for (const s of secrets) {
    if (s && s.length >= 8) out = out.split(s).join('***')
  }
  return out.replace(/bot\d+:[A-Za-z0-9_-]+/g, 'bot***')
}
