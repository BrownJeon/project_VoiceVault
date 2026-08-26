/**
 * PATCH /api/tags/[id] — 태그 이름 변경(본인 소유만).
 * DELETE /api/tags/[id] — 태그 삭제. `RecordingTag`/`KnowledgeSourceTag`는 `onDelete: Cascade`라
 * 연결이 함께 정리된다. SmartCollection.filterJson에 이 tagId가 남아있어도 조회 시 매칭 0건
 * 취급일 뿐 오류가 아니다(task-004 analyst 산출물2 — v1은 정리하지 않음).
 */
import { NextResponse } from 'next/server'
import type { NextRequest } from 'next/server'
import { Prisma } from '@prisma/client'
import { auth } from '@/lib/auth'
import { prisma } from '@/lib/db'

export const dynamic = 'force-dynamic'

export async function PATCH(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const session = await auth()
  if (!session) return NextResponse.json({ ok: false, error: 'unauthorized' }, { status: 401 })

  const { id } = await params
  const existing = await prisma.tag.findUnique({ where: { id } })
  if (!existing || existing.userId !== session.user.id) {
    return NextResponse.json({ ok: false, error: 'not found' }, { status: 404 })
  }

  const body = (await req.json().catch(() => ({}))) as { name?: unknown; namespace?: unknown }
  const data: Prisma.TagUpdateInput = {}
  if (typeof body.name === 'string' && body.name.trim()) {
    data.name = body.name.trim().normalize('NFC')
  }
  if ('namespace' in body) {
    data.namespace = typeof body.namespace === 'string' && body.namespace.trim() ? body.namespace.trim() : null
  }

  try {
    const tag = await prisma.tag.update({ where: { id }, data })
    return NextResponse.json({ ok: true, tag })
  } catch (e) {
    if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002') {
      return NextResponse.json({ ok: false, error: '같은 이름의 태그가 이미 있습니다' }, { status: 409 })
    }
    throw e
  }
}

export async function DELETE(_req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const session = await auth()
  if (!session) return NextResponse.json({ ok: false, error: 'unauthorized' }, { status: 401 })

  const { id } = await params
  const existing = await prisma.tag.findUnique({ where: { id } })
  if (!existing || existing.userId !== session.user.id) {
    return NextResponse.json({ ok: false, error: 'not found' }, { status: 404 })
  }

  await prisma.tag.delete({ where: { id } })
  return NextResponse.json({ ok: true })
}
