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
import { probeDurationSec, runTranscriptionPipeline } from '@/lib/whisper/pipeline'
import { checkAndCharge, refundCharge } from '@/lib/billing/usageMeter'

export const dynamic = 'force-dynamic'

// analyst 확정값(task-002 "타임아웃·상한 제안") — 실측 전 초기값, env로 오버라이드 가능.
const MAX_RECORDING_MIN = Number(process.env.MAX_RECORDING_MIN) || 60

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

  const titleRaw = form.get('title')
  const title =
    (typeof titleRaw === 'string' && titleRaw.trim().normalize('NFC')) || path.parse(file.name || 'recording').name

  const notebookIdRaw = form.get('notebookId')
  const notebookId = typeof notebookIdRaw === 'string' && notebookIdRaw.trim() ? notebookIdRaw : null

  const numSpeakersRaw = form.get('numSpeakers')
  const numSpeakersParsed =
    typeof numSpeakersRaw === 'string' && numSpeakersRaw.trim() ? Number(numSpeakersRaw) : undefined
  const numSpeakers =
    numSpeakersParsed != null && Number.isFinite(numSpeakersParsed) && numSpeakersParsed > 0
      ? Math.round(numSpeakersParsed)
      : undefined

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

    const durationSec = await probeDurationSec(storagePath).catch((e) => {
      console.error(`[api/recordings] ffprobe 실패 recording=${recording.id}`, e)
      return null
    })

    if (durationSec != null && durationSec > MAX_RECORDING_MIN * 60) {
      await fs.rm(path.dirname(storagePath), { recursive: true, force: true }).catch(() => {})
      await prisma.recording.delete({ where: { id: recording.id } }).catch(() => {})
      return NextResponse.json(
        { ok: false, error: `녹음 길이가 상한(${MAX_RECORDING_MIN}분)을 초과합니다` },
        { status: 400 },
      )
    }

    await prisma.recording.update({
      where: { id: recording.id },
      data: { storagePath, durationSec: durationSec != null ? Math.round(durationSec) : null },
    })

    // 전사 시작 전 선차감(task-010 analyst 산출물4 "차감 시점 원칙") — quantity는 "분"
    // 단위. durationSec를 못 구했으면(ffprobe 실패) 최소 과금(1분)으로 취급해 무료 우회를
    // 막는다. STT 실패로 파이프라인이 FAILED 종결되면 아래 catch에서 자동 환불한다.
    const chargeMinutes = durationSec != null ? durationSec / 60 : 1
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
      refundCharge(session.user.id, charge, 'REFUND_STT_FAILED').catch((refundErr) => {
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
