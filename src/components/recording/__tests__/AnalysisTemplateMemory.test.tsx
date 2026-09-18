/** @jest-environment jsdom */
/**
 * 템플릿 분석 셀렉트가 **마지막으로 분석에 쓴 템플릿을 기억하는가**.
 *
 * 사용자 보고: "템플릿을 골라 분석한 뒤 다시 들어가보면 셀렉트가 비어 있어서, 어떤 템플릿으로
 * 분석했는지 알 수가 없다." 자동 템플릿 추천을 제거하면서(2026-09-18) 추천 1순위가 채워주던
 * 기본값까지 함께 사라진 자리다.
 *
 * 별도 컬럼을 만들지 않고 `analyses[0].templateId`에서 파생시키므로(상세 GET이 `createdAt desc`),
 * 이 테스트는 **파생 규칙 자체**를 고정한다 — 정렬 전제가 깨지거나 누군가 기본값을 다시
 * 빈 문자열로 되돌리면 여기서 잡힌다.
 */
import { render, screen, fireEvent, waitFor } from '@testing-library/react'
import '@testing-library/jest-dom'
import AnalysisResultPanel, { type AnalysisResultItem } from '../AnalysisResultPanel'

const TEMPLATES = [
  { id: 'tpl-1', name: '회의록', category: 'meeting', description: null, isSystem: true },
  { id: 'tpl-2', name: '강의노트', category: 'lecture', description: null, isSystem: true },
]

function analysis(over: Partial<AnalysisResultItem> = {}): AnalysisResultItem {
  return {
    id: 'an-1',
    templateId: 'tpl-1',
    status: 'DONE',
    resultJson: { summary: '요약문' },
    errorMessage: null,
    createdAt: '2026-09-18T09:00:00.000Z',
    transcriptVersion: 0,
    template: { id: 'tpl-1', name: '회의록', category: 'meeting' },
    ...over,
  }
}

function setupFetch(templates = TEMPLATES) {
  global.fetch = jest.fn(async (url: string) => {
    if (url === '/api/templates') return { ok: true, status: 200, json: async () => ({ ok: true, templates }) }
    return { ok: true, status: 202, json: async () => ({ ok: true, analysis: { id: 'an-new' } }) }
  }) as unknown as typeof fetch
}

/** 셀렉트는 템플릿 목록이 도착한 뒤에야 옵션을 갖는다 — 그 전에 값을 읽으면 항상 빈 문자열이다. */
async function selectAfterLoad() {
  await screen.findByRole('option', { name: '회의록' })
  return screen.getByRole('combobox') as HTMLSelectElement
}

beforeEach(() => {
  jest.clearAllMocks()
  setupFetch()
})

describe('분석에 쓴 템플릿을 셀렉트가 기억한다', () => {
  test('분석 이력이 있으면 그 템플릿이 기본 선택된다', async () => {
    render(<AnalysisResultPanel recordingId="rec-1" analyses={[analysis({ templateId: 'tpl-2' })]} />)

    const select = await selectAfterLoad()
    await waitFor(() => expect(select.value).toBe('tpl-2'))
  })

  test('가장 최근 분석을 쓴다 — analyses는 createdAt desc로 내려온다', async () => {
    render(
      <AnalysisResultPanel
        recordingId="rec-1"
        analyses={[
          analysis({ id: 'an-new', templateId: 'tpl-2', createdAt: '2026-09-18T12:00:00.000Z' }),
          analysis({ id: 'an-old', templateId: 'tpl-1', createdAt: '2026-09-18T09:00:00.000Z' }),
        ]}
      />,
    )

    const select = await selectAfterLoad()
    await waitFor(() => expect(select.value).toBe('tpl-2'))
  })

  test('FAILED 분석도 "무엇으로 시도했는지"이므로 기억한다', async () => {
    render(
      <AnalysisResultPanel
        recordingId="rec-1"
        analyses={[analysis({ templateId: 'tpl-2', status: 'FAILED', resultJson: null, errorMessage: '실패' })]}
      />,
    )

    const select = await selectAfterLoad()
    await waitFor(() => expect(select.value).toBe('tpl-2'))
  })

  test('분석 이력이 없으면 비어 있고 [분석 실행]은 비활성이다', async () => {
    render(<AnalysisResultPanel recordingId="rec-1" analyses={[]} />)

    const select = await selectAfterLoad()
    expect(select.value).toBe('')
    expect(screen.getByRole('button', { name: '분석 실행' })).toBeDisabled()
  })

  test('사용자가 고른 값이 기억된 기본값을 이긴다', async () => {
    render(<AnalysisResultPanel recordingId="rec-1" analyses={[analysis({ templateId: 'tpl-2' })]} />)

    const select = await selectAfterLoad()
    await waitFor(() => expect(select.value).toBe('tpl-2'))

    fireEvent.change(select, { target: { value: 'tpl-1' } })
    expect(select.value).toBe('tpl-1')
  })

  test('"선택하세요"를 일부러 고르면 기본값으로 되돌아가지 않는다', async () => {
    render(<AnalysisResultPanel recordingId="rec-1" analyses={[analysis({ templateId: 'tpl-2' })]} />)

    const select = await selectAfterLoad()
    await waitFor(() => expect(select.value).toBe('tpl-2'))

    // 빈 문자열과 "아직 안 고름"을 구분하지 않으면 여기서 tpl-2로 튕겨 돌아간다.
    fireEvent.change(select, { target: { value: '' } })
    expect(select.value).toBe('')
    expect(screen.getByRole('button', { name: '분석 실행' })).toBeDisabled()
  })

  test('지워진 템플릿은 기본값으로 쓰지 않는다 — 셀렉트는 비고 버튼도 비활성', async () => {
    // 목록에 없는 id를 기본값으로 두면 셀렉트는 빈 칸인데 버튼만 활성인 어긋남이 생기고,
    // 눌러도 서버가 거절한다.
    render(<AnalysisResultPanel recordingId="rec-1" analyses={[analysis({ templateId: 'tpl-deleted' })]} />)

    const select = await selectAfterLoad()
    expect(select.value).toBe('')
    expect(screen.getByRole('button', { name: '분석 실행' })).toBeDisabled()
  })

  test('기억된 템플릿이 RUNNING이면 중복 실행을 막는다', async () => {
    render(<AnalysisResultPanel recordingId="rec-1" analyses={[analysis({ templateId: 'tpl-2', status: 'RUNNING', resultJson: null })]} />)

    await selectAfterLoad()
    const button = await screen.findByRole('button', { name: '분석 중…' })
    expect(button).toBeDisabled()
  })
})
