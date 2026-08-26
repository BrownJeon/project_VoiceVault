/**
 * 이메일 발송 — `StockInvest/src/lib/mail/send.ts`(T-010)의 계약을 그대로 이식하되,
 * **"수신자는 env로만 고정"이라는 StockInvest 핵심 불변식은 제거**한다(task-009 지시).
 * VoiceVault의 공유 메일은 사용자가 지정한 수신자로 보내는 것 자체가 기능 목적이므로
 * `sendShareMail(to, content)`가 수신자를 인자로 받는다 — 대신 그 인자는 함수 진입 시
 * `isSafeHeaderAddress`를 반드시 통과해야 한다(호출부가 이미 검증했더라도 여기서 한 번 더
 * 끊는다 — StockInvest 원본이 제목을 발송 직전에 다시 정규화하던 것과 같은 방어 원칙).
 *
 * ## 실패를 성공으로 보이지 않게
 *
 * 예외를 던지지 않고 `NotifyResult`를 돌려준다(`src/lib/notify/result.ts` — StockInvest
 * `sendAdminMail`/`sendTelegramAlert`와 동일 계약).
 *   - `{ ok: true }`                 실제로 SMTP 서버가 수락함
 *   - `{ ok: false, skipped: true }` 자격증명 미설정 또는 수신자 주소가 안전하지 않음 —
 *                                     재시도해도 동일하므로 "재시도 가능한 실패"로 취급 금지
 *   - `{ ok: false, error }`         실제 전송 실패(폴백·재시도 가치 있음)
 *
 * SMTP가 응답은 했지만 주소를 거절한 경우(`rejected`)도 **실패로 본다**.
 *
 * ## nodemailer를 왜 동적으로 import하나
 *
 * 모듈 top-level에서 정적 import하면 SMTP를 설정하지 않은 배포에서도 앱 부팅 경로에
 * nodemailer가 딸려 들어온다. 기능이 꺼져 있으면 로드조차 하지 않는 편이 "미설정 = 완전히
 * 비활성"이라는 이 기능의 성격에 맞는다.
 */
import { getSmtpConfig, resolveMailFrom } from '@/lib/mail/config'
import { isSafeHeaderAddress, sanitizeHeaderText } from '@/lib/mail/header-safe'
import {
  NOTIFY_OK,
  NOTIFY_SKIPPED,
  notifyFailed,
  redactSecrets,
  isTransientNetworkError,
  type NotifyResult,
} from '@/lib/notify/result'

/** 발송할 내용. */
export interface ShareMailContent {
  subject: string
  text: string
  html?: string
}

/** SMTP가 매달려 있어도 요청이 끌려가지 않도록 상한을 둔다(단일 인스턴스 pm2). */
const CONNECTION_TIMEOUT_MS = 10_000
const GREETING_TIMEOUT_MS = 10_000
const SOCKET_TIMEOUT_MS = 20_000

/** 헤더 폴딩·표시 안정성을 위한 제목 상한. */
const SUBJECT_MAX = 160

type CreateTransport = (
  options: import('nodemailer').TransportOptions,
) => import('nodemailer').Transporter

/**
 * CJS/ESM interop을 런타임에 직접 판정한다.
 * (webpack·jest·node가 각각 다른 형태의 네임스페이스를 주므로 한쪽만 가정하지 않는다)
 */
function resolveCreateTransport(mod: unknown): CreateTransport | null {
  const m = mod as { createTransport?: unknown; default?: { createTransport?: unknown } } | null
  if (m && typeof m.createTransport === 'function') return m.createTransport as CreateTransport
  if (m && m.default && typeof m.default.createTransport === 'function') {
    return m.default.createTransport as CreateTransport
  }
  return null
}

/**
 * 사용자가 지정한 수신자(`to`)에게 공유 메일을 보낸다. 예외를 던지지 않는다 — 호출부가
 * 결과를 보고 `ShareLog.status`를 결정한다(`api/recordings/[id]/share/route.ts`).
 */
export async function sendShareMail(to: string, content: ShareMailContent): Promise<NotifyResult> {
  const smtp = getSmtpConfig()
  // 미설정은 "실패"가 아니라 "시도 안 함"이다 — 호출부가 재시도 대상으로 오인하면 안 된다.
  if (smtp === null) return NOTIFY_SKIPPED

  // 🔒 수신자는 사용자 입력이다 — 헤더 인젝션 방어의 핵심 경계. 호출부가 이미 검증했더라도
  // 여기서 다시 끊는다(단일 방어선에 의존하지 않는다).
  if (!isSafeHeaderAddress(to)) return NOTIFY_SKIPPED

  const subject = sanitizeHeaderText(content.subject, SUBJECT_MAX) || '공유 알림'

  let transporter: import('nodemailer').Transporter | null = null
  try {
    const create = resolveCreateTransport(await import('nodemailer'))
    if (create === null) {
      console.error('[mail] nodemailer 모듈을 해석하지 못했습니다 — package.json 선언·설치 확인')
      return notifyFailed('nodemailer_unavailable')
    }

    transporter = create({
      host: smtp.host,
      port: smtp.port,
      secure: smtp.secure,
      auth: { user: smtp.user, pass: smtp.pass },
      connectionTimeout: CONNECTION_TIMEOUT_MS,
      greetingTimeout: GREETING_TIMEOUT_MS,
      socketTimeout: SOCKET_TIMEOUT_MS,
    })

    const info = await transporter.sendMail({
      from: resolveMailFrom(smtp.user),
      // 🔒 수신자 — 위에서 이미 isSafeHeaderAddress를 통과한 값만 여기 온다.
      to,
      subject,
      text: content.text,
      ...(content.html ? { html: content.html } : {}),
    })

    // SMTP가 응답했어도 주소를 거절했으면 배달되지 않았다 — 성공이라 부르지 않는다.
    const rejected = Array.isArray(info?.rejected) ? info.rejected : []
    if (rejected.length > 0) {
      const reason = `rejected=${rejected.length}`
      console.error(`[mail] 공유 메일 거절됨 — ${reason}`)
      return notifyFailed(reason)
    }
    return NOTIFY_OK
  } catch (e) {
    // 비밀번호(앱 비밀번호 16자리)가 오류 문자열에 섞여 로그로 나가지 않게 반드시 마스킹한다.
    const raw = e instanceof Error ? e.message : String(e)
    const msg = redactSecrets(raw, smtp.pass, smtp.user)
    const kind = isTransientNetworkError(msg) ? 'transient' : 'permanent'
    console.error(`[mail] 공유 메일 전송 실패 (${kind}) — ${msg}`)
    return notifyFailed(msg)
  } finally {
    // 비풀링 transport라도 명시적으로 닫는다 — 소켓이 남아 프로세스가 붙잡히지 않게.
    try {
      transporter?.close()
    } catch {
      /* 닫기 실패는 전송 결과를 바꾸지 않는다 */
    }
  }
}
