'use client'

/**
 * `/ask/[threadId]`의 실제 채팅 UI(task-008). 메시지 전송은
 * `POST /api/ask/threads/[threadId]/messages`(scope 포함) 한 번으로 사용자 메시지 저장
 * +LLM 응답 생성까지 끝난다 — 폴링이 필요 없는 동기 요청이다. (task-022에서 `analyze`
 * 라우트는 비동기로 옮겨갔다 — 이 경로는 프롬프트가 검색 결과 몇 청크로 짧아 그대로 뒀고,
 * 실측치는 없다.)
 *
 * 인용 chip: RECORDING 출처는 `/recordings/{sourceId}#t-{floor(startSec)}`로 이동한다
 * (`TranscriptViewer.tsx`의 `id="t-<floor(startSec)>"`와 정확히 맞물림). KNOWLEDGE 출처는
 * 아직 개별 상세 페이지가 없어(`/knowledge` 목록만 존재, Phase 5/6 범위) `/knowledge`
 * 목록으로 이동한다 — developer 판단(task-008 진행 기록에 근거 기록).
 */
import Link from 'next/link'
import { useEffect, useRef, useState } from 'react'
import type { FormEvent } from 'react'
import BackLink from '@/components/nav/BackLink'
import { TOUCH_TARGET, TOUCH_TARGET_FIELD } from '@/components/nav/touchTarget'

interface Citation {
  sourceType: 'RECORDING' | 'KNOWLEDGE'
  sourceId: string
  title: string
  snippet: string
  startSec?: number
  endSec?: number
}

interface MessageItem {
  id: string
  role: 'USER' | 'ASSISTANT'
  content: string
  citations: Citation[] | null
  createdAt: string
}

interface ThreadData {
  id: string
  title: string | null
}

interface NotebookOption {
  id: string
  name: string
}

type ScopeChoice = { type: 'ALL' } | { type: 'NOTEBOOK'; id: string }

function formatMMSS(sec: number): string {
  const total = Math.max(0, Math.floor(sec))
  const m = Math.floor(total / 60)
  const s = total % 60
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`
}

function CitationChip({ citation }: { citation: Citation }) {
  if (citation.sourceType === 'RECORDING') {
    const hash = citation.startSec != null ? `#t-${Math.floor(citation.startSec)}` : ''
    const range = citation.startSec != null && citation.endSec != null ? ` ${formatMMSS(citation.startSec)}~${formatMMSS(citation.endSec)}` : ''
    return (
      <Link
        href={`/recordings/${citation.sourceId}${hash}`}
        className={`${TOUCH_TARGET} max-w-full gap-1 break-all rounded-full bg-surface-muted px-3 text-xs text-fg-muted hover:bg-surface-hover`}
        title={citation.snippet}
      >
        🎙 {citation.title}
        {range}
      </Link>
    )
  }
  return (
    <Link
      href="/knowledge"
      className={`${TOUCH_TARGET} max-w-full gap-1 break-all rounded-full bg-surface-muted px-3 text-xs text-fg-muted hover:bg-surface-hover`}
      title={citation.snippet}
    >
      📄 {citation.title}
    </Link>
  )
}

export default function AskThread({ threadId }: { threadId: string }) {
  const [thread, setThread] = useState<ThreadData | null>(null)
  const [messages, setMessages] = useState<MessageItem[]>([])
  const [notebooks, setNotebooks] = useState<NotebookOption[]>([])
  const [scope, setScope] = useState<ScopeChoice>({ type: 'ALL' })
  const [input, setInput] = useState('')
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [forbidden, setForbidden] = useState(false)
  const [loadError, setLoadError] = useState<string | null>(null)
  const bottomRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    let cancelled = false
    async function load() {
      try {
        const [threadRes, notebooksRes] = await Promise.all([
          fetch(`/api/ask/threads/${threadId}`, { cache: 'no-store' }),
          fetch('/api/notebooks', { cache: 'no-store' }),
        ])
        if (cancelled) return

        if (threadRes.status === 403) {
          setForbidden(true)
          return
        }
        const threadData = (await threadRes.json().catch(() => ({}))) as {
          ok?: boolean
          thread?: ThreadData
          messages?: MessageItem[]
          error?: string
        }
        if (!threadRes.ok || !threadData.ok || !threadData.thread) {
          setLoadError(threadData.error || '대화를 불러오지 못했습니다')
          return
        }
        setThread(threadData.thread)
        setMessages(threadData.messages ?? [])

        const notebooksData = (await notebooksRes.json().catch(() => ({}))) as {
          ok?: boolean
          notebooks?: NotebookOption[]
        }
        if (notebooksRes.ok && notebooksData.ok && notebooksData.notebooks) {
          setNotebooks(notebooksData.notebooks)
        }
      } catch {
        if (!cancelled) setLoadError('대화를 불러오는 중 오류가 발생했습니다')
      }
    }
    void load()
    return () => {
      cancelled = true
    }
  }, [threadId])

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: 'smooth' })
  }, [messages])

  async function handleSubmit(e: FormEvent) {
    e.preventDefault()
    const content = input.trim()
    if (!content || loading) return

    setLoading(true)
    setError(null)
    try {
      const res = await fetch(`/api/ask/threads/${threadId}/messages`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ content, scope }),
      })
      const data = (await res.json().catch(() => ({}))) as {
        ok?: boolean
        userMessage?: MessageItem
        assistantMessage?: MessageItem
        error?: string
      }

      if (data.userMessage) {
        // 502(LLM 실패)여도 사용자 메시지는 서버에 저장돼 있으므로 화면에도 남긴다.
        setMessages((prev) => [...prev, data.userMessage as MessageItem])
        setInput('')
      }
      if (!res.ok || !data.ok) {
        setError(data.error || '응답 생성에 실패했습니다')
        return
      }
      if (data.assistantMessage) {
        setMessages((prev) => [...prev, data.assistantMessage as MessageItem])
      }
    } catch {
      setError('메시지를 보내는 중 오류가 발생했습니다')
    } finally {
      setLoading(false)
    }
  }

  if (forbidden) {
    return (
      <main className="mx-auto flex w-full max-w-2xl flex-1 flex-col gap-4 px-4 py-6 sm:py-10">
        <BackLink href="/ask" label="Ask 목록" />
        <p className="text-sm text-fg-subtle">Ask Q&A는 OWNER 계정 전용 기능입니다.</p>
      </main>
    )
  }

  if (loadError) {
    return (
      <main className="mx-auto flex w-full max-w-2xl flex-1 flex-col gap-4 px-4 py-6 sm:py-10">
        <BackLink href="/ask" label="Ask 목록" />
        <p className="text-sm text-red-600 dark:text-red-400">{loadError}</p>
      </main>
    )
  }

  return (
    <main className="mx-auto flex w-full max-w-2xl flex-1 flex-col gap-4 px-4 py-6 sm:py-10">
      <div className="flex flex-col gap-1">
        <BackLink href="/ask" label="Ask 목록" />
        <h1 className="text-xl font-semibold break-words text-fg">{thread?.title || 'Ask'}</h1>
      </div>

      <div className="flex items-center gap-2 text-xs text-fg-subtle">
        <span className="shrink-0">검색 범위</span>
        <select
          className={`${TOUCH_TARGET_FIELD} min-w-0 flex-1 rounded-md border border-border px-2 text-xs sm:flex-none`}
          value={scope.type === 'ALL' ? 'ALL' : scope.id}
          onChange={(e) => {
            const v = e.target.value
            setScope(v === 'ALL' ? { type: 'ALL' } : { type: 'NOTEBOOK', id: v })
          }}
        >
          <option value="ALL">전체</option>
          {notebooks.map((nb) => (
            <option key={nb.id} value={nb.id}>
              📁 {nb.name}
            </option>
          ))}
        </select>
      </div>

      <div className="flex flex-1 flex-col gap-4 overflow-y-auto rounded-lg border border-border bg-surface p-4">
        {messages.length === 0 && <p className="text-sm text-fg-subtle">녹음·지식에 대해 무엇이든 물어보세요.</p>}
        {messages.map((m) => (
          <div key={m.id} className={`flex flex-col gap-2 ${m.role === 'USER' ? 'items-end' : 'items-start'}`}>
            <div
              className={`max-w-[85%] break-words whitespace-pre-wrap rounded-lg px-3 py-2 text-sm ${
                m.role === 'USER' ? 'bg-accent text-accent-fg' : 'bg-surface-muted text-fg'
              }`}
            >
              {m.content}
            </div>
            {m.citations && m.citations.length > 0 && (
              <div className="flex flex-wrap gap-1">
                {m.citations.map((c, i) => (
                  <CitationChip key={`${c.sourceType}-${c.sourceId}-${i}`} citation={c} />
                ))}
              </div>
            )}
          </div>
        ))}
        <div ref={bottomRef} />
      </div>

      {error && <p className="text-sm text-red-600 dark:text-red-400">{error}</p>}

      <form onSubmit={handleSubmit} className="flex gap-2">
        <input
          className={`${TOUCH_TARGET_FIELD} min-w-0 flex-1 rounded-md border border-border px-3 py-2 text-sm`}
          value={input}
          onChange={(e) => setInput(e.target.value)}
          placeholder="질문을 입력하세요"
          disabled={loading}
        />
        <button
          type="submit"
          disabled={loading || !input.trim()}
          className={`${TOUCH_TARGET} shrink-0 rounded-md bg-accent px-4 text-sm font-medium text-accent-fg disabled:opacity-50`}
        >
          {loading ? '응답 생성 중…' : '전송'}
        </button>
      </form>
    </main>
  )
}
