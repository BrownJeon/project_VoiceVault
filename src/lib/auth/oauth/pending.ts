/**
 * 초대코드 대기 상태 — StockInvest T-009 `src/lib/auth/oauth/pending.ts`의 설계를 이식.
 *
 * **핵심 보증: 초대코드가 틀리면 계정이 만들어지지 않는다.** 그러려면 OAuth 인증 성공
 * 시점에 계정을 만들면 안 된다. 대신 검증된 신원을 짧은 수명 서명 토큰에 담아 httpOnly
 * 쿠키로 들려 보내고, 초대코드가 통과한 `POST /api/auth/complete`에서 처음 INSERT한다.
 *
 * StockInvest는 자체 HMAC 토큰 모듈(`oauth/token.ts`)을 새로 만들었지만, 이 프로젝트는
 * `state.ts`가 이미 `jsonwebtoken`을 쓰고 있으므로(계획서 "Google OAuth 코어" 절 — TheThinker
 * 패턴 재사용) 새 서드파티/커스텀 서명 모듈을 들이지 않고 `jsonwebtoken`을 그대로 쓴다.
 *
 * 임시 DB 행 대신 서명 쿠키를 쓰는 이유(StockInvest 설계 그대로): 가입 미완료 상태가
 * users 테이블에 남으면 중복 이메일·통계가 오염되고, 이탈 시 정리 배치가 또 필요해진다.
 * 서명 토큰은 만료되면 그냥 사라진다.
 *
 * 유효기간 15분 — 초대코드를 찾아 입력하기엔 넉넉하고, 탈취된 쿠키의 수명은 짧게.
 */
import jwt from 'jsonwebtoken'
import { parsePlatform, sanitizeNextPath, type AuthPlatform } from '@/lib/auth/oauth/next-path'
import type { OAuthProfile } from '@/lib/auth/oauth/providers'

export const OAUTH_PENDING_COOKIE = 'vv_oauth_pending'
export const OAUTH_PENDING_MAX_AGE_SEC = 15 * 60

function getPendingSecret(): string {
  const secret = process.env.JWT_SECRET
  if (!secret) throw new Error('JWT_SECRET environment variable is not set')
  return secret
}

interface PendingPayload {
  /** providerId */
  i: string
  /** email (정규화 완료) */
  e: string
  /** 표시용 이름 */
  nm: string
  /** avatar */
  av: string | null
  /** emailVerified — 토큰에도 실어 완료 시점에 다시 강제한다 */
  v: boolean
  /** 가입 후 돌아갈 내부 경로 */
  r: string
  /**
   * task-039 — 'app'이면 가입 완료 시 세션 쿠키 대신 1회용 코드 딥링크를 돌려준다.
   * 앱의 초대코드 화면은 **Custom Tab 안에서** 뜨므로 거기에 쿠키를 심어도 앱 WebView는
   * 로그아웃 상태 그대로다(§8-8).
   */
  pf?: AuthPlatform
}

export interface PendingSignup {
  providerId: string
  email: string
  name: string
  avatar: string | null
  emailVerified: boolean
  nextPath: string
  platform: AuthPlatform
}

export function signPendingSignup(
  profile: OAuthProfile,
  nextPath: string,
  platform: AuthPlatform = 'web',
): string {
  const payload: PendingPayload = {
    i: profile.providerId,
    e: profile.email,
    nm: profile.name,
    av: profile.avatar,
    v: profile.emailVerified === true,
    r: sanitizeNextPath(nextPath),
    pf: platform,
  }
  return jwt.sign(payload, getPendingSecret(), {
    expiresIn: OAUTH_PENDING_MAX_AGE_SEC,
    algorithm: 'HS256',
  })
}

export function getPendingCookieOptions() {
  return {
    httpOnly: true,
    secure: process.env.NODE_ENV === 'production',
    sameSite: 'lax' as const,
    path: '/',
    maxAge: OAUTH_PENDING_MAX_AGE_SEC,
  }
}

export function getClearPendingCookieOptions() {
  return { ...getPendingCookieOptions(), maxAge: 0 }
}

export type PendingFailReason = 'missing' | 'malformed' | 'bad_signature' | 'expired'
export type PendingVerifyResult = { ok: true; pending: PendingSignup } | { ok: false; reason: PendingFailReason }

export function verifyPendingSignup(token: string | null | undefined): PendingVerifyResult {
  if (!token) return { ok: false, reason: 'missing' }

  let payload: PendingPayload
  try {
    payload = jwt.verify(token, getPendingSecret(), { algorithms: ['HS256'] }) as PendingPayload
  } catch (e) {
    if (e instanceof jwt.TokenExpiredError) return { ok: false, reason: 'expired' }
    return { ok: false, reason: 'bad_signature' }
  }

  if (typeof payload?.i !== 'string' || payload.i.length === 0) return { ok: false, reason: 'malformed' }
  if (typeof payload?.e !== 'string' || payload.e.length === 0) return { ok: false, reason: 'malformed' }

  return {
    ok: true,
    pending: {
      providerId: payload.i,
      email: payload.e,
      name: typeof payload.nm === 'string' && payload.nm.length > 0 ? payload.nm : payload.e,
      avatar: typeof payload.av === 'string' ? payload.av : null,
      // 서명 토큰이라 위조는 불가능하지만, 타입이 어긋난 값이 true로 통과하지 않게 `=== true`.
      emailVerified: payload.v === true,
      nextPath: sanitizeNextPath(payload.r),
      // 필드가 없는 기존 토큰(배포 직전 발급분)은 web으로 수렴한다.
      platform: parsePlatform(payload.pf),
    },
  }
}
