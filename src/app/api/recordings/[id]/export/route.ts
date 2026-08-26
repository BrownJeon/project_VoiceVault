/**
 * GET /api/recordings/[id]/export?analysisId=...&format=markdown|json — task-009 "Export:
 * Recording 분석 결과를 Markdown/JSON으로 다운로드". 인증된 소유자만, 완료(DONE)된
 * `Analysis`만 내보낼 수 있다. `analysisExport.ts`(순수 함수)로 본문을 만들고,
 * `Content-Disposition: attachment`로 브라우저가 다운로드 대화상자를 띄우게 한다.
 */
import { NextResponse } from 'next/server'
import type { NextRequest } from 'next/server'
import { auth } from '@/lib/auth'
import { prisma } from '@/lib/db'
import { buildAnalysisMarkdown, buildAnalysisJson, buildExportFilename } from '@/lib/export/analysisExport'

export const dynamic = 'force-dynamic'

function contentDispositionHeader(asciiFallback: string, utf8Encoded: string): string {
  return `attachment; filename="${asciiFallback}"; filename*=UTF-8''${utf8Encoded}`
}

export async function GET(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const session = await auth()
  if (!session) return NextResponse.json({ ok: false, error: 'unauthorized' }, { status: 401 })

  const { id } = await params
  const { searchParams } = new URL(req.url)
  const analysisId = searchParams.get('analysisId') ?? ''
  const format = searchParams.get('format') === 'json' ? 'json' : 'markdown'
  if (!analysisId) return NextResponse.json({ ok: false, error: 'analysisId가 필요합니다' }, { status: 400 })

  const recording = await prisma.recording.findUnique({ where: { id } })
  if (!recording || recording.userId !== session.user.id) {
    return NextResponse.json({ ok: false, error: 'not found' }, { status: 404 })
  }

  const analysis = await prisma.analysis.findUnique({
    where: { id: analysisId },
    include: { template: { select: { name: true, category: true } } },
  })
  if (!analysis || analysis.recordingId !== recording.id) {
    return NextResponse.json({ ok: false, error: '분석 결과를 찾을 수 없습니다' }, { status: 404 })
  }
  if (analysis.status !== 'DONE' || analysis.resultJson == null) {
    return NextResponse.json({ ok: false, error: '완료된 분석만 내보낼 수 있습니다' }, { status: 409 })
  }

  const recordingMeta = {
    title: recording.title,
    createdAt: recording.createdAt,
    topic: recording.topic,
    purpose: recording.purpose,
    issues: recording.issues,
  }
  const analysisMeta = {
    id: analysis.id,
    templateName: analysis.template.name,
    templateCategory: analysis.template.category,
    createdAt: analysis.createdAt,
    resultJson: analysis.resultJson,
  }

  const ext = format === 'json' ? 'json' : 'md'
  const { asciiFallback, utf8Encoded } = buildExportFilename(recording.title, ext)

  const body =
    format === 'json'
      ? JSON.stringify(buildAnalysisJson(recordingMeta, analysisMeta), null, 2)
      : buildAnalysisMarkdown(recordingMeta, analysisMeta)

  const contentType = format === 'json' ? 'application/json; charset=utf-8' : 'text/markdown; charset=utf-8'

  return new NextResponse(body, {
    status: 200,
    headers: {
      'Content-Type': contentType,
      'Content-Disposition': contentDispositionHeader(asciiFallback, utf8Encoded),
      'Cache-Control': 'no-store',
    },
  })
}
