/** @jest-environment jsdom */
/**
 * task-013 긴급 수정 — 이전엔 이 페이지 자체가 없어 `/notebooks`가 404였다. `templates/
 * __tests__/page.test.tsx`(task-012)와 동일한 최소 패턴(loading/error/empty/list)을 따르고,
 * 이 페이지에만 있는 인라인 생성 폼(성공 시 목록에 즉시 반영)까지 함께 고정한다.
 */
import { render, screen, fireEvent, waitFor } from '@testing-library/react'
import '@testing-library/jest-dom'
import NotebooksPage from '../page'

jest.mock('next/link', () => {
  const MockLink = ({ href, children, ...rest }: { href: string; children: React.ReactNode }) => (
    <a href={href} {...rest}>
      {children}
    </a>
  )
  MockLink.displayName = 'MockNextLink'
  return MockLink
})

function mockFetchOnce(response: { ok: boolean; status?: number; json: () => Promise<unknown> }) {
  global.fetch = jest.fn().mockResolvedValueOnce({
    ok: response.ok,
    status: response.status ?? (response.ok ? 200 : 500),
    json: response.json,
  }) as unknown as typeof fetch
}

describe('NotebooksPage', () => {
  afterEach(() => {
    jest.restoreAllMocks()
  })

  test('fetch 완료 전에는 로딩 문구를 보여준다', () => {
    global.fetch = jest.fn().mockReturnValue(new Promise(() => {})) as unknown as typeof fetch

    render(<NotebooksPage />)

    expect(screen.getByText('불러오는 중…')).toBeInTheDocument()
  })

  test('fetch 실패(ok:false) 시 에러 메시지를 보여준다', async () => {
    mockFetchOnce({ ok: false, status: 500, json: async () => ({ ok: false, error: '서버 오류' }) })

    render(<NotebooksPage />)

    expect(await screen.findByText('서버 오류')).toBeInTheDocument()
    expect(screen.queryByText('불러오는 중…')).not.toBeInTheDocument()
  })

  test('노트북이 0건이면 빈 상태 안내 문구를 보여준다', async () => {
    mockFetchOnce({ ok: true, json: async () => ({ ok: true, notebooks: [] }) })

    render(<NotebooksPage />)

    expect(await screen.findByText(/아직 노트북이 없습니다/)).toBeInTheDocument()
    expect(screen.queryByRole('list')).not.toBeInTheDocument()
  })

  test('노트북 목록이 있으면 이름과 녹음 개수를 렌더링하고 상세 링크를 건다', async () => {
    mockFetchOnce({
      ok: true,
      json: async () => ({
        ok: true,
        notebooks: [
          { id: 'n1', name: '회의록', createdAt: '2026-01-01T00:00:00.000Z', _count: { recordings: 3 } },
          { id: 'n2', name: '개인 메모', createdAt: '2026-01-02T00:00:00.000Z', _count: { recordings: 0 } },
        ],
      }),
    })

    render(<NotebooksPage />)

    const link = await screen.findByRole('link', { name: '회의록' })
    expect(link).toHaveAttribute('href', '/notebooks/n1')
    expect(screen.getByText('개인 메모')).toBeInTheDocument()
    expect(screen.getByText(/녹음 3개/)).toBeInTheDocument()
    expect(screen.queryByText(/아직 노트북이 없습니다/)).not.toBeInTheDocument()
  })

  test('새 노트북 버튼으로 폼을 열고 생성에 성공하면 목록 맨 앞에 즉시 추가된다', async () => {
    mockFetchOnce({ ok: true, json: async () => ({ ok: true, notebooks: [] }) })

    render(<NotebooksPage />)
    await screen.findByText(/아직 노트북이 없습니다/)

    fireEvent.click(screen.getByRole('button', { name: '새 노트북' }))
    const input = screen.getByPlaceholderText('예: 회의록')

    global.fetch = jest.fn().mockResolvedValueOnce({
      ok: true,
      status: 201,
      json: async () => ({
        ok: true,
        notebook: { id: 'new-1', name: '스터디', createdAt: '2026-08-27T00:00:00.000Z' },
      }),
    }) as unknown as typeof fetch

    fireEvent.change(input, { target: { value: '스터디' } })
    fireEvent.click(screen.getByRole('button', { name: '만들기' }))

    await waitFor(() => {
      expect(screen.getByRole('link', { name: '스터디' })).toBeInTheDocument()
    })
    expect(screen.queryByPlaceholderText('예: 회의록')).not.toBeInTheDocument()
  })
})
