/**
 * GET /api/notebooks — 로그인 사용자의 노트북(폴더) 목록(+ recordings 개수).
 * POST /api/notebooks — 노트북 생성.
 */
import { NextResponse } from 'next/server'
import type { NextRequest } from 'next/server'
import { auth } from '@/lib/auth'
import { prisma } from '@/lib/db'
import { mocBuilder } from '@/lib/vault/mocBuilder'

export const dynamic = 'force-dynamic'

export async function GET() {
  const session = await auth()
  if (!session) return NextResponse.json({ ok: false, error: 'unauthorized' }, { status: 401 })

  const notebooks = await prisma.notebook.findMany({
    where: { userId: session.user.id },
    orderBy: { createdAt: 'desc' },
    include: { _count: { select: { recordings: true } } },
  })

  return NextResponse.json({ ok: true, notebooks })
}

export async function POST(req: NextRequest) {
  const session = await auth()
  if (!session) return NextResponse.json({ ok: false, error: 'unauthorized' }, { status: 401 })

  const body = (await req.json().catch(() => ({}))) as { name?: unknown }
  const name = typeof body.name === 'string' ? body.name.trim().normalize('NFC') : ''
  if (!name) return NextResponse.json({ ok: false, error: 'name은 필수입니다' }, { status: 400 })

  const notebook = await prisma.notebook.create({
    data: { userId: session.user.id, name },
  })

  // fire-and-forget — task-005 "노트북 생성/이름변경 시 MOC 동기화".
  mocBuilder(session.user.id).catch((e) => {
    console.error(`[api/notebooks] MOC 갱신 실패 user=${session.user.id}`, e)
  })

  return NextResponse.json({ ok: true, notebook }, { status: 201 })
}
