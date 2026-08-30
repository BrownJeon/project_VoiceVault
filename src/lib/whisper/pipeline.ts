/**
 * WhisperX+pyannote 전사 파이프라인 오케스트레이션 — task-002 analyst 스펙 그대로:
 * ffmpeg 16kHz mono WAV 정규화 → 10분 청크 분할 → 청크별 `/transcribe-chunk` 순차 호출
 * (전역 오프셋 보정, 청크 완료마다 `Transcript.progressPct` 갱신) → 정규화된 전체
 * 오디오 1회로 `/diarize` 호출 → `alignSpeakers.ts` 정렬 → `Speaker`/`TranscriptSegment`
 * 저장.
 *
 * `POST /api/recordings`가 응답을 반환한 뒤에도 이 함수는 계속 실행된다(await 없이
 * fire-and-forget 호출, 아래 실행 모델 참고) — 진행률은 `Transcript.progressPct`를
 * 클라이언트가 폴링해서 본다(`(main)/recordings/[id]` 페이지).
 *
 * 실행 모델: 이 프로젝트는 별도 작업 큐가 없는 MVP다. `next start`(pm2, 상시 프로세스)
 * 위에서 route handler가 응답을 보낸 뒤에도 아직 완료되지 않은 Promise는 계속
 * 실행된다(서버리스/엣지처럼 응답과 함께 함수가 종료되지 않음) — bjj `voiceAnalysis.js`
 * `transcribeLongAudio`와 동일한 성격의 장시간 백그라운드 처리 패턴.
 */
import { spawn } from 'node:child_process'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { prisma } from '@/lib/db'
import { resolveRowScaledTxTimeoutMs, TX_MAX_WAIT_MS } from '@/lib/txBudget'
import { TRANSCRIBE_CHUNK_SEC } from '@/lib/recordings/progressStages'
import { transcribeChunk, diarize } from '@/lib/whisper/client'
import {
  mergeChunks,
  alignSpeakers,
  buildFullText,
  collectUsedLabels,
  assignSpeakerColors,
  type ChunkTranscribeInput,
} from '@/lib/whisper/alignSpeakers'

/** 청크 길이(초) — analyst 확정값(10분). 총 처리량에 거의 영향 없고 진행률 UX/경계
 *  아티팩트/재시도 비용의 절충점(analyst 진행기록 "산출물 1" 표 B).
 *
 *  task-023 라운드 C에서 `lib/recordings/progressStages.ts`로 옮겼다 — 화면이 이 값으로
 *  총 청크 수를 역산하기 때문이다(`deriveChunkProgress`). 두 벌이 되면 여기만 바꿨을 때
 *  화면이 조용히 틀린 청크 수를 말한다. 이름은 이 파일의 기존 사용처를 위해 유지한다. */
const CHUNK_SEC = TRANSCRIBE_CHUNK_SEC

/**
 * ffmpeg 두 단계의 spawn 상한 — 원래 `normalizeAndSplit` 안의 인라인 리터럴이었다.
 *
 * task-025가 export const로 승격했다: 고아 전사의 "결정적 상한"(`recordings/orphanCleanup.ts`
 * `resolveTranscribeOrphanMs`)이 이 두 값 + 청크/화자분리 상한의 **합**이라, 여기 숫자가
 * 바뀌었는데 정리 쪽이 옛 값을 더하고 있으면 아직 살아 있는 파이프라인을 고아로 오판해
 * 마감·환불해 버린다. `TRANSCRIBE_CHUNK_SEC`를 progressStages로 올린 것과 같은 이유다
 * (두 벌이 되는 순간 한쪽만 바뀐다). 값·동작은 승격 전과 동일하다.
 */
export const FFMPEG_NORMALIZE_TIMEOUT_MS = 20 * 60 * 1000
export const FFMPEG_SPLIT_TIMEOUT_MS = 10 * 60 * 1000

/**
 * 허용하는 최대 녹음 길이(분) — analyst 확정 초기값, env로 오버라이드 가능.
 *
 * 쓰는 곳이 둘이고 **의미가 맞물려 있다**: 업로드 라우트의 거부 기준이면서, 동시에 길이를
 * 모르는 고아 전사의 시효 폴백 "최악값"이다(`recordings/orphanCleanup.ts`
 * `resolveTranscribeOrphanMs`). 두 곳에 리터럴로 복제돼 있으면 상한을 늘렸을 때 정리 쪽만
 * 옛 값을 써서 **아직 살아 있는 긴 녹음의 전사를 고아로 오판해 마감·환불**할 수 있다.
 * REV-025-3 — 이번 라운드가 환불 `reason` 상관키를 단일 출처로 묶은 것과 같은 이유다.
 *
 * 서버 전용 모듈에 두는 것이 중요하다: 클라이언트 번들에서는 `process.env.MAX_RECORDING_MIN`이
 * 비어(NEXT_PUBLIC_ 접두어가 없으므로) 조용히 기본값으로 갈린다.
 */
export const MAX_RECORDING_MIN = Number(process.env.MAX_RECORDING_MIN) || 60

/**
 * ── 세그먼트 영속화 트랜잭션 (task-019) ─────────────────────────────────────
 *
 * Prisma 콜백형 트랜잭션의 기본 상한 5000ms에 걸려 P2028로 죽던 자리다(35분 녹음이
 * `createMany` 디스패치 시점에 이미 8364ms 경과). 조치는 두 갈래를 **함께** 쓴다 —
 * 하나만으로는 같은 방식으로 다시 깨진다.
 *
 * 1. **트랜잭션 안의 작업을 줄인다.** `Speaker` upsert N회(화자 수만큼 순차 왕복)를
 *    트랜잭션 **밖**으로 뺐다. 실패한 쿼리가 `createMany`였으므로 그 8364ms는 전부
 *    "화자 upsert N회 + `deleteMany` 1회"에서 나온 것이다(둘의 비중은 실측하지 못했다).
 *    남은 트랜잭션은 쿼리 4개로 고정되고, 길이에 비례하는 것은 `createMany` 하나뿐이다.
 * 2. **남은 예산을 작업량에서 유도한다** — `@/lib/txBudget` 참조(계수의 근거·한계도 거기).
 *
 * `createMany`를 배치로 쪼개는 선택은 하지 **않았다**: 트랜잭션 전체 길이는 그대로인데
 * 왕복만 늘어 오히려 길어진다. 단일 INSERT 크기도 문제 없다(60분·약 2000행이라도 수백 KB
 * 규모로, MariaDB `max_allowed_packet` 기본값 16MB에 한참 못 미친다 — 다만 라이브 서버의
 * 실제 설정값을 조회해 확인하지는 않았다).
 *
 * ── 원자성 경계 ──────────────────────────────────────────────────────────────
 * 트랜잭션을 아예 없애지는 않았다. 지켜야 하는 불변식은 **"완성되지 않은 세그먼트 집합이
 * 절대 공개되지 않는다"**(write-then-publish)이고, 세그먼트 쓰기와 게이트 갱신
 * (`progressPct=100`·`status=TRANSCRIBED`)은 **같은 트랜잭션 안에** 남겨 둔다.
 *
 * **이 불변식에 상호배제 백스톱은 없다**(REV-019 M-4): `runTranscriptionPipeline`은 어떤
 * 락도 잡지 않는다 — `withUserLock`/`recording:` 락은 파생물 재생성 경로끼리만 줄 세운다.
 * 정합성은 **전적으로 이 트랜잭션의 커밋 순서**에만 의존한다.
 *
 * 반면 `Speaker` 행은 그 자체로 공개 상태가 아니다. 밖으로 뺄 때의 대가는 **트랜잭션이
 * 실패하면 세그먼트 없는 Speaker 행이 남는다**는 것 하나인데, (a) `@@unique([recordingId,
 * label])` 덕에 재실행 시 같은 행으로 upsert되어 중복이 안 생기고, (b) 녹음 삭제 시 FK
 * CASCADE로 사라지며, (c) 해당 녹음은 `status=FAILED`라 화면에 전사 패널이 안 뜬다.
 * 참조 무결성도 오히려 강해진다 — `TranscriptSegment.speakerId`가 가리킬 `Speaker` 행이
 * `createMany` 시점에 이미 커밋돼 있다.
 *
 * **읽는 쪽 전수 조사(REV-019 §1)에서 확인된 주의점 2건** — 세그먼트 없는 Speaker를 보고도
 * 해를 끼치는 경로는 없지만, 그중 두 곳이 안전한 이유는 여기 적힌 status 게이트가 **아니다**:
 *  - `lib/ai/kbSync.ts` — 자신의 `segments.length === 0` 조기 반환으로 안전하다.
 *  - `lib/vault/noteBuilder.ts` — 자신의 `analyses.length === 0` 조기 반환으로 안전하다.
 * 즉 이 두 곳의 조기 반환을 "status 게이트가 지켜주니까"라며 걷어내면, 미완성 상태로 vault
 * 노트·KB 청크가 발행된다. 걷어내기 전에 이 문단을 볼 것.
 */

function runProcess(cmd: string, args: string[], timeoutMs: number): Promise<string> {
  return new Promise((resolve, reject) => {
    const proc = spawn(cmd, args, { timeout: timeoutMs })
    let stdout = ''
    let stderr = ''
    proc.stdout?.on('data', (d) => {
      stdout += d
    })
    proc.stderr?.on('data', (d) => {
      stderr += d
    })
    proc.on('error', (e: NodeJS.ErrnoException) => {
      reject(new Error(e.code === 'ENOENT' ? `${cmd} 명령이 설치되어 있지 않습니다` : e.message))
    })
    proc.on('close', (code, signal) => {
      if (signal) return reject(new Error(`${cmd} 강제 종료 (signal: ${signal})`))
      if (code !== 0) return reject(new Error(stderr.trim() || `${cmd} 종료 코드: ${code}`))
      resolve(stdout)
    })
  })
}

/** 업로드된 원본 파일의 길이(초)를 ffprobe로 측정 — 업로드 API가 `MAX_RECORDING_MIN`
 *  초과 여부를 무거운 파이프라인 실행 전에 즉시 거부하는 데 쓴다. */
export async function probeDurationSec(filePath: string): Promise<number> {
  const out = await runProcess(
    'ffprobe',
    ['-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', filePath],
    30_000,
  )
  const n = Number(out.trim())
  if (!Number.isFinite(n) || n < 0) throw new Error(`ffprobe duration 파싱 실패: ${out}`)
  return n
}

/** 원본 파일 → 16kHz mono WAV 정규화 → 10분 세그먼트 분할. 반환값은 분할된 청크
 *  파일 경로(인덱스 오름차순). 정규화본(`norm.wav`) 자체가 `/diarize` 입력이 된다. */
async function normalizeAndSplit(inputPath: string, workDir: string): Promise<{ normPath: string; chunkPaths: string[] }> {
  const normPath = path.join(workDir, 'norm.wav')
  // ffmpeg 기본 wav 인코더는 pcm_s16le — whisper-service가 stdlib `wave` 모듈로 길이를
  // 재는 전제(analyst 스펙엔 명시 안 됐지만 코덱을 암묵 가정하지 않도록 명시).
  await runProcess(
    'ffmpeg',
    ['-y', '-i', inputPath, '-ar', '16000', '-ac', '1', '-c:a', 'pcm_s16le', normPath],
    FFMPEG_NORMALIZE_TIMEOUT_MS,
  )

  const chunkPattern = path.join(workDir, 'chunk-%03d.wav')
  await runProcess(
    'ffmpeg',
    ['-y', '-i', normPath, '-f', 'segment', '-segment_time', String(CHUNK_SEC), '-c', 'copy', chunkPattern],
    FFMPEG_SPLIT_TIMEOUT_MS,
  )

  const files = (await fs.readdir(workDir)).filter((f) => f.startsWith('chunk-') && f.endsWith('.wav')).sort()
  if (files.length === 0) throw new Error('ffmpeg 청크 분할 결과가 비어 있습니다')

  return { normPath, chunkPaths: files.map((f) => path.join(workDir, f)) }
}

async function updateProgress(transcriptId: string, pct: number): Promise<void> {
  await prisma.transcript.update({ where: { id: transcriptId }, data: { progressPct: pct } })
}

export interface RunPipelineOptions {
  /** 사용자가 업로드 시 화자 수를 정확히 알려줬을 때(analyst "계층 전략" 1순위). */
  numSpeakers?: number
  minSpeakers?: number
  maxSpeakers?: number
}

/**
 * Recording 하나의 전사+화자분리 파이프라인 전체를 실행한다. 실패 시 `Recording.status`를
 * FAILED로 남기고 예외를 다시 던진다(호출부가 로그만 남기고 삼킬지는 호출부 책임).
 */
export async function runTranscriptionPipeline(recordingId: string, opts: RunPipelineOptions = {}): Promise<void> {
  const recording = await prisma.recording.findUniqueOrThrow({ where: { id: recordingId } })
  const workDir = await fs.mkdtemp(path.join(os.tmpdir(), 'vv-pipeline-'))
  const pipelineStartedAt = Date.now()

  try {
    await prisma.recording.update({ where: { id: recordingId }, data: { status: 'TRANSCRIBING' } })

    // Transcript는 진행률 갱신 지점으로 먼저 만든다. fullText는 최종 병합 시점에만
    // 채워진다 — MySQL은 LONGTEXT 컬럼에 DEFAULT를 걸 수 없어 빈 문자열을 여기서
    // 명시적으로 넣는다(schema.prisma Transcript.progressPct 주석 참고).
    const transcript = await prisma.transcript.upsert({
      where: { recordingId },
      update: { progressPct: 0, fullText: '' },
      create: { recordingId, fullText: '', progressPct: 0 },
    })

    const { normPath, chunkPaths } = await normalizeAndSplit(recording.storagePath, workDir)
    await updateProgress(transcript.id, 5)

    const chunkResults: ChunkTranscribeInput[] = []
    let detectedLanguage: string | undefined

    // 순차 처리(analyst "공통 전제" — CPU-only 단일 워커 직렬화와 대칭되는 클라이언트
    // 측 원칙이기도 하다: 동시에 여러 청크를 보내봐야 whisper-service가 asyncio.Lock으로
    // 직렬화하므로 이득이 없고, 순차라야 청크0 감지 언어를 청크1..N에 넘길 수 있다).
    for (let i = 0; i < chunkPaths.length; i++) {
      const result = await transcribeChunk(chunkPaths[i], i === 0 ? undefined : detectedLanguage)
      if (i === 0) detectedLanguage = result.language
      chunkResults.push({ durationSec: result.durationSec, segments: result.segments })

      const pct = 5 + Math.round((75 * (i + 1)) / chunkPaths.length)
      await updateProgress(transcript.id, pct)
    }

    const totalDurationSec = chunkResults.reduce((sum, c) => sum + c.durationSec, 0)

    // ── 단계 경계 실측 로그 (task-023 라운드 C, 사양 §7) ──────────────────────
    // 전사 소요의 실측 표본이 35분 녹음 **1건**뿐이라, 진행 표시의 정체 임계(§2-5)가
    // 잠정값에 머물러 있다. DB·응답과 무관한 이 두 줄이 다음 실사용 업로드부터 계수를
    // 자동으로 쌓는다 — 없으면 근거가 영원히 1점이다(txBudget의 `elapsed=` 관례 그대로).
    //
    // 시작 줄의 `elapsed=`는 파이프라인 시작부터의 누적이라 **ffmpeg 정규화·분할 + 청크
    // 전사 몫**(§7이 지목한 미실측 항목)이 여기서 역산된다. 완료 줄의 `elapsed=`가
    // 화자분리 단독 몫이다(현재 유일한 실측: 35분 녹음 → 약 18분).
    const diarizeStartedAt = Date.now()
    console.info(
      `[whisper/pipeline] recording=${recordingId} 화자분리 시작 — ` +
        `audioSec=${Math.round(totalDurationSec)} chunks=${chunkPaths.length} ` +
        `elapsed=${diarizeStartedAt - pipelineStartedAt}ms`,
    )

    const diarizeResult = await diarize(normPath, {
      numSpeakers: opts.numSpeakers,
      minSpeakers: opts.numSpeakers == null ? (opts.minSpeakers ?? 1) : undefined,
      maxSpeakers: opts.numSpeakers == null ? (opts.maxSpeakers ?? 8) : undefined,
      durationSec: totalDurationSec,
    })

    console.info(
      `[whisper/pipeline] recording=${recordingId} 화자분리 완료 — ` +
        `audioSec=${Math.round(totalDurationSec)} turns=${diarizeResult.turns.length} ` +
        `elapsed=${Date.now() - diarizeStartedAt}ms`,
    )

    await updateProgress(transcript.id, 90)

    const merged = mergeChunks(chunkResults)
    const aligned = alignSpeakers(merged, diarizeResult.turns)
    const usedLabels = collectUsedLabels(aligned)
    const speakerAssignments = assignSpeakerColors(usedLabels)
    const fullText = buildFullText(merged)

    // 트랜잭션 **밖**에서 먼저 — 근거는 위 "트랜잭션 예산"·"원자성 경계" 주석.
    const speakerIdByLabel = new Map<string, string>()
    for (const sa of speakerAssignments) {
      const speaker = await prisma.speaker.upsert({
        where: { recordingId_label: { recordingId, label: sa.label } },
        update: { colorHex: sa.colorHex },
        create: { recordingId, label: sa.label, colorHex: sa.colorHex },
      })
      speakerIdByLabel.set(sa.label, speaker.id)
    }

    const persistTimeoutMs = resolveRowScaledTxTimeoutMs(aligned.length)
    const persistStartedAt = Date.now()

    try {
      await prisma.$transaction(
        async (tx) => {
          // 재시도 등으로 파이프라인이 다시 돌 경우를 대비해 기존 세그먼트를 지우고
          // 다시 생성한다 — seq/오프셋이 재실행마다 달라질 수 있어 upsert보다 안전.
          await tx.transcriptSegment.deleteMany({ where: { transcriptId: transcript.id } })
          if (aligned.length > 0) {
            await tx.transcriptSegment.createMany({
              data: aligned.map((seg) => ({
                transcriptId: transcript.id,
                speakerId: seg.speakerLabel ? (speakerIdByLabel.get(seg.speakerLabel) ?? null) : null,
                seq: seg.seq,
                startSec: seg.startSec,
                endSec: seg.endSec,
                text: seg.text,
              })),
            })
          }

          // 세그먼트 쓰기 **뒤에** 게이트를 연다(write-then-publish). 이 순서가 곧 위
          // "원자성 경계"가 지키는 불변식이다 — 순서를 바꾸면 완성 전 상태가 공개된다.
          await tx.transcript.update({
            where: { id: transcript.id },
            data: { fullText, language: detectedLanguage ?? null, progressPct: 100 },
          })

          await tx.recording.update({
            where: { id: recordingId },
            data: { status: 'TRANSCRIBED', durationSec: Math.round(totalDurationSec) },
          })
        },
        { timeout: persistTimeoutMs, maxWait: TX_MAX_WAIT_MS },
      )
    } catch (e) {
      // 실패 원인 특정에 필요한데 Prisma 에러가 담지 못하는 값만 남긴다(P2028은 설정된
      // 상한과 경과 시간을 스스로 알려주지만 **세그먼트 수**는 모른다). 에러 자체는
      // 감싸지 않고 그대로 재던진다 — 이번 결함이 즉시 특정된 근거가 Prisma의 원문
      // 메시지였으므로 그것을 가리면 안 된다(task-019 R3).
      console.warn(
        `[whisper/pipeline] recording=${recordingId} 세그먼트 저장 트랜잭션 중단 — ` +
          `segments=${aligned.length} speakers=${speakerAssignments.length} ` +
          `budget=${persistTimeoutMs}ms elapsed=${Date.now() - persistStartedAt}ms`,
      )
      throw e
    }

    // 예산 계수(60초+30ms/세그먼트)는 실측 데이터가 없는 상태에서 정한 값이다. 이 줄이
    // 그 데이터를 만든다 — 다음 라운드가 추측 대신 이 로그로 계수를 조정할 수 있다.
    console.info(
      `[whisper/pipeline] recording=${recordingId} 세그먼트 저장 완료 — ` +
        `segments=${aligned.length} speakers=${speakerAssignments.length} ` +
        `elapsed=${Date.now() - persistStartedAt}ms budget=${persistTimeoutMs}ms`,
    )
  } catch (e) {
    // task-015 IMP-001 — 사용자가 처리 도중 녹음을 삭제하면(DELETE /api/recordings/[id])
    // 이 파이프라인의 다음 DB 쓰기가 반드시 실패한다: 진행률 갱신은 "레코드 없음"(P2025),
    // Transcript 생성은 FK 위반(P2003). 이건 결함이 아니라 **의도된 취소 경로**이므로
    // 여기서 구분해 조용히 종료한다(다음 청크 경계에서 최대 10분 이내 자연 종료 —
    // 별도 작업 큐·취소 토큰이 없는 MVP라 in-flight ffmpeg/HTTP 호출까지 즉시 끊지는
    // 않는다). 재던지지 않는 것이 핵심이다 — 호출측(`POST /api/recordings`)의 catch가
    // `refundCharge`로 STT 선차감을 환불하기 때문에, 재던지면 "업로드 → 즉시 삭제 →
    // 전액 환불"을 반복해 CPU만 소모시키는 환불 farming 경로가 열린다. 사용자가 스스로
    // 지운 건 STT 실패가 아니므로 환불하지 않는다.
    const stillExists = await prisma.recording
      .findUnique({ where: { id: recordingId }, select: { id: true } })
      // 조회 자체가 실패(DB 장애 등)하면 "아직 존재한다"고 보수적으로 가정해 기존
      // 실패 처리 경로를 그대로 타게 한다 — 장애를 취소로 오분류하지 않기 위함.
      .catch(() => ({ id: recordingId }))
    if (!stillExists) {
      console.warn(`[whisper/pipeline] recording=${recordingId} 처리 중 삭제됨 — 파이프라인 중단(사용자 취소)`)
      return
    }

    console.error(`[whisper/pipeline] recording=${recordingId} 파이프라인 실패`, e)
    await prisma.recording.update({ where: { id: recordingId }, data: { status: 'FAILED' } }).catch(() => {})
    throw e
  } finally {
    await fs.rm(workDir, { recursive: true, force: true }).catch(() => {})
  }
}
