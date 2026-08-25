/**
 * OAuth 사용자 조회/연결/생성 — Prisma 기반.
 *
 * StockInvest T-009의 `decide.ts` 판정 순서를 그대로 따른다(계정 탈취 방지 핵심 순서):
 *   1) (provider, oauthId) 일치 → 기존 소셜 계정, 바로 로그인
 *   2) 미검증 이메일 → 여기서 끝(연결도 생성도 안 함, 콜백 라우트가 처리)
 *   3) 검증된 이메일이 기존 계정과 일치 → 소셜 신원을 연결(Owner seed 계정이 이 경로로
 *      최초 로그인 시 매칭된다 — 계획서 "Owner 계정" 절)
 *   4) 그 외 → 신규. 초대코드 게이트를 통과해야 계정이 생성된다(콜백 라우트가 판단).
 */
import { prisma } from '@/lib/db'
import type { OAuthProfile } from '@/lib/auth/oauth/providers'

export interface OAuthUser {
  id: string
  email: string
  name: string | null
  role: string
}

const SELECT = { id: true, email: true, name: true, role: true } as const

export async function findUserByOAuth(providerId: string): Promise<OAuthUser | null> {
  return prisma.user.findUnique({
    where: { provider_oauthId: { provider: 'google', oauthId: providerId } },
    select: SELECT,
  })
}

export async function findUserByEmail(email: string): Promise<(OAuthUser & { oauthId: string | null }) | null> {
  return prisma.user.findUnique({
    where: { email },
    select: { ...SELECT, oauthId: true },
  })
}

/** 검증된 이메일이 가리키는 기존 계정에 이 소셜 신원을 연결(Owner seed 최초 로그인 포함). */
export async function linkOAuthToUser(userId: string, profile: OAuthProfile): Promise<OAuthUser> {
  return prisma.user.update({
    where: { id: userId },
    data: {
      oauthId: profile.providerId,
      name: undefined, // 기존 이름을 덮어쓰지 않는다 — Owner가 seed 시 지정한 이름 유지.
      image: profile.avatar ?? undefined,
      emailVerified: new Date(),
    },
    select: SELECT,
  })
}

/** 신규 가입(초대코드 게이트를 통과한 뒤에만 호출) — MEMBER role로 생성. */
export async function createOAuthUser(profile: OAuthProfile): Promise<OAuthUser> {
  return prisma.user.create({
    data: {
      email: profile.email,
      name: profile.name,
      image: profile.avatar,
      provider: 'google',
      oauthId: profile.providerId,
      role: 'MEMBER',
      emailVerified: new Date(),
    },
    select: SELECT,
  })
}

/** 로그 노출용 마스킹 — 서버 로그에도 이메일 전체를 남기지 않는다. */
export function maskEmail(email: string): string {
  const at = email.indexOf('@')
  if (at <= 1) return '***' + email.slice(at)
  return `${email[0]}***${email.slice(at - 1)}`
}
