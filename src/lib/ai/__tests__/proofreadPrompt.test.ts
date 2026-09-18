/**
 * `detectProofreadBatch` — mock LLM 응답 기반 검증.
 * 실제 home-m4-api 호출은 하지 않는다 — `chatFn`을 직접 주입한다.
 *
 * 핵심: 프롬프트가 스키마가 요구하는 것을 실제로 말하는지,
 * 그리고 실패 경로가 1회 재시도 후 AnalysisSchemaError를 내는지.
 */
import Ajv from 'ajv'
import { buildProofreadMessages, SYSTEM_PROOFREAD, PROOFREAD_SCHEMA, detectProofreadBatch } from '../proofreadPrompt'
import { AnalysisSchemaError } from '../schemaValidate'
import { PROOFREAD_MAX_ITEMS_PER_BATCH } from '../../recordings/proofreadBatches'
import type { LlmMessage, LlmCallOptions } from '../llmClient'
import type { ProofreadBatch } from '../../recordings/proofreadBatches'

type ChatFn = (messages: LlmMessage[], opts?: LlmCallOptions) => Promise<string>

const mockBatch: ProofreadBatch = {
  index: 0,
  targets: [
    { id: 'seg-1', seq: 0, startSec: 0, text: '싱글셋을 많이 들어가요', speaker: null },
    { id: 'seg-2', seq: 1, startSec: 5, text: '한대방이 도목 터뜨려도', speaker: null },
  ],
  leading: [],
  trailing: [],
}

describe('PROOFREAD_SCHEMA — ajv 검증', () => {
  test('seg/original/suggested만 required이고 reason/confidence는 선택', () => {
    const ajv = new Ajv({ allErrors: true, strict: false })
    const validate = ajv.compile(PROOFREAD_SCHEMA)
    // reason/confidence 없어도 통과
    const result = { items: [{ seg: 1, original: '싱글셋', suggested: '싱글렉' }] }
    expect(validate(result)).toBe(true)
  })

  test('items는 필수다 — 빈 결과는 {"items":[]}이어야 한다', () => {
    const ajv = new Ajv({ allErrors: true, strict: false })
    const validate = ajv.compile(PROOFREAD_SCHEMA)
    expect(validate({ items: [] })).toBe(true)
    expect(validate({})).toBe(false)
  })

  test('additionalProperties는 false다 — 스키마에 없는 키는 거부', () => {
    const ajv = new Ajv({ allErrors: true, strict: false })
    const validate = ajv.compile(PROOFREAD_SCHEMA)
    const result = { items: [{ seg: 1, original: '싱글셋', suggested: '싱글렉', id: '123' }] }
    expect(validate(result)).toBe(false)
  })

  test('maxItems는 PROOFREAD_MAX_ITEMS_PER_BATCH와 같다', () => {
    const ajv = new Ajv({ allErrors: true, strict: false })
    const validate = ajv.compile(PROOFREAD_SCHEMA)
    const items = Array.from({ length: PROOFREAD_MAX_ITEMS_PER_BATCH }, (_, i) => ({
      seg: i + 1,
      original: `word${i}`,
      suggested: `correction${i}`,
    }))
    expect(validate({ items })).toBe(true)

    // 상한 초과
    const overfull = { items: [...items, { seg: 11, original: 'extra', suggested: 'extra' }] }
    expect(validate(overfull)).toBe(false)
  })
})

describe('SYSTEM_PROOFREAD — 프롬프트 내용 검증', () => {
  test('JSON 전용 지시를 포함한다 — promptBuilder:157의 문장이 들어 있어야 함', () => {
    expect(SYSTEM_PROOFREAD).toContain('어떤 경우에도 응답은 JSON 객체 하나뿐이다')
  })

  test('항목이 정확히 다섯 키만 갖는다는 지시를 명시한다', () => {
    expect(SYSTEM_PROOFREAD).toContain('seg')
    expect(SYSTEM_PROOFREAD).toContain('original')
    expect(SYSTEM_PROOFREAD).toContain('suggested')
    expect(SYSTEM_PROOFREAD).toContain('reason')
    expect(SYSTEM_PROOFREAD).toContain('confidence')
    expect(SYSTEM_PROOFREAD).toContain('다섯 키만 갖는다')
  })

  test('문맥 줄을 보고하지 말라고 지시한다', () => {
    expect(SYSTEM_PROOFREAD).toContain('문맥')
    expect(SYSTEM_PROOFREAD).toContain('절대 보고하지 않는다')
  })
})

describe('buildProofreadMessages', () => {
  test('system + user 2개 메시지를 만든다', () => {
    const messages = buildProofreadMessages(
      { title: '테스트 녹음' },
      mockBatch
    )
    expect(messages).toHaveLength(2)
    expect(messages[0].role).toBe('system')
    expect(messages[1].role).toBe('user')
  })

  test('user 메시지에 녹음 제목을 포함한다', () => {
    const messages = buildProofreadMessages(
      { title: '테스트 녹음' },
      mockBatch
    )
    expect(messages[1].content).toContain('테스트 녹음')
  })

  test('user 메시지에 buildOutputFormat이 들어간다', () => {
    const messages = buildProofreadMessages(
      { title: '테스트 녹음' },
      mockBatch
    )
    expect(messages[1].content).toContain('출력 형식')
  })

  test('user 메시지에 ENFORCE_JSON_ONLY 지시가 들어간다', () => {
    const messages = buildProofreadMessages(
      { title: '테스트 녹음' },
      mockBatch
    )
    expect(messages[1].content).toContain('JSON')
  })

  test('topic/issues가 있으면 포함하고 없으면 생략한다', () => {
    const withTopic = buildProofreadMessages(
      { title: '테스트 녹음', topic: '주짓수 기초' },
      mockBatch
    )
    expect(withTopic[1].content).toContain('주짓수 기초')

    const withoutTopic = buildProofreadMessages(
      { title: '테스트 녹음' },
      mockBatch
    )
    expect(withoutTopic[1].content).not.toContain('주제:')
  })
})

describe('detectProofreadBatch — 성공 경로', () => {
  test('유효한 JSON을 파싱해 항목을 반환한다', async () => {
    const raw = JSON.stringify({
      items: [
        { seg: 1, original: '싱글셋', suggested: '싱글렉', confidence: 'HIGH' },
      ],
    })
    const chatFn: ChatFn = jest.fn().mockResolvedValue(raw)
    const result = await detectProofreadBatch(
      { title: '테스트' },
      mockBatch,
      () => 1000,
      chatFn
    )
    expect(result).toHaveLength(1)
    expect(result[0].seg).toBe(1)
    expect(result[0].original).toBe('싱글셋')
  })

  test('reason/confidence 없는 최소 응답도 통과한다', async () => {
    const raw = JSON.stringify({
      items: [{ seg: 1, original: '싱글셋', suggested: '싱글렉' }],
    })
    const chatFn: ChatFn = jest.fn().mockResolvedValue(raw)
    const result = await detectProofreadBatch(
      { title: '테스트' },
      mockBatch,
      () => 1000,
      chatFn
    )
    expect(result).toHaveLength(1)
    expect(result[0].confidence).toBeUndefined()
  })

  test('빈 배열을 반환할 수 있다', async () => {
    const raw = JSON.stringify({ items: [] })
    const chatFn: ChatFn = jest.fn().mockResolvedValue(raw)
    const result = await detectProofreadBatch(
      { title: '테스트' },
      mockBatch,
      () => 1000,
      chatFn
    )
    expect(result).toEqual([])
  })

  test('resolveTimeoutMs가 호출될 때마다 전달된다 (재시도 검증)', async () => {
    const timeoutFn = jest.fn().mockReturnValue(1000)
    const raw = JSON.stringify({ items: [] })
    const chatFn: ChatFn = jest.fn().mockResolvedValue(raw)

    await detectProofreadBatch(
      { title: '테스트' },
      mockBatch,
      timeoutFn,
      chatFn
    )

    expect(timeoutFn).toHaveBeenCalled()
    const passedMessage = (chatFn as jest.Mock).mock.calls[0][0]
    expect(Array.isArray(passedMessage)).toBe(true)
  })
})

describe('detectProofreadBatch — 실패 경로', () => {
  test('잘못된 JSON은 1회 재시도 후 AnalysisSchemaError를 던진다', async () => {
    const invalidResponse = 'not a json object, just text'
    const chatFn: ChatFn = jest.fn().mockResolvedValue(invalidResponse)

    await expect(
      detectProofreadBatch(
        { title: '테스트' },
        mockBatch,
        () => 1000,
        chatFn
      )
    ).rejects.toThrow(AnalysisSchemaError)

    // 1회 재시도이므로 2번 호출
    expect(chatFn).toHaveBeenCalledTimes(2)
  })

  test('스키마 위반(additionalProperties)도 재시도 후 AnalysisSchemaError', async () => {
    const raw = JSON.stringify({
      items: [{ seg: 1, original: '싱글셋', suggested: '싱글렉', id: 'invalid-key' }],
    })
    const chatFn: ChatFn = jest.fn().mockResolvedValue(raw)

    await expect(
      detectProofreadBatch(
        { title: '테스트' },
        mockBatch,
        () => 1000,
        chatFn
      )
    ).rejects.toThrow(AnalysisSchemaError)
  })

  test('items 필드 부재도 재시도 후 AnalysisSchemaError', async () => {
    const raw = JSON.stringify({ wrong_key: [] })
    const chatFn: ChatFn = jest.fn().mockResolvedValue(raw)

    await expect(
      detectProofreadBatch(
        { title: '테스트' },
        mockBatch,
        () => 1000,
        chatFn
      )
    ).rejects.toThrow(AnalysisSchemaError)
  })
})
