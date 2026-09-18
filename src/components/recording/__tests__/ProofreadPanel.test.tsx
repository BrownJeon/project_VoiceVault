/** @jest-environment jsdom */
/**
 * ProofreadPanel 컴포넌트 테스트(task-038 P4).
 *
 * 검증:
 * - HIGH만 기본 체크, 0건 문구
 * - stale 항목 흐림(opacity-50) + 선택 불가
 * - POST 본문에 itemIds 정확히 포함
 * - 세그먼트 편집 중 적용 버튼 disabled
 * - 시각 링크 href `#t-<floor(startSec)>`
 */

/** @jest-environment jsdom */
import React from 'react'
import { render, screen, fireEvent, waitFor, within } from '@testing-library/react'
import '@testing-library/jest-dom'
import ProofreadPanel from '../ProofreadPanel'

// Mock fetch
global.fetch = jest.fn()

const SEGMENTS = [
  { id: 'seg-1', startSec: 10, text: 'this is wrong text' },
  { id: 'seg-2', startSec: 35, text: 'another text here' },
]

const JOB_DONE = {
  id: 'job-1',
  status: 'DONE',
  transcriptVersion: 1,
  totalBatches: 2,
  doneBatches: 2,
  failedBatches: 0,
  errorMessage: null,
  updatedAt: new Date().toISOString(),
  createdAt: new Date().toISOString(),
  suggestions: [
    {
      id: 'i-1',
      segmentId: 'seg-1',
      original: 'wrong',
      suggested: 'right',
      charOffset: 8,
      reason: '문맥상 맞춤',
      confidence: 'HIGH',
      appliedAt: null,
    },
    {
      id: 'i-2',
      segmentId: 'seg-2',
      original: 'another',
      suggested: 'other',
      charOffset: 0,
      reason: '발음 유사',
      confidence: 'MEDIUM',
      appliedAt: null,
    },
  ],
}

const JOB_RUNNING = {
  ...JOB_DONE,
  status: 'RUNNING',
  doneBatches: 1,
}

describe('ProofreadPanel', () => {
  beforeEach(() => {
    jest.clearAllMocks()
    ;(global.fetch as jest.Mock).mockClear()
  })

  describe('상태별 렌더링', () => {
    test('job 없음 — 설명 문구만 표시', () => {
      render(
        <ProofreadPanel
          recordingId="rec-1"
          job={null}
          segments={SEGMENTS}
          transcriptContentVersion={1}
          serverNowMs={Date.now()}
          starting={false}
          onStart={jest.fn()}
          onChanged={jest.fn()}
        />,
      )

      expect(screen.getByText(/전사를.*읽지 않/)).toBeInTheDocument()
    })

    test('RUNNING — 진행률 표시 (실제 값만)', () => {
      render(
        <ProofreadPanel
          recordingId="rec-1"
          job={JOB_RUNNING}
          segments={SEGMENTS}
          transcriptContentVersion={1}
          serverNowMs={Date.now()}
          starting={false}
          onStart={jest.fn()}
          onChanged={jest.fn()}
        />,
      )

      expect(screen.getByText(/2개 구간 중 1개 검사 완료/)).toBeInTheDocument()
    })

    test('DONE · 0건 — 검출 안 됨 문구', () => {
      const emptyJob = { ...JOB_DONE, suggestions: [] }
      render(
        <ProofreadPanel
          recordingId="rec-1"
          job={emptyJob}
          segments={SEGMENTS}
          transcriptContentVersion={1}
          serverNowMs={Date.now()}
          starting={false}
          onStart={jest.fn()}
          onChanged={jest.fn()}
        />,
      )

      expect(screen.getByText(/의심되는 단어를 찾지 못했습니다/)).toBeInTheDocument()
    })

    test('FAILED — errorMessage 그대로 표시', () => {
      const failedJob = {
        ...JOB_DONE,
        status: 'FAILED',
        errorMessage: 'LLM 타임아웃으로 검사 실패',
      }
      render(
        <ProofreadPanel
          recordingId="rec-1"
          job={failedJob}
          segments={SEGMENTS}
          transcriptContentVersion={1}
          serverNowMs={Date.now()}
          starting={false}
          onStart={jest.fn()}
          onChanged={jest.fn()}
        />,
      )

      expect(screen.getByText(/LLM 타임아웃으로 검사 실패/)).toBeInTheDocument()
    })
  })

  describe('기본 체크 (HIGH만)', () => {
    test('HIGH만 기본 선택, MEDIUM/LOW는 미선택', () => {
      render(
        <ProofreadPanel
          recordingId="rec-1"
          job={JOB_DONE}
          segments={SEGMENTS}
          transcriptContentVersion={1}
          serverNowMs={Date.now()}
          starting={false}
          onStart={jest.fn()}
          onChanged={jest.fn()}
        />,
      )

      const checkboxes = screen.getAllByRole('checkbox')
      // i-1은 HIGH → 체크됨
      expect((checkboxes[0] as HTMLInputElement).checked).toBe(true)
      // i-2는 MEDIUM → 체크 안 됨
      expect((checkboxes[1] as HTMLInputElement).checked).toBe(false)
    })

    test('[확신도 높음만] 버튼 클릭 후 MEDIUM 항목 제거', async () => {
      render(
        <ProofreadPanel
          recordingId="rec-1"
          job={JOB_DONE}
          segments={SEGMENTS}
          transcriptContentVersion={1}
          serverNowMs={Date.now()}
          starting={false}
          onStart={jest.fn()}
          onChanged={jest.fn()}
        />,
      )

      const highOnlyBtn = screen.getByRole('button', { name: /확신도 높음만/ })
      fireEvent.click(highOnlyBtn)

      const checkboxes = screen.getAllByRole('checkbox')
      expect((checkboxes[0] as HTMLInputElement).checked).toBe(true)
      expect((checkboxes[1] as HTMLInputElement).checked).toBe(false)
    })
  })

  describe('stale 판정', () => {
    test('job.transcriptVersion !== transcriptContentVersion 배너 표시', () => {
      render(
        <ProofreadPanel
          recordingId="rec-1"
          job={JOB_DONE}
          segments={SEGMENTS}
          transcriptContentVersion={2} // 다른 버전
          serverNowMs={Date.now()}
          starting={false}
          onStart={jest.fn()}
          onChanged={jest.fn()}
        />,
      )

      expect(screen.getByText(/검사 이후 전사가 수정됐습니다/)).toBeInTheDocument()
    })

    test('stale 항목 opacity-50 + 선택 불가', () => {
      // 세그먼트 텍스트가 다르면 resolveSpan이 NOT_FOUND → stale
      const staleSuggestion = {
        id: 'i-stale',
        segmentId: 'seg-1',
        original: 'deleted-text',
        suggested: 'new-text',
        charOffset: 0,
        reason: '찾을 수 없음',
        confidence: 'HIGH',
        appliedAt: null,
      }
      const jobWithStale = {
        ...JOB_DONE,
        transcriptVersion: 1,
        suggestions: [staleSuggestion],
      }

      render(
        <ProofreadPanel
          recordingId="rec-1"
          job={jobWithStale}
          segments={SEGMENTS}
          transcriptContentVersion={1}
          serverNowMs={Date.now()}
          starting={false}
          onStart={jest.fn()}
          onChanged={jest.fn()}
        />,
      )

      const listItems = screen.getAllByRole('listitem')
      const staleItem = listItems[0]
      expect(staleItem).toHaveClass('opacity-50')

      const checkbox = staleItem.querySelector('input[type="checkbox"]')
      expect((checkbox as HTMLInputElement).disabled).toBe(true)
    })

    test('stale 항목 문구 표시("전사가 바뀌어 이 항목은 적용할 수 없습니다")', () => {
      const staleSuggestion = {
        ...JOB_DONE.suggestions[0],
        original: 'not-in-text',
      }
      const jobWithStale = { ...JOB_DONE, suggestions: [staleSuggestion] }

      render(
        <ProofreadPanel
          recordingId="rec-1"
          job={jobWithStale}
          segments={SEGMENTS}
          transcriptContentVersion={1}
          serverNowMs={Date.now()}
          starting={false}
          onStart={jest.fn()}
          onChanged={jest.fn()}
        />,
      )

      expect(screen.getByText(/전사가 바뀌어 이 항목은 적용할 수 없습니다/)).toBeInTheDocument()
    })
  })

  describe('POST 요청 본문', () => {
    test('적용 시 itemIds를 올바르게 전송', async () => {
      ;(global.fetch as jest.Mock).mockResolvedValue({
        ok: true,
        json: async () => ({
          ok: true,
          applied: ['i-1'],
          skipped: [],
          staleAnalysisCount: 0,
          contentVersion: 2,
        }),
      })

      const onChanged = jest.fn()
      render(
        <ProofreadPanel
          recordingId="rec-1"
          job={JOB_DONE}
          segments={SEGMENTS}
          transcriptContentVersion={1}
          serverNowMs={Date.now()}
          starting={false}
          onStart={jest.fn()}
          onChanged={onChanged}
        />,
      )

      // HIGH 항목만 선택됨 (i-1)
      const applyBtn = screen.getByRole('button', { name: /선택 .* 적용/ })
      fireEvent.click(applyBtn)

      await waitFor(() => {
        expect(global.fetch).toHaveBeenCalledWith(
          '/api/recordings/rec-1/proofread/apply',
          expect.objectContaining({
            method: 'POST',
            body: expect.stringContaining('"itemIds":["i-1"]'),
          }),
        )
      })
    })

    test('여러 항목 선택 후 적용', async () => {
      ;(global.fetch as jest.Mock).mockResolvedValue({
        ok: true,
        json: async () => ({
          ok: true,
          applied: ['i-1', 'i-2'],
          skipped: [],
          staleAnalysisCount: 0,
          contentVersion: 2,
        }),
      })

      render(
        <ProofreadPanel
          recordingId="rec-1"
          job={JOB_DONE}
          segments={SEGMENTS}
          transcriptContentVersion={1}
          serverNowMs={Date.now()}
          starting={false}
          onStart={jest.fn()}
          onChanged={jest.fn()}
        />,
      )

      // 전체 선택
      const selectAllBtn = screen.getByRole('button', { name: /전체 선택/ })
      fireEvent.click(selectAllBtn)

      const applyBtn = screen.getByRole('button', { name: /선택 .* 적용/ })
      fireEvent.click(applyBtn)

      await waitFor(() => {
        const calls = (global.fetch as jest.Mock).mock.calls
        const lastCall = calls[calls.length - 1]
        expect(lastCall[1].body).toContain('"i-1"')
        expect(lastCall[1].body).toContain('"i-2"')
      })
    })
  })

  describe('세그먼트 편집 중 적용 버튼', () => {
    test('disabledReason 제공 시 적용 버튼 disabled', () => {
      render(
        <ProofreadPanel
          recordingId="rec-1"
          job={JOB_DONE}
          segments={SEGMENTS}
          transcriptContentVersion={1}
          serverNowMs={Date.now()}
          starting={false}
          onStart={jest.fn()}
          disabledReason="세그먼트 편집을 끝낸 뒤 적용할 수 있습니다"
          onChanged={jest.fn()}
        />,
      )

      const applyBtn = screen.getByRole('button', { name: /선택 .* 적용/ })
      expect((applyBtn as HTMLButtonElement).disabled).toBe(true)
      expect(
        screen.getByText(/세그먼트 편집을 끝낸 뒤 적용할 수 있습니다/),
      ).toBeInTheDocument()
    })

    test('disabledReason 없으면 적용 버튼 활성화', () => {
      render(
        <ProofreadPanel
          recordingId="rec-1"
          job={JOB_DONE}
          segments={SEGMENTS}
          transcriptContentVersion={1}
          serverNowMs={Date.now()}
          starting={false}
          onStart={jest.fn()}
          onChanged={jest.fn()}
        />,
      )

      const applyBtn = screen.getByRole('button', { name: /선택 .* 적용/ })
      expect((applyBtn as HTMLButtonElement).disabled).toBe(false)
    })
  })

  describe('시각 링크 (Ask 인용 앵커)', () => {
    test('href는 #t-<floor(startSec)> 형식', () => {
      render(
        <ProofreadPanel
          recordingId="rec-1"
          job={JOB_DONE}
          segments={SEGMENTS}
          transcriptContentVersion={1}
          serverNowMs={Date.now()}
          starting={false}
          onStart={jest.fn()}
          onChanged={jest.fn()}
        />,
      )

      const links = screen.getAllByRole('link', { name: /해당 구간/ })
      expect(links[0]).toHaveAttribute('href', '#t-10') // startSec: 10
      expect(links[1]).toHaveAttribute('href', '#t-35') // startSec: 35
    })

    test('startSec 35.7 → #t-35 (floor)', () => {
      const segmentWithFloat = {
        id: 'seg-3',
        startSec: 35.7,
        text: 'text',
      }
      const jobWithFloat = {
        ...JOB_DONE,
        suggestions: [
          {
            ...JOB_DONE.suggestions[0],
            segmentId: 'seg-3',
          },
        ],
      }

      render(
        <ProofreadPanel
          recordingId="rec-1"
          job={jobWithFloat}
          segments={[...SEGMENTS, segmentWithFloat]}
          transcriptContentVersion={1}
          serverNowMs={Date.now()}
          starting={false}
          onStart={jest.fn()}
          onChanged={jest.fn()}
        />,
      )

      const link = screen.getByRole('link', { name: /해당 구간/ })
      expect(link).toHaveAttribute('href', '#t-35')
    })
  })

  describe('문맥 스니펫', () => {
    test('스니펫에서 대상 span은 <mark> 태그로 강조', () => {
      render(
        <ProofreadPanel
          recordingId="rec-1"
          job={JOB_DONE}
          segments={SEGMENTS}
          transcriptContentVersion={1}
          serverNowMs={Date.now()}
          starting={false}
          onStart={jest.fn()}
          onChanged={jest.fn()}
        />,
      )

      // 'wrong'이 mark로 강조되어야 함
      const marks = screen.getAllByRole('mark')
      expect(marks.length).toBeGreaterThan(0)
      expect(marks[0].textContent).toContain('wrong')
    })

    test('스니펫 앞뒤에 "…" 추가(길이 초과 시)', () => {
      const longSegment = {
        id: 'seg-long',
        startSec: 0,
        text: 'a'.repeat(100) + 'target' + 'b'.repeat(100),
      }
      const jobWithSnippet = {
        ...JOB_DONE,
        suggestions: [
          {
            ...JOB_DONE.suggestions[0],
            segmentId: 'seg-long',
            original: 'target',
            charOffset: 100,
          },
        ],
      }

      render(
        <ProofreadPanel
          recordingId="rec-1"
          job={jobWithSnippet}
          segments={[...SEGMENTS, longSegment]}
          transcriptContentVersion={1}
          serverNowMs={Date.now()}
          starting={false}
          onStart={jest.fn()}
          onChanged={jest.fn()}
        />,
      )

      // mark를 찾고, 그 부모 paragraph의 textContent에 "…"이 양쪽에 있는지 확인
      const marks = screen.getAllByRole('mark')
      expect(marks.length).toBeGreaterThan(0)

      const snippetParagraph = marks[0].closest('p')
      expect(snippetParagraph).toBeInTheDocument()

      const snippetText = snippetParagraph?.textContent ?? ''
      expect(snippetText).toMatch(/^…/) // 시작에 "…"
      expect(snippetText).toContain('target') // mark의 내용
      expect(snippetText).toMatch(/…$/) // 끝에 "…"
    })
  })

  describe('confidence 칩 렌더링', () => {
    test('HIGH/MEDIUM/LOW 정확히 표시', () => {
      render(
        <ProofreadPanel
          recordingId="rec-1"
          job={JOB_DONE}
          segments={SEGMENTS}
          transcriptContentVersion={1}
          serverNowMs={Date.now()}
          starting={false}
          onStart={jest.fn()}
          onChanged={jest.fn()}
        />,
      )

      // 버튼의 "확신도 높음만"과 구분하기 위해 list items 내에서만 검색
      const listItems = screen.getAllByRole('listitem')
      expect(listItems.length).toBeGreaterThan(0)

      expect(within(listItems[0]).getByText(/확신도 높음/)).toBeInTheDocument()
      expect(within(listItems[1]).getByText(/확신도 보통/)).toBeInTheDocument()
    })
  })

  describe('선택 상태 관리', () => {
    test('체크박스 토글 동작', () => {
      render(
        <ProofreadPanel
          recordingId="rec-1"
          job={JOB_DONE}
          segments={SEGMENTS}
          transcriptContentVersion={1}
          serverNowMs={Date.now()}
          starting={false}
          onStart={jest.fn()}
          onChanged={jest.fn()}
        />,
      )

      const checkboxes = screen.getAllByRole('checkbox')
      // i-1은 기본 선택, i-2는 기본 미선택
      expect((checkboxes[0] as HTMLInputElement).checked).toBe(true)
      expect((checkboxes[1] as HTMLInputElement).checked).toBe(false)

      // i-2 토글
      fireEvent.click(checkboxes[1])
      expect((checkboxes[1] as HTMLInputElement).checked).toBe(true)

      // 다시 토글
      fireEvent.click(checkboxes[1])
      expect((checkboxes[1] as HTMLInputElement).checked).toBe(false)
    })

    test('목록이 바뀌면 기본값(HIGH만)으로 리셋', () => {
      const { rerender } = render(
        <ProofreadPanel
          recordingId="rec-1"
          job={JOB_DONE}
          segments={SEGMENTS}
          transcriptContentVersion={1}
          serverNowMs={Date.now()}
          starting={false}
          onStart={jest.fn()}
          onChanged={jest.fn()}
        />,
      )

      let checkboxes = screen.getAllByRole('checkbox')
      fireEvent.click(checkboxes[1]) // MEDIUM 선택
      expect((checkboxes[1] as HTMLInputElement).checked).toBe(true)

      // 다른 suggestions로 리렌더
      const newJob = {
        ...JOB_DONE,
        suggestions: [
          {
            ...JOB_DONE.suggestions[0],
            id: 'i-new',
          },
        ],
      }
      rerender(
        <ProofreadPanel
          recordingId="rec-1"
          job={newJob}
          segments={SEGMENTS}
          transcriptContentVersion={1}
          serverNowMs={Date.now()}
          starting={false}
          onStart={jest.fn()}
          onChanged={jest.fn()}
        />,
      )

      checkboxes = screen.getAllByRole('checkbox')
      expect((checkboxes[0] as HTMLInputElement).checked).toBe(true) // HIGH만 선택됨
    })
  })
})
