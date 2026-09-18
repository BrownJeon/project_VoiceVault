'use client'

/**
 * `/recordings/[id]`의 실제 UI + 진행률 폴링(task-002). status가 UPLOADED/TRANSCRIBING인
 * 동안 `GET /api/recordings/[id]`를 다시 불러 `transcript.progressPct`를 갱신하다가,
 * 응답이 TRANSCRIBED/FAILED로 바뀌면 스스로 멈춘다.
 *
 * **task-022 R5 — 분석 진행 중에도 같은 폴링을 돌린다.** 템플릿 분석이 비동기가 되면서
 * (`lib/recordings/analysisRunner.ts`) 결과·실패가 이 재조회로만 화면에 도착한다.
 *
 * 멈춤 조건을 `Recording.status === 'ANALYZING'` **하나로 두지 않는 이유**: 서로 다른
 * 템플릿의 분석은 동시에 돌 수 있는데(중복 가드는 recording+template 조합 단위) 그중 하나가
 * 먼저 끝나면 `Recording.status`가 ANALYZED/TRANSCRIBED로 돌아간다 — 그 값만 보면 아직 도는
 * 분석이 있는데도 폴링이 멈춰, 남은 분석의 결과가 새로고침 전까지 안 보인다. 그래서 실제
 * 근거는 **`analyses`에 `RUNNING` 행이 있는지**로 두고 `ANALYZING`은 보조로만 쓴다.
 *
 * 폴링은 effect 본문 안에서 직접 정의한 async 함수(자기 재예약 `setTimeout` 체인)로
 * 구현한다 — `useCallback`으로 뽑아 effect가 그 함수를 "호출"하는 형태로 쓰면
 * `react-hooks/set-state-in-effect`가 "effect 본문에서 동기 setState"로 오판한다
 * (await 경계를 추적하지 못함). TheThinker `mock-debates/page.tsx`가 동일 문제를 겪고
 * 정리한 이 프로젝트 표준 관용구를 그대로 따른다.
 *
 * **task-023 라운드 C — 진행 중 화면이 "80%에서 침묵"하지 않게 한다.** 진행률 숫자만으로는
 * 설계상 pct가 멈추는 구간(80~89 화자분리 · 90~99 저장 · 긴 청크 처리 중)에서 사용자가
 * 멈춘 것과 도는 것을 구분할 수 없었다. 단계 라벨·청크 k/N·경과 시간을 **이미 있는 값에서
 * 역산해** 붙인다(`lib/recordings/progressStages.ts` — 스키마·DB 쓰기·폴링 주기 전부 불변).
 *
 * 같은 라운드에서 폴링에 **종료 조건**이 생겼다. 이전 규칙에는 상한이 없어 고아
 * TRANSCRIBING·고아 RUNNING이 남으면 그 탭이 3초마다 영원히 서버를 두드렸다.
 */
import { useEffect, useState } from 'react'
import { useRouter } from 'next/navigation'
import { buildDeleteConfirmMessage } from '../_lib/deleteConfirm'
import type { TranscriptViewerSpeaker } from '@/components/recording/TranscriptViewer'
import TranscriptEditor, { type EditableTranscriptSegment } from '@/components/recording/TranscriptEditor'
import ContextForm from '@/components/recording/ContextForm'
import AnalysisResultPanel, { type AnalysisResultItem } from '@/components/recording/AnalysisResultPanel'
import TagPanel from '@/components/recording/TagPanel'
import NotebookPanel from '@/components/recording/NotebookPanel'
import ProofreadPanel, { type ProofreadJobData } from '@/components/recording/ProofreadPanel'
import BackLink from '@/components/nav/BackLink'
import { TOUCH_TARGET } from '@/components/nav/touchTarget'
import {
  deriveChunkProgress,
  deriveTranscriptStage,
  elapsedSince,
  formatElapsed,
  resolveTranscribeSlowNoticeMs,
  resolveTranscriptElapsedMs,
  shouldContinuePolling,
  TRANSCRIPT_STAGE_DESCRIPTION,
  TRANSCRIPT_STAGE_LABEL,
} from '@/lib/recordings/progressStages'

const POLL_MS = 3000
/** 경과 시간 문자열만 다시 그리는 클라이언트 전용 타이머 주기. 네트워크·DB 비용 0이고,
 *  폴링(3초)과 별개다 — 3초 주기로 갱신하면 초 단위 경과가 눈에 띄게 끊긴다. */
const ELAPSED_TICK_MS = 1000

interface RecordingDetailData {
  id: string
  title: string
  status: string
  durationSec: number | null
  /** 전사 경과의 **2순위 앵커**(1순위는 `transcript.createdAt`). Transcript가 끝내 생기지
   *  않은 고아 UPLOADED가 영원히 폴링하는 것을 막는다 — 근거는 `resolveTranscriptElapsedMs`. */
  createdAt?: string
  /** 소속 노트북(task-031). GET이 이미 스칼라 전체를 직렬화하므로 선언만 추가한 것이다. */
  notebookId: string | null
  topic: string | null
  purpose: string | null
  issues: string | null
  speakers: TranscriptViewerSpeaker[]
  transcript: {
    id: string
    fullText: string
    language: string | null
    progressPct: number
    /** task-015 IMP-002 — 전사 "내용" 수정마다 +1. 분석 stale 판정 기준값. */
    contentVersion: number
    /** 파이프라인 시작 시점(= Transcript upsert). 전사 경과 시간·정체 판정의 앵커
     *  (task-023 라운드 C §2-3). GET이 이미 스칼라 전체를 직렬화하므로 선언만 추가한 것이다. */
    createdAt?: string
    segments: EditableTranscriptSegment[]
  } | null
  analyses: AnalysisResultItem[]
  mindMaps: { id: string; analysisId: string | null; dataJson: unknown }[]
  /** task-038 — 가장 최근 교정 job 1건(상세 GET이 `take: 1`로 싣는다). */
  proofreadJobs?: ProofreadJobData[]
}

const STATUS_LABEL: Record<string, string> = {
  UPLOADED: '업로드 완료 — 처리 대기 중',
  TRANSCRIBING: '전사 진행 중',
  TRANSCRIBED: '전사 완료',
  ANALYZING: '분석 중',
  ANALYZED: '분석 완료',
  FAILED: '처리 실패',
}

export default function RecordingDetail({ id }: { id: string }) {
  const router = useRouter()
  const [data, setData] = useState<RecordingDetailData | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [reloadKey, setReloadKey] = useState(0)
  const [deleting, setDeleting] = useState(false)
  const [deleteError, setDeleteError] = useState<string | null>(null)
  /** 서버 시각 − 단말 시각. 폴링 응답의 `now`로 매번 갱신한다(task-023 라운드 C §2-3) —
   *  단말 시계가 어긋나 있어도 경과·정체 판정이 그 오차를 그대로 먹지 않게 하는 보정값. */
  const [serverSkewMs, setServerSkewMs] = useState(0)
  /** 경과 문자열 재렌더용 1초 타이머의 심장박동. 이 값 자체는 표시에 쓰지 않는다. */
  const [nowTick, setNowTick] = useState(() => Date.now())
  /** [다시 확인] 재조회가 왕복 중. **정체 상태에서는 재조회해도 화면이 그대로인 것이 정상**이라
   *  눌린 티가 없으면 "안 눌렸나?"로 읽힌다 — 이 프로젝트가 삭제·저장 버튼에서 쓰는
   *  disabled + `…중` 라벨 패턴을 그대로 적용한다. */
  const [refreshing, setRefreshing] = useState(false)
  /** 교정 검사 시작 요청이 왕복 중. 헤딩 행의 [교정]과 패널의 [다시 검사]가 **같은 상태·같은
   *  핸들러**를 쓴다 — 두 벌이면 한쪽만 눌림 표시가 된다. */
  const [proofreadStarting, setProofreadStarting] = useState(false)
  const [proofreadStartError, setProofreadStartError] = useState<string | null>(null)
  /** `TranscriptEditor`의 편집창이 열려 있는가 — 열려 있으면 교정 일괄 적용을 막는다
   *  (근거는 `TranscriptEditor.onEditingChange` 주석). */
  const [segmentEditing, setSegmentEditing] = useState(false)

  useEffect(() => {
    let cancelled = false
    let timer: ReturnType<typeof setTimeout> | null = null

    async function tick() {
      try {
        const res = await fetch(`/api/recordings/${id}`, { cache: 'no-store' })
        if (cancelled) return
        const json = (await res.json().catch(() => ({}))) as {
          ok?: boolean
          recording?: RecordingDetailData
          now?: string
          error?: string
        }
        if (cancelled) return

        if (!res.ok || !json.ok || !json.recording) {
          setError(json.error || '녹음 정보를 불러오지 못했습니다')
          return
        }

        setError(null)
        setData(json.recording)

        // 이 응답 안에서는 서버 시각을 그대로 쓴다(보정값을 거칠 이유가 없다). `now`가 없는
        // 응답(구버전 서버·테스트 픽스처)은 단말 시계로 폴백한다 — 없으면 진행 표시가 아예
        // 안 뜨는 것보다 오차를 감수하는 편이 낫다.
        const serverNow = typeof json.now === 'string' ? Date.parse(json.now) : NaN
        const nowMs = Number.isFinite(serverNow) ? serverNow : Date.now()
        if (Number.isFinite(serverNow)) setServerSkewMs(serverNow - Date.now())

        const recording = json.recording
        const stillInProgress = shouldContinuePolling({
          status: recording.status,
          durationSec: recording.durationSec,
          transcriptElapsedMs: resolveTranscriptElapsedMs(recording, nowMs),
          // 경과를 못 재는 행(앵커 누락)은 0 = 활성으로 본다. 판정 불가를 정체로 단정하면
          // 멀쩡히 도는 분석의 결과가 새로고침 전까지 안 보인다.
          runningAnalysisElapsedMs: (recording.analyses ?? [])
            .filter((a) => a.status === 'RUNNING')
            .map((a) => elapsedSince(a.createdAt, nowMs) ?? 0),
          // 교정은 **하트비트**(`updatedAt`) 기준이다 — 묶음마다 갱신되므로 묶음이 많아도
          // 임계가 커지지 않는다(`progressStages.PROOFREAD_STALL_MS`).
          runningProofreadHeartbeatMs: (recording.proofreadJobs ?? [])
            .filter((j) => j.status === 'RUNNING')
            .map((j) => elapsedSince(j.updatedAt, nowMs) ?? 0),
        })
        if (stillInProgress && !cancelled) {
          timer = setTimeout(tick, POLL_MS)
        }
      } catch {
        if (!cancelled) setError('녹음 정보를 불러오는 중 오류가 발생했습니다')
      } finally {
        // 성공·실패·조기 반환 어느 경로든 눌림 표시를 반드시 끈다. 자기 재예약 폴링의
        // 2회차 이후에는 이미 false라 무해하다.
        if (!cancelled) setRefreshing(false)
      }
    }

    void tick()

    return () => {
      cancelled = true
      if (timer) clearTimeout(timer)
    }
    // reloadKey는 ContextForm 저장 후 1회 재조회를 트리거하는 용도(값 자체는 안 씀).
    // [다시 확인] 버튼도 같은 경로를 쓴다 — 재조회 1회는 일어나되, 재예약 여부는 위
    // `shouldContinuePolling`이 다시 판정하므로 정체 상태에서는 폴링이 재개되지 않는다.
  }, [id, reloadKey])

  // ── 진행 표시의 파생값 (task-023 라운드 C) ───────────────────────────────────
  // 훅 규칙 때문에 아래 조기 반환(`error`/`!data`)보다 **위**에서 계산한다. `data`가 아직
  // 없을 수 있으므로 전부 옵셔널 체이닝으로 두고, 그 상태에서는 어느 값도 화면에 안 쓴다.
  const serverNowMs = nowTick + serverSkewMs
  const transcriptElapsedMs = data ? resolveTranscriptElapsedMs(data, serverNowMs) : null
  const runningAnalyses = (data?.analyses ?? []).filter((a) => a.status === 'RUNNING')
  const proofreadJob = data?.proofreadJobs?.[0] ?? null
  const runningProofreadJobs = (data?.proofreadJobs ?? []).filter((j) => j.status === 'RUNNING')
  const transcriptInProgress = data?.status === 'UPLOADED' || data?.status === 'TRANSCRIBING'
  const pollingActive = data
    ? shouldContinuePolling({
        status: data.status,
        durationSec: data.durationSec,
        transcriptElapsedMs,
        runningAnalysisElapsedMs: runningAnalyses.map((a) => elapsedSince(a.createdAt, serverNowMs) ?? 0),
        // 폴링 effect 쪽과 **반드시 같이** 넘긴다 — 한쪽만 고치면 서버 폴링은 도는데
        // `pollingStopped` 배너가 뜨는 어긋남이 생긴다.
        runningProofreadHeartbeatMs: runningProofreadJobs.map((j) => elapsedSince(j.updatedAt, serverNowMs) ?? 0),
      })
    : false
  // "아직 안 끝난 일이 있는데 자동 확인은 멈춘" 상태 — 여기서만 [다시 확인]을 띄운다.
  // 전사·분석 어느 쪽이 정체든 사용자가 할 수 있는 일(수동 재조회)은 같으므로 한 곳에서 낸다.
  const pollingStopped =
    !pollingActive &&
    (transcriptInProgress ||
      runningAnalyses.length > 0 ||
      runningProofreadJobs.length > 0 ||
      data?.status === 'ANALYZING')

  // 경과 문자열은 폴링이 아니라 이 1초 타이머로 갱신된다(§2-3). 폴링이 멈추면 함께 멈춘다 —
  // 갱신할 대상이 없는데 탭이 영원히 1초마다 리렌더하면 그 자체가 배터리 낭비다.
  useEffect(() => {
    if (!pollingActive) return
    const timer = setInterval(() => setNowTick(Date.now()), ELAPSED_TICK_MS)
    return () => clearInterval(timer)
  }, [pollingActive])

  async function startProofread() {
    setProofreadStarting(true)
    setProofreadStartError(null)
    try {
      const res = await fetch(`/api/recordings/${id}/proofread`, { method: 'POST' })
      const json = (await res.json().catch(() => ({}))) as { ok?: boolean; error?: string; message?: string }
      if (!res.ok || !json.ok) {
        // 402(잔액 부족)는 `message`, 그 밖은 `error`에 사유가 담긴다.
        setProofreadStartError(json.error || json.message || '교정 검사를 시작하지 못했습니다')
        return
      }
      // 202 — 결과가 아니라 예약이다. 재조회로 RUNNING job을 화면에 올리고 폴링이 이어받는다.
      setReloadKey((k) => k + 1)
    } catch {
      setProofreadStartError('교정 검사 요청 중 오류가 발생했습니다')
    } finally {
      setProofreadStarting(false)
    }
  }

  // 삭제 실패는 `error`(조회 실패)와 분리해 둔다 — `error`가 세팅되면 아래에서 화면 전체가
  // 에러 문구로 대체되는데, 삭제만 실패한 상황에서 상세 내용까지 사라지면 안 된다.
  async function remove() {
    if (!data) return
    if (!window.confirm(buildDeleteConfirmMessage(data.title, data.status))) return
    setDeleting(true)
    setDeleteError(null)
    try {
      const res = await fetch(`/api/recordings/${id}`, { method: 'DELETE' })
      const json = (await res.json().catch(() => ({}))) as { ok?: boolean; error?: string }
      if (!res.ok || !json.ok) {
        setDeleteError(json.error || '삭제에 실패했습니다')
        return
      }
      // 이 상세 화면의 대상이 사라졌으므로 뒤로가기로 돌아올 수 없게 replace로 목록에 착지.
      router.replace('/recordings')
    } catch {
      setDeleteError('삭제 중 오류가 발생했습니다')
    } finally {
      setDeleting(false)
    }
  }

  if (error) {
    return (
      <main className="mx-auto flex w-full max-w-2xl flex-1 flex-col gap-4 px-4 py-6 sm:py-10">
        <BackLink href="/recordings" label="녹음 목록" />
        <p className="text-sm text-red-600 dark:text-red-400">{error}</p>
      </main>
    )
  }

  if (!data) {
    return (
      <main className="mx-auto flex w-full max-w-2xl flex-1 flex-col gap-4 px-4 py-6 sm:py-10">
        <BackLink href="/recordings" label="녹음 목록" />
        <p className="text-sm text-fg-subtle">불러오는 중…</p>
      </main>
    )
  }

  const progressPct = Math.min(100, Math.max(0, data.transcript?.progressPct ?? 0))
  const stage = deriveTranscriptStage(progressPct)
  const chunkProgress = deriveChunkProgress(progressPct, data.durationSec)
  const transcribeSlowNotice =
    transcriptElapsedMs != null && transcriptElapsedMs > resolveTranscribeSlowNoticeMs(data.durationSec)
  const isTranscribed = data.status !== 'UPLOADED' && data.status !== 'TRANSCRIBING' && data.status !== 'FAILED'

  // 전사 정체든 분석 정체든 사용자가 할 수 있는 일은 같다(수동 재조회) — 문구·버튼을 한 벌만
  // 두고 진행 블록 안/밖 중 해당하는 자리에 낸다. 눌러도 폴링이 재개되지는 않는다(위 effect
  // 주석 참고): 재조회 1회 뒤 같은 판정이 다시 걸려 정지 상태가 유지된다.
  const pollStoppedNotice = pollingStopped ? (
    <div className="flex flex-wrap items-center justify-between gap-2 rounded-md bg-amber-50 px-3 py-2 dark:bg-amber-950">
      <p className="text-xs text-amber-800 dark:text-amber-200">
        진행 상황 자동 확인을 멈췄습니다. 처리는 서버에서 계속되고 있을 수 있습니다.
      </p>
      <button
        type="button"
        disabled={refreshing}
        onClick={() => {
          setRefreshing(true)
          setReloadKey((k) => k + 1)
        }}
        className={`${TOUCH_TARGET} shrink-0 rounded-md border border-amber-300 bg-surface px-3 text-xs font-medium text-amber-800 disabled:opacity-50 dark:border-amber-700 dark:text-amber-200`}
      >
        {refreshing ? '확인 중…' : '다시 확인'}
      </button>
    </div>
  ) : null

  return (
    <main className="mx-auto flex w-full max-w-2xl flex-1 flex-col gap-6 px-4 py-6 sm:py-10">
      {/* task-023 B-5 — 라운드 A에서 등록 화면만 처리하고 미룬 잔여분. 상세에서 목록으로
          돌아갈 수단이 없어 모바일에서는 상단 네비게이션까지 스크롤을 올려야 했다. */}
      <BackLink href="/recordings" label="녹음 목록" />

      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <h1 className="text-xl font-semibold break-words text-fg">{data.title}</h1>
          <p className="text-sm text-fg-subtle">{STATUS_LABEL[data.status] ?? data.status}</p>
        </div>
        <button
          type="button"
          disabled={deleting}
          onClick={() => void remove()}
          className={`${TOUCH_TARGET} shrink-0 rounded-md border border-red-200 dark:border-red-800 px-3 text-sm text-red-600 dark:text-red-400 disabled:opacity-50`}
        >
          {deleting ? '삭제 중…' : '삭제'}
        </button>
      </div>

      {deleteError && <p className="text-sm text-red-600 dark:text-red-400">{deleteError}</p>}

      {transcriptInProgress && (
        <div className="flex flex-col gap-2 rounded-lg border border-border bg-surface p-5">
          <p className="text-sm font-medium text-fg">
            {TRANSCRIPT_STAGE_LABEL[stage]} · {progressPct}%
          </p>
          <div className="h-2 w-full overflow-hidden rounded-full bg-surface-muted">
            {/* 숫자는 서버 값 그대로다 — 설계상 pct가 멈추는 구간(80~89 화자분리 · 90~99 저장 ·
                긴 청크 처리 중)에서 임의로 올리는 연출은 하지 않는다(§2-4). 대신 막대를
                펄스시켜 "살아 있음"만 전달한다. `motion-safe:`라 모션을 끈 단말에서는 정지한다. */}
            <div
              className="h-full rounded-full bg-accent transition-all motion-safe:animate-pulse"
              style={{ width: `${progressPct}%` }}
            />
          </div>
          {/* 총 청크 수 N은 `durationSec`에서 역산한다(스키마 추가 없음 — progressStages 참고).
              transcribe 단계가 아니거나 durationSec이 없으면 이 줄 자체가 사라진다. */}
          {chunkProgress && (
            <p className="text-xs text-fg-muted">
              {chunkProgress.total}개 청크 중 {chunkProgress.done}개 완료
            </p>
          )}
          {transcriptElapsedMs != null && <p className="text-xs text-fg-muted">{formatElapsed(transcriptElapsedMs)}</p>}
          <p className="text-xs text-fg-muted">{TRANSCRIPT_STAGE_DESCRIPTION[stage]}</p>
          {transcribeSlowNotice && (
            <p className="rounded-md bg-amber-50 px-3 py-2 text-xs text-amber-800 dark:bg-amber-950 dark:text-amber-200">
              평소보다 오래 걸리고 있습니다. 서버가 재시작된 경우 이 전사는 자동으로 이어지지
              않습니다 — 오래 지속되면 이 녹음을 삭제한 뒤 다시 업로드해 주세요.
            </p>
          )}
          {pollStoppedNotice}
        </div>
      )}

      {/* 전사는 끝났는데 분석이 정체된 경우 — 위 진행 블록이 아예 렌더되지 않으므로 여기서 낸다. */}
      {!transcriptInProgress && pollStoppedNotice}

      {data.status === 'FAILED' && (
        <p className="rounded-md border border-red-200 dark:border-red-800 bg-red-50 dark:bg-red-950 px-4 py-3 text-sm text-red-700 dark:text-red-300">
          전사 처리 중 오류가 발생했습니다. 다시 업로드해 주세요.
        </p>
      )}

      {/* task-015 IMP-005 — 태그 부착·해제는 전사 완료 여부와 무관하게 가능하다(분류는 업로드
          직후에도 하고 싶은 조작이고, 서버도 상태를 보지 않는다). 자체 상태로 동작하는
          컴포넌트라 이 화면의 진행률 폴링과 겹치지 않는다. */}
      <TagPanel recordingId={data.id} />

      {/* task-031 §2-C — 태그와 같은 이유로 전사 완료 여부와 무관하게 노출한다(분류는 업로드
          직후에도 하는 조작이고 서버도 상태를 보지 않는다). 자체 상태로 동작하므로 이 화면의
          진행률 폴링이 사용자의 미저장 선택을 덮어쓰지 않는다. */}
      <NotebookPanel recordingId={data.id} initialNotebookId={data.notebookId ?? null} />

      {isTranscribed && data.transcript && (
        <>
          {/* task-023 항목8 — 사용자 요구로 "템플릿 분석"을 맨 아래에서 태그와 전사 결과
              사이로 올렸다. 순수 배치 변경이다: 훅·상태·조건은 그대로고, 이 조각 전체가
              `isTranscribed && data.transcript` 하나의 조건 아래 있으므로 순서를 바꿔도
              조건부 훅 호출이 생기지 않는다. */}
          <AnalysisResultPanel
            recordingId={data.id}
            analyses={data.analyses}
            mindMaps={data.mindMaps}
            transcriptContentVersion={data.transcript.contentVersion}
            // 경과 시간의 기준 시각을 이 화면이 소유한다(task-023 라운드 C §2-3) — 서버 `now`로
            // 보정된 값이고, 1초 타이머의 재렌더가 여기를 통해 카드까지 전달된다. 패널이 자체
            // 타이머를 갖게 하면 같은 화면에 두 개의 시계가 생겨 표시가 서로 어긋난다.
            serverNowMs={serverNowMs}
            onAnalysisChanged={() => setReloadKey((k) => k + 1)}
          />

          <section className="rounded-lg border border-border bg-surface p-5">
            {/* task-038 — 헤딩 행에 [교정] 버튼을 둔다. 이 조각 전체가
                `isTranscribed && data.transcript` 하나의 조건 아래 있으므로 조건부 훅이 생기지 않는다. */}
            <div className="mb-3 flex items-center justify-between gap-2">
              <h2 className="text-sm font-semibold text-fg">전사 결과</h2>
              <button
                type="button"
                disabled={proofreadStarting || proofreadJob?.status === 'RUNNING'}
                onClick={() => void startProofread()}
                className={`${TOUCH_TARGET} shrink-0 rounded-md border border-border px-3 text-xs font-medium text-fg-muted disabled:opacity-50`}
              >
                {proofreadStarting || proofreadJob?.status === 'RUNNING' ? '검사 중…' : '교정'}
              </button>
            </div>
            {proofreadStartError && (
              <p className="mb-2 text-xs text-red-600 dark:text-red-400">{proofreadStartError}</p>
            )}
            <ProofreadPanel
              recordingId={data.id}
              job={proofreadJob}
              segments={data.transcript.segments}
              transcriptContentVersion={data.transcript.contentVersion}
              serverNowMs={serverNowMs}
              starting={proofreadStarting}
              onStart={() => void startProofread()}
              disabledReason={segmentEditing ? '세그먼트 편집을 끝낸 뒤 적용할 수 있습니다' : null}
              onChanged={() => setReloadKey((k) => k + 1)}
            />
            {/* task-015 IMP-002 — 읽기 전용 뷰어 대신 인라인 편집 변형을 쓴다(공유·export 등
                읽기 전용 경로는 계속 `TranscriptViewer`를 쓴다). 저장 성공 시 상세를 재조회해
                분석 stale 배지를 갱신한다. */}
            <TranscriptEditor
              recordingId={data.id}
              segments={data.transcript.segments}
              speakers={data.speakers}
              analyzing={data.status === 'ANALYZING'}
              onSaved={() => setReloadKey((k) => k + 1)}
              onEditingChange={setSegmentEditing}
            />
          </section>

          <ContextForm
            recordingId={data.id}
            initialTopic={data.topic}
            initialPurpose={data.purpose}
            initialIssues={data.issues}
            speakers={data.speakers.map((s) => ({ id: s.id, label: s.label, displayName: s.displayName }))}
            onSaved={() => setReloadKey((k) => k + 1)}
          />
        </>
      )}
    </main>
  )
}
