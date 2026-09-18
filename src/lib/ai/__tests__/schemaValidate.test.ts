/**
 * task-003 analyst §5 Fixture A/C/R 위반 목록 + 재시도 흐름(§3-2) 단위테스트. LLM은 전부
 * mock(`chatFn` 주입) — 실제 home-m4-api 호출 없음.
 */
import {
  validateOutput,
  extractAndValidate,
  runJsonAnalysis,
  AnalysisSchemaError,
  RETRY_PARSE,
  assertSupportedSchema,
  SchemaValidationError,
} from '@/lib/ai/schemaValidate'
import type { LlmMessage } from '@/lib/ai/llmClient'
import { SYSTEM_TEMPLATES } from '@/lib/ai/systemTemplates'
import {
  A_VALID,
  A_FENCED,
  A_VIOLATION,
  A_VIOLATION_EXPECTED,
  A_PARSEFAIL,
  C_VALID,
  C_VIOLATION,
  C_VIOLATION_EXPECTED,
  C_PLACEHOLDER,
  C_PLACEHOLDER_EXPECTED,
  TPL_MEETING,
  TPL_PERSONAL,
} from './fixtures'

describe('extractAndValidate — Fixture A(tpl-meeting)', () => {
  test('A-valid는 그대로 검증 통과', () => {
    const r = extractAndValidate(A_VALID, TPL_MEETING.outputSchema)
    expect(r.ok).toBe(true)
  })

  test('A-fenced(코드펜스+전후 잡담)도 추출 관용으로 통과한다', () => {
    const r = extractAndValidate(A_FENCED, TPL_MEETING.outputSchema)
    expect(r.ok).toBe(true)
    if (r.ok) {
      expect((r.data as { summary: string }).summary).toContain('8월 4주차')
    }
  })

  test('A-violation은 기대 위반 목록과 집합이 일치한다', () => {
    const r = extractAndValidate(A_VIOLATION, TPL_MEETING.outputSchema)
    expect(r.ok).toBe(false)
    if (!r.ok && !r.parseError) {
      expect(new Set(r.violations)).toEqual(A_VIOLATION_EXPECTED)
    } else {
      throw new Error('expected schema violation, not parse error')
    }
  })

  test('A-parsefail은 parseError로 분류된다', () => {
    const r = extractAndValidate(A_PARSEFAIL, TPL_MEETING.outputSchema)
    expect(r.ok).toBe(false)
    expect(!r.ok && r.parseError).toBe(true)
  })
})

describe('extractAndValidate — Fixture C(tpl-personal)', () => {
  test('C-valid는 검증 통과', () => {
    expect(extractAndValidate(C_VALID, TPL_PERSONAL.outputSchema).ok).toBe(true)
  })

  test('C-violation(타입 오류+enum 위반) 기대 목록과 집합 일치', () => {
    const r = extractAndValidate(C_VIOLATION, TPL_PERSONAL.outputSchema)
    expect(r.ok).toBe(false)
    if (!r.ok && !r.parseError) {
      expect(new Set(r.violations)).toEqual(C_VIOLATION_EXPECTED)
    } else {
      throw new Error('expected schema violation, not parse error')
    }
  })

  test('C-placeholder(R4 자리표시자 미치환) 위반 목록 일치', () => {
    const r = extractAndValidate(C_PLACEHOLDER, TPL_PERSONAL.outputSchema)
    expect(r.ok).toBe(false)
    if (!r.ok && !r.parseError) {
      expect(new Set(r.violations)).toEqual(C_PLACEHOLDER_EXPECTED)
    } else {
      throw new Error('expected schema violation, not parse error')
    }
  })
})

describe('validateOutput — 직접 호출', () => {
  test('스키마를 만족하는 데이터는 ok:true', () => {
    expect(validateOutput(JSON.parse(A_VALID), TPL_MEETING.outputSchema)).toEqual({ ok: true })
  })
})

describe('runJsonAnalysis — §3-2 재시도 흐름(1회 고정)', () => {
  const baseMessages: LlmMessage[] = [
    { role: 'system', content: 'sys' },
    { role: 'user', content: 'user prompt' },
  ]

  // task-021 — 라우트가 `callOpts`에서 `timeoutMs`를 뺀 것이 실제 상한 유도로 이어지려면
  // 이 함수가 callOpts를 **양쪽 시도 모두** 그대로 넘겨야 한다. 여기서 옵션을 가로채거나
  // 기본 timeoutMs를 끼워 넣으면 llmBudget이 무력화되므로 그 seam을 고정한다.
  test('callOpts를 1차·재시도 두 호출 모두에 그대로 전달한다(상한 유도 seam)', async () => {
    const chatFn = jest.fn().mockResolvedValueOnce(A_PARSEFAIL).mockResolvedValueOnce(A_VALID)
    const callOpts = { temperature: 0.2 }

    await runJsonAnalysis({ messages: baseMessages, schema: TPL_MEETING.outputSchema, chatFn, callOpts })

    expect(chatFn).toHaveBeenCalledTimes(2)
    expect(chatFn.mock.calls[0][1]).toBe(callOpts)
    expect(chatFn.mock.calls[1][1]).toBe(callOpts)
  })

  test('1차 시도가 통과하면 재시도 없이 attempts=1', async () => {
    const chatFn = jest.fn().mockResolvedValueOnce(A_VALID)
    const result = await runJsonAnalysis({ messages: baseMessages, schema: TPL_MEETING.outputSchema, chatFn })
    expect(result.attempts).toBe(1)
    expect(chatFn).toHaveBeenCalledTimes(1)
  })

  test('추출 관용(A-fenced)으로 복구되면 재시도 없이 attempts=1', async () => {
    const chatFn = jest.fn().mockResolvedValueOnce(A_FENCED)
    const result = await runJsonAnalysis({ messages: baseMessages, schema: TPL_MEETING.outputSchema, chatFn })
    expect(result.attempts).toBe(1)
    expect(chatFn).toHaveBeenCalledTimes(1)
  })

  test('A-parsefail → RETRY_PARSE로 재시도, 2차에 성공하면 attempts=2', async () => {
    const chatFn = jest.fn().mockResolvedValueOnce(A_PARSEFAIL).mockResolvedValueOnce(A_VALID)
    const result = await runJsonAnalysis({ messages: baseMessages, schema: TPL_MEETING.outputSchema, chatFn })
    expect(result.attempts).toBe(2)
    expect(chatFn).toHaveBeenCalledTimes(2)

    const secondCallMessages = chatFn.mock.calls[1][0] as LlmMessage[]
    const lastMessage = secondCallMessages[secondCallMessages.length - 1]
    expect(lastMessage.role).toBe('user')
    expect(lastMessage.content).toBe(RETRY_PARSE)
    // assistant 턴에 1차 원문이 포함된다(§3-2 의사코드)
    expect(secondCallMessages[secondCallMessages.length - 2]).toEqual({ role: 'assistant', content: A_PARSEFAIL })
  })

  test('A-violation → RETRY_SCHEMA(위반 목록 포함)로 재시도, 2차에 성공하면 attempts=2', async () => {
    const chatFn = jest.fn().mockResolvedValueOnce(A_VIOLATION).mockResolvedValueOnce(A_VALID)
    const result = await runJsonAnalysis({ messages: baseMessages, schema: TPL_MEETING.outputSchema, chatFn })
    expect(result.attempts).toBe(2)

    const secondCallMessages = chatFn.mock.calls[1][0] as LlmMessage[]
    const retryMessage = secondCallMessages[secondCallMessages.length - 1]
    // ajv 오류 순서는 구현 상세이므로(analyst §3-3) 순서 무관하게 각 위반 문구 포함 여부만 검증.
    expect(retryMessage.content).toContain('방금 출력이 요구한 JSON 형식을 위반했다')
    for (const v of A_VIOLATION_EXPECTED) {
      expect(retryMessage.content).toContain(v)
    }
  })

  test('2차 시도도 실패하면 AnalysisSchemaError를 throw한다', async () => {
    const chatFn = jest.fn().mockResolvedValueOnce(A_VIOLATION).mockResolvedValueOnce(A_VIOLATION)
    await expect(
      runJsonAnalysis({ messages: baseMessages, schema: TPL_MEETING.outputSchema, chatFn }),
    ).rejects.toThrow(AnalysisSchemaError)
    expect(chatFn).toHaveBeenCalledTimes(2)
  })

  test('2차 시도도 파싱 실패하면 위반 목록에 "JSON 파싱 실패"가 담긴다', async () => {
    const chatFn = jest.fn().mockResolvedValueOnce(A_PARSEFAIL).mockResolvedValueOnce(A_PARSEFAIL)
    try {
      await runJsonAnalysis({ messages: baseMessages, schema: TPL_MEETING.outputSchema, chatFn })
      throw new Error('should have thrown')
    } catch (e) {
      expect(e).toBeInstanceOf(AnalysisSchemaError)
      expect((e as AnalysisSchemaError).violations).toEqual(['JSON 파싱 실패'])
    }
  })
})

describe('extraCheck — ajv가 못 잡는 위반을 같은 재시도 경로에 태운다', () => {
  /**
   * 원래 이 절은 자동 템플릿 추천(`templateRecommend.ts`)의 스키마·중복검사를 소재로
   * `extraCheck`를 검증했다. 2026-09-18에 추천 기능이 제거되면서, 메커니즘 테스트가
   * 사라진 기능에 묶여 있지 않도록 **테스트 안에서 자립하는 최소 소재**로 바꿨다.
   *
   * 검증 대상은 여전히 `runJsonAnalysis`의 일반 훅이다: ajv 구조는 통과하지만 도메인 규칙을
   * 어기는 응답을 `extraCheck`가 잡아내고, 그 위반 문구가 **재시도 프롬프트에 실려** 2회차
   * 호출로 이어지는가.
   */
  const schema = {
    type: 'object',
    required: ['picks'],
    properties: {
      picks: {
        type: 'array',
        minItems: 2,
        maxItems: 2,
        items: {
          type: 'object',
          required: ['id'],
          properties: { id: { type: 'string', enum: ['a', 'b', 'c'] } },
        },
      },
    },
  } as const

  /** 서로 다른 두 개를 골라야 한다 — ajv의 enum·개수로는 표현할 수 없는 규칙이다. */
  function duplicateCheck(data: unknown): string[] {
    const picks = (data as { picks?: { id?: string }[] }).picks ?? []
    const ids = picks.map((p) => p.id)
    return new Set(ids).size === ids.length ? [] : ['/picks: 서로 다른 항목 2개를 골라야 함']
  }

  const VALID = JSON.stringify({ picks: [{ id: 'a' }, { id: 'b' }] })
  const DUPLICATE = JSON.stringify({ picks: [{ id: 'a' }, { id: 'a' }] })
  const BAD_ID = JSON.stringify({ picks: [{ id: 'a' }, { id: 'zzz' }] })

  test('정상 응답은 ajv·extraCheck 둘 다 통과', () => {
    const r = extractAndValidate(VALID, schema)
    expect(r.ok).toBe(true)
    if (r.ok) expect(duplicateCheck(r.data)).toEqual([])
  })

  test('중복은 ajv를 통과하지만 extraCheck가 위반으로 잡는다', () => {
    const r = extractAndValidate(DUPLICATE, schema)
    expect(r.ok).toBe(true) // 구조는 유효 — 위반은 후처리 검사에서 발생
    if (r.ok) expect(duplicateCheck(r.data)).toHaveLength(1)
  })

  test('enum 위반은 ajv 단계에서 잡힌다', () => {
    const r = extractAndValidate(BAD_ID, schema)
    expect(r.ok).toBe(false)
  })

  test('runJsonAnalysis에 extraCheck를 태우면 위반 문구가 재시도 프롬프트에 실린다', async () => {
    const baseMessages: LlmMessage[] = [
      { role: 'system', content: 'sys' },
      { role: 'user', content: 'user prompt' },
    ]
    const chatFn = jest.fn().mockResolvedValueOnce(DUPLICATE).mockResolvedValueOnce(VALID)
    const result = await runJsonAnalysis({ messages: baseMessages, schema, chatFn, extraCheck: duplicateCheck })

    expect(result.attempts).toBe(2)
    const secondCallMessages = chatFn.mock.calls[1][0] as LlmMessage[]
    const retryMessage = secondCallMessages[secondCallMessages.length - 1]
    expect(retryMessage.content).toContain('서로 다른 항목 2개를 골라야 함')
  })
})
describe('§1-E assertSupportedSchema — 저장 시 outputSchema 검증', () => {
  test('시스템 템플릿 6종 outputSchema는 전부 통과한다(lecture의 outline[].points 2단계 중첩 포함)', () => {
    expect(SYSTEM_TEMPLATES).toHaveLength(6)
    for (const t of SYSTEM_TEMPLATES) {
      const result = assertSupportedSchema(t.outputSchema)
      expect(result.schema.additionalProperties).toBe(false)
    }
  })

  test('루트가 object가 아니면 E_ROOT_NOT_OBJECT', () => {
    try {
      assertSupportedSchema({ type: 'string' })
      throw new Error('should throw')
    } catch (e) {
      expect(e).toBeInstanceOf(SchemaValidationError)
      expect((e as SchemaValidationError).code).toBe('E_ROOT_NOT_OBJECT')
    }
  })

  test('허용 밖 키워드($ref 등)는 E_UNSUPPORTED_KEYWORD', () => {
    try {
      assertSupportedSchema({
        type: 'object',
        properties: { a: { type: 'string', $ref: '#/foo' } },
        required: ['a'],
      })
      throw new Error('should throw')
    } catch (e) {
      expect(e).toBeInstanceOf(SchemaValidationError)
      expect((e as SchemaValidationError).code).toBe('E_UNSUPPORTED_KEYWORD')
    }
  })

  test('required가 properties의 부분집합이 아니면 E_REQUIRED_NOT_SUBSET', () => {
    try {
      assertSupportedSchema({ type: 'object', properties: { a: { type: 'string' } }, required: ['b'] })
      throw new Error('should throw')
    } catch (e) {
      expect(e).toBeInstanceOf(SchemaValidationError)
      expect((e as SchemaValidationError).code).toBe('E_REQUIRED_NOT_SUBSET')
    }
  })

  test('object 배열 안에 또 object 배열이 중첩되면 E_NESTING_TOO_DEEP', () => {
    try {
      assertSupportedSchema({
        type: 'object',
        properties: {
          outer: {
            type: 'array',
            items: {
              type: 'object',
              properties: {
                inner: { type: 'array', items: { type: 'object', properties: { x: { type: 'string' } }, required: ['x'] } },
              },
              required: ['inner'],
            },
          },
        },
        required: ['outer'],
      })
      throw new Error('should throw')
    } catch (e) {
      expect(e).toBeInstanceOf(SchemaValidationError)
      expect((e as SchemaValidationError).code).toBe('E_NESTING_TOO_DEEP')
    }
  })
})
