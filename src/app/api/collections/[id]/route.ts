/**
 * GET /api/collections/[id] — SmartCollection 상세(본인 소유만).
 * PATCH /api/collections/[id] — name/filterJson 수정.
 * DELETE /api/collections/[id] — 삭제.
 */
import { NextResponse } from 'next/server'
import type { NextRequest } from 'next/server'
import type { Prisma } from '@prisma/client'
import { auth } from '@/lib/auth'
import { prisma } from '@/lib/db'
import { validateFilterJson } from '../_lib/filter'
import { baseBuilder } from '@/lib/vault/baseBuilder'

export const dynamic = 'force-dynamic'

export async function GET(_req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const session = await auth()
  if (!session) return NextResponse.json({ ok: false, error: 'unauthorized' }, { status: 401 })

  const { id } = await params
  const collection = await prisma.smartCollection.findUnique({ where: { id } })
  if (!collection || collection.userId !== session.user.id) {
    return NextResponse.json({ ok: false, error: 'not found' }, { status: 404 })
  }

  return NextResponse.json({ ok: true, collection })
}

export async function PATCH(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const session = await auth()
  if (!session) return NextResponse.json({ ok: false, error: 'unauthorized' }, { status: 401 })

  const { id } = await params
  const existing = await prisma.smartCollection.findUnique({ where: { id } })
  if (!existing || existing.userId !== session.user.id) {
    return NextResponse.json({ ok: false, error: 'not found' }, { status: 404 })
  }

  const body = (await req.json().catch(() => ({}))) as { name?: unknown; filterJson?: unknown }
  const data: Prisma.SmartCollectionUpdateInput = {}

  if (typeof body.name === 'string' && body.name.trim()) {
    data.name = body.name.trim().normalize('NFC')
  }
  if (body.filterJson !== undefined) {
    const result = validateFilterJson(body.filterJson)
    if (!result.ok) {
      return NextResponse.json({ ok: false, error: 'filterJson이 올바르지 않습니다', details: result.errors }, { status: 400 })
    }
    data.filterJson = result.filter as Prisma.InputJsonValue
  }

  const collection = await prisma.smartCollection.update({ where: { id }, data })

  // fire-and-forget — task-005 "SmartCollection 생성/수정 시 .base 파일도 함께 갱신".
  baseBuilder(session.user.id).catch((e) => {
    console.error(`[api/collections/${id}] .base 갱신 실패 user=${session.user.id}`, e)
  })

  return NextResponse.json({ ok: true, collection })
}

export async function DELETE(_req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const session = await auth()
  if (!session) return NextResponse.json({ ok: false, error: 'unauthorized' }, { status: 401 })

  const { id } = await params
  const existing = await prisma.smartCollection.findUnique({ where: { id } })
  if (!existing || existing.userId !== session.user.id) {
    return NextResponse.json({ ok: false, error: 'not found' }, { status: 404 })
  }

  await prisma.smartCollection.delete({ where: { id } })

  // fire-and-forget — 삭제된 컬렉션의 .base 파일은 다음 재생성 시 고아 스윕으로 제거된다.
  baseBuilder(session.user.id).catch((e) => {
    console.error(`[api/collections/${id}] .base 갱신 실패(삭제) user=${session.user.id}`, e)
  })

  return NextResponse.json({ ok: true })
}
