'use client'

import Link from 'next/link'
import { useEffect, useState } from 'react'
import BackLink from '@/components/nav/BackLink'
import { TOUCH_TARGET, TOUCH_TARGET_FIELD } from '@/components/nav/touchTarget'

interface NotebookRecording {
  id: string
  title: string
  status: string
  createdAt: string
}

interface NotebookDetailData {
  id: string
  name: string
  recordings: NotebookRecording[]
}

export default function NotebookDetail({ id }: { id: string }) {
  const [notebook, setNotebook] = useState<NotebookDetailData | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [name, setName] = useState('')
  const [saving, setSaving] = useState(false)
  const [deleted, setDeleted] = useState(false)

  useEffect(() => {
    let cancelled = false
    async function load() {
      try {
        const res = await fetch(`/api/notebooks/${id}`, { cache: 'no-store' })
        const data = (await res.json().catch(() => ({}))) as { ok?: boolean; notebook?: NotebookDetailData; error?: string }
        if (cancelled) return
        if (!res.ok || !data.ok || !data.notebook) {
          setError(data.error || '노트북을 불러오지 못했습니다')
          return
        }
        setNotebook(data.notebook)
        setName(data.notebook.name)
      } catch {
        if (!cancelled) setError('불러오는 중 오류가 발생했습니다')
      }
    }
    void load()
    return () => {
      cancelled = true
    }
  }, [id])

  async function rename() {
    const trimmed = name.trim()
    if (!trimmed || !notebook) return
    setSaving(true)
    setError(null)
    try {
      const res = await fetch(`/api/notebooks/${id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: trimmed }),
      })
      const data = (await res.json().catch(() => ({}))) as { ok?: boolean; notebook?: NotebookDetailData; error?: string }
      if (!res.ok || !data.ok || !data.notebook) {
        setError(data.error || '이름 변경에 실패했습니다')
        return
      }
      setNotebook((prev) => (prev ? { ...prev, name: data.notebook!.name } : prev))
    } catch {
      setError('이름 변경 중 오류가 발생했습니다')
    } finally {
      setSaving(false)
    }
  }

  async function remove() {
    if (!confirm('이 노트북을 삭제하시겠습니까? 소속 녹음은 삭제되지 않고 노트북 지정만 해제됩니다.')) return
    setSaving(true)
    setError(null)
    try {
      const res = await fetch(`/api/notebooks/${id}`, { method: 'DELETE' })
      const data = (await res.json().catch(() => ({}))) as { ok?: boolean; error?: string }
      if (!res.ok || !data.ok) {
        setError(data.error || '삭제에 실패했습니다')
        return
      }
      setDeleted(true)
    } catch {
      setError('삭제 중 오류가 발생했습니다')
    } finally {
      setSaving(false)
    }
  }

  if (deleted) {
    return (
      <main className="mx-auto flex w-full max-w-2xl flex-1 flex-col gap-4 px-4 py-6 sm:py-10">
        <p className="text-sm text-fg-muted">노트북이 삭제되었습니다.</p>
        <BackLink href="/notebooks" label="노트북 목록" />
      </main>
    )
  }

  return (
    <main className="mx-auto flex w-full max-w-2xl flex-1 flex-col gap-6 px-4 py-6 sm:py-10">
      <div className="flex flex-col gap-1">
        <BackLink href="/notebooks" label="노트북 목록" />
        <h1 className="text-xl font-semibold text-fg">노트북</h1>
      </div>

      {error && <p className="text-sm text-red-600 dark:text-red-400">{error}</p>}
      {!notebook && !error && <p className="text-sm text-fg-subtle">불러오는 중…</p>}

      {notebook && (
        <>
          <div className="flex flex-col gap-3 rounded-lg border border-border bg-surface p-5">
            <label className="flex flex-col gap-1 text-sm">
              <span className="font-medium text-fg-muted">이름</span>
              <input
                className={`${TOUCH_TARGET_FIELD} rounded-md border border-border px-3 text-sm`}
                value={name}
                onChange={(e) => setName(e.target.value)}
              />
            </label>
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                disabled={saving || name.trim() === notebook.name}
                onClick={rename}
                className={`${TOUCH_TARGET} rounded-md bg-accent px-4 text-sm font-medium text-accent-fg disabled:opacity-50`}
              >
                이름 저장
              </button>
              <button
                type="button"
                disabled={saving}
                onClick={remove}
                className={`${TOUCH_TARGET} rounded-md border border-red-300 dark:border-red-700 px-4 text-sm font-medium text-red-600 dark:text-red-400 disabled:opacity-50`}
              >
                노트북 삭제
              </button>
            </div>
          </div>

          <div className="flex flex-col gap-3">
            <h2 className="text-sm font-semibold text-fg">소속 녹음 ({notebook.recordings.length})</h2>
            {notebook.recordings.length === 0 && <p className="text-sm text-fg-subtle">아직 이 노트북에 속한 녹음이 없습니다.</p>}
            <ul className="flex flex-col gap-2">
              {notebook.recordings.map((r) => (
                <li key={r.id} className="rounded-lg border border-border bg-surface p-3">
                  <Link href={`/recordings/${r.id}`} className={`${TOUCH_TARGET} font-medium break-words text-fg hover:underline`}>
                    {r.title}
                  </Link>
                  <span className="ml-2 rounded-full bg-surface-muted px-2 py-0.5 text-xs text-fg-muted">{r.status}</span>
                </li>
              ))}
            </ul>
          </div>
        </>
      )}
    </main>
  )
}
