/**
 * 포트원(PortOne) 연동 — PG사와 무관한 추상 인터페이스. task-010 analyst 산출물3/5.
 *
 * ⚠️ 이 환경에는 실제 포트원 API 키·웹훅 시크릿이 없다(developer 작업 지시 "실제 PG 호출은
 * 하지 마세요"). 아래 함수는 전부 로컬에서 완결되는 순수 검증/파싱/파라미터 조립 로직이거나,
 * PG 미설정 시 `mail/config.ts`의 `getSmtpConfig()`와 동일한 패턴으로 명시적 미설정 상태를
 * 반환한다 — 실제 포트원 SDK/REST 호출은 이 모듈 어디에도 없다.
 *
 * env 값은 **호출 시점에** 읽는다 — 모듈 top-level 캡처 금지(pm2 `--update-env` 함정,
 * `mail/config.ts`와 동일 이유).
 */
import { createHmac, timingSafeEqual } from 'node:crypto'

export interface PortoneConfig {
  storeId: string
  apiSecret: string
  channelKey: string
  webhookSecret: string
}

function readEnv(name: string): string | null {
  const v = process.env[name]
  if (typeof v !== 'string') return null
  const t = v.trim()
  return t.length > 0 ? t : null
}

/** env 4종(`PORTONE_STORE_ID`/`PORTONE_API_SECRET`/`PORTONE_CHANNEL_KEY`/`PORTONE_WEBHOOK_SECRET`)
 *  중 하나라도 비면 `null`(= 미설정). 호출 시점마다 새로 읽는다. */
export function getPortoneConfig(): PortoneConfig | null {
  const storeId = readEnv('PORTONE_STORE_ID')
  const apiSecret = readEnv('PORTONE_API_SECRET')
  const channelKey = readEnv('PORTONE_CHANNEL_KEY')
  const webhookSecret = readEnv('PORTONE_WEBHOOK_SECRET')
  if (storeId === null || apiSecret === null || channelKey === null || webhookSecret === null) return null
  return { storeId, apiSecret, channelKey, webhookSecret }
}

/** `/billing` 화면과 서버가 공유해야 하는 단일 판정 함수(`isMailEnabled()`와 동일 계약) —
 *  판정이 화면·서버에서 갈라지면 눌러도 안 되는 버튼이 생긴다(analyst 산출물5 "UI 계약"). */
export function isPgConfigured(): boolean {
  return getPortoneConfig() !== null
}

/** PG 미설정 시 결제 시작류 API가 반환해야 하는 표준 응답 본문(analyst 산출물5 표). */
export const PG_NOT_CONFIGURED_RESPONSE = {
  error: 'PG_NOT_CONFIGURED',
  message: '결제 기능이 아직 설정되지 않았습니다.',
} as const

// ─── 웹훅 서명 검증 (Standard Webhooks) ────────────────────────────────────

export interface WebhookHeaders {
  id: string | null
  timestamp: string | null
  signature: string | null
}

/** Next.js Route Handler의 `Headers`에서 Standard Webhooks 3종 헤더를 뽑는다. */
export function extractWebhookHeaders(headers: Headers): WebhookHeaders {
  return {
    id: headers.get('webhook-id'),
    timestamp: headers.get('webhook-timestamp'),
    signature: headers.get('webhook-signature'),
  }
}

export type WebhookVerifyResult =
  | { ok: true }
  | { ok: false; reason: 'PG_NOT_CONFIGURED' | 'MISSING_HEADERS' | 'INVALID_SIGNATURE' | 'TIMESTAMP_OUT_OF_RANGE' }

/** 리플레이 허용 오차 — Standard Webhooks 권고치(analyst 산출물3 "±5분"). */
const REPLAY_WINDOW_SEC = 5 * 60

/**
 * Standard Webhooks 서명 검증 — **반드시 raw body(파싱 전 문자열)**로 호출해야 한다.
 * `JSON.parse` 후 `JSON.stringify`로 재직렬화한 값은 원문과 바이트 단위로 다를 수 있어
 * 서명이 항상 실패한다 — 호출부(`/api/billing/webhook/route.ts`)가 `request.text()`로
 * 받은 원문을 파싱 전에 그대로 넘긴다.
 *
 * signed_content = `${id}.${timestamp}.${rawBody}`, 키 = `whsec_` 접두사를 뗀 나머지를
 * base64 디코드한 바이트, `webhook-signature` 헤더 형식은 `v1,<base64(HMAC-SHA256)>`
 * (공백으로 구분된 여러 토큰이 올 수 있음 — 키 로테이션 대비, 하나라도 일치하면 통과).
 * `timestamp`는 unix epoch 초이며 현재 시각과 ±5분 밖이면 리플레이로 간주해 거부한다.
 */
export function verifyWebhookSignature(rawBody: string, headers: WebhookHeaders): WebhookVerifyResult {
  const config = getPortoneConfig()
  if (config === null) return { ok: false, reason: 'PG_NOT_CONFIGURED' }

  const { id, timestamp, signature } = headers
  if (!id || !timestamp || !signature) return { ok: false, reason: 'MISSING_HEADERS' }

  const tsNum = Number(timestamp)
  if (!Number.isFinite(tsNum)) return { ok: false, reason: 'MISSING_HEADERS' }

  const nowSec = Math.floor(Date.now() / 1000)
  if (Math.abs(nowSec - tsNum) > REPLAY_WINDOW_SEC) return { ok: false, reason: 'TIMESTAMP_OUT_OF_RANGE' }

  if (!signatureMatches(rawBody, id, timestamp, signature, config.webhookSecret)) {
    return { ok: false, reason: 'INVALID_SIGNATURE' }
  }
  return { ok: true }
}

function signatureMatches(
  rawBody: string,
  id: string,
  timestamp: string,
  signatureHeader: string,
  secret: string,
): boolean {
  const keyB64 = secret.startsWith('whsec_') ? secret.slice('whsec_'.length) : secret
  let key: Buffer
  try {
    key = Buffer.from(keyB64, 'base64')
  } catch {
    return false
  }
  if (key.length === 0) return false

  const signedContent = `${id}.${timestamp}.${rawBody}`
  const expected = createHmac('sha256', key).update(signedContent).digest('base64')
  const expectedBuf = Buffer.from(expected, 'base64')

  // "v1,<sig>" 토큰이 공백으로 여러 개 올 수 있다 — 하나라도 일치하면 통과.
  const candidates = signatureHeader
    .split(' ')
    .map((tok) => tok.split(',')[1])
    .filter((v): v is string => Boolean(v))

  return candidates.some((candidate) => {
    try {
      const candidateBuf = Buffer.from(candidate, 'base64')
      return candidateBuf.length === expectedBuf.length && timingSafeEqual(candidateBuf, expectedBuf)
    } catch {
      return false
    }
  })
}

// ─── 웹훅 페이로드 파싱 ─────────────────────────────────────────────────────

export interface PortoneWebhookPayload {
  type: string
  timestamp: string
  data: {
    storeId?: string
    paymentId?: string
    transactionId?: string
    billingKey?: string
    // ⚠️ REV-010(Reviewer) — 포트원 V2 공식 문서를 직접 재조회해 확인: `BillingKey.Issued`
    // /`Deleted`/`Updated` 이벤트의 `data`에는 `storeId`/`billingKey`뿐이고, 우리 User를
    // 역매핑할 필드(예: customerId)가 **존재하지 않는다**. 이전 버전은 그런 필드가 있다고
    // 잘못 가정했었다 — 그 가정은 제거했다(`/api/billing/webhook/route.ts`
    // `processBillingKeyIssued`/`processBillingKeyDeleted`의 TODO 주석 참고, 실연동
    // 라운드에서 별도 매핑 방식을 설계해야 한다).
    [key: string]: unknown
  }
}

/** rawBody(서명 검증을 이미 통과한 원문)를 JSON으로 파싱한다. 최소 형태(`type`/`timestamp`/
 *  `data`)를 갖추지 못했으면 `null` — 호출부는 400으로 응답하고 DB에 아무것도 남기지 않는다. */
export function parseWebhookPayload(rawBody: string): PortoneWebhookPayload | null {
  let parsed: unknown
  try {
    parsed = JSON.parse(rawBody)
  } catch {
    return null
  }
  if (typeof parsed !== 'object' || parsed === null) return null
  const obj = parsed as Record<string, unknown>
  if (typeof obj.type !== 'string' || typeof obj.timestamp !== 'string') return null
  if (typeof obj.data !== 'object' || obj.data === null) return null
  return obj as unknown as PortoneWebhookPayload
}

// ─── 결제창 호출 파라미터 조립 (Phase 10 checkout 라우트가 소비할 예정 — 이번 라운드는
//     함수만 준비, 라우트는 범위 밖) ──────────────────────────────────────────

export interface CheckoutInitParams {
  paymentId: string
  amountKrw: number
  orderName: string
  customerEmail: string
}

export interface CheckoutInit {
  storeId: string
  channelKey: string
  paymentId: string
  amountKrw: number
  orderName: string
  customerEmail: string
}

export type CheckoutInitResult =
  | { ok: true; init: CheckoutInit }
  | { ok: false; error: typeof PG_NOT_CONFIGURED_RESPONSE }

/**
 * 결제창(포트원 V2 브라우저 SDK)이 필요로 하는 파라미터를 구성한다. 실제 SDK 호출은
 * 클라이언트(Phase 10)에서 하고, 서버는 클라이언트에 노출돼도 되는 값(storeId/channelKey)만
 * 내려준다 — `apiSecret`/`webhookSecret`은 이 반환값에 절대 포함하지 않는다. PG 미설정이면
 * 예외 대신 `PG_NOT_CONFIGURED`를 반환한다(analyst 산출물5 "결제 시작 API" 계약).
 */
export function createCheckoutInit(params: CheckoutInitParams): CheckoutInitResult {
  const config = getPortoneConfig()
  if (config === null) return { ok: false, error: PG_NOT_CONFIGURED_RESPONSE }
  return {
    ok: true,
    init: {
      storeId: config.storeId,
      channelKey: config.channelKey,
      paymentId: params.paymentId,
      amountKrw: params.amountKrw,
      orderName: params.orderName,
      customerEmail: params.customerEmail,
    },
  }
}
