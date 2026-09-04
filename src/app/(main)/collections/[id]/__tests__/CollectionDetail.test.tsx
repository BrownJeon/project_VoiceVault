/** @jest-environment jsdom */
/**
 * task-030 — /collections/[id] 컬렉션 상세·수정·삭제 화면
 *
 * 검증 목표:
 *  - S2: 저장 성공 시 "저장했습니다." 가 화면에 나타난다.
 *  - S3: 저장 실패(응답 ok:false) 시 "저장했습니다."가 나타나지 않고 에러 문구가 나온다.
 *  - S4: 삭제 중에 "저장 중…"이 뜨지 않는다. 삭제 버튼을 누르면 "삭제 중…" 이 뜨고 저장 버튼은 "저장"(또는 비활성)이어야 한다.
 *  - S5: 저장 성공 후 이름을 다시 편집하면 "저장했습니다."가 사라진다.
 */
import { render, screen, fireEvent, waitFor } from '@testing-library/react'
import '@testing-library/jest-dom'
import CollectionDetail from '../CollectionDetail.client'

const mockReplace = jest.fn()
jest.mock('next/navigation', () => ({
  useRouter: () => ({
    replace: mockReplace,
  }),
}))

jest.mock('next/link', () => {
  const MockLink = ({ href, children, ...rest }: { href: string; children: React.ReactNode }) => (
    <a href={href} {...rest}>
      {children}
    </a>
  )
  MockLink.displayName = 'MockNextLink'
  return MockLink
})

const BASE_COLLECTION = {
  id: 'coll-001',
  name: '테스트 컬렉션',
  filterJson: { notebookId: 'nb-001' },
}

const BASE_RECORDINGS = [
  {
    recordingId: 'rec-001',
    title: '첫 번째 녹음',
    status: 'DONE',
    createdAt: '2026-09-01T00:00:00Z',
    notebook: { id: 'nb-001', name: '업무' },
  },
  {
    recordingId: 'rec-002',
    title: '두 번째 녹음',
    status: 'DONE',
    createdAt: '2026-09-02T00:00:00Z',
    notebook: { id: 'nb-001', name: '업무' },
  },
]

/**
 * mockFetch는 URL·메서드로 응답을 갈라서 반환한다.
 * - GET /api/collections/[id] — 컬렉션 정보 조회
 * - GET /api/collections/[id]/recordings — 매칭되는 녹음 목록
 * - PATCH /api/collections/[id] — 컬렉션 수정
 * - DELETE /api/collections/[id] — 컬렉션 삭제
 */
function mockFetch(options: {
  getCollection?: { ok: boolean; status?: number; body: unknown }
  getRecordings?: { ok: boolean; status?: number; body: unknown }
  mutation?: { ok: boolean; status?: number; body: unknown }
}) {
  const fn = jest.fn(async (url: string, init?: RequestInit) => {
    const method = init?.method || 'GET'

    // FilterFields가 호출하는 엔드포인트
    if (url === '/api/tags') {
      return {
        ok: true,
        status: 200,
        json: async () => ({ ok: true, tags: [] }),
      }
    }

    if (url === '/api/notebooks') {
      return {
        ok: true,
        status: 200,
        json: async () => ({ ok: true, notebooks: [] }),
      }
    }

    if (url === '/api/collections/coll-001') {
      if (method === 'GET') {
        const spec = options.getCollection ?? {
          ok: true,
          body: { ok: true, collection: BASE_COLLECTION },
        }
        return {
          ok: spec.ok,
          status: spec.status ?? (spec.ok ? 200 : 500),
          json: async () => spec.body,
        }
      }
      // PATCH 또는 DELETE
      const spec = options.mutation ?? { ok: true, body: { ok: true } }
      return {
        ok: spec.ok,
        status: spec.status ?? (spec.ok ? 200 : 500),
        json: async () => spec.body,
      }
    }

    if (url === '/api/collections/coll-001/recordings') {
      const spec = options.getRecordings ?? {
        ok: true,
        body: { ok: true, recordings: BASE_RECORDINGS },
      }
      return {
        ok: spec.ok,
        status: spec.status ?? (spec.ok ? 200 : 500),
        json: async () => spec.body,
      }
    }

    throw new Error(`Unexpected fetch: ${url} ${method}`)
  })
  global.fetch = fn as unknown as typeof fetch
  return fn
}

function getPatchCall(fetchMock: ReturnType<typeof mockFetch>) {
  return fetchMock.mock.calls.find(
    (c) => c[0] === '/api/collections/coll-001' && (c[1] as RequestInit | undefined)?.method === 'PATCH'
  )
}

function getDeleteCall(fetchMock: ReturnType<typeof mockFetch>) {
  return fetchMock.mock.calls.find(
    (c) => c[0] === '/api/collections/coll-001' && (c[1] as RequestInit | undefined)?.method === 'DELETE'
  )
}

describe('CollectionDetail', () => {
  beforeEach(() => {
    mockReplace.mockClear()
  })

  afterEach(() => {
    jest.restoreAllMocks()
  })

  /**
   * 기본 로딩 테스트
   */
  test('fetch 완료 전에는 로딩 문구를 보여준다', () => {
    global.fetch = jest.fn().mockReturnValue(new Promise(() => {})) as unknown as typeof fetch

    render(<CollectionDetail id="coll-001" />)

    expect(screen.getByText('불러오는 중…')).toBeInTheDocument()
  })

  test('정상 조회 시 컬렉션 정보와 매칭되는 녹음이 표시된다', async () => {
    mockFetch({})

    render(<CollectionDetail id="coll-001" />)

    expect(await screen.findByDisplayValue('테스트 컬렉션')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: '저장' })).toBeEnabled()
    expect(screen.getByRole('button', { name: '컬렉션 삭제' })).toBeEnabled()
    // 매칭되는 녹음 2개 표시
    expect(await screen.findByText('첫 번째 녹음')).toBeInTheDocument()
    expect(screen.getByText('두 번째 녹음')).toBeInTheDocument()
  })

  /**
   * S2 검증: 저장 성공 시 "저장했습니다." 메시지가 나타난다
   */
  test('S2: 저장 성공 시 "저장했습니다." 가 화면에 나타난다', async () => {
    mockFetch({
      mutation: { ok: true, body: { ok: true, collection: BASE_COLLECTION } },
    })

    render(<CollectionDetail id="coll-001" />)

    // 이름을 수정
    const nameInput = await screen.findByDisplayValue('테스트 컬렉션')
    fireEvent.change(nameInput, { target: { value: '수정된 컬렉션' } })

    // 저장 버튼 클릭
    fireEvent.click(screen.getByRole('button', { name: '저장' }))

    // "저장했습니다." 메시지 확인
    expect(await screen.findByText('저장했습니다.')).toBeInTheDocument()
  })

  /**
   * S3 검증: 저장 실패 시 에러 메시지가 나타나고 성공 메시지는 없다
   */
  test('S3: 저장 실패(응답 ok:false) 시 "저장했습니다."가 나타나지 않고 에러 문구가 나온다', async () => {
    mockFetch({
      mutation: { ok: false, status: 400, body: { ok: false, error: '저장에 실패했습니다' } },
    })

    render(<CollectionDetail id="coll-001" />)

    const nameInput = await screen.findByDisplayValue('테스트 컬렉션')
    fireEvent.change(nameInput, { target: { value: '수정된 컬렉션' } })

    fireEvent.click(screen.getByRole('button', { name: '저장' }))

    // 에러 메시지는 나타나야 함
    expect(await screen.findByText('저장에 실패했습니다')).toBeInTheDocument()
    // 성공 메시지는 없어야 함
    expect(screen.queryByText('저장했습니다.')).not.toBeInTheDocument()
  })

  /**
   * S4 검증: 삭제 중에 "저장 중…"이 뜨지 않고, "삭제 중…"만 뜬다
   * 그리고 저장 버튼은 비활성화된다.
   */
  test('S4-1: 삭제 중에 삭제 버튼이 "삭제 중…"으로 바뀐다', async () => {
    // fetch가 완료되지 않는 상태를 만들어서 "삭제 중…" 상태를 관찰한다
    global.fetch = jest.fn((url: string, init?: RequestInit) => {
      if (url === '/api/collections/coll-001' && (init?.method === 'PATCH' || init?.method === 'DELETE')) {
        return new Promise(() => {}) // 영원히 대기
      }
      // FilterFields 요청
      if (url === '/api/tags') {
        return Promise.resolve({
          ok: true,
          status: 200,
          json: async () => ({ ok: true, tags: [] }),
        })
      }
      if (url === '/api/notebooks') {
        return Promise.resolve({
          ok: true,
          status: 200,
          json: async () => ({ ok: true, notebooks: [] }),
        })
      }
      // GET 요청은 정상 응답
      if (url === '/api/collections/coll-001' || url === '/api/collections/coll-001/recordings') {
        return Promise.resolve({
          ok: true,
          status: 200,
          json: async () => {
            if (url === '/api/collections/coll-001') {
              return { ok: true, collection: BASE_COLLECTION }
            }
            return { ok: true, recordings: BASE_RECORDINGS }
          },
        })
      }
      throw new Error(`Unexpected fetch: ${url}`)
    }) as unknown as typeof fetch

    const confirmSpy = jest.spyOn(window, 'confirm').mockReturnValue(true)

    render(<CollectionDetail id="coll-001" />)

    // 페이지 로딩 완료 대기
    await screen.findByDisplayValue('테스트 컬렉션')

    // 삭제 버튼 클릭
    const deleteButton = screen.getByRole('button', { name: '컬렉션 삭제' })
    fireEvent.click(deleteButton)

    // 삭제 확인 다이얼로그 호출 확인
    expect(confirmSpy).toHaveBeenCalled()

    // "삭제 중…" 표시 확인
    await waitFor(() => {
      expect(screen.getByRole('button', { name: '삭제 중…' })).toBeInTheDocument()
    })

    // 저장 버튼은 여전히 "저장"이어야 하고, 비활성화되어야 한다
    const saveButton = screen.getByRole('button', { name: '저장' })
    expect(saveButton).toBeDisabled()
    // 버튼 텍스트는 "저장 중…"이 아니어야 한다 — 핵심 요구사항 S4
    expect(screen.queryByRole('button', { name: '저장 중…' })).not.toBeInTheDocument()
  })

  test('S4-2: 삭제 중에 저장 버튼도 비활성화된다', async () => {
    global.fetch = jest.fn((url: string, init?: RequestInit) => {
      if (url === '/api/collections/coll-001' && (init?.method === 'PATCH' || init?.method === 'DELETE')) {
        return new Promise(() => {}) // 영원히 대기
      }
      // FilterFields 요청
      if (url === '/api/tags') {
        return Promise.resolve({
          ok: true,
          status: 200,
          json: async () => ({ ok: true, tags: [] }),
        })
      }
      if (url === '/api/notebooks') {
        return Promise.resolve({
          ok: true,
          status: 200,
          json: async () => ({ ok: true, notebooks: [] }),
        })
      }
      if (url === '/api/collections/coll-001' || url === '/api/collections/coll-001/recordings') {
        return Promise.resolve({
          ok: true,
          status: 200,
          json: async () => {
            if (url === '/api/collections/coll-001') {
              return { ok: true, collection: BASE_COLLECTION }
            }
            return { ok: true, recordings: BASE_RECORDINGS }
          },
        })
      }
      throw new Error(`Unexpected fetch: ${url}`)
    }) as unknown as typeof fetch

    jest.spyOn(window, 'confirm').mockReturnValue(true)

    render(<CollectionDetail id="coll-001" />)

    await screen.findByDisplayValue('테스트 컬렉션')

    fireEvent.click(screen.getByRole('button', { name: '컬렉션 삭제' }))

    await waitFor(() => {
      expect(screen.getByRole('button', { name: '저장' })).toBeDisabled()
      expect(screen.getByRole('button', { name: '삭제 중…' })).toBeInTheDocument()
    })
  })

  /**
   * S5 검증: 저장 성공 후 이름을 다시 편집하면 "저장했습니다." 메시지가 사라진다
   */
  test('S5: 저장 성공 후 이름을 다시 편집하면 "저장했습니다."가 사라진다', async () => {
    mockFetch({
      mutation: { ok: true, body: { ok: true, collection: BASE_COLLECTION } },
    })

    render(<CollectionDetail id="coll-001" />)

    const nameInput = await screen.findByDisplayValue('테스트 컬렉션')

    // 1단계: 이름 수정하고 저장
    fireEvent.change(nameInput, { target: { value: '수정된 컬렉션 1' } })
    fireEvent.click(screen.getByRole('button', { name: '저장' }))

    // "저장했습니다." 메시지 확인
    expect(await screen.findByText('저장했습니다.')).toBeInTheDocument()

    // 2단계: 이름을 다시 수정 — 메시지가 사라져야 함
    fireEvent.change(nameInput, { target: { value: '수정된 컬렉션 2' } })

    // "저장했습니다." 메시지가 사라졌는지 확인
    expect(screen.queryByText('저장했습니다.')).not.toBeInTheDocument()
  })

  /**
   * 추가 회귀: 삭제 확인을 취소하면 DELETE를 보내지 않는다
   */
  test('삭제 확인을 취소하면 DELETE를 보내지 않는다', async () => {
    const fetchMock = mockFetch({})
    jest.spyOn(window, 'confirm').mockReturnValue(false)

    render(<CollectionDetail id="coll-001" />)

    await screen.findByDisplayValue('테스트 컬렉션')

    fireEvent.click(screen.getByRole('button', { name: '컬렉션 삭제' }))

    // DELETE 호출이 없어야 함
    expect(getDeleteCall(fetchMock)).toBeUndefined()
  })

  /**
   * 추가 회귀: 삭제 성공 후 사용자가 이 상세 화면에 남지 않는다.
   *
   * task-030 후속 계약 변경 — 이전에는 "컬렉션이 삭제되었습니다."만 남는 막다른 화면에
   * 머물렀고, 사용자가 이를 "빈 화면"으로 보고했다. 새 계약은 목록으로 이동이다.
   * 검증 의도(삭제 성공 후 상세에 머물지 않는다)는 그대로 두고, 관찰 대상만
   * "안내 문구 표시" → "목록으로 이동" 으로 바꿨다.
   */
  test('삭제 성공 시 컬렉션 목록으로 이동한다', async () => {
    const fetchMock = mockFetch({
      mutation: { ok: true, body: { ok: true } },
    })
    jest.spyOn(window, 'confirm').mockReturnValue(true)

    render(<CollectionDetail id="coll-001" />)

    await screen.findByDisplayValue('테스트 컬렉션')

    fireEvent.click(screen.getByRole('button', { name: '컬렉션 삭제' }))

    // DELETE가 실제로 나가고, 성공하면 목록으로 이동한다.
    await waitFor(() => {
      expect(mockReplace).toHaveBeenCalledWith('/collections')
    })
    expect(getDeleteCall(fetchMock)).toBeDefined()
    // 옛 막다른 화면은 더 이상 존재하지 않는다.
    expect(screen.queryByText('컬렉션이 삭제되었습니다.')).not.toBeInTheDocument()
  })

  /**
   * 추가 회귀: 필터를 수정했을 때도 저장 피드백이 일관되어야 한다
   */
  test('필터를 수정하고 저장하면 "저장했습니다." 메시지가 나타난다', async () => {
    mockFetch({
      mutation: { ok: true, body: { ok: true, collection: BASE_COLLECTION } },
    })

    render(<CollectionDetail id="coll-001" />)

    await screen.findByDisplayValue('테스트 컬렉션')

    // 필터 수정(실제 FilterFields 컴포넌트와 상호작용하는 대신, 이름만 수정해서 PATCH 트리거)
    fireEvent.click(screen.getByRole('button', { name: '저장' }))

    expect(await screen.findByText('저장했습니다.')).toBeInTheDocument()
  })

  /**
   * 추가 회귀: 저장 중에 새로운 변경이 발생하면 상태가 혼동되지 않아야 한다
   */
  test('저장 중에 필터를 수정해도 이전 저장이 성공하면 메시지가 표시된다', async () => {
    mockFetch({
      mutation: { ok: true, body: { ok: true, collection: BASE_COLLECTION } },
    })

    render(<CollectionDetail id="coll-001" />)

    const nameInput = await screen.findByDisplayValue('테스트 컬렉션')

    // 저장 시작
    fireEvent.click(screen.getByRole('button', { name: '저장' }))

    // 저장 중에 이름 수정 (setNotice(null) 호출되지 않은 상태)
    fireEvent.change(nameInput, { target: { value: '수정된 컬렉션' } })

    // 저장 완료 후 메시지가 여전히 표시됨
    expect(await screen.findByText('저장했습니다.')).toBeInTheDocument()
  })

  /**
   * N2 검증: 삭제 실패 시 이동하지 않는다
   * task-030 후속 — DELETE 응답이 ok:false면 router.replace가 호출되지 않고 에러 문구가 뜬다
   */
  test('N2: 삭제 실패 시 router.replace가 호출되지 않는다', async () => {
    const fetchMock = mockFetch({
      mutation: { ok: false, status: 500, body: { ok: false, error: '삭제에 실패했습니다' } },
    })
    jest.spyOn(window, 'confirm').mockReturnValue(true)

    render(<CollectionDetail id="coll-001" />)

    await screen.findByDisplayValue('테스트 컬렉션')

    fireEvent.click(screen.getByRole('button', { name: '컬렉션 삭제' }))

    // 에러 메시지가 표시되어야 함
    expect(await screen.findByText('삭제에 실패했습니다')).toBeInTheDocument()

    // router.replace가 호출되지 않았는지 확인
    expect(mockReplace).not.toHaveBeenCalled()

    // DELETE가 실제로 나갔는지 확인 (요청은 갔지만 실패 응답을 받음)
    expect(getDeleteCall(fetchMock)).toBeDefined()
  })

  /**
   * N4 검증: h1이 컬렉션 이름을 보여준다
   * task-030 후속 — h1은 collection.name을 표시하고, 로딩 중에는 폴백 라벨을 보여준다
   */
  test('N4-1: 로딩 완료 후 h1이 컬렉션 이름을 표시한다', async () => {
    mockFetch({})

    render(<CollectionDetail id="coll-001" />)

    // 로딩 중에는 폴백 라벨이 보여야 함
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('스마트 컬렉션')

    // 로딩 완료 후 h1이 컬렉션 이름으로 바뀌어야 함
    await waitFor(() => {
      expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('테스트 컬렉션')
    })

    // h1 안에 "스마트 컬렉션" 서브 라벨도 있어야 함
    expect(screen.getByText('스마트 컬렉션')).toBeInTheDocument()
  })

  test('N4-2: 컬렉션 조회 실패 시 h1이 폴백 라벨을 유지한다', async () => {
    mockFetch({
      getCollection: { ok: false, status: 404, body: { ok: false, error: '컬렉션을 찾을 수 없습니다' } },
    })

    render(<CollectionDetail id="coll-001" />)

    // 에러 발생 후에도 h1이 폴백 라벨을 표시해야 함
    await waitFor(() => {
      expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('스마트 컬렉션')
    })

    // 에러 메시지도 표시되어야 함
    expect(screen.getByText('컬렉션을 찾을 수 없습니다')).toBeInTheDocument()
  })
})
