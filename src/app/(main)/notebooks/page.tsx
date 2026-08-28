'use client'

/**
 * /notebooks — 노트북(폴더) 목록. task-013 긴급 수정: 이전엔 이 목록 페이지 자체가
 * 없어서 `DEFAULT_NEXT_PATH`(로그인 직후 기본 이동 경로)가 가리키던 `/notebooks`가
 * 404였다(상세 `notebooks/[id]`만 존재). `templates/page.tsx`/`collections/page.tsx`와
 * 동일한 목록 패턴(fetch-on-mount, loading/error/empty 상태)을 그대로 따른다.
 *
 * `POST /api/notebooks`가 이미 있어(task-005) 새 노트북 생성 폼을 별도 `/notebooks/new`
 * 페이지로 분리하지 않고 이 목록 화면에 인라인으로 둔다 — 입력 필드가 이름 하나뿐이라
 * 별도 라우트를 추가하는 비용이 더 크다고 판단했다(`templates/new`·`collections/new`는
 * 입력 항목이 여러 개라 별도 페이지가 맞다).
 */
import Link from 'next/link'
import { useEffect, useState } from 'react'
import type { FormEvent } from 'react'
import { STRETCHED_LINK } from '@/components/nav/stretchedLink'
import { TOUCH_TARGET, TOUCH_TARGET_FIELD } from '@/components/nav/touchTarget'

interface NotebookListItem {
  id: string
  name: string
  createdAt: string
  _count: { recordings: number }
}

export default function NotebooksPage() {
  const [notebooks, setNotebooks] = useState<NotebookListItem[] | null>(null)
  const [error, setError] = useState<string | null>(null)

  const [showCreate, setShowCreate] = useState(false)
  const [name, setName] = useState('')
  const [creating, setCreating] = useState(false)
  const [createError, setCreateError] = useState<string | null>(null)

  useEffect(() => {
    let cancelled = false
    async function load() {
      try {
        const res = await fetch('/api/notebooks', { cache: 'no-store' })
        const data = (await res.json().catch(() => ({}))) as {
          ok?: boolean
          notebooks?: NotebookListItem[]
          error?: string
        }
        if (cancelled) return
        if (!res.ok || !data.ok || !data.notebooks) {
          setError(data.error || '노트북 목록을 불러오지 못했습니다')
          return
        }
        setNotebooks(data.notebooks)
      } catch {
        if (!cancelled) setError('노트북 목록을 불러오는 중 오류가 발생했습니다')
      }
    }
    void load()
    return () => {
      cancelled = true
    }
  }, [])

  async function handleCreate(e: FormEvent) {
    e.preventDefault()
    const trimmed = name.trim()
    if (!trimmed) {
      setCreateError('이름은 필수입니다')
      return
    }
    setCreating(true)
    setCreateError(null)
    try {
      const res = await fetch('/api/notebooks', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: trimmed }),
      })
      const data = (await res.json().catch(() => ({}))) as {
        ok?: boolean
        notebook?: { id: string; name: string; createdAt: string }
        error?: string
      }
      if (!res.ok || !data.ok || !data.notebook) {
        setCreateError(data.error || '생성에 실패했습니다')
        return
      }
      const created: NotebookListItem = { ...data.notebook, _count: { recordings: 0 } }
      setNotebooks((prev) => (prev ? [created, ...prev] : [created]))
      setName('')
      setShowCreate(false)
    } catch {
      setCreateError('생성 중 오류가 발생했습니다')
    } finally {
      setCreating(false)
    }
  }

  return (
    <main className="mx-auto flex w-full max-w-2xl flex-1 flex-col gap-6 px-4 py-6 sm:py-10">
      <div className="flex items-center justify-between">
        <h1 className="text-xl font-semibold text-fg">노트북</h1>
        <button
          type="button"
          onClick={() => setShowCreate((v) => !v)}
          className={`${TOUCH_TARGET} shrink-0 rounded-md bg-accent px-4 text-sm font-medium text-accent-fg`}
        >
          새 노트북
        </button>
      </div>

      {showCreate && (
        <form
          onSubmit={handleCreate}
          className="flex flex-col gap-3 rounded-lg border border-border bg-surface p-4 sm:flex-row sm:items-end"
        >
          <label className="flex flex-1 flex-col gap-1 text-sm">
            <span className="font-medium text-fg-muted">노트북 이름</span>
            <input
              className={`${TOUCH_TARGET_FIELD} rounded-md border border-border px-3 text-sm`}
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="예: 회의록"
              autoFocus
              required
            />
          </label>
          <div className="flex gap-2">
            <button
              type="submit"
              disabled={creating}
              className={`${TOUCH_TARGET} rounded-md bg-accent px-4 text-sm font-medium text-accent-fg disabled:opacity-50`}
            >
              {creating ? '만드는 중…' : '만들기'}
            </button>
            <button
              type="button"
              onClick={() => setShowCreate(false)}
              className={`${TOUCH_TARGET} rounded-md border border-border px-4 text-sm font-medium text-fg-muted`}
            >
              취소
            </button>
          </div>
          {createError && <p className="text-sm text-red-600 dark:text-red-400 sm:basis-full">{createError}</p>}
        </form>
      )}

      {error && <p className="text-sm text-red-600 dark:text-red-400">{error}</p>}
      {!notebooks && !error && <p className="text-sm text-fg-subtle">불러오는 중…</p>}
      {notebooks && notebooks.length === 0 && (
        <p className="text-sm text-fg-subtle">
          아직 노트북이 없습니다. &quot;새 노트북&quot;으로 첫 노트북을 만들어 보세요.
        </p>
      )}

      {notebooks && notebooks.length > 0 && (
        <ul className="flex flex-col gap-3">
          {notebooks.map((n) => (
            <li key={n.id} className="relative rounded-lg border border-border bg-surface p-4">
              <Link href={`/notebooks/${n.id}`} className={`font-medium break-words text-fg hover:underline ${STRETCHED_LINK}`}>
                {n.name}
              </Link>
              <div className="mt-1 text-xs text-fg-subtle">
                녹음 {n._count.recordings}개 · {new Date(n.createdAt).toLocaleDateString('ko-KR')}
              </div>
            </li>
          ))}
        </ul>
      )}
    </main>
  )
}
