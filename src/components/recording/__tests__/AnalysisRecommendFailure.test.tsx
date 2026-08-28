/** @jest-environment jsdom */
/**
 * task-021 R1-b/R1-c 화면 쪽 회귀 테스트 — **실패가 화면에 도달하는지**.
 *
 * 2026-08-28 사용자는 추천 실패를 두 번 겪었지만 화면에서 알 방법이 없었다. 서버가
 * `failed`/`reason`을 실어 보내도 화면이 그것을 무시하면 결함은 그대로이므로, 여기서
 * 고정하는 것은 "라우트가 알려준 실패가 눈에 보이는 문구가 된다"는 마지막 구간이다.
 *
 * 폴백 자체는 유지돼야 한다 — 실패해도 템플릿 선택과 분석 실행은 계속 가능해야 한다.
 */
import { render, screen, fireEvent, waitFor } from '@testing-library/react'
import '@testing-library/jest-dom'
import AnalysisResultPanel from '../AnalysisResultPanel'

type RecommendResponse = {
  ok?: boolean
  recommendations?: { templateId: string; reason: string }[]
  failed?: boolean
  reason?: string
}

let recommendResponses: RecommendResponse[]
let analyzeResponse: { httpOk: boolean; status: number; body: unknown }
let fetchMock: jest.Mock

const TEMPLATES = [
  { id: 'tpl-1', name: '회의록', category: 'meeting', description: null, isSystem: true },
]

function setupFetch() {
  fetchMock = jest.fn(async (url: string) => {
    if (url === '/api/templates') {
      return { ok: true, status: 200, json: async () => ({ ok: true, templates: TEMPLATES }) }
    }
    if (String(url).endsWith('/recommend-template')) {
      const next = recommendResponses.shift() ?? { ok: true, recommendations: [] }
      return { ok: true, status: 200, json: async () => next }
    }
    return {
      ok: analyzeResponse.httpOk,
      status: analyzeResponse.status,
      json: async () => analyzeResponse.body,
    }
  })
  global.fetch = fetchMock as unknown as typeof fetch
}

function renderPanel(props: Partial<React.ComponentProps<typeof AnalysisResultPanel>> = {}) {
  return render(<AnalysisResultPanel recordingId="rec-1" analyses={[]} {...props} />)
}

/** [분석 실행]은 템플릿이 정해지기 전까지 disabled라, 활성화를 기다리지 않고 누르면 클릭이
 *  무시된다(테스트가 조용히 통과해버리는 함정). 활성화를 확인한 뒤 누른다. */
async function clickRunAnalysis() {
  const button = await screen.findByRole('button', { name: '분석 실행' })
  await waitFor(() => expect(button).toBeEnabled())
  fireEvent.click(button)
}

describe('AnalysisResultPanel — 추천 실패 노출(R1-b)', () => {
  beforeEach(() => {
    jest.clearAllMocks()
    recommendResponses = []
    analyzeResponse = { httpOk: true, status: 200, body: { ok: true } }
    setupFetch()
  })

  test('시간 초과 폴백이면 그 사실이 문구로 뜬다', async () => {
    recommendResponses = [{ ok: true, recommendations: [], failed: true, reason: 'timeout' }]

    renderPanel()

    expect(await screen.findByText(/응답 시간 안에 도착하지 않았습니다/)).toBeInTheDocument()
  })

  test('그 밖의 실패도 조용하지 않다', async () => {
    recommendResponses = [{ ok: true, recommendations: [], failed: true, reason: 'error' }]

    renderPanel()

    expect(await screen.findByText(/추천을 불러오지 못했습니다/)).toBeInTheDocument()
  })

  test('실패해도 템플릿 선택·분석 실행은 계속 가능하다(폴백 계약 유지)', async () => {
    recommendResponses = [{ ok: true, recommendations: [], failed: true, reason: 'timeout' }]

    renderPanel()
    await screen.findByText(/응답 시간 안에 도착하지 않았습니다/)

    expect(await screen.findByRole('combobox')).toBeEnabled()
    fireEvent.change(screen.getByRole('combobox'), { target: { value: 'tpl-1' } })
    await waitFor(() => expect(screen.getByRole('button', { name: '분석 실행' })).toBeEnabled())
  })

  test('[다시 시도]가 추천만 다시 부르고, 성공하면 안내가 사라지고 추천이 뜬다', async () => {
    recommendResponses = [
      { ok: true, recommendations: [], failed: true, reason: 'timeout' },
      { ok: true, recommendations: [{ templateId: 'tpl-1', reason: '회의 성격' }] },
    ]

    renderPanel()
    fireEvent.click(await screen.findByRole('button', { name: '다시 시도' }))

    expect(await screen.findByText(/⭐ 추천: 회의록 — 회의 성격/)).toBeInTheDocument()
    expect(screen.queryByText(/응답 시간 안에 도착하지 않았습니다/)).not.toBeInTheDocument()
    // 템플릿 목록까지 다시 받지는 않는다.
    expect(fetchMock.mock.calls.filter((c) => c[0] === '/api/templates')).toHaveLength(1)
    expect(fetchMock.mock.calls.filter((c) => String(c[0]).endsWith('/recommend-template'))).toHaveLength(2)
  })

  test('추천이 성공적으로 비어 있으면(실패 아님) 안내를 띄우지 않는다', async () => {
    recommendResponses = [{ ok: true, recommendations: [] }]

    renderPanel()

    await waitFor(() => expect(screen.queryByText('추천 템플릿을 불러오는 중…')).not.toBeInTheDocument())
    expect(screen.queryByText(/추천을 불러오지 못했습니다/)).not.toBeInTheDocument()
    expect(screen.queryByText(/응답 시간 안에 도착하지 않았습니다/)).not.toBeInTheDocument()
  })

  test('응답이 오기 전에는 진행 중임을 알린다(3분대 상한이라 무표시는 실패와 구분되지 않는다)', async () => {
    let release: (v: RecommendResponse) => void = () => {}
    const pending = new Promise<RecommendResponse>((r) => {
      release = r
    })
    fetchMock.mockImplementation(async (url: string) => {
      if (url === '/api/templates') {
        return { ok: true, status: 200, json: async () => ({ ok: true, templates: TEMPLATES }) }
      }
      return { ok: true, status: 200, json: () => pending }
    })

    renderPanel()

    expect(await screen.findByText('추천 템플릿을 불러오는 중…')).toBeInTheDocument()
    release({ ok: true, recommendations: [] })
    await waitFor(() => expect(screen.queryByText('추천 템플릿을 불러오는 중…')).not.toBeInTheDocument())
  })
})

/**
 * task-022 이후 analyze 라우트는 LLM 실패로 5xx를 내지 않는다(202로 접수하고 끝). 여기 남는
 * 것은 **접수 단계** 실패(402 잔액 부족 · 409 중복/전사 미완료 · 404)이고, 그 문구가 서버가
 * 준 그대로 보여야 한다는 계약은 그대로다.
 */
describe('AnalysisResultPanel — 접수 실패 노출(R1-c)', () => {
  beforeEach(() => {
    jest.clearAllMocks()
    recommendResponses = [{ ok: true, recommendations: [{ templateId: 'tpl-1', reason: 'r' }] }]
    analyzeResponse = { httpOk: true, status: 202, body: { ok: true, analysis: { id: 'an-1' } } }
    setupFetch()
  })

  test('서버가 준 실패 사유를 그대로 보여준다(고정 문구로 덮어쓰지 않는다)', async () => {
    analyzeResponse = {
      httpOk: false,
      status: 402,
      body: { ok: false, error: '토큰 잔액이 부족합니다. 충전 후 다시 시도해 주세요.' },
    }

    renderPanel()
    await clickRunAnalysis()

    expect(await screen.findByText(/토큰 잔액이 부족합니다/)).toBeInTheDocument()
  })

  test('R4 — 중복 실행 거절(409)도 문구로 드러난다', async () => {
    analyzeResponse = {
      httpOk: false,
      status: 409,
      body: { ok: false, error: '이 템플릿의 분석이 이미 진행 중입니다. 완료되면 아래 분석 이력에 표시됩니다.', analysisId: 'an-old' },
    }

    renderPanel()
    await clickRunAnalysis()

    expect(await screen.findByText(/이미 진행 중입니다/)).toBeInTheDocument()
  })

  test('접수 실패도 상세를 재조회한다 — 서버에 이력이 남았을 수 있다', async () => {
    analyzeResponse = { httpOk: false, status: 402, body: { ok: false, error: '잔액 부족' } }
    const onAnalysisChanged = jest.fn()

    renderPanel({ onAnalysisChanged })
    await clickRunAnalysis()

    await waitFor(() => expect(onAnalysisChanged).toHaveBeenCalled())
  })

  test('R1 — 202 접수도 상세 재조회를 트리거한다(RUNNING 행이 내려와야 폴링이 이어받는다)', async () => {
    const onAnalysisChanged = jest.fn()

    renderPanel({ onAnalysisChanged })
    await clickRunAnalysis()

    await waitFor(() => expect(onAnalysisChanged).toHaveBeenCalled())
  })
})
