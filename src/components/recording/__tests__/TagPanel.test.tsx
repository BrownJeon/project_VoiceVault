/** @jest-environment jsdom */
/**
 * task-015 IMP-005 — 녹음 상세의 태그 부착·해제 패널.
 *
 * 이 스위트가 회귀로 고정하려는 핵심은 **불변식**이다:
 * `POST /api/tags/suggest`는 Tag를 만들지 않는다(task-004 전수 grep으로 증명). 화면 쪽에서
 * 그 성질을 우회하지 않는지 — 즉 "추천 받기"가 부착/생성 요청을 절대 유발하지 않고, 생성·부착은
 * 사용자가 명시적으로 누른 뒤 `POST /api/recordings/[id]/tags` 한 경로로만 나가는지 —
 * 를 fetch 호출 목록으로 직접 검증한다.
 * `templates/[id]/__tests__/TemplateDetail.test.tsx`의 fetch mock 패턴을 따른다.
 */
import { render, screen, fireEvent, waitFor } from '@testing-library/react'
import '@testing-library/jest-dom'
import TagPanel from '../TagPanel'

interface Spec {
  ok: boolean
  status?: number
  body: unknown
}

const ALL_TAGS = [
  { id: 't-meet', name: '회의' },
  { id: 't-plan', name: '기획' },
]
const ATTACHED = [{ id: 't-meet', name: '회의' }]

function jsonRes(spec: Spec) {
  return { ok: spec.ok, status: spec.status ?? (spec.ok ? 200 : 500), json: async () => spec.body }
}

function setupFetch(
  overrides: { attached?: Spec; all?: Spec; suggest?: Spec; post?: Spec; del?: Spec } = {},
) {
  const fn = jest.fn(async (url: string, init?: RequestInit) => {
    const method = init?.method ?? 'GET'
    if (url === '/api/tags') return jsonRes(overrides.all ?? { ok: true, body: { ok: true, tags: ALL_TAGS } })
    if (url === '/api/tags/suggest') return jsonRes(overrides.suggest ?? { ok: true, body: { ok: true, suggestions: [] } })
    if (url === '/api/recordings/rec-1/tags' && method === 'GET') {
      return jsonRes(overrides.attached ?? { ok: true, body: { ok: true, tags: ATTACHED } })
    }
    if (url === '/api/recordings/rec-1/tags' && method === 'POST') {
      return jsonRes(overrides.post ?? { ok: true, body: { ok: true, tags: ATTACHED } })
    }
    if (url.startsWith('/api/recordings/rec-1/tags/') && method === 'DELETE') {
      return jsonRes(overrides.del ?? { ok: true, body: { ok: true } })
    }
    throw new Error(`unexpected fetch: ${method} ${url}`)
  })
  global.fetch = fn as unknown as typeof fetch
  return fn
}

/** 부착(생성 포함) 요청만 골라낸다 — 불변식 검증용. */
function attachCalls(fn: jest.Mock) {
  return fn.mock.calls.filter(
    ([url, init]) => url === '/api/recordings/rec-1/tags' && (init as RequestInit | undefined)?.method === 'POST',
  )
}

function bodyOf(call: unknown[]): Record<string, unknown> {
  return JSON.parse((call[1] as RequestInit).body as string)
}

describe('TagPanel — 태그 부착·해제(task-015 IMP-005)', () => {
  afterEach(() => {
    jest.restoreAllMocks()
  })

  test('부착된 태그를 칩으로 렌더링한다', async () => {
    setupFetch()

    render(<TagPanel recordingId="rec-1" />)

    expect(await screen.findByText('회의')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: '회의 태그 해제' })).toBeInTheDocument()
  })

  test('부착된 태그가 없으면 빈 상태 문구를 보여준다', async () => {
    setupFetch({ attached: { ok: true, body: { ok: true, tags: [] } } })

    render(<TagPanel recordingId="rec-1" />)

    expect(await screen.findByText('아직 부착된 태그가 없습니다.')).toBeInTheDocument()
  })

  test('해제 버튼은 링크만 끊는 DELETE를 호출하고 칩을 제거한다', async () => {
    const fetchMock = setupFetch()

    render(<TagPanel recordingId="rec-1" />)
    fireEvent.click(await screen.findByRole('button', { name: '회의 태그 해제' }))

    await waitFor(() => {
      expect(screen.queryByRole('button', { name: '회의 태그 해제' })).not.toBeInTheDocument()
    })
    expect(fetchMock).toHaveBeenCalledWith('/api/recordings/rec-1/tags/t-meet', { method: 'DELETE' })
  })

  test('이름이 정확히 같은 기존 태그를 입력하면 tagIds로 부착한다(중복 생성 방지)', async () => {
    const fetchMock = setupFetch({ attached: { ok: true, body: { ok: true, tags: [] } } })

    render(<TagPanel recordingId="rec-1" />)
    fireEvent.change(await screen.findByLabelText('태그 이름'), { target: { value: '기획' } })
    fireEvent.click(screen.getByRole('button', { name: '부착' }))

    await waitFor(() => {
      expect(attachCalls(fetchMock)).toHaveLength(1)
    })
    expect(bodyOf(attachCalls(fetchMock)[0])).toEqual({ tagIds: ['t-plan'] })
  })

  test('기존에 없는 이름은 newTagNames로 보낸다(생성은 서버의 명시적 부착 경로에서만)', async () => {
    const fetchMock = setupFetch({ attached: { ok: true, body: { ok: true, tags: [] } } })

    render(<TagPanel recordingId="rec-1" />)
    fireEvent.change(await screen.findByLabelText('태그 이름'), { target: { value: '신규주제' } })
    fireEvent.click(screen.getByRole('button', { name: '부착' }))

    await waitFor(() => {
      expect(attachCalls(fetchMock)).toHaveLength(1)
    })
    expect(bodyOf(attachCalls(fetchMock)[0])).toEqual({ newTagNames: ['신규주제'] })
  })

  test('★ 불변식: "태그 추천 받기"는 suggest만 호출하고 어떤 태그도 만들거나 붙이지 않는다', async () => {
    const fetchMock = setupFetch({
      attached: { ok: true, body: { ok: true, tags: [] } },
      suggest: {
        ok: true,
        body: {
          ok: true,
          suggestions: [
            { rawKeyword: '회의', tagId: 't-meet', matchType: 'exact', matchedName: '회의', confidence: 1, defaultSelected: true },
            { rawKeyword: '신규키워드', tagId: null, matchType: 'none', matchedName: null, confidence: 0, defaultSelected: false },
          ],
        },
      },
    })

    render(<TagPanel recordingId="rec-1" />)
    fireEvent.click(await screen.findByRole('button', { name: '태그 추천 받기' }))

    expect(await screen.findByRole('checkbox', { name: /신규키워드/ })).toBeInTheDocument()
    // 추천 조회 자체는 부착·생성 요청을 전혀 만들지 않는다.
    expect(attachCalls(fetchMock)).toHaveLength(0)
    expect(fetchMock).toHaveBeenCalledWith('/api/tags/suggest', expect.objectContaining({ method: 'POST' }))
    // exact 후보만 기본 선택(analyst "confidence 게이트 → 행동 매핑"), 신규 후보는 미선택.
    expect(screen.getByRole('checkbox', { name: /회의/ })).toBeChecked()
    expect(screen.getByRole('checkbox', { name: /신규키워드/ })).not.toBeChecked()
  })

  test('추천 후보를 골라 "선택한 태그 부착"을 눌렀을 때만 tagIds·newTagNames가 전송된다', async () => {
    const fetchMock = setupFetch({
      attached: { ok: true, body: { ok: true, tags: [] } },
      suggest: {
        ok: true,
        body: {
          ok: true,
          suggestions: [
            { rawKeyword: '회의', tagId: 't-meet', matchType: 'exact', matchedName: '회의', confidence: 1, defaultSelected: true },
            { rawKeyword: '신규키워드', tagId: null, matchType: 'none', matchedName: null, confidence: 0, defaultSelected: false },
          ],
        },
      },
    })

    render(<TagPanel recordingId="rec-1" />)
    fireEvent.click(await screen.findByRole('button', { name: '태그 추천 받기' }))
    fireEvent.click(await screen.findByRole('checkbox', { name: /신규키워드/ }))
    fireEvent.click(screen.getByRole('button', { name: '선택한 태그 부착' }))

    await waitFor(() => {
      expect(attachCalls(fetchMock)).toHaveLength(1)
    })
    expect(bodyOf(attachCalls(fetchMock)[0])).toEqual({ tagIds: ['t-meet'], newTagNames: ['신규키워드'] })
  })

  test('부착 실패 시 서버 사유를 보여주고 목록을 바꾸지 않는다', async () => {
    setupFetch({
      attached: { ok: true, body: { ok: true, tags: [] } },
      post: { ok: false, status: 400, body: { ok: false, error: 'tagIds 또는 newTagNames 중 하나는 필요합니다' } },
    })

    render(<TagPanel recordingId="rec-1" />)
    fireEvent.change(await screen.findByLabelText('태그 이름'), { target: { value: '신규주제' } })
    fireEvent.click(screen.getByRole('button', { name: '부착' }))

    expect(await screen.findByText('tagIds 또는 newTagNames 중 하나는 필요합니다')).toBeInTheDocument()
    expect(screen.getByText('아직 부착된 태그가 없습니다.')).toBeInTheDocument()
  })
})
