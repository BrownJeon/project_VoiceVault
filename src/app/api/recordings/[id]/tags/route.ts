/**
 * GET /api/recordings/[id]/tags — 녹음에 부착된 태그 목록.
 * POST /api/recordings/[id]/tags — `/api/tags/suggest` 후보(또는 태그 관리 화면)에서 사용자가
 * 확정한 태그를 부착한다. `tagIds`(기존 태그)와 `newTagNames`(신규 태그 후보 승인분)를 동시에
 * 받는다 — 신규 태그는 여기서 먼저 생성한 뒤 부착한다(자동 매칭 단계에서는 절대 생성하지
 * 않는다는 원칙, task-004 analyst 산출물1).
 */
import { NextResponse } from 'next/server'
import type { NextRequest } from 'next/server'
import { auth } from '@/lib/auth'
import { prisma } from '@/lib/db'

export const dynamic = 'force-dynamic'

async function loadOwnedRecording(id: string, userId: string) {
  const recording = await prisma.recording.findUnique({ where: { id }, select: { id: true, userId: true } })
  if (!recording || recording.userId !== userId) return null
  return recording
}

export async function GET(_req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const session = await auth()
  if (!session) return NextResponse.json({ ok: false, error: 'unauthorized' }, { status: 401 })

  const { id } = await params
  const recording = await loadOwnedRecording(id, session.user.id)
  if (!recording) return NextResponse.json({ ok: false, error: 'not found' }, { status: 404 })

  const links = await prisma.recordingTag.findMany({
    where: { recordingId: id },
    include: { tag: true },
  })

  return NextResponse.json({ ok: true, tags: links.map((l) => l.tag) })
}

export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const session = await auth()
  if (!session) return NextResponse.json({ ok: false, error: 'unauthorized' }, { status: 401 })

  const { id } = await params
  const recording = await loadOwnedRecording(id, session.user.id)
  if (!recording) return NextResponse.json({ ok: false, error: 'not found' }, { status: 404 })

  const body = (await req.json().catch(() => ({}))) as { tagIds?: unknown; newTagNames?: unknown }
  const tagIds = Array.isArray(body.tagIds) ? body.tagIds.filter((v): v is string => typeof v === 'string') : []
  const newTagNames = Array.isArray(body.newTagNames)
    ? body.newTagNames
        .filter((v): v is string => typeof v === 'string')
        .map((n) => n.trim().normalize('NFC'))
        .filter((n) => n.length > 0)
    : []

  if (tagIds.length === 0 && newTagNames.length === 0) {
    return NextResponse.json({ ok: false, error: 'tagIds 또는 newTagNames 중 하나는 필요합니다' }, { status: 400 })
  }

  // 새 태그 이름은 upsert로 생성(이미 있으면 그대로 재사용 — 자동매칭이 놓친 exact 중복 방지).
  const createdOrFound = await Promise.all(
    newTagNames.map((name) =>
      prisma.tag.upsert({
        where: { userId_name: { userId: session.user.id, name } },
        update: {},
        create: { userId: session.user.id, name },
      }),
    ),
  )

  const finalTagIds = [...new Set([...tagIds, ...createdOrFound.map((t) => t.id)])]

  // 본인 소유 태그만 부착 허용(다른 사용자 tagId를 tagIds에 섞어 보내는 시도 방지).
  const owned = await prisma.tag.findMany({ where: { id: { in: finalTagIds }, userId: session.user.id }, select: { id: true } })
  const ownedIds = new Set(owned.map((t) => t.id))

  await prisma.$transaction(
    [...ownedIds].map((tagId) =>
      prisma.recordingTag.upsert({
        where: { recordingId_tagId: { recordingId: id, tagId } },
        update: {},
        create: { recordingId: id, tagId },
      }),
    ),
  )

  const links = await prisma.recordingTag.findMany({ where: { recordingId: id }, include: { tag: true } })
  return NextResponse.json({ ok: true, tags: links.map((l) => l.tag) })
}
