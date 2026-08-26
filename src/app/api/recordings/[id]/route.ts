/**
 * GET /api/recordings/[id] — 녹음 상세(진행률 폴링 겸용). `(main)/recordings/[id]`
 * 페이지가 status가 UPLOADED/TRANSCRIBING인 동안 이 라우트를 주기적으로 폴링해
 * `transcript.progressPct`를 읽는다 — TRANSCRIBING 단계엔 segments가 아직 없어(파이프라인
 * 마지막 트랜잭션에서만 생성) 폴링 페이로드가 가볍다.
 */
import { NextResponse } from 'next/server'
import type { NextRequest } from 'next/server'
import { auth } from '@/lib/auth'
import { prisma } from '@/lib/db'

export const dynamic = 'force-dynamic'

export async function GET(_req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const session = await auth()
  if (!session) return NextResponse.json({ ok: false, error: 'unauthorized' }, { status: 401 })

  const { id } = await params
  const recording = await prisma.recording.findUnique({
    where: { id },
    include: {
      speakers: { orderBy: { label: 'asc' } },
      transcript: {
        include: { segments: { orderBy: { seq: 'asc' } } },
      },
      // task-003 — 템플릿 분석 결과 표시 UI가 이전 분석 이력을 함께 보여준다.
      analyses: {
        include: { template: { select: { id: true, name: true, category: true } } },
        orderBy: { createdAt: 'desc' },
      },
      // task-009 — 이미 생성된 마인드맵이 있으면 재생성 없이 바로 렌더링(MindMapPanel).
      mindMaps: { orderBy: { createdAt: 'desc' } },
    },
  })

  if (!recording || recording.userId !== session.user.id) {
    return NextResponse.json({ ok: false, error: 'not found' }, { status: 404 })
  }

  return NextResponse.json({ ok: true, recording })
}
