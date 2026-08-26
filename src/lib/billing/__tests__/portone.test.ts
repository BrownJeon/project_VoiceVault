/**
 * `portone.ts` 단위테스트 — env 판정(`isPgConfigured`, `mail/config.ts` 패턴) + Standard
 * Webhooks 서명 검증(`verifyWebhookSignature`) + 페이로드 파싱. task-010 analyst 산출물6
 * "서명 계산" 절의 알고리즘을 테스트 헬퍼로 그대로 재현해 실 서명을 만들어 검증한다.
 */
import { createHmac } from 'node:crypto'
import {
  getPortoneConfig,
  isPgConfigured,
  verifyWebhookSignature,
  extractWebhookHeaders,
  parseWebhookPayload,
  createCheckoutInit,
  type WebhookHeaders,
} from '../portone'

const ENV_KEYS = ['PORTONE_STORE_ID', 'PORTONE_API_SECRET', 'PORTONE_CHANNEL_KEY', 'PORTONE_WEBHOOK_SECRET'] as const
let savedEnv: Record<string, string | undefined> = {}

// analyst 산출물6 "테스트 픽스처 시크릿(가짜)"
const TEST_SECRET = 'whsec_dGVzdC1zZWNyZXQtZm9yLXZvaWNldmF1bHQ='

function configure(over: Partial<Record<(typeof ENV_KEYS)[number], string>> = {}): void {
  process.env.PORTONE_STORE_ID = 'store-test-00000000'
  process.env.PORTONE_API_SECRET = 'api-secret-test'
  process.env.PORTONE_CHANNEL_KEY = 'channel-key-test'
  process.env.PORTONE_WEBHOOK_SECRET = TEST_SECRET
  for (const [k, v] of Object.entries(over)) {
    if (v === '') delete process.env[k]
    else process.env[k] = v
  }
}

beforeEach(() => {
  savedEnv = Object.fromEntries(ENV_KEYS.map((k) => [k, process.env[k]]))
  for (const k of ENV_KEYS) delete process.env[k]
})

afterEach(() => {
  for (const k of ENV_KEYS) {
    if (savedEnv[k] === undefined) delete process.env[k]
    else process.env[k] = savedEnv[k]
  }
})

/** analyst 산출물6 "서명 계산" 절 그대로 — 테스트가 유효한 서명을 직접 만든다. */
function signWebhook(secret: string, id: string, timestamp: string, rawBody: string): string {
  const keyB64 = secret.startsWith('whsec_') ? secret.slice('whsec_'.length) : secret
  const key = Buffer.from(keyB64, 'base64')
  const signedContent = `${id}.${timestamp}.${rawBody}`
  const sig = createHmac('sha256', key).update(signedContent).digest('base64')
  return `v1,${sig}`
}

describe('getPortoneConfig / isPgConfigured', () => {
  test('4종 env가 모두 있으면 설정됨', () => {
    configure()
    expect(isPgConfigured()).toBe(true)
    expect(getPortoneConfig()).toEqual({
      storeId: 'store-test-00000000',
      apiSecret: 'api-secret-test',
      channelKey: 'channel-key-test',
      webhookSecret: TEST_SECRET,
    })
  })

  test.each(ENV_KEYS)('%s 하나만 없어도 미설정(null)', (missingKey) => {
    configure({ [missingKey]: '' })
    expect(getPortoneConfig()).toBeNull()
    expect(isPgConfigured()).toBe(false)
  })

  test('공백만 있는 값은 미설정으로 취급한다', () => {
    configure({ PORTONE_STORE_ID: '   ' })
    expect(isPgConfigured()).toBe(false)
  })
})

describe('createCheckoutInit', () => {
  test('PG 미설정이면 PG_NOT_CONFIGURED', () => {
    const result = createCheckoutInit({
      paymentId: 'pay-1',
      amountKrw: 1000,
      orderName: '토큰팩',
      customerEmail: 'a@b.com',
    })
    expect(result).toEqual({ ok: false, error: { error: 'PG_NOT_CONFIGURED', message: '결제 기능이 아직 설정되지 않았습니다.' } })
  })

  test('PG 설정 시 apiSecret/webhookSecret은 절대 포함하지 않는다', () => {
    configure()
    const result = createCheckoutInit({
      paymentId: 'pay-1',
      amountKrw: 1000,
      orderName: '토큰팩',
      customerEmail: 'a@b.com',
    })
    expect(result.ok).toBe(true)
    if (result.ok) {
      expect(result.init).toEqual({
        storeId: 'store-test-00000000',
        channelKey: 'channel-key-test',
        paymentId: 'pay-1',
        amountKrw: 1000,
        orderName: '토큰팩',
        customerEmail: 'a@b.com',
      })
      expect(JSON.stringify(result.init)).not.toContain('api-secret-test')
    }
  })
})

describe('verifyWebhookSignature — Standard Webhooks', () => {
  const rawBody = JSON.stringify({
    type: 'Transaction.Paid',
    timestamp: '2026-08-26T10:00:00.000Z',
    data: { storeId: 'store-test-00000000', paymentId: 'pay-1', transactionId: 'tx-1' },
  })

  test('PG 미설정이면 PG_NOT_CONFIGURED', () => {
    const nowSec = Math.floor(Date.now() / 1000).toString()
    const headers: WebhookHeaders = { id: 'whmsg_1', timestamp: nowSec, signature: 'v1,anything' }
    expect(verifyWebhookSignature(rawBody, headers)).toEqual({ ok: false, reason: 'PG_NOT_CONFIGURED' })
  })

  test('유효한 서명 + 현재 시각 timestamp → ok', () => {
    configure()
    const nowSec = Math.floor(Date.now() / 1000).toString()
    const signature = signWebhook(TEST_SECRET, 'whmsg_1', nowSec, rawBody)
    const headers: WebhookHeaders = { id: 'whmsg_1', timestamp: nowSec, signature }
    expect(verifyWebhookSignature(rawBody, headers)).toEqual({ ok: true })
  })

  test('헤더 누락(id/timestamp/signature 중 하나라도) → MISSING_HEADERS', () => {
    configure()
    const nowSec = Math.floor(Date.now() / 1000).toString()
    expect(verifyWebhookSignature(rawBody, { id: null, timestamp: nowSec, signature: 'v1,x' })).toEqual({
      ok: false,
      reason: 'MISSING_HEADERS',
    })
    expect(verifyWebhookSignature(rawBody, { id: 'whmsg_1', timestamp: null, signature: 'v1,x' })).toEqual({
      ok: false,
      reason: 'MISSING_HEADERS',
    })
    expect(verifyWebhookSignature(rawBody, { id: 'whmsg_1', timestamp: nowSec, signature: null })).toEqual({
      ok: false,
      reason: 'MISSING_HEADERS',
    })
  })

  test('서명 위조(무효 값) → INVALID_SIGNATURE, DB에 아무것도 남기지 않는다(호출부 책임이지만 여기선 순수 판정만)', () => {
    configure()
    const nowSec = Math.floor(Date.now() / 1000).toString()
    const headers: WebhookHeaders = { id: 'whmsg_3', timestamp: nowSec, signature: 'v1,Zm9yZ2VkLXNpZ25hdHVyZQ==' }
    expect(verifyWebhookSignature(rawBody, headers)).toEqual({ ok: false, reason: 'INVALID_SIGNATURE' })
  })

  test('본문 1바이트라도 변조되면 원래 서명은 실패한다', () => {
    configure()
    const nowSec = Math.floor(Date.now() / 1000).toString()
    const signature = signWebhook(TEST_SECRET, 'whmsg_1', nowSec, rawBody)
    const tamperedBody = rawBody.replace('pay-1', 'pay-2')
    expect(verifyWebhookSignature(tamperedBody, { id: 'whmsg_1', timestamp: nowSec, signature })).toEqual({
      ok: false,
      reason: 'INVALID_SIGNATURE',
    })
  })

  test('timestamp가 5분 밖(과거)이면 INVALID가 아니라 TIMESTAMP_OUT_OF_RANGE로 리플레이 차단', () => {
    configure()
    const staleSec = (Math.floor(Date.now() / 1000) - 10 * 60).toString() // 10분 전
    const signature = signWebhook(TEST_SECRET, 'whmsg_1', staleSec, rawBody)
    expect(verifyWebhookSignature(rawBody, { id: 'whmsg_1', timestamp: staleSec, signature })).toEqual({
      ok: false,
      reason: 'TIMESTAMP_OUT_OF_RANGE',
    })
  })

  test('timestamp가 5분 이내(미래도 포함, 시계 오차 허용)면 통과', () => {
    configure()
    const futureSec = (Math.floor(Date.now() / 1000) + 4 * 60).toString() // 4분 뒤
    const signature = signWebhook(TEST_SECRET, 'whmsg_1', futureSec, rawBody)
    expect(verifyWebhookSignature(rawBody, { id: 'whmsg_1', timestamp: futureSec, signature })).toEqual({ ok: true })
  })
})

describe('extractWebhookHeaders', () => {
  test('Standard Webhooks 3종 헤더를 그대로 뽑는다', () => {
    const headers = new Headers({
      'webhook-id': 'whmsg_1',
      'webhook-timestamp': '1700000000',
      'webhook-signature': 'v1,abc',
    })
    expect(extractWebhookHeaders(headers)).toEqual({ id: 'whmsg_1', timestamp: '1700000000', signature: 'v1,abc' })
  })

  test('헤더가 없으면 null', () => {
    expect(extractWebhookHeaders(new Headers())).toEqual({ id: null, timestamp: null, signature: null })
  })
})

describe('parseWebhookPayload', () => {
  test('정상 JSON은 그대로 파싱된다', () => {
    const raw = JSON.stringify({ type: 'Transaction.Paid', timestamp: 't', data: { paymentId: 'p1' } })
    expect(parseWebhookPayload(raw)).toEqual({ type: 'Transaction.Paid', timestamp: 't', data: { paymentId: 'p1' } })
  })

  test('JSON이 아니면 null', () => {
    expect(parseWebhookPayload('not-json{{{')).toBeNull()
  })

  test('type/timestamp/data 중 하나라도 없으면 null', () => {
    expect(parseWebhookPayload(JSON.stringify({ timestamp: 't', data: {} }))).toBeNull()
    expect(parseWebhookPayload(JSON.stringify({ type: 'X', data: {} }))).toBeNull()
    expect(parseWebhookPayload(JSON.stringify({ type: 'X', timestamp: 't' }))).toBeNull()
  })
})
