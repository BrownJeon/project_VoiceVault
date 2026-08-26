/**
 * EMAIL 채널 — task-009 "1차 구현 — EMAIL만". `formatter.formatForEmail`로 AI 포맷팅한
 * 결과를 `mail/send.ts`(`sendShareMail`) 경유로 발송한다. `ShareChannel` 추상화의 EMAIL
 * 구현체이며, 라우트(`api/recordings/[id]/share/route.ts`)는 이 모듈만 호출한다 —
 * `sendShareMail`/nodemailer를 직접 부르지 않는다(developer.md "외부 API는 전용 클라이언트
 * 모듈 경유").
 */
import { isSafeHeaderAddress } from '@/lib/mail/header-safe'
import { sendShareMail } from '@/lib/mail/send'
import { isMailEnabled } from '@/lib/mail/config'
import { formatForEmail } from '@/lib/share/formatter'
import { NOTIFY_SKIPPED } from '@/lib/notify/result'
import type { FormattedShareContent, ShareResult, ShareSourceData } from '@/lib/share/types'

export { isMailEnabled }

/** 수신자 형식만 검증(발송하지 않음) — 라우트가 400 응답을 조기에 내려줄 때 사용. */
export function isValidEmailRecipient(recipient: string): boolean {
  return isSafeHeaderAddress(recipient)
}

/** AI 포맷팅 결과만 만들어 돌려준다(발송하지 않음) — "발송 전 미리보기"(task-009). */
export async function previewEmail(source: ShareSourceData): Promise<FormattedShareContent> {
  return formatForEmail(source)
}

/** 포맷팅 + 발송을 한 번에 수행한다. 자격증명 미설정/수신자 형식 오류는 `NOTIFY_SKIPPED`로
 *  조용히 반환한다(호출부가 `ShareLog.status = 'SKIPPED'`로 기록). */
export async function sendEmailShare(recipient: string, source: ShareSourceData): Promise<ShareResult> {
  if (!isMailEnabled() || !isSafeHeaderAddress(recipient)) return NOTIFY_SKIPPED

  const content = await formatForEmail(source)
  return sendShareMail(recipient, { subject: content.subject, text: content.text, html: content.html })
}
