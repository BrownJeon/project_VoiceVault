'use client'

/**
 * 템플릿 선택 → 분석 실행 → 결과 표시(task-003 developer 담당 "분석 결과 표시 UI").
 * 마운트 시 1회 `/recommend-template`을 호출해 top-2를 받아온다(batch 레인, analyst §4 —
 * 실패해도 이 컴포넌트는 추천 없이 그대로 동작한다).
 *
 * **task-021 R1-b — 추천 실패를 화면에 드러낸다.** 이전에는 추천 호출이 실패해도(라이브에서
 * 실제로 두 번 발생) 화면이 "추천이 없는 정상 상태"와 구분되지 않아 사용자가 실패 사실조차
 * 알 수 없었다. 폴백은 유지하되(분석 자체는 계속 가능해야 한다) 실패는 안내 + [다시 시도]로
 * 드러낸다. 진행 중 표시를 함께 넣는 이유는 상한이 3분대라 아무 표시가 없으면 "실패했는데
 * 조용한 것"과 "아직 오는 중"이 또다시 구분되지 않기 때문이다.
 *
 * **task-022 R2·R5 — 분석이 비동기가 되면서 이 컴포넌트가 결과·실패를 보는 유일한 창이 됐다.**
 * `POST .../analyze`는 이제 202만 주고 끝나므로(`analysisRunner.ts` 참고) 성공도 실패도 이
 * 화면에는 **폴링으로만** 도착한다. 그래서 두 가지를 여기서 책임진다:
 *  ① 진행 중 표시 — 실측 220초짜리 작업이라 아무 표시가 없으면 task-021이 없앤 "실패인지
 *    진행 중인지 모르는 상태"가 그대로 재발한다.
 *  ② 내가 시작한 분석의 실패 알림 — `RUNNING` 행 id를 기억해 두고 그것이 `FAILED`로 바뀌면
 *    이력 카드(접혀 있을 수 있다)와 별개로 상단에 사유를 띄운다. 동기 시절 응답 한 줄이
 *    하던 일을 대신하는 자리다.
 */
import { useEffect, useState } from 'react'
import { isAnalysisStale } from '@/lib/recordings/staleness'
import {
  ANALYSIS_SLOW_NOTICE_MS,
  ANALYSIS_STALL_MS,
  elapsedSince,
  formatElapsed,
} from '@/lib/recordings/progressStages'
import ExportButtons from '@/components/analysis/ExportButtons'
import MindMapPanel from '@/components/analysis/MindMapPanel'
import ShareDialog from '@/components/analysis/ShareDialog'
import MindMapTreeView, { type MindMapTreeNode } from '@/components/analysis/MindMapTreeView'
import { TOUCH_TARGET, TOUCH_TARGET_FIELD, TOUCH_FIELD_TEXT } from '@/components/nav/touchTarget'

/** 정체 안내에 쓰는 "N분" — 숫자를 손으로 적지 않고 임계에서 파생시킨다. `LLM_MAX_TIMEOUT_MS`가
 *  바뀌면 임계와 문구가 함께 따라온다(라운드 C가 상수를 파생식으로 만든 것과 같은 이유).
 *  서버가 저장하는 실패 사유 문구(`recordings/orphanCleanup.ts`)도 같은 식을 쓴다. */
const ANALYSIS_STALL_MIN = Math.round(ANALYSIS_STALL_MS / 60_000)

interface TemplateOption {
  id: string
  name: string
  category: string
  description: string | null
  isSystem: boolean
}

export interface AnalysisResultItem {
  id: string
  templateId: string
  status: string
  resultJson: unknown
  errorMessage: string | null
  createdAt: string
  /** 이 분석이 세그먼트를 읽은 시점의 `Transcript.contentVersion`(task-015 IMP-002).
   *  레거시 행은 null이고 `isAnalysisStale`이 0으로 폴백한다. */
  transcriptVersion?: number | null
  template: { id: string; name: string; category: string }
}

interface Recommendation {
  templateId: string
  reason: string
}

/** `loading`은 초기값이자 재시도 중 상태. `timeout`/`error`는 라우트가 `failed`로 알려준
 *  폴백이거나 HTTP·네트워크 실패다 — 셋 다 화면에 드러나야 한다(R1-b). */
type RecommendStatus = 'loading' | 'done' | 'timeout' | 'error'

interface AnalysisResultPanelMindMap {
  id: string
  analysisId: string | null
  dataJson: unknown
}

interface AnalysisResultPanelProps {
  recordingId: string
  analyses: AnalysisResultItem[]
  /** task-009 — `/api/recordings/[id]`가 함께 내려주는 기존 마인드맵. analysisId로 매칭해
   *  `MindMapPanel`의 초기값으로 넘긴다(재생성 없이 바로 표시). */
  mindMaps?: AnalysisResultPanelMindMap[]
  /** 현재 `Transcript.contentVersion`. 이 값과 분석의 `transcriptVersion`이 다르면 그 분석은
   *  "수정 전 전사 기준"이다(task-015 IMP-002 §2). 전사가 없으면 null → stale 판정 안 함. */
  transcriptContentVersion?: number | null
  /** 진행 중 분석의 경과 시간을 재는 **기준 시각**(ms). 상위 화면이 서버 응답의 `now`로
   *  보정해 내려주고 1초마다 갱신한다(task-023 라운드 C §2-3·§3-2). 생략하면 단말 시계로
   *  폴백하는데, 그 경우 값이 스스로 갱신되지 않는다(상위 재렌더 때만 다시 계산). */
  serverNowMs?: number
  /** 분석 상태가 바뀌었을 수 있으니 상세를 재조회하라는 신호. task-022 전까지는 "분석이
   *  끝났을 때"였지만(`onAnalysisSettled`), 이제 라우트가 202로 즉시 돌아오므로 **시작
   *  시점**에도 부른다 — 상위가 재조회해야 `RUNNING` 행이 내려오고, 그때부터 상위의 폴링이
   *  이어받는다. 접수 실패(402·409·검증 오류) 때도 부르는 이유는 그 실패가 서버에 이력을
   *  남겼을 수 있기 때문이다(task-021 R1-c). */
  onAnalysisChanged?: () => void
}

export default function AnalysisResultPanel({
  recordingId,
  analyses,
  mindMaps = [],
  transcriptContentVersion = null,
  serverNowMs,
  onAnalysisChanged,
}: AnalysisResultPanelProps) {
  const [templates, setTemplates] = useState<TemplateOption[] | null>(null)
  const [recommendations, setRecommendations] = useState<Recommendation[]>([])
  const [recommendStatus, setRecommendStatus] = useState<RecommendStatus>('loading')
  const [recommendAttempt, setRecommendAttempt] = useState(0)
  const [selectedId, setSelectedId] = useState<string>('')
  /** 분석 **요청**(POST)이 왕복 중. 분석 자체가 도는 시간과 다르다 — 202는 즉시 온다. */
  const [submitting, setSubmitting] = useState(false)
  /** 이번 화면에서 시작시킨 분석의 id. 그 행이 `FAILED`로 바뀌면 상단에 사유를 띄운다(R2). */
  const [startedAnalysisId, setStartedAnalysisId] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [shareOpen, setShareOpen] = useState(false)
  /** `serverNowMs` 미지정 시의 경과 기준 폴백(아래 `nowMs` 주석 참고). */
  const [mountedAtMs] = useState(() => Date.now())

  const doneAnalyses = analyses.filter((a) => a.status === 'DONE')
  const mindMapByAnalysisId = new Map(mindMaps.filter((m) => m.analysisId).map((m) => [m.analysisId as string, m.dataJson as MindMapTreeNode]))
  // `Analysis`가 지워지면 `MindMap.analysisId`가 SetNull로 끊긴다(schema.prisma) — 이 고아
  // 마인드맵은 지금까지 어느 분석 카드에도 붙지 못해 화면에서 사라졌다. 데이터는 남아 있는데
  // 보이지 않는 상태라 "원본 분석 없음"으로 명시해 별도로 보여준다(task-015 AC-11).
  const orphanMindMaps = mindMaps.filter((m) => !m.analysisId)

  useEffect(() => {
    let cancelled = false

    async function loadTemplates() {
      try {
        const res = await fetch('/api/templates', { cache: 'no-store' })
        const data = (await res.json().catch(() => ({}))) as { ok?: boolean; templates?: TemplateOption[] }
        if (cancelled || !res.ok || !data.ok || !data.templates) return
        setTemplates(data.templates)
      } catch {
        // 조용히 무시 — 아래 recommend 호출과 별개로 목록만 못 뜨는 상태는 자체 에러 UI 불필요
      }
    }

    void loadTemplates()
    return () => {
      cancelled = true
    }
  }, [recordingId])

  // 추천은 별도 effect로 분리한다 — [다시 시도]가 템플릿 목록까지 다시 받게 하지 않기 위해서다
  // (목록은 실패해도 자체 UI가 필요 없는 반면 추천은 재시도 대상이다).
  useEffect(() => {
    let cancelled = false

    async function loadRecommendations() {
      try {
        const res = await fetch(`/api/recordings/${recordingId}/recommend-template`, { method: 'POST' })
        const data = (await res.json().catch(() => ({}))) as {
          ok?: boolean
          recommendations?: Recommendation[]
          failed?: boolean
          reason?: string
        }
        if (cancelled) return
        // 라우트는 폴백을 200 + `ok: true`로 돌려주므로(계약 유지) 실패 여부는 `failed`로만
        // 알 수 있다. HTTP·`ok` 실패 경로도 이전에는 그냥 `return`이라 똑같이 조용했다.
        if (!res.ok || !data.ok) {
          setRecommendStatus('error')
          return
        }
        if (data.failed) {
          setRecommendStatus(data.reason === 'timeout' ? 'timeout' : 'error')
          return
        }
        setRecommendations(data.recommendations ?? [])
        setRecommendStatus('done')
      } catch {
        if (!cancelled) setRecommendStatus('error')
      }
    }

    void loadRecommendations()
    return () => {
      cancelled = true
    }
  }, [recordingId, recommendAttempt])

  // 사용자가 아직 직접 고르지 않았으면 추천 1순위를 기본값으로 "파생"한다 — effect로
  // setState를 동기 호출하면 cascading render 경고가 발생하므로(react-hooks/set-state-in-effect),
  // 렌더 중 계산으로 대체한다(React 공식 권장 패턴: derive, don't sync).
  const effectiveSelectedId = selectedId || recommendations[0]?.templateId || ''

  // 서버에서 내려온 `RUNNING` 행이 진행 중 표시의 유일한 근거다 — 이 컴포넌트의 로컬 상태로
  // 흉내 내면 새로고침·다른 탭에서 시작한 분석이 보이지 않는다(비동기 전환의 핵심 이점 상실).
  const runningAnalyses = analyses.filter((a) => a.status === 'RUNNING')
  const runningTemplateIds = new Set(runningAnalyses.map((a) => a.templateId))
  // `serverNowMs`가 없을 때의 폴백. 렌더 중 `Date.now()`를 부르면 순수성 규칙 위반이고
  // (`react-hooks/purity`), 무엇보다 리렌더마다 값이 흔들린다. 마운트 시각으로 고정한다 —
  // 상위가 기준 시각을 내려주는 실사용 경로에서는 쓰이지 않는 자리다.
  const nowMs = serverNowMs ?? mountedAtMs
  const startedFailure = startedAnalysisId
    ? analyses.find((a) => a.id === startedAnalysisId && a.status === 'FAILED')
    : undefined

  /** `templateId`를 명시하면 그 템플릿으로 재분석한다(stale 배지의 [다시 분석] 버튼) —
   *  생략하면 상단 셀렉트의 선택값을 쓴다. 어느 경로든 같은 analyze API를 타므로 과금
   *  확인 UX(402 응답)와 실행 계약이 하나로 유지된다. */
  async function runAnalysis(templateId?: string) {
    const targetTemplateId = templateId || effectiveSelectedId
    if (!targetTemplateId) {
      setError('템플릿을 선택하세요')
      return
    }
    setSubmitting(true)
    setError(null)
    // 직전 실행의 실패 안내를 끈다 — 새로 시작한 분석의 결과와 섞이면 안 된다.
    setStartedAnalysisId(null)
    try {
      const res = await fetch(`/api/recordings/${recordingId}/analyze`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ templateId: targetTemplateId }),
      })
      const data = (await res.json().catch(() => ({}))) as {
        ok?: boolean
        error?: string
        analysis?: { id?: string }
      }
      if (!res.ok || !data.ok) {
        // 접수 단계 실패(402 잔액 부족 · 409 중복/전사 미완료 · 404 …). 서버 문구를 그대로
        // 쓴다 — 고정 문구로 덮으면 task-021이 없앤 "무엇이 왜"가 다시 사라진다.
        setError(data.error || '분석을 시작하지 못했습니다')
        onAnalysisChanged?.()
        return
      }
      // 202 — **접수만** 됐다. 결과도 실패도 상위 폴링으로만 도착하므로 그 id를 기억해 둔다.
      if (typeof data.analysis?.id === 'string') setStartedAnalysisId(data.analysis.id)
      onAnalysisChanged?.()
    } catch {
      // 네트워크 계층 실패 — 서버에는 아무 이력도 남지 않았을 수 있어 재조회하지 않는다.
      setError('분석 요청 중 오류가 발생했습니다')
    } finally {
      setSubmitting(false)
    }
  }

  function retryRecommendations() {
    setRecommendStatus('loading')
    setRecommendAttempt((k) => k + 1)
  }

  const recommendedIds = new Set(recommendations.map((r) => r.templateId))

  return (
    <section className="flex flex-col gap-4 rounded-lg border border-border bg-surface p-5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-sm font-semibold text-fg">템플릿 분석</h2>
        {doneAnalyses.length > 0 && (
          <button
            type="button"
            onClick={() => setShareOpen(true)}
            className={`${TOUCH_TARGET} shrink-0 rounded-md border border-border bg-surface px-3 text-xs font-medium text-fg-muted hover:bg-surface-muted`}
          >
            공유
          </button>
        )}
      </div>

      <div className="flex flex-col gap-2">
        <label className="flex flex-col gap-1 text-sm">
          <span className="font-medium text-fg-muted">템플릿 선택</span>
          <select
            className={`${TOUCH_TARGET_FIELD} rounded-md border border-border px-3 ${TOUCH_FIELD_TEXT}`}
            value={effectiveSelectedId}
            onChange={(e) => setSelectedId(e.target.value)}
          >
            <option value="">선택하세요</option>
            {(templates ?? []).map((t) => (
              <option key={t.id} value={t.id}>
                {recommendedIds.has(t.id) ? '⭐ ' : ''}
                {t.name}
                {t.isSystem ? '' : ' (내 템플릿)'}
              </option>
            ))}
          </select>
        </label>

        {recommendStatus === 'loading' && (
          <p className="text-xs text-fg-subtle">추천 템플릿을 불러오는 중…</p>
        )}

        {(recommendStatus === 'timeout' || recommendStatus === 'error') && (
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-md bg-amber-50 dark:bg-amber-950 px-3 py-2">
            <p className="text-xs text-amber-800 dark:text-amber-200">
              {recommendStatus === 'timeout'
                ? '템플릿 추천이 응답 시간 안에 도착하지 않았습니다. 템플릿은 직접 고를 수 있습니다.'
                : '템플릿 추천을 불러오지 못했습니다. 템플릿은 직접 고를 수 있습니다.'}
            </p>
            <button
              type="button"
              onClick={retryRecommendations}
              className={`${TOUCH_TARGET} shrink-0 rounded-md border border-amber-300 dark:border-amber-700 bg-surface px-3 text-xs font-medium text-amber-800 dark:text-amber-200`}
            >
              다시 시도
            </button>
          </div>
        )}

        {recommendations.length > 0 && (
          <ul className="flex flex-col gap-1 text-xs text-fg-subtle">
            {recommendations.map((r) => {
              const t = (templates ?? []).find((x) => x.id === r.templateId)
              return (
                <li key={r.templateId}>
                  ⭐ 추천: {t?.name ?? r.templateId} — {r.reason}
                </li>
              )
            })}
          </ul>
        )}

        {error && <p className="text-sm text-red-600 dark:text-red-400">{error}</p>}

        {/* R2 — 내가 시작한 분석이 실패로 끝났다. 이력 카드에도 같은 문구가 실리지만 그
            카드는 접혀 있을 수 있어, 실패 사실 자체는 여기서 한 번 더 드러낸다. */}
        {startedFailure && (
          <div className="rounded-md border border-red-200 dark:border-red-800 bg-red-50 dark:bg-red-950 px-3 py-2">
            <p className="text-xs font-medium text-red-700 dark:text-red-300">분석이 실패했습니다</p>
            <pre className="mt-1 break-words whitespace-pre-wrap text-xs text-red-700 dark:text-red-300">
              {startedFailure.errorMessage ?? '실패 사유가 기록되지 않았습니다'}
            </pre>
          </div>
        )}

        {/* R5 — 실측 220초짜리 작업이라 표시가 없으면 "실패인지 진행 중인지" 알 수 없다.
            task-023 라운드 C §3-6 — 한 줄 요약을 **RUNNING 행마다 카드 1개**로 바꾼다. 진행
            "율"은 만들지 않는다: 서버가 단계를 기록하지 않아서가 아니라, RUNNING 벽시계의
            사실상 전부가 LLM 호출 한 단계라 기록할 단계 전이 자체가 없기 때문이다(§3-1).
            그래서 백분율 대신 **경과 시간(사실) + 무결정형 막대**로 간다 — 가짜 95% 막대는
            이번 라운드가 없애려는 "80% 침묵"을 분석 경로에 그대로 재생산한다.

            임계 2단은 예산에서 유도된 **결정적** 값이다(progressStages 주석 참고). */}
        {runningAnalyses.map((a) => {
          // 경과를 못 재는 행(앵커 누락)은 0으로 본다 — 알 수 없는 상태를 "정체"로 단정하면
          // 멀쩡히 도는 분석을 중단된 것처럼 알리게 된다.
          const elapsedMs = elapsedSince(a.createdAt, nowMs) ?? 0
          const stalled = elapsedMs > ANALYSIS_STALL_MS

          if (stalled) {
            return (
              <div key={a.id} className="rounded-md bg-amber-50 px-3 py-2 dark:bg-amber-950">
                <p className="text-xs font-medium text-amber-800 dark:text-amber-200">
                  {a.template.name} — {formatElapsed(elapsedMs)}
                </p>
                {/* task-025로 전제가 바뀌어 문구를 갱신했다(사양 §5-1). 라운드 C가 "다시
                    실행하세요"라고 말하지 못했던 이유는 가드가 RUNNING 행 **존재만** 보고
                    409로 막았기 때문인데, 이제 가드와 상세 GET sweep이 시효 지난 RUNNING을
                    마감하므로 재실행이 실제로 된다.

                    이 카드는 정상 흐름에서 **최대 3초 깜빡임**이거나 sweep이 실패했을 때만
                    보인다(§1-F: 임계를 넘긴 뒤 폴링 GET이 반드시 1회 더 도착해 거기서
                    정리된다). 문구는 그 두 경우 **모두** 참이어야 해서, 이미 정리됐다고
                    단정하지 않고 "누르면 정리된다"로 쓴다. */}
                <p className="mt-1 text-xs text-amber-800 dark:text-amber-200">
                  분석이 중단된 것으로 보입니다. 최대 실행 상한({ANALYSIS_STALL_MIN}분)이 지나도 완료되지
                  않았습니다. [다시 확인]을 누르거나 화면을 새로고침하면 이 분석이 실패로 정리되고, 같은
                  템플릿으로 다시 분석을 실행할 수 있습니다.
                </p>
              </div>
            )
          }

          return (
            <div key={a.id} className="flex flex-col gap-2 rounded-md bg-surface-muted px-3 py-2">
              <p className="text-xs font-medium text-fg">
                {a.template.name} 분석 진행 중 — {formatElapsed(elapsedMs)}
              </p>
              {/* 무결정형 막대(백분율 없음) — 스타일은 globals.css의 `.vv-indeterminate`. */}
              <div className="h-1.5 w-full overflow-hidden rounded-full bg-surface">
                <div className="vv-indeterminate h-full w-1/4 rounded-full bg-accent" />
              </div>
              <p className="text-xs text-fg-muted">
                AI가 전사 내용을 분석하고 있습니다. 35분 녹음 기준 약 3분 40초가 걸렸습니다. 이 화면을 닫아도
                분석은 계속됩니다.
              </p>
              {elapsedMs > ANALYSIS_SLOW_NOTICE_MS && (
                <p className="rounded-md bg-amber-50 px-3 py-2 text-xs text-amber-800 dark:bg-amber-950 dark:text-amber-200">
                  {/* 문구는 §5-3 판정대로 **그대로 유지**한다 — 리터럴 "20"만 같은 출처
                      (ANALYSIS_STALL_MS)에서 오게 바꿨다. 렌더 결과는 한 글자도 다르지 않다.
                      표현식과 앞뒤 텍스트 사이에 줄바꿈을 넣지 말 것: JSX는 줄바꿈을 공백
                      하나로 접어 "최대 20 분"이 되어 버린다. */}
                  예상보다 오래 걸리고 있습니다. 결과 형식 오류로 재시도 중일 수 있습니다(최대 {ANALYSIS_STALL_MIN}분).
                </p>
              )}
            </div>
          )
        })}

        <button
          type="button"
          disabled={submitting || !effectiveSelectedId || runningTemplateIds.has(effectiveSelectedId)}
          onClick={() => void runAnalysis()}
          className={`${TOUCH_TARGET} self-start rounded-md bg-accent px-4 text-sm font-medium text-accent-fg disabled:opacity-50`}
        >
          {runningTemplateIds.has(effectiveSelectedId) ? '분석 중…' : submitting ? '요청 중…' : '분석 실행'}
        </button>
      </div>

      {analyses.length > 0 && (
        <div className="flex flex-col gap-3 border-t border-border pt-4">
          <h3 className="text-xs font-semibold text-fg-subtle">분석 이력</h3>
          {analyses.map((a) => {
            // stale은 DONE 분석에만 의미가 있다 — RUNNING은 아직 결과가 없고, FAILED는
            // 어차피 결과를 쓸 수 없어 "수정 전 기준"이라고 알릴 실익이 없다.
            const stale = a.status === 'DONE' && isAnalysisStale({ transcriptVersion: a.transcriptVersion ?? null }, transcriptContentVersion)
            return (
            <details key={a.id} className="rounded-md border border-border p-3" open={a === analyses[0]}>
              <summary className="flex min-h-11 cursor-pointer flex-wrap items-center gap-y-1 text-sm font-medium break-words text-fg">
                {a.template.name}
                <span
                  className={`ml-2 rounded-full px-2 py-0.5 text-xs ${
                    a.status === 'DONE'
                      ? 'bg-green-50 dark:bg-green-950 text-green-700 dark:text-green-300'
                      : a.status === 'FAILED'
                        ? 'bg-red-50 dark:bg-red-950 text-red-700 dark:text-red-300'
                        : 'bg-surface-muted text-fg-muted'
                  }`}
                >
                  {a.status}
                </span>
                {stale && (
                  <span className="ml-2 rounded-full bg-amber-50 dark:bg-amber-950 px-2 py-0.5 text-xs text-amber-700 dark:text-amber-300">수정 전 전사 기준</span>
                )}
              </summary>
              {stale && (
                <div className="mt-2 flex flex-wrap items-center justify-between gap-2 rounded-md bg-amber-50 dark:bg-amber-950 px-3 py-2">
                  <p className="text-xs text-amber-800 dark:text-amber-200">
                    이 분석 이후 전사가 수정됐습니다. 결과를 최신 전사에 맞추려면 다시 분석하세요.
                  </p>
                  {/* 자동 재실행하지 않는 이유는 §2 — LLM 호출은 과금 대상이고 수 초~수십 초가
                      걸려서, 오타 하나에 분석이 통째로 다시 도는 것은 사용자 기대 위반이다. */}
                  <button
                    type="button"
                    disabled={submitting || runningTemplateIds.has(a.templateId)}
                    onClick={() => void runAnalysis(a.templateId)}
                    className={`${TOUCH_TARGET} shrink-0 rounded-md border border-amber-300 dark:border-amber-700 bg-surface px-3 text-xs font-medium text-amber-800 dark:text-amber-200 disabled:opacity-50`}
                  >
                    {runningTemplateIds.has(a.templateId) ? '분석 중…' : submitting ? '요청 중…' : '다시 분석'}
                  </button>
                </div>
              )}
              {a.status === 'DONE' && a.resultJson != null && (
                <>
                  <pre className="mt-2 max-h-96 overflow-auto break-words whitespace-pre-wrap rounded-md bg-surface-muted p-3 text-xs text-fg">
                    {JSON.stringify(a.resultJson, null, 2)}
                  </pre>
                  <div className="mt-2 flex flex-col gap-2">
                    <ExportButtons recordingId={recordingId} analysisId={a.id} />
                    <MindMapPanel
                      recordingId={recordingId}
                      analysisId={a.id}
                      initialTree={mindMapByAnalysisId.get(a.id) ?? null}
                      // 마인드맵은 전사를 직접 읽지 않고 Analysis.resultJson만 입력으로 쓰므로
                      // (mindmapPrompt.ts) 자체 stale 컬럼 없이 연결된 분석 기준으로 판정한다.
                      stale={stale}
                    />
                  </div>
                </>
              )}
              {a.status === 'FAILED' && a.errorMessage && (
                <pre className="mt-2 break-words whitespace-pre-wrap rounded-md bg-red-50 dark:bg-red-950 p-3 text-xs text-red-700 dark:text-red-300">{a.errorMessage}</pre>
              )}
            </details>
            )
          })}
        </div>
      )}

      {orphanMindMaps.length > 0 && (
        <div className="flex flex-col gap-2 border-t border-border pt-4">
          <h3 className="text-xs font-semibold text-fg-subtle">원본 분석 없음</h3>
          <p className="text-xs text-fg-subtle">
            원본 분석이 삭제되어 연결이 끊긴 마인드맵입니다({orphanMindMaps.length}건). 최신 여부를 판정할 수 없습니다.
          </p>
          {orphanMindMaps.map((m) => (
            <div key={m.id} className="rounded-md border border-border p-3">
              <MindMapTreeView node={m.dataJson as MindMapTreeNode} />
            </div>
          ))}
        </div>
      )}

      {shareOpen && (
        <ShareDialog
          recordingId={recordingId}
          analyses={doneAnalyses.map((a) => ({ id: a.id, templateName: a.template.name }))}
          onClose={() => setShareOpen(false)}
        />
      )}
    </section>
  )
}
