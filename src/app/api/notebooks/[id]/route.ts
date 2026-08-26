/**
 * GET /api/notebooks/[id] — 노트북 상세 + 소속 녹음 목록(본인 소유만).
 * PATCH /api/notebooks/[id] — 이름 변경.
 * DELETE /api/notebooks/[id] — 삭제. Recording.notebookId/KnowledgeSource.notebookId는
 * `onDelete: SetNull`이라 소속 레코드는 노트북 미지정 상태로 남고 삭제되지 않는다.
 */
import { NextResponse } from 'next/server'
import type { NextRequest } from 'next/server'
import { auth } from '@/lib/auth'
import { prisma } from '@/lib/db'
import { mocBuilder } from '@/lib/vault/mocBuilder'

export const dynamic = 'force-dynamic'

export async function GET(_req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const session = await auth()
  if (!session) return NextResponse.json({ ok: false, error: 'unauthorized' }, { status: 401 })

  const { id } = await params
  const notebook = await prisma.notebook.findUnique({
    where: { id },
    include: {
      recordings: { orderBy: { createdAt: 'desc' }, select: { id: true, title: true, status: true, createdAt: true } },
    },
  })

  if (!notebook || notebook.userId !== session.user.id) {
    return NextResponse.json({ ok: false, error: 'not found' }, { status: 404 })
  }

  return NextResponse.json({ ok: true, notebook })
}

export async function PATCH(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const session = await auth()
  if (!session) return NextResponse.json({ ok: false, error: 'unauthorized' }, { status: 401 })

  const { id } = await params
  const existing = await prisma.notebook.findUnique({ where: { id } })
  if (!existing || existing.userId !== session.user.id) {
    return NextResponse.json({ ok: false, error: 'not found' }, { status: 404 })
  }

  const body = (await req.json().catch(() => ({}))) as { name?: unknown }
  const name = typeof body.name === 'string' ? body.name.trim().normalize('NFC') : ''
  if (!name) return NextResponse.json({ ok: false, error: 'name은 필수입니다' }, { status: 400 })

  const notebook = await prisma.notebook.update({ where: { id }, data: { name } })

  // fire-and-forget — task-005 "노트북 생성/이름변경 시 MOC 동기화". mocBuilder는 전량
  // 재생성이라 옛 slug 기반 MOC 파일도 고아 스윕으로 함께 정리된다(analyst 산출물5).
  // 단, 이미 생성된 원자 노트의 실제 파일 위치는 여기서 옮기지 않는다 — 다음 Analysis
  // DONE 시점에 noteBuilder가 재실행되며 자연스럽게 새 폴더로 이동한다(위키링크는
  // basename 기반이라 그 사이에도 깨지지 않음). analyst 스펙에 이 부분 방침이 없어
  // developer가 정하고 기록한다(developer.md 위임 범위).
  mocBuilder(session.user.id).catch((e) => {
    console.error(`[api/notebooks/${id}] MOC 갱신 실패 user=${session.user.id}`, e)
  })

  return NextResponse.json({ ok: true, notebook })
}

export async function DELETE(_req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const session = await auth()
  if (!session) return NextResponse.json({ ok: false, error: 'unauthorized' }, { status: 401 })

  const { id } = await params
  const existing = await prisma.notebook.findUnique({ where: { id } })
  if (!existing || existing.userId !== session.user.id) {
    return NextResponse.json({ ok: false, error: 'not found' }, { status: 404 })
  }

  await prisma.notebook.delete({ where: { id } })

  // fire-and-forget — 삭제된 노트북의 MOC 파일을 즉시 고아 스윕한다.
  mocBuilder(session.user.id).catch((e) => {
    console.error(`[api/notebooks/${id}] MOC 갱신 실패(삭제) user=${session.user.id}`, e)
  })

  return NextResponse.json({ ok: true })
}
