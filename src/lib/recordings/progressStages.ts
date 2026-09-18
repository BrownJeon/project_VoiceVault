/**
 * 전사·분석 "진행 상태" 표시의 판정 규칙 — task-023 라운드 C(analyst 사양 §2·§3).
 *
 * 순수 함수·상수만 둔다(DB·네트워크·React 없음). 화면 2곳(`RecordingDetail.client.tsx` ·
 * `AnalysisResultPanel.tsx`)과 서버 파이프라인(`whisper/pipeline.ts`)이 같은 값을 쓰게 하는
 * 단일 출처다.
 *
 * **스키마를 늘리지 않는 것이 이 모듈의 존재 이유다**(사양 §2-2·§3-1). 단계·총 청크 수·경과
 * 시간을 전부 이미 있는 값(`Transcript.progressPct` · `Recording.durationSec` · `createdAt`)에서
 * 역산하므로 DB 쓰기도 폴링 주기도 늘지 않는다. 그래서 이 파일의 상수·수식이 곧 "진행 표시가
 * 사실인가"의 유일한 근거다 — 파이프라인의 갱신 지점이 바뀌면 여기도 반드시 같이 바뀌어야 한다.
 */
import { LLM_BACKGROUND_MAX_TIMEOUT_MS, LLM_MAX_TIMEOUT_MS } from '@/lib/ai/llmBudget'

/**
 * 청크 길이(초) — analyst 확정값(10분).
 *
 * `whisper/pipeline.ts`가 ffmpeg `-segment_time`에 넘기는 값이면서 동시에 화면이 총 청크 수
 * `ceil(durationSec / CHUNK_SEC)`를 역산하는 근거다. 두 곳에 복붙되면 한쪽만 바뀌었을 때
 * 화면이 조용히 틀린 청크 수를 말하므로 여기 한 곳에서만 정의하고 파이프라인이 import한다.
 */
export const TRANSCRIBE_CHUNK_SEC = 600

/**
 * ── 전사 정체 임계 (사양 §2-5) ─────────────────────────────────────────────────
 *
 * **실측 1건 기반 잠정값이다. 사양 §7의 실측(다음 실사용 업로드부터 `pipeline.ts`의 화자분리
 * 경계 로그가 쌓인다)이 확보되면 조정한다.** 유일한 실측은 35분 녹음 1건의 총소요 약 23~27분
 * (청크 4개 × 1~2분 + 화자분리 18분 + 세그먼트 저장 1.8초; ffmpeg 몫은 아직 미실측)으로,
 * 길이의 약 0.65~0.77배다.
 *
 * 전사는 분석과 달리 **결정적 상한이 실용 범위 밖**이다(AbortController 상한의 합이 60분
 * 녹음 기준 7시간대). 그래서 이 임계는 "중단 확정"을 주장할 수 없고 문구도 그에 맞춘다.
 */
/** 지연 안내(amber) 임계. 2×길이는 위 실측 비율의 2.6~3배 여유. 바닥 30분은 짧은 녹음의
 *  오경보 방지(30초 검증 녹음은 전 구간이 수십 초에 끝났다). **잠정값 — §7 실측 후 조정.** */
export const TRANSCRIBE_SLOW_NOTICE_FLOOR_MS = 30 * 60 * 1000
export const TRANSCRIBE_SLOW_NOTICE_DURATION_FACTOR = 2
/** 자동 폴링 중단 임계(무한 폴링 차단). **잠정값 — §7 실측 후 조정.** */
export const TRANSCRIBE_POLL_STOP_FLOOR_MS = 90 * 60 * 1000
export const TRANSCRIBE_POLL_STOP_DURATION_FACTOR = 3

/**
 * ── 분석 정체 임계 (사양 §3-3) — 이쪽은 **결정적**이다 ────────────────────────
 *
 * 분석 RUNNING의 최악 합법 실행시간은 예산에서 유도된다: 호출 1회 상한 ×
 * 시도 2회(스키마 위반 재시도 1회 고정, 두 시도가 각자 예산을 새로 받는다). 그 뒤에도
 * RUNNING이면 시간초과든 성공이든 상태 전이가 이미 일어났어야 하므로 남은 가능성은
 * 고아(프로세스 재기동 · 실패 기록 트랜잭션 실패)뿐이다.
 *
 * **task-035에서 그 "호출 1회 상한"이 `LLM_BACKGROUND_MAX_TIMEOUT_MS`(1,140초)로 바뀌었다.**
 * 분석은 fire-and-forget이라 nginx 600초에 묶여 있지 않고, 그래서 예산에 **큐 대기 1건분**이
 * 들어갔다(`ai/llmBudget.ts` §백그라운드 천장). 정체 임계가 그 상향을 따라가지 않으면
 * **아직 큐에서 기다리는 정상 분석을 고아로 오판해 마감·환불**한다 — 사용자는 답을 못 받고,
 * 환불은 됐는데 러너는 계속 돌아 그 결과를 저장하려 든다(CAS가 막긴 하지만 그건 백스톱이다).
 *
 * **이 결정성이 의존하는 전제 3가지** — 하나라도 바뀌면 이 상수를 같이 재검토할 것:
 *  ① `runJsonAnalysis`의 재시도가 1회 고정(`ai/schemaValidate.ts`)
 *  ② `llmClient`가 `node:http` + AbortController 벽시계 예산(task-021 4라운드)
 *  ③ 천장이 `LLM_BACKGROUND_MAX_TIMEOUT_MS`(`ai/llmBudget.ts`) — `analysisRunner`가
 *     `resolveTimeoutMs`로 그 예산을 실제로 넘기고 있다는 뜻이다. 그 배선이 사라지면 이
 *     임계는 과대해진다(마감이 필요 이상으로 늦어질 뿐 오판은 아니라 안전한 방향이다).
 * 그래서 숫자를 손으로 적지 않고 llmBudget에서 파생시킨다 — 천장이 바뀌면 임계가 따라온다.
 */
/**
 * 지연 안내 임계 = 1차 시도 **생성** 상한 + 여유 30초.
 *
 * **task-035에서 아래 `ANALYSIS_STALL_MS`가 백그라운드 천장으로 옮겨갈 때 이 상수만
 * `LLM_MAX_TIMEOUT_MS`에 남겨 뒀다.** 두 상수가 이제 서로 다른 기준에서 유도되는 이유:
 *  · `ANALYSIS_STALL_MS`는 **죽이는 임계**다 — "이 시각 이후 RUNNING은 고아일 수밖에 없다"는
 *    주장이라 근거가 실행이 실제로 쓸 수 있는 최대 시간(= 큐 대기 포함)이어야 한다. 낮으면
 *    정상 작업을 죽인다.
 *  · 이 상수는 **알림**이다 — "평소보다 오래 걸린다"를 말할 뿐 아무것도 마감하지 않는다.
 *    그 판단 기준은 생성 시간이지 큐 대기가 아니다. 큐 대기까지 더해 올리면 정작 유용한
 *    피드백만 늦어지고(19분 넘게 아무 안내도 없는 화면), 늦게 뜬다고 잃는 것도 없다.
 * 즉 **틀렸을 때의 대가가 반대 방향이라 기준도 다르다** — 마감은 늦게 틀리는 편이 안전하고,
 * 알림은 이르게 틀리는 편이 안전하다.
 */
export const ANALYSIS_SLOW_NOTICE_MS = LLM_MAX_TIMEOUT_MS + 30_000
/** 정체(고아) 확정 임계 = 2 × **백그라운드** 호출 상한 + 여유 60초(라우트 선행 DB 작업·기록
 *  트랜잭션 몫). 위 §의 이유로 `LLM_MAX_TIMEOUT_MS`가 아니라 큐 대기를 포함한 천장에서
 *  유도한다 — 2 × 1,140초 + 60초 = 2,340초(39분). */
export const ANALYSIS_STALL_MS = 2 * LLM_BACKGROUND_MAX_TIMEOUT_MS + 60_000

/**
 * ── 교정(Proofread) 정체 임계 (task-038) ───────────────────────────────────────
 *
 * `ANALYSIS_STALL_MS`와 **같은 유도식**을 쓴다 — 숫자를 발명하지 않는다(task-035의 교훈:
 * 예산과 고아 임계는 함께 움직여야 하고, 한쪽만 올리면 살아 있는 작업을 죽인다).
 *
 * **묶음 수에 비례해 커지지 않는 이유**: 이 임계는 `job.createdAt`이 아니라 **`job.updatedAt`**
 * 에서 잰다. 러너가 묶음 하나를 끝낼 때마다 `doneBatches`/`failedBatches`를 증가시키고 그
 * 쓰기가 `@updatedAt`을 갱신하므로, **진행률 카운터가 곧 하트비트**다. 즉 "한 묶음이 끝나고
 * 다음 묶음이 39분 안에 끝나지 못했다"가 정체 판정 기준이고, 묶음이 8개든 40개든 임계는 같다.
 * 묶음당 예산 상한이 `LLM_BACKGROUND_MAX_TIMEOUT_MS`(재시도 포함 ×2)이므로 근거도 동일하다.
 */
export const PROOFREAD_STALL_MS = 2 * LLM_BACKGROUND_MAX_TIMEOUT_MS + 60_000

export type TranscriptStage = 'prep' | 'transcribe' | 'diarize' | 'save'

/** 단계 라벨(사양 §2-1 확정 문구). */
export const TRANSCRIPT_STAGE_LABEL: Record<TranscriptStage, string> = {
  prep: '오디오 준비 중',
  transcribe: '음성 전사 중',
  diarize: '화자 분리 중',
  save: '결과 저장 중',
}

/** 단계 설명(사양 §2-6 5번 확정 문구). 화자분리 수치는 실측 1건(35분 녹음 → 약 18분)이다. */
export const TRANSCRIPT_STAGE_DESCRIPTION: Record<TranscriptStage, string> = {
  prep: '업로드한 파일을 변환하고 있습니다.',
  transcribe: '10분 단위로 나눠 차례로 전사합니다.',
  diarize:
    '누가 말했는지 구분하고 있습니다. 긴 녹음은 이 단계가 가장 오래 걸립니다 — 35분 녹음에서 약 18분이 걸렸습니다. 화면을 닫아도 처리는 계속됩니다.',
  save: '전사 결과를 저장하고 있습니다. 곧 완료됩니다.',
}

/**
 * `progressPct` 하나로 단계를 역산한다(사양 §2-1). 경계는 `pipeline.ts`의 실제 갱신 지점과
 * 대조해 정한 값이다: 5=분할 완료·청크0 전사 시작, 80=마지막 청크 완료·diarize 호출 직후,
 * 90=diarize 완료.
 *
 * 호출부는 pct=100(=TRANSCRIBED 확정)이나 비진행 상태에서 부르지 않는다 — 그 구간은 진행
 * 블록 자체가 숨는다. 유한하지 않은 값은 `prep`으로 떨어뜨린다(NaN은 어떤 비교도 false라
 * 명시 가드가 없으면 `save`로 새어 나간다).
 */
export function deriveTranscriptStage(pct: number): TranscriptStage {
  if (!Number.isFinite(pct) || pct < 5) return 'prep'
  if (pct < 80) return 'transcribe'
  if (pct < 90) return 'diarize'
  return 'save'
}

export interface ChunkProgress {
  done: number
  total: number
}

/**
 * 완료 청크 k / 총 청크 N 역산(사양 §2-2). 스키마 필드를 추가하지 않는 근거:
 * 순방향이 `pct-5 = round(75k/N)`이므로 역산 오차는 `N/150` 이하 — **N ≤ 75면 정확**하다.
 * `MAX_RECORDING_MIN` 기본 60분이면 N ≤ 6이라 여유가 12배다.
 *
 * ⚠ **이 함수는 `whisper/pipeline.ts`의 pct 스케줄 `5 + round(75·k/N)`에 결합돼 있다.**
 * 그 공식이 바뀌면 여기도 반드시 함께 바꿔야 한다 — 역산식이 순방향의 역이 아니게 되는
 * 순간 화면은 조용히 틀린 청크 수를 말한다(예외도, 타입 오류도 나지 않는다).
 * 구체적으로: `done == total`이 되는 pct 구간(pct ≥ 80 − 37.5/N)이 수식상 존재하지만 현재
 * 순방향 공식은 그 구간의 pct를 만들지 않는다(N=1..75 × k=0..N-1 전수 확인). 스케줄이
 * 바뀌어 그 구간이 도달 가능해지면 "N개 청크 중 N개 완료"가 `음성 전사 중` 라벨과 함께 뜬다.
 * 지금 방어 코드를 넣지 않는 이유는 도달 불가라서다 — 대신 이 결합을 여기 적어 둔다.
 *
 * `durationSec`은 업로드 라우트가 파이프라인 시작 **전에** ffprobe로 저장하므로 TRANSCRIBING
 * 동안에도 이미 내려와 있다. null(비정상 경로)이면 청크 줄 자체를 생략하도록 null을 준다.
 * transcribe 단계가 아니면 청크는 이미 전부 끝났거나 시작 전이라 표시가 오정보다.
 */
export function deriveChunkProgress(pct: number, durationSec: number | null | undefined): ChunkProgress | null {
  if (durationSec == null || !Number.isFinite(durationSec) || durationSec <= 0) return null
  if (deriveTranscriptStage(pct) !== 'transcribe') return null
  const total = Math.ceil(durationSec / TRANSCRIBE_CHUNK_SEC)
  const raw = Math.round(((pct - 5) * total) / 75)
  return { done: Math.min(total, Math.max(0, raw)), total }
}

/**
 * 경과 시간 문자열(사양 §2-3 포맷). 음수·NaN·미상은 `0초 경과`로 떨어진다 — 기기 시계가
 * 서버보다 앞서면 보정 후에도 음수가 나올 수 있는데, 그때 "-3초 경과"를 보여주면 안 된다.
 */
export function formatElapsed(ms: number): string {
  const totalSec = Number.isFinite(ms) && ms > 0 ? Math.floor(ms / 1000) : 0
  if (totalSec < 60) return `${totalSec}초 경과`
  const totalMin = Math.floor(totalSec / 60)
  if (totalMin < 60) return `${totalMin}분 ${totalSec % 60}초 경과`
  return `${Math.floor(totalMin / 60)}시간 ${totalMin % 60}분 경과`
}

/**
 * `startedAtIso`부터 `nowMs`까지의 경과(ms). 앵커가 없거나 파싱 불가면 **null**(=경과 불명)을
 * 준다 — 0을 주면 "방금 시작했다"는 거짓말이 되고, 그 값이 정체 판정에 그대로 들어간다.
 *
 * `nowMs`는 **서버 기준 시각**이어야 한다(GET 응답의 `now` − 클라이언트 시계 오차 보정).
 * 단말 시계로 재면 시계가 어긋난 기기에서 멀쩡한 작업이 "정체"로 표시된다.
 */
export function elapsedSince(startedAtIso: string | null | undefined, nowMs: number): number | null {
  if (typeof startedAtIso !== 'string') return null
  const startedAt = Date.parse(startedAtIso)
  if (!Number.isFinite(startedAt) || !Number.isFinite(nowMs)) return null
  return Math.max(0, nowMs - startedAt)
}

export interface TranscriptAnchorInput {
  /** `Recording.createdAt` — 2순위 앵커. */
  createdAt?: string | null
  /** 1순위 앵커는 `Transcript.createdAt`(파이프라인 시작 시점의 upsert). */
  transcript?: { createdAt?: string | null } | null
}

/**
 * 전사 경과의 앵커를 **`Transcript.createdAt ?? Recording.createdAt`**으로 정한다
 * (Leader 판정 2026-08-29 — 사양 §2-3의 앵커 정의를 이 결정으로 갱신했다).
 *
 * 원래 사양은 1순위 앵커 하나만 두고 "`transcript == null`이면 경과 줄 생략"이라고 했는데,
 * 그 null이 §3-4의 **폴링 판정**에도 그대로 들어가는 것이 문제였다. 경과 불명을 정체로
 * 단정할 수는 없으므로(멀쩡히 도는 작업의 결과가 새로고침 전까지 안 보인다) 활성으로
 * 취급해야 하는데, 그러면 **Transcript가 끝내 생기지 않은 고아 `UPLOADED`**(POST가 Recording을
 * 만든 뒤 파이프라인이 `Transcript.upsert`에 닿기 전에 프로세스가 죽은 경우)에서 그 탭이
 * 영원히 3초마다 서버를 두드린다 — 이번 라운드가 없애려던 바로 그 상태다.
 *
 * **폴백이 오작동하지 않는 이유**: 이 2순위는 `transcript`가 없는 창에서만 쓰인다. 그리고
 * 바로 그 창에서는 `Recording.createdAt`이 파이프라인 시작 시각의 정확한 근사다(업로드
 * 라우트가 Recording을 만든 직후 파이프라인을 fire-and-forget으로 띄운다). transcript가
 * 생기는 순간 1순위로 돌아가므로, "오래된 녹음을 재처리했더니 즉시 정체로 판정" 같은 경로가
 * 생기지 않는다.
 */
export function resolveTranscriptElapsedMs(recording: TranscriptAnchorInput, nowMs: number): number | null {
  return elapsedSince(recording.transcript?.createdAt, nowMs) ?? elapsedSince(recording.createdAt, nowMs)
}

/** `max(바닥값, 계수 × 길이)`. `durationSec`이 유한 양수가 아니면 바닥값. */
function resolveDurationScaledMs(durationSec: number | null | undefined, floorMs: number, factor: number): number {
  if (durationSec == null || !Number.isFinite(durationSec) || durationSec <= 0) return floorMs
  return Math.max(floorMs, factor * durationSec * 1000)
}

/** 전사 지연 안내(amber) 임계 — `max(30분, 2 × 녹음 길이)`. **잠정값(§2-5).** */
export function resolveTranscribeSlowNoticeMs(durationSec: number | null | undefined): number {
  return resolveDurationScaledMs(durationSec, TRANSCRIBE_SLOW_NOTICE_FLOOR_MS, TRANSCRIBE_SLOW_NOTICE_DURATION_FACTOR)
}

/** 전사 자동 폴링 중단 임계 — `max(90분, 3 × 녹음 길이)`. **잠정값(§2-5).** */
export function resolveTranscribePollStopMs(durationSec: number | null | undefined): number {
  return resolveDurationScaledMs(durationSec, TRANSCRIBE_POLL_STOP_FLOOR_MS, TRANSCRIBE_POLL_STOP_DURATION_FACTOR)
}

export interface PollingDecisionInput {
  status: string
  durationSec: number | null | undefined
  /** `Transcript.createdAt` 기준 경과. **null = 경과 불명**(앵커가 아직 없거나 파싱 불가). */
  transcriptElapsedMs: number | null
  /** RUNNING인 `Analysis` 각각의 경과. 경과 불명인 행은 호출부가 0으로 넣는다(=활성 취급). */
  runningAnalysisElapsedMs: number[]
  /**
   * RUNNING인 `ProofreadJob` 각각의 **하트비트 경과**(= `now − job.updatedAt`, task-038).
   *
   * **옵셔널이다** — 기존 호출부·기존 테스트가 이 필드 없이도 그대로 통과해야 한다(본문에서
   * `?? []`로 받는다). 경과 불명인 행은 다른 두 입력과 같은 기조로 호출부가 0(=활성)을 넣는다.
   *
   * `createdAt`이 아니라 `updatedAt` 기준인 이유는 `PROOFREAD_STALL_MS` 주석 참고.
   */
  runningProofreadHeartbeatMs?: number[]
}

/**
 * 상세 화면의 폴링을 계속할지 판정한다(사양 §3-4).
 *
 * task-022까지는 "진행 중 상태인가"만 봤다. 그 규칙에는 **종료 조건이 없어서**, 고아
 * TRANSCRIBING·고아 RUNNING(프로세스 재기동 등으로 끊긴 작업)이 남으면 그 탭이 3초마다
 * 영원히 서버를 두드린다. 여기서 경과 상한을 걸어 그 무한 루프를 끊는다.
 *
 * **경과 불명은 "활성"으로 본다**(`transcriptElapsedMs == null`, 호출부의 0 폴백). 판정 못 하는
 * 상태를 정체로 단정하면 멀쩡히 도는 작업의 결과가 새로고침 전까지 안 보인다 — 오경보의 대가가
 * 훨씬 크다. 반대로 무한 폴링은 상한이 실제로 지난 경우에만 끊는다.
 *
 * `status === 'ANALYZING' && RUNNING 0건`은 과도기 1틱 보조다: analyze 라우트가 Recording
 * 상태를 먼저 올리고 Analysis 행을 만드는 순간 사이에 폴링이 끼면 RUNNING이 아직 안 보인다.
 */
export function shouldContinuePolling({
  status,
  durationSec,
  transcriptElapsedMs,
  runningAnalysisElapsedMs,
  runningProofreadHeartbeatMs,
}: PollingDecisionInput): boolean {
  const transcriptInProgress = status === 'UPLOADED' || status === 'TRANSCRIBING'
  const transcriptActive =
    transcriptInProgress &&
    (transcriptElapsedMs == null || transcriptElapsedMs <= resolveTranscribePollStopMs(durationSec))

  const analysisActive =
    runningAnalysisElapsedMs.some((ms) => ms <= ANALYSIS_STALL_MS) ||
    (status === 'ANALYZING' && runningAnalysisElapsedMs.length === 0)

  // 교정은 `Recording.status`를 건드리지 않으므로(시작 라우트 주석) 상태 기반 보조 조건이
  // 없다 — RUNNING job의 하트비트만이 근거다.
  const proofreadActive = (runningProofreadHeartbeatMs ?? []).some((ms) => ms <= PROOFREAD_STALL_MS)

  return transcriptActive || analysisActive || proofreadActive
}
