'use client'

/**
 * /search — 하이브리드(단어+의미) 통합 검색 화면. task-004 developer 담당,
 * task-029에서 `/api/search`의 하이브리드 전환에 맞춰 상태줄·강등 안내·의미매치 배지를 추가했다.
 *
 * 응답의 `mode`는 **전체 유효 검색 모드**(`hybrid|semantic|keyword`)이고, 옛 `mode`가 갖던
 * "FULLTEXT였나 LIKE였나"는 `keywordMode`로 옮겨졌다(task-029 §4-3).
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
  /** task-029 — 어느 레그에 걸렸는지. 옛 응답에는 없으므로 optional로 읽는다. */
  matchedBy?: ('keyword' | 'semantic')[]
  semanticScore?: number | null
}

interface Degraded {
  reason: string
  message: string
  /**
   * 이 강등을 화면에 띄울지 여부 — **판정은 라우트가 내린다**(Leader 판정 L-1). 여기서 reason
   * 문자열 목록을 들고 걸러내면 나중에 reason이 추가될 때 조용히 어긋나므로, 화면은 이 불리언
   * 하나만 본다. `true`는 재시도하면 해소되는 일시적 장애(타임아웃·서버오류·서킷오픈)이고,
   * `false`는 사용자가 취할 행동이 없는 영구적 구성 상태(미설정·색인 대상 아님)다.
   */
  transient?: boolean
}

/** 상태줄 문구 — `mode`(유효 모드) + `keywordMode`(FULLTEXT/LIKE 진단) 조합. */
function modeLabel(mode: string | null, keywordMode: string | null): string | null {
  if (mode === 'hybrid') return '하이브리드 검색(단어+의미)'
  if (mode === 'semantic') return '의미 검색'
  if (mode === 'keyword') return keywordMode === 'fulltext' ? '키워드 검색(FULLTEXT)' : '키워드 검색(LIKE)'
  return null
}

export default function SearchPage() {
  const [q, setQ] = useState('')
  const [results, setResults] = useState<SearchResult[] | null>(null)
  const [mode, setMode] = useState<string | null>(null)
  const [keywordMode, setKeywordMode] = useState<string | null>(null)
  const [degraded, setDegraded] = useState<Degraded | null>(null)
  const [approximate, setApproximate] = useState(false)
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
        keywordMode?: string | null
        degraded?: Degraded | null
        approximate?: boolean
        results?: SearchResult[]
        error?: string
      }
      if (!res.ok || !data.ok || !data.results) {
        setError(data.error || '검색에 실패했습니다')
        return
      }
      setResults(data.results)
      setMode(data.mode ?? null)
      setKeywordMode(data.keywordMode ?? null)
      setDegraded(data.degraded ?? null)
      setApproximate(data.approximate === true)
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
          {results.length}건 · {modeLabel(mode, keywordMode)}
        </p>
      )}
      {/* 의미검색은 무관한 질의에도 결과를 낸다(task-029 §8 실측) — 점수 임계치로는 원리적으로
          못 거르므로 조용히 자르는 대신 근사 결과임을 정직하게 알린다(L-5). */}
      {approximate && (
        <p className="rounded-md border border-border bg-surface-muted px-3 py-2 text-xs text-fg-muted">
          정확히 일치하는 결과가 없어 뜻이 비슷한 결과를 보여드립니다.
        </p>
      )}
      {/* 강등은 오류가 아니다 — 결과는 정상적으로 나왔고 의미검색만 빠졌음을 알린다.
          `transient`인 강등만 띄운다(L-1). tinted 배경(`surface-muted`) 위에서는 `fg-subtle`이
          4.35:1로 AA 미달이라 `fg-muted`를 쓴다. */}
      {degraded?.transient && (
        <p className="rounded-md border border-border bg-surface-muted px-3 py-2 text-xs text-fg-muted">
          {degraded.message}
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
                {/* 단어가 하나도 안 걸렸는데 나온 항목 — "왜 이게 나왔지"를 사용자가 알 수 있어야 한다.
                    단, `approximate`(전부 의미 매치)일 때는 배지가 모든 항목에 붙어 정보가 0이 되고
                    시각적 소음만 남으므로 위 안내 한 줄로 대신한다(L-5). 배지는 "일부만 의미로
                    걸렸을 때" 그 항목을 구별해주는 용도다. */}
                {!approximate && r.matchedBy?.includes('semantic') && !r.matchedBy.includes('keyword') && (
                  <span
                    title="검색어와 뜻이 비슷해서 찾은 결과입니다"
                    className="rounded-full bg-surface-muted px-2 py-0.5 text-xs text-fg-muted"
                  >
                    의미
                  </span>
                )}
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
