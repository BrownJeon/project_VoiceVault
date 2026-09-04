'use client'

/**
 * /collections/new — 스마트 컬렉션 생성. task-004 developer 담당.
 */
import { useRouter } from 'next/navigation'
import { useState } from 'react'
import type { FormEvent } from 'react'
import FilterFields, { EMPTY_FILTER_FORM, formValueToFilterJson, type FilterFormValue } from '../_components/FilterFields.client'
import BackLink from '@/components/nav/BackLink'
import { TOUCH_TARGET, TOUCH_TARGET_FIELD } from '@/components/nav/touchTarget'

export default function NewCollectionPage() {
  const router = useRouter()
  const [name, setName] = useState('')
  const [filter, setFilter] = useState<FilterFormValue>(EMPTY_FILTER_FORM)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)

  async function handleSubmit(e: FormEvent) {
    e.preventDefault()
    if (!name.trim()) {
      setError('이름은 필수입니다')
      return
    }

    setSaving(true)
    setError(null)
    try {
      const res = await fetch('/api/collections', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name, filterJson: formValueToFilterJson(filter) }),
      })
      const data = (await res.json().catch(() => ({}))) as { ok?: boolean; collection?: { id: string }; error?: string }
      if (!res.ok || !data.ok || !data.collection) {
        setError(data.error || '저장에 실패했습니다')
        return
      }
      // task-030 후속 — 상세(`/collections/[id]`)로 보내면 이 생성 화면과 구성이 거의 같아서
      // (뒤로가기 링크 + 이름 input + FilterFields + 저장 버튼) 사용자에게는 "추가 화면이
      // 닫히지 않은 것"으로 보인다. 다른 생성 화면(`knowledge/new`, `templates/new`)과 동일하게
      // 목록으로 착지시킨다.
      router.push('/collections')
    } catch {
      setError('저장 중 오류가 발생했습니다')
    } finally {
      setSaving(false)
    }
  }

  return (
    <main className="mx-auto flex w-full max-w-2xl flex-1 flex-col gap-6 px-4 py-6 sm:py-10">
      <div className="flex flex-col gap-1">
        <BackLink href="/collections" label="컬렉션 목록" />
        <h1 className="text-xl font-semibold text-fg">새 스마트 컬렉션</h1>
      </div>

      <form onSubmit={handleSubmit} className="flex flex-col gap-5 rounded-lg border border-border bg-surface p-5">
        <label className="flex flex-col gap-1 text-sm">
          <span className="font-medium text-fg-muted">이름</span>
          <input
            className={`${TOUCH_TARGET_FIELD} rounded-md border border-border px-3 text-sm`}
            value={name}
            onChange={(e) => setName(e.target.value)}
            required
          />
        </label>

        <FilterFields value={filter} onChange={setFilter} />

        {error && <p className="text-sm text-red-600 dark:text-red-400">{error}</p>}

        <button
          type="submit"
          disabled={saving}
          className={`${TOUCH_TARGET} self-start rounded-md bg-accent px-4 text-sm font-medium text-accent-fg disabled:opacity-50`}
        >
          {saving ? '저장 중…' : '저장'}
        </button>
      </form>
    </main>
  )
}
