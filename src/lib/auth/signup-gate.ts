/**
 * 가입 게이트 — 초대 코드. StockInvest `src/lib/auth/signup-gate.ts`를 그대로 이식
 * (task-001 지시사항 그대로 이식 대상).
 *
 * 동작:
 *   - `SIGNUP_INVITE_CODE` 설정됨  → 가입 시 코드 필수. 불일치면 거부.
 *   - `SIGNUP_INVITE_CODE` 미설정 → 가입 개방. 대신 부팅/시도마다 경고를 크게 남긴다.
 *
 * 비교는 `crypto.timingSafeEqual`. 길이 정보까지 감추려고 양쪽을 SHA-256으로 고정
 * 길이화한 뒤 비교한다(원문을 그대로 비교하면 길이가 다를 때 즉시 false라 길이가 샌다).
 */
import { createHash, timingSafeEqual } from 'node:crypto'

/** 초대 코드 설정 여부 (값은 노출하지 않는다). */
export function isInviteRequired(): boolean {
  const v = process.env.SIGNUP_INVITE_CODE
  return typeof v === 'string' && v.trim().length > 0
}

/** 길이 정보까지 감춘 상수시간 문자열 비교. */
export function timingSafeEqualStr(a: string, b: string): boolean {
  const ha = createHash('sha256').update(a, 'utf8').digest()
  const hb = createHash('sha256').update(b, 'utf8').digest()
  return timingSafeEqual(ha, hb)
}

export type InviteCheck = { ok: true; gate: 'invite_required' | 'open' } | { ok: false; error: string }

let openWarningLogged = false

/** 초대 코드 미설정 상태를 한 번은 크게 알린다(프로세스당 1회). */
export function warnIfSignupOpen(): void {
  if (openWarningLogged || isInviteRequired()) return
  openWarningLogged = true
  console.warn(
    '\n' +
      '████████████████████████████████████████████████████████████████\n' +
      '█ [auth] 경고 — SIGNUP_INVITE_CODE 미설정: 회원가입이 개방돼 있습니다. █\n' +
      '████████████████████████████████████████████████████████████████\n' +
      '누구나 Google 계정으로 가입할 수 있는 상태입니다. 서버 .env에 SIGNUP_INVITE_CODE를\n' +
      '설정하고 재시작하면 초대 코드를 아는 사람만 가입할 수 있습니다.\n',
  )
}

/** 테스트 전용 — 1회성 경고 플래그 초기화. */
export function resetSignupGateWarning(): void {
  openWarningLogged = false
}

/** 가입 시도의 초대 코드 검사. 미설정 상태면 통과시키되 시도마다 경고 로그를 남긴다(입력값은 로그하지 않는다). */
export function checkSignupInvite(given: unknown): InviteCheck {
  const expected = process.env.SIGNUP_INVITE_CODE
  if (typeof expected !== 'string' || expected.trim().length === 0) {
    console.warn('[auth] 회원가입 개방 상태에서 가입 시도 — SIGNUP_INVITE_CODE 미설정')
    return { ok: true, gate: 'open' }
  }
  const code = typeof given === 'string' ? given.trim() : ''
  if (code.length === 0) return { ok: false, error: '초대 코드를 입력하세요' }
  if (!timingSafeEqualStr(code, expected.trim())) {
    return { ok: false, error: '초대 코드가 올바르지 않습니다' }
  }
  return { ok: true, gate: 'invite_required' }
}

// 모듈이 처음 로드되는 시점(= 가입 경로가 처음 사용되는 서버 부팅 직후)에 1회 경고한다.
if (process.env.NODE_ENV !== 'test') warnIfSignupOpen()
