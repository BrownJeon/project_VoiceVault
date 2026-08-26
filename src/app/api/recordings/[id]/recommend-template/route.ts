/**
 * POST /api/recordings/[id]/recommend-template — 전사 완료 직후 사용 가능한 템플릿(시스템
 * 6종 + 본인 정의) 중 top-2를 추천(task-003 analyst §4, developer 담당 "자동 추천 API").
 *
 * batch 레인(우선순위 낮음) 성격 그대로: 어떤 이유로든 실패하면 에러를 전파하지 않고
 * `{ ok: true, recommendations: [] }`로 조용히 폴백한다 — 템플릿 선택 UI는 추천 없이도
 * 완전히 동작하므로 이 호출의 실패가 사용자 플로우를 막으면 안 된다(analyst §4 "재시도까지
 * 실패하면 조용히 추천 없음").
 */
import { NextResponse } from 'next/server'
import type { NextRequest } from 'next/server'
import { auth } from '@/lib/auth'
import { prisma } from '@/lib/db'
import { runJsonAnalysis } from '@/lib/ai/schemaValidate'
import { buildRecommendMessages, recommendDuplicateCheck, type RecommendCandidate } from '@/lib/ai/templateRecommend'

export const dynamic = 'force-dynamic'

export async function POST(_req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const session = await auth()
  if (!session) return NextResponse.json({ ok: false, error: 'unauthorized' }, { status: 401 })

  const { id } = await params
  const recording = await prisma.recording.findUnique({
    where: { id },
    include: {
      speakers: { orderBy: { label: 'asc' } },
      transcript: { include: { segments: { orderBy: { seq: 'asc' } } } },
    },
  })
  if (!recording || recording.userId !== session.user.id) {
    return NextResponse.json({ ok: false, error: 'not found' }, { status: 404 })
  }
  if (!recording.transcript) {
    return NextResponse.json({ ok: true, recommendations: [] })
  }

  try {
    const templates = await prisma.template.findMany({
      where: { OR: [{ isSystem: true }, { userId: session.user.id }] },
      select: { id: true, name: true, description: true, category: true },
    })
    if (templates.length < 2) {
      return NextResponse.json({ ok: true, recommendations: [] })
    }

    const candidates: RecommendCandidate[] = templates.map((t) => ({
      id: t.id,
      name: t.name,
      description: t.description,
      category: t.category,
    }))

    const speakerById = new Map(recording.speakers.map((s) => [s.id, s]))
    const { messages, schema } = buildRecommendMessages(
      { title: recording.title, topic: recording.topic, purpose: recording.purpose },
      recording.speakers.map((s) => ({ label: s.label, displayName: s.displayName })),
      recording.transcript.segments.map((seg) => {
        const speaker = seg.speakerId ? speakerById.get(seg.speakerId) : null
        return {
          seq: seg.seq,
          startSec: seg.startSec,
          text: seg.text,
          speaker: speaker ? { label: speaker.label, displayName: speaker.displayName } : null,
        }
      }),
      candidates,
    )

    const result = await runJsonAnalysis({
      messages,
      schema,
      callOpts: { temperature: 0.2, timeoutMs: 60_000 },
      extraCheck: recommendDuplicateCheck,
    })

    const data = result.data as { recommendations: { templateId: string; reason: string }[] }
    return NextResponse.json({ ok: true, recommendations: data.recommendations })
  } catch (e) {
    console.error(`[api/recordings/${id}/recommend-template] 추천 실패(조용히 폴백)`, e)
    return NextResponse.json({ ok: true, recommendations: [] })
  }
}
