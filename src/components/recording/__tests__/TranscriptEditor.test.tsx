/** @jest-environment jsdom */
/**
 * task-015 IMP-002 — 전사 세그먼트 인라인 편집 UI 회귀 테스트.
 *
 * 고정 대상:
 *  - 저장 단위가 **세그먼트 1건**이고 `PATCH .../segments/<id>` 한 경로로만 나간다(§5).
 *  - Ask Q&A 인용 딥링크 앵커(`id="t-<floor(startSec)>"`)가 편집 변형에서도 유지된다 —
 *    이 앵커가 사라지면 Ask 답변의 "전사 보기" 링크가 조용히 죽는다.
 *  - 저장 응답의 stale 개수를 사용자에게 알린다(§5 토스트).
 *  - 빈 텍스트는 서버 왕복 전에 화면에서 먼저 막는다(§3 "빈 문자열 저장 불허"의 화면 대응).
 */
import { render, screen, fireEvent, waitFor } from '@testing-library/react'
import '@testing-library/jest-dom'
import TranscriptEditor from '../TranscriptEditor'

const SPEAKERS = [
  { id: 'spk-1', label: 'SPEAKER_00', displayName: '김팀장', colorHex: '#111111' },
  { id: 'spk-2', label: 'SPEAKER_01', displayName: null, colorHex: null },
]

const SEGMENTS = [
  { id: 'seg-1', seq: 0, startSec: 0, endSec: 3, text: '안녕하세요', speakerId: 'spk-1' },
  { id: 'seg-2', seq: 1, startSec: 65, endSec: 70, text: '오타가 잇습니다', speakerId: 'spk-2', editedAt: null },
]

function setupFetch(body: unknown = { ok: true, contentVersion: 4, staleAnalysisCount: 2 }, ok = true) {
  const fn = jest.fn(async () => ({ ok, status: ok ? 200 : 400, json: async () => body }))
  global.fetch = fn as unknown as typeof fetch
  return fn
}

function renderEditor(props: Partial<React.ComponentProps<typeof TranscriptEditor>> = {}) {
  return render(
    <TranscriptEditor recordingId="rec-1" segments={SEGMENTS} speakers={SPEAKERS} {...props} />,
  )
}

describe('TranscriptEditor', () => {
  beforeEach(() => jest.clearAllMocks())

  test('세그먼트를 렌더링하고 Ask 인용 딥링크 앵커를 유지한다', () => {
    setupFetch()
    const { container } = renderEditor()

    expect(screen.getByText('안녕하세요')).toBeInTheDocument()
    expect(container.querySelector('#t-0')).not.toBeNull()
    expect(container.querySelector('#t-65')).not.toBeNull()
  })

  test('연필 버튼을 누르면 해당 세그먼트만 편집 모드로 바뀐다', () => {
    setupFetch()
    renderEditor()

    fireEvent.click(screen.getByRole('button', { name: '1:05 세그먼트 수정' }))

    expect(screen.getByLabelText('세그먼트 텍스트')).toHaveValue('오타가 잇습니다')
    expect(screen.getByText('안녕하세요')).toBeInTheDocument() // 다른 세그먼트는 그대로
  })

  test('저장하면 그 세그먼트 하나만 PATCH하고 stale 개수를 알린다', async () => {
    const fetchMock = setupFetch()
    const onSaved = jest.fn()
    renderEditor({ onSaved })

    fireEvent.click(screen.getByRole('button', { name: '1:05 세그먼트 수정' }))
    fireEvent.change(screen.getByLabelText('세그먼트 텍스트'), { target: { value: '오타가 있습니다' } })
    fireEvent.change(screen.getByLabelText('화자'), { target: { value: 'spk-1' } })
    fireEvent.click(screen.getByRole('button', { name: '저장' }))

    await waitFor(() => expect(onSaved).toHaveBeenCalledWith({ contentVersion: 4, staleAnalysisCount: 2 }))
    expect(fetchMock).toHaveBeenCalledTimes(1)
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit]
    expect(url).toBe('/api/recordings/rec-1/segments/seg-2')
    expect(init.method).toBe('PATCH')
    expect(JSON.parse(init.body as string)).toEqual({ text: '오타가 있습니다', speakerId: 'spk-1' })
    expect(await screen.findByText('저장됨 — 분석 2건이 수정 전 전사 기준입니다')).toBeInTheDocument()
  })

  test('stale해진 분석이 없으면 개수 문구 없이 "저장됨"만 알린다', async () => {
    setupFetch({ ok: true, contentVersion: 1, staleAnalysisCount: 0 })
    renderEditor()

    fireEvent.click(screen.getByRole('button', { name: '1:05 세그먼트 수정' }))
    fireEvent.click(screen.getByRole('button', { name: '저장' }))

    expect(await screen.findByText('저장됨')).toBeInTheDocument()
  })

  test('화자 미상(null)으로 되돌릴 수 있다', async () => {
    const fetchMock = setupFetch()
    renderEditor()

    fireEvent.click(screen.getByRole('button', { name: '1:05 세그먼트 수정' }))
    fireEvent.change(screen.getByLabelText('화자'), { target: { value: '' } })
    fireEvent.click(screen.getByRole('button', { name: '저장' }))

    await waitFor(() => expect(fetchMock).toHaveBeenCalled())
    const init = (fetchMock.mock.calls[0] as unknown as [string, RequestInit])[1]
    expect(JSON.parse(init.body as string).speakerId).toBeNull()
  })

  test('빈 텍스트는 서버로 보내지 않고 화면에서 막는다', async () => {
    const fetchMock = setupFetch()
    renderEditor()

    fireEvent.click(screen.getByRole('button', { name: '1:05 세그먼트 수정' }))
    fireEvent.change(screen.getByLabelText('세그먼트 텍스트'), { target: { value: '   ' } })
    fireEvent.click(screen.getByRole('button', { name: '저장' }))

    expect(await screen.findByText('세그먼트 텍스트는 비울 수 없습니다')).toBeInTheDocument()
    expect(fetchMock).not.toHaveBeenCalled()
  })

  test('5,000자를 넘으면 서버로 보내지 않는다', async () => {
    const fetchMock = setupFetch()
    renderEditor()

    fireEvent.click(screen.getByRole('button', { name: '1:05 세그먼트 수정' }))
    fireEvent.change(screen.getByLabelText('세그먼트 텍스트'), { target: { value: '가'.repeat(5001) } })
    fireEvent.click(screen.getByRole('button', { name: '저장' }))

    expect(await screen.findByText(/5,?000자/)).toBeInTheDocument()
    expect(fetchMock).not.toHaveBeenCalled()
  })

  test('Esc를 누르면 편집이 취소되고 원문이 그대로 남는다', () => {
    setupFetch()
    renderEditor()

    fireEvent.click(screen.getByRole('button', { name: '1:05 세그먼트 수정' }))
    fireEvent.change(screen.getByLabelText('세그먼트 텍스트'), { target: { value: '날려버릴 수정' } })
    fireEvent.keyDown(screen.getByLabelText('세그먼트 텍스트'), { key: 'Escape' })

    expect(screen.queryByLabelText('세그먼트 텍스트')).not.toBeInTheDocument()
    expect(screen.getByText('오타가 잇습니다')).toBeInTheDocument()
  })

  test('서버 오류 메시지를 그대로 보여주고 편집 모드를 유지한다', async () => {
    setupFetch({ ok: false, error: '전사가 아직 완료되지 않았습니다' }, false)
    const onSaved = jest.fn()
    renderEditor({ onSaved })

    fireEvent.click(screen.getByRole('button', { name: '1:05 세그먼트 수정' }))
    fireEvent.click(screen.getByRole('button', { name: '저장' }))

    expect(await screen.findByText('전사가 아직 완료되지 않았습니다')).toBeInTheDocument()
    expect(screen.getByLabelText('세그먼트 텍스트')).toBeInTheDocument()
    expect(onSaved).not.toHaveBeenCalled()
  })

  test('editable=false면 수정 버튼이 아예 없다', () => {
    setupFetch()
    renderEditor({ editable: false })

    expect(screen.queryByRole('button', { name: '1:05 세그먼트 수정' })).not.toBeInTheDocument()
  })

  test('사람이 정정한 세그먼트에는 "수정됨" 표시가 붙는다', () => {
    setupFetch()
    renderEditor({
      segments: [{ ...SEGMENTS[0], editedAt: '2026-08-27T12:00:00.000Z' }, SEGMENTS[1]],
    })

    expect(screen.getAllByText('수정됨')).toHaveLength(1)
  })

  test('분석 진행 중이면 "진행 중 분석은 수정 전 전사 기준" 안내를 띄운다(§4-3)', () => {
    setupFetch()
    renderEditor({ analyzing: true })

    expect(screen.getByText('진행 중인 분석은 수정 전 전사 기준이 됩니다.')).toBeInTheDocument()
  })

  test('세그먼트가 없으면 빈 상태 문구만 렌더한다', () => {
    setupFetch()
    renderEditor({ segments: [] })

    expect(screen.getByText('전사된 세그먼트가 없습니다.')).toBeInTheDocument()
  })
})
