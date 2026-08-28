'use client'

/**
 * /knowledge — KnowledgeSource 목록. task-006 developer 담당.
 */
import Link from 'next/link'
import { useEffect, useState } from 'react'
import SourceTypeBadge from '@/components/knowledge/SourceTypeBadge'
import { RAISED, STRETCHED_LINK } from '@/components/nav/stretchedLink'
import { TOUCH_TARGET } from '@/components/nav/touchTarget'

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
    <main className="mx-auto flex w-full max-w-2xl flex-1 flex-col gap-6 px-4 py-6 sm:py-10">
      <div className="flex items-center justify-between">
        <h1 className="text-xl font-semibold text-fg">지식</h1>
        <Link href="/knowledge/new" className={`${TOUCH_TARGET} shrink-0 rounded-md bg-accent px-4 text-sm font-medium text-accent-fg`}>
          새 지식 추가
        </Link>
      </div>

      {error && <p className="text-sm text-red-600 dark:text-red-400">{error}</p>}
      {!items && !error && <p className="text-sm text-fg-subtle">불러오는 중…</p>}
      {items && items.length === 0 && <p className="text-sm text-fg-subtle">아직 추가된 지식이 없습니다.</p>}

      {items && items.length > 0 && (
        <ul className="flex flex-col gap-3">
          {items.map((item) => (
            <li key={item.id} className="relative rounded-lg border border-border bg-surface p-4">
              <div className="flex items-start justify-between gap-3">
                <Link href={`/knowledge/${item.id}`} className={`min-w-0 font-medium break-words text-fg hover:underline ${STRETCHED_LINK}`}>
                  {item.title}
                </Link>
                {/* URL 소스일 때 배지 안에 외부 링크(<a>)가 들어 있다 — 오버레이 위로 올려야 눌린다. */}
                <span className={`${RAISED} shrink-0`}>
                  <SourceTypeBadge sourceType={item.sourceType} originRef={item.originRef} />
                </span>
              </div>
              <div className="mt-2 flex flex-wrap items-center gap-2 text-xs text-fg-subtle">
                {item.notebook && <span>📁 {item.notebook.name}</span>}
                {/* 배지가 자기 배경을 깔므로 부모 div의 fg-subtle 상속을 끊는다(라이트 4.35:1).
                    형제인 노트북명·날짜는 카드의 surface 위라 fg-subtle 그대로 통과한다. */}
                {item.tags.map((t) => (
                  <span key={t.id} className="rounded-full bg-surface-muted px-2 py-0.5 text-fg-muted">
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
