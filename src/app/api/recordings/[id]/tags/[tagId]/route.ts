/**
 * DELETE /api/recordings/[id]/tags/[tagId] — 녹음에서 태그 하나를 분리한다(태그 자체는
 * 삭제하지 않는다 — `RecordingTag` 링크만 제거).
 */
import { NextResponse } from 'next/server'
import type { NextRequest } from 'next/server'
import { auth } from '@/lib/auth'
import { prisma } from '@/lib/db'

export const dynamic = 'force-dynamic'

export async function DELETE(_req: NextRequest, { params }: { params: Promise<{ id: string; tagId: string }> }) {
  const session = await auth()
  if (!session) return NextResponse.json({ ok: false, error: 'unauthorized' }, { status: 401 })

  const { id, tagId } = await params
  const recording = await prisma.recording.findUnique({ where: { id }, select: { userId: true } })
  if (!recording || recording.userId !== session.user.id) {
    return NextResponse.json({ ok: false, error: 'not found' }, { status: 404 })
  }

  await prisma.recordingTag.deleteMany({ where: { recordingId: id, tagId } })
  return NextResponse.json({ ok: true })
}
