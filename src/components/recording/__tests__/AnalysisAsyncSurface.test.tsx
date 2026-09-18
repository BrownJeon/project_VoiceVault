/** @jest-environment jsdom */
/**
 * task-022 R2·R5 화면 쪽 회귀 테스트 — **분석이 비동기가 된 뒤에도 진행 중과 실패가 눈에
 * 보이는가**.
 *
 * 서버가 `RUNNING`/`FAILED`를 아무리 정확히 남겨도 화면이 그것을 안 읽으면 결과는 task-021
 * 이전과 같다: 220초 동안 아무 표시가 없고, 실패는 새로고침해야만 보인다. 여기서 고정하는
 * 것은 폴링으로 내려온 상태가 문구가 되는 마지막 구간이다.
 */
import { render, screen, fireEvent, waitFor } from '@testing-library/react'
import '@testing-library/jest-dom'
import AnalysisResultPanel, { type AnalysisResultItem } from '../AnalysisResultPanel'

const TEMPLATES = [
  { id: 'tpl-1', name: '회의록', category: 'meeting', description: null, isSystem: true },
  { id: 'tpl-2', name: '강의노트', category: 'lecture', description: null, isSystem: true },
]

/** 템플릿 목록은 비동기로 도착한다 — 옵션이 렌더되기 전에 `fireEvent.change`를 쏘면
 *  해당 option이 없어 값이 적용되지 않는다(자동 추천 제거 전에는 추천이 기본값을 넣어줘서
 *  이 대기가 필요 없었다). */
async function selectTemplate(id: string) {
  await screen.findByRole('option', { name: TEMPLATES.find((t) => t.id === id)!.name })
  fireEvent.change(await screen.findByRole('combobox'), { target: { value: id } })
}

let analyzeResponse: { httpOk: boolean; status: number; body: unknown }

function setupFetch() {
  global.fetch = jest.fn(async (url: string) => {
    if (url === '/api/templates') {
      return { ok: true, status: 200, json: async () => ({ ok: true, templates: TEMPLATES }) }
    }
    return { ok: analyzeResponse.httpOk, status: analyzeResponse.status, json: async () => analyzeResponse.body }
  }) as unknown as typeof fetch
}

function analysis(overrides: Partial<AnalysisResultItem> = {}): AnalysisResultItem {
  return {
    id: 'an-1',
    templateId: 'tpl-1',
    status: 'RUNNING',
    resultJson: null,
    errorMessage: null,
    createdAt: new Date().toISOString(),
    transcriptVersion: 1,
    template: { id: 'tpl-1', name: '회의록', category: 'meeting' },
    ...overrides,
  }
}

describe('AnalysisResultPanel — 진행 중 표시(R5)', () => {
  beforeEach(() => {
    jest.clearAllMocks()
    analyzeResponse = { httpOk: true, status: 202, body: { ok: true, analysis: { id: 'an-1' } } }
    setupFetch()
  })

  // task-023 라운드 C §3-6 — 한 줄 요약이 RUNNING 행별 카드가 됐다(템플릿명 + 경과 시간).
  // 고정하는 성질은 그대로다: **서버가 내려준 RUNNING 행**이 표시의 유일한 근거라는 것.
  test('서버가 RUNNING 행을 내려주면 진행 중임을 알린다(로컬 상태가 아니라 서버 상태 기준)', async () => {
    render(<AnalysisResultPanel recordingId="rec-1" analyses={[analysis()]} />)

    expect(await screen.findByText(/회의록 분석 진행 중 — 0초 경과/)).toBeInTheDocument()
    // 탭을 닫아도 된다는 사실이 이번 전환의 사용자 이득이라 명시한다.
    expect(screen.getByText(/이 화면을 닫아도 분석은 계속됩니다/)).toBeInTheDocument()
  })

  test('RUNNING이 없으면 진행 중 표시를 띄우지 않는다', async () => {
    render(<AnalysisResultPanel recordingId="rec-1" analyses={[analysis({ status: 'DONE', resultJson: { a: 1 } })]} />)

    await waitFor(() => expect(global.fetch).toHaveBeenCalled())
    expect(screen.queryByText(/분석 진행 중/)).not.toBeInTheDocument()
  })

  test('R4 — 그 템플릿이 이미 도는 중이면 [분석 실행]을 다시 누를 수 없다', async () => {
    render(<AnalysisResultPanel recordingId="rec-1" analyses={[analysis({ templateId: 'tpl-1' })]} />)

    // 자동 추천 제거(2026-09-18) 전에는 추천 1순위가 tpl-1을 기본 선택해줘서 이 고르기가
    // 필요 없었다. 이제 기본값이 "선택하세요"라 테스트가 직접 고른다.
    await selectTemplate('tpl-1')

    const button = await screen.findByRole('button', { name: '분석 중…' })
    expect(button).toBeDisabled()
  })

  test('R4 — 다른 템플릿이 도는 중인 것은 새 분석을 막지 않는다(가드는 조합 단위)', async () => {
    render(<AnalysisResultPanel recordingId="rec-1" analyses={[analysis({ id: 'an-9', templateId: 'tpl-2' })]} />)

    await selectTemplate('tpl-1')

    await waitFor(() => expect(screen.getByRole('button', { name: '분석 실행' })).toBeEnabled())
  })
})

describe('AnalysisResultPanel — 비동기 실패 노출(R2)', () => {
  beforeEach(() => {
    jest.clearAllMocks()
    analyzeResponse = { httpOk: true, status: 202, body: { ok: true, analysis: { id: 'an-1' } } }
    setupFetch()
  })

  test('202로 시작한 분석이 폴링에서 FAILED로 오면 사유가 화면에 뜬다', async () => {
    const { rerender } = render(<AnalysisResultPanel recordingId="rec-1" analyses={[]} />)

    await selectTemplate('tpl-1')

    const button = await screen.findByRole('button', { name: '분석 실행' })
    await waitFor(() => expect(button).toBeEnabled())
    fireEvent.click(button)
    // 202 응답을 받아 analysisId를 기억할 때까지 기다린다.
    await waitFor(() =>
      expect((global.fetch as jest.Mock).mock.calls.some((c) => String(c[0]).endsWith('/analyze'))).toBe(true),
    )

    // 상위(RecordingDetail)의 폴링이 그 분석을 FAILED로 갱신해 내려준 상황.
    rerender(
      <AnalysisResultPanel
        recordingId="rec-1"
        analyses={[
          analysis({
            id: 'an-1',
            status: 'FAILED',
            errorMessage: '분석이 응답 시간 상한(220초)을 넘겨 중단됐습니다. 잠시 후 다시 시도해 주세요.',
          }),
        ]}
      />,
    )

    expect(await screen.findByText('분석이 실패했습니다')).toBeInTheDocument()
    expect(screen.getAllByText(/응답 시간 상한\(220초\)/).length).toBeGreaterThan(0)
  })

  test('내가 시작하지 않은 옛 FAILED 이력은 상단 알림으로 띄우지 않는다(이력 카드에만 남는다)', async () => {
    render(
      <AnalysisResultPanel
        recordingId="rec-1"
        analyses={[analysis({ id: 'an-old', status: 'FAILED', errorMessage: '예전 실패' })]}
      />,
    )

    await waitFor(() => expect(global.fetch).toHaveBeenCalled())
    expect(screen.queryByText('분석이 실패했습니다')).not.toBeInTheDocument()
    expect(screen.getByText('예전 실패')).toBeInTheDocument() // 이력 카드에는 그대로 있다
  })
})
