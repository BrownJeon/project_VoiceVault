/**
 * SMTP 설정 — 환경변수 → 발송 가능 여부. `StockInvest/src/lib/mail/config.ts`(T-010) 이식.
 *
 * 값은 **호출 시점에** 읽는다 — 모듈 top-level에서 캡처하면 pm2 `--update-env`로 값을 넣어도
 * 프로세스가 옛 값을 계속 들고 있게 된다.
 *
 * ## StockInvest와의 차이 — 수신자 고정 불변식 제거
 *
 * StockInvest 원본은 "수신자(`ADMIN_NOTIFY_EMAIL`)는 오직 이 모듈에서만 나온다"는 불변식을
 * 위해 `getAdminNotifyEmail()`을 뒀다. VoiceVault의 공유 메일은 **사용자가 지정한 수신자로
 * 보내는 것 자체가 기능 목적**이므로(task-009 "수신자는 env로만 고정" 불변식 제거) 이 함수는
 * 옮기지 않는다 — 수신자 검증은 호출부(`channels/email.ts`)가 `isSafeHeaderAddress`로 매
 * 요청마다 수행한다.
 */
import { isSafeHeaderAddress, sanitizeHeaderText } from '@/lib/mail/header-safe'

export interface SmtpConfig {
  host: string
  port: number
  /** 465 = 암시적 TLS, 그 외(587) = STARTTLS */
  secure: boolean
  user: string
  pass: string
}

function readEnv(name: string): string | null {
  const v = process.env[name]
  if (typeof v !== 'string') return null
  const t = v.trim()
  return t.length > 0 ? t : null
}

/** Gmail 기본값. 사용자는 SMTP_USER/SMTP_PASS만 채우면 된다. */
const DEFAULT_HOST = 'smtp.gmail.com'
const DEFAULT_PORT = 587

/**
 * SMTP 자격증명. 하나라도 비면 `null`(= 미설정). 값 자체는 어디에도 로그하지 않는다.
 *
 * host·port는 기본값이 있으므로 사실상 `SMTP_USER` + `SMTP_PASS`가 스위치다.
 */
export function getSmtpConfig(): SmtpConfig | null {
  const user = readEnv('SMTP_USER')
  const pass = readEnv('SMTP_PASS')
  if (user === null || pass === null) return null

  const host = readEnv('SMTP_HOST') ?? DEFAULT_HOST
  const rawPort = readEnv('SMTP_PORT')
  const port = rawPort === null ? DEFAULT_PORT : Number(rawPort)
  if (!Number.isInteger(port) || port <= 0 || port > 65535) return null

  // 발신 계정 주소도 헤더(From)에 나가는 주소다 — env 오염(개행·쉼표)까지 fail-closed로 막는다.
  if (!isSafeHeaderAddress(user)) return null

  return { host, port, secure: port === 465, user, pass }
}

/** 공유 메일 발송이 가능한 상태인가. `ShareDialog`가 EMAIL 채널을 활성화할지 여기와
 *  **동일한 판정**을 API 응답으로 받아 쓴다(판정이 화면·발송 경로에서 갈라지면 눌러도
 *  안 되는 버튼이 생긴다). */
export function isMailEnabled(): boolean {
  return getSmtpConfig() !== null
}

/** 발신 표시 이름 기본값. `SMTP_FROM`이 없거나 형식이 안전하지 않을 때의 폴백. */
export const MAIL_FROM_NAME = 'VoiceVault'

const FROM_MAX = 200

/** `SMTP_FROM`(`"이름" <addr>` 또는 `addr`) → 안전화된 From 헤더 값. 형식이 없거나
 *  깨져 있으면 `${MAIL_FROM_NAME} <SMTP_USER>`로 폴백한다(SMTP_USER는 위에서 이미
 *  `isSafeHeaderAddress`로 검증된 값이라 폴백 자체는 항상 안전하다). */
export function resolveMailFrom(smtpUser: string): string {
  const raw = readEnv('SMTP_FROM')
  const fallback = `${MAIL_FROM_NAME} <${smtpUser}>`
  if (raw === null) return fallback

  const m = /^(?:"?([^"<]*)"?\s*)?<([^<>]+)>$/.exec(raw) ?? (isSafeHeaderAddress(raw) ? [raw, '', raw] : null)
  if (!m) return fallback

  const [, displayNameRaw, addr] = m
  if (!isSafeHeaderAddress(addr)) return fallback

  const displayName = sanitizeHeaderText(displayNameRaw ?? '', FROM_MAX)
  return displayName ? `${displayName} <${addr}>` : addr
}
