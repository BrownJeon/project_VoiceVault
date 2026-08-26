/**
 * POST /api/tags/suggest — 녹음 하나의 전사 부가정보(topic/issues)+분석 결과(keywords)에서
 * 키워드를 뽑아 `src/lib/tags/autoTag.ts`(task-004 analyst 산출물1)로 기존 태그와 매칭한
 * 후보 목록을 반환한다. 여기서는 어떤 `RecordingTag`도 만들지 않는다 — 실제 부착은
 * `POST /api/recordings/[id]/tags`(사용자 확정 액션)가 담당한다.
 */
import { NextResponse } from 'next/server'
import type { NextRequest } from 'next/server'
import { auth } from '@/lib/auth'
import { prisma } from '@/lib/db'
import { extractKeywordSources, matchKeywords } from '@/lib/tags/autoTag'

export const dynamic = 'force-dynamic'

export async function POST(req: NextRequest) {
  const session = await auth()
  if (!session) return NextResponse.json({ ok: false, error: 'unauthorized' }, { status: 401 })

  const body = (await req.json().catch(() => ({}))) as { recordingId?: unknown }
  const recordingId = typeof body.recordingId === 'string' ? body.recordingId : ''
  if (!recordingId) return NextResponse.json({ ok: false, error: 'recordingId는 필수입니다' }, { status: 400 })

  const recording = await prisma.recording.findUnique({
    where: { id: recordingId },
    select: { userId: true, topic: true, issues: true },
  })
  if (!recording || recording.userId !== session.user.id) {
    return NextResponse.json({ ok: false, error: 'not found' }, { status: 404 })
  }

  const [analyses, candidates] = await Promise.all([
    prisma.analysis.findMany({ where: { recordingId, status: 'DONE' }, select: { resultJson: true } }),
    prisma.tag.findMany({ where: { userId: session.user.id }, select: { id: true, name: true } }),
  ])

  const keywords = extractKeywordSources({
    topic: recording.topic,
    issues: recording.issues,
    resultJsons: analyses.map((a) => a.resultJson),
  })

  const suggestions = matchKeywords(keywords, candidates)
  return NextResponse.json({ ok: true, suggestions })
}
