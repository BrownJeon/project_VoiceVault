/** @jest-environment jsdom */
/**
 * task-015 IMP-005 — `/tags` 태그 관리 화면(생성·이름변경·삭제).
 * `notebooks/__tests__/page.test.tsx`·`templates/[id]/__tests__/TemplateDetail.test.tsx`의
 * fetch mock + RTL 패턴을 따른다.
 */
import { render, screen, fireEvent, waitFor, within } from '@testing-library/react'
import '@testing-library/jest-dom'
import TagsPage from '../page'

interface Spec {
  ok: boolean
  status?: number
  body: unknown
}

const TAGS = [
  { id: 't-meet', name: '회의', namespace: null, _count: { recordings: 3, knowledgeSources: 1 } },
  { id: 't-plan', name: '기획', namespace: null, _count: { recordings: 0, knowledgeSources: 0 } },
]

function jsonRes(spec: Spec) {
  return { ok: spec.ok, status: spec.status ?? (spec.ok ? 200 : 500), json: async () => spec.body }
}

function setupFetch(overrides: { list?: Spec; patch?: Spec; del?: Spec; post?: Spec } = {}) {
  const fn = jest.fn(async (url: string, init?: RequestInit) => {
    const method = init?.method ?? 'GET'
    if (url === '/api/tags' && method === 'GET') return jsonRes(overrides.list ?? { ok: true, body: { ok: true, tags: TAGS } })
    if (url === '/api/tags' && method === 'POST') {
      return jsonRes(overrides.post ?? { ok: true, status: 201, body: { ok: true, tag: { id: 't-new', name: '신규', namespace: null } } })
    }
    if (url.startsWith('/api/tags/') && method === 'PATCH') {
      return jsonRes(overrides.patch ?? { ok: true, body: { ok: true, tag: { id: 't-meet', name: '주간회의' } } })
    }
    if (url.startsWith('/api/tags/') && method === 'DELETE') return jsonRes(overrides.del ?? { ok: true, body: { ok: true } })
    throw new Error(`unexpected fetch: ${method} ${url}`)
  })
  global.fetch = fn as unknown as typeof fetch
  return fn
}

/** 특정 태그 행(li) 안에서만 버튼을 찾는다 — 행이 여러 개라 전역 조회는 순서에 의존한다. */
function rowOf(name: string): HTMLElement {
  const row = screen.getByLabelText(`${name} 태그 이름`).closest('li')
  if (!row) throw new Error(`행을 찾지 못했습니다: ${name}`)
  return row as HTMLElement
}

describe('/tags — 태그 관리(task-015 IMP-005)', () => {
  afterEach(() => {
    jest.restoreAllMocks()
  })

  test('fetch 완료 전에는 로딩 문구를 보여준다', () => {
    global.fetch = jest.fn().mockReturnValue(new Promise(() => {})) as unknown as typeof fetch

    render(<TagsPage />)

    expect(screen.getByText('불러오는 중…')).toBeInTheDocument()
  })

  test('조회 실패 시 에러 문구를 보여준다', async () => {
    setupFetch({ list: { ok: false, status: 401, body: { ok: false, error: 'unauthorized' } } })

    render(<TagsPage />)

    expect(await screen.findByText('unauthorized')).toBeInTheDocument()
  })

  test('태그가 없으면 빈 상태 안내를 보여준다', async () => {
    setupFetch({ list: { ok: true, body: { ok: true, tags: [] } } })

    render(<TagsPage />)

    expect(await screen.findByText(/아직 태그가 없습니다/)).toBeInTheDocument()
  })

  test('태그별 부착 건수를 함께 보여준다', async () => {
    setupFetch()

    render(<TagsPage />)

    expect(await screen.findByText('녹음 3개 · 지식소스 1개')).toBeInTheDocument()
  })

  test('이름을 고치면 PATCH로 저장한다', async () => {
    const fetchMock = setupFetch()

    render(<TagsPage />)
    const input = await screen.findByLabelText('회의 태그 이름')
    fireEvent.change(input, { target: { value: '주간회의' } })
    fireEvent.click(within(rowOf('회의')).getByRole('button', { name: '이름 저장' }))

    await waitFor(() => {
      expect(screen.getByLabelText('주간회의 태그 이름')).toBeInTheDocument()
    })
    const patchCall = fetchMock.mock.calls.find(([, init]) => (init as RequestInit | undefined)?.method === 'PATCH')
    expect(patchCall?.[0]).toBe('/api/tags/t-meet')
    expect(JSON.parse((patchCall?.[1] as RequestInit).body as string)).toEqual({ name: '주간회의' })
  })

  test('이름이 중복이면 서버 사유(409)를 그대로 보여준다', async () => {
    setupFetch({ patch: { ok: false, status: 409, body: { ok: false, error: '같은 이름의 태그가 이미 있습니다' } } })

    render(<TagsPage />)
    fireEvent.change(await screen.findByLabelText('회의 태그 이름'), { target: { value: '기획' } })
    fireEvent.click(within(rowOf('회의')).getByRole('button', { name: '이름 저장' }))

    expect(await screen.findByText('같은 이름의 태그가 이미 있습니다')).toBeInTheDocument()
  })

  test('삭제 확인 다이얼로그에서 취소하면 DELETE를 보내지 않는다', async () => {
    const fetchMock = setupFetch()
    const confirmSpy = jest.spyOn(window, 'confirm').mockReturnValue(false)

    render(<TagsPage />)
    fireEvent.click(await screen.findByRole('button', { name: '회의 태그 삭제' }))

    expect(confirmSpy.mock.calls[0][0]).toContain('녹음 3개·지식소스 1개에서 이 태그가 함께 제거됩니다')
    expect(confirmSpy.mock.calls[0][0]).toContain('되돌릴 수 없습니다')
    expect(fetchMock.mock.calls.some(([, init]) => (init as RequestInit | undefined)?.method === 'DELETE')).toBe(false)
  })

  test('삭제를 확인하면 DELETE 후 목록에서 제거한다', async () => {
    const fetchMock = setupFetch()
    jest.spyOn(window, 'confirm').mockReturnValue(true)

    render(<TagsPage />)
    fireEvent.click(await screen.findByRole('button', { name: '회의 태그 삭제' }))

    await waitFor(() => {
      expect(screen.queryByLabelText('회의 태그 이름')).not.toBeInTheDocument()
    })
    expect(fetchMock).toHaveBeenCalledWith('/api/tags/t-meet', { method: 'DELETE' })
    // 다른 태그는 남는다.
    expect(screen.getByLabelText('기획 태그 이름')).toBeInTheDocument()
  })

  test('새 태그를 만들면 목록에 추가한다', async () => {
    setupFetch()

    render(<TagsPage />)
    fireEvent.change(await screen.findByLabelText('새 태그 이름'), { target: { value: '신규' } })
    fireEvent.click(screen.getByRole('button', { name: '만들기' }))

    expect(await screen.findByLabelText('신규 태그 이름')).toBeInTheDocument()
  })

  test('이미 있는 이름으로 만들면(서버가 기존 태그를 200으로 반환) 중복 행을 만들지 않고 안내한다', async () => {
    setupFetch({ post: { ok: true, body: { ok: true, tag: { id: 't-meet', name: '회의', namespace: null } } } })

    render(<TagsPage />)
    fireEvent.change(await screen.findByLabelText('새 태그 이름'), { target: { value: '회의' } })
    fireEvent.click(screen.getByRole('button', { name: '만들기' }))

    expect(await screen.findByText('같은 이름의 태그가 이미 있습니다')).toBeInTheDocument()
    expect(screen.getAllByLabelText('회의 태그 이름')).toHaveLength(1)
  })
})
