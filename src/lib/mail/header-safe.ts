/**
 * 메일 헤더·본문 안전화 — `StockInvest/src/lib/mail/header-safe.ts`(T-010) 그대로 이식.
 *
 * ## 왜 필요한가 — 이메일 헤더 인젝션
 *
 * SMTP 헤더는 CRLF로 구분된다. 사용자 입력이 헤더에 그대로 들어가면
 * `제목\r\nBcc: attacker@evil.com` 같은 값으로 **헤더를 새로 만들어** 수신자를 추가하거나
 * 본문을 조작할 수 있다. VoiceVault의 공유 메일은 **수신자 자체가 사용자 입력**이므로
 * (StockInvest의 "수신자는 env 고정"과 반대) 이 방어가 한층 더 중요하다 — 여기서
 * `isSafeHeaderAddress`를 통과하지 못한 주소는 발송 자체를 막는다(`channels/email.ts`).
 *
 * ## 방어 원칙 (강한 것부터)
 *
 *  1. 제목은 `sanitizeHeaderText`로 제어문자를 전부 제거하고 길이를 자른다. nodemailer도
 *     자체 인코딩을 하지만 그것에 의존하지 않는다 — 우리 쪽에서 먼저 끊는다.
 *  2. 수신자·발신자 주소는 반드시 `isSafeHeaderAddress`를 통과해야 발송한다.
 *  3. HTML 본문에 들어가는 모든 사용자 입력(녹음 제목, AI 포맷 결과 등)은 `escapeHtml`로
 *     이스케이프한다.
 */

/**
 * 헤더에 넣어도 안전한 형태로 정규화한다.
 *  - 제어문자(CR/LF/TAB/NUL 등 U+0000~U+001F, U+007F)를 **제거**한다(치환이 아니라 삭제)
 *  - 유니코드 줄바꿈(U+2028/U+2029)도 제거
 *  - 연속 공백은 하나로 접고 양끝을 다듬는다
 *  - `maxLen`자로 자른다(헤더 폴딩·표시 안정성)
 *
 * @returns 정규화 결과. 남는 게 없으면 빈 문자열(호출부가 대체 문구를 넣는다).
 */
export function sanitizeHeaderText(raw: unknown, maxLen: number): string {
  if (typeof raw !== 'string') return ''
  return raw
    .replace(/[\u0000-\u001F\u007F\u2028\u2029]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, maxLen)
}

/**
 * 헤더에 넣어도 안전한 **주소**인가. 수신자·발신자에만 쓴다.
 *
 * 형식 검사는 일반적인 이메일 검증보다 엄격하다 — 주소는 헤더에 그대로 나가므로
 * 공백·쉼표·꺾쇠·따옴표·제어문자가 하나라도 있으면 거부한다(주소 목록 구분자로 해석될 수 있다).
 */
export function isSafeHeaderAddress(raw: unknown): boolean {
  if (typeof raw !== 'string') return false
  const v = raw.trim()
  if (v.length === 0 || v.length > 254) return false
  if (/[\u0000-\u001F\u007F\u2028\u2029\s,;<>"'\\()[\]]/.test(v)) return false
  return /^[^@]+@[^@.]+(\.[^@.]+)+$/.test(v)
}

/** HTML 본문 삽입용 이스케이프. 사용자 입력(녹음 제목·AI 생성 텍스트 포함)은 예외 없이
 *  이걸 통과한 뒤에 HTML로 들어간다. */
export function escapeHtml(raw: unknown): string {
  if (typeof raw !== 'string') return ''
  return raw
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;')
}
