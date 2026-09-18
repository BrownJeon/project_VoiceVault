'use client'

/**
 * `/ask/[threadId]`의 실제 채팅 UI(task-008).
 *
 * **task-032 — 답변이 백그라운드로 옮겨갔다.** `POST /api/ask/threads/[threadId]/messages`는
 * 이제 질문 행(DONE)과 답변 행(RUNNING, 내용 없음)만 만들고 202로 즉시 돌아온다. 답변 본문은
 * 서버가 나중에 그 행에 채우므로, 이 화면은 **`GET /api/ask/threads/[threadId]`를 폴링해**
 * 상태가 DONE/FAILED로 바뀌는 것을 확인한다.
 *
 * 이 전환의 핵심 가치는 속도가 아니라 **결과의 수명**이다: 진행 중에 탭을 닫거나 새로고침해도,
 * 다른 기기에서 다시 열어도, 서버 행이 진실이므로 진행 중 말풍선이 그대로 복원된다. 동기
 * 시절에는 답변이 응답 본문으로만 존재해 그 순간 사라졌다(이미 차감까지 끝난 질문인데도).
 *
 * 폴링은 `recordings/[id]/RecordingDetail.client.tsx`의 관용구를 그대로 따른다 — effect 본문
 * 안에서 정의한 async 함수의 자기 재예약 `setTimeout` 체인. `useCallback`으로 뽑아 effect가
 * 그 함수를 "호출"하는 형태로 쓰면 `react-hooks/set-state-in-effect`가 "effect 본문에서 동기
 * setState"로 오판한다(await 경계를 추적하지 못함).
 *
 * **폴링 종료 조건**: RUNNING 답변이 하나도 없으면 재예약하지 않는다. 조회가 실패해도 멈춘다
 * (무한 재시도 금지 — 사용자가 새로고침하면 다시 시작된다). 서버가 끝내 마감하지 못한 고아
 * RUNNING은 스레드 GET의 lazy sweep이 시효(`ASK_STALL_MS`) 이후 FAILED로 바꾸므로, 그 뒤
 * 첫 폴링에서 자연히 멈춘다(`lib/ask/orphanCleanup.ts`).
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
import { TOUCH_TARGET, TOUCH_TARGET_FIELD, TOUCH_FIELD_TEXT_COMPACT } from '@/components/nav/touchTarget'

/** 진행 중 답변을 확인하는 주기. `RecordingDetail.client.tsx`의 `POLL_MS`와 같은 값을 쓴다 —
 *  같은 성격의 "서버가 채워 줄 행을 기다리는" 폴링이라 서로 다를 이유가 없다. */
const POLL_MS = 3000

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
  /** PENDING | RUNNING | DONE | FAILED(task-032). 스키마 기본값이 DONE이라 이 필드를 모르는
   *  옛 응답·픽스처는 자연히 완료로 읽힌다 — 그래서 옵셔널로 두고 판정도 RUNNING/FAILED를
   *  명시적으로 확인하는 쪽으로만 한다. */
  status?: string
  errorMessage?: string | null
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

function hasRunning(messages: MessageItem[]): boolean {
  return messages.some((m) => m.status === 'RUNNING')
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

/** 진행 중 답변 말풍선. 백분율을 알 수 없는 대기라 무결정형 막대를 쓴다(스타일·모션 축소
 *  대응은 `globals.css`의 `.vv-indeterminate` — `AnalysisResultPanel`이 쓰는 것과 같다). */
function RunningBubble() {
  return (
    <div className="flex max-w-[85%] flex-col gap-2 rounded-lg bg-surface-muted px-3 py-2 text-sm text-fg-muted">
      <span>답변 생성 중… 화면을 닫아도 계속 처리되며, 다시 열면 이어서 볼 수 있습니다.</span>
      <div className="h-1 w-full overflow-hidden rounded-full bg-border" aria-hidden="true">
        <div className="vv-indeterminate h-full w-1/4 rounded-full bg-accent" />
      </div>
    </div>
  )
}

export default function AskThread({ threadId }: { threadId: string }) {
  const [thread, setThread] = useState<ThreadData | null>(null)
  const [messages, setMessages] = useState<MessageItem[]>([])
  const [notebooks, setNotebooks] = useState<NotebookOption[]>([])
  const [scope, setScope] = useState<ScopeChoice>({ type: 'ALL' })
  const [input, setInput] = useState('')
  /** 전송 요청(POST) 왕복 중. 답변 생성 대기와는 다른 상태다 — 그쪽은 서버 행의 RUNNING이
   *  말해 준다(새로고침해도 살아남는 진실). */
  const [sending, setSending] = useState(false)
  /** 전송(POST) 결과 안내 — 409(이미 생성 중)·402(잔액 부족) 등. 폴링 성공이 이 문구를
   *  지우면 안 되기 때문에 조회 실패(`pollError`)와 상태를 나눠 둔다. */
  const [error, setError] = useState<string | null>(null)
  /** 폴링(GET) 실패 안내 — 다음 조회가 성공하면 스스로 사라진다. */
  const [pollError, setPollError] = useState<string | null>(null)
  const [forbidden, setForbidden] = useState(false)
  const [loadError, setLoadError] = useState<string | null>(null)
  /** 폴링 체인을 (재)시작시키는 열쇠. 값 자체는 쓰지 않는다 — 전송 성공 직후 1회 재조회 +
   *  RUNNING이 있으면 자동 재예약(`RecordingDetail.client.tsx`의 `reloadKey`와 같은 용법). */
  const [reloadKey, setReloadKey] = useState(0)
  const bottomRef = useRef<HTMLDivElement>(null)
  /** 한 번이라도 스레드를 성공적으로 읽었는가. 첫 조회 실패는 화면 전체를 에러로 대체하는
   *  것이 맞지만(보여줄 대화가 없다), 폴링 중 일시적 실패까지 그렇게 처리하면 **읽고 있던
   *  대화가 통째로 사라진다** — 그건 조회 실패보다 나쁜 결과라 그 뒤로는 한 줄 안내로만
   *  알린다(`RecordingDetail.client.tsx`가 조회 실패와 삭제 실패를 분리해 둔 것과 같은 이유). */
  const loadedOnceRef = useRef(false)

  useEffect(() => {
    let cancelled = false
    async function loadNotebooks() {
      try {
        const res = await fetch('/api/notebooks', { cache: 'no-store' })
        if (cancelled) return
        const data = (await res.json().catch(() => ({}))) as { ok?: boolean; notebooks?: NotebookOption[] }
        if (cancelled) return
        if (res.ok && data.ok && data.notebooks) setNotebooks(data.notebooks)
      } catch {
        // 검색 범위 선택지는 부가 기능이다 — 실패해도 전체(ALL)로 질문할 수 있으므로
        // 화면 전체를 에러로 덮지 않는다(동기 시절과 같은 취급).
      }
    }
    void loadNotebooks()
    return () => {
      cancelled = true
    }
  }, [threadId])

  useEffect(() => {
    let cancelled = false
    let timer: ReturnType<typeof setTimeout> | null = null

    async function tick() {
      try {
        const res = await fetch(`/api/ask/threads/${threadId}`, { cache: 'no-store' })
        if (cancelled) return

        if (res.status === 403) {
          setForbidden(true)
          return
        }
        const data = (await res.json().catch(() => ({}))) as {
          ok?: boolean
          thread?: ThreadData
          messages?: MessageItem[]
          error?: string
        }
        if (cancelled) return

        if (!res.ok || !data.ok || !data.thread) {
          const message = data.error || '대화를 불러오지 못했습니다'
          if (loadedOnceRef.current) setPollError(message)
          else setLoadError(message)
          return
        }

        loadedOnceRef.current = true
        setPollError(null)
        setThread(data.thread)
        const next = data.messages ?? []
        setMessages(next)

        // 진행 중 답변이 남아 있을 때만 재예약한다. 조회 실패·403은 위에서 이미 return이라
        // 재예약되지 않는다 — 무한 폴링을 막는 종료 조건이 판정 한 곳에 모여 있다.
        if (hasRunning(next) && !cancelled) {
          timer = setTimeout(tick, POLL_MS)
        }
      } catch {
        if (cancelled) return
        const message = '대화를 불러오는 중 오류가 발생했습니다'
        if (loadedOnceRef.current) setPollError(message)
        else setLoadError(message)
      }
    }

    void tick()

    return () => {
      cancelled = true
      if (timer) clearTimeout(timer)
    }
  }, [threadId, reloadKey])

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: 'smooth' })
  }, [messages])

  const answerPending = hasRunning(messages)

  async function handleSubmit(e: FormEvent) {
    e.preventDefault()
    const content = input.trim()
    if (!content || sending || answerPending) return

    setSending(true)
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
        message?: string
      }

      if (!res.ok || !data.ok) {
        // 409(이미 생성 중)·402(잔액 부족)·502 등 — 어느 쪽이든 질문은 저장되지 않았으므로
        // 입력창 내용을 지우지 않는다(그대로 다시 보낼 수 있게).
        // 402(잔액 부족)의 본문은 `{error: 'INSUFFICIENT_TOKENS', message: '토큰 잔액이…'}`
        // 형태라 `error`를 먼저 쓰면 사용자가 코드 문자열을 읽게 된다(`usageMeter.deny`).
        // 사람이 읽을 문장은 `message` 쪽이므로 그걸 우선한다 — 409·400 본문에는 `message`가
        // 없어 기존 문구가 그대로 나온다.
        setError(data.message || data.error || '응답 생성에 실패했습니다')
        // 409는 "다른 답변이 아직 돌고 있다"는 뜻이라, 그 진행 상태를 화면에 반영하기 위해
        // 폴링을 다시 시작한다(이 탭이 그 사실을 모르고 있었을 수 있다).
        if (res.status === 409) setReloadKey((k) => k + 1)
        return
      }

      // 202 — 질문 행과 빈 RUNNING 답변 행이 만들어졌다. 서버가 준 두 행을 그대로 붙여
      // 즉시 반영하고(왕복 한 번 덜 기다린다), 폴링 체인을 시작한다.
      setMessages((prev) => [
        ...prev,
        ...([data.userMessage, data.assistantMessage].filter(Boolean) as MessageItem[]),
      ])
      setInput('')
      setReloadKey((k) => k + 1)
    } catch {
      setError('메시지를 보내는 중 오류가 발생했습니다')
    } finally {
      setSending(false)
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
          className={`${TOUCH_TARGET_FIELD} min-w-0 flex-1 rounded-md border border-border px-2 ${TOUCH_FIELD_TEXT_COMPACT} sm:flex-none`}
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
            {m.status === 'RUNNING' ? (
              <RunningBubble />
            ) : m.status === 'FAILED' ? (
              // 실패 사유는 서버가 만든 한국어 문구 하나뿐이다(러너의 `classifyAskFailure` ·
              // 고아 정리의 `ORPHAN_ASK_ERROR_MESSAGE`) — 환불 안내도 그 문자열에 들어 있다.
              <div className="max-w-[85%] rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm break-words whitespace-pre-wrap text-red-700 dark:border-red-900 dark:bg-red-950 dark:text-red-300">
                {m.errorMessage || '답변 생성에 실패했습니다. 다시 질문해 주세요.'}
              </div>
            ) : (
              <div
                className={`max-w-[85%] break-words whitespace-pre-wrap rounded-lg px-3 py-2 text-sm ${
                  m.role === 'USER' ? 'bg-accent text-accent-fg' : 'bg-surface-muted text-fg'
                }`}
              >
                {m.content}
              </div>
            )}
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

      {(error || pollError) && (
        <div className="flex items-center gap-2">
          <p className="min-w-0 flex-1 text-sm text-red-600 dark:text-red-400">{error || pollError}</p>
          {/* 폴링은 실패한 조회에서 스스로 멈춘다(무한 재시도 금지). 그 상태에서 사용자가
              쓸 수 있는 유일한 수단이 새로고침만 남지 않도록 재개 버튼을 함께 둔다. */}
          <button
            type="button"
            onClick={() => {
              setError(null)
              setPollError(null)
              setReloadKey((k) => k + 1)
            }}
            className={`${TOUCH_TARGET} shrink-0 rounded-md border border-border px-3 text-xs text-fg-muted`}
          >
            다시 확인
          </button>
        </div>
      )}

      <form onSubmit={handleSubmit} className="flex gap-2">
        <input
          className={`${TOUCH_TARGET_FIELD} min-w-0 flex-1 rounded-md border border-border px-3 py-2 text-sm`}
          value={input}
          onChange={(e) => setInput(e.target.value)}
          placeholder={answerPending ? '답변이 끝나면 이어서 질문할 수 있습니다' : '질문을 입력하세요'}
          disabled={sending || answerPending}
        />
        <button
          type="submit"
          disabled={sending || answerPending || !input.trim()}
          className={`${TOUCH_TARGET} shrink-0 rounded-md bg-accent px-4 text-sm font-medium text-accent-fg disabled:opacity-50`}
        >
          {answerPending ? '답변 생성 중…' : sending ? '보내는 중…' : '전송'}
        </button>
      </form>
    </main>
  )
}
