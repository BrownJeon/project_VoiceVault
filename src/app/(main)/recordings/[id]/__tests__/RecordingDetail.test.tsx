/** @jest-environment jsdom */
/**
 * task-015 IMP-001 — `/recordings/[id]` 상세 화면의 삭제 버튼 회귀 테스트.
 * `(main)/recordings/__tests__/page.test.tsx`(목록)와 같은 최소 RTL 패턴을 따른다.
 *
 * 하위 컴포넌트(TranscriptViewer/ContextForm/AnalysisResultPanel/TagPanel/NotebookPanel)는
 * 이 테스트의 관심사가 아니라 스텁으로 대체한다 — 삭제 버튼·확인 다이얼로그·목록 이동만
 * 고정한다. TagPanel(task-015 IMP-005)과 NotebookPanel(task-031)은 마운트 시 스스로
 * 태그·노트북 목록을 조회하므로, 스텁으로 두지 않으면 아래 "상세 조회 1회뿐" 호출 수 단언이
 * 이 화면의 관심사와 무관하게 깨진다.
 */
import { act, render, screen, fireEvent, waitFor } from '@testing-library/react'
import '@testing-library/jest-dom'

const replaceMock = jest.fn()

jest.mock('next/navigation', () => ({
  useRouter: () => ({ replace: replaceMock, push: jest.fn() }),
}))

jest.mock('@/components/recording/TranscriptViewer', () => {
  const Stub = () => <div data-testid="transcript-viewer" />
  Stub.displayName = 'TranscriptViewerStub'
  return Stub
})
jest.mock('@/components/recording/ContextForm', () => {
  const Stub = () => <div data-testid="context-form" />
  Stub.displayName = 'ContextFormStub'
  return Stub
})
jest.mock('@/components/recording/AnalysisResultPanel', () => {
  const Stub = () => <div data-testid="analysis-panel" />
  Stub.displayName = 'AnalysisResultPanelStub'
  return Stub
})
jest.mock('@/components/recording/TagPanel', () => {
  const Stub = () => <div data-testid="tag-panel" />
  Stub.displayName = 'TagPanelStub'
  return Stub
})
jest.mock('@/components/recording/NotebookPanel', () => {
  const Stub = () => <div data-testid="notebook-panel" />
  Stub.displayName = 'NotebookPanelStub'
  return Stub
})

import RecordingDetail from '../RecordingDetail.client'

function recordingPayload(overrides: Record<string, unknown> = {}) {
  return {
    id: 'rec-1',
    title: '주간 회의',
    status: 'ANALYZED',
    durationSec: 120,
    topic: null,
    purpose: null,
    issues: null,
    speakers: [],
    transcript: { id: 't1', fullText: '본문', language: 'ko', progressPct: 100, segments: [] },
    analyses: [],
    mindMaps: [],
    ...overrides,
  }
}

/** 첫 호출은 상세 조회, 이후 호출(삭제)은 `deleteResponse`로 응답한다. */
function mockDetailThenDelete(
  recording: Record<string, unknown>,
  deleteResponse: { ok: boolean; body?: unknown } = { ok: true },
) {
  global.fetch = jest
    .fn()
    .mockResolvedValueOnce({ ok: true, status: 200, json: async () => ({ ok: true, recording }) })
    .mockResolvedValue({
      ok: deleteResponse.ok,
      status: deleteResponse.ok ? 200 : 500,
      json: async () => deleteResponse.body ?? { ok: deleteResponse.ok },
    }) as unknown as typeof fetch
}

/**
 * 상세 조회(`/api/recordings/<id>`) 호출만 센다.
 *
 * 총 호출 수를 세면 화면에 fetch를 쓰는 자식이 하나 늘 때마다 무관한 테스트가 깨진다
 * (task-040의 교정 설정 조회가 실제로 그랬다). 원래 의도도 "상세를 몇 번 조회했나"였다.
 */
function detailCalls() {
  return (global.fetch as jest.Mock).mock.calls.filter(
    (c) => String(c[0]).includes('/api/recordings/') && !String(c[0]).includes('/settings/'),
  )
}

describe('RecordingDetail — 삭제(task-015 IMP-001)', () => {
  beforeEach(() => {
    replaceMock.mockClear()
  })

  afterEach(() => {
    jest.restoreAllMocks()
  })

  test('상세 화면에 삭제 버튼을 렌더링한다', async () => {
    mockDetailThenDelete(recordingPayload())

    render(<RecordingDetail id="rec-1" />)

    expect(await screen.findByRole('button', { name: '삭제' })).toBeInTheDocument()
  })

  test('태그 패널(task-015 IMP-005)을 상세 화면에 렌더링한다', async () => {
    mockDetailThenDelete(recordingPayload())

    render(<RecordingDetail id="rec-1" />)

    expect(await screen.findByTestId('tag-panel')).toBeInTheDocument()
  })

  test('확인 다이얼로그에서 취소하면 DELETE 요청을 보내지 않는다', async () => {
    mockDetailThenDelete(recordingPayload())
    const confirmSpy = jest.spyOn(window, 'confirm').mockReturnValue(false)

    render(<RecordingDetail id="rec-1" />)
    fireEvent.click(await screen.findByRole('button', { name: '삭제' }))

    expect(confirmSpy.mock.calls[0][0]).toContain('되돌릴 수 없습니다')
    expect(detailCalls()).toHaveLength(1) // 상세 조회 1회뿐
    expect(replaceMock).not.toHaveBeenCalled()
  })

  test('확인하면 DELETE를 호출하고 목록으로 이동한다', async () => {
    mockDetailThenDelete(recordingPayload())
    jest.spyOn(window, 'confirm').mockReturnValue(true)

    render(<RecordingDetail id="rec-1" />)
    fireEvent.click(await screen.findByRole('button', { name: '삭제' }))

    await waitFor(() => {
      expect(replaceMock).toHaveBeenCalledWith('/recordings')
    })
    expect(global.fetch).toHaveBeenCalledWith('/api/recordings/rec-1', { method: 'DELETE' })
  })

  test('처리 중(TRANSCRIBING)이어도 삭제 버튼이 노출되고 확인 문구에 취소 경고가 붙는다', async () => {
    mockDetailThenDelete(
      recordingPayload({ status: 'TRANSCRIBING', transcript: { id: 't1', fullText: '', language: null, progressPct: 40, segments: [] } }),
    )
    const confirmSpy = jest.spyOn(window, 'confirm').mockReturnValue(false)

    render(<RecordingDetail id="rec-1" />)
    fireEvent.click(await screen.findByRole('button', { name: '삭제' }))

    expect(confirmSpy.mock.calls[0][0]).toContain('진행 중인 전사·분석이 취소됩니다')
  })

  test('삭제 실패 시 상세 내용을 유지한 채 에러 문구만 보여준다', async () => {
    mockDetailThenDelete(recordingPayload(), { ok: false, body: { ok: false, error: '삭제에 실패했습니다' } })
    jest.spyOn(window, 'confirm').mockReturnValue(true)

    render(<RecordingDetail id="rec-1" />)
    fireEvent.click(await screen.findByRole('button', { name: '삭제' }))

    expect(await screen.findByText('삭제에 실패했습니다')).toBeInTheDocument()
    // 조회 에러와 달리 화면 전체가 에러 문구로 대체되면 안 된다.
    expect(screen.getByRole('heading', { name: '주간 회의' })).toBeInTheDocument()
    expect(replaceMock).not.toHaveBeenCalled()
  })
})


/**
 * task-022 R5 — 분석이 비동기가 되면서 결과·실패가 이 화면의 재조회로만 도착한다. 폴링이
 * 언제 계속되고 언제 멈추는지가 곧 "결과가 새로고침 없이 뜨는가"라 여기서 고정한다.
 *
 * 멈춤 조건을 `Recording.status`만으로 두면, 서로 다른 템플릿의 분석이 동시에 돌 때 먼저 끝난
 * 쪽이 상태를 되돌려 남은 분석의 결과가 안 보인다 — 그래서 `analyses`의 RUNNING 유무가 실제
 * 근거다. 두 조건을 **각각** 고정한다.
 */
describe('RecordingDetail — 분석 진행 중 폴링(task-022 R5)', () => {
  function mockDetailAlways(recording: Record<string, unknown>) {
    global.fetch = jest.fn().mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => ({ ok: true, recording }),
    }) as unknown as typeof fetch
  }

  /** 최초 조회가 화면에 반영될 때까지 microtask를 흘린다(가짜 타이머 환경). */
  async function settle() {
    for (let i = 0; i < 5; i++) await act(async () => {})
  }

  beforeEach(() => {
    jest.useFakeTimers()
  })

  afterEach(() => {
    jest.useRealTimers()
    jest.restoreAllMocks()
  })

  test('RUNNING 분석이 있으면 계속 재조회한다', async () => {
    mockDetailAlways(
      recordingPayload({
        status: 'ANALYZED', // 다른 분석이 먼저 끝나 상태가 되돌아간 상황
        analyses: [{ id: 'an-1', templateId: 'tpl-1', status: 'RUNNING' }],
      }),
    )

    render(<RecordingDetail id="rec-1" />)
    await settle()
    expect(detailCalls()).toHaveLength(1)

    await act(async () => {
      jest.advanceTimersByTime(3000)
    })
    await settle()

    expect((global.fetch as jest.Mock).mock.calls.length).toBeGreaterThan(1)
  })

  test('Recording.status가 ANALYZING이어도 재조회한다(보조 조건)', async () => {
    mockDetailAlways(recordingPayload({ status: 'ANALYZING', analyses: [] }))

    render(<RecordingDetail id="rec-1" />)
    await settle()

    await act(async () => {
      jest.advanceTimersByTime(3000)
    })
    await settle()

    expect((global.fetch as jest.Mock).mock.calls.length).toBeGreaterThan(1)
  })

  test('진행 중인 분석이 없으면 재조회하지 않는다(완료 후 무한 폴링 금지)', async () => {
    mockDetailAlways(
      recordingPayload({
        status: 'ANALYZED',
        analyses: [{ id: 'an-1', templateId: 'tpl-1', status: 'DONE' }],
      }),
    )

    render(<RecordingDetail id="rec-1" />)
    await settle()

    await act(async () => {
      jest.advanceTimersByTime(30_000)
    })
    await settle()

    expect(detailCalls()).toHaveLength(1)
  })
})
