/** @jest-environment jsdom */
/**
 * task-031 §2-C QA — 녹음 상세의 노트북 지정·변경·해제 패널.
 *
 * 검증 목표(QA S7):
 *  - 저장 중에는 버튼이 "저장 중…"으로 바뀌고, 성공하면 "저장했습니다."를 보여준다
 *    (task-030에서 고정한 관례 — `NewCollectionPage`/`KnowledgeDetail`과 동일 패턴).
 *  - `(없음)`을 고르고 저장하면 PATCH 본문에 `notebookId: null`을 **명시적으로** 보낸다
 *    (undefined로 키를 빼면 서버가 400으로 거부하므로, 키 자체가 있어야 한다 — route.ts 계약).
 *  - `/api/notebooks` 목록 조회 실패해도 패널 자체는 렌더된다(선택 입력이므로 화면을 막지 않음).
 *
 * `TagPanel.test.tsx`의 URL·메서드 분기 fetch mock 패턴을 재사용한다.
 */
import { render, screen, fireEvent, waitFor } from '@testing-library/react'
import '@testing-library/jest-dom'
import NotebookPanel from '../NotebookPanel'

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

function setupFetch(overrides: { notebooks?: Spec | 'reject'; patch?: Spec } = {}) {
  const fn = jest.fn(async (url: string, init?: RequestInit) => {
    const method = init?.method ?? 'GET'
    if (url === '/api/notebooks') {
      if (overrides.notebooks === 'reject') throw new Error('network down')
      return jsonRes(overrides.notebooks ?? { ok: true, body: { ok: true, notebooks: NOTEBOOKS } })
    }
    if (url === '/api/recordings/rec-1' && method === 'PATCH') {
      return jsonRes(overrides.patch ?? { ok: true, body: { ok: true, recording: { id: 'rec-1', notebookId: null } } })
    }
    throw new Error(`unexpected fetch: ${method} ${url}`)
  })
  global.fetch = fn as unknown as typeof fetch
  return fn
}

function patchCallOf(fetchMock: ReturnType<typeof setupFetch>) {
  return fetchMock.mock.calls.find(
    ([url, init]) => url === '/api/recordings/rec-1' && (init as RequestInit | undefined)?.method === 'PATCH',
  )
}

function patchBodyOf(fetchMock: ReturnType<typeof setupFetch>): Record<string, unknown> {
  const call = patchCallOf(fetchMock)
  if (!call) throw new Error('PATCH가 호출되지 않았습니다')
  return JSON.parse((call[1] as RequestInit).body as string)
}

describe('NotebookPanel — 노트북 지정·변경·해제(task-031 §2-C)', () => {
  afterEach(() => {
    jest.restoreAllMocks()
  })

  test('현재 소속 노트북이 선택된 채로 렌더된다', async () => {
    setupFetch()

    render(<NotebookPanel recordingId="rec-1" initialNotebookId="nb2" />)

    await waitFor(() => expect(screen.getByRole('combobox')).toHaveValue('nb2'))
  })

  test('노트북 목록 조회가 실패해도 패널은 렌더되고 저장 버튼은 계속 활성 상태다', async () => {
    setupFetch({ notebooks: 'reject' })

    render(<NotebookPanel recordingId="rec-1" initialNotebookId={null} />)

    expect(await screen.findByText('아직 만든 노트북이 없습니다. 「노트북」 메뉴에서 먼저 만들어 주세요.')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: '저장' })).toBeEnabled()
  })

  test('저장 중에는 버튼이 "저장 중…"으로 바뀌고 비활성화된다', async () => {
    // PATCH가 끝나지 않는 상태를 만들어 "저장 중…" 상태를 관찰한다(NewCollectionPage S1과 동일 기법).
    const fn = jest.fn(async (url: string, init?: RequestInit) => {
      const method = init?.method ?? 'GET'
      if (url === '/api/notebooks') return jsonRes({ ok: true, body: { ok: true, notebooks: NOTEBOOKS } })
      if (url === '/api/recordings/rec-1' && method === 'PATCH') return new Promise(() => {}) // 영원히 대기
      throw new Error(`unexpected fetch: ${method} ${url}`)
    })
    global.fetch = fn as unknown as typeof fetch

    render(<NotebookPanel recordingId="rec-1" initialNotebookId={null} />)
    await waitFor(() => expect(screen.getByRole('combobox')).toBeInTheDocument())

    fireEvent.click(screen.getByRole('button', { name: '저장' }))

    await waitFor(() => {
      expect(screen.getByRole('button', { name: '저장 중…' })).toBeDisabled()
    })
  })

  test('저장 성공 시 "저장했습니다."를 보여주고 버튼이 원래대로 돌아온다', async () => {
    setupFetch()

    render(<NotebookPanel recordingId="rec-1" initialNotebookId={null} />)
    await waitFor(() => expect(screen.getByRole('combobox')).toBeInTheDocument())

    fireEvent.click(screen.getByRole('button', { name: '저장' }))

    expect(await screen.findByText('저장했습니다.')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: '저장' })).toBeEnabled()
  })

  test('(없음)을 고르고 저장하면 notebookId: null을 명시적으로 보낸다(undefined로 키를 빼지 않는다)', async () => {
    const fetchMock = setupFetch()

    render(<NotebookPanel recordingId="rec-1" initialNotebookId="nb1" />)
    await waitFor(() => expect(screen.getByRole('combobox')).toHaveValue('nb1'))

    fireEvent.change(screen.getByRole('combobox'), { target: { value: '' } })
    fireEvent.click(screen.getByRole('button', { name: '저장' }))

    await waitFor(() => expect(patchCallOf(fetchMock)).toBeDefined())
    const body = patchBodyOf(fetchMock)
    expect(body).toHaveProperty('notebookId')
    expect(body.notebookId).toBeNull()
  })

  test('다른 노트북을 고르고 저장하면 그 id를 보낸다', async () => {
    const fetchMock = setupFetch()

    render(<NotebookPanel recordingId="rec-1" initialNotebookId={null} />)
    await waitFor(() => expect(screen.getByRole('combobox')).toBeInTheDocument())

    fireEvent.change(screen.getByRole('combobox'), { target: { value: 'nb2' } })
    fireEvent.click(screen.getByRole('button', { name: '저장' }))

    await waitFor(() => expect(patchCallOf(fetchMock)).toBeDefined())
    expect(patchBodyOf(fetchMock)).toEqual({ notebookId: 'nb2' })
  })

  test('저장 실패 시 서버 사유를 보여주고 "저장했습니다."는 뜨지 않는다', async () => {
    setupFetch({ patch: { ok: false, status: 400, body: { ok: false, error: 'notebookId가 존재하지 않습니다' } } })

    render(<NotebookPanel recordingId="rec-1" initialNotebookId={null} />)
    await waitFor(() => expect(screen.getByRole('combobox')).toBeInTheDocument())

    fireEvent.click(screen.getByRole('button', { name: '저장' }))

    expect(await screen.findByText('notebookId가 존재하지 않습니다')).toBeInTheDocument()
    expect(screen.queryByText('저장했습니다.')).not.toBeInTheDocument()
  })

  test('선택을 다시 바꾸면 이전 저장 알림이 지워진다(task-030 §4 — 낡은 알림이 남는 것 방지)', async () => {
    setupFetch()

    render(<NotebookPanel recordingId="rec-1" initialNotebookId={null} />)
    await waitFor(() => expect(screen.getByRole('combobox')).toBeInTheDocument())

    fireEvent.click(screen.getByRole('button', { name: '저장' }))
    expect(await screen.findByText('저장했습니다.')).toBeInTheDocument()

    fireEvent.change(screen.getByRole('combobox'), { target: { value: 'nb1' } })
    expect(screen.queryByText('저장했습니다.')).not.toBeInTheDocument()
  })
})
