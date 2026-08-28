/**
 * POST /api/recordings/[id]/mindmap — task-009 "Mind Map + Export" 절. body:
 * `{ analysisId: string }`. 지정한 `Analysis`(DONE 상태만)의 `resultJson`을
 * `generateMindMapTree`(home-m4-api)로 트리 JSON으로 만들어 `MindMap.dataJson`에
 * 저장한다.
 *
 * (task 문서는 저장 필드를 `MindMap.treeJson`으로 적었지만 `prisma/schema.prisma`의 실제
 * 컬럼명은 `dataJson`이다 — `mindmapPrompt.ts` 헤더 주석 참고, Reviewer 확인 필요 항목으로
 * 진행 기록에 남긴다.)
 *
 * **동기 호출**(LLM 응답까지 요청을 그대로 await)이다 — 단발 생성이라 진행률 폴링 인프라가
 * 필요 없다. task-022에서 `analyze/route.ts`는 비동기(202+폴링)로 옮겨갔지만 이 경로는 그대로
 * 두었다: 근거는 "분석 실측 220초 + 재시도 시 nginx 600초 초과"였고 마인드맵 프롬프트는
 * `Analysis.resultJson`만 입력으로 써서(`mindmapPrompt.ts`) 분석 프롬프트보다 훨씬 짧다.
 * 이 경로의 실측치는 아직 없으므로, 같은 벽에 닿으면 같은 전환이 필요하다.
 */
import { NextResponse } from 'next/server'
import type { NextRequest } from 'next/server'
import type { Prisma } from '@prisma/client'
import { auth } from '@/lib/auth'
import { prisma } from '@/lib/db'
import { generateMindMapTree } from '@/lib/ai/mindmapPrompt'
import { AnalysisSchemaError } from '@/lib/ai/schemaValidate'

export const dynamic = 'force-dynamic'

export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const session = await auth()
  if (!session) return NextResponse.json({ ok: false, error: 'unauthorized' }, { status: 401 })

  const { id } = await params
  const body = (await req.json().catch(() => ({}))) as { analysisId?: unknown }
  const analysisId = typeof body.analysisId === 'string' ? body.analysisId : ''
  if (!analysisId) return NextResponse.json({ ok: false, error: 'analysisId가 필요합니다' }, { status: 400 })

  const recording = await prisma.recording.findUnique({ where: { id } })
  if (!recording || recording.userId !== session.user.id) {
    return NextResponse.json({ ok: false, error: 'not found' }, { status: 404 })
  }

  const analysis = await prisma.analysis.findUnique({
    where: { id: analysisId },
    include: { template: { select: { name: true } } },
  })
  if (!analysis || analysis.recordingId !== recording.id) {
    return NextResponse.json({ ok: false, error: '분석 결과를 찾을 수 없습니다' }, { status: 404 })
  }
  if (analysis.status !== 'DONE' || analysis.resultJson == null) {
    return NextResponse.json({ ok: false, error: '완료된 분석만 마인드맵을 생성할 수 있습니다' }, { status: 409 })
  }

  try {
    const tree = await generateMindMapTree(recording.title, analysis.template.name, analysis.resultJson)

    const mindMap = await prisma.mindMap.create({
      data: {
        recordingId: recording.id,
        analysisId: analysis.id,
        dataJson: tree as unknown as Prisma.InputJsonValue,
      },
    })

    return NextResponse.json({ ok: true, mindMap }, { status: 201 })
  } catch (e) {
    const detail = e instanceof AnalysisSchemaError ? e.violations.join('\n') : undefined
    console.error(`[api/recordings/${id}/mindmap] 마인드맵 생성 실패 analysis=${analysisId}`, e)
    return NextResponse.json({ ok: false, error: '마인드맵 생성에 실패했습니다', detail }, { status: 502 })
  }
}
