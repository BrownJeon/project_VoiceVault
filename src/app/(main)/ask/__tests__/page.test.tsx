/** @jest-environment jsdom */
/**
 * task-015 IMP-006 — `/ask` 스레드 목록·삭제 UI 회귀 테스트.
 *
 * 원 라운드(세션 한도로 중단)에서 이 화면만 테스트가 전무했다. `knowledge/[id]/__tests__/
 * KnowledgeDetail.test.tsx`·`templates/[id]/__tests__/TemplateDetail.test.tsx`의 next/link
 * mock + fetch 라우팅 mock 패턴을 그대로 재사용한다.
 *
 * 회귀로 고정하려는 핵심:
 *  - 403(OWNER 전용)은 에러가 아니라 "왜 못 쓰는지" 안내로 갈라진다 — MEMBER가 들어와도
 *    깨진 화면 대신 이유를 본다(page.tsx 상단 주석의 명시적 설계)
 *  - 삭제는 반드시 `window.confirm`을 거치고, 취소하면 DELETE가 나가지 않는다
 *  - 삭제 성공 시 목록을 재조회하지 않고 로컬 state에서만 제거한다(GET은 1회뿐)
 *  - 삭제 실패 시 항목이 목록에 그대로 남고 서버 사유가 표시된다(낙관적 제거 금지)
 *  - 삭제 버튼은 카드 링크(anchor) **밖**에 있다 — anchor 안 button 중첩은 유효하지 않은
 *    마크업이고 클릭이 링크 이동과 경합한다(page.tsx 주석)
 */
import { render, screen, fireEvent, waitFor, within } from '@testing-library/react'
import '@testing-library/jest-dom'

jest.mock('next/link', () => {
  const MockLink = ({ href, children, ...rest }: { href: string; children: React.ReactNode }) => (
    <a href={href} {...rest}>
      {children}
    </a>
  )
  MockLink.displayName = 'MockNextLink'
  return MockLink
})

jest.mock('next/navigation', () => ({
  useRouter: () => ({ push: jest.fn(), replace: jest.fn() }),
}))

import AskPage from '../page'

const DELETE_CONFIRM = '이 대화를 삭제하시겠습니까? 주고받은 메시지가 모두 함께 삭제되며 되돌릴 수 없습니다.'

const THREADS = [
  {
    id: 'th1',
    title: '분배기 아키텍처',
    createdAt: '2026-08-01T00:00:00.000Z',
    updatedAt: '2026-08-02T00:00:00.000Z',
    lastMessage: { content: '카프카로 재구현한 이유는', role: 'user', createdAt: '2026-08-02T00:00:00.000Z' },
  },
  {
    id: 'th2',
    title: null,
    createdAt: '2026-08-03T00:00:00.000Z',
    updatedAt: '2026-08-03T00:00:00.000Z',
    lastMessage: null,
  },
]

/**
 * 목록 조회(`GET /api/ask/threads`)와 스레드별 삭제(`DELETE /api/ask/threads/[id]`)를
 * URL·메서드로 갈라 응답한다.
 */
function mockFetch(options: {
  list: { ok: boolean; status?: number; body: unknown }
  del?: { ok: boolean; status?: number; body: unknown }
}) {
  const fn = jest.fn(async (url: string, init?: RequestInit) => {
    const spec = init?.method === 'DELETE' ? (options.del ?? { ok: true, body: { ok: true } }) : options.list
    return {
      ok: spec.ok,
      status: spec.status ?? (spec.ok ? 200 : 500),
      json: async () => spec.body,
    }
  })
  global.fetch = fn as unknown as typeof fetch
  return fn
}

function deleteCallsOf(fetchMock: ReturnType<typeof mockFetch>) {
  return fetchMock.mock.calls.filter((c) => (c[1] as RequestInit | undefined)?.method === 'DELETE')
}

describe('AskPage', () => {
  afterEach(() => {
    jest.restoreAllMocks()
  })

  test('fetch 완료 전에는 로딩 문구를 보여준다', () => {
    global.fetch = jest.fn().mockReturnValue(new Promise(() => {})) as unknown as typeof fetch

    render(<AskPage />)

    expect(screen.getByText('불러오는 중…')).toBeInTheDocument()
  })

  test('403이면 에러가 아니라 OWNER 전용 안내로 갈라진다', async () => {
    mockFetch({ list: { ok: false, status: 403, body: { ok: false, error: 'forbidden' } } })

    render(<AskPage />)

    expect(await screen.findByText('Ask Q&A는 OWNER 계정 전용 기능입니다.')).toBeInTheDocument()
    // 서버 사유('forbidden')를 에러 배너로 노출하지 않는다.
    expect(screen.queryByText('forbidden')).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: '새 대화' })).not.toBeInTheDocument()
  })

  test('조회 실패 시 서버 사유를 보여준다', async () => {
    mockFetch({ list: { ok: false, status: 500, body: { ok: false, error: '목록 조회 실패' } } })

    render(<AskPage />)

    expect(await screen.findByText('목록 조회 실패')).toBeInTheDocument()
    expect(screen.queryByText('불러오는 중…')).not.toBeInTheDocument()
  })

  test('조회 중 예외가 나면 일반 오류 문구로 대체한다', async () => {
    global.fetch = jest.fn(async () => {
      throw new Error('boom')
    }) as unknown as typeof fetch

    render(<AskPage />)

    expect(await screen.findByText('불러오는 중 오류가 발생했습니다')).toBeInTheDocument()
  })

  test('스레드가 0건이면 빈 상태 안내를 보여주고 목록을 렌더하지 않는다', async () => {
    mockFetch({ list: { ok: true, body: { ok: true, threads: [] } } })

    render(<AskPage />)

    expect(await screen.findByText(/아직 대화가 없습니다/)).toBeInTheDocument()
    expect(screen.queryByRole('list')).not.toBeInTheDocument()
  })

  test('목록이 있으면 제목·마지막 메시지·상세 링크와 항목별 삭제 버튼을 렌더한다', async () => {
    mockFetch({ list: { ok: true, body: { ok: true, threads: THREADS } } })

    render(<AskPage />)

    expect(await screen.findByText('분배기 아키텍처')).toBeInTheDocument()
    expect(screen.getByText('카프카로 재구현한 이유는')).toBeInTheDocument()
    // 제목이 없는 스레드도 삭제할 수 있어야 하므로 대체 문구로 렌더된다.
    expect(screen.getByText('(제목 없음)')).toBeInTheDocument()

    expect(screen.getByRole('link', { name: /분배기 아키텍처/ })).toHaveAttribute('href', '/ask/th1')
    expect(screen.getByRole('button', { name: '분배기 아키텍처 대화 삭제' })).toBeEnabled()
    expect(screen.getByRole('button', { name: '제목 없음 대화 삭제' })).toBeEnabled()
  })

  test('삭제 버튼은 카드 링크(anchor) 밖에 있다 — anchor 안 button 중첩 금지', async () => {
    mockFetch({ list: { ok: true, body: { ok: true, threads: THREADS } } })

    render(<AskPage />)

    await screen.findByText('분배기 아키텍처')
    const link = screen.getByRole('link', { name: /분배기 아키텍처/ })
    expect(within(link).queryByRole('button')).toBeNull()
  })

  test('삭제는 확인 다이얼로그를 거쳐 DELETE를 보내고 목록에서 제거한다(재조회 없음)', async () => {
    const fetchMock = mockFetch({
      list: { ok: true, body: { ok: true, threads: THREADS } },
      del: { ok: true, body: { ok: true } },
    })
    const confirmSpy = jest.spyOn(window, 'confirm').mockReturnValue(true)

    render(<AskPage />)

    fireEvent.click(await screen.findByRole('button', { name: '분배기 아키텍처 대화 삭제' }))

    await waitFor(() => expect(screen.queryByText('분배기 아키텍처')).not.toBeInTheDocument())
    expect(confirmSpy).toHaveBeenCalledWith(DELETE_CONFIRM)
    expect(deleteCallsOf(fetchMock)).toHaveLength(1)
    expect(deleteCallsOf(fetchMock)[0][0]).toBe('/api/ask/threads/th1')
    // 나머지 항목은 남고, 목록 GET은 마운트 시 1회뿐이어야 한다(로컬 state 제거 정책).
    expect(screen.getByText('(제목 없음)')).toBeInTheDocument()
    expect(fetchMock.mock.calls.filter((c) => !(c[1] as RequestInit | undefined)?.method)).toHaveLength(1)
  })

  test('마지막 스레드를 지우면 빈 상태 안내로 되돌아간다', async () => {
    mockFetch({ list: { ok: true, body: { ok: true, threads: [THREADS[0]] } } })
    jest.spyOn(window, 'confirm').mockReturnValue(true)

    render(<AskPage />)

    fireEvent.click(await screen.findByRole('button', { name: '분배기 아키텍처 대화 삭제' }))

    expect(await screen.findByText(/아직 대화가 없습니다/)).toBeInTheDocument()
  })

  test('확인 다이얼로그를 취소하면 DELETE를 보내지 않고 목록도 그대로다', async () => {
    const fetchMock = mockFetch({ list: { ok: true, body: { ok: true, threads: THREADS } } })
    const confirmSpy = jest.spyOn(window, 'confirm').mockReturnValue(false)

    render(<AskPage />)

    fireEvent.click(await screen.findByRole('button', { name: '분배기 아키텍처 대화 삭제' }))

    expect(confirmSpy).toHaveBeenCalledWith(DELETE_CONFIRM)
    expect(deleteCallsOf(fetchMock)).toHaveLength(0)
    expect(screen.getByText('분배기 아키텍처')).toBeInTheDocument()
  })

  test('삭제가 거부되면 서버 사유를 보여주고 항목을 목록에 남긴다(낙관적 제거 금지)', async () => {
    mockFetch({
      list: { ok: true, body: { ok: true, threads: THREADS } },
      del: { ok: false, status: 404, body: { ok: false, error: 'not found' } },
    })
    jest.spyOn(window, 'confirm').mockReturnValue(true)

    render(<AskPage />)

    fireEvent.click(await screen.findByRole('button', { name: '분배기 아키텍처 대화 삭제' }))

    expect(await screen.findByText('not found')).toBeInTheDocument()
    expect(screen.getByText('분배기 아키텍처')).toBeInTheDocument()
    // 실패 후에도 버튼이 다시 눌릴 수 있어야 한다(deletingId 해제).
    await waitFor(() => expect(screen.getByRole('button', { name: '분배기 아키텍처 대화 삭제' })).toBeEnabled())
  })

  test('삭제 중 예외가 나면 일반 오류 문구를 보여준다', async () => {
    let deleteRejects = false
    global.fetch = jest.fn(async (_url: string, init?: RequestInit) => {
      if (init?.method === 'DELETE') {
        deleteRejects = true
        throw new Error('network down')
      }
      return { ok: true, status: 200, json: async () => ({ ok: true, threads: THREADS }) }
    }) as unknown as typeof fetch
    jest.spyOn(window, 'confirm').mockReturnValue(true)

    render(<AskPage />)

    fireEvent.click(await screen.findByRole('button', { name: '분배기 아키텍처 대화 삭제' }))

    expect(await screen.findByText('삭제 중 오류가 발생했습니다')).toBeInTheDocument()
    expect(deleteRejects).toBe(true)
    expect(screen.getByText('분배기 아키텍처')).toBeInTheDocument()
  })
})
