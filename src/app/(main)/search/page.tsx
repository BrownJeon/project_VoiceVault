'use client'

/**
 * /search — FULLTEXT+LIKE 통합 검색 화면. task-004 developer 담당.
 */
import Link from 'next/link'
import { useState } from 'react'
import type { FormEvent } from 'react'
import { TOUCH_TARGET, TOUCH_TARGET_FIELD } from '@/components/nav/touchTarget'

interface SearchResult {
  recordingId: string
  title: string
  status: string
  createdAt: string
  notebook: { id: string; name: string } | null
  score: number
  snippet: string | null
}

export default function SearchPage() {
  const [q, setQ] = useState('')
  const [results, setResults] = useState<SearchResult[] | null>(null)
  const [mode, setMode] = useState<string | null>(null)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)

  async function handleSubmit(e: FormEvent) {
    e.preventDefault()
    const query = q.trim()
    if (!query) return

    setLoading(true)
    setError(null)
    try {
      const res = await fetch(`/api/search?q=${encodeURIComponent(query)}`, { cache: 'no-store' })
      const data = (await res.json().catch(() => ({}))) as {
        ok?: boolean
        mode?: string | null
        results?: SearchResult[]
        error?: string
      }
      if (!res.ok || !data.ok || !data.results) {
        setError(data.error || '검색에 실패했습니다')
        return
      }
      setResults(data.results)
      setMode(data.mode ?? null)
    } catch {
      setError('검색 중 오류가 발생했습니다')
    } finally {
      setLoading(false)
    }
  }

  return (
    <main className="mx-auto flex w-full max-w-2xl flex-1 flex-col gap-6 px-4 py-6 sm:py-10">
      <h1 className="text-xl font-semibold text-fg">검색</h1>

      <form onSubmit={handleSubmit} className="flex gap-2">
        <input
          className={`${TOUCH_TARGET_FIELD} min-w-0 flex-1 rounded-md border border-border px-3 text-sm`}
          value={q}
          onChange={(e) => setQ(e.target.value)}
          placeholder="제목·주제·목적·이슈·전사 내용에서 검색"
        />
        <button
          type="submit"
          disabled={loading || !q.trim()}
          className={`${TOUCH_TARGET} shrink-0 rounded-md bg-accent px-4 text-sm font-medium text-accent-fg disabled:opacity-50`}
        >
          {loading ? '검색 중…' : '검색'}
        </button>
      </form>

      {error && <p className="text-sm text-red-600 dark:text-red-400">{error}</p>}
      {mode && results && (
        <p className="text-xs text-fg-subtle">
          {results.length}건 · {mode === 'fulltext' ? 'FULLTEXT 검색' : 'LIKE 검색(짧은 검색어 또는 FULLTEXT 결과 없음)'}
        </p>
      )}
      {results && results.length === 0 && !error && <p className="text-sm text-fg-subtle">결과가 없습니다.</p>}

      {results && results.length > 0 && (
        <ul className="flex flex-col gap-3">
          {results.map((r) => (
            <li key={r.recordingId} className="rounded-lg border border-border bg-surface p-4">
              <div className="flex flex-wrap items-center gap-2">
                <Link href={`/recordings/${r.recordingId}`} className="min-h-11 inline-flex items-center font-medium break-words text-fg hover:underline">
                  {r.title}
                </Link>
                <span className="rounded-full bg-surface-muted px-2 py-0.5 text-xs text-fg-muted">{r.status}</span>
                {r.notebook && <span className="text-xs text-fg-subtle">{r.notebook.name}</span>}
              </div>
              {r.snippet && <p className="mt-1 text-sm break-words text-fg-muted">{r.snippet}</p>}
            </li>
          ))}
        </ul>
      )}
    </main>
  )
}
