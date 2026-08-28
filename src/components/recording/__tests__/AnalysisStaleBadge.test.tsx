/** @jest-environment jsdom */
/**
 * task-015 IMP-002 — **AC-5(stale 표시)** / **AC-7(자동 재분석 금지)** / **AC-11(MindMap
 * stale 전파·고아 표시)** 의 화면 쪽 회귀 테스트.
 *
 * 정책의 핵심은 "자동으로 다시 분석하지 않는다"이다 — LLM 호출은 과금 대상이고 수십 초가
 * 걸린다. 그래서 화면은 stale을 **알리기만** 하고, 실제 재분석은 사용자가 버튼을 눌러야만
 * 일어나야 한다. 마운트만으로 analyze가 호출되면 오타 하나에 과금이 발생하는 결함이므로
 * 그 사실을 fetch 호출 목록으로 직접 고정한다.
 */
import { render, screen, fireEvent, waitFor } from '@testing-library/react'
import '@testing-library/jest-dom'
import AnalysisResultPanel, { type AnalysisResultItem } from '../AnalysisResultPanel'

function analysis(over: Partial<AnalysisResultItem> = {}): AnalysisResultItem {
  return {
    id: 'an-1',
    templateId: 'tpl-1',
    status: 'DONE',
    resultJson: { summary: '요약문' },
    errorMessage: null,
    createdAt: '2026-08-27T09:00:00.000Z',
    transcriptVersion: 0,
    template: { id: 'tpl-1', name: '회의록', category: 'meeting' },
    ...over,
  }
}

let fetchMock: jest.Mock

function setupFetch() {
  fetchMock = jest.fn(async (url: string) => {
    if (url === '/api/templates') return { ok: true, status: 200, json: async () => ({ ok: true, templates: [] }) }
    return { ok: true, status: 200, json: async () => ({ ok: true, recommendations: [] }) }
  })
  global.fetch = fetchMock as unknown as typeof fetch
}

function analyzeCalls() {
  return fetchMock.mock.calls.filter((c) => String(c[0]).endsWith('/analyze'))
}

describe('AnalysisResultPanel — stale 표시(AC-5/AC-7/AC-11)', () => {
  beforeEach(() => {
    jest.clearAllMocks()
    setupFetch()
  })

  test('AC-5 전사 수정 후 기존 분석에 "수정 전 전사 기준" 배지가 붙는다', async () => {
    render(<AnalysisResultPanel recordingId="rec-1" analyses={[analysis({ transcriptVersion: 0 })]} transcriptContentVersion={1} />)

    expect(await screen.findByText('수정 전 전사 기준')).toBeInTheDocument()
  })

  test('AC-5 버전이 같으면 배지가 없다', async () => {
    render(<AnalysisResultPanel recordingId="rec-1" analyses={[analysis({ transcriptVersion: 1 })]} transcriptContentVersion={1} />)

    await waitFor(() => expect(fetchMock).toHaveBeenCalled())
    expect(screen.queryByText('수정 전 전사 기준')).not.toBeInTheDocument()
  })

  test('AC-5 레거시 행(transcriptVersion=null)은 첫 수정 전 fresh / 후 stale', async () => {
    const { unmount } = render(
      <AnalysisResultPanel recordingId="rec-1" analyses={[analysis({ transcriptVersion: null })]} transcriptContentVersion={0} />,
    )
    await waitFor(() => expect(fetchMock).toHaveBeenCalled())
    expect(screen.queryByText('수정 전 전사 기준')).not.toBeInTheDocument()
    unmount()

    render(<AnalysisResultPanel recordingId="rec-1" analyses={[analysis({ transcriptVersion: null })]} transcriptContentVersion={1} />)
    expect(await screen.findByText('수정 전 전사 기준')).toBeInTheDocument()
  })

  test('AC-7 stale 배지가 떠도 마운트만으로는 analyze를 호출하지 않는다(자동 재분석 금지)', async () => {
    render(<AnalysisResultPanel recordingId="rec-1" analyses={[analysis()]} transcriptContentVersion={1} />)

    await waitFor(() => expect(fetchMock).toHaveBeenCalled())
    expect(analyzeCalls()).toHaveLength(0)
  })

  test('AC-5 [다시 분석]을 눌러야 그 분석의 템플릿으로 재분석이 실행된다', async () => {
    const onAnalysisSettled = jest.fn()
    render(
      <AnalysisResultPanel
        recordingId="rec-1"
        analyses={[analysis({ templateId: 'tpl-meeting' })]}
        transcriptContentVersion={1}
        onAnalysisSettled={onAnalysisSettled}
      />,
    )

    fireEvent.click(await screen.findByRole('button', { name: '다시 분석' }))

    await waitFor(() => expect(analyzeCalls()).toHaveLength(1))
    const [url, init] = analyzeCalls()[0] as unknown as [string, RequestInit]
    expect(url).toBe('/api/recordings/rec-1/analyze')
    expect(JSON.parse(init.body as string)).toEqual({ templateId: 'tpl-meeting' })
    await waitFor(() => expect(onAnalysisSettled).toHaveBeenCalled())
  })

  test('FAILED 분석에는 stale 배지를 붙이지 않는다(쓸 수 없는 결과라 알릴 실익이 없다)', async () => {
    render(
      <AnalysisResultPanel
        recordingId="rec-1"
        analyses={[analysis({ status: 'FAILED', resultJson: null, errorMessage: '스키마 위반' })]}
        transcriptContentVersion={1}
      />,
    )

    await waitFor(() => expect(fetchMock).toHaveBeenCalled())
    expect(screen.queryByText('수정 전 전사 기준')).not.toBeInTheDocument()
  })

  test('AC-11 stale 분석에 연결된 마인드맵도 stale로 표시된다', async () => {
    render(
      <AnalysisResultPanel
        recordingId="rec-1"
        analyses={[analysis()]}
        mindMaps={[{ id: 'mm-1', analysisId: 'an-1', dataJson: { label: '루트', children: [] } }]}
        transcriptContentVersion={1}
      />,
    )

    // 분석 배지 + 마인드맵 배지 2개
    await waitFor(() => expect(screen.getAllByText('수정 전 전사 기준')).toHaveLength(2))
  })

  test('AC-11 analysisId가 끊긴 고아 마인드맵은 "원본 분석 없음"으로 표시된다', async () => {
    render(
      <AnalysisResultPanel
        recordingId="rec-1"
        analyses={[analysis()]}
        mindMaps={[{ id: 'mm-orphan', analysisId: null, dataJson: { label: '고아 루트', children: [] } }]}
        transcriptContentVersion={0}
      />,
    )

    expect(await screen.findByText('원본 분석 없음')).toBeInTheDocument()
    expect(screen.getByText(/원본 분석이 삭제되어 연결이 끊긴 마인드맵/)).toBeInTheDocument()
  })

  test('전사가 없으면(contentVersion 미지정) stale 판정을 하지 않는다', async () => {
    render(<AnalysisResultPanel recordingId="rec-1" analyses={[analysis({ transcriptVersion: 3 })]} />)

    await waitFor(() => expect(fetchMock).toHaveBeenCalled())
    expect(screen.queryByText('수정 전 전사 기준')).not.toBeInTheDocument()
  })
})
