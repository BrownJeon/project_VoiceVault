/**
 * 템플릿 `outputSchema` ↔ "간단 모드 필드 목록" 양방향 변환.
 *
 * task-015 IMP-003에서 `/templates/[id]` 편집 화면을 만들면서 `/templates/new`에만 있던
 * `buildSchemaFromFields`를 이 모듈로 끌어올렸다(중복 구현 금지). 편집 화면은 반대 방향
 * (`schemaToFields`)도 필요하다 — 저장된 스키마가 간단 모드로 표현 가능한 모양이면 필드
 * 빌더로 열고, 아니면 JSON 직접 편집 모드로 열어야 하기 때문이다.
 *
 * 간단 모드가 표현할 수 있는 범위는 `assertSupportedSchema`(§1-E) 서브셋 중에서도 더
 * 좁다: 최상위 primitive(+nullable) 및 string 배열만, 전 필드 required, description 외
 * 부가 키워드(enum/minLength/maxItems/title) 없음. 이 범위를 벗어나면 `schemaToFields`가
 * `null`을 돌려주고 호출측이 JSON 모드로 전환한다 — 표현 못 하는 스키마를 억지로 필드로
 * 열면 저장 시 사용자가 의도하지 않은 축소가 일어나기 때문이다(무손실 왕복이 아니면 열지
 * 않는다는 원칙).
 */

export type FieldType = 'string' | 'number' | 'integer' | 'boolean' | 'string[]'

export interface FieldEntry {
  /** React key 전용(스키마에 저장되지 않음) — 필드명이 비어 있거나 중복돼도 안정적인 key가 필요. */
  key: string
  name: string
  type: FieldType
  description: string
  nullable: boolean
}

const PRIMITIVES: ReadonlySet<string> = new Set(['string', 'number', 'integer', 'boolean'])

let fieldSeq = 0

export function newField(): FieldEntry {
  fieldSeq += 1
  return { key: `f${fieldSeq}`, name: '', type: 'string', description: '', nullable: false }
}

export function buildSchemaFromFields(fields: FieldEntry[]): Record<string, unknown> {
  const properties: Record<string, unknown> = {}
  const required: string[] = []

  for (const f of fields) {
    const name = f.name.trim()
    if (!name) continue
    required.push(name)

    if (f.type === 'string[]') {
      properties[name] = {
        type: 'array',
        items: { type: 'string' },
        ...(f.description.trim() ? { description: f.description.trim() } : {}),
      }
    } else {
      properties[name] = {
        type: f.nullable ? [f.type, 'null'] : f.type,
        ...(f.description.trim() ? { description: f.description.trim() } : {}),
      }
    }
  }

  return { type: 'object', properties, required, additionalProperties: false }
}

function isPlainObject(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v)
}

function keysWithin(node: Record<string, unknown>, allowed: ReadonlySet<string>): boolean {
  return Object.keys(node).every((k) => allowed.has(k))
}

const ROOT_ALLOWED: ReadonlySet<string> = new Set(['type', 'properties', 'required', 'additionalProperties'])
const FIELD_ALLOWED: ReadonlySet<string> = new Set(['type', 'items', 'description'])
const ITEMS_ALLOWED: ReadonlySet<string> = new Set(['type'])

/** 스키마 노드의 type을 `{base, nullable}`로 해석. 표현 불가면 null. */
function readType(node: Record<string, unknown>): { base: string; nullable: boolean } | null {
  const t = node.type
  if (typeof t === 'string') return { base: t, nullable: false }
  if (Array.isArray(t) && t.length === 2 && typeof t[0] === 'string' && t[1] === 'null') {
    return { base: t[0], nullable: true }
  }
  return null
}

/**
 * 저장된 outputSchema를 간단 모드 필드 목록으로 되돌린다. 간단 모드로 무손실 표현이
 * 불가능하면 `null`(→ 호출측은 JSON 직접 편집 모드로 연다).
 */
export function schemaToFields(schema: unknown): FieldEntry[] | null {
  if (!isPlainObject(schema)) return null
  if (!keysWithin(schema, ROOT_ALLOWED)) return null
  if (schema.type !== 'object') return null
  if (schema.additionalProperties !== undefined && schema.additionalProperties !== false) return null
  if (!isPlainObject(schema.properties)) return null

  const propertyNames = Object.keys(schema.properties)

  // 간단 모드는 "전 필드 required"만 표현한다(buildSchemaFromFields가 그렇게 만든다).
  const required = schema.required
  if (required !== undefined) {
    if (!Array.isArray(required)) return null
    if (required.length !== propertyNames.length) return null
    if (!required.every((r) => typeof r === 'string' && propertyNames.includes(r))) return null
  } else if (propertyNames.length > 0) {
    return null
  }

  const fields: FieldEntry[] = []

  for (const name of propertyNames) {
    const node = schema.properties[name]
    if (!isPlainObject(node)) return null
    if (!keysWithin(node, FIELD_ALLOWED)) return null
    if (node.description !== undefined && typeof node.description !== 'string') return null

    const parsed = readType(node)
    if (!parsed) return null
    const description = typeof node.description === 'string' ? node.description : ''

    if (parsed.base === 'array') {
      // nullable 배열은 필드 빌더에 표현 수단이 없다(체크박스는 primitive 전용).
      if (parsed.nullable) return null
      if (!isPlainObject(node.items)) return null
      if (!keysWithin(node.items, ITEMS_ALLOWED)) return null
      if (node.items.type !== 'string') return null
      fields.push({ key: newField().key, name, type: 'string[]', description, nullable: false })
      continue
    }

    if (!PRIMITIVES.has(parsed.base)) return null
    if (node.items !== undefined) return null
    fields.push({
      key: newField().key,
      name,
      type: parsed.base as FieldType,
      description,
      nullable: parsed.nullable,
    })
  }

  return fields
}
