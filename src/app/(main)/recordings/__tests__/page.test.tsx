/** @jest-environment jsdom */
/**
 * task-013 긴급 수정 — 이전엔 이 페이지 자체가 없어 업로드 후 돌아올 목록 화면이 없었다.
 * `templates/__tests__/page.test.tsx`(task-012)와 동일한 최소 패턴을 따르고, 이 페이지의
 * 상태 배지 렌더링까지 함께 고정한다.
 */
import { render, screen, fireEvent, waitFor } from '@testing-library/react'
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

  // ── task-015 IMP-001 — 목록 삭제 버튼 ──────────────────────────────────────────
  describe('녹음 삭제(task-015 IMP-001)', () => {
    const LIST = [
      {
        id: 'r1',
        title: '주간 회의',
        status: 'ANALYZED',
        durationSec: 125,
        topic: null,
        createdAt: '2026-01-01T00:00:00.000Z',
      },
      {
        id: 'r2',
        title: '처리중 메모',
        status: 'TRANSCRIBING',
        durationSec: null,
        topic: null,
        createdAt: '2026-01-02T00:00:00.000Z',
      },
    ]

    /** 첫 호출은 목록 조회, 이후 호출(삭제)은 `deleteResponse`로 응답한다. */
    function mockListThenDelete(deleteResponse: { ok: boolean; body?: unknown }) {
      global.fetch = jest
        .fn()
        .mockResolvedValueOnce({ ok: true, status: 200, json: async () => ({ ok: true, recordings: LIST }) })
        .mockResolvedValue({
          ok: deleteResponse.ok,
          status: deleteResponse.ok ? 200 : 500,
          json: async () => deleteResponse.body ?? { ok: deleteResponse.ok },
        }) as unknown as typeof fetch
    }

    afterEach(() => {
      jest.restoreAllMocks()
    })

    test('각 녹음 항목에 삭제 버튼을 렌더링한다', async () => {
      mockListThenDelete({ ok: true })
      render(<RecordingsPage />)

      expect(await screen.findByRole('button', { name: '주간 회의 삭제' })).toBeInTheDocument()
      expect(screen.getByRole('button', { name: '처리중 메모 삭제' })).toBeInTheDocument()
    })

    test('확인 다이얼로그에서 취소하면 DELETE 요청을 보내지 않는다', async () => {
      mockListThenDelete({ ok: true })
      const confirmSpy = jest.spyOn(window, 'confirm').mockReturnValue(false)
      render(<RecordingsPage />)

      fireEvent.click(await screen.findByRole('button', { name: '주간 회의 삭제' }))

      expect(confirmSpy).toHaveBeenCalled()
      expect(global.fetch).toHaveBeenCalledTimes(1) // 목록 조회 1회뿐
      expect(screen.getByRole('link', { name: '주간 회의' })).toBeInTheDocument()
    })

    test('확인 문구는 되돌릴 수 없음을 명시한다', async () => {
      mockListThenDelete({ ok: true })
      const confirmSpy = jest.spyOn(window, 'confirm').mockReturnValue(false)
      render(<RecordingsPage />)

      fireEvent.click(await screen.findByRole('button', { name: '주간 회의 삭제' }))

      expect(confirmSpy.mock.calls[0][0]).toContain('되돌릴 수 없습니다')
    })

    test('처리 중(TRANSCRIBING) 녹음은 확인 문구에 전사 취소 경고를 추가한다', async () => {
      mockListThenDelete({ ok: true })
      const confirmSpy = jest.spyOn(window, 'confirm').mockReturnValue(false)
      render(<RecordingsPage />)

      fireEvent.click(await screen.findByRole('button', { name: '처리중 메모 삭제' }))

      expect(confirmSpy.mock.calls[0][0]).toContain('진행 중인 전사·분석이 취소됩니다')
    })

    test('확인하면 DELETE를 호출하고 목록에서 해당 항목만 사라진다', async () => {
      mockListThenDelete({ ok: true })
      jest.spyOn(window, 'confirm').mockReturnValue(true)
      render(<RecordingsPage />)

      fireEvent.click(await screen.findByRole('button', { name: '주간 회의 삭제' }))

      await waitFor(() => {
        expect(screen.queryByRole('link', { name: '주간 회의' })).not.toBeInTheDocument()
      })
      expect(global.fetch).toHaveBeenCalledWith('/api/recordings/r1', { method: 'DELETE' })
      expect(screen.getByRole('link', { name: '처리중 메모' })).toBeInTheDocument()
    })

    test('삭제 실패 시 에러 문구를 보여주고 항목을 그대로 둔다', async () => {
      mockListThenDelete({ ok: false, body: { ok: false, error: '삭제 권한이 없습니다' } })
      jest.spyOn(window, 'confirm').mockReturnValue(true)
      render(<RecordingsPage />)

      fireEvent.click(await screen.findByRole('button', { name: '주간 회의 삭제' }))

      expect(await screen.findByText('삭제 권한이 없습니다')).toBeInTheDocument()
      expect(screen.getByRole('link', { name: '주간 회의' })).toBeInTheDocument()
    })
  })
})
