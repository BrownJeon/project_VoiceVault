'use client'

/**
 * /templates — 템플릿 목록(시스템 6종 + 본인 정의). task-003 developer 담당.
 */
import Link from 'next/link'
import { useEffect, useState } from 'react'
import { STRETCHED_LINK } from '@/components/nav/stretchedLink'
import { TOUCH_TARGET } from '@/components/nav/touchTarget'

interface TemplateListItem {
  id: string
  name: string
  category: string
  description: string | null
  isSystem: boolean
  createdAt: string
}

export default function TemplatesPage() {
  const [templates, setTemplates] = useState<TemplateListItem[] | null>(null)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    let cancelled = false
    async function load() {
      try {
        const res = await fetch('/api/templates', { cache: 'no-store' })
        const data = (await res.json().catch(() => ({}))) as { ok?: boolean; templates?: TemplateListItem[]; error?: string }
        if (cancelled) return
        if (!res.ok || !data.ok || !data.templates) {
          setError(data.error || '템플릿 목록을 불러오지 못했습니다')
          return
        }
        setTemplates(data.templates)
      } catch {
        if (!cancelled) setError('템플릿 목록을 불러오는 중 오류가 발생했습니다')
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
        <h1 className="text-xl font-semibold text-fg">템플릿</h1>
        <Link
          href="/templates/new"
          className={`${TOUCH_TARGET} shrink-0 rounded-md bg-accent px-4 text-sm font-medium text-accent-fg`}
        >
          새 템플릿
        </Link>
      </div>

      {error && <p className="text-sm text-red-600 dark:text-red-400">{error}</p>}
      {!templates && !error && <p className="text-sm text-fg-subtle">불러오는 중…</p>}
      {templates && templates.length === 0 && (
        <p className="text-sm text-fg-subtle">
          아직 템플릿이 없습니다. &quot;새 템플릿&quot;으로 첫 템플릿을 만들어 보세요.
        </p>
      )}

      {templates && templates.length > 0 && (
        <ul className="flex flex-col gap-3">
          {templates.map((t) => (
            <li key={t.id} className="relative rounded-lg border border-border bg-surface p-4">
              <div className="flex flex-wrap items-center gap-2">
                <Link href={`/templates/${t.id}`} className={`min-w-0 font-medium break-words text-fg hover:underline ${STRETCHED_LINK}`}>
                  {t.name}
                </Link>
                <span className="rounded-full bg-surface-muted px-2 py-0.5 text-xs text-fg-muted">{t.category}</span>
                {t.isSystem && (
                  <span className="rounded-full bg-blue-50 dark:bg-blue-950 px-2 py-0.5 text-xs text-blue-600 dark:text-blue-400">시스템</span>
                )}
              </div>
              {t.description && <p className="mt-1 text-sm text-fg-subtle">{t.description}</p>}
            </li>
          ))}
        </ul>
      )}
    </main>
  )
}
