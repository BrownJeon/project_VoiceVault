/**
 * POST /api/recordings/[id]/analyze — 템플릿 선택 → 분석 **시작**. body: `{ templateId: string }`.
 *
 * analyst §3-2 `runTemplateAnalysis` 실행 흐름은 그대로다(1차 실패 시 위반 사항을 명시한
 * 재시도 1회, 그래도 실패하면 `Analysis.status = FAILED`) — 다만 **그 흐름이 요청 안에서
 * 돌지 않는다.**
 *
 * ## 비동기 실행(task-022 R1)
 *
 * 이 핸들러가 요청 안에서 하는 일은 검증 · 선차감 · `Analysis`(RUNNING) 생성 ·
 * `Recording.status='ANALYZING'`까지고, LLM 호출부터는 `runAnalysisJob`을 `await` 없이
 * 시작한 뒤 **202 Accepted**로 즉시 반환한다. 이유·대가는 `lib/recordings/analysisRunner.ts`
 * 상단 "실행 모델" 주석에 있다(요약: 성공하는 호출조차 nginx 600초 안에 안 들어온다).
 *
 * **201이 아니라 202인 이유**: 이 응답이 만들어 놓은 것은 결과가 아니라 *예약*이다. 201은
 * "요청한 리소스가 완성됐다"는 뜻이라, 받는 쪽이 본문을 최종 결과로 취급해도 규약상 틀리지
 * 않는다. 여기서 돌려주는 `Analysis`는 `resultJson`이 비어 있는 `RUNNING` 행이고, 클라이언트는
 * **반드시 폴링해야** 결과를 얻는다 — 그 사실을 상태 코드 자체가 말하게 두는 편이 낫다.
 * (업로드 라우트가 201인 것과 갈리는데, 그쪽은 `Recording`이라는 완성된 리소스를 실제로
 *  만들어 내놓는다. 여기서 완성되는 리소스는 없다.)
 *
 * ## 중복 실행 방지(R4)
 *
 * 즉시 반환하면 같은 조합(recording+template)에 대해 버튼 연타·다중 탭으로 분석이 겹칠 수
 * 있다 — 겹치면 과금이 두 번 되고 `Recording.status`를 서로 덮어쓴다. 그래서 "RUNNING 조회 →
 * 선차감 → RUNNING 행 생성"을 `withUserLock('analyze:<recordingId>')`으로 묶어 한 번에 하나만
 * 통과시키고, **시효(`ANALYSIS_STALL_MS`) 안의** RUNNING이면 **409**로 거절한다.
 *
 * ## 고아 RUNNING은 거절하지 않고 마감한다(task-025)
 *
 * 원래 이 가드는 RUNNING 행의 **존재만** 봤다. 그래서 분석 중 pm2가 재기동되면 그 행이
 * 영원히 남아 **그 템플릿은 다시는 분석할 수 없었다** — 사용자에겐 버튼이 그냥 비활성으로
 * 보이고 원인을 알 방법이 없는 영구 차단이었다. 분석의 최악 합법 실행시간이 예산에서
 * 유도되는 **결정적 상한**이라(`progressStages.ANALYSIS_STALL_MS` — task-035에서 예산에 큐
 * 대기가 들어가며 20분 → 39분), 그보다 오래된 RUNNING은
 * 고아라고 단정할 수 있다. 이제 그런 행은 `finalizeOrphanAnalysis`로 마감(+환불)한 뒤
 * 그대로 통과시킨다. 정리 계약 전체는 `lib/recordings/orphanCleanup.ts` 헤더 참고.
 *
 * **409(거절)를 고른 이유** — 기존 RUNNING 분석을 200으로 되돌려주는 선택지도 있었지만,
 * 그러면 "지금 시작됐다"는 잘못된 인상을 준다. 특히 사용자가 전사를 고친 **뒤** 다시 누른
 * 경우가 위험하다: 돌고 있는 분석은 수정 **전** 전사를 읽었으므로(`transcriptVersion` 스탬프),
 * 그걸 새 실행인 양 넘겨주면 사용자는 수정이 반영된 결과라고 믿게 된다. 이 라우트가 이미
 * "전사가 아직 완료되지 않았습니다"를 409로 거절하고 있어 관례도 같다. 거절이므로 과금도
 * 하지 않는다(따라서 환불할 것도 없다).
 *
 * **락의 한계**: `withUserLock`은 프로세스 로컬이다. `ecosystem.config.js`가 Next.js를
 * `instances: 1`로 띄우므로 현재 배포 토폴로지에서는 충분하지만, 다중 인스턴스로 가면 이
 * 가드는 DB 유니크 제약이나 분산 락으로 교체해야 한다(`vault/userLock.ts` 헤더와 같은 조건).
 */
import { NextResponse } from 'next/server'
import type { NextRequest } from 'next/server'
import { auth } from '@/lib/auth'
import { prisma } from '@/lib/db'
import { buildAnalysisMessages, buildVars, type JsonSchemaNode } from '@/lib/ai/promptBuilder'
import { runAnalysisJob } from '@/lib/recordings/analysisRunner'
import { finalizeOrphanAnalysis } from '@/lib/recordings/orphanCleanup'
import { ANALYSIS_STALL_MS } from '@/lib/recordings/progressStages'
import { withUserLock } from '@/lib/vault/userLock'
import { checkAndCharge } from '@/lib/billing/usageMeter'
import type { ChargeDenied, ChargeSuccess } from '@/lib/billing/usageMeter'

export const dynamic = 'force-dynamic'

/** 같은 녹음에 대한 "중복 검사 → 과금 → RUNNING 생성" 임계구역 키. `recording-sync:` ·
 *  `recording:` · `moc:`과 다른 키이고, 이 구간 안에서 다른 락을 잡지 않아 교착이 없다. */
export function analyzeLockKey(recordingId: string): string {
  return `analyze:${recordingId}`
}

type StartOutcome =
  | { kind: 'started'; analysis: { id: string; status: string }; charge: ChargeSuccess }
  | { kind: 'duplicate'; analysisId: string }
  | { kind: 'denied'; charge: ChargeDenied }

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
  // 아래 임계구역은 콜백이라 `recording.transcript`의 좁혀진 타입이 그 안까지 따라가지
  // 않는다 — non-null 단언 대신 여기서 한 번 꺼내 둔다.
  const transcript = recording.transcript

  const template = await prisma.template.findUnique({ where: { id: templateId } })
  if (!template || (!template.isSystem && template.userId !== session.user.id)) {
    return NextResponse.json({ ok: false, error: '템플릿을 찾을 수 없습니다' }, { status: 404 })
  }

  const speakerById = new Map(recording.speakers.map((s) => [s.id, s]))
  const vars = buildVars(
    { title: recording.title, createdAt: recording.createdAt, topic: recording.topic, purpose: recording.purpose, issues: recording.issues },
    recording.speakers.map((s) => ({ label: s.label, displayName: s.displayName })),
    transcript.segments.map((seg) => {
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

  // ── 임계구역(R4) ────────────────────────────────────────────────────────────
  // 중복 검사와 RUNNING 생성 사이에 다른 요청이 끼어들면 가드가 무의미해진다(둘 다 "없음"을
  // 보고 둘 다 생성). await 경계마다 실제로 벌어질 수 있는 창이라 락으로 닫는다.
  const outcome = await withUserLock<StartOutcome>(analyzeLockKey(recording.id), async () => {
    const running = await prisma.analysis.findFirst({
      where: { recordingId: recording.id, templateId: template.id, status: 'RUNNING' },
      // `createdAt`은 시효 판정용으로 task-025가 추가했다 — 기존 쿼리에 필드 1개를 더
      // 읽을 뿐이라 정상 경로의 **쿼리 수는 그대로 0 증가**다(사양 §7).
      select: { id: true, createdAt: true },
      orderBy: { createdAt: 'desc' },
    })
    if (running) {
      // 시효 안이면 살아 있을 가능성이 있으므로 기존대로 409로 거절한다(거절이라 과금 없음).
      if (Date.now() - running.createdAt.getTime() <= ANALYSIS_STALL_MS) {
        return { kind: 'duplicate', analysisId: running.id }
      }
      // 시효를 넘긴 RUNNING은 고아다(사양 §1 — 분석 상한이 결정적이라 그 뒤에도
      // RUNNING이면 남은 가능성은 프로세스 재기동·기록 트랜잭션 실패뿐이다). **409 영구
      // 차단이 가드에서 태어났으므로 가드에서 죽인다** — 여기서 마감하고 그대로 통과시킨다.
      // 이 자리는 `withUserLock(analyzeLockKey)` 임계구역 **안**이라 마감 → 선차감 → 새
      // RUNNING 생성이 같은 recording의 다른 분석 시작과 직렬화된다.
      //
      // 반환값을 보지 않는 이유: `already-finalized`는 sweep이 한발 앞서 정리했다는 뜻이고,
      // 어느 쪽이든 "이제 RUNNING이 아니다"라는 결론은 같다.
      // throw는 일부러 전파한다(라우트 500) — 그 시점 DB가 앓고 있다는 뜻이라, 마감되지
      // 않은 옛 RUNNING 옆에 새 RUNNING을 하나 더 만드는 어중간한 상태를 만들지 않는다.
      // 다음 시도나 다음 폴링 sweep이 재시도한다.
      await finalizeOrphanAnalysis({
        analysisId: running.id,
        recordingId: recording.id,
        userId: session.user.id,
      })
    }

    // LLM 호출 전 선차감(task-010 analyst 산출물4). ajv 재시도(schemaValidate.ts 내부)는
    // runJsonAnalysis 한 번의 호출로 간주되므로 여기서 한 번만 청구한다 — 추가 차감 없음.
    const charge = await checkAndCharge(session.user.id, 'LLM_ANALYZE')
    if (!charge.allowed) return { kind: 'denied', charge }

    // `transcriptVersion`은 **세그먼트를 읽은 시점**(위 findUnique)의 값을 스탬프한다 —
    // 이 create 시점의 값을 다시 조회하면 안 된다(task-015 IMP-002 analyst §2·§4-3). LLM 호출은
    // 유도된 상한×2가 걸려서 그 사이에 전사 수정이 커밋될 수 있는데, "읽은 시점" 버전을 남겨야
    // 완성된 분석이 "수정 전 전사 기준"이라는 사실이 정확히 기록되어 stale로 판정된다.
    const analysis = await prisma.analysis.create({
      data: {
        recordingId: recording.id,
        templateId: template.id,
        status: 'RUNNING',
        transcriptVersion: transcript.contentVersion,
      },
    })
    await prisma.recording.update({ where: { id: recording.id }, data: { status: 'ANALYZING' } })
    return { kind: 'started', analysis, charge }
  })

  if (outcome.kind === 'duplicate') {
    return NextResponse.json(
      {
        ok: false,
        error: '이 템플릿의 분석이 이미 진행 중입니다. 완료되면 아래 분석 이력에 표시됩니다.',
        analysisId: outcome.analysisId,
      },
      { status: 409 },
    )
  }
  if (outcome.kind === 'denied') {
    return NextResponse.json(outcome.charge.body, { status: outcome.charge.status })
  }

  // fire-and-forget — 여기서 `await`하면 이 라운드의 전제가 통째로 무너진다(analysisRunner.ts
  // 상단 "실행 모델"). `runAnalysisJob`은 자체적으로 실패를 삼켜 환불·FAILED 기록까지 끝내므로
  // 이 `.catch`는 그 실패 처리마저 실패했을 때의 마지막 backstop이다(unhandledRejection 방지).
  void runAnalysisJob({
    analysisId: outcome.analysis.id,
    recordingId: recording.id,
    templateId: template.id,
    userId: session.user.id,
    charge: outcome.charge,
    messages,
    schema: template.outputSchema as object,
    ctx: `api/recordings/${id}/analyze`,
  }).catch((e) => {
    console.error(`[api/recordings/${id}/analyze] 분석 백그라운드 실행 실패 analysis=${outcome.analysis.id}`, e)
  })

  return NextResponse.json({ ok: true, analysis: outcome.analysis }, { status: 202 })
}
