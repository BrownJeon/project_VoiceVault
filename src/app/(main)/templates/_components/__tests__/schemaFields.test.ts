/**
 * task-015 IMP-003 — `outputSchema` ↔ 간단 모드 필드 목록 왕복 변환 고정.
 *
 * 편집 화면이 저장된 스키마를 필드 빌더로 열 수 있는지(`schemaToFields`)가 이 라운드에서
 * 새로 생긴 위험 지점이다: 표현 못 하는 스키마를 억지로 필드로 열면 사용자가 "그대로 두고
 * 이름만 고쳤는데" enum·중첩 구조가 통째로 날아간다. 그래서 "표현 불가 → null(=JSON 모드)"
 * 판정을 항목별로 고정한다.
 */
import { buildSchemaFromFields, schemaToFields, newField, type FieldEntry } from '../schemaFields'

function field(patch: Partial<FieldEntry>): FieldEntry {
  return { ...newField(), ...patch }
}

describe('buildSchemaFromFields', () => {
  test('이름이 빈 필드는 무시하고, 나머지는 전부 required로 넣는다', () => {
    const schema = buildSchemaFromFields([
      field({ name: 'summary', type: 'string', description: '요약' }),
      field({ name: '', type: 'string' }),
      field({ name: 'score', type: 'number', nullable: true }),
      field({ name: 'topics', type: 'string[]' }),
    ])

    expect(schema).toEqual({
      type: 'object',
      properties: {
        summary: { type: 'string', description: '요약' },
        score: { type: ['number', 'null'] },
        topics: { type: 'array', items: { type: 'string' } },
      },
      required: ['summary', 'score', 'topics'],
      additionalProperties: false,
    })
  })
})

describe('schemaToFields', () => {
  test('간단 모드로 만든 스키마는 필드 목록으로 무손실 복원된다', () => {
    const original: FieldEntry[] = [
      field({ name: 'summary', type: 'string', description: '요약' }),
      field({ name: 'score', type: 'integer', nullable: true, description: '' }),
      field({ name: 'topics', type: 'string[]', description: '주제 목록' }),
    ]

    const restored = schemaToFields(buildSchemaFromFields(original))

    expect(restored).not.toBeNull()
    expect(restored!.map((f) => ({ name: f.name, type: f.type, nullable: f.nullable, description: f.description }))).toEqual([
      { name: 'summary', type: 'string', nullable: false, description: '요약' },
      { name: 'score', type: 'integer', nullable: true, description: '' },
      { name: 'topics', type: 'string[]', nullable: false, description: '주제 목록' },
    ])
  })

  test('properties가 비어 있으면 빈 필드 목록', () => {
    expect(schemaToFields({ type: 'object', properties: {}, required: [], additionalProperties: false })).toEqual([])
  })

  test.each([
    ['루트가 object가 아님', { type: 'string' }],
    ['properties 없음', { type: 'object' }],
    ['일부 필드만 required(간단 모드는 전 필드 required만 표현)', {
      type: 'object',
      properties: { a: { type: 'string' }, b: { type: 'string' } },
      required: ['a'],
    }],
    ['enum 사용', {
      type: 'object',
      properties: { mood: { type: 'string', enum: ['good', 'bad'] } },
      required: ['mood'],
    }],
    ['maxItems 등 부가 키워드', {
      type: 'object',
      properties: { topics: { type: 'array', items: { type: 'string' }, maxItems: 5 } },
      required: ['topics'],
    }],
    ['object 배열(중첩)', {
      type: 'object',
      properties: {
        items: { type: 'array', items: { type: 'object', properties: { a: { type: 'string' } }, required: ['a'] } },
      },
      required: ['items'],
    }],
    ['nullable 배열(필드 빌더에 표현 수단 없음)', {
      type: 'object',
      properties: { topics: { type: ['array', 'null'], items: { type: 'string' } } },
      required: ['topics'],
    }],
    ['additionalProperties: true', {
      type: 'object',
      properties: { a: { type: 'string' } },
      required: ['a'],
      additionalProperties: true,
    }],
    ['배열이 아닌 값', 'not-an-object'],
    ['null', null],
  ])('표현 불가면 null을 돌려준다 — %s', (_label, schema) => {
    expect(schemaToFields(schema)).toBeNull()
  })
})
