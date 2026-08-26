/**
 * `sendShareMail` — StockInvest `send.test.ts`(T-010)의 계약 검증을 이식하되, 핵심
 * 검증 대상이 "수신자는 env 고정"에서 "수신자는 호출 인자이지만 반드시
 * `isSafeHeaderAddress`를 통과해야 한다"로 바뀐다(task-009 지시).
 *
 * ⚠️ **nodemailer는 전부 모킹한다. 이 테스트는 실제 SMTP 연결을 절대 시도하지 않는다.**
 *    `virtual: true`를 쓰는 이유: nodemailer는 개발 환경에 설치돼 있지만, 배포판
 *    설치 유무와 무관하게 항상 같은 결과가 나오도록 가상 모듈로 고정한다.
 *
 * 회귀 방어 포인트:
 *  1. 헤더 인젝션이 섞인 수신자는 발송 자체를 시도하지 않는다(SKIPPED, fail-closed)
 *  2. 미설정은 `skipped` — "재시도하면 될 실패"로 오인되면 안 된다
 *  3. SMTP 예외·주소 거절은 `{ok:false}` — 성공으로 보고하지 않는다(T-007 교훈)
 *  4. 오류 문자열에 SMTP 비밀번호가 남지 않는다
 *  5. `to`는 언제나 호출 인자 그대로 — cc/bcc는 절대 붙지 않는다
 */
import type { NotifyResult } from '@/lib/notify/result'

interface SentMail {
  from: string
  to: string
  subject: string
  text: string
  html?: string
  cc?: unknown
  bcc?: unknown
}

interface TransportOpts {
  host: string
  port: number
  secure: boolean
  auth: { user: string; pass: string }
  connectionTimeout?: number
  greetingTimeout?: number
  socketTimeout?: number
}

const sendMailMock = jest.fn<Promise<{ rejected?: string[] }>, [SentMail]>()
const closeMock = jest.fn()
// VoiceVault의 tsconfig는 StockInvest와 달리 테스트 파일도 tsc --noEmit 대상이라
// (`include: **/*.ts`에 test 제외 규칙이 없음), createTransportMock의 인자 타입을
// 명시해야 `.mock.calls[0][0]`가 빈 튜플로 추론되는 것을 막을 수 있다.
// eslint-disable-next-line @typescript-eslint/no-unused-vars -- 인자 타입만 필요(위 주석 참고), 값 자체는 각 test의 mock.calls로 검사한다
const createTransportMock = jest.fn((_opts: TransportOpts) => ({ sendMail: sendMailMock, close: closeMock }))

jest.mock(
  'nodemailer',
  () => ({
    createTransport: (...a: unknown[]) => createTransportMock(...(a as [TransportOpts])),
  }),
  { virtual: true },
)

import { sendShareMail } from '../send'

const RECIPIENT = 'friend@example.com'
const CONTENT = { subject: '[VoiceVault] 회의록 공유', text: '본문', html: '<b>본문</b>' }

const ENV_KEYS = ['SMTP_HOST', 'SMTP_PORT', 'SMTP_USER', 'SMTP_PASS', 'SMTP_FROM'] as const
let savedEnv: Record<string, string | undefined> = {}
let errSpy: jest.SpyInstance

function configure(over: Partial<Record<(typeof ENV_KEYS)[number], string>> = {}): void {
  process.env.SMTP_HOST = 'smtp.gmail.com'
  process.env.SMTP_PORT = '587'
  process.env.SMTP_USER = 'owner@gmail.com'
  process.env.SMTP_PASS = 'abcdefghijklmnop'
  delete process.env.SMTP_FROM
  for (const [k, v] of Object.entries(over)) {
    if (v === '') delete process.env[k]
    else process.env[k] = v
  }
}

beforeEach(() => {
  savedEnv = Object.fromEntries(ENV_KEYS.map((k) => [k, process.env[k]]))
  for (const k of ENV_KEYS) delete process.env[k]
  sendMailMock.mockResolvedValue({ rejected: [] })
  errSpy = jest.spyOn(console, 'error').mockImplementation(() => {})
})

afterEach(() => {
  for (const k of ENV_KEYS) {
    if (savedEnv[k] === undefined) delete process.env[k]
    else process.env[k] = savedEnv[k]
  }
  errSpy.mockRestore()
  jest.clearAllMocks()
})

describe('수신자는 호출 인자 — 단, 헤더에 안전한 형식이어야만 발송한다', () => {
  test('정상 수신자로 발송한다', async () => {
    configure()
    const r: NotifyResult = await sendShareMail(RECIPIENT, CONTENT)
    expect(r.ok).toBe(true)
    expect(sendMailMock).toHaveBeenCalledTimes(1)
    expect(sendMailMock.mock.calls[0][0].to).toBe(RECIPIENT)
  })

  test('수신자가 바뀌면 그대로 반영된다(env 고정 아님 — StockInvest와의 핵심 차이)', async () => {
    configure()
    await sendShareMail('other@example.com', CONTENT)
    expect(sendMailMock.mock.calls[0][0].to).toBe('other@example.com')
  })

  test('🔒 헤더 인젝션이 섞인 수신자는 발송을 시도조차 하지 않는다(SKIPPED, fail-closed)', async () => {
    configure()
    const r = await sendShareMail('friend@example.com\r\nBcc: evil@x.com', CONTENT)
    expect(r).toEqual({ ok: false, skipped: true })
    expect(sendMailMock).not.toHaveBeenCalled()
  })

  test('주소 목록 구분자(쉼표)가 섞인 수신자도 거부한다', async () => {
    configure()
    const r = await sendShareMail('a@b.com, evil@x.com', CONTENT)
    expect(r).toEqual({ ok: false, skipped: true })
    expect(sendMailMock).not.toHaveBeenCalled()
  })

  test('cc·bcc를 절대 세팅하지 않는다', async () => {
    configure()
    await sendShareMail(RECIPIENT, CONTENT)
    const sent = sendMailMock.mock.calls[0][0]
    expect(sent).not.toHaveProperty('cc')
    expect(sent).not.toHaveProperty('bcc')
    expect(Object.keys(sent).filter((k) => ['to', 'cc', 'bcc'].includes(k))).toEqual(['to'])
  })

  test('발신자는 기본적으로 상수 표시이름 + SMTP_USER 주소', async () => {
    configure()
    await sendShareMail(RECIPIENT, CONTENT)
    expect(sendMailMock.mock.calls[0][0].from).toBe('VoiceVault <owner@gmail.com>')
  })

  test('SMTP_FROM이 안전한 형식이면 그 값을 쓴다', async () => {
    configure({ SMTP_FROM: '"내 앱" <no-reply@example.com>' })
    await sendShareMail(RECIPIENT, CONTENT)
    expect(sendMailMock.mock.calls[0][0].from).toBe('내 앱 <no-reply@example.com>')
  })

  test('SMTP_FROM 형식이 깨져 있으면 폴백한다', async () => {
    configure({ SMTP_FROM: 'not-an-address' })
    await sendShareMail(RECIPIENT, CONTENT)
    expect(sendMailMock.mock.calls[0][0].from).toBe('VoiceVault <owner@gmail.com>')
  })
})

describe('미설정 — 기능이 꺼진 상태 (skipped)', () => {
  test.each(['SMTP_USER', 'SMTP_PASS'])('%s가 비면 시도조차 하지 않는다', async (key) => {
    configure({ [key]: '' })
    const r = await sendShareMail(RECIPIENT, CONTENT)
    expect(r).toEqual({ ok: false, skipped: true })
    expect(sendMailMock).not.toHaveBeenCalled()
  })

  test('env를 전혀 설정하지 않아도 예외를 던지지 않는다(자격증명 없이 배포 가능)', async () => {
    const r = await sendShareMail(RECIPIENT, CONTENT)
    expect(r).toEqual({ ok: false, skipped: true })
    expect(createTransportMock).not.toHaveBeenCalled()
  })

  test('SMTP_USER 형식이 헤더에 안전하지 않으면 끈다', async () => {
    configure({ SMTP_USER: 'a@b.com, evil@x.com' })
    const r = await sendShareMail(RECIPIENT, CONTENT)
    expect(r.skipped).toBe(true)
  })

  test('SMTP_PORT가 숫자가 아니면 끈다', async () => {
    configure({ SMTP_PORT: 'abc' })
    expect((await sendShareMail(RECIPIENT, CONTENT)).skipped).toBe(true)
  })
})

describe('실패를 성공으로 보이지 않게 (T-007과 동일 원칙)', () => {
  test('SMTP 예외 → { ok:false }이고 skipped가 아니다(폴백 대상)', async () => {
    configure()
    sendMailMock.mockRejectedValue(new Error('connect ETIMEDOUT 142.250.0.1:587'))
    const r = await sendShareMail(RECIPIENT, CONTENT)
    expect(r.ok).toBe(false)
    expect(r.skipped).toBeUndefined()
    expect(r.error).toContain('ETIMEDOUT')
  })

  test('SMTP가 주소를 거절하면 성공으로 보고하지 않는다', async () => {
    configure()
    sendMailMock.mockResolvedValue({ rejected: [RECIPIENT] })
    const r = await sendShareMail(RECIPIENT, CONTENT)
    expect(r.ok).toBe(false)
    expect(r.error).toContain('rejected')
  })

  test('rejected가 빈 배열이면 성공', async () => {
    configure()
    sendMailMock.mockResolvedValue({ rejected: [] })
    expect((await sendShareMail(RECIPIENT, CONTENT)).ok).toBe(true)
  })

  test('nodemailer를 해석하지 못하면 실패로 보고한다', async () => {
    configure()
    createTransportMock.mockReturnValueOnce(undefined as never)
    const r = await sendShareMail(RECIPIENT, CONTENT)
    expect(r.ok).toBe(false)
  })
})

describe('비밀값 노출 방지', () => {
  test('오류 문자열·로그에 SMTP 비밀번호가 남지 않는다', async () => {
    configure()
    sendMailMock.mockRejectedValue(new Error('535 auth failed for abcdefghijklmnop'))
    const r = await sendShareMail(RECIPIENT, CONTENT)
    expect(r.error).not.toContain('abcdefghijklmnop')
    expect(r.error).toContain('***')
    const logged = errSpy.mock.calls.map((c) => c.map(String).join(' ')).join('\n')
    expect(logged).not.toContain('abcdefghijklmnop')
  })
})

describe('연결 위생', () => {
  test('타임아웃을 설정해 요청이 무한정 끌려가지 않게 한다', async () => {
    configure()
    await sendShareMail(RECIPIENT, CONTENT)
    const opts = createTransportMock.mock.calls[0][0] as unknown as Record<string, number>
    expect(opts.connectionTimeout).toBeGreaterThan(0)
    expect(opts.greetingTimeout).toBeGreaterThan(0)
    expect(opts.socketTimeout).toBeGreaterThan(0)
  })

  test('465는 secure, 587은 STARTTLS', async () => {
    configure({ SMTP_PORT: '465' })
    await sendShareMail(RECIPIENT, CONTENT)
    expect((createTransportMock.mock.calls[0][0] as unknown as { secure: boolean }).secure).toBe(true)

    createTransportMock.mockClear()
    configure({ SMTP_PORT: '587' })
    await sendShareMail(RECIPIENT, CONTENT)
    expect((createTransportMock.mock.calls[0][0] as unknown as { secure: boolean }).secure).toBe(false)
  })

  test('성공·실패 어느 쪽이든 transport를 닫는다', async () => {
    configure()
    await sendShareMail(RECIPIENT, CONTENT)
    expect(closeMock).toHaveBeenCalled()

    closeMock.mockClear()
    sendMailMock.mockRejectedValue(new Error('boom'))
    await sendShareMail(RECIPIENT, CONTENT)
    expect(closeMock).toHaveBeenCalled()
  })
})

describe('제목 정규화 — 발송 직전 2차 방어', () => {
  test('호출부가 놓친 CRLF도 발송 직전에 제거된다', async () => {
    configure()
    await sendShareMail(RECIPIENT, { ...CONTENT, subject: '공유\r\nBcc: evil@x.com' })
    expect(sendMailMock.mock.calls[0][0].subject).not.toMatch(/[\r\n]/)
  })

  test('제목이 비면 대체 문구를 넣는다', async () => {
    configure()
    await sendShareMail(RECIPIENT, { ...CONTENT, subject: '  ' })
    expect(sendMailMock.mock.calls[0][0].subject).toBe('공유 알림')
  })
})
