/**
 * `/api/admin/keys*` 전용 OWNER 세션 가드 — 초대코드 게이트(가입 단계)와는 별개로,
 * 이미 로그인한 사용자 중 `role === 'OWNER'`만 통과시킨다(task-007 "OWNER 세션 전용" 요구).
 * `src/app/api/knowledge-sources/_lib/*` 등 기존 라우트 전용 `_lib/` 컨벤션을 그대로 따른다.
 */
import { NextResponse } from 'next/server'
import { auth } from '@/lib/auth'
import type { AppSession } from '@/lib/auth'

export async function requireOwnerSession(): Promise<
  { session: NonNullable<AppSession> } | { response: NextResponse }
> {
  const session = await auth()
  if (!session) {
    return { response: NextResponse.json({ ok: false, error: 'unauthorized' }, { status: 401 }) }
  }
  if (session.user.role !== 'OWNER') {
    return { response: NextResponse.json({ ok: false, error: 'forbidden — OWNER only' }, { status: 403 }) }
  }
  return { session }
}
