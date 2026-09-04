/** @jest-environment jsdom */
/**
 * `/ask/[threadId]` 폴링 화면 회귀 테스트(task-032) — 백그라운드 전환의 화면쪽 계약.
 * `recordings/[id]/__tests__/RecordingDetail.test.tsx`의 "분석 진행 중 폴링" 패턴을 그대로
 * 따른다(fake timers + 재조회 횟수 단언).
 *
 * 고정하는 것: S9(RUNNING 있으면 폴링·없으면 중단) · S10(마운트 즉시 1회 조회로 진행 중 상태
 * 복원) · S11(FAILED 말풍선에 errorMessage 표시).
 */
import { act, render, screen } from '@testing-library/react'
import '@testing-library/jest-dom'

// jsdom은 scrollIntoView를 구현하지 않는다 — 메시지 목록이 갱신될 때마다 스크롤을 내리는
// 컴포넌트 자체 effect가 호출하므로, 검증과 무관한 이 부작용만 무해화한다.
Element.prototype.scrollIntoView = jest.fn()

jest.mock('next/link', () => {
  const MockLink = ({ href, children, ...rest }: { href: string; children: React.ReactNode }) => (
    <a href={href} {...rest}>
      {children}
    </a>
  )
  MockLink.displayName = 'MockNextLink'
  return MockLink
})

import AskThread from '../AskThread.client'

const THREAD_ID = 'thread-1'
const THREAD_URL = `/api/ask/threads/${THREAD_ID}`

interface GetSpec {
  ok: boolean
  status?: number
  body: unknown
}

/** URL별로 분기하는 fetch mock. `/api/notebooks`는 항상 빈 목록(검증 관심사 아님).
 *  스레드 GET은 `responses` 목록을 순서대로 소비하고, 목록이 바닥나면 마지막 응답을 반복한다. */
function mockFetchSequence(responses: GetSpec[]) {
  let call = 0
  const fn = jest.fn(async (url: string, init?: RequestInit) => {
    if (url === '/api/notebooks') {
      return { ok: true, status: 200, json: async () => ({ ok: true, notebooks: [] }) }
    }
    if (url === THREAD_URL && init?.method === undefined) {
      const spec = responses[Math.min(call, responses.length - 1)]
      call += 1
      return { ok: spec.ok, status: spec.status ?? (spec.ok ? 200 : 500), json: async () => spec.body }
    }
    throw new Error(`unexpected fetch: ${url} ${init?.method ?? 'GET'}`)
  })
  global.fetch = fn as unknown as typeof fetch
  return fn
}

function threadBody(messages: unknown[]) {
  return { ok: true, thread: { id: THREAD_ID, title: 'Ask' }, messages }
}

function threadCallCount(fetchMock: ReturnType<typeof mockFetchSequence>): number {
  return fetchMock.mock.calls.filter((c) => c[0] === THREAD_URL).length
}

async function settle() {
  for (let i = 0; i < 5; i++) await act(async () => {})
}

describe('AskThread — S9 폴링 시작·중단', () => {
  beforeEach(() => {
    jest.useFakeTimers()
  })
  afterEach(() => {
    jest.useRealTimers()
    jest.restoreAllMocks()
  })

  test('RUNNING 답변이 있으면 계속 재조회한다', async () => {
    const running = {
      id: 'm-a',
      role: 'ASSISTANT',
      content: '',
      citations: null,
      status: 'RUNNING',
      createdAt: new Date().toISOString(),
    }
    const fetchMock = mockFetchSequence([{ ok: true, body: threadBody([running]) }])

    render(<AskThread threadId={THREAD_ID} />)
    await settle()
    const before = threadCallCount(fetchMock)
    expect(before).toBe(1)

    await act(async () => {
      jest.advanceTimersByTime(3000)
    })
    await settle()

    expect(threadCallCount(fetchMock)).toBeGreaterThan(before)
  })

  test('RUNNING이 없으면 재조회하지 않는다(완료 후 무한 폴링 금지)', async () => {
    const done = {
      id: 'm-a',
      role: 'ASSISTANT',
      content: '답변 완료',
      citations: null,
      status: 'DONE',
      createdAt: new Date().toISOString(),
    }
    const fetchMock = mockFetchSequence([{ ok: true, body: threadBody([done]) }])

    render(<AskThread threadId={THREAD_ID} />)
    await settle()

    await act(async () => {
      jest.advanceTimersByTime(30_000)
    })
    await settle()

    expect(threadCallCount(fetchMock)).toBe(1)
  })

  test('조회 실패 시에도 재조회를 예약하지 않는다(무한 재시도 금지)', async () => {
    const fetchMock = mockFetchSequence([{ ok: false, status: 500, body: { ok: false, error: '서버 오류' } }])

    render(<AskThread threadId={THREAD_ID} />)
    await settle()

    await act(async () => {
      jest.advanceTimersByTime(30_000)
    })
    await settle()

    expect(threadCallCount(fetchMock)).toBe(1)
  })
})

describe('AskThread — S10 재마운트 시 진행 중 상태 복원', () => {
  test('마운트 즉시(사용자 조작 없이) 조회해 RUNNING 말풍선을 그대로 복원한다', async () => {
    const running = {
      id: 'm-a',
      role: 'ASSISTANT',
      content: '',
      citations: null,
      status: 'RUNNING',
      createdAt: new Date().toISOString(),
    }
    mockFetchSequence([{ ok: true, body: threadBody([running]) }])

    render(<AskThread threadId={THREAD_ID} />)

    // 말풍선 문구(버튼 문구 "답변 생성 중…"과 겹치므로 전체 문장으로 특정한다)
    expect(
      await screen.findByText('답변 생성 중… 화면을 닫아도 계속 처리되며, 다시 열면 이어서 볼 수 있습니다.'),
    ).toBeInTheDocument()
    // 전송 버튼도 "생성 중" 상태를 반영해야 새로고침 직후에도 사용자가 다시 보낼 수 없다.
    expect(screen.getByRole('button', { name: '답변 생성 중…' })).toBeDisabled()
  })
})

describe('AskThread — S11 FAILED 말풍선', () => {
  test('FAILED 메시지는 errorMessage를 그 말풍선에 그대로 보여준다', async () => {
    const errorMessage = '응답 생성이 시간 상한(90초)을 넘겨 중단됐습니다. 잠시 후 다시 시도해 주세요.'
    const failed = {
      id: 'm-a',
      role: 'ASSISTANT',
      content: '',
      citations: null,
      status: 'FAILED',
      errorMessage,
      createdAt: new Date().toISOString(),
    }
    mockFetchSequence([{ ok: true, body: threadBody([failed]) }])

    render(<AskThread threadId={THREAD_ID} />)

    expect(await screen.findByText(errorMessage)).toBeInTheDocument()
    // FAILED는 진행 중이 아니므로 재차 질문할 수 있어야 한다(전송 폼이 잠기지 않음).
    expect(screen.getByPlaceholderText('질문을 입력하세요')).not.toBeDisabled()
  })

  test('errorMessage가 없는 FAILED는 기본 안내 문구로 대체된다', async () => {
    const failed = {
      id: 'm-a',
      role: 'ASSISTANT',
      content: '',
      citations: null,
      status: 'FAILED',
      errorMessage: null,
      createdAt: new Date().toISOString(),
    }
    mockFetchSequence([{ ok: true, body: threadBody([failed]) }])

    render(<AskThread threadId={THREAD_ID} />)

    expect(await screen.findByText('답변 생성에 실패했습니다. 다시 질문해 주세요.')).toBeInTheDocument()
  })
})
