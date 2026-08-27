/** @jest-environment jsdom */
/**
 * task-015 IMP-003 — `/templates/[id]` 상세·편집·삭제 화면.
 *
 * 회귀로 고정하려는 핵심은 "왜 못 하는지"가 화면에 남아 있는가다:
 *  - 시스템 템플릿 6종은 폼이 읽기 전용이고 사유 배너가 뜬다(API 403의 사전 안내)
 *  - 분석에 이미 쓰인 템플릿은 삭제 버튼이 막히고 건수 근거가 보인다
 *    (`Analysis.templateId` = onDelete: Restrict → DELETE 409)
 * `templates/__tests__/page.test.tsx`의 next/link mock 패턴을 그대로 재사용한다.
 */
import { render, screen, fireEvent } from '@testing-library/react'
import '@testing-library/jest-dom'
import TemplateDetail from '../TemplateDetail.client'

jest.mock('next/link', () => {
  const MockLink = ({ href, children, ...rest }: { href: string; children: React.ReactNode }) => (
    <a href={href} {...rest}>
      {children}
    </a>
  )
  MockLink.displayName = 'MockNextLink'
  return MockLink
})

const BASE_TEMPLATE = {
  id: 't1',
  name: '회의록 요약',
  category: 'meeting',
  description: '회의 핵심만 요약',
  promptTemplate: '전사: {{transcript}}',
  outputSchema: {
    type: 'object',
    properties: { summary: { type: 'string', description: '요약' } },
    required: ['summary'],
    additionalProperties: false,
  },
  isSystem: false,
  createdAt: '2026-01-01T00:00:00.000Z',
  updatedAt: '2026-01-01T00:00:00.000Z',
}

/** GET은 항상 주어진 상세를, 그 외 메서드는 `mutation` 응답을 돌려주는 fetch mock. */
function mockFetch(options: {
  get: { ok: boolean; status?: number; body: unknown }
  mutation?: { ok: boolean; status?: number; body: unknown }
}) {
  const fn = jest.fn(async (_url: string, init?: RequestInit) => {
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

describe('TemplateDetail', () => {
  afterEach(() => {
    jest.restoreAllMocks()
  })

  test('fetch 완료 전에는 로딩 문구를 보여준다', () => {
    global.fetch = jest.fn().mockReturnValue(new Promise(() => {})) as unknown as typeof fetch

    render(<TemplateDetail id="t1" />)

    expect(screen.getByText('불러오는 중…')).toBeInTheDocument()
  })

  test('조회 실패 시 에러 메시지를 보여준다', async () => {
    mockFetch({ get: { ok: false, status: 404, body: { ok: false, error: 'not found' } } })

    render(<TemplateDetail id="t1" />)

    expect(await screen.findByText('not found')).toBeInTheDocument()
    expect(screen.queryByText('불러오는 중…')).not.toBeInTheDocument()
  })

  test('시스템 템플릿은 폼이 읽기 전용이고 수정·삭제 불가 사유를 표시한다', async () => {
    mockFetch({
      get: { ok: true, body: { ok: true, template: { ...BASE_TEMPLATE, isSystem: true }, analysesCount: 0 } },
    })

    render(<TemplateDetail id="t1" />)

    expect(await screen.findByText(/시스템 기본 템플릿은 모든 사용자가 함께 쓰는 공용 템플릿이라/)).toBeInTheDocument()
    expect(screen.getByRole('button', { name: '변경 저장' })).toBeDisabled()
    expect(screen.getByRole('button', { name: '템플릿 삭제' })).toBeDisabled()
    expect(screen.getByDisplayValue('회의록 요약')).toBeDisabled()
    // 대안 경로(복사 후 편집)는 반드시 제공돼야 한다 — 막기만 하면 사용자가 갇힌다.
    expect(screen.getByRole('link', { name: '복사해서 새 템플릿 만들기' })).toHaveAttribute(
      'href',
      '/templates/new?from=t1',
    )
  })

  test('분석에 사용 중인 템플릿은 삭제 버튼이 막히고 건수 근거를 보여준다', async () => {
    mockFetch({ get: { ok: true, body: { ok: true, template: BASE_TEMPLATE, analysesCount: 3 } } })

    render(<TemplateDetail id="t1" />)

    expect(await screen.findByText('분석 3건에 사용됨')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: '템플릿 삭제' })).toBeDisabled()
    expect(screen.getByText(/이 템플릿으로 만든 분석이 3건 있어 삭제할 수 없습니다/)).toBeInTheDocument()
    // 사용 중이어도 수정 자체는 가능해야 한다.
    expect(screen.getByRole('button', { name: '변경 저장' })).toBeEnabled()
  })

  test('사용 이력이 없는 사용자 템플릿은 확인 후 삭제된다', async () => {
    const fetchMock = mockFetch({
      get: { ok: true, body: { ok: true, template: BASE_TEMPLATE, analysesCount: 0 } },
      mutation: { ok: true, body: { ok: true } },
    })
    const confirmSpy = jest.spyOn(window, 'confirm').mockReturnValue(true)

    render(<TemplateDetail id="t1" />)

    const deleteButton = await screen.findByRole('button', { name: '템플릿 삭제' })
    expect(deleteButton).toBeEnabled()
    fireEvent.click(deleteButton)

    expect(await screen.findByText('템플릿이 삭제되었습니다.')).toBeInTheDocument()
    expect(confirmSpy).toHaveBeenCalledWith('이 템플릿을 삭제하시겠습니까? 되돌릴 수 없습니다.')
    expect(fetchMock).toHaveBeenCalledWith('/api/templates/t1', { method: 'DELETE' })
  })

  test('확인 다이얼로그를 취소하면 DELETE를 보내지 않는다', async () => {
    const fetchMock = mockFetch({ get: { ok: true, body: { ok: true, template: BASE_TEMPLATE, analysesCount: 0 } } })
    jest.spyOn(window, 'confirm').mockReturnValue(false)

    render(<TemplateDetail id="t1" />)

    fireEvent.click(await screen.findByRole('button', { name: '템플릿 삭제' }))

    expect(fetchMock).toHaveBeenCalledTimes(1) // 최초 GET 한 번뿐
    expect(screen.queryByText('템플릿이 삭제되었습니다.')).not.toBeInTheDocument()
  })

  test('삭제가 409로 거부되면 서버 사유를 그대로 보여준다(FK 제약 레이스)', async () => {
    mockFetch({
      get: { ok: true, body: { ok: true, template: BASE_TEMPLATE, analysesCount: 0 } },
      mutation: { ok: false, status: 409, body: { ok: false, error: '이미 분석에 사용된 템플릿은 삭제할 수 없습니다' } },
    })
    jest.spyOn(window, 'confirm').mockReturnValue(true)

    render(<TemplateDetail id="t1" />)

    fireEvent.click(await screen.findByRole('button', { name: '템플릿 삭제' }))

    expect(await screen.findByText('이미 분석에 사용된 템플릿은 삭제할 수 없습니다')).toBeInTheDocument()
  })

  test('변경 저장은 PATCH를 보내고 성공 안내를 남긴다', async () => {
    const fetchMock = mockFetch({
      get: { ok: true, body: { ok: true, template: BASE_TEMPLATE, analysesCount: 0 } },
      mutation: {
        ok: true,
        body: { ok: true, template: { ...BASE_TEMPLATE, name: '수정된 이름', updatedAt: '2026-01-02T00:00:00.000Z' }, warnings: [] },
      },
    })

    render(<TemplateDetail id="t1" />)

    const nameInput = await screen.findByDisplayValue('회의록 요약')
    fireEvent.change(nameInput, { target: { value: '수정된 이름' } })
    fireEvent.click(screen.getByRole('button', { name: '변경 저장' }))

    expect(await screen.findByText('저장했습니다.')).toBeInTheDocument()
    const patchCall = fetchMock.mock.calls.find((c) => (c[1] as RequestInit | undefined)?.method === 'PATCH')
    expect(patchCall).toBeDefined()
    expect(JSON.parse((patchCall![1] as RequestInit).body as string)).toMatchObject({ name: '수정된 이름' })
  })
})
