/**
 * POST /api/recordings/[id]/analyze — 템플릿 선택 → home-m4-api 분석 실행 → `Analysis`
 * 레코드 생성/갱신(task-003 developer 담당). body: `{ templateId: string }`.
 *
 * analyst §3-2 `runTemplateAnalysis` 실행 흐름을 그대로 따른다 — 1차 시도 실패 시 위반
 * 사항을 명시한 재시도 1회, 그래도 실패하면 `Analysis.status = FAILED`(원문 raw는 서버
 * 로그로만 남기고 응답/DB에는 위반 목록만 노출 — analyst §3-2 "→ 호출측" 절 그대로).
 *
 * 동기 실행: LLM 호출(최대 120s) × 최대 2회로 응답까지 오래 걸릴 수 있지만, 진행률 개념이
 * 없는 단발 분석이라 파이프라인(`whisper/pipeline.ts`)처럼 fire-and-forget+폴링 구조를
 * 두지 않고 요청을 그대로 await한다 — analyst 의사코드가 "호출측"을 동기 호출자로 전제.
 *
 * LLM 호출 직전 `checkAndCharge(userId, 'LLM_ANALYZE')`(task-010)로 선차감하고, 잔액 부족
 * 시 402로 거부한다. 분석이 실패하면(FAILED) 선차감분을 환불한다.
 */
import { NextResponse } from 'next/server'
import type { NextRequest } from 'next/server'
import type { Prisma } from '@prisma/client'
import { auth } from '@/lib/auth'
import { prisma } from '@/lib/db'
import { buildAnalysisMessages, buildVars, type JsonSchemaNode } from '@/lib/ai/promptBuilder'
import { runJsonAnalysis, AnalysisSchemaError } from '@/lib/ai/schemaValidate'
import { noteBuilder } from '@/lib/vault/noteBuilder'
import { syncRecordingToKb } from '@/lib/ai/kbSync'
import { checkAndCharge, refundCharge } from '@/lib/billing/usageMeter'

export const dynamic = 'force-dynamic'

export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const session = await auth()
  if (!session) return NextResponse.json({ ok: false, error: 'unauthorized' }, { status: 401 })

  const { id } = await params
  const body = (await req.json().catch(() => ({}))) as { templateId?: unknown }
  const templateId = typeof body.templateId === 'string' ? body.templateId : ''
  if (!templateId) return NextResponse.json({ ok: false, error: 'templateId가 필요합니다' }, { status: 400 })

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
  if (!recording.transcript || recording.status === 'UPLOADED' || recording.status === 'TRANSCRIBING') {
    return NextResponse.json({ ok: false, error: '전사가 아직 완료되지 않았습니다' }, { status: 409 })
  }

  const template = await prisma.template.findUnique({ where: { id: templateId } })
  if (!template || (!template.isSystem && template.userId !== session.user.id)) {
    return NextResponse.json({ ok: false, error: '템플릿을 찾을 수 없습니다' }, { status: 404 })
  }

  const speakerById = new Map(recording.speakers.map((s) => [s.id, s]))
  const vars = buildVars(
    { title: recording.title, createdAt: recording.createdAt, topic: recording.topic, purpose: recording.purpose, issues: recording.issues },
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
  )

  const messages = buildAnalysisMessages(vars, template.promptTemplate, template.outputSchema as JsonSchemaNode)

  // LLM 호출 전 선차감(task-010 analyst 산출물4). ajv 재시도(schemaValidate.ts 내부)는
  // runJsonAnalysis 한 번의 호출로 간주되므로 여기서 한 번만 청구한다 — 추가 차감 없음.
  const charge = await checkAndCharge(session.user.id, 'LLM_ANALYZE')
  if (!charge.allowed) return NextResponse.json(charge.body, { status: charge.status })

  const analysis = await prisma.analysis.create({
    data: { recordingId: recording.id, templateId: template.id, status: 'RUNNING' },
  })
  await prisma.recording.update({ where: { id: recording.id }, data: { status: 'ANALYZING' } })

  try {
    const result = await runJsonAnalysis({
      messages,
      schema: template.outputSchema as object,
      callOpts: { temperature: 0.2, timeoutMs: 120_000 },
    })

    const [updated] = await prisma.$transaction([
      prisma.analysis.update({
        where: { id: analysis.id },
        data: { status: 'DONE', resultJson: result.data as Prisma.InputJsonValue, errorMessage: null },
      }),
      prisma.recording.update({ where: { id: recording.id }, data: { status: 'ANALYZED' } }),
    ])

    // fire-and-forget — Phase 1 파이프라인(`src/app/api/recordings/route.ts`)과 동일한
    // 실행 모델. Obsidian vault 동기화는 부가 기능이라 실패해도 Analysis는 DONE으로
    // 남아야 한다(task-005 "실패해도 Analysis 자체는 정상 완료로 남게").
    noteBuilder(recording.id).catch((e) => {
      console.error(`[api/recordings/${id}/analyze] vault 노트 동기화 실패 recording=${recording.id}`, e)
    })

    // fire-and-forget — task-008 "Analysis 완료 시" KB 업서트 트리거. Ask Q&A는 부가
    // 기능이라 실패해도 Analysis는 DONE으로 남아야 한다(noteBuilder와 동일 실행 모델).
    syncRecordingToKb(recording.id).catch((e) => {
      console.error(`[api/recordings/${id}/analyze] KB 동기화 실패 recording=${recording.id}`, e)
    })

    return NextResponse.json({ ok: true, analysis: updated, attempts: result.attempts })
  } catch (e) {
    const violations = e instanceof AnalysisSchemaError ? e.violations : ['분석 중 오류가 발생했습니다']
    console.error(`[api/recordings/${id}/analyze] 분석 실패 template=${templateId}`, e)

    // 선차감분 환불(TOKEN plan만 실제로 원장에 되돌아간다 — usageMeter.ts `refundCharge` 주석 참고).
    await refundCharge(session.user.id, charge, 'REFUND_LLM_FAILED').catch((refundErr) => {
      console.error(`[api/recordings/${id}/analyze] 분석 실패 환불 처리 중 오류`, refundErr)
    })

    const [updated] = await prisma.$transaction([
      prisma.analysis.update({
        where: { id: analysis.id },
        data: { status: 'FAILED', errorMessage: violations.join('\n') },
      }),
      // 재시도가 바로 가능하도록 TRANSCRIBED로 되돌린다(ANALYZING에 갇히지 않게).
      prisma.recording.update({ where: { id: recording.id }, data: { status: 'TRANSCRIBED' } }),
    ])

    return NextResponse.json({ ok: false, error: '분석에 실패했습니다', analysis: updated }, { status: 502 })
  }
}
