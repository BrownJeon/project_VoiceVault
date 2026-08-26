/** @jest-environment jsdom */
/**
 * task-012 폴리싱 — `templates/page.tsx`에 새로 추가한 빈 목록 안내 문구("아직 템플릿이
 * 없습니다…")를 포함해 로딩/에러/빈 목록/정상 목록 4개 렌더링 상태를 RTL로 고정한다.
 * 이 프로젝트 최초의 컴포넌트 테스트라 `next/link`는 실제 App Router 컨텍스트 없이도
 * 안전하게 렌더되도록 단순 `<a>`로 mock한다(다른 페이지 테스트를 추가할 때도 재사용 가능한
 * 최소 패턴).
 */
import { render, screen } from '@testing-library/react'
import '@testing-library/jest-dom'
import TemplatesPage from '../page'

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

describe('TemplatesPage', () => {
  afterEach(() => {
    jest.restoreAllMocks()
  })

  test('fetch 완료 전에는 로딩 문구를 보여준다', () => {
    // 절대 resolve되지 않는 fetch — 로딩 상태를 안정적으로 관찰하기 위함.
    global.fetch = jest.fn().mockReturnValue(new Promise(() => {})) as unknown as typeof fetch

    render(<TemplatesPage />)

    expect(screen.getByText('불러오는 중…')).toBeInTheDocument()
  })

  test('fetch 실패(ok:false) 시 에러 메시지를 보여준다', async () => {
    mockFetchOnce({ ok: false, status: 500, json: async () => ({ ok: false, error: '서버 오류' }) })

    render(<TemplatesPage />)

    expect(await screen.findByText('서버 오류')).toBeInTheDocument()
    expect(screen.queryByText('불러오는 중…')).not.toBeInTheDocument()
  })

  test('템플릿이 0건이면 빈 상태 안내 문구를 보여준다(회귀 방지 — task-012에서 추가한 부분)', async () => {
    mockFetchOnce({ ok: true, json: async () => ({ ok: true, templates: [] }) })

    render(<TemplatesPage />)

    expect(await screen.findByText(/아직 템플릿이 없습니다/)).toBeInTheDocument()
    expect(screen.queryByRole('list')).not.toBeInTheDocument()
  })

  test('템플릿 목록이 있으면 이름·카테고리·시스템 배지를 렌더링한다', async () => {
    mockFetchOnce({
      ok: true,
      json: async () => ({
        ok: true,
        templates: [
          {
            id: 't1',
            name: '회의록 요약',
            category: 'meeting',
            description: '회의 핵심만 요약',
            isSystem: true,
            createdAt: '2026-01-01T00:00:00.000Z',
          },
          {
            id: 't2',
            name: '내 템플릿',
            category: 'custom',
            description: null,
            isSystem: false,
            createdAt: '2026-01-02T00:00:00.000Z',
          },
        ],
      }),
    })

    render(<TemplatesPage />)

    expect(await screen.findByText('회의록 요약')).toBeInTheDocument()
    expect(screen.getByText('내 템플릿')).toBeInTheDocument()
    expect(screen.getByText('시스템')).toBeInTheDocument()
    expect(screen.queryByText(/아직 템플릿이 없습니다/)).not.toBeInTheDocument()
  })
})
