/**
 * task-003 analyst §5 Fixture A/B/C 렌더링 assertion + §1-B/§2 핵심 로직 단위테스트.
 * mock 데이터는 `fixtures.ts` 참조. 실제 LLM 호출 없음.
 */
import {
  renderPromptTemplate,
  validateTemplateSyntax,
  TemplateSyntaxError,
  schemaToSkeleton,
  schemaToFieldList,
  buildOutputFormat,
  formatKst,
  buildSpeakerList,
  formatTranscriptLines,
  truncateTranscript,
  TRANSCRIPT_CHAR_BUDGET,
  type JsonSchemaNode,
} from '@/lib/ai/promptBuilder'
import { extractJson } from '@/lib/ai/extractJson'
import { FIXTURE_A_VARS, FIXTURE_B_VARS, FIXTURE_C_VARS, TPL_LECTURE, TPL_MEETING, TPL_PERSONAL } from './fixtures'

describe('renderPromptTemplate — Fixture A(회의, 부가정보 3종 전부)', () => {
  const rendered = renderPromptTemplate(TPL_MEETING.promptTemplate, FIXTURE_A_VARS)

  test('배경 정보 헤더와 3개 항목이 모두 렌더링된다', () => {
    expect(rendered).toContain('## 배경 정보')
    expect(rendered).toContain('- 주제: 8월 4주차 제품 주간회의')
    expect(rendered).toContain('- 목적: 출시 일정 확정')
    expect(rendered).toContain('- 사전 이슈/키워드: 결제 모듈 지연, 베타 피드백')
  })

  test('인라인 조건+치환이 지시부에서도 함께 적용된다', () => {
    expect(rendered).toContain('회의 목적("출시 일정 확정")')
  })

  test('치환 후 {{ 토큰이 남지 않는다', () => {
    expect(rendered).not.toContain('{{')
  })
})

describe('renderPromptTemplate — Fixture B(강의, topic만)', () => {
  const rendered = renderPromptTemplate(TPL_LECTURE.promptTemplate, FIXTURE_B_VARS)

  test('배경 정보 헤더와 주제 줄은 존재한다', () => {
    expect(rendered).toContain('## 배경 정보')
    expect(rendered).toContain('- 주제: 제네릭')
  })

  test('purpose/issues가 비어있으므로 해당 줄은 완전히 사라진다(빈 줄로 남지 않음)', () => {
    expect(rendered).not.toContain('- 수강 목적:')
    expect(rendered).not.toContain('- 관심 이슈/키워드:')
    expect(rendered).not.toContain('{{#purpose}}')
  })

  test('치환 후 {{ 토큰이 남지 않는다', () => {
    expect(rendered).not.toContain('{{')
  })
})

describe('renderPromptTemplate — Fixture C(개인메모, 부가정보 없음)', () => {
  const rendered = renderPromptTemplate(TPL_PERSONAL.promptTemplate, FIXTURE_C_VARS)

  test('배경 정보 블록 전체가 제거된다(헤더 자체가 없음)', () => {
    expect(rendered).not.toContain('## 배경 정보')
    expect(rendered).not.toContain('{{#background}}')
  })

  test('화자 표시명이 세그먼트 줄에 반영된다', () => {
    expect(rendered).toContain('[00:00:02] 나:')
  })

  test('치환 후 {{ 토큰이 남지 않는다', () => {
    expect(rendered).not.toContain('{{')
  })
})

describe('Pass 0 검증', () => {
  test('허용 밖 placeholder는 E_UNKNOWN_PLACEHOLDER', () => {
    expect(() => validateTemplateSyntax('내용 {{transcript}} {{unknownVar}}')).toThrow(TemplateSyntaxError)
    try {
      validateTemplateSyntax('내용 {{transcript}} {{unknownVar}}')
      fail('should throw')
    } catch (e) {
      expect(e).toBeInstanceOf(TemplateSyntaxError)
      expect((e as TemplateSyntaxError).code).toBe('E_UNKNOWN_PLACEHOLDER')
    }
  })

  test('짝이 맞지 않는 조건 마커는 E_UNBALANCED_MARKER', () => {
    try {
      validateTemplateSyntax('{{#topic}}내용{{transcript}}')
      fail('should throw')
    } catch (e) {
      expect(e).toBeInstanceOf(TemplateSyntaxError)
      expect((e as TemplateSyntaxError).code).toBe('E_UNBALANCED_MARKER')
    }
  })

  test('{{transcript}} 누락은 E_MISSING_TRANSCRIPT', () => {
    try {
      validateTemplateSyntax('전사가 없는 템플릿입니다 {{recordingTitle}}')
      fail('should throw')
    } catch (e) {
      expect(e).toBeInstanceOf(TemplateSyntaxError)
      expect((e as TemplateSyntaxError).code).toBe('E_MISSING_TRANSCRIPT')
    }
  })

  test('유효한 템플릿은 통과한다', () => {
    expect(() => validateTemplateSyntax('내용: {{transcript}}')).not.toThrow()
  })
})

describe('§1-E 배경 정보 자동 삽입', () => {
  test('배경 정보 처리가 전혀 없는 템플릿은 저장 시 표준 블록이 자동 삽입된다', () => {
    const rendered = renderPromptTemplate('제목: {{recordingTitle}}\n\n내용:\n{{transcript}}', FIXTURE_A_VARS)
    expect(rendered).toContain('## 배경 정보')
    expect(rendered).toContain('- 주제: 8월 4주차 제품 주간회의')
  })

  test('배경 정보 처리가 있는 템플릿에는 삽입하지 않는다(중복 방지)', () => {
    const custom = '{{#topic}}주제: {{topic}}{{/topic}}\n{{transcript}}'
    const rendered = renderPromptTemplate(custom, FIXTURE_A_VARS)
    expect(rendered.match(/주제:/g)?.length).toBe(1)
  })
})

describe('Pass 4 — 연속 빈 줄 축약', () => {
  test('3개 이상 연속 빈 줄은 1개로 축약되고, 1~2개는 그대로 유지된다', () => {
    const vars = { ...FIXTURE_C_VARS }
    const template = 'A\n\n\n\nB\n\nC\n{{transcript}}'
    const rendered = renderPromptTemplate(template, vars, { autoInsertBackground: false })
    expect(rendered).toBe('A\n\nB\n\nC\n' + vars.transcript)
  })
})

describe('formatKst', () => {
  test('UTC epoch를 KST(UTC+9)로 변환한다(시스템 타임존과 무관)', () => {
    // 2026-08-25T01:00:00Z -> KST 2026-08-25 10:00
    expect(formatKst(new Date('2026-08-25T01:00:00.000Z'))).toBe('2026-08-25 10:00')
  })

  test('자정 근처 날짜 롤오버도 정확하다', () => {
    // 2026-08-24T15:30:00Z -> KST 2026-08-25 00:30
    expect(formatKst(new Date('2026-08-24T15:30:00.000Z'))).toBe('2026-08-25 00:30')
  })
})

describe('buildSpeakerList', () => {
  test('label 오름차순 정렬 + displayName(label) 포맷', () => {
    expect(
      buildSpeakerList([
        { label: 'SPEAKER_01', displayName: '박대리' },
        { label: 'SPEAKER_00', displayName: '김팀장' },
      ]),
    ).toBe('김팀장(SPEAKER_00), 박대리(SPEAKER_01)')
  })

  test('displayName이 없으면 label만', () => {
    expect(buildSpeakerList([{ label: 'SPEAKER_00', displayName: null }])).toBe('SPEAKER_00')
  })

  test('화자가 없으면 안내 문구', () => {
    expect(buildSpeakerList([])).toBe('(화자 정보 없음)')
  })
})

describe('formatTranscriptLines', () => {
  test('seq 순 정렬, 화자 미상 처리, 타임스탬프 포맷', () => {
    const lines = formatTranscriptLines([
      { seq: 1, startSec: 65, text: ' 안녕 ', speaker: { label: 'SPEAKER_00', displayName: null } },
      { seq: 0, startSec: 2, text: '시작', speaker: null },
    ])
    expect(lines).toBe('[00:00:02] (화자 미상): 시작\n[00:01:05] SPEAKER_00: 안녕')
  })
})

describe('truncateTranscript', () => {
  test('예산 이내면 그대로 반환한다', () => {
    expect(truncateTranscript('짧은 전사')).toBe('짧은 전사')
  })

  test('예산 초과 시 앞 16000/뒤 8000자 + 중략 표시로 절단한다', () => {
    const lines = Array.from({ length: 2000 }, (_, i) => `[00:00:00] 화자: 문장 ${i}`)
    const full = lines.join('\n')
    expect(full.length).toBeGreaterThan(TRANSCRIPT_CHAR_BUDGET)

    const truncated = truncateTranscript(full)
    expect(truncated).toContain('...[중략: 분량 제한으로 전사 일부 생략]...')
    expect(truncated.startsWith(full.slice(0, 100))).toBe(true)
    expect(truncated.endsWith(full.slice(-100))).toBe(true)
    // 줄 경계 스냅 — 잘린 조각이 부분 줄로 끝나지 않는다
    const [frontPart] = truncated.split('\n...[중략')
    expect(full.startsWith(frontPart)).toBe(true)
  })
})

describe('extractJson — 관용 추출', () => {
  test('순수 JSON', () => {
    expect(extractJson('{"a":1}')).toEqual({ a: 1 })
  })

  test('코드펜스로 감싸진 JSON', () => {
    expect(extractJson('```json\n{"a":1}\n```')).toEqual({ a: 1 })
  })

  test('전후 잡담이 섞인 JSON', () => {
    expect(extractJson('여기 있습니다:\n{"a":1}\n감사합니다')).toEqual({ a: 1 })
  })

  test('JSON을 전혀 찾을 수 없으면 throw', () => {
    expect(() => extractJson('그냥 텍스트입니다')).toThrow()
  })
})

describe('§2 buildOutputFormat / schemaToSkeleton / schemaToFieldList', () => {
  const schema: JsonSchemaNode = {
    type: 'object',
    properties: {
      summary: { type: 'string', description: '요약' },
      priority: { type: 'string', enum: ['HIGH', 'MEDIUM', 'LOW'], description: '우선순위' },
      tags: { type: 'array', items: { type: 'string' }, description: '태그 목록' },
      mood: { type: ['string', 'null'], description: '기분' },
      score: { type: 'number', description: '점수' },
      items: {
        type: 'array',
        description: '항목들',
        items: {
          type: 'object',
          properties: {
            name: { type: 'string', description: '이름' },
          },
          required: ['name'],
          additionalProperties: false,
        },
      },
    },
    required: ['summary', 'priority', 'tags', 'mood', 'score', 'items'],
    additionalProperties: false,
  }

  test('스켈레톤은 스키마 구조를 그대로 만족한다', () => {
    const skeleton = JSON.parse(schemaToSkeleton(schema))
    expect(typeof skeleton.summary).toBe('string')
    expect(skeleton.summary.startsWith('<')).toBe(true)
    expect(skeleton.priority).toBe('HIGH') // enum 첫 값
    expect(skeleton.tags).toEqual([expect.stringContaining('1'), expect.stringContaining('2')])
    expect(skeleton.mood).toMatch(/^<.+>$/)
    expect(skeleton.score).toBe(0)
    expect(skeleton.items).toHaveLength(1)
    expect(skeleton.items[0]).toHaveProperty('name')
  })

  test('필드 정의 목록에 경로·타입·필수여부·설명·enum이 포함된다', () => {
    const fieldList = schemaToFieldList(schema)
    expect(fieldList).toContain('- summary (string, 필수): 요약')
    expect(fieldList).toContain('허용값: HIGH|MEDIUM|LOW')
    expect(fieldList).toContain('- mood (string|null, 필수): 기분')
    expect(fieldList).toContain('- items[].name (string, 필수): 이름') // array-of-object 재귀
  })

  test('buildOutputFormat은 코드펜스 없이 필드 정의 + 스켈레톤을 포함한다', () => {
    const output = buildOutputFormat(schema)
    expect(output).toContain('## 출력 형식')
    expect(output).not.toContain('```')
    expect(output).toContain('필드 정의:')
    expect(output).toContain('예시 스켈레톤')
  })
})
