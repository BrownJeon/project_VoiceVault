/**
 * POST /api/recordings/[id]/recommend-template — 전사 완료 직후 사용 가능한 템플릿(시스템
 * 6종 + 본인 정의) 중 top-2를 추천(task-003 analyst §4, developer 담당 "자동 추천 API").
 *
 * batch 레인(우선순위 낮음) 성격 그대로: 어떤 이유로든 실패해도 에러를 전파하지 않고
 * 추천 없이 폴백한다 — 템플릿 선택 UI는 추천 없이도 완전히 동작하므로 이 호출의 실패가
 * 사용자 플로우를 막으면 안 된다(analyst §4 "재시도까지 실패하면 조용히 추천 없음").
 *
 * **task-021 R1-b — 폴백은 유지하되 "조용히"는 없앤다.** 2026-08-28 라이브에서 이 경로가
 * 두 번(20:44:57 · 20:50:08) 상한 초과로 실패했는데 응답이 성공한 빈 목록과 **완전히 동일**
 * 해서 화면에도 사용자에게도 아무 흔적이 남지 않았다. 폴백 자체는 옳다(부가 기능이 앱을
 * 멈추면 안 된다). 잘못된 것은 **실패와 "추천할 것이 없음"이 같은 응답이었다는 점**이다 —
 * 전자는 재시도가 유효하고 후자는 그렇지 않은데 클라이언트가 둘을 구분할 수 없었다.
 * 그래서 HTTP 상태와 `ok`는 그대로 두고(호출부의 폴백 계약을 깨지 않는다) `failed`/`reason`
 * 필드만 얹는다.
 */
import { NextResponse } from 'next/server'
import type { NextRequest } from 'next/server'
import { auth } from '@/lib/auth'
import { prisma } from '@/lib/db'
import { runJsonAnalysis } from '@/lib/ai/schemaValidate'
import { LlmTimeoutError } from '@/lib/ai/llmClient'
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
      callOpts: { temperature: 0.2 }, // 상한은 llmBudget이 프롬프트 길이에서 유도(task-021)
      extraCheck: recommendDuplicateCheck,
    })

    const data = result.data as { recommendations: { templateId: string; reason: string }[] }
    return NextResponse.json({ ok: true, recommendations: data.recommendations })
  } catch (e) {
    // `timeout`과 그 밖을 나누는 이유는 사용자에게 "다시 시도하면 될 수 있다"를 말할 근거가
    // 시간 초과일 때만 있기 때문이다(응답시간이 13.8~80.8초로 출렁이고 일부만 상한을 넘는다).
    const reason = e instanceof LlmTimeoutError ? 'timeout' : 'error'
    console.error(`[api/recordings/${id}/recommend-template] 추천 실패(폴백, reason=${reason})`, e)
    return NextResponse.json({ ok: true, recommendations: [], failed: true, reason })
  }
}
