/**
 * `formatForEmail` — AI 채널 포맷팅(mock LLM) 단위테스트(task-009 "단위 테스트: 채널
 * 포맷터"). `formatter.ts`가 `runJsonAnalysis`(→`validateOutput`의 R4 placeholder 검사)를
 * 재사용하지 않고 자체 ajv 검증+1회 재시도를 구현한 이유(단일 태그로만 이루어진 한 줄
 * HTML을 "자리표시자 잔존"으로 오판하는 것을 피하기 위함)가 실제로 유효한지를 회귀
 * 방어하는 케이스를 포함한다.
 */
import { buildEmailFormatMessages, formatForEmail } from '../formatter'
import { AnalysisSchemaError } from '@/lib/ai/schemaValidate'
import type { LlmMessage, LlmCallOptions } from '@/lib/ai/llmClient'
import type { ShareSourceData } from '../types'

type ChatFn = (messages: LlmMessage[], opts?: LlmCallOptions) => Promise<string>

const SOURCE: ShareSourceData = {
  recordingTitle: '주간 회의',
  recordingCreatedAt: new Date('2026-08-20T01:00:00Z'),
  templateName: '회의록 템플릿',
  resultJson: { summary: '이번 주 진행 상황 공유' },
  shareUrl: 'https://voicevault.example.com/shared/abc123',
}

describe('buildEmailFormatMessages', () => {
  test('system + user 2개 메시지, user에 녹음 정보·분석 결과·공유 링크를 포함한다', () => {
    const messages = buildEmailFormatMessages(SOURCE)
    expect(messages).toHaveLength(2)
    expect(messages[0].role).toBe('system')
    expect(messages[1].content).toContain('주간 회의')
    expect(messages[1].content).toContain('회의록 템플릿')
    expect(messages[1].content).toContain('이번 주 진행 상황 공유')
    expect(messages[1].content).toContain(SOURCE.shareUrl)
  })
})

describe('formatForEmail — 1차 시도 성공', () => {
  test('유효한 JSON을 그대로 파싱해 반환한다', async () => {
    const raw = JSON.stringify({ subject: '주간 회의 공유', text: '평문', html: '<h2>요약</h2><p>내용</p>' })
    const chatFn: ChatFn = jest.fn().mockResolvedValue(raw)
    const result = await formatForEmail(SOURCE, chatFn)
    expect(chatFn).toHaveBeenCalledTimes(1)
    expect(result).toEqual({ subject: '주간 회의 공유', text: '평문', html: '<h2>요약</h2><p>내용</p>' })
  })

  test('🔒 한 줄짜리 단일 태그 html("<...>" 전체 패턴)도 오탐 없이 1차에서 성공한다 — ' +
    '이 케이스가 통과해야 validateOutput의 R4 placeholder 검사를 재사용하지 않은 설계 결정이 유효하다', async () => {
    // html 값 전체가 "<...>" 형태(줄바꿈 없는 단일 태그) — schemaValidate.validateOutput을
    // 그대로 썼다면 checkPlaceholderLeftovers가 "자리표시자 잔존"으로 오판해 불필요한
    // 재시도를 유발했을 케이스.
    const raw = JSON.stringify({ subject: '제목', text: '본문', html: '<p>한 줄짜리 본문입니다</p>' })
    const chatFn: ChatFn = jest.fn().mockResolvedValue(raw)
    const result = await formatForEmail(SOURCE, chatFn)
    expect(chatFn).toHaveBeenCalledTimes(1)
    expect(result.html).toBe('<p>한 줄짜리 본문입니다</p>')
  })

  test('코드펜스로 감싸진 JSON도 추출 관용으로 성공한다', async () => {
    const raw = '```json\n' + JSON.stringify({ subject: 's', text: 't', html: '<p>h</p>' }) + '\n```'
    const chatFn: ChatFn = jest.fn().mockResolvedValue(raw)
    const result = await formatForEmail(SOURCE, chatFn)
    expect(chatFn).toHaveBeenCalledTimes(1)
    expect(result.subject).toBe('s')
  })
})

describe('formatForEmail — 1차 실패 → 재시도 성공', () => {
  test('1차가 스키마 위반(html 누락)이면 재시도 후 2차에서 성공한다', async () => {
    const bad = JSON.stringify({ subject: 's', text: 't' }) // html 누락
    const good = JSON.stringify({ subject: 's', text: 't', html: '<p>h</p>' })
    const chatFn: ChatFn = jest.fn().mockResolvedValueOnce(bad).mockResolvedValueOnce(good)
    const result = await formatForEmail(SOURCE, chatFn)
    expect(chatFn).toHaveBeenCalledTimes(2)
    expect(result.html).toBe('<p>h</p>')
  })

  test('1차 파싱 실패도 재시도로 복구된다', async () => {
    const chatFn: ChatFn = jest
      .fn()
      .mockResolvedValueOnce('JSON이 아닌 응답')
      .mockResolvedValueOnce(JSON.stringify({ subject: 's', text: 't', html: '<p>h</p>' }))
    const result = await formatForEmail(SOURCE, chatFn)
    expect(chatFn).toHaveBeenCalledTimes(2)
    expect(result.subject).toBe('s')
  })
})

describe('formatForEmail — 재시도까지 모두 실패', () => {
  test('2차도 실패하면 AnalysisSchemaError를 던진다', async () => {
    const chatFn: ChatFn = jest.fn().mockResolvedValue('여전히 JSON이 아님')
    await expect(formatForEmail(SOURCE, chatFn)).rejects.toBeInstanceOf(AnalysisSchemaError)
    expect(chatFn).toHaveBeenCalledTimes(2)
  })

  test('추가 필드(additionalProperties 위반)가 있으면 위반으로 취급해 재시도한다', async () => {
    const badExtra = JSON.stringify({ subject: 's', text: 't', html: '<p>h</p>', extra: 'x' })
    const good = JSON.stringify({ subject: 's', text: 't', html: '<p>h</p>' })
    const chatFn: ChatFn = jest.fn().mockResolvedValueOnce(badExtra).mockResolvedValueOnce(good)
    const result = await formatForEmail(SOURCE, chatFn)
    expect(chatFn).toHaveBeenCalledTimes(2)
    expect(result).not.toHaveProperty('extra')
  })
})
