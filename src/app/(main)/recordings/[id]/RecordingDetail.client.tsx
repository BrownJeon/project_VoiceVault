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
 */
import { useEffect, useState } from 'react'
import { useRouter } from 'next/navigation'
import { buildDeleteConfirmMessage } from '../_lib/deleteConfirm'
import type { TranscriptViewerSpeaker } from '@/components/recording/TranscriptViewer'
import TranscriptEditor, { type EditableTranscriptSegment } from '@/components/recording/TranscriptEditor'
import ContextForm from '@/components/recording/ContextForm'
import AnalysisResultPanel, { type AnalysisResultItem } from '@/components/recording/AnalysisResultPanel'
import TagPanel from '@/components/recording/TagPanel'
import BackLink from '@/components/nav/BackLink'
import { TOUCH_TARGET } from '@/components/nav/touchTarget'

const POLL_MS = 3000

interface RecordingDetailData {
  id: string
  title: string
  status: string
  durationSec: number | null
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
    segments: EditableTranscriptSegment[]
  } | null
  analyses: AnalysisResultItem[]
  mindMaps: { id: string; analysisId: string | null; dataJson: unknown }[]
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
          error?: string
        }
        if (cancelled) return

        if (!res.ok || !json.ok || !json.recording) {
          setError(json.error || '녹음 정보를 불러오지 못했습니다')
          return
        }

        setError(null)
        setData(json.recording)

        const status = json.recording.status
        const analysisRunning =
          status === 'ANALYZING' || (json.recording.analyses ?? []).some((a) => a.status === 'RUNNING')
        const stillInProgress = status === 'UPLOADED' || status === 'TRANSCRIBING' || analysisRunning
        if (stillInProgress && !cancelled) {
          timer = setTimeout(tick, POLL_MS)
        }
      } catch {
        if (!cancelled) setError('녹음 정보를 불러오는 중 오류가 발생했습니다')
      }
    }

    void tick()

    return () => {
      cancelled = true
      if (timer) clearTimeout(timer)
    }
    // reloadKey는 ContextForm 저장 후 1회 재조회를 트리거하는 용도(값 자체는 안 씀).
  }, [id, reloadKey])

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

  const progressPct = data.transcript?.progressPct ?? 0
  const inProgress = data.status === 'UPLOADED' || data.status === 'TRANSCRIBING'
  const isTranscribed = data.status !== 'UPLOADED' && data.status !== 'TRANSCRIBING' && data.status !== 'FAILED'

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

      {inProgress && (
        <div className="flex flex-col gap-2 rounded-lg border border-border bg-surface p-5">
          <div className="h-2 w-full overflow-hidden rounded-full bg-surface-muted">
            <div
              className="h-full rounded-full bg-accent transition-all"
              style={{ width: `${Math.min(100, Math.max(0, progressPct))}%` }}
            />
          </div>
          <p className="text-xs text-fg-subtle">{progressPct}%</p>
        </div>
      )}

      {data.status === 'FAILED' && (
        <p className="rounded-md border border-red-200 dark:border-red-800 bg-red-50 dark:bg-red-950 px-4 py-3 text-sm text-red-700 dark:text-red-300">
          전사 처리 중 오류가 발생했습니다. 다시 업로드해 주세요.
        </p>
      )}

      {/* task-015 IMP-005 — 태그 부착·해제는 전사 완료 여부와 무관하게 가능하다(분류는 업로드
          직후에도 하고 싶은 조작이고, 서버도 상태를 보지 않는다). 자체 상태로 동작하는
          컴포넌트라 이 화면의 진행률 폴링과 겹치지 않는다. */}
      <TagPanel recordingId={data.id} />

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
            onAnalysisChanged={() => setReloadKey((k) => k + 1)}
          />

          <section className="rounded-lg border border-border bg-surface p-5">
            <h2 className="mb-3 text-sm font-semibold text-fg">전사 결과</h2>
            {/* task-015 IMP-002 — 읽기 전용 뷰어 대신 인라인 편집 변형을 쓴다(공유·export 등
                읽기 전용 경로는 계속 `TranscriptViewer`를 쓴다). 저장 성공 시 상세를 재조회해
                분석 stale 배지를 갱신한다. */}
            <TranscriptEditor
              recordingId={data.id}
              segments={data.transcript.segments}
              speakers={data.speakers}
              analyzing={data.status === 'ANALYZING'}
              onSaved={() => setReloadKey((k) => k + 1)}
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
