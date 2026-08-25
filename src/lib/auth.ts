import { cookies } from 'next/headers'
import { SESSION_COOKIE_NAME, verifyJwt } from '@/lib/jwt'
import { prisma } from '@/lib/db'

/**
 * 커스텀 JWT(httpOnly 쿠키) 인증 — TheThinker `src/lib/auth.ts` 패턴 이식.
 *
 * 공개 계약: `export async function auth(): Promise<AppSession>`, 반환 모양
 * `{ user: { id, email, name, role } } | null`. `role`은 VoiceVault 고유 추가분 —
 * OWNER/MEMBER 분기가 페이지·API 라우트 전반에서 필요하기 때문(계획서 "결제 및 사용량
 * 과금" 절: "OWNER는 role만 확인하고 과금 로직을 건너뜀").
 *
 * 세션 토큰(JWT) payload는 `{ userId, email }`뿐이다 — payload를 얇게 유지하고, 매
 * `auth()` 호출마다 Prisma로 최신 name/role을 조회한다(권한이 바뀔 수 있는 필드를
 * 토큰에 캐싱하면 재로그인 전까지 오래된 role로 판정하는 사고가 난다).
 *
 * `src/lib/jwt.ts`(Edge Runtime 안전)와 달리 이 파일은 Prisma를 import하므로 Node.js
 * 런타임 전용이다 — `middleware.ts`가 이 파일을 import하지 않는 이유는 `src/lib/jwt.ts`
 * 상단 주석 참고.
 */
export type AppSession = {
  user: { id: string; email: string; name: string | null; role: string }
} | null

export async function auth(): Promise<AppSession> {
  const cookieStore = await cookies()
  const token = cookieStore.get(SESSION_COOKIE_NAME)?.value
  if (!token) return null

  const payload = await verifyJwt(token)
  if (!payload) return null

  try {
    const user = await prisma.user.findUnique({
      where: { id: payload.userId },
      select: { id: true, email: true, name: true, role: true },
    })
    // 토큰 발급 이후 계정이 삭제된 엣지 케이스 — 세션 없음으로 처리.
    if (!user) return null

    return { user: { id: user.id, email: user.email, name: user.name, role: user.role } }
  } catch (e) {
    console.error('[auth] failed to resolve session user', e)
    return null
  }
}
