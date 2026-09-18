/**
 * 고아 `RUNNING`/`TRANSCRIBING` 정리 — task-025(백로그 A-1), analyst 사양 §6-1.
 *
 * ## 이 모듈이 없애는 결함
 *
 * 분석·전사는 작업 큐 없는 fire-and-forget이라(`analysisRunner.ts` · `whisper/pipeline.ts`
 * 상단 "실행 모델") 실행 중 pm2가 재기동되면 그 행이 진행 중 상태로 **영원히** 남는다.
 * 분석 쪽은 그게 단순한 잔여물이 아니라 **기능 차단**이었다: `analyze/route.ts`의 중복
 * 가드가 RUNNING 행의 **존재만** 보므로, 고아가 하나 생긴 템플릿은 다시는 분석할 수
 * 없었다(409). 사용자에겐 버튼이 그냥 비활성으로 보이고 원인을 알 방법이 없었다.
 *
 * ## 왜 cron도 부팅 훅도 아닌가 (사양 §2)
 *
 * 정리 지점은 **서버 2곳뿐**이다 — ⓐ analyze 가드(시효 지난 RUNNING을 그 자리에서 마감하고
 * 통과) ⓑ 상세 GET의 lazy sweep(폴링 겸용). 409 영구 차단은 가드에서 태어났으므로 가드에서
 * 죽인다. sweep은 §1-F 덕에 타이밍이 보장된다: 폴링 재예약이 **응답을 처리한 뒤**에만
 * 결정되므로 정체 임계를 넘긴 뒤 반드시 폴링 GET이 1회 더 도착한다.
 * cron·부팅 훅은 상시 프로세스/신규 기동 경로라는 새 장애 표면을 지불하면서 얻는 것이
 * "아무도 다시 열지 않는 녹음"의 환불 자동화뿐이라 이번 라운드에서 기각했다(Leader 판정
 * §12-R 2번). finalize가 멱등이라 나중에 훅 하나만 붙이면 되는 구조로 남겨 둔다.
 *
 * **정상 경로 추가 DB 쿼리 0**이 이 설계의 성능 계약이다 — 감지는 GET이 이미 조회한
 * 스냅샷만으로 하고(추가 쿼리 없음), 쓰기는 고아를 실제로 발견했을 때만 일어난다.
 *
 * ## 서버 전용 — 클라이언트 컴포넌트에서 import 금지 (사양 §6-1)
 *
 * `whisper/client`(node:http)·`whisper/pipeline`(node:child_process)을 전이 의존한다.
 * 판정 상수를 `progressStages.ts`(순수 모듈, 화면이 import)와 **분리해 둔 이유가 이것**이다.
 */
import { ANALYSIS_STALL_MS, PROOFREAD_STALL_MS, TRANSCRIBE_CHUNK_SEC } from './progressStages'
import { CHUNK_TIMEOUT_MS, resolveDiarizeTimeoutMs } from '@/lib/whisper/client'
import { FFMPEG_NORMALIZE_TIMEOUT_MS, FFMPEG_SPLIT_TIMEOUT_MS, MAX_RECORDING_MIN } from '@/lib/whisper/pipeline'
import { COST_TABLE, orphanRefundReasonsFor, refundReasonFor } from '@/lib/billing/usageMeter'
import { appendLedgerEntry, withTokenLedgerLock } from '@/lib/billing/tokenLedger'
// 환불 판정 2종은 task-032에서 `billing/orphanRefund.ts`로 옮겼다 — Ask 경로가 같은 3중
// 방어를 쓰게 되면서 두 벌이 되면 안 되는 코드가 됐다(그쪽 헤더 참고). 동작은 그대로다.
import { alreadyRefunded, resolveRefundPlan, type RefundPlan } from '@/lib/billing/orphanRefund'
// 환불 3회 상한 판정은 **러너와 이 경로가 같은 헬퍼를 공유해야** 한다(task-038) — 두 벌이
// 되면 고아 경로로만 상한이 새어나가 "실패시키고 환불받기"가 무한히 가능해진다.
import {
  judgeAndRefundProofread,
  proofreadRefundSuffix,
  PROOFREAD_REFUND_CAPPED_NOTICE,
} from '@/lib/billing/proofreadRefund'

/**
 * 결정적 상한에 얹는 여유분. 몫은 **명시 상한이 없는 잔여 작업**이다(사양 §4-2): 단건 DB
 * 쿼리들(진행률 갱신·Speaker upsert)·업로드 파일 쓰기·세그먼트 저장 트랜잭션(예산 상한이
 * ≤10분이나 실측은 1.8초). 이들이 15분을 넘긴다면 그건 이미 DB 장애 국면이다.
 */
export const TRANSCRIBE_ORPHAN_MARGIN_MS = 15 * 60 * 1000

/** §5-2 확정 문구의 "N분"은 하드코딩하지 않고 임계에서 파생시킨다(§5-1과 동일 규칙) —
 *  `ANALYSIS_STALL_MS`가 바뀌면 화면 문구와 저장 문구가 함께 따라온다. task-035에서 임계가
 *  20분 → 39분이 됐을 때 이 문구가 코드 수정 없이 따라온 것이 그 규칙의 값이다. */
const ANALYSIS_STALL_MIN = Math.round(ANALYSIS_STALL_MS / 60_000)

/** §5-2 기본 문구(환불이 없었을 때 저장되는 최종 문구). */
export const ORPHAN_ANALYSIS_ERROR_MESSAGE =
  `분석이 최대 실행 상한(${ANALYSIS_STALL_MIN}분)이 지나도 완료되지 않아 실패로 정리했습니다. ` +
  `서버가 재시작되면 진행 중이던 분석은 복구되지 않습니다. 같은 템플릿으로 다시 분석을 실행할 수 있습니다.`

/** §5-2 환불 문장 — **환불이 실제로 실행된 경우에만** 덧붙인다. OWNER/SUBSCRIPTION에 붙이면
 *  차감이 없었거나 원장 무관인데 "환불되었습니다"라고 말하는 거짓말이 된다. */
export function orphanAnalysisRefundSuffix(cost: number): string {
  return `차감된 토큰 ${cost} VVT는 환불되었습니다.`
}

/**
 * 전사 고아의 시효 — 표시용 잠정 임계가 아니라 **결정적 상한**을 쓴다(사양 §4-2).
 *
 * 파이프라인의 모든 외부 호출에 AbortController/spawn 상한이 걸려 있으므로 그 합이
 * "이 시각이 지나도 살아 있을 수는 없다"의 증명이다. 라운드 C의 `TRANSCRIBE_POLL_STOP_*`는
 * 실측 1건 기반 UX 휴리스틱이라 **데이터 마감의 근거가 될 수 없다** — 표시는 잠정 임계,
 * 데이터 마감은 결정적 상한. 대가는 마감이 수 시간 뒤라는 것인데, 사용자 탈출구는 이미
 * 따로 있다(삭제 후 재업로드 — DELETE 핸들러의 공식 정책). 자동 마감은 정직한 상태와
 * 환불을 위한 백스톱이다.
 *
 * 참고값: d=2111초→315분, d=3600초→435분, d=30초→180분, d 미상→435분.
 */
export function resolveTranscribeOrphanMs(durationSec: number | null | undefined): number {
  // 길이를 모르면(UPLOADED 고아 등) **최악값**으로 보수적으로 잡는다 — 짧게 잡으면 아직
  // 살아 있는 파이프라인을 고아로 오판해 마감·환불한다.
  const d =
    durationSec != null && Number.isFinite(durationSec) && durationSec > 0 ? durationSec : MAX_RECORDING_MIN * 60
  const chunks = Math.ceil(d / TRANSCRIBE_CHUNK_SEC)
  return (
    FFMPEG_NORMALIZE_TIMEOUT_MS +
    FFMPEG_SPLIT_TIMEOUT_MS +
    chunks * CHUNK_TIMEOUT_MS +
    resolveDiarizeTimeoutMs(d) +
    TRANSCRIBE_ORPHAN_MARGIN_MS
  )
}

export interface FinalizeOrphanAnalysisInput {
  analysisId: string
  recordingId: string
  userId: string
}

export type FinalizeOutcome = 'finalized' | 'already-finalized'

/**
 * 시효 지난 `RUNNING` 분석 하나를 `FAILED`로 마감하고, 필요하면 선차감분을 환불한다.
 *
 * **멱등성 세 겹**(사양 §3-3) — 전부 `withTokenLedgerLock`이 여는 **하나의 트랜잭션** 안이다:
 *  1. **CAS**(`updateMany where status:'RUNNING'`) — count 0이면 이미 누가 마감한 것이라
 *     환불 없이 물러난다. 가드와 sweep이 같은 행에 동시에 달려들어도 승자는 하나다.
 *     그래서 이 함수는 **락 밖에서 불러도 안전하다** — 안전 근거가 락이 아니라 CAS다.
 *  2. **상관키** — 러너가 이미 환불한 고아(§1-A ⓑ)를 식별해 건너뛴다.
 *  3. **원자성** — CAS·상관키 확인·원장 기록이 한 트랜잭션이라 "환불만 되고 마감 안 됨" /
 *     "마감만 되고 환불 유실" 중간 상태가 없다.
 *
 * **락 순서: User(FOR UPDATE) → Analysis → TokenLedgerEntry → Recording.** 이 순서만 잡는다.
 * User를 잠그는 다른 경로(`checkAndCharge` TOKEN 분기 · `refundTokens`)는 그 락 안에서
 * Analysis/Recording을 건드리지 않고, Analysis/Recording을 쓰는 다른 경로(러너의 기록
 * 트랜잭션 · 파이프라인)는 User를 잠그지 않는다 → 순환 없음(Reviewer 확인 포인트).
 *
 * 트랜잭션 예산: 단일행 쿼리 **최대 8개 고정**이고 행 수에 비례하는 작업이 전혀 없다.
 * 그래서 콜백형 기본 상한(5초·maxWait 2초)을 그대로 쓴다 — `txBudget` 유도 대상이 아니다
 * (08-28 계열 점검 기준: "콜백형 + 행 수 비례" 둘 **다**일 때만 예산을 유도한다).
 */
export async function finalizeOrphanAnalysis({
  analysisId,
  recordingId,
  userId,
}: FinalizeOrphanAnalysisInput): Promise<FinalizeOutcome> {
  return withTokenLedgerLock(userId, async (tx) => {
    // ① CAS — 멱등 1차 게이트.
    const won = await tx.analysis.updateMany({
      where: { id: analysisId, status: 'RUNNING' },
      data: { status: 'FAILED', errorMessage: ORPHAN_ANALYSIS_ERROR_MESSAGE },
    })
    if (won.count === 0) return 'already-finalized'

    // ② 환불 — TOKEN 상당 plan에서, 그리고 아직 환불되지 않았을 때만.
    const plan = await resolveRefundPlan(tx, userId)
    let refunded = 0
    if (plan === 'TOKEN') {
      const cost = COST_TABLE.LLM_ANALYZE(1) // = 2. analyze 라우트의 quantity는 코드상 항상 1이라 결정적(§1-B).
      const skip = await alreadyRefunded(tx, userId, orphanRefundReasonsFor('ANALYSIS', analysisId))
      if (!skip && cost > 0) {
        await appendLedgerEntry(tx, userId, cost, refundReasonFor('ORPHAN_ANALYSIS', analysisId))
        refunded = cost
        // 환불 사실을 사용자가 읽는 유일한 채널이 `errorMessage`다(분석 이력 카드).
        await tx.analysis.update({
          where: { id: analysisId },
          data: { errorMessage: `${ORPHAN_ANALYSIS_ERROR_MESSAGE} ${orphanAnalysisRefundSuffix(cost)}` },
        })
      }
    }

    // ③ Recording 복원 — **다른 템플릿의 분석이 아직 돌고 있으면 건드리지 않는다.**
    //    조건을 `status:'ANALYZING'`으로 한 번 더 좁히는 것은 러너의 실패 경로와 같은
    //    복원 의미론을 쓰기 위해서다(TRANSCRIBED로 되돌려 재시도를 즉시 가능하게).
    const stillRunning = await tx.analysis.count({ where: { recordingId, status: 'RUNNING' } })
    if (stillRunning === 0) {
      await tx.recording.updateMany({ where: { id: recordingId, status: 'ANALYZING' }, data: { status: 'TRANSCRIBED' } })
    }

    console.info(
      `[orphanCleanup] 고아 분석 마감 analysis=${analysisId} recording=${recordingId} ` +
        `plan=${plan} refunded=${refunded} stillRunning=${stillRunning}`,
    )
    return 'finalized'
  })
}

/** §5-2와 같은 규칙 — "N분"을 하드코딩하지 않고 임계에서 파생시킨다. */
const PROOFREAD_STALL_MIN = Math.round(PROOFREAD_STALL_MS / 60_000)

/** 고아 교정 job의 마감 문구(환불 여부와 무관한 기본 문장). */
export const ORPHAN_PROOFREAD_ERROR_MESSAGE =
  `교정 검사가 최대 실행 상한(${PROOFREAD_STALL_MIN}분)이 지나도 진행되지 않아 실패로 정리했습니다. ` +
  `서버가 재시작되면 진행 중이던 검사는 복구되지 않습니다. 다시 검사할 수 있습니다.`

export interface FinalizeOrphanProofreadJobInput {
  jobId: string
  recordingId: string
  userId: string
  /** 환불액 재구성용(`COST_TABLE.LLM_PROOFREAD(totalBatches)`) — 차감 시점의 `charge`는
   *  메모리와 함께 사라졌으므로 묶음 수에서 결정적으로 되돌린다. */
  totalBatches: number
  /** 로그용 — 하트비트(`updatedAt`) 대비 실제 경과(ms). */
  elapsedMs?: number
}

/**
 * 하트비트가 멈춘 `RUNNING` 교정 job 하나를 `FAILED`로 마감하고, 필요하면 선차감분을 환불한다.
 *
 * `finalizeOrphanAnalysis`와 **같은 멱등 3겹**이고 전부 `withTokenLedgerLock`이 여는 하나의
 * 트랜잭션 안이다: ① CAS(`updateMany where status:'RUNNING'`) ② 상관키 조회(러너가 이미
 * 환불했는지 — `judgeAndRefundProofread` 내부의 `alreadyRefunded`) ③ 원자성.
 *
 * **환불 3회 상한도 여기서 적용된다** — 러너와 같은 `judgeAndRefundProofread`를 거치므로
 * 카운트·환불·`refundedAt`이 이 트랜잭션 안에서 함께 일어나고, 판정 규칙이 두 벌이 되지 않는다.
 *
 * 락 순서는 `finalizeOrphanAnalysis`와 동일하다(User FOR UPDATE → ProofreadJob →
 * TokenLedgerEntry). `Recording`은 건드리지 않는다 — 교정은 녹음 상태의 한 단계가 아니다.
 */
export async function finalizeOrphanProofreadJob({
  jobId,
  recordingId,
  userId,
  totalBatches,
  elapsedMs,
}: FinalizeOrphanProofreadJobInput): Promise<FinalizeOutcome> {
  return withTokenLedgerLock(userId, async (tx) => {
    const won = await tx.proofreadJob.updateMany({
      where: { id: jobId, status: 'RUNNING' },
      data: { status: 'FAILED', errorMessage: ORPHAN_PROOFREAD_ERROR_MESSAGE },
    })
    if (won.count === 0) return 'already-finalized'

    const outcome = await judgeAndRefundProofread(tx, {
      userId,
      recordingId,
      jobId,
      totalBatches,
      reasonKind: 'ORPHAN_PROOFREAD',
    })
    const suffix =
      outcome.kind === 'refunded'
        ? proofreadRefundSuffix(outcome.cost)
        : outcome.kind === 'capped'
          ? PROOFREAD_REFUND_CAPPED_NOTICE
          : null
    if (suffix) {
      // 환불(또는 미환불) 사실을 사용자가 읽는 유일한 채널이 `errorMessage`다.
      await tx.proofreadJob.update({
        where: { id: jobId },
        data: { errorMessage: `${ORPHAN_PROOFREAD_ERROR_MESSAGE} ${suffix}` },
      })
    }

    console.info(
      `[orphanCleanup] 고아 교정 마감 job=${jobId} recording=${recordingId} ` +
        `totalBatches=${totalBatches} elapsedMs=${elapsedMs ?? 'unknown'} threshold=${PROOFREAD_STALL_MS}ms ` +
        `refund=${outcome.kind}`,
    )
    return 'finalized'
  })
}

export interface FinalizeOrphanTranscriptionInput {
  recordingId: string
  userId: string
  /** 감지 시점에 본 상태. CAS 조건이 되므로 **스냅샷 값 그대로** 넘겨야 한다. */
  snapshotStatus: 'UPLOADED' | 'TRANSCRIBING'
  durationSec: number | null | undefined
  /** 로그용 — 시효 앵커 대비 실제 경과(ms). 사양 §10의 실측 공백(여유 15분의 타당성)을
   *  실사고가 날 때마다 자동으로 축적한다. */
  elapsedMs?: number
}

/**
 * 시효 지난 전사 고아를 `FAILED`로 마감한다(사양 §4-3).
 *
 * **왜 FAILED인가**: 세그먼트가 한 건도 발행되지 않은 상태와 의미가 일치하고, 전용 UI
 * ("전사 처리 중 오류가 발생했습니다. 다시 업로드해 주세요.")와 삭제 흐름이 이미 있다.
 * `UPLOADED`로 되돌리는 것은 거짓 상태다 — "재전사 대기"처럼 보이지만 재전사 트리거 경로가
 * 없고(재업로드는 새 Recording), 폴링 판정에도 다시 걸린다. `TRANSCRIBED`는 세그먼트 0건인데
 * 완료를 주장하고 분석 시작까지 허용하게 되므로 명백히 틀렸다.
 *
 * **환불은 스냅샷이 `TRANSCRIBING`일 때만**(§1-E): `UPLOADED` 고아는 과금 여부를 판별할
 * 근거가 DB에 없다. 업로드 라우트의 "durationSec 저장 → 차감 → 파이프라인 시작" 사이 ms
 * 단위 창 2개 중 어디서 죽었는지 구분할 수 없어, 무환불로 마감한다.
 *
 * `Recording`에는 `errorMessage` 컬럼이 없다(스키마 불변 원칙) — 사유는 서버 로그로만 남고
 * 화면은 기존 FAILED 문구가 받는다(§5-3).
 */
export async function finalizeOrphanTranscription({
  recordingId,
  userId,
  snapshotStatus,
  durationSec,
  elapsedMs,
}: FinalizeOrphanTranscriptionInput): Promise<FinalizeOutcome> {
  return withTokenLedgerLock(userId, async (tx) => {
    // CAS는 **스냅샷 상태**를 조건으로 건다 — 그 사이 상태가 움직였으면(살아 있었다는 뜻)
    // count 0으로 안전하게 물러난다.
    const won = await tx.recording.updateMany({
      where: { id: recordingId, status: snapshotStatus },
      data: { status: 'FAILED' },
    })
    if (won.count === 0) return 'already-finalized'

    // ── 교착이 없는 진짜 근거 (REV-025-2) ────────────────────────────────────
    // 위 `recording.updateMany`도 InnoDB 행 락을 **새로 잡는다** — "일반 쿼리라 락이 아니다"는
    // 설명은 틀렸다. 안전한 실제 이유는 **User → Recording/TokenLedgerEntry를 역순으로 잡는
    // 다른 트랜잭션이 현재 없다**는 것이다:
    //  · 같은 사용자에 대한 `withTokenLedgerLock` 경로는 전부 콜백 진입 전에 User 행을
    //    `FOR UPDATE`로 잡아 완전히 직렬화된다(서로 순환할 수 없다).
    //  · User 락을 잡지 않는 유일한 관련 트랜잭션인 `pipeline.ts`의 세그먼트 저장은
    //    Recording만 건드리고 TokenLedgerEntry는 건드리지 않아 2-자원 순환이 성립하지 않는다.
    // **이 전제가 깨지는 변경(= User 락 없이 Recording과 TokenLedgerEntry를 함께 쓰는
    // 트랜잭션 추가)이 들어오면 여기서 교착이 가능해진다.**
    let refunded = 0
    const chargeable = durationSec != null && Number.isFinite(durationSec) && durationSec > 0
    let plan: RefundPlan | 'skipped' = 'skipped'
    if (snapshotStatus === 'TRANSCRIBING' && chargeable) {
      plan = await resolveRefundPlan(tx, userId)
      if (plan === 'TOKEN') {
        const cost = COST_TABLE.STT(durationSec / 60)
        const skip = await alreadyRefunded(tx, userId, orphanRefundReasonsFor('STT', recordingId))
        if (!skip && cost > 0) {
          await appendLedgerEntry(tx, userId, cost, refundReasonFor('ORPHAN_STT', recordingId))
          refunded = cost
        }
      }
    }

    console.info(
      `[orphanCleanup] 고아 전사 마감 recording=${recordingId} from=${snapshotStatus} ` +
        `durationSec=${durationSec ?? 'null'} elapsedMs=${elapsedMs ?? 'unknown'} ` +
        `threshold=${resolveTranscribeOrphanMs(durationSec)}ms plan=${plan} refunded=${refunded}`,
    )
    return 'finalized'
  })
}

/** 스냅샷의 시각 필드 — 라우트가 Prisma `Date`를 그대로 넘길 수도, 직렬화된 ISO 문자열을
 *  넘길 수도 있게 둘 다 받는다(둘을 오가며 변환하는 계층을 만들지 않기 위해). */
type SnapshotInstant = Date | string | null | undefined

function toEpochMs(value: SnapshotInstant): number | null {
  if (value == null) return null
  const ms = value instanceof Date ? value.getTime() : Date.parse(value)
  return Number.isFinite(ms) ? ms : null
}

export interface RecordingOrphanSnapshot {
  id: string
  userId: string
  status: string
  durationSec: number | null | undefined
  createdAt: SnapshotInstant
  /** `Transcript.createdAt` — 1순위 시효 앵커. UPLOADED 고아엔 Transcript 자체가 없다. */
  transcriptCreatedAt: SnapshotInstant
  analyses: { id: string; status: string; createdAt: SnapshotInstant }[]
  /** 교정 job(task-038). **옵셔널**이라 기존 호출부·테스트가 그대로 통과한다. 시효 앵커가
   *  `createdAt`이 아니라 `updatedAt`인 것이 분석과 다른 점이다(하트비트 — `PROOFREAD_STALL_MS`). */
  proofreadJobs?: { id: string; status: string; totalBatches: number; updatedAt: SnapshotInstant }[]
}

/**
 * 상세 GET이 **이미 조회한 스냅샷**으로 판정만 하고, 고아를 발견했을 때만 finalize를 부른다.
 * 그래서 정상 경로(고아 없음)의 추가 DB 쿼리가 **0**이다 — 이 라운드의 성능 계약(사양 §7).
 *
 * **절대 throw하지 않는다**(사양 §2-1·§6-3). 정리 실패로 GET 응답을 죽이면 폴링 화면
 * 전체가 에러로 덮인다 — 원 요청은 정리와 무관하게 성공해야 한다. 개별 finalize를 각각
 * try/catch로 감싸 하나가 실패해도 나머지가 계속되게 한다. 3초 폴링이 자동 재시도해 주므로
 * 이건 자가치유다(로그가 3초마다 쌓인다면 그 자체가 DB 장애 신호라 운영 신호로 수용한다).
 *
 * @returns 재조회가 필요한가. `already-finalized`도 **true**다 — 다른 경로가 이미 바꿨다는
 *          뜻이라 손에 든 스냅샷이 낡았고, 그대로 응답하면 사용자는 낡은 RUNNING을 본다.
 */
export async function sweepRecordingOrphans(snapshot: RecordingOrphanSnapshot): Promise<boolean> {
  const now = Date.now()
  let changed = false

  for (const analysis of snapshot.analyses) {
    if (analysis.status !== 'RUNNING') continue
    const startedAt = toEpochMs(analysis.createdAt)
    // 경과 불명은 **활성으로 본다** — 판정 못 하는 상태를 정체로 단정하면 멀쩡히 도는
    // 분석을 마감·환불한다(progressStages의 폴링 판정과 같은 기조).
    if (startedAt == null || now - startedAt <= ANALYSIS_STALL_MS) continue
    try {
      await finalizeOrphanAnalysis({ analysisId: analysis.id, recordingId: snapshot.id, userId: snapshot.userId })
      changed = true
    } catch (e) {
      console.error(`[orphanCleanup] 고아 분석 마감 실패 analysis=${analysis.id}(다음 폴링이 재시도)`, e)
    }
  }

  for (const job of snapshot.proofreadJobs ?? []) {
    if (job.status !== 'RUNNING') continue
    // **하트비트** 기준이다 — 러너가 묶음마다 카운터를 올리므로 `updatedAt`이 곧 마지막 진척
    // 시각이다. `createdAt`으로 재면 묶음이 많은 job이 정상 진행 중에도 임계를 넘는다.
    const beatAt = toEpochMs(job.updatedAt)
    // 경과 불명은 분석과 같은 기조로 **활성으로 본다**(판정 못 하는 상태를 정체로 단정하면
    // 멀쩡히 도는 검사를 마감·환불한다).
    if (beatAt == null || now - beatAt <= PROOFREAD_STALL_MS) continue
    try {
      await finalizeOrphanProofreadJob({
        jobId: job.id,
        recordingId: snapshot.id,
        userId: snapshot.userId,
        totalBatches: job.totalBatches,
        elapsedMs: now - beatAt,
      })
      changed = true
    } catch (e) {
      console.error(`[orphanCleanup] 고아 교정 마감 실패 job=${job.id}(다음 폴링이 재시도)`, e)
    }
  }

  if (snapshot.status === 'UPLOADED' || snapshot.status === 'TRANSCRIBING') {
    // 앵커 규칙은 `progressStages.resolveTranscriptElapsedMs`와 동일하다(§4-2).
    const anchor = toEpochMs(snapshot.transcriptCreatedAt) ?? toEpochMs(snapshot.createdAt)
    const elapsedMs = anchor == null ? null : now - anchor
    if (elapsedMs != null && elapsedMs > resolveTranscribeOrphanMs(snapshot.durationSec)) {
      try {
        await finalizeOrphanTranscription({
          recordingId: snapshot.id,
          userId: snapshot.userId,
          snapshotStatus: snapshot.status,
          durationSec: snapshot.durationSec,
          elapsedMs,
        })
        changed = true
      } catch (e) {
        console.error(`[orphanCleanup] 고아 전사 마감 실패 recording=${snapshot.id}(다음 폴링이 재시도)`, e)
      }
    }
  }

  return changed
}
