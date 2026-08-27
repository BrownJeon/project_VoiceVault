'use client'

/**
 * /knowledge — KnowledgeSource 목록. task-006 developer 담당.
 */
import Link from 'next/link'
import { useEffect, useState } from 'react'
import SourceTypeBadge from '@/components/knowledge/SourceTypeBadge'

interface TagItem {
  id: string
  name: string
  namespace: string | null
}

interface KnowledgeListItem {
  id: string
  title: string
  sourceType: string
  originRef: string | null
  createdAt: string
  notebook: { id: string; name: string } | null
  tags: TagItem[]
}

export default function KnowledgePage() {
  const [items, setItems] = useState<KnowledgeListItem[] | null>(null)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    let cancelled = false
    async function load() {
      try {
        const res = await fetch('/api/knowledge-sources', { cache: 'no-store' })
        const data = (await res.json().catch(() => ({}))) as {
          ok?: boolean
          knowledgeSources?: KnowledgeListItem[]
          error?: string
        }
        if (cancelled) return
        if (!res.ok || !data.ok || !data.knowledgeSources) {
          setError(data.error || '목록을 불러오지 못했습니다')
          return
        }
        setItems(data.knowledgeSources)
      } catch {
        if (!cancelled) setError('불러오는 중 오류가 발생했습니다')
      }
    }
    void load()
    return () => {
      cancelled = true
    }
  }, [])

  return (
    <main className="mx-auto flex w-full max-w-2xl flex-1 flex-col gap-6 px-4 py-10">
      <div className="flex items-center justify-between">
        <h1 className="text-xl font-semibold text-neutral-900">지식</h1>
        <Link href="/knowledge/new" className="rounded-md bg-neutral-900 px-4 py-2 text-sm font-medium text-white">
          새 지식 추가
        </Link>
      </div>

      {error && <p className="text-sm text-red-600">{error}</p>}
      {!items && !error && <p className="text-sm text-neutral-500">불러오는 중…</p>}
      {items && items.length === 0 && <p className="text-sm text-neutral-500">아직 추가된 지식이 없습니다.</p>}

      {items && items.length > 0 && (
        <ul className="flex flex-col gap-3">
          {items.map((item) => (
            <li key={item.id} className="rounded-lg border border-neutral-200 bg-white p-4">
              <div className="flex items-start justify-between gap-3">
                <Link href={`/knowledge/${item.id}`} className="font-medium text-neutral-900 hover:underline">
                  {item.title}
                </Link>
                <SourceTypeBadge sourceType={item.sourceType} originRef={item.originRef} />
              </div>
              <div className="mt-2 flex flex-wrap items-center gap-2 text-xs text-neutral-500">
                {item.notebook && <span>📁 {item.notebook.name}</span>}
                {item.tags.map((t) => (
                  <span key={t.id} className="rounded-full bg-neutral-100 px-2 py-0.5">
                    #{t.name}
                  </span>
                ))}
                <span>{new Date(item.createdAt).toLocaleDateString('ko-KR')}</span>
              </div>
            </li>
          ))}
        </ul>
      )}
    </main>
  )
}
