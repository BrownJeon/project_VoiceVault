/**
 * GET /api/auth/pending — 초대코드 대기 상태 표시용 요약.
 * 대기 쿠키는 httpOnly라 `/invite` 화면이 직접 읽을 수 없으므로, provider·email 등
 * 표시용 정보만 이 엔드포인트로 돌려준다(StockInvest `oauth-pending` 라우트와 동일 목적).
 */
import { NextResponse } from 'next/server'
import type { NextRequest } from 'next/server'
import { isInviteRequired } from '@/lib/auth/signup-gate'
import { OAUTH_PENDING_COOKIE, verifyPendingSignup } from '@/lib/auth/oauth/pending'

export const dynamic = 'force-dynamic'

export async function GET(req: NextRequest) {
  const token = req.cookies.get(OAUTH_PENDING_COOKIE)?.value ?? null
  const verified = verifyPendingSignup(token)
  if (!verified.ok) {
    return NextResponse.json({ ok: false, error: verified.reason }, { status: 400 })
  }
  return NextResponse.json({
    ok: true,
    provider: 'google',
    providerLabel: 'Google',
    email: verified.pending.email,
    inviteRequired: isInviteRequired(),
  })
}
