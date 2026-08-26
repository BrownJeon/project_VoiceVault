'use client'

/**
 * 마인드맵 생성 + 렌더링 — task-009 "Mind Map + Export" 절. `AnalysisResultPanel.tsx`가
 * DONE 분석 하나마다 이 컴포넌트를 렌더링한다.
 */
import { useState } from 'react'
import MindMapTreeView, { type MindMapTreeNode } from '@/components/analysis/MindMapTreeView'

interface MindMapPanelProps {
  recordingId: string
  analysisId: string
  /** `/api/recordings/[id]`가 함께 내려주는 기존 마인드맵(있으면 재생성 없이 바로 표시). */
  initialTree: MindMapTreeNode | null
}

export default function MindMapPanel({ recordingId, analysisId, initialTree }: MindMapPanelProps) {
  const [tree, setTree] = useState<MindMapTreeNode | null>(initialTree)
  const [generating, setGenerating] = useState(false)
  const [error, setError] = useState<string | null>(null)

  async function generate() {
    setGenerating(true)
    setError(null)
    try {
      const res = await fetch(`/api/recordings/${recordingId}/mindmap`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ analysisId }),
      })
      const data = (await res.json().catch(() => ({}))) as {
        ok?: boolean
        mindMap?: { dataJson: MindMapTreeNode }
        error?: string
      }
      if (!res.ok || !data.ok || !data.mindMap) {
        setError(data.error || '마인드맵 생성에 실패했습니다')
        return
      }
      setTree(data.mindMap.dataJson)
    } catch {
      setError('마인드맵 생성 중 오류가 발생했습니다')
    } finally {
      setGenerating(false)
    }
  }

  return (
    <div className="flex flex-col gap-2 rounded-md border border-neutral-100 bg-neutral-50 p-3">
      <div className="flex items-center justify-between">
        <h4 className="text-xs font-semibold text-neutral-500">마인드맵</h4>
        <button
          type="button"
          disabled={generating}
          onClick={() => void generate()}
          className="rounded-md border border-neutral-300 bg-white px-2 py-1 text-xs font-medium text-neutral-700 disabled:opacity-50"
        >
          {generating ? '생성 중…' : tree ? '다시 생성' : '마인드맵 생성'}
        </button>
      </div>

      {error && <p className="text-xs text-red-600">{error}</p>}

      {tree ? (
        <div className="rounded-md bg-white p-3">
          <MindMapTreeView node={tree} />
        </div>
      ) : (
        !generating && <p className="text-xs text-neutral-400">아직 생성된 마인드맵이 없습니다.</p>
      )}
    </div>
  )
}
