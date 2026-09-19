/**
 * POST /api/recordings/[id]/proofread — 전사 교정(오인식 검출) **시작**(task-038). 본문 없음.
 *
 * [analyze/route.ts](../analyze/route.ts)의 6단계 골격을 그대로 쓴다: 인증 → 대상·소유권 →
 * 상태 게이트 → 계획 수립 → 임계구역(중복 가드 · 선차감 · RUNNING 생성) → fire-and-forget + 202.
 * **202인 이유**(결과가 아니라 예약을 만든다) · **409인 이유**(진행 중인 검사를 200으로
 * 되돌려주면 "지금 시작됐다"는 잘못된 인상을 준다) · **`withUserLock`의 프로세스 로컬 한계**는
 * 전부 그쪽 헤더의 설명이 그대로 적용되므로 재서술하지 않는다.
 *
 * ## 이 라우트가 analyze와 다른 점 셋
 *
 * ① **`Recording.status`를 건드리지 않는다.** 교정은 녹음 상태의 한 단계가 아니고, `ANALYZING`
 *    으로 덮으면 세그먼트 수정 게이트(`EDITABLE_STATUSES`)·분석 UI가 오작동한다. 진행 중임은
 *    `ProofreadJob.status`가 말한다.
 * ② **과금 `quantity`가 묶음 수다.** `checkAndCharge(userId, 'LLM_PROOFREAD', totalBatches)`를
 *    LLM 호출 전 **정확히 1회** 부른다. 묶음마다 차감하는 구조는 채택하지 않았다 — 중간 거절이
 *    생기면 "절반만 검사된 결과"에 부분 환불이 얽혀 상관키 멱등성이 무너진다.
 * ③ **중복 가드의 시효를 `updatedAt`으로 잰다.** `ProofreadJob`은 묶음마다 카운터를 올려
 *    `updatedAt`이 하트비트가 되므로, `createdAt`으로 재면 묶음이 많은 job이 정상 진행 중에도
 *    시효를 넘겨 고아로 마감된다(`progressStages.PROOFREAD_STALL_MS` 주석).
 */
import { NextResponse } from 'next/server'
import type { NextRequest } from 'next/server'
import { auth } from '@/lib/auth'
import { prisma } from '@/lib/db'
import { withUserLock } from '@/lib/vault/userLock'
import { checkAndCharge } from '@/lib/billing/usageMeter'
import type { ChargeDenied, ChargeSuccess } from '@/lib/billing/usageMeter'
import { EDITABLE_STATUSES } from '@/lib/recordings/segmentEditRules'
import { planProofreadBatches, PROOFREAD_MAX_BATCHES } from '@/lib/recordings/proofreadBatches'
import { runProofreadJob } from '@/lib/recordings/proofreadRunner'
import { finalizeOrphanProofreadJob } from '@/lib/recordings/orphanCleanup'
import { PROOFREAD_STALL_MS } from '@/lib/recordings/progressStages'
import { getProofreadSettings } from '@/lib/recordings/proofreadSettings'

export const dynamic = 'force-dynamic'

/** 같은 녹음에 대한 "중복 검사 → 과금 → RUNNING 생성" 임계구역 키. `analyze:` ·
 *  `recording-sync:` · `recording:` · `moc:`과 다른 키이고, 이 구간 안에서 다른 락을 잡지 않아
 *  교착이 없다. */
export function proofreadLockKey(recordingId: string): string {
  return `proofread:${recordingId}`
}

type StartOutcome =
  | { kind: 'started'; job: { id: string; status: string; totalBatches: number }; charge: ChargeSuccess }
  | { kind: 'duplicate'; jobId: string }
  | { kind: 'denied'; charge: ChargeDenied }

export async function POST(_req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const session = await auth()
  if (!session) return NextResponse.json({ ok: false, error: 'unauthorized' }, { status: 401 })

  const { id } = await params
  const userId = session.user.id

  // 타 사용자 소유든 존재하지 않는 id든 응답은 똑같이 404다(GET·DELETE와 같은 관례).
  const recording = await prisma.recording.findFirst({
    where: { id, userId },
    include: {
      speakers: { select: { id: true, label: true, displayName: true } },
      transcript: {
        include: { segments: { orderBy: { seq: 'asc' }, select: { id: true, seq: true, startSec: true, text: true, speakerId: true } } },
      },
    },
  })
  if (!recording) return NextResponse.json({ ok: false, error: 'not found' }, { status: 404 })

  // 상태 게이트는 **세그먼트 PATCH와 같은 규칙을 공유한다**(`segmentEditRules`) — 두 게이트가
  // 어긋나면 *검출은 되는데 적용이 409* 라는 조합이 생긴다.
  const transcript = recording.transcript
  if (!transcript || !EDITABLE_STATUSES.has(recording.status) || transcript.progressPct !== 100) {
    return NextResponse.json({ ok: false, error: '전사가 아직 완료되지 않았습니다' }, { status: 409 })
  }

  const speakerById = new Map(recording.speakers.map((s) => [s.id, s]))
  const segments = transcript.segments.map((seg) => {
    const speaker = seg.speakerId ? speakerById.get(seg.speakerId) : null
    return {
      id: seg.id,
      seq: seg.seq,
      startSec: seg.startSec,
      text: seg.text,
      speaker: speaker ? { label: speaker.label, displayName: speaker.displayName } : null,
    }
  })

  // 라우트와 러너가 **같은 함수의 같은 결과**를 쓴다 — 청구 묶음 수와 실제 호출 수가 어긋나지
  // 않게 하는 유일한 근거다(`proofreadBatches.ts` "왜 순수 모듈인가").
  // 설정은 **락 밖에서** 읽는다 — 임계구역은 "중복 검사 → 과금 → RUNNING 생성"만 담아야
  // 짧게 유지된다(헤더 참고). 설정 조회는 다른 요청과 경합하지 않는 단순 읽기다.
  const settings = await getProofreadSettings(userId)
  const batches = planProofreadBatches(segments)
  const totalBatches = batches.length
  if (totalBatches === 0) {
    return NextResponse.json({ ok: false, error: '전사된 세그먼트가 없습니다' }, { status: 400 })
  }
  if (totalBatches > PROOFREAD_MAX_BATCHES) {
    return NextResponse.json(
      { ok: false, error: `녹음이 너무 길어 한 번에 교정할 수 없습니다(최대 ${PROOFREAD_MAX_BATCHES}구간)` },
      { status: 409 },
    )
  }

  const outcome = await withUserLock<StartOutcome>(proofreadLockKey(recording.id), async () => {
    const running = await prisma.proofreadJob.findFirst({
      where: { recordingId: recording.id, status: 'RUNNING' },
      // `updatedAt`이 하트비트다(위 헤더 ③). 기존 쿼리에 필드 1개를 더 읽을 뿐이다.
      select: { id: true, updatedAt: true, totalBatches: true },
      orderBy: { createdAt: 'desc' },
    })
    if (running) {
      if (Date.now() - running.updatedAt.getTime() <= PROOFREAD_STALL_MS) {
        return { kind: 'duplicate', jobId: running.id }
      }
      // 하트비트가 멈춘 RUNNING은 고아다. **여기서 마감하고 그대로 통과시킨다** — 거절하면
      // 고아 하나가 그 녹음의 교정 기능을 영구 차단한다(task-025가 analyze에서 고친 결함과
      // 같은 형태). 반환값을 보지 않는 이유·throw를 전파하는 이유는 analyze 가드와 동일하다.
      await finalizeOrphanProofreadJob({
        jobId: running.id,
        recordingId: recording.id,
        userId,
        totalBatches: running.totalBatches,
      })
    }

    // LLM 호출 전 선차감 — **정확히 1회**, `quantity`는 묶음 수. ajv 재시도(schemaValidate
    // 내부)는 추가 차감 없음(기존 관례).
    const charge = await checkAndCharge(userId, 'LLM_PROOFREAD', totalBatches)
    if (!charge.allowed) return { kind: 'denied', charge }

    // `transcriptVersion`은 **세그먼트를 읽은 시점**(위 findFirst)의 값을 스탬프한다 — 여기서
    // 다시 조회하면 안 된다(`Analysis.transcriptVersion` 관례와 같은 논리). 검출이 도는 동안
    // 전사 수정이 커밋될 수 있고, 그때 "읽은 시점" 버전을 남겨야 항목의 stale 판정이 정확하다.
    const job = await prisma.proofreadJob.create({
      data: {
        recordingId: recording.id,
        status: 'RUNNING',
        transcriptVersion: transcript.contentVersion,
        totalBatches,
      },
      select: { id: true, status: true, totalBatches: true },
    })
    return { kind: 'started', job, charge }
  })

  if (outcome.kind === 'duplicate') {
    return NextResponse.json(
      {
        ok: false,
        error: '이 녹음의 교정 검사가 이미 진행 중입니다. 완료되면 아래 교정 목록에 표시됩니다.',
        jobId: outcome.jobId,
      },
      { status: 409 },
    )
  }
  if (outcome.kind === 'denied') {
    return NextResponse.json(outcome.charge.body, { status: outcome.charge.status })
  }

  // fire-and-forget. `runProofreadJob`은 자체적으로 실패를 삼켜 환불·상태 기록까지 끝내므로
  // 이 `.catch`는 그 실패 처리마저 실패했을 때의 마지막 backstop이다(unhandledRejection 방지).
  void runProofreadJob({
    jobId: outcome.job.id,
    recordingId: recording.id,
    userId,
    charge: outcome.charge,
    info: { title: recording.title, topic: recording.topic, issues: recording.issues },
    batches,
    ctx: `api/recordings/${id}/proofread`,
    model: settings.model,
  }).catch((e) => {
    console.error(`[api/recordings/${id}/proofread] 교정 백그라운드 실행 실패 job=${outcome.job.id}`, e)
  })

  return NextResponse.json({ ok: true, job: outcome.job }, { status: 202 })
}
