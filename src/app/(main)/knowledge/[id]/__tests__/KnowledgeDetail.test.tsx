/** @jest-environment jsdom */
/**
 * task-015 IMP-004 — `/knowledge/[id]` 상세·수정·삭제 화면.
 *
 * 회귀로 고정하려는 핵심:
 *  - 삭제 확인 다이얼로그가 "vault 노트 + Ask 색인까지 정리된다"는 파급 범위를 미리 알린다
 *    (라우트가 removeKnowledgeNoteFile·deleteKnowledgeSourceFromKb를 함께 호출하므로,
 *     사용자에게 DB 행만 지워지는 것처럼 보이면 안 된다)
 *  - PATCH는 빈 문자열을 "변경 없음"으로 무시하므로(knowledge-sources/[id]/route.ts:75,81),
 *    제목·본문을 공백으로 비운 저장은 서버에 도달하기 전에 클라이언트가 막는다
 *  - 노트북 목록(`/api/notebooks`) 조회 실패가 본문 수정을 막지 않는다(선택 입력)
 * `templates/[id]/__tests__/TemplateDetail.test.tsx`의 next/link mock·fetch mock 패턴을 재사용한다.
 */
import { render, screen, fireEvent, waitFor } from '@testing-library/react'
import '@testing-library/jest-dom'
import KnowledgeDetail from '../KnowledgeDetail.client'

jest.mock('next/link', () => {
  const MockLink = ({ href, children, ...rest }: { href: string; children: React.ReactNode }) => (
    <a href={href} {...rest}>
      {children}
    </a>
  )
  MockLink.displayName = 'MockNextLink'
  return MockLink
})

const BASE_SOURCE = {
  id: 'k1',
  title: '사내 위키 발췌',
  content: '분배기는 C 큐 기반으로 동작한다.',
  sourceType: 'MANUAL',
  originRef: null,
  createdAt: '2026-01-01T00:00:00.000Z',
  notebook: { id: 'nb1', name: '업무' },
  tags: [
    { id: 'tg1', name: '참고자료', namespace: null },
    { id: 'tg2', name: '회의', namespace: null },
  ],
}

const NOTEBOOKS = [
  { id: 'nb1', name: '업무' },
  { id: 'nb2', name: '개인' },
]

const DELETE_CONFIRM =
  '이 지식을 삭제하시겠습니까? Obsidian vault 노트와 Ask 검색 색인도 함께 정리되며 되돌릴 수 없습니다.'

/**
 * 상세 화면은 마운트 시 두 곳을 병렬 조회한다(`/api/knowledge-sources/[id]`, `/api/notebooks`).
 * URL로 갈라서 응답하고, 상세 URL의 비-GET 요청만 `mutation` 응답으로 돌린다.
 */
function mockFetch(options: {
  get: { ok: boolean; status?: number; body: unknown }
  notebooks?: { ok: boolean; status?: number; body: unknown } | 'reject'
  mutation?: { ok: boolean; status?: number; body: unknown }
}) {
  const fn = jest.fn(async (url: string, init?: RequestInit) => {
    if (url === '/api/notebooks') {
      if (options.notebooks === 'reject') throw new Error('network down')
      const spec = options.notebooks ?? { ok: true, body: { ok: true, notebooks: NOTEBOOKS } }
      return { ok: spec.ok, status: spec.status ?? (spec.ok ? 200 : 500), json: async () => spec.body }
    }
    const spec = !init?.method || init.method === 'GET' ? options.get : (options.mutation ?? options.get)
    return {
      ok: spec.ok,
      status: spec.status ?? (spec.ok ? 200 : 500),
      json: async () => spec.body,
    }
  })
  global.fetch = fn as unknown as typeof fetch
  return fn
}

function patchCallOf(fetchMock: ReturnType<typeof mockFetch>) {
  return fetchMock.mock.calls.find((c) => (c[1] as RequestInit | undefined)?.method === 'PATCH')
}

describe('KnowledgeDetail', () => {
  afterEach(() => {
    jest.restoreAllMocks()
  })

  test('fetch 완료 전에는 로딩 문구를 보여준다', () => {
    global.fetch = jest.fn().mockReturnValue(new Promise(() => {})) as unknown as typeof fetch

    render(<KnowledgeDetail id="k1" />)

    expect(screen.getByText('불러오는 중…')).toBeInTheDocument()
  })

  test('조회 실패 시 서버 사유를 그대로 보여주고 폼을 렌더하지 않는다', async () => {
    mockFetch({ get: { ok: false, status: 404, body: { ok: false, error: 'not found' } } })

    render(<KnowledgeDetail id="k1" />)

    expect(await screen.findByText('not found')).toBeInTheDocument()
    expect(screen.queryByText('불러오는 중…')).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: '변경 저장' })).not.toBeInTheDocument()
  })

  test('조회 중 예외가 나면 일반 오류 문구로 대체한다', async () => {
    global.fetch = jest.fn(async () => {
      throw new Error('boom')
    }) as unknown as typeof fetch

    render(<KnowledgeDetail id="k1" />)

    expect(await screen.findByText('불러오는 중 오류가 발생했습니다')).toBeInTheDocument()
  })

  test('정상 조회 시 제목·본문·태그·노트북이 편집 가능한 폼에 채워진다', async () => {
    mockFetch({ get: { ok: true, body: { ok: true, knowledgeSource: BASE_SOURCE } } })

    render(<KnowledgeDetail id="k1" />)

    expect(await screen.findByDisplayValue('사내 위키 발췌')).toBeEnabled()
    expect(screen.getByDisplayValue('분배기는 C 큐 기반으로 동작한다.')).toBeInTheDocument()
    // 태그는 쉼표 결합 문자열로 편집한다(저장 시 다시 배열로 분해).
    expect(screen.getByDisplayValue('참고자료, 회의')).toBeInTheDocument()
    expect(screen.getByText('직접 입력')).toBeInTheDocument()
    // 노트북 셀렉트는 별도 조회(`/api/notebooks`) 결과가 도착한 뒤 현재 노트북이 선택돼 있어야 한다.
    await waitFor(() => expect(screen.getByRole('combobox')).toHaveValue('nb1'))
    expect(screen.getByRole('button', { name: '변경 저장' })).toBeEnabled()
    expect(screen.getByRole('button', { name: '지식 삭제' })).toBeEnabled()
  })

  test('노트북 목록 조회가 실패해도 본문 수정은 계속 가능하다', async () => {
    mockFetch({ get: { ok: true, body: { ok: true, knowledgeSource: BASE_SOURCE } }, notebooks: 'reject' })

    render(<KnowledgeDetail id="k1" />)

    expect(await screen.findByDisplayValue('사내 위키 발췌')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: '변경 저장' })).toBeEnabled()
    // 옵션은 '지정 안 함' 하나만 남고, 에러 배너로 승격되지 않는다.
    expect(screen.getAllByRole('option')).toHaveLength(1)
    expect(screen.queryByText('불러오는 중 오류가 발생했습니다')).not.toBeInTheDocument()
  })

  test('변경 저장은 PATCH로 정규화된 본문을 보내고 성공 안내를 남긴다', async () => {
    const fetchMock = mockFetch({
      get: { ok: true, body: { ok: true, knowledgeSource: BASE_SOURCE } },
      mutation: { ok: true, body: { ok: true, truncated: false } },
    })

    render(<KnowledgeDetail id="k1" />)

    fireEvent.change(await screen.findByDisplayValue('사내 위키 발췌'), {
      target: { value: '  사내 위키 발췌(정정)  ' },
    })
    fireEvent.change(screen.getByDisplayValue('참고자료, 회의'), { target: { value: '참고자료,  회의 , ' } })
    await waitFor(() => expect(screen.getByRole('combobox')).toHaveValue('nb1'))
    fireEvent.change(screen.getByRole('combobox'), { target: { value: 'nb2' } })
    fireEvent.click(screen.getByRole('button', { name: '변경 저장' }))

    expect(await screen.findByText('저장했습니다.')).toBeInTheDocument()
    const patchCall = patchCallOf(fetchMock)
    expect(patchCall).toBeDefined()
    expect(patchCall![0]).toBe('/api/knowledge-sources/k1')
    expect(JSON.parse((patchCall![1] as RequestInit).body as string)).toEqual({
      title: '사내 위키 발췌(정정)',
      content: '분배기는 C 큐 기반으로 동작한다.',
      notebookId: 'nb2',
      tagNames: ['참고자료', '회의'],
    })
  })

  test("노트북을 '지정 안 함'으로 되돌리면 notebookId를 null로 보낸다", async () => {
    const fetchMock = mockFetch({
      get: { ok: true, body: { ok: true, knowledgeSource: BASE_SOURCE } },
      mutation: { ok: true, body: { ok: true } },
    })

    render(<KnowledgeDetail id="k1" />)

    await screen.findByDisplayValue('사내 위키 발췌')
    await waitFor(() => expect(screen.getByRole('combobox')).toHaveValue('nb1'))
    fireEvent.change(screen.getByRole('combobox'), { target: { value: '' } })
    fireEvent.click(screen.getByRole('button', { name: '변경 저장' }))

    expect(await screen.findByText('저장했습니다.')).toBeInTheDocument()
    expect(JSON.parse((patchCallOf(fetchMock)![1] as RequestInit).body as string)).toMatchObject({
      notebookId: null,
    })
  })

  test('본문이 잘렸다는 응답(truncated)은 안내 문구를 달리한다', async () => {
    mockFetch({
      get: { ok: true, body: { ok: true, knowledgeSource: BASE_SOURCE } },
      mutation: { ok: true, body: { ok: true, truncated: true } },
    })

    render(<KnowledgeDetail id="k1" />)

    await screen.findByDisplayValue('사내 위키 발췌')
    fireEvent.click(screen.getByRole('button', { name: '변경 저장' }))

    expect(await screen.findByText('저장했습니다. 내용이 너무 길어 일부가 잘렸습니다.')).toBeInTheDocument()
  })

  test('제목을 공백으로 비운 저장은 PATCH를 보내지 않고 막는다', async () => {
    // PATCH가 빈 문자열을 "변경 없음"으로 무시하므로(route.ts), 서버에 보내면 사용자는
    // 지웠다고 착각한 채 옛 제목이 남는다 — 클라이언트가 먼저 막는 것이 회귀 대상.
    const fetchMock = mockFetch({
      get: { ok: true, body: { ok: true, knowledgeSource: BASE_SOURCE } },
      mutation: { ok: true, body: { ok: true } },
    })

    render(<KnowledgeDetail id="k1" />)

    fireEvent.change(await screen.findByDisplayValue('사내 위키 발췌'), { target: { value: '   ' } })
    fireEvent.click(screen.getByRole('button', { name: '변경 저장' }))

    expect(await screen.findByText('제목과 본문은 비울 수 없습니다')).toBeInTheDocument()
    expect(patchCallOf(fetchMock)).toBeUndefined()
  })

  test('본문을 공백으로 비운 저장도 동일하게 막는다', async () => {
    const fetchMock = mockFetch({
      get: { ok: true, body: { ok: true, knowledgeSource: BASE_SOURCE } },
      mutation: { ok: true, body: { ok: true } },
    })

    render(<KnowledgeDetail id="k1" />)

    await screen.findByDisplayValue('사내 위키 발췌')
    fireEvent.change(screen.getByDisplayValue('분배기는 C 큐 기반으로 동작한다.'), { target: { value: ' \n ' } })
    fireEvent.click(screen.getByRole('button', { name: '변경 저장' }))

    expect(await screen.findByText('제목과 본문은 비울 수 없습니다')).toBeInTheDocument()
    expect(patchCallOf(fetchMock)).toBeUndefined()
  })

  test('저장이 거부되면 서버 사유를 보여준다', async () => {
    mockFetch({
      get: { ok: true, body: { ok: true, knowledgeSource: BASE_SOURCE } },
      mutation: { ok: false, status: 400, body: { ok: false, error: 'notebookId가 올바르지 않습니다' } },
    })

    render(<KnowledgeDetail id="k1" />)

    await screen.findByDisplayValue('사내 위키 발췌')
    fireEvent.click(screen.getByRole('button', { name: '변경 저장' }))

    expect(await screen.findByText('notebookId가 올바르지 않습니다')).toBeInTheDocument()
    expect(screen.queryByText('저장했습니다.')).not.toBeInTheDocument()
  })

  test('삭제는 파급 범위를 알린 뒤 확인받고 DELETE를 보낸다', async () => {
    const fetchMock = mockFetch({
      get: { ok: true, body: { ok: true, knowledgeSource: BASE_SOURCE } },
      mutation: { ok: true, body: { ok: true } },
    })
    const confirmSpy = jest.spyOn(window, 'confirm').mockReturnValue(true)

    render(<KnowledgeDetail id="k1" />)

    fireEvent.click(await screen.findByRole('button', { name: '지식 삭제' }))

    expect(await screen.findByText('지식이 삭제되었습니다.')).toBeInTheDocument()
    // 확인 문구가 vault 노트·Ask 색인 정리까지 명시해야 한다(라우트의 실제 연쇄 정리 범위).
    expect(confirmSpy).toHaveBeenCalledWith(DELETE_CONFIRM)
    expect(fetchMock).toHaveBeenCalledWith('/api/knowledge-sources/k1', { method: 'DELETE' })
    // 삭제 후에는 편집 폼이 사라지고 목록 복귀 링크만 남는다.
    // (task-023 B-5 — 이 화면 전용 "지식 목록으로" 링크를 공용 `BackLink`로 교체했다.
    //  검증 의도는 그대로고 링크의 접근성 이름만 `지식 목록`으로 바뀐다 — `BackLink`의
    //  화살표 `←`는 `aria-hidden`이라 이름에 포함되지 않는다.)
    expect(screen.queryByRole('button', { name: '변경 저장' })).not.toBeInTheDocument()
    expect(screen.getByRole('link', { name: '지식 목록' })).toHaveAttribute('href', '/knowledge')
  })

  test('확인 다이얼로그를 취소하면 DELETE를 보내지 않는다', async () => {
    const fetchMock = mockFetch({ get: { ok: true, body: { ok: true, knowledgeSource: BASE_SOURCE } } })
    jest.spyOn(window, 'confirm').mockReturnValue(false)

    render(<KnowledgeDetail id="k1" />)

    fireEvent.click(await screen.findByRole('button', { name: '지식 삭제' }))

    expect(fetchMock.mock.calls.some((c) => (c[1] as RequestInit | undefined)?.method === 'DELETE')).toBe(false)
    expect(screen.queryByText('지식이 삭제되었습니다.')).not.toBeInTheDocument()
  })

  test('삭제가 실패하면 사유를 보여주고 화면을 유지한다', async () => {
    mockFetch({
      get: { ok: true, body: { ok: true, knowledgeSource: BASE_SOURCE } },
      mutation: { ok: false, status: 404, body: { ok: false, error: 'not found' } },
    })
    jest.spyOn(window, 'confirm').mockReturnValue(true)

    render(<KnowledgeDetail id="k1" />)

    fireEvent.click(await screen.findByRole('button', { name: '지식 삭제' }))

    expect(await screen.findByText('not found')).toBeInTheDocument()
    expect(screen.queryByText('지식이 삭제되었습니다.')).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: '변경 저장' })).toBeEnabled()
  })
})
