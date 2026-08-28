'use client'

/**
 * /collections — 스마트 컬렉션 목록. task-004 developer 담당.
 */
import Link from 'next/link'
import { useEffect, useState } from 'react'
import { STRETCHED_LINK } from '@/components/nav/stretchedLink'
import { TOUCH_TARGET } from '@/components/nav/touchTarget'

interface CollectionListItem {
  id: string
  name: string
  createdAt: string
}

export default function CollectionsPage() {
  const [collections, setCollections] = useState<CollectionListItem[] | null>(null)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    let cancelled = false
    async function load() {
      try {
        const res = await fetch('/api/collections', { cache: 'no-store' })
        const data = (await res.json().catch(() => ({}))) as { ok?: boolean; collections?: CollectionListItem[]; error?: string }
        if (cancelled) return
        if (!res.ok || !data.ok || !data.collections) {
          setError(data.error || '목록을 불러오지 못했습니다')
          return
        }
        setCollections(data.collections)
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
    <main className="mx-auto flex w-full max-w-2xl flex-1 flex-col gap-6 px-4 py-6 sm:py-10">
      <div className="flex items-center justify-between">
        <h1 className="text-xl font-semibold text-fg">스마트 컬렉션</h1>
        <Link href="/collections/new" className={`${TOUCH_TARGET} shrink-0 rounded-md bg-accent px-4 text-sm font-medium text-accent-fg`}>
          새 컬렉션
        </Link>
      </div>

      {error && <p className="text-sm text-red-600 dark:text-red-400">{error}</p>}
      {!collections && !error && <p className="text-sm text-fg-subtle">불러오는 중…</p>}
      {collections && collections.length === 0 && <p className="text-sm text-fg-subtle">아직 컬렉션이 없습니다.</p>}

      {collections && collections.length > 0 && (
        <ul className="flex flex-col gap-3">
          {collections.map((c) => (
            <li key={c.id} className="relative rounded-lg border border-border bg-surface p-4">
              <Link href={`/collections/${c.id}`} className={`font-medium break-words text-fg hover:underline ${STRETCHED_LINK}`}>
                {c.name}
              </Link>
            </li>
          ))}
        </ul>
      )}
    </main>
  )
}
