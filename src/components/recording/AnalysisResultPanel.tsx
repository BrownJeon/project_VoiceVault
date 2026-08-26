'use client'

/**
 * 템플릿 선택 → 분석 실행 → 결과 표시(task-003 developer 담당 "분석 결과 표시 UI").
 * 마운트 시 1회 `/recommend-template`을 호출해 top-2를 조용히 받아온다(batch 레인,
 * analyst §4 — 실패해도 이 컴포넌트는 추천 없이 그대로 동작한다).
 */
import { useEffect, useState } from 'react'
import ExportButtons from '@/components/analysis/ExportButtons'
import MindMapPanel from '@/components/analysis/MindMapPanel'
import ShareDialog from '@/components/analysis/ShareDialog'
import type { MindMapTreeNode } from '@/components/analysis/MindMapTreeView'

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
  template: { id: string; name: string; category: string }
}

interface Recommendation {
  templateId: string
  reason: string
}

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
  onAnalyzed?: () => void
}

export default function AnalysisResultPanel({ recordingId, analyses, mindMaps = [], onAnalyzed }: AnalysisResultPanelProps) {
  const [templates, setTemplates] = useState<TemplateOption[] | null>(null)
  const [recommendations, setRecommendations] = useState<Recommendation[]>([])
  const [selectedId, setSelectedId] = useState<string>('')
  const [running, setRunning] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [shareOpen, setShareOpen] = useState(false)

  const doneAnalyses = analyses.filter((a) => a.status === 'DONE')
  const mindMapByAnalysisId = new Map(mindMaps.filter((m) => m.analysisId).map((m) => [m.analysisId as string, m.dataJson as MindMapTreeNode]))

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

    async function loadRecommendations() {
      try {
        const res = await fetch(`/api/recordings/${recordingId}/recommend-template`, { method: 'POST' })
        const data = (await res.json().catch(() => ({}))) as { ok?: boolean; recommendations?: Recommendation[] }
        if (cancelled || !res.ok || !data.ok) return
        setRecommendations(data.recommendations ?? [])
      } catch {
        // 실패해도 조용히 폴백(추천 없음) — analyst §4
      }
    }

    void loadTemplates()
    void loadRecommendations()
    return () => {
      cancelled = true
    }
  }, [recordingId])

  // 사용자가 아직 직접 고르지 않았으면 추천 1순위를 기본값으로 "파생"한다 — effect로
  // setState를 동기 호출하면 cascading render 경고가 발생하므로(react-hooks/set-state-in-effect),
  // 렌더 중 계산으로 대체한다(React 공식 권장 패턴: derive, don't sync).
  const effectiveSelectedId = selectedId || recommendations[0]?.templateId || ''

  async function runAnalysis() {
    if (!effectiveSelectedId) {
      setError('템플릿을 선택하세요')
      return
    }
    setRunning(true)
    setError(null)
    try {
      const res = await fetch(`/api/recordings/${recordingId}/analyze`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ templateId: effectiveSelectedId }),
      })
      const data = (await res.json().catch(() => ({}))) as { ok?: boolean; error?: string }
      if (!res.ok || !data.ok) {
        setError(data.error || '분석에 실패했습니다')
        return
      }
      onAnalyzed?.()
    } catch {
      setError('분석 중 오류가 발생했습니다')
    } finally {
      setRunning(false)
    }
  }

  const recommendedIds = new Set(recommendations.map((r) => r.templateId))

  return (
    <section className="flex flex-col gap-4 rounded-lg border border-neutral-200 bg-white p-5">
      <div className="flex items-center justify-between">
        <h2 className="text-sm font-semibold text-neutral-900">템플릿 분석</h2>
        {doneAnalyses.length > 0 && (
          <button
            type="button"
            onClick={() => setShareOpen(true)}
            className="rounded-md border border-neutral-300 bg-white px-2 py-1 text-xs font-medium text-neutral-700 hover:bg-neutral-50"
          >
            공유
          </button>
        )}
      </div>

      <div className="flex flex-col gap-2">
        <label className="flex flex-col gap-1 text-sm">
          <span className="font-medium text-neutral-700">템플릿 선택</span>
          <select
            className="rounded-md border border-neutral-300 px-3 py-2 text-sm"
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

        {recommendations.length > 0 && (
          <ul className="flex flex-col gap-1 text-xs text-neutral-500">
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

        {error && <p className="text-sm text-red-600">{error}</p>}

        <button
          type="button"
          disabled={running || !effectiveSelectedId}
          onClick={() => void runAnalysis()}
          className="self-start rounded-md bg-neutral-900 px-4 py-2 text-sm font-medium text-white disabled:opacity-50"
        >
          {running ? '분석 중…' : '분석 실행'}
        </button>
      </div>

      {analyses.length > 0 && (
        <div className="flex flex-col gap-3 border-t border-neutral-100 pt-4">
          <h3 className="text-xs font-semibold text-neutral-500">분석 이력</h3>
          {analyses.map((a) => (
            <details key={a.id} className="rounded-md border border-neutral-200 p-3" open={a === analyses[0]}>
              <summary className="cursor-pointer text-sm font-medium text-neutral-800">
                {a.template.name}
                <span
                  className={`ml-2 rounded-full px-2 py-0.5 text-xs ${
                    a.status === 'DONE'
                      ? 'bg-green-50 text-green-700'
                      : a.status === 'FAILED'
                        ? 'bg-red-50 text-red-700'
                        : 'bg-neutral-100 text-neutral-600'
                  }`}
                >
                  {a.status}
                </span>
              </summary>
              {a.status === 'DONE' && a.resultJson != null && (
                <>
                  <pre className="mt-2 max-h-96 overflow-auto whitespace-pre-wrap rounded-md bg-neutral-50 p-3 text-xs text-neutral-800">
                    {JSON.stringify(a.resultJson, null, 2)}
                  </pre>
                  <div className="mt-2 flex flex-col gap-2">
                    <ExportButtons recordingId={recordingId} analysisId={a.id} />
                    <MindMapPanel
                      recordingId={recordingId}
                      analysisId={a.id}
                      initialTree={mindMapByAnalysisId.get(a.id) ?? null}
                    />
                  </div>
                </>
              )}
              {a.status === 'FAILED' && a.errorMessage && (
                <pre className="mt-2 whitespace-pre-wrap rounded-md bg-red-50 p-3 text-xs text-red-700">{a.errorMessage}</pre>
              )}
            </details>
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
