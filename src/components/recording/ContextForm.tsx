'use client'

/**
 * 전사 완료(TRANSCRIBED) 화면의 부가정보 입력 폼(task-002 "전사 부가정보 입력" 절).
 * 주제/목적/이슈는 전부 선택 입력(건너뛰기 가능), 화자 표시명 지정도 같은 화면에서
 * 함께 처리한다. `POST /api/recordings/[id]/context`로 저장 — 한글 NFC 정규화는
 * 서버(route.ts)에서 일괄 적용한다.
 */
import { useState } from 'react'
import { TOUCH_TARGET, TOUCH_TARGET_FIELD } from '@/components/nav/touchTarget'

export interface ContextFormSpeaker {
  id: string
  label: string
  displayName: string | null
}

interface ContextFormProps {
  recordingId: string
  initialTopic: string | null
  initialPurpose: string | null
  initialIssues: string | null
  speakers: ContextFormSpeaker[]
  onSaved?: () => void
}

export default function ContextForm({
  recordingId,
  initialTopic,
  initialPurpose,
  initialIssues,
  speakers,
  onSaved,
}: ContextFormProps) {
  const [topic, setTopic] = useState(initialTopic ?? '')
  const [purpose, setPurpose] = useState(initialPurpose ?? '')
  const [issues, setIssues] = useState(initialIssues ?? '')
  const [names, setNames] = useState<Record<string, string>>(
    Object.fromEntries(speakers.map((s) => [s.id, s.displayName ?? ''])),
  )
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [saved, setSaved] = useState(false)

  async function submit(skip: boolean) {
    setSaving(true)
    setError(null)
    setSaved(false)
    try {
      const res = await fetch(`/api/recordings/${recordingId}/context`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          topic: skip ? initialTopic : topic,
          purpose: skip ? initialPurpose : purpose,
          issues: skip ? initialIssues : issues,
          speakers: skip
            ? undefined
            : speakers.map((s) => ({ id: s.id, displayName: names[s.id] ?? '' })),
        }),
      })
      const data = (await res.json().catch(() => ({}))) as { ok?: boolean; error?: string }
      if (!res.ok || !data.ok) {
        setError(data.error || '저장에 실패했습니다')
        return
      }
      setSaved(true)
      onSaved?.()
    } catch {
      setError('저장 중 오류가 발생했습니다')
    } finally {
      setSaving(false)
    }
  }

  return (
    <div className="flex flex-col gap-4 rounded-lg border border-border bg-surface p-5">
      <div>
        <h2 className="text-sm font-semibold text-fg">부가정보 (선택)</h2>
        <p className="text-xs text-fg-subtle">
          주제·목적·이슈를 입력해두면 이후 템플릿 분석 정확도가 올라갑니다. 지금 건너뛰어도 됩니다.
        </p>
      </div>

      <label className="flex flex-col gap-1 text-sm">
        <span className="font-medium text-fg-muted">주제</span>
        <input
          className={`${TOUCH_TARGET_FIELD} rounded-md border border-border px-3 text-sm`}
          value={topic}
          onChange={(e) => setTopic(e.target.value)}
          placeholder="예: 2분기 마케팅 전략 회의"
        />
      </label>

      <label className="flex flex-col gap-1 text-sm">
        <span className="font-medium text-fg-muted">목적</span>
        <input
          className={`${TOUCH_TARGET_FIELD} rounded-md border border-border px-3 text-sm`}
          value={purpose}
          onChange={(e) => setPurpose(e.target.value)}
          placeholder="예: 캠페인 우선순위 결정"
        />
      </label>

      <label className="flex flex-col gap-1 text-sm">
        <span className="font-medium text-fg-muted">이슈 / 키워드</span>
        <textarea
          className="min-h-20 rounded-md border border-border px-3 py-2 text-sm"
          value={issues}
          onChange={(e) => setIssues(e.target.value)}
          placeholder="자유롭게 메모하세요"
        />
      </label>

      {speakers.length > 0 && (
        <div className="flex flex-col gap-2">
          <span className="text-sm font-medium text-fg-muted">화자 표시명</span>
          {speakers.map((s) => (
            <div key={s.id} className="flex flex-col gap-1 sm:flex-row sm:items-center sm:gap-2">
              <span className="text-xs text-fg-subtle sm:w-24 sm:shrink-0">{s.label}</span>
              <input
                className={`${TOUCH_TARGET_FIELD} min-w-0 flex-1 rounded-md border border-border px-3 text-sm`}
                value={names[s.id] ?? ''}
                onChange={(e) => setNames((prev) => ({ ...prev, [s.id]: e.target.value }))}
                placeholder="예: 김대표"
              />
            </div>
          ))}
        </div>
      )}

      {error && <p className="text-sm text-red-600 dark:text-red-400">{error}</p>}
      {saved && <p className="text-sm text-green-600 dark:text-green-400">저장되었습니다.</p>}

      <div className="flex flex-wrap gap-2">
        <button
          type="button"
          disabled={saving}
          onClick={() => submit(false)}
          className={`${TOUCH_TARGET} rounded-md bg-accent px-4 text-sm font-medium text-accent-fg disabled:opacity-50`}
        >
          저장
        </button>
        <button
          type="button"
          disabled={saving}
          onClick={() => submit(true)}
          className={`${TOUCH_TARGET} rounded-md border border-border px-4 text-sm font-medium text-fg-muted disabled:opacity-50`}
        >
          건너뛰기
        </button>
      </div>
    </div>
  )
}
