/** @jest-environment jsdom */
/**
 * task-023 항목 B — 렌더 스모크 테스트.
 * task-029 QA — S5(degraded.transient만 렌더) + S6(approximate/의미 배지) 추가.
 */
import { render, screen, fireEvent } from '@testing-library/react'
import '@testing-library/jest-dom'

import SearchPage from '../page'

jest.mock('next/link', () => {
  const MockLink = ({ href, children, ...rest }: { href: string; children: React.ReactNode }) => (
    <a href={href} {...rest}>
      {children}
    </a>
  )
  MockLink.displayName = 'MockNextLink'
  return MockLink
})

describe('SearchPage', () => {
  test('모듈이 정상 import된다', () => {
    expect(SearchPage).toBeDefined()
  })
})

function mockFetchOnce(body: unknown) {
  global.fetch = jest.fn().mockResolvedValueOnce({
    ok: true,
    json: async () => body,
  }) as unknown as typeof fetch
}

async function search(query: string) {
  const input = screen.getByPlaceholderText('제목·주제·목적·이슈·전사 내용에서 검색')
  fireEvent.change(input, { target: { value: query } })
  fireEvent.click(screen.getByRole('button', { name: /검색/ }))
}

describe('SearchPage — S5: degraded.transient만 화면에 렌더한다', () => {
  afterEach(() => jest.restoreAllMocks())

  test('transient=true면 강등 안내 문구를 보여준다', async () => {
    mockFetchOnce({
      ok: true,
      mode: 'keyword',
      keywordMode: 'like',
      degraded: {
        reason: 'SEMANTIC_TIMEOUT',
        message: '의미 검색이 제때 응답하지 않아 단어 검색 결과만 표시했습니다',
        transient: true,
      },
      approximate: false,
      results: [],
    })
    render(<SearchPage />)

    await search('가드')

    expect(
      await screen.findByText('의미 검색이 제때 응답하지 않아 단어 검색 결과만 표시했습니다'),
    ).toBeInTheDocument()
  })

  test('transient=false면 degraded가 있어도 안내 문구를 렌더하지 않는다(영구 상태는 소음)', async () => {
    mockFetchOnce({
      ok: true,
      mode: 'keyword',
      keywordMode: 'like',
      degraded: {
        reason: 'SEMANTIC_NOT_CONFIGURED',
        message: '의미 검색이 준비되지 않아 단어 검색 결과만 표시했습니다',
        transient: false,
      },
      approximate: false,
      results: [],
    })
    render(<SearchPage />)

    await search('가드')

    // 결과 0건 문구가 뜰 때까지 fetch 완료를 기다린다.
    expect(await screen.findByText('결과가 없습니다.')).toBeInTheDocument()
    expect(
      screen.queryByText('의미 검색이 준비되지 않아 단어 검색 결과만 표시했습니다'),
    ).not.toBeInTheDocument()
  })
})

describe('SearchPage — S6: approximate/의미 배지', () => {
  afterEach(() => jest.restoreAllMocks())

  test('approximate=true면 항목별 "의미" 배지 대신 근사 결과 안내 한 줄만 보여준다', async () => {
    mockFetchOnce({
      ok: true,
      mode: 'hybrid',
      keywordMode: null,
      degraded: null,
      approximate: true,
      results: [
        {
          recordingId: 'rec-1',
          title: '녹음1',
          status: 'DONE',
          createdAt: '2026-01-01T00:00:00.000Z',
          notebook: null,
          score: 0,
          snippet: null,
          matchedBy: ['semantic'],
          semanticScore: 0.5,
        },
      ],
    })
    render(<SearchPage />)

    await search('아무거나')

    expect(
      await screen.findByText('정확히 일치하는 결과가 없어 뜻이 비슷한 결과를 보여드립니다.'),
    ).toBeInTheDocument()
    expect(screen.queryByText('의미')).not.toBeInTheDocument()
  })

  test('approximate=false면 semantic-only 항목에만 "의미" 배지가 붙는다', async () => {
    mockFetchOnce({
      ok: true,
      mode: 'hybrid',
      keywordMode: null,
      degraded: null,
      approximate: false,
      results: [
        {
          recordingId: 'rec-kw',
          title: '키워드매치',
          status: 'DONE',
          createdAt: '2026-01-01T00:00:00.000Z',
          notebook: null,
          score: 1,
          snippet: null,
          matchedBy: ['keyword'],
          semanticScore: null,
        },
        {
          recordingId: 'rec-sem',
          title: '의미매치',
          status: 'DONE',
          createdAt: '2026-01-01T00:00:00.000Z',
          notebook: null,
          score: 0,
          snippet: null,
          matchedBy: ['semantic'],
          semanticScore: 0.5,
        },
      ],
    })
    render(<SearchPage />)

    await search('아무거나')

    await screen.findByText('키워드매치')
    // "의미" 배지는 정확히 하나(semantic-only 항목)만 존재해야 한다.
    expect(screen.getAllByText('의미')).toHaveLength(1)
    expect(
      screen.queryByText('정확히 일치하는 결과가 없어 뜻이 비슷한 결과를 보여드립니다.'),
    ).not.toBeInTheDocument()
  })
})
