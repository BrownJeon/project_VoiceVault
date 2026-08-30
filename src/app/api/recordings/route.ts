/**
 * POST /api/recordings — 녹음 업로드. multipart/form-data(`file` 필수, `title`/
 * `notebookId`/`numSpeakers` 선택). 파일을 `files/voicevault/users/<userId>/recordings/
 * <id>/original.<ext>`에 저장(bjj `storage.js` 패턴, `src/lib/storage.ts`)하고 길이가
 * `MAX_RECORDING_MIN`(기본 60분, analyst 확정값)을 넘으면 거부한다. 파이프라인 시작 직전
 * `checkAndCharge(userId, 'STT', 분)`(task-010)로 선차감하고, 잔액 부족 시 402로 거부한다
 * (업로드 파일·Recording 레코드는 롤백). 그 후 파이프라인을 await 없이 시작하고
 * (`src/lib/whisper/pipeline.ts` 상단 "실행 모델" 주석 참고) 즉시 201을 반환 — 클라이언트는
 * `/recordings/[id]`에서 진행률을 폴링한다.
 *
 * GET /api/recordings — 로그인한 사용자의 녹음 목록.
 */
import { NextResponse } from 'next/server'
import type { NextRequest } from 'next/server'
import fs from 'node:fs/promises'
import path from 'node:path'
import { auth } from '@/lib/auth'
import { prisma } from '@/lib/db'
import { ensureRecordingDir, getOriginalPath } from '@/lib/storage'
import { MAX_RECORDING_MIN, probeDurationSec, runTranscriptionPipeline } from '@/lib/whisper/pipeline'
import { checkAndCharge, refundCharge, refundReasonFor } from '@/lib/billing/usageMeter'

export const dynamic = 'force-dynamic'

// analyst 확정값(task-002 "타임아웃·상한 제안")은 `whisper/pipeline.ts`가 단일 출처로 갖는다 —
// 고아 전사 시효의 폴백 최악값과 같은 값이어야 하기 때문이다(REV-025-3, 그쪽 주석 참고).

// task-011 [HIGH] 항목1 — whisper-service(main.py)가 asyncio.Lock 하나로 전체 추론을
// 직렬화하는 단일 프로세스라, 비정상적으로 큰 numSpeakers(오타 포함)가 들어오면 다른 모든
// 사용자의 요청이 전부 블로킹된다. whisper-service도 동일 상한을 자체 방어(클라이언트를
// 신뢰하지 않는 원칙 — 서버 양쪽 다, developer.md 우선순위2).
const MIN_NUM_SPEAKERS = 1
const MAX_NUM_SPEAKERS = Number(process.env.MAX_NUM_SPEAKERS) || 20

// task-011 [MEDIUM] 항목3 — file.arrayBuffer()로 전체를 메모리에 올리기 전에 크기부터
// 검증한다(그 전엔 상한이 없어 임의로 큰 파일이 메모리에 그대로 로드될 수 있었다).
const MAX_UPLOAD_MB = Number(process.env.MAX_UPLOAD_MB) || 500
const MAX_UPLOAD_BYTES = MAX_UPLOAD_MB * 1024 * 1024

const ALLOWED_EXT = new Set(['.wav', '.mp3', '.m4a', '.webm', '.ogg', '.aac', '.flac', '.mp4'])

/** 확장자가 없거나 미상이면 모바일 녹음 앱에서 흔한 컨테이너로 폴백한다 — 실제
 *  디코딩은 ffmpeg가 파일 내용(매직 바이트)으로 판별하므로 확장자는 저장 파일명
 *  표기용일 뿐 디코딩 정확성에 영향을 주지 않는다. */
function safeExt(filename: string): string {
  const ext = path.extname(filename || '').toLowerCase()
  return ALLOWED_EXT.has(ext) ? ext : '.m4a'
}

export async function GET() {
  const session = await auth()
  if (!session) return NextResponse.json({ ok: false, error: 'unauthorized' }, { status: 401 })

  const recordings = await prisma.recording.findMany({
    where: { userId: session.user.id },
    orderBy: { createdAt: 'desc' },
    select: {
      id: true,
      title: true,
      status: true,
      durationSec: true,
      topic: true,
      createdAt: true,
    },
  })

  return NextResponse.json({ ok: true, recordings })
}

export async function POST(req: NextRequest) {
  const session = await auth()
  if (!session) return NextResponse.json({ ok: false, error: 'unauthorized' }, { status: 401 })

  const form = await req.formData().catch(() => null)
  const file = form?.get('file')
  if (!form || !(file instanceof File) || file.size === 0) {
    return NextResponse.json({ ok: false, error: '파일이 필요합니다' }, { status: 400 })
  }

  // task-011 [MEDIUM] 항목3 — arrayBuffer()로 읽기 전, File 메타데이터의 size로 먼저 거부.
  if (file.size > MAX_UPLOAD_BYTES) {
    return NextResponse.json(
      { ok: false, error: `업로드 파일 크기가 상한(${MAX_UPLOAD_MB}MB)을 초과합니다` },
      { status: 413 },
    )
  }

  const titleRaw = form.get('title')
  const title =
    (typeof titleRaw === 'string' && titleRaw.trim().normalize('NFC')) || path.parse(file.name || 'recording').name

  const notebookIdRaw = form.get('notebookId')
  const notebookId = typeof notebookIdRaw === 'string' && notebookIdRaw.trim() ? notebookIdRaw : null

  // task-011 [MEDIUM] 항목6 — body의 notebookId를 그대로 믿지 않고 실제 소유자를 확인한다.
  // publish/route.ts(task-007)와 동일하게 "존재하지 않음"과 "다른 사용자 소유"를 같은
  // 메시지로 응답해 타 사용자 notebookId의 존재 여부 자체를 흘리지 않는다.
  if (notebookId) {
    const notebook = await prisma.notebook.findFirst({ where: { id: notebookId, userId: session.user.id } })
    if (!notebook) {
      return NextResponse.json({ ok: false, error: 'notebookId가 존재하지 않습니다' }, { status: 400 })
    }
  }

  const numSpeakersRaw = form.get('numSpeakers')
  let numSpeakers: number | undefined
  if (typeof numSpeakersRaw === 'string' && numSpeakersRaw.trim()) {
    const parsed = Number(numSpeakersRaw)
    if (!Number.isFinite(parsed) || parsed < MIN_NUM_SPEAKERS || parsed > MAX_NUM_SPEAKERS) {
      return NextResponse.json(
        { ok: false, error: `numSpeakers는 ${MIN_NUM_SPEAKERS}~${MAX_NUM_SPEAKERS} 사이여야 합니다` },
        { status: 400 },
      )
    }
    numSpeakers = Math.round(parsed)
  }

  const ext = safeExt(file.name)

  // Recording을 먼저 만들어 id를 얻어야 저장 경로(`.../recordings/<id>/...`)를 정할 수 있다.
  const recording = await prisma.recording.create({
    data: {
      userId: session.user.id,
      notebookId,
      title,
      storagePath: '', // 아래에서 실제 경로로 갱신
      status: 'UPLOADED',
    },
  })

  try {
    await ensureRecordingDir(session.user.id, recording.id)
    const storagePath = getOriginalPath(session.user.id, recording.id, ext)
    const buf = Buffer.from(await file.arrayBuffer())
    await fs.writeFile(storagePath, buf)

    // task-011 [MEDIUM] 항목4 — ffprobe 실패를 fail-open(길이 상한 체크 우회)이 아니라
    // fail-closed(400 거부)로 처리한다. 예전엔 catch에서 null로 흡수해 길이를 알 수 없는
    // 파일이 그대로 통과했다.
    let durationSec: number
    try {
      durationSec = await probeDurationSec(storagePath)
    } catch (e) {
      console.error(`[api/recordings] ffprobe 실패 recording=${recording.id}`, e)
      await fs.rm(path.dirname(storagePath), { recursive: true, force: true }).catch(() => {})
      await prisma.recording.delete({ where: { id: recording.id } }).catch(() => {})
      return NextResponse.json({ ok: false, error: '길이를 확인할 수 없는 파일입니다' }, { status: 400 })
    }

    if (durationSec > MAX_RECORDING_MIN * 60) {
      await fs.rm(path.dirname(storagePath), { recursive: true, force: true }).catch(() => {})
      await prisma.recording.delete({ where: { id: recording.id } }).catch(() => {})
      return NextResponse.json(
        { ok: false, error: `녹음 길이가 상한(${MAX_RECORDING_MIN}분)을 초과합니다` },
        { status: 400 },
      )
    }

    await prisma.recording.update({
      where: { id: recording.id },
      data: { storagePath, durationSec: Math.round(durationSec) },
    })

    // 전사 시작 전 선차감(task-010 analyst 산출물4 "차감 시점 원칙") — quantity는 "분"
    // 단위. ffprobe가 실패하면 위에서 이미 400으로 거부되므로 durationSec는 항상 유효한
    // 값이다(task-011 이전엔 fail-open이라 최소 과금 1분으로 보정하던 분기가 있었으나,
    // fail-closed 전환으로 그 분기 자체가 불필요해졌다). STT 실패로 파이프라인이 FAILED
    // 종결되면 아래 catch에서 자동 환불한다.
    const chargeMinutes = durationSec / 60
    const charge = await checkAndCharge(session.user.id, 'STT', chargeMinutes)
    if (!charge.allowed) {
      await fs.rm(path.dirname(storagePath), { recursive: true, force: true }).catch(() => {})
      await prisma.recording.delete({ where: { id: recording.id } }).catch(() => {})
      return NextResponse.json(charge.body, { status: charge.status })
    }

    // fire-and-forget — pipeline.ts 상단 "실행 모델" 주석 참고. 실패는 파이프라인
    // 내부에서 Recording.status를 FAILED로 남기므로 여기선 로그만 남긴다(+선차감분 환불).
    runTranscriptionPipeline(recording.id, { numSpeakers }).catch((e) => {
      console.error(`[api/recordings] 파이프라인 비동기 실행 실패 recording=${recording.id}`, e)
      // `reason`의 상관키는 사후 정리(`recordings/orphanCleanup.ts`)가 "이미 환불된 고아"를
      // 식별하는 근거다 — 분석 경로와 같은 이유·같은 쌍 계약이라 문자열을 직접 만들지 않고
      // `refundReasonFor`를 거친다(usageMeter.ts "상관키 단일 출처" 절).
      refundCharge(session.user.id, charge, refundReasonFor('STT_FAILED', recording.id)).catch((refundErr) => {
        console.error(`[api/recordings] STT 실패 환불 처리 중 오류 recording=${recording.id}`, refundErr)
      })
    })

    return NextResponse.json({ ok: true, id: recording.id, status: 'UPLOADED' }, { status: 201 })
  } catch (e) {
    console.error('[api/recordings] 업로드 처리 실패', e)
    await prisma.recording.update({ where: { id: recording.id }, data: { status: 'FAILED' } }).catch(() => {})
    return NextResponse.json({ ok: false, error: '업로드 처리 중 오류가 발생했습니다' }, { status: 500 })
  }
}
