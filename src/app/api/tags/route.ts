/**
 * GET /api/tags — 로그인 사용자의 태그 전체 목록.
 * POST /api/tags — 태그 직접 생성(자동 매칭 후보의 "신규 태그 후보" 승인 시에도 이 경로를
 * 재사용한다 — `RecordingTag` 삽입은 항상 사용자 확정 액션에서만, task-004 analyst 산출물1
 * "confidence 게이트 → 행동 매핑").
 */
import { NextResponse } from 'next/server'
import type { NextRequest } from 'next/server'
import { Prisma } from '@prisma/client'
import { auth } from '@/lib/auth'
import { prisma } from '@/lib/db'

export const dynamic = 'force-dynamic'

export async function GET() {
  const session = await auth()
  if (!session) return NextResponse.json({ ok: false, error: 'unauthorized' }, { status: 401 })

  const tags = await prisma.tag.findMany({
    where: { userId: session.user.id },
    orderBy: { name: 'asc' },
  })

  return NextResponse.json({ ok: true, tags })
}

export async function POST(req: NextRequest) {
  const session = await auth()
  if (!session) return NextResponse.json({ ok: false, error: 'unauthorized' }, { status: 401 })

  const body = (await req.json().catch(() => ({}))) as { name?: unknown; namespace?: unknown }
  // 적용 지점 ④ — name을 NFC로 저장(`@@unique([userId, name])` 중복 판정도 NFC 기준이 되도록).
  const name = typeof body.name === 'string' ? body.name.trim().normalize('NFC') : ''
  const namespace = typeof body.namespace === 'string' && body.namespace.trim() ? body.namespace.trim() : null
  if (!name) return NextResponse.json({ ok: false, error: 'name은 필수입니다' }, { status: 400 })

  try {
    const tag = await prisma.tag.create({
      data: { userId: session.user.id, name, namespace },
    })
    return NextResponse.json({ ok: true, tag }, { status: 201 })
  } catch (e) {
    if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002') {
      // 이미 같은 이름의 태그가 있으면 그 태그를 그대로 반환(재시도 편의 — 중복 생성 방지).
      const existing = await prisma.tag.findUnique({ where: { userId_name: { userId: session.user.id, name } } })
      if (existing) return NextResponse.json({ ok: true, tag: existing }, { status: 200 })
    }
    throw e
  }
}
