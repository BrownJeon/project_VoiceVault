'use client'

/**
 * 녹음 상세(`/recordings/[id]`)의 노트북 지정·변경·해제 패널 — task-031 §2-C.
 * `PATCH /api/recordings/[id]`로 `notebookId` **하나만** 보낸다.
 *
 * `(없음)`을 고르면 `notebookId: null`을 **명시적으로** 보내 소속을 해제한다 — 사용자가
 * 요청한 동작이며, 서버도 `undefined`(키 없음)와 `null`(해제)을 구분하므로 키를 빼서는
 * 안 된다(라우트 docstring 참고).
 *
 * 전사 완료 여부와 무관하게 항상 렌더한다 — 분류는 업로드 직후에도 하고 싶은 조작이고
 * 서버도 상태를 보지 않는다(`TagPanel`과 같은 정책).
 *
 * 저장 피드백은 task-030에서 고정한 관례를 따른다: `{saving ? '저장 중…' : '저장'}` +
 * 성공 시 `저장했습니다.`. 알림은 선택을 다시 바꾸거나 재저장할 때 지운다 — 낡은 알림이
 * 남아 있으면 아직 저장하지 않은 선택을 저장된 것으로 오인시킨다(task-030 §4).
 */
import { useEffect, useState } from 'react'
import { TOUCH_TARGET, TOUCH_TARGET_FIELD, TOUCH_FIELD_TEXT } from '@/components/nav/touchTarget'

export interface NotebookPanelOption {
  id: string
  name: string
}

interface NotebookPanelProps {
  recordingId: string
  /** 현재 소속 노트북. 미지정이면 null. */
  initialNotebookId: string | null
  onSaved?: () => void
}

export default function NotebookPanel({ recordingId, initialNotebookId, onSaved }: NotebookPanelProps) {
  const [notebooks, setNotebooks] = useState<NotebookPanelOption[]>([])
  const [loaded, setLoaded] = useState(false)
  // 빈 문자열 = `(없음)`. 제출 시 null로 변환한다.
  const [notebookId, setNotebookId] = useState(initialNotebookId ?? '')
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [notice, setNotice] = useState<string | null>(null)

  useEffect(() => {
    let cancelled = false
    async function load() {
      try {
        const res = await fetch('/api/notebooks', { cache: 'no-store' })
        const data = (await res.json().catch(() => ({}))) as { ok?: boolean; notebooks?: NotebookPanelOption[] }
        if (cancelled) return
        if (data.ok && data.notebooks) setNotebooks(data.notebooks)
      } catch {
        // 목록 조회 실패는 화면 전체를 막지 않는다 — 아래에서 안내만 띄운다.
      } finally {
        if (!cancelled) setLoaded(true)
      }
    }
    void load()
    return () => {
      cancelled = true
    }
  }, [])

  async function save() {
    setSaving(true)
    setError(null)
    setNotice(null)
    try {
      const res = await fetch(`/api/recordings/${recordingId}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ notebookId: notebookId || null }),
      })
      const data = (await res.json().catch(() => ({}))) as { ok?: boolean; error?: string }
      if (!res.ok || !data.ok) {
        setError(data.error || '저장에 실패했습니다')
        return
      }
      setNotice('저장했습니다.')
      onSaved?.()
    } catch {
      setError('저장 중 오류가 발생했습니다')
    } finally {
      setSaving(false)
    }
  }

  return (
    <div className="flex flex-col gap-3 rounded-lg border border-border bg-surface p-5">
      <div>
        <h2 className="text-sm font-semibold text-fg">노트북</h2>
        <p className="text-xs text-fg-subtle">
          이 녹음이 속할 노트북을 고릅니다. (없음)을 고르면 어느 노트북에도 속하지 않습니다.
        </p>
      </div>

      <label className="flex flex-col gap-1 text-sm">
        <span className="sr-only">노트북 선택</span>
        <select
          className={`${TOUCH_TARGET_FIELD} rounded-md border border-border px-3 ${TOUCH_FIELD_TEXT}`}
          value={notebookId}
          disabled={saving}
          onChange={(e) => {
            setNotebookId(e.target.value)
            setNotice(null)
          }}
        >
          <option value="">(없음)</option>
          {notebooks.map((nb) => (
            <option key={nb.id} value={nb.id}>
              {nb.name}
            </option>
          ))}
        </select>
      </label>

      {loaded && notebooks.length === 0 && (
        <p className="text-xs text-fg-subtle">아직 만든 노트북이 없습니다. 「노트북」 메뉴에서 먼저 만들어 주세요.</p>
      )}

      {error && <p className="text-sm text-red-600 dark:text-red-400">{error}</p>}
      {notice && <p className="text-sm text-green-600 dark:text-green-400">{notice}</p>}

      <div>
        <button
          type="button"
          disabled={saving}
          onClick={() => void save()}
          className={`${TOUCH_TARGET} rounded-md bg-accent px-4 text-sm font-medium text-accent-fg disabled:opacity-50`}
        >
          {saving ? '저장 중…' : '저장'}
        </button>
      </div>
    </div>
  )
}
