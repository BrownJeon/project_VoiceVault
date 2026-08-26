/**
 * GET /api/ask/threads/[threadId] — 스레드 상세(메시지 전체, createdAt 오름차순).
 * DELETE /api/ask/threads/[threadId] — 스레드 삭제(메시지는 `onDelete: Cascade`로 함께 삭제).
 *
 * OWNER 전용 게이트는 `threads/route.ts` 상단 주석 참고 — 이 파일도 동일 원칙.
 */
import { NextResponse } from 'next/server'
import type { NextRequest } from 'next/server'
import { auth } from '@/lib/auth'
import { prisma } from '@/lib/db'

export const dynamic = 'force-dynamic'

async function loadOwnedThread(threadId: string, userId: string) {
  const thread = await prisma.qaThread.findUnique({ where: { id: threadId } })
  if (!thread || thread.userId !== userId) return null
  return thread
}

export async function GET(_req: NextRequest, { params }: { params: Promise<{ threadId: string }> }) {
  const session = await auth()
  if (!session) return NextResponse.json({ ok: false, error: 'unauthorized' }, { status: 401 })
  if (session.user.role !== 'OWNER') {
    return NextResponse.json({ ok: false, error: 'Ask Q&A는 OWNER 전용 기능입니다' }, { status: 403 })
  }

  const { threadId } = await params
  const thread = await loadOwnedThread(threadId, session.user.id)
  if (!thread) return NextResponse.json({ ok: false, error: 'not found' }, { status: 404 })

  const messages = await prisma.qaMessage.findMany({
    where: { threadId },
    orderBy: { createdAt: 'asc' },
  })

  return NextResponse.json({ ok: true, thread, messages })
}

export async function DELETE(_req: NextRequest, { params }: { params: Promise<{ threadId: string }> }) {
  const session = await auth()
  if (!session) return NextResponse.json({ ok: false, error: 'unauthorized' }, { status: 401 })
  if (session.user.role !== 'OWNER') {
    return NextResponse.json({ ok: false, error: 'Ask Q&A는 OWNER 전용 기능입니다' }, { status: 403 })
  }

  const { threadId } = await params
  const thread = await loadOwnedThread(threadId, session.user.id)
  if (!thread) return NextResponse.json({ ok: false, error: 'not found' }, { status: 404 })

  await prisma.qaThread.delete({ where: { id: threadId } })
  return NextResponse.json({ ok: true })
}
