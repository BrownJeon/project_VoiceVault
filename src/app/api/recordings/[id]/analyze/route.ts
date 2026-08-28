/**
 * POST /api/recordings/[id]/analyze — 템플릿 선택 → home-m4-api 분석 실행 → `Analysis`
 * 레코드 생성/갱신(task-003 developer 담당). body: `{ templateId: string }`.
 *
 * analyst §3-2 `runTemplateAnalysis` 실행 흐름을 그대로 따른다 — 1차 시도 실패 시 위반
 * 사항을 명시한 재시도 1회, 그래도 실패하면 `Analysis.status = FAILED`(원문 raw는 서버
 * 로그로만 남기고 응답/DB에는 위반 목록만 노출 — analyst §3-2 "→ 호출측" 절 그대로).
 *
 * 동기 실행: LLM 호출(상한은 `llmBudget`이 프롬프트 길이에서 유도 — 현재 계수로 이 경로는
 * 약 200~240초) × 최대 2회로 응답까지 오래 걸릴 수 있지만, 진행률 개념이 없는 단발 분석이라
 * 파이프라인(`whisper/pipeline.ts`)처럼 fire-and-forget+폴링 구조를 두지 않고 요청을 그대로
 * await한다 — analyst 의사코드가 "호출측"을 동기 호출자로 전제.
 *
 * LLM 호출 직전 `checkAndCharge(userId, 'LLM_ANALYZE')`(task-010)로 선차감하고, 잔액 부족
 * 시 402로 거부한다. 분석이 실패하면(FAILED) 선차감분을 환불한다.
 *
 * task-021 R1-c — 분석은 사용자가 버튼을 눌러 시작하는 명시적 동작이라 **실패 사유가 화면에
 * 도달해야 한다.** 이전에는 어떤 실패든 응답이 `error: '분석에 실패했습니다'` 한 줄이라,
 * 시간 초과인지 스키마 위반인지 사용자가 구분할 수 없었다(시간 초과는 재시도가 유효하고
 * 스키마 위반은 그렇지 않아서, 사용자가 취할 행동이 정반대다).
 */
import { NextResponse } from 'next/server'
import type { NextRequest } from 'next/server'
import type { Prisma } from '@prisma/client'
import { auth } from '@/lib/auth'
import { prisma } from '@/lib/db'
import { buildAnalysisMessages, buildVars, type JsonSchemaNode } from '@/lib/ai/promptBuilder'
import { runJsonAnalysis, AnalysisSchemaError } from '@/lib/ai/schemaValidate'
import { LlmTimeoutError } from '@/lib/ai/llmClient'
import { regenerateRecordingDerivatives } from '@/lib/recordings/derivatives'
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

  // `transcriptVersion`은 **세그먼트를 읽은 시점**(위 findUnique)의 값을 스탬프한다 —
  // 이 create 시점의 값을 다시 조회하면 안 된다(task-015 IMP-002 analyst §2·§4-3). LLM 호출은
  // 유도된 상한×2가 걸려서 그 사이에 전사 수정이 커밋될 수 있는데, "읽은 시점" 버전을 남겨야
  // 완성된 분석이 "수정 전 전사 기준"이라는 사실이 정확히 기록되어 stale로 판정된다.
  const analysis = await prisma.analysis.create({
    data: {
      recordingId: recording.id,
      templateId: template.id,
      status: 'RUNNING',
      transcriptVersion: recording.transcript.contentVersion,
    },
  })
  await prisma.recording.update({ where: { id: recording.id }, data: { status: 'ANALYZING' } })

  try {
    const result = await runJsonAnalysis({
      messages,
      schema: template.outputSchema as object,
      callOpts: { temperature: 0.2 }, // 상한은 llmBudget이 프롬프트 길이에서 유도(task-021)
    })

    const [updated] = await prisma.$transaction([
      prisma.analysis.update({
        where: { id: analysis.id },
        data: { status: 'DONE', resultJson: result.data as Prisma.InputJsonValue, errorMessage: null },
      }),
      prisma.recording.update({ where: { id: recording.id }, data: { status: 'ANALYZED' } }),
    ])

    // fire-and-forget — Phase 1 파이프라인(`src/app/api/recordings/route.ts`)과 동일한
    // 실행 모델. vault 노트·KB 색인은 부가 기능이라 실패해도 Analysis는 DONE으로 남아야
    // 한다(task-005 "실패해도 Analysis 자체는 정상 완료로 남게", task-008 동일).
    //
    // task-015 IMP-002 — 두 재생성을 각각 호출하던 것을 `regenerateRecordingDerivatives`
    // 하나로 합쳤다. 전사 수정(IMP-002)·화자명 수정(IMP-002b)이라는 새 트리거가 생기면서
    // 같은 recordingId에 대한 재생성이 서로 다른 경로에서 겹칠 수 있게 됐고, 그때 늦게
    // 시작한 쪽이 먼저 끝나 옛 스냅샷을 최종본으로 남기는 것을 `recording-sync:` 락으로
    // 막는다(analyst §4-4).
    regenerateRecordingDerivatives(recording.id, `api/recordings/${id}/analyze`).catch((e) => {
      console.error(`[api/recordings/${id}/analyze] 파생물 재생성 실패 recording=${recording.id}`, e)
    })

    return NextResponse.json({ ok: true, analysis: updated, attempts: result.attempts })
  } catch (e) {
    // R1-c — 실패 사유를 세 갈래로 나눈다. 사용자가 취할 행동이 서로 다르기 때문이다:
    //  · 시간 초과 → 그대로 재시도하면 될 확률이 높다(응답시간이 13.8~80.8초로 6배 출렁이고
    //    그중 일부만 상한을 넘는다 — llmBudget.ts 헤더의 실측 근거).
    //  · 스키마 위반 → 재시도해도 같은 템플릿·같은 전사면 반복될 공산이 크다. 위반 목록은
    //    이력 카드의 `errorMessage`에 이미 전문이 실리므로 상단 한 줄은 그쪽을 가리킨다.
    //  · 그 밖 → 원인을 특정할 근거가 없으므로 아무것도 단정하지 않는다.
    const timeout = e instanceof LlmTimeoutError ? e : null
    const violations = timeout
      ? [`분석이 응답 시간 상한(${timeout.timeoutSec}초)을 넘겨 중단됐습니다. 잠시 후 다시 시도해 주세요.`]
      : e instanceof AnalysisSchemaError
        ? e.violations
        : ['분석 중 오류가 발생했습니다']
    const errorLine = timeout
      ? violations[0]
      : e instanceof AnalysisSchemaError
        ? '분석 결과가 형식 검증을 통과하지 못했습니다. 아래 분석 이력에서 상세 내용을 확인하세요.'
        : '분석에 실패했습니다'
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

    return NextResponse.json({ ok: false, error: errorLine, analysis: updated }, { status: 502 })
  }
}
