/**
 * task-008 Developer 담당 단위 테스트 — 출처 컨텍스트 조립("[출처N: 제목 MM:SS~MM:SS]"
 * 형식)과 `[출처N]` 인용 파싱. 전부 순수 함수(LLM/네트워크 호출 없음).
 */
import {
  hitsToSources,
  formatMMSS,
  formatSourceLabel,
  buildSourceContext,
  buildAskMessages,
  parseCitedIndices,
  buildCitations,
  stripCitationMarkers,
  ASK_SYSTEM_PROMPT,
  type AskSource,
} from '@/lib/ai/askPrompt'
import type { KbSearchHit } from '@/lib/ai/kbClient'

describe('hitsToSources', () => {
  test('sourceType:recording 메타데이터를 RECORDING AskSource로 변환한다', () => {
    const hits: KbSearchHit[] = [
      {
        id: 'p1',
        score: 0.9,
        text: '오늘 회의에서는 예산안을 논의했다.',
        metadata: { sourceType: 'recording', recordingId: 'rec-1', recordingTitle: '주간 회의', startSec: 65, endSec: 95 },
      },
    ]
    const sources = hitsToSources(hits)
    expect(sources).toHaveLength(1)
    expect(sources[0]).toMatchObject({ sourceType: 'RECORDING', sourceId: 'rec-1', title: '주간 회의', startSec: 65, endSec: 95 })
  })

  test('sourceType:knowledge 메타데이터를 KNOWLEDGE AskSource로 변환한다(타임스탬프 없음)', () => {
    const hits: KbSearchHit[] = [
      { id: 'p2', score: 0.8, text: '참고 문서 내용', metadata: { sourceType: 'knowledge', knowledgeSourceId: 'ks-1', title: '가이드' } },
    ]
    const sources = hitsToSources(hits)
    expect(sources[0]).toMatchObject({ sourceType: 'KNOWLEDGE', sourceId: 'ks-1', title: '가이드' })
    expect(sources[0].startSec).toBeUndefined()
  })

  test('알 수 없는 sourceType은 건너뛴다', () => {
    const hits: KbSearchHit[] = [{ id: 'p3', score: 0.5, text: 'x', metadata: { sourceType: 'unknown' } }]
    expect(hitsToSources(hits)).toEqual([])
  })
})

describe('formatMMSS', () => {
  test('MM:SS로 포맷(초 내림)', () => {
    expect(formatMMSS(0)).toBe('00:00')
    expect(formatMMSS(65)).toBe('01:05')
    expect(formatMMSS(65.9)).toBe('01:05')
    expect(formatMMSS(3661)).toBe('61:01') // 1시간 넘어도 분:초로만(시 단위 없음)
  })
})

describe('formatSourceLabel / buildSourceContext', () => {
  const recordingSource: AskSource = { sourceType: 'RECORDING', sourceId: 'rec-1', title: '주간 회의', snippet: '예산안 논의', startSec: 65, endSec: 95 }
  const knowledgeSource: AskSource = { sourceType: 'KNOWLEDGE', sourceId: 'ks-1', title: '가이드', snippet: '참고 문서 내용' }

  test('RECORDING 출처는 "[출처N: 제목 MM:SS~MM:SS]" 형식', () => {
    expect(formatSourceLabel(recordingSource, 1)).toBe('[출처1: 주간 회의 01:05~01:35]')
  })

  test('KNOWLEDGE 출처(타임스탬프 없음)는 "[출처N: 제목]" 형식', () => {
    expect(formatSourceLabel(knowledgeSource, 2)).toBe('[출처2: 가이드]')
  })

  test('buildSourceContext는 출처가 없으면 안내 문구를 반환한다', () => {
    expect(buildSourceContext([])).toBe('(관련 발췌를 찾지 못했습니다.)')
  })

  test('buildSourceContext는 각 출처를 라벨+스니펫으로 조립하고 번호를 1부터 매긴다', () => {
    const block = buildSourceContext([recordingSource, knowledgeSource])
    expect(block).toContain('[출처1: 주간 회의 01:05~01:35]')
    expect(block).toContain('예산안 논의')
    expect(block).toContain('[출처2: 가이드]')
    expect(block).toContain('참고 문서 내용')
  })
})

describe('buildAskMessages', () => {
  test('system(ASK_SYSTEM_PROMPT) + history + user(참고 발췌+질문) 순서로 조립된다', () => {
    const sources: AskSource[] = [{ sourceType: 'KNOWLEDGE', sourceId: 'ks-1', title: '가이드', snippet: '내용' }]
    const history = [{ role: 'user' as const, content: '이전 질문' }, { role: 'assistant' as const, content: '이전 답변' }]
    const messages = buildAskMessages('오늘 회의 요약해줘', sources, history)

    expect(messages[0]).toEqual({ role: 'system', content: ASK_SYSTEM_PROMPT })
    expect(messages[1]).toEqual(history[0])
    expect(messages[2]).toEqual(history[1])
    expect(messages[3].role).toBe('user')
    expect(messages[3].content).toContain('## 참고 발췌')
    expect(messages[3].content).toContain('[출처1: 가이드]')
    expect(messages[3].content).toContain('## 질문')
    expect(messages[3].content).toContain('오늘 회의 요약해줘')
  })

  test('history 생략 시 system+user 2개 메시지만 만든다', () => {
    const messages = buildAskMessages('질문', [])
    expect(messages).toHaveLength(2)
  })

  test('history의 이전 턴 [출처N] 표기는 중립 문구로 치환된다(Reviewer REV-008 MEDIUM 대응)', () => {
    const history = [{ role: 'assistant' as const, content: '지난 답변에서 [출처1: 회의 01:00~01:30]을 근거로 말했다.' }]
    const messages = buildAskMessages('질문', [], history)
    expect(messages[1].content).toBe('지난 답변에서 [이전 답변의 출처 인용]을 근거로 말했다.')
    expect(messages[1].content).not.toContain('[출처1')
  })
})

describe('stripCitationMarkers', () => {
  test('"[출처N: 제목 ...]" 형식을 중립 문구로 치환한다', () => {
    expect(stripCitationMarkers('[출처1: 주간 회의 01:05~01:35]')).toBe('[이전 답변의 출처 인용]')
  })

  test('제목 없이 번호만 있는 "[출처N]"도 치환한다', () => {
    expect(stripCitationMarkers('근거는 [출처2]다.')).toBe('근거는 [이전 답변의 출처 인용]다.')
  })

  test('여러 개를 모두 치환한다', () => {
    expect(stripCitationMarkers('[출처1]과 [출처2: 문서]')).toBe('[이전 답변의 출처 인용]과 [이전 답변의 출처 인용]')
  })

  test('인용 표기가 없으면 원문 그대로', () => {
    expect(stripCitationMarkers('출처 표기가 없는 평범한 문장')).toBe('출처 표기가 없는 평범한 문장')
  })
})

describe('parseCitedIndices', () => {
  test('여러 [출처N] 표기에서 번호를 추출한다', () => {
    expect(parseCitedIndices('답변입니다 [출처1]. 추가로 [출처2: 제목]도 참고.')).toEqual([1, 2])
  })

  test('중복 표기는 한 번만 반환하고 오름차순 정렬한다', () => {
    expect(parseCitedIndices('[출처3] 그리고 [출처1], 또 [출처3]')).toEqual([1, 3])
  })

  test('두 자리 이상 번호도 지원한다', () => {
    expect(parseCitedIndices('[출처12: 제목]')).toEqual([12])
  })

  test('인용 표기가 없으면 빈 배열', () => {
    expect(parseCitedIndices('출처 없이 답합니다.')).toEqual([])
  })
})

describe('buildCitations', () => {
  const sources: AskSource[] = [
    { sourceType: 'RECORDING', sourceId: 'rec-1', title: '회의', snippet: 'A', startSec: 10, endSec: 20 },
    { sourceType: 'KNOWLEDGE', sourceId: 'ks-1', title: '문서', snippet: 'B' },
  ]

  test('인덱스를 sources 배열로 역참조해 citations를 만든다(1-base)', () => {
    const citations = buildCitations(sources, [1, 2])
    expect(citations).toEqual([
      { sourceType: 'RECORDING', sourceId: 'rec-1', title: '회의', snippet: 'A', startSec: 10, endSec: 20 },
      { sourceType: 'KNOWLEDGE', sourceId: 'ks-1', title: '문서', snippet: 'B' },
    ])
  })

  test('범위 밖 인덱스는 조용히 건너뛴다', () => {
    expect(buildCitations(sources, [1, 99, 0, -1])).toEqual([
      { sourceType: 'RECORDING', sourceId: 'rec-1', title: '회의', snippet: 'A', startSec: 10, endSec: 20 },
    ])
  })

  test('빈 인덱스 배열이면 빈 citations', () => {
    expect(buildCitations(sources, [])).toEqual([])
  })

  test('KNOWLEDGE 출처는 startSec/endSec 필드 자체가 없다', () => {
    const citations = buildCitations(sources, [2])
    expect(citations[0]).not.toHaveProperty('startSec')
    expect(citations[0]).not.toHaveProperty('endSec')
  })
})
