/** @jest-environment jsdom */
/**
 * task-023 항목 B — 렌더 스모크 테스트 (파일 input 포함)
 *
 * task-031 §2-B QA(S6) — 업로드 화면의 노트북 선택. `POST /api/recordings`는 이미
 * notebookId를 받아 소유권 검증까지 하므로(task-011 항목6), 이 화면의 책임은 **선택했을
 * 때만** `notebookId`를 폼에 실어 보내는 것이다 — `(없음)`을 고르면 필드 자체를 보내지
 * 않아야 한다(서버가 `undefined` 아니라 "필드 없음"으로 미지정을 판단하므로, 빈 문자열을
 * 보내면 다른 의미가 될 수 있다).
 */
import { render, screen, fireEvent, waitFor } from '@testing-library/react'
import '@testing-library/jest-dom'
import RecordingsUploadPage from '../page'
import { TOUCH_FIELD_TEXT } from '@/components/nav/touchTarget'

const mockPush = jest.fn()
jest.mock('next/navigation', () => ({
  useRouter: () => ({ push: mockPush }),
}))

const NOTEBOOKS = [
  { id: 'nb1', name: '업무' },
  { id: 'nb2', name: '개인' },
]

interface Spec {
  ok: boolean
  status?: number
  body: unknown
}

function jsonRes(spec: Spec) {
  return { ok: spec.ok, status: spec.status ?? (spec.ok ? 200 : 500), json: async () => spec.body }
}

function setupFetch(overrides: { upload?: Spec } = {}) {
  const fn = jest.fn(async (url: string, init?: RequestInit) => {
    const method = init?.method ?? 'GET'
    if (url === '/api/notebooks') return jsonRes({ ok: true, body: { ok: true, notebooks: NOTEBOOKS } })
    if (url === '/api/recordings' && method === 'POST') {
      return jsonRes(overrides.upload ?? { ok: true, body: { ok: true, id: 'rec-new' } })
    }
    throw new Error(`unexpected fetch: ${method} ${url}`)
  })
  global.fetch = fn as unknown as typeof fetch
  return fn
}

function uploadCallOf(fetchMock: ReturnType<typeof setupFetch>) {
  return fetchMock.mock.calls.find(([url, init]) => url === '/api/recordings' && (init as RequestInit | undefined)?.method === 'POST')
}

function selectFile() {
  const file = new File(['fake-audio-bytes'], 'test.wav', { type: 'audio/wav' })
  fireEvent.change(screen.getByLabelText('녹음 파일'), { target: { files: [file] } })
}

describe('RecordingsUploadPage', () => {
  afterEach(() => {
    jest.restoreAllMocks()
    mockPush.mockClear()
  })

  test('모듈이 정상 import된다', () => {
    expect(RecordingsUploadPage).toBeDefined()
  })

  test('노트북 목록이 로드되면 선택지로 보여준다(기본값은 (없음))', async () => {
    setupFetch()

    render(<RecordingsUploadPage />)

    const select = screen.getByRole('combobox')
    await waitFor(() => expect(screen.getAllByRole('option')).toHaveLength(3)) // (없음) + 2개
    expect(select).toHaveValue('')
    expect(screen.getByRole('option', { name: '(없음)' })).toBeInTheDocument()
    expect(screen.getByRole('option', { name: '업무' })).toBeInTheDocument()
  })

  /**
   * task-037 native-select — iOS Safari는 폰트 16px 미만인 폼 컨트롤에 포커스가 가면 페이지를
   * 자동 확대한다. `<select>`가 모바일 기본 폭에서 16px(`text-base`) 이상임을 고정한다.
   * jsdom은 Tailwind CSS를 계산하지 않으므로 실제 px가 아니라 **클래스 계약**을 검증한다 —
   * 상수(`TOUCH_FIELD_TEXT`)가 `text-base`로 시작하고, `<select>`가 그 상수를 쓰는지.
   */
  test('native-select — 셀렉트는 모바일에서 16px 이상(text-base) 폰트를 쓴다', async () => {
    // 상수 자체의 계약: 모바일 기본값이 16px, sm: 이상에서만 축소
    expect(TOUCH_FIELD_TEXT.split(' ')).toContain('text-base')
    expect(TOUCH_FIELD_TEXT).not.toMatch(/(^|\s)text-(xs|sm)(\s|$)/)

    setupFetch()
    render(<RecordingsUploadPage />)

    const select = screen.getByRole('combobox')
    // 노트북 fetch가 끝나기 전에 단언하면 act() 경고가 나므로 로드 완료를 기다린다
    await waitFor(() => expect(screen.getAllByRole('option')).toHaveLength(3))
    for (const cls of TOUCH_FIELD_TEXT.split(' ')) {
      expect(select).toHaveClass(cls)
    }
  })

  test('S6 — 노트북을 (없음)으로 두고 업로드하면 notebookId 필드 자체를 보내지 않는다', async () => {
    const fetchMock = setupFetch()

    render(<RecordingsUploadPage />)
    await waitFor(() => expect(screen.getAllByRole('option')).toHaveLength(3))

    selectFile()
    fireEvent.click(screen.getByRole('button', { name: '업로드 및 전사 시작' }))

    await waitFor(() => expect(uploadCallOf(fetchMock)).toBeDefined())
    const form = uploadCallOf(fetchMock)![1]!.body as FormData
    expect(form.has('notebookId')).toBe(false)
    await waitFor(() => expect(mockPush).toHaveBeenCalledWith('/recordings/rec-new'))
  })

  test('S6 — 노트북을 고르고 업로드하면 그 id를 notebookId로 보낸다', async () => {
    const fetchMock = setupFetch()

    render(<RecordingsUploadPage />)
    await waitFor(() => expect(screen.getAllByRole('option')).toHaveLength(3))

    selectFile()
    fireEvent.change(screen.getByRole('combobox'), { target: { value: 'nb2' } })
    fireEvent.click(screen.getByRole('button', { name: '업로드 및 전사 시작' }))

    await waitFor(() => expect(uploadCallOf(fetchMock)).toBeDefined())
    const form = uploadCallOf(fetchMock)![1]!.body as FormData
    expect(form.get('notebookId')).toBe('nb2')
  })

  test('파일을 고르지 않으면 업로드 요청 자체를 보내지 않는다', async () => {
    const fetchMock = setupFetch()

    render(<RecordingsUploadPage />)
    await waitFor(() => expect(screen.getAllByRole('option')).toHaveLength(3))

    fireEvent.click(screen.getByRole('button', { name: '업로드 및 전사 시작' }))

    expect(await screen.findByText('업로드할 파일을 선택하세요')).toBeInTheDocument()
    expect(uploadCallOf(fetchMock)).toBeUndefined()
  })

  test('노트북 목록 조회가 실패해도 파일 업로드 자체는 계속 가능하다(선택 입력)', async () => {
    const fn = jest.fn(async (url: string, init?: RequestInit) => {
      const method = init?.method ?? 'GET'
      if (url === '/api/notebooks') throw new Error('network down')
      if (url === '/api/recordings' && method === 'POST') return jsonRes({ ok: true, body: { ok: true, id: 'rec-new' } })
      throw new Error(`unexpected fetch: ${method} ${url}`)
    })
    global.fetch = fn as unknown as typeof fetch

    render(<RecordingsUploadPage />)
    selectFile()
    fireEvent.click(screen.getByRole('button', { name: '업로드 및 전사 시작' }))

    await waitFor(() => expect(mockPush).toHaveBeenCalledWith('/recordings/rec-new'))
    // 옵션은 '(없음)' 하나만 남는다(목록 조회 실패로 채워지지 않음).
    expect(screen.getAllByRole('option')).toHaveLength(1)
  })
})
