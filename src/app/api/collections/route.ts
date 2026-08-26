/**
 * GET /api/collections — 로그인 사용자의 SmartCollection 목록.
 * POST /api/collections — 생성(name + filterJson, ajv 쓰기 검증 — task-004 analyst 산출물2).
 */
import { NextResponse } from 'next/server'
import type { NextRequest } from 'next/server'
import type { Prisma } from '@prisma/client'
import { auth } from '@/lib/auth'
import { prisma } from '@/lib/db'
import { validateFilterJson } from './_lib/filter'
import { baseBuilder } from '@/lib/vault/baseBuilder'

export const dynamic = 'force-dynamic'

export async function GET() {
  const session = await auth()
  if (!session) return NextResponse.json({ ok: false, error: 'unauthorized' }, { status: 401 })

  const collections = await prisma.smartCollection.findMany({
    where: { userId: session.user.id },
    orderBy: { createdAt: 'desc' },
  })

  return NextResponse.json({ ok: true, collections })
}

export async function POST(req: NextRequest) {
  const session = await auth()
  if (!session) return NextResponse.json({ ok: false, error: 'unauthorized' }, { status: 401 })

  const body = (await req.json().catch(() => ({}))) as { name?: unknown; filterJson?: unknown }
  const name = typeof body.name === 'string' ? body.name.trim().normalize('NFC') : ''
  if (!name) return NextResponse.json({ ok: false, error: 'name은 필수입니다' }, { status: 400 })

  const result = validateFilterJson(body.filterJson ?? {})
  if (!result.ok) {
    return NextResponse.json({ ok: false, error: 'filterJson이 올바르지 않습니다', details: result.errors }, { status: 400 })
  }

  const collection = await prisma.smartCollection.create({
    data: { userId: session.user.id, name, filterJson: result.filter as Prisma.InputJsonValue },
  })

  // fire-and-forget — task-005 "SmartCollection 생성/수정 시 .base 파일도 함께 갱신".
  baseBuilder(session.user.id).catch((e) => {
    console.error(`[api/collections] .base 갱신 실패 user=${session.user.id}`, e)
  })

  return NextResponse.json({ ok: true, collection }, { status: 201 })
}
