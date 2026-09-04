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
import { TOUCH_TARGET } from '@/components/nav/touchTarget'

interface ThreadListItem {
  id: string
  title: string | null
  createdAt: string
  updatedAt: string
  /** `status`는 task-032 이후에만 내려온다(옛 응답·픽스처에는 없다) — 없으면 완료로 읽는다.
   *  스키마 기본값이 `DONE`인 것과 같은 취급이다. */
  lastMessage: { content: string; role: string; createdAt: string; status?: string } | null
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
    // task-023 B-5 정책 예외(의도) — `admin/keys`의 403 화면과 같은 이유로 `BackLink`가 없다.
    // 최상위 화면이라 돌아갈 목록이 없고, 복귀 수단은 sticky 상단 바다.
    return (
      <main className="mx-auto flex w-full max-w-2xl flex-1 flex-col gap-4 px-4 py-6 sm:py-10">
        <h1 className="text-xl font-semibold text-fg">Ask</h1>
        <p className="text-sm text-fg-subtle">Ask Q&A는 OWNER 계정 전용 기능입니다.</p>
      </main>
    )
  }

  return (
    <main className="mx-auto flex w-full max-w-2xl flex-1 flex-col gap-6 px-4 py-6 sm:py-10">
      <div className="flex items-center justify-between">
        <h1 className="text-xl font-semibold text-fg">Ask</h1>
        <button
          type="button"
          onClick={handleCreate}
          disabled={creating}
          className={`${TOUCH_TARGET} shrink-0 rounded-md bg-accent px-4 text-sm font-medium text-accent-fg disabled:opacity-50`}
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
              {/* 제목·미리보기·시각이 쌓여 실제 높이는 이미 44px를 넘지만, 터치 대상 정책이
                  내용에 의존하지 않고 정적으로 검증되도록 최소 높이를 명시한다(시각적 변화 없음). */}
              <Link href={`/ask/${t.id}`} className="block min-h-11 min-w-0 flex-1">
                <p className="font-medium break-words text-fg">{t.title || '(제목 없음)'}</p>
                {t.lastMessage && (
                  // 답변이 백그라운드로 돌면서(task-032) 마지막 메시지가 `content:''`인 진행
                  // 중/실패 행일 수 있다 — 그대로 그리면 미리보기가 빈 줄이 되므로 상태 문구로
                  // 대체한다(실패 사유 원문은 대화 안에서 보여준다).
                  <p className="mt-1 line-clamp-2 text-sm text-fg-muted">
                    {t.lastMessage.status === 'RUNNING'
                      ? '답변 생성 중…'
                      : t.lastMessage.status === 'FAILED'
                        ? '답변 생성 실패'
                        : t.lastMessage.content}
                  </p>
                )}
                <p className="mt-2 text-xs text-fg-subtle">{new Date(t.updatedAt).toLocaleString('ko-KR')}</p>
              </Link>
              <button
                type="button"
                onClick={() => handleDelete(t.id)}
                disabled={deletingId === t.id}
                aria-label={`${t.title || '제목 없음'} 대화 삭제`}
                className={`${TOUCH_TARGET} shrink-0 rounded-md border border-border px-3 text-xs text-fg-muted transition hover:border-red-300 dark:hover:border-red-700 hover:text-red-600 dark:hover:text-red-400 disabled:opacity-50`}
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
