/**
 * `mail/config.ts` — SMTP 설정 판정 + `resolveMailFrom` 파싱 단위테스트.
 */
import { getSmtpConfig, isMailEnabled, resolveMailFrom, MAIL_FROM_NAME } from '../config'

const ENV_KEYS = ['SMTP_HOST', 'SMTP_PORT', 'SMTP_USER', 'SMTP_PASS', 'SMTP_FROM'] as const
let savedEnv: Record<string, string | undefined> = {}

function configure(over: Partial<Record<(typeof ENV_KEYS)[number], string>> = {}): void {
  process.env.SMTP_USER = 'owner@gmail.com'
  process.env.SMTP_PASS = 'abcdefghijklmnop'
  delete process.env.SMTP_HOST
  delete process.env.SMTP_PORT
  delete process.env.SMTP_FROM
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

describe('getSmtpConfig', () => {
  test('SMTP_USER/PASS만 있어도 기본 host/port로 활성화된다', () => {
    configure()
    const cfg = getSmtpConfig()
    expect(cfg).toEqual({ host: 'smtp.gmail.com', port: 587, secure: false, user: 'owner@gmail.com', pass: 'abcdefghijklmnop' })
  })

  test('SMTP_USER/PASS 중 하나라도 없으면 null', () => {
    configure({ SMTP_USER: '' })
    expect(getSmtpConfig()).toBeNull()
    configure({ SMTP_PASS: '' })
    expect(getSmtpConfig()).toBeNull()
  })

  test('포트 465는 secure:true', () => {
    configure({ SMTP_PORT: '465' })
    expect(getSmtpConfig()?.secure).toBe(true)
  })

  test('포트가 숫자가 아니면 null', () => {
    configure({ SMTP_PORT: 'abc' })
    expect(getSmtpConfig()).toBeNull()
  })

  test('SMTP_USER가 헤더에 안전하지 않으면(쉼표 등) null', () => {
    configure({ SMTP_USER: 'a@b.com, evil@x.com' })
    expect(getSmtpConfig()).toBeNull()
  })

  test('isMailEnabled는 getSmtpConfig 존재 여부와 동일 판정', () => {
    configure()
    expect(isMailEnabled()).toBe(true)
    configure({ SMTP_USER: '' })
    expect(isMailEnabled()).toBe(false)
  })
})

describe('resolveMailFrom', () => {
  test('SMTP_FROM 미설정 시 기본 이름 + smtpUser로 폴백', () => {
    delete process.env.SMTP_FROM
    expect(resolveMailFrom('owner@gmail.com')).toBe(`${MAIL_FROM_NAME} <owner@gmail.com>`)
  })

  test('"이름" <addr> 형식을 파싱한다', () => {
    process.env.SMTP_FROM = '"VoiceVault 공유" <no-reply@example.com>'
    expect(resolveMailFrom('owner@gmail.com')).toBe('VoiceVault 공유 <no-reply@example.com>')
  })

  test('따옴표 없는 이름 <addr> 형식도 파싱한다', () => {
    process.env.SMTP_FROM = 'VoiceVault <no-reply@example.com>'
    expect(resolveMailFrom('owner@gmail.com')).toBe('VoiceVault <no-reply@example.com>')
  })

  test('addr만 있는 형식도 허용한다', () => {
    process.env.SMTP_FROM = 'no-reply@example.com'
    expect(resolveMailFrom('owner@gmail.com')).toBe('no-reply@example.com')
  })

  test('addr 부분이 헤더에 안전하지 않으면 폴백', () => {
    process.env.SMTP_FROM = '"Name" <no-reply@example.com, evil@x.com>'
    expect(resolveMailFrom('owner@gmail.com')).toBe(`${MAIL_FROM_NAME} <owner@gmail.com>`)
  })

  test('완전히 형식이 아니면 폴백', () => {
    process.env.SMTP_FROM = 'not an email at all'
    expect(resolveMailFrom('owner@gmail.com')).toBe(`${MAIL_FROM_NAME} <owner@gmail.com>`)
  })

  test('표시 이름에 CRLF가 섞여도 헤더에는 제어문자가 남지 않는다(치환이 아니라 삭제)', () => {
    process.env.SMTP_FROM = 'Name\r\nBcc: evil@x.com <addr@example.com>'
    const out = resolveMailFrom('owner@gmail.com')
    expect(out).not.toMatch(/[\r\n]/)
    expect(out).toBe('NameBcc: evil@x.com <addr@example.com>')
  })

  test('주소 자체에 CRLF가 섞이면(꺾쇠 안) 폴백한다', () => {
    process.env.SMTP_FROM = 'Name <addr@example.com\r\nBcc:evil@x.com>'
    expect(resolveMailFrom('owner@gmail.com')).toBe(`${MAIL_FROM_NAME} <owner@gmail.com>`)
  })
})
