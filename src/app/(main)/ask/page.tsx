'use client'

/**
 * /ask — QaThread 목록. task-008 developer 담당. "새 대화" 클릭 시 즉시
 * `POST /api/ask/threads`로 빈 스레드를 만들고 `/ask/[threadId]`로 이동한다(search/knowledge
 * 페이지의 목록+상세 분리 패턴과 동일).
 *
 * `GET /api/ask/threads`가 403을 반환하면(OWNER 전용, `threads/route.ts` 상단 주석 참고)
 * 목록 대신 안내 문구만 보여준다 — MEMBER 계정이 실수로 이 경로에 들어와도 깨진 화면
 * 대신 명확한 이유를 보게 한다.
 *
 * task-015 IMP-006 — 스레드 삭제 UI. `DELETE /api/ask/threads/[threadId]`는 이미 있었으나
 * 화면에 호출 수단이 없었다. 소유권 검증(threadId → thread.userId === session.user.id)과
 * OWNER 게이트는 전적으로 서버가 강제한다 — 이 버튼은 그 API의 호출 수단일 뿐이다.
 */
import Link from 'next/link'
import { useEffect, useState } from 'react'
import { useRouter } from 'next/navigation'

interface ThreadListItem {
  id: string
  title: string | null
  createdAt: string
  updatedAt: string
  lastMessage: { content: string; role: string; createdAt: string } | null
}

export default function AskPage() {
  const router = useRouter()
  const [items, setItems] = useState<ThreadListItem[] | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [forbidden, setForbidden] = useState(false)
  const [creating, setCreating] = useState(false)
  const [deletingId, setDeletingId] = useState<string | null>(null)

  useEffect(() => {
    let cancelled = false
    async function load() {
      try {
        const res = await fetch('/api/ask/threads', { cache: 'no-store' })
        const data = (await res.json().catch(() => ({}))) as { ok?: boolean; threads?: ThreadListItem[]; error?: string }
        if (cancelled) return
        if (res.status === 403) {
          setForbidden(true)
          return
        }
        if (!res.ok || !data.ok || !data.threads) {
          setError(data.error || '목록을 불러오지 못했습니다')
          return
        }
        setItems(data.threads)
      } catch {
        if (!cancelled) setError('불러오는 중 오류가 발생했습니다')
      }
    }
    void load()
    return () => {
      cancelled = true
    }
  }, [])

  async function handleCreate() {
    setCreating(true)
    try {
      const res = await fetch('/api/ask/threads', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' })
      const data = (await res.json().catch(() => ({}))) as { ok?: boolean; thread?: { id: string }; error?: string }
      if (!res.ok || !data.ok || !data.thread) {
        setError(data.error || '새 대화를 만들지 못했습니다')
        return
      }
      router.push(`/ask/${data.thread.id}`)
    } catch {
      setError('새 대화를 만드는 중 오류가 발생했습니다')
    } finally {
      setCreating(false)
    }
  }

  async function handleDelete(id: string) {
    if (!window.confirm('이 대화를 삭제하시겠습니까? 주고받은 메시지가 모두 함께 삭제되며 되돌릴 수 없습니다.')) return
    setDeletingId(id)
    setError(null)
    try {
      const res = await fetch(`/api/ask/threads/${id}`, { method: 'DELETE' })
      const data = (await res.json().catch(() => ({}))) as { ok?: boolean; error?: string }
      if (!res.ok || !data.ok) {
        setError(data.error || '삭제에 실패했습니다')
        return
      }
      // 목록 전체를 다시 불러오지 않고 로컬 state에서만 제거한다(다른 목록 화면과 동일 패턴).
      setItems((prev) => prev?.filter((t) => t.id !== id) ?? prev)
    } catch {
      setError('삭제 중 오류가 발생했습니다')
    } finally {
      setDeletingId(null)
    }
  }

  if (forbidden) {
    return (
      <main className="mx-auto flex w-full max-w-2xl flex-1 flex-col gap-4 px-4 py-10">
        <h1 className="text-xl font-semibold text-fg">Ask</h1>
        <p className="text-sm text-fg-subtle">Ask Q&A는 OWNER 계정 전용 기능입니다.</p>
      </main>
    )
  }

  return (
    <main className="mx-auto flex w-full max-w-2xl flex-1 flex-col gap-6 px-4 py-10">
      <div className="flex items-center justify-between">
        <h1 className="text-xl font-semibold text-fg">Ask</h1>
        <button
          type="button"
          onClick={handleCreate}
          disabled={creating}
          className="rounded-md bg-accent px-4 py-2 text-sm font-medium text-accent-fg disabled:opacity-50"
        >
          {creating ? '만드는 중…' : '새 대화'}
        </button>
      </div>

      {error && <p className="text-sm text-red-600 dark:text-red-400">{error}</p>}
      {!items && !error && <p className="text-sm text-fg-subtle">불러오는 중…</p>}
      {items && items.length === 0 && <p className="text-sm text-fg-subtle">아직 대화가 없습니다. &quot;새 대화&quot;로 시작해 보세요.</p>}

      {items && items.length > 0 && (
        <ul className="flex flex-col gap-3">
          {items.map((t) => (
            <li
              key={t.id}
              className="flex items-start gap-3 rounded-lg border border-border bg-surface p-4 hover:border-border"
            >
              {/* 삭제 버튼은 Link 밖에 둔다 — anchor 안에 button을 중첩하면 유효하지 않은 마크업이고
                  클릭이 링크 이동과 경합한다. */}
              <Link href={`/ask/${t.id}`} className="min-w-0 flex-1">
                <p className="font-medium text-fg">{t.title || '(제목 없음)'}</p>
                {t.lastMessage && <p className="mt-1 line-clamp-2 text-sm text-fg-muted">{t.lastMessage.content}</p>}
                <p className="mt-2 text-xs text-fg-subtle">{new Date(t.updatedAt).toLocaleString('ko-KR')}</p>
              </Link>
              <button
                type="button"
                onClick={() => handleDelete(t.id)}
                disabled={deletingId === t.id}
                aria-label={`${t.title || '제목 없음'} 대화 삭제`}
                className="shrink-0 rounded-md border border-border px-2.5 py-1 text-xs text-fg-muted transition hover:border-red-300 dark:hover:border-red-700 hover:text-red-600 dark:hover:text-red-400 disabled:opacity-50"
              >
                {deletingId === t.id ? '삭제 중…' : '삭제'}
              </button>
            </li>
          ))}
        </ul>
      )}
    </main>
  )
}
