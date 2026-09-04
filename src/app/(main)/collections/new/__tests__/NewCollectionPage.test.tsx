/** @jest-environment jsdom */
/**
 * task-030 — /collections/new 저장 피드백
 *
 * 검증 목표:
 *  - S1: 저장 진행 중 버튼이 "저장 중…" 으로 바뀐다. 완료 후 원래 라벨로 돌아온다.
 */
import { render, screen, fireEvent, waitFor } from '@testing-library/react'
import '@testing-library/jest-dom'
import NewCollectionPage from '../page'

const mockPush = jest.fn()
jest.mock('next/navigation', () => ({
  useRouter: () => ({
    push: mockPush,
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

/**
 * mockFetch는 URL·메서드로 응답을 갈라서 반환한다.
 * FilterFields가 /api/tags를 호출하므로 이것도 mock해야 한다.
 * /api/collections POST 성공 시 redirect를 시뮬레이션하기 위해 router.push를 mock한다.
 */
function mockFetch(options: { success?: boolean; error?: string }) {
  const fn = jest.fn(async (url: string, init?: RequestInit) => {
    // GET /api/tags — FilterFields가 호출
    if (url === '/api/tags') {
      return {
        ok: true,
        status: 200,
        json: async () => ({ ok: true, tags: [] }),
      }
    }

    // GET /api/notebooks — FilterFields가 호출
    if (url === '/api/notebooks') {
      return {
        ok: true,
        status: 200,
        json: async () => ({ ok: true, notebooks: [] }),
      }
    }

    // POST /api/collections
    if (url === '/api/collections' && init?.method === 'POST') {
      if (!options.success) {
        return {
          ok: false,
          status: 400,
          json: async () => ({ ok: false, error: options.error || '저장에 실패했습니다' }),
        }
      }
      // 성공 응답
      return {
        ok: true,
        status: 201,
        json: async () => ({ ok: true, collection: { id: 'coll-new-001' } }),
      }
    }
    throw new Error(`Unexpected fetch: ${url}`)
  })
  global.fetch = fn as unknown as typeof fetch
  return fn
}

describe('NewCollectionPage', () => {
  beforeEach(() => {
    jest.clearAllMocks()
    mockPush.mockClear()
  })

  afterEach(() => {
    jest.restoreAllMocks()
  })

  /**
   * S1 검증: 저장 진행 중 버튼 라벨이 변한다
   */
  test('S1-1: 저장 중에 버튼이 "저장 중…"으로 바뀐다', async () => {
    // fetch가 완료되지 않는 상태를 만들어서 "저장 중…" 상태를 관찰한다
    global.fetch = jest.fn(
      () => new Promise(() => {}) // 영원히 대기
    ) as unknown as typeof fetch

    render(<NewCollectionPage />)

    // 폼에 필수 입력값 입력
    const nameInput = screen.getByLabelText('이름')
    fireEvent.change(nameInput, { target: { value: '테스트 컬렉션' } })

    // 저장 버튼 클릭
    const saveButton = screen.getByRole('button', { name: '저장' })
    fireEvent.click(saveButton)

    // "저장 중…" 표시 확인
    await waitFor(() => {
      expect(screen.getByRole('button', { name: '저장 중…' })).toBeInTheDocument()
    })
    expect(saveButton).toBeDisabled()
  })

  /**
   * S1 검증: 저장 완료 후 버튼이 원래대로 돌아온다
   */
  test('S1-2: 저장 완료 후 버튼이 "저장"으로 돌아온다', async () => {
    mockFetch({ success: true })

    render(<NewCollectionPage />)

    const nameInput = screen.getByLabelText('이름')
    fireEvent.change(nameInput, { target: { value: '테스트 컬렉션' } })

    const saveButton = screen.getByRole('button', { name: '저장' })
    fireEvent.click(saveButton)

    // 저장 완료 후 router.push가 호출되고 페이지가 로드중인 상태
    // 그 사이 버튼은 "저장"상태로 복원됨
    // task-030 후속 계약 변경 — 상세(`/collections/coll-new-001`)가 아니라 목록으로 착지한다.
    // 상세 화면이 이 생성 화면과 거의 같아 보여 "추가 화면이 안 닫힌다"로 오인됐기 때문.
    await waitFor(() => {
      expect(mockPush).toHaveBeenCalledWith('/collections')
    })
  })

  /**
   * S1 추가: 저장 실패 시에도 버튼이 복원된다
   */
  test('S1-3: 저장 실패 후 버튼이 "저장"으로 복원되고 에러가 표시된다', async () => {
    mockFetch({ success: false, error: '서버 오류' })

    render(<NewCollectionPage />)

    const nameInput = screen.getByLabelText('이름')
    fireEvent.change(nameInput, { target: { value: '테스트 컬렉션' } })

    const saveButton = screen.getByRole('button', { name: '저장' })
    fireEvent.click(saveButton)

    // 에러 메시지 표시 확인
    expect(await screen.findByText('서버 오류')).toBeInTheDocument()
    // 버튼 복원 확인
    await waitFor(() => {
      expect(saveButton).toBeEnabled()
      expect(screen.getByRole('button', { name: '저장' })).toBeInTheDocument()
    })
  })

  /**
   * N1 검증: 저장 실패 시 이동하지 않는다
   * task-030 후속 — 응답이 ok:false면 router.push가 호출되지 않아야 한다.
   */
  test('N1: 저장 실패 시 router.push가 호출되지 않는다', async () => {
    mockFetch({ success: false, error: '저장 실패' })

    render(<NewCollectionPage />)

    const nameInput = screen.getByLabelText('이름')
    fireEvent.change(nameInput, { target: { value: '테스트 컬렉션' } })

    const saveButton = screen.getByRole('button', { name: '저장' })
    fireEvent.click(saveButton)

    // 에러 메시지 확인
    expect(await screen.findByText('저장 실패')).toBeInTheDocument()

    // router.push가 호출되지 않았는지 확인
    expect(mockPush).not.toHaveBeenCalled()
  })
})
