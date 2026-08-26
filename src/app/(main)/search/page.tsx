'use client'

/**
 * /search — FULLTEXT+LIKE 통합 검색 화면. task-004 developer 담당.
 */
import Link from 'next/link'
import { useState } from 'react'
import type { FormEvent } from 'react'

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
    <main className="mx-auto flex w-full max-w-2xl flex-1 flex-col gap-6 px-4 py-10">
      <h1 className="text-xl font-semibold text-neutral-900">검색</h1>

      <form onSubmit={handleSubmit} className="flex gap-2">
        <input
          className="flex-1 rounded-md border border-neutral-300 px-3 py-2 text-sm"
          value={q}
          onChange={(e) => setQ(e.target.value)}
          placeholder="제목·주제·목적·이슈·전사 내용에서 검색"
        />
        <button
          type="submit"
          disabled={loading || !q.trim()}
          className="rounded-md bg-neutral-900 px-4 py-2 text-sm font-medium text-white disabled:opacity-50"
        >
          {loading ? '검색 중…' : '검색'}
        </button>
      </form>

      {error && <p className="text-sm text-red-600">{error}</p>}
      {mode && results && (
        <p className="text-xs text-neutral-500">
          {results.length}건 · {mode === 'fulltext' ? 'FULLTEXT 검색' : 'LIKE 검색(짧은 검색어 또는 FULLTEXT 결과 없음)'}
        </p>
      )}
      {results && results.length === 0 && !error && <p className="text-sm text-neutral-500">결과가 없습니다.</p>}

      {results && results.length > 0 && (
        <ul className="flex flex-col gap-3">
          {results.map((r) => (
            <li key={r.recordingId} className="rounded-lg border border-neutral-200 bg-white p-4">
              <div className="flex items-center gap-2">
                <Link href={`/recordings/${r.recordingId}`} className="font-medium text-neutral-900 hover:underline">
                  {r.title}
                </Link>
                <span className="rounded-full bg-neutral-100 px-2 py-0.5 text-xs text-neutral-500">{r.status}</span>
                {r.notebook && <span className="text-xs text-neutral-500">{r.notebook.name}</span>}
              </div>
              {r.snippet && <p className="mt-1 text-sm text-neutral-600">{r.snippet}</p>}
            </li>
          ))}
        </ul>
      )}
    </main>
  )
}
