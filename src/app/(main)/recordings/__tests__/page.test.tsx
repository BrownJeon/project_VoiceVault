/** @jest-environment jsdom */
/**
 * task-013 긴급 수정 — 이전엔 이 페이지 자체가 없어 업로드 후 돌아올 목록 화면이 없었다.
 * `templates/__tests__/page.test.tsx`(task-012)와 동일한 최소 패턴을 따르고, 이 페이지의
 * 상태 배지 렌더링까지 함께 고정한다.
 */
import { render, screen } from '@testing-library/react'
import '@testing-library/jest-dom'
import RecordingsPage from '../page'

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

describe('RecordingsPage', () => {
  afterEach(() => {
    jest.restoreAllMocks()
  })

  test('fetch 완료 전에는 로딩 문구를 보여준다', () => {
    global.fetch = jest.fn().mockReturnValue(new Promise(() => {})) as unknown as typeof fetch

    render(<RecordingsPage />)

    expect(screen.getByText('불러오는 중…')).toBeInTheDocument()
  })

  test('fetch 실패(ok:false) 시 에러 메시지를 보여준다', async () => {
    mockFetchOnce({ ok: false, status: 500, json: async () => ({ ok: false, error: '서버 오류' }) })

    render(<RecordingsPage />)

    expect(await screen.findByText('서버 오류')).toBeInTheDocument()
    expect(screen.queryByText('불러오는 중…')).not.toBeInTheDocument()
  })

  test('녹음이 0건이면 빈 상태 안내 문구와 업로드 링크를 보여준다', async () => {
    mockFetchOnce({ ok: true, json: async () => ({ ok: true, recordings: [] }) })

    render(<RecordingsPage />)

    expect(await screen.findByText(/아직 녹음이 없습니다/)).toBeInTheDocument()
    expect(screen.queryByRole('list')).not.toBeInTheDocument()
    expect(screen.getByRole('link', { name: '녹음 업로드' })).toHaveAttribute('href', '/recordings/upload')
  })

  test('녹음 목록이 있으면 제목·상태 배지·상세 링크를 렌더링한다', async () => {
    mockFetchOnce({
      ok: true,
      json: async () => ({
        ok: true,
        recordings: [
          {
            id: 'r1',
            title: '주간 회의',
            status: 'ANALYZED',
            durationSec: 125,
            topic: '스프린트 리뷰',
            createdAt: '2026-01-01T00:00:00.000Z',
          },
          {
            id: 'r2',
            title: '메모',
            status: 'FAILED',
            durationSec: null,
            topic: null,
            createdAt: '2026-01-02T00:00:00.000Z',
          },
        ],
      }),
    })

    render(<RecordingsPage />)

    const link = await screen.findByRole('link', { name: '주간 회의' })
    expect(link).toHaveAttribute('href', '/recordings/r1')
    expect(screen.getByText('분석 완료')).toBeInTheDocument()
    expect(screen.getByText('실패')).toBeInTheDocument()
    expect(screen.queryByText(/아직 녹음이 없습니다/)).not.toBeInTheDocument()
  })
})
