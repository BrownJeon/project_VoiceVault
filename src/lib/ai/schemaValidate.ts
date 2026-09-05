/**
 * outputSchema 기반 LLM 응답 검증 + 재시도 흐름 — task-003 analyst §3(검증 규칙·재시도
 * 프롬프트)·§1-E(사용자 정의 템플릿의 outputSchema 저장 시 검증) 구현.
 *
 * ajv 설정은 analyst §3-3 그대로: `new Ajv({ allErrors: true, strict: false })`(draft-07
 * 서브셋). LLM 호출은 `llmClient.ts`(`chatMessages`)를 재사용한다 — 이 파일이 home-m4-api를
 * 직접 fetch하지 않는다(developer.md "외부 API는 반드시 전용 클라이언트 모듈 경유").
 */
import Ajv from 'ajv'
import type { ErrorObject } from 'ajv'
import { extractJson } from './extractJson'
import { chatMessages, type LlmCallOptions, type LlmMessage } from './llmClient'
import type { JsonSchemaNode } from './promptBuilder'

const ajv = new Ajv({ allErrors: true, strict: false })

// ── §3-3 검증 규칙 · 위반 목록 생성 ────────────────────────────────────────────

function getByPointer(data: unknown, pointer: string): unknown {
  if (!pointer) return data
  const parts = pointer
    .split('/')
    .filter((p) => p.length > 0)
    .map((p) => p.replace(/~1/g, '/').replace(/~0/g, '~'))
  let cur: unknown = data
  for (const p of parts) {
    if (cur === null || typeof cur !== 'object') return undefined
    cur = (cur as Record<string, unknown>)[p]
  }
  return cur
}

function actualTypeLabel(value: unknown): string {
  if (value === null) return 'null'
  if (Array.isArray(value)) return 'array'
  return typeof value
}

function pathOrRoot(instancePath: string): string {
  return instancePath.length > 0 ? instancePath : '(루트)'
}

/** ajv `ErrorObject[]` → analyst §3-3 한국어 위반 문구 변환표 그대로. */
function ajvErrorsToViolations(errors: ErrorObject[], data: unknown): string[] {
  const out: string[] = []
  for (const err of errors) {
    const path = pathOrRoot(err.instancePath)
    const params = err.params as Record<string, unknown>

    switch (err.keyword) {
      case 'required': {
        out.push(`${path}: 필수 필드 '${String(params.missingProperty)}' 누락`)
        break
      }
      case 'type': {
        const allowed = String(params.type).split(',').join('|')
        const actual = actualTypeLabel(getByPointer(data, err.instancePath))
        out.push(`${path}: 타입 오류 — ${allowed}이어야 함(현재 ${actual})`)
        break
      }
      case 'additionalProperties': {
        out.push(`${path}: 허용되지 않은 필드 '${String(params.additionalProperty)}' 포함`)
        break
      }
      case 'enum': {
        const allowed = (params.allowedValues as unknown[]).join('|')
        const actual = JSON.stringify(getByPointer(data, err.instancePath))
        out.push(`${path}: 허용값 [${allowed}] 중 하나여야 함(현재 ${actual})`)
        break
      }
      case 'minLength': {
        out.push(`${path}: 최소 길이 ${String(params.limit)} 미달(빈 값 불가)`)
        break
      }
      case 'maxItems': {
        out.push(`${path}: 항목 수 ${String(params.limit)}개 초과`)
        break
      }
      default: {
        out.push(`${path}: ${err.message ?? '스키마 위반'}`)
      }
    }
  }
  return out
}

/** R4 — ajv 검증 통과 후 추가 검사: 자리표시자(`<...>`)가 그대로 남아있는 문자열 값 탐지
 *  (analyst §2/§3-3 — 스켈레톤을 그대로 베낀 응답 방지). */
function checkPlaceholderLeftovers(data: unknown): string[] {
  const out: string[] = []
  function walk(node: unknown, path: string): void {
    if (typeof node === 'string') {
      if (/^<.+>$/.test(node)) {
        out.push(`${path}: 자리표시자 <...>가 교체되지 않음 — 실제 내용으로 작성하라`)
      }
      return
    }
    if (Array.isArray(node)) {
      node.forEach((v, i) => walk(v, `${path}/${i}`))
      return
    }
    if (node !== null && typeof node === 'object') {
      for (const [k, v] of Object.entries(node)) walk(v, `${path}/${k}`)
    }
  }
  walk(data, '')
  return out
}

/** 중복 제거 + 최대 10줄 절단(analyst §3-3). */
function finalizeViolations(list: string[]): string[] {
  const uniq = [...new Set(list)]
  if (uniq.length <= 10) return uniq
  const head = uniq.slice(0, 10)
  head.push(`- 외 ${uniq.length - 10}건`)
  return head
}

export type ValidateResult = { ok: true } | { ok: false; violations: string[] }

/** ajv 구조 검증 + R4(자리표시자 잔존) 검사. */
export function validateOutput(data: unknown, schema: object): ValidateResult {
  const validateFn = ajv.compile(schema)
  const valid = validateFn(data)
  if (!valid) {
    return { ok: false, violations: finalizeViolations(ajvErrorsToViolations(validateFn.errors ?? [], data)) }
  }
  const leftovers = checkPlaceholderLeftovers(data)
  if (leftovers.length > 0) {
    return { ok: false, violations: finalizeViolations(leftovers) }
  }
  return { ok: true }
}

export type AnalyzeResult =
  | { ok: true; data: unknown }
  | { ok: false; parseError: true }
  | { ok: false; parseError: false; violations: string[] }

/** `extractJson` 관용 추출 + `validateOutput` 결합(analyst §3-2 "추출 관용 원칙" —
 *  코드펜스·전후 잡담이 있어도 추출에 성공하면 재시도 없이 성공 처리한다). */
export function extractAndValidate(raw: string, schema: object): AnalyzeResult {
  let parsed: unknown
  try {
    parsed = extractJson(raw)
  } catch {
    return { ok: false, parseError: true }
  }
  if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) {
    return { ok: false, parseError: true }
  }

  const result = validateOutput(parsed, schema)
  if (result.ok) return { ok: true, data: parsed }
  return { ok: false, parseError: false, violations: result.violations }
}

// ── §3-4 재시도 프롬프트(실제 텍스트) ──────────────────────────────────────────

export function RETRY_SCHEMA(violations: string[]): string {
  return `방금 출력이 요구한 JSON 형식을 위반했다. 아래 위반 사항을 모두 수정해서, 완전한 JSON 객체 전체를 처음부터 다시 출력하라.

위반 사항:
${violations.join('\n')}

규칙 재확인:
- JSON 객체 하나만 출력한다. JSON 외 텍스트·코드펜스 금지.
- 위반된 필드만 고치는 것이 아니라 전체 JSON을 다시 출력한다.
- 스키마에 없는 필드는 제거하고, 누락된 required 필드는 빈 배열([]) 또는 null로라도 반드시 포함한다.
Respond with ONLY the corrected JSON object.`
}

export const RETRY_PARSE = `방금 응답에서 유효한 JSON을 찾지 못했다. 설명·인사말·마크다운 없이, 요구한 스키마를 따르는 JSON 객체 하나만 처음부터 다시 출력하라. 첫 글자는 { 이고 마지막 글자는 } 여야 한다.
Respond with ONLY the JSON object.`

function truncate(text: string, maxLen: number): string {
  return text.length > maxLen ? text.slice(0, maxLen) : text
}

// ── §3-2 실행 흐름(재시도 1회 고정) ────────────────────────────────────────────

export class AnalysisSchemaError extends Error {
  violations: string[]
  raw: string

  constructor(violations: string[], raw: string) {
    super(violations.join('\n') || 'JSON 파싱 실패')
    this.name = 'AnalysisSchemaError'
    this.violations = violations
    this.raw = raw
  }
}

export type ChatFn = (messages: LlmMessage[], opts?: LlmCallOptions) => Promise<string>

export interface RunJsonAnalysisOptions {
  /** [system, user] — 1차 시도 프롬프트(promptBuilder.buildAnalysisMessages 등으로 조립). */
  messages: LlmMessage[]
  schema: object
  callOpts?: LlmCallOptions
  /** 테스트에서 mock으로 주입 — 기본은 `llmClient.chatMessages`(home-m4-api 실호출). */
  chatFn?: ChatFn
  /** ajv로 못 잡는 추가 검사(예: 추천 경로의 templateId 중복 검사, templateRecommend.ts).
   *  위반이 있으면 §3-4 재시도 경로에 그대로 태운다(analyst §4 "동일한 조립·검증·재시도
   *  파이프라인을 재사용"). */
  extraCheck?: (data: unknown) => string[]
  /**
   * **시도마다** 그 시도가 실제로 보낼 messages로 상한을 다시 계산하는 훅(task-035).
   *
   * `callOpts.timeoutMs`에 고정 숫자를 넣는 것과 다르다 — 재시도 프롬프트는 원본 + 1차 원문
   * (≤8,000자) + 재시도 지시만큼 커지므로(≈+9,000자), 1차 프롬프트로 계산한 상한을 재시도에
   * 재사용하면 **더 큰 프롬프트에 더 작은 예산**을 주게 된다.
   *
   * **미지정이면 동작이 완전히 그대로다** — `callOpts`가 두 시도 모두에 같은 참조로 전달되고
   * 상한은 `llmClient`가 프롬프트에서 유도한다(동기 경로의 기존 계약). 백그라운드 경로
   * (`recordings/analysisRunner.ts`)만 이 훅으로 큐 대기를 포함한 예산을 넘긴다.
   */
  resolveTimeoutMs?: (messages: LlmMessage[]) => number
}

export interface RunJsonAnalysisResult {
  data: unknown
  attempts: 1 | 2
}

function evaluateAttempt(
  raw: string,
  schema: object,
  extraCheck?: (data: unknown) => string[],
): AnalyzeResult {
  const result = extractAndValidate(raw, schema)
  if (!result.ok) return result
  if (extraCheck) {
    const extra = extraCheck(result.data)
    if (extra.length > 0) {
      return { ok: false, parseError: false, violations: finalizeViolations(extra) }
    }
  }
  return result
}

/** analyst §3-2 `runTemplateAnalysis` 실행 흐름 그대로(재시도 1회 고정). 템플릿 분석과
 *  자동 추천이 동일하게 재사용한다 — 차이는 messages/schema/extraCheck뿐. */
export async function runJsonAnalysis(opts: RunJsonAnalysisOptions): Promise<RunJsonAnalysisResult> {
  const chat = opts.chatFn ?? chatMessages
  // 훅이 없으면 `callOpts`를 **같은 참조 그대로** 넘긴다 — 기존 호출부(동기 경로) 동작 불변.
  const callOptsFor = (messages: LlmMessage[]): LlmCallOptions | undefined =>
    opts.resolveTimeoutMs ? { ...opts.callOpts, timeoutMs: opts.resolveTimeoutMs(messages) } : opts.callOpts

  const raw1 = await chat(opts.messages, callOptsFor(opts.messages))
  const r1 = evaluateAttempt(raw1, opts.schema, opts.extraCheck)
  if (r1.ok) return { data: r1.data, attempts: 1 }

  const retryMsg = r1.parseError ? RETRY_PARSE : RETRY_SCHEMA(r1.violations)
  const retryMessages: LlmMessage[] = [
    ...opts.messages,
    { role: 'assistant', content: truncate(raw1, 8000) },
    { role: 'user', content: retryMsg },
  ]

  const raw2 = await chat(retryMessages, callOptsFor(retryMessages))
  const r2 = evaluateAttempt(raw2, opts.schema, opts.extraCheck)
  if (r2.ok) return { data: r2.data, attempts: 2 }

  throw new AnalysisSchemaError(r2.parseError ? ['JSON 파싱 실패'] : r2.violations, raw2)
}

// ── §1-E outputSchema 검증(사용자 정의 템플릿 저장 시) ─────────────────────────

export type SchemaValidationErrorCode =
  | 'E_ROOT_NOT_OBJECT'
  | 'E_REQUIRED_NOT_SUBSET'
  | 'E_UNSUPPORTED_TYPE'
  | 'E_UNSUPPORTED_KEYWORD'
  | 'E_NESTING_TOO_DEEP'
  | 'E_TOO_MANY_FIELDS'
  | 'E_INVALID_ENUM'

export class SchemaValidationError extends Error {
  code: SchemaValidationErrorCode

  constructor(code: SchemaValidationErrorCode, message: string) {
    super(message)
    this.name = 'SchemaValidationError'
    this.code = code
  }
}

const ALLOWED_KEYWORDS = new Set([
  'type',
  'properties',
  'required',
  'items',
  'enum',
  'description',
  'title',
  'minLength',
  'maxItems',
  'additionalProperties',
])
const ALLOWED_PRIMITIVES = new Set(['string', 'number', 'integer', 'boolean'])
const MAX_TOP_LEVEL_FIELDS = 12
const MAX_TOTAL_FIELDS = 40

function checkKeywords(node: Record<string, unknown>, path: string): void {
  for (const k of Object.keys(node)) {
    if (!ALLOWED_KEYWORDS.has(k)) {
      throw new SchemaValidationError('E_UNSUPPORTED_KEYWORD', `${path || '(루트)'}: 지원하지 않는 키워드 '${k}'`)
    }
  }
}

function baseTypeOf(node: JsonSchemaNode, path: string): { base: string; hasNull: boolean } {
  const types = Array.isArray(node.type) ? node.type : node.type ? [node.type] : []
  const nonNull = types.filter((t) => t !== 'null')
  if (nonNull.length !== 1) {
    throw new SchemaValidationError('E_UNSUPPORTED_TYPE', `${path}: type은 단일 기본타입이거나 [기본타입,"null"]이어야 합니다`)
  }
  if (types.length === 2 && Array.isArray(node.type) && !node.type.includes('null')) {
    throw new SchemaValidationError('E_UNSUPPORTED_TYPE', `${path}: nullable 표기는 [기본타입,"null"] 형태여야 합니다`)
  }
  return { base: nonNull[0], hasNull: types.length !== nonNull.length }
}

/** §1-E `assertSupportedSchema` — 저장 가능한 outputSchema 서브셋인지 검증하고,
 *  `additionalProperties`가 없으면 `false`를 주입해 정규화한다. 반환값의 `warnings`는
 *  저장을 막지 않는 소프트 경고(description 누락 등 — UI에서 표시). */
export function assertSupportedSchema(input: unknown): { schema: JsonSchemaNode; warnings: string[] } {
  if (typeof input !== 'object' || input === null || Array.isArray(input)) {
    throw new SchemaValidationError('E_ROOT_NOT_OBJECT', 'outputSchema는 object여야 합니다')
  }
  const root = input as JsonSchemaNode
  checkKeywords(root as unknown as Record<string, unknown>, '')
  if (root.type !== 'object' || !root.properties || typeof root.properties !== 'object') {
    throw new SchemaValidationError('E_ROOT_NOT_OBJECT', '루트는 type: "object"와 properties가 필요합니다')
  }

  const topLevelCount = Object.keys(root.properties).length
  if (topLevelCount > MAX_TOP_LEVEL_FIELDS) {
    throw new SchemaValidationError(
      'E_TOO_MANY_FIELDS',
      `최상위 필드는 ${MAX_TOP_LEVEL_FIELDS}개 이하여야 합니다(현재 ${topLevelCount})`,
    )
  }

  const warnings: string[] = []
  let totalFields = 0

  function walkObjectFields(node: JsonSchemaNode, prefix: string, depth: number): void {
    checkKeywords(node as unknown as Record<string, unknown>, prefix)
    const t = Array.isArray(node.type) ? node.type[0] : node.type
    if (t !== 'object' || !node.properties) {
      throw new SchemaValidationError('E_UNSUPPORTED_TYPE', `${prefix}: object 배열 항목은 type:"object"+properties가 필요합니다`)
    }
    if (node.additionalProperties === undefined) node.additionalProperties = false

    const required = new Set(node.required ?? [])
    for (const key of required) {
      if (!(key in node.properties)) {
        throw new SchemaValidationError('E_REQUIRED_NOT_SUBSET', `${prefix}: required '${key}'가 properties에 없습니다`)
      }
    }
    for (const [k, child] of Object.entries(node.properties)) {
      totalFields++
      walkField(child, `${prefix}.${k}`, depth)
    }
  }

  function walkField(node: JsonSchemaNode, path: string, depth: number): void {
    checkKeywords(node as unknown as Record<string, unknown>, path)
    if (!node.description) warnings.push(`${path}: description이 없어 필드명으로 대체됩니다`)

    const { base } = baseTypeOf(node, path)

    if (base === 'array') {
      if (!node.items) throw new SchemaValidationError('E_UNSUPPORTED_TYPE', `${path}: array는 items가 필요합니다`)
      const itemType = Array.isArray(node.items.type) ? node.items.type : node.items.type ? [node.items.type] : []
      const itemBase = itemType.filter((x) => x !== 'null')[0]

      if (itemBase === 'string') {
        checkKeywords(node.items as unknown as Record<string, unknown>, `${path}[]`)
        if (node.items.enum && (!Array.isArray(node.items.enum) || node.items.enum.some((e) => typeof e !== 'string'))) {
          throw new SchemaValidationError('E_INVALID_ENUM', `${path}[]: enum은 문자열 배열이어야 합니다`)
        }
      } else if (itemBase === 'object') {
        if (depth >= 1) {
          throw new SchemaValidationError('E_NESTING_TOO_DEEP', `${path}: object 배열의 중첩 한도(1단계)를 초과했습니다`)
        }
        totalFields++
        walkObjectFields(node.items, `${path}[]`, depth + 1)
      } else {
        throw new SchemaValidationError('E_UNSUPPORTED_TYPE', `${path}: array item은 string 또는 object만 허용됩니다`)
      }
    } else if (base === 'object') {
      throw new SchemaValidationError('E_UNSUPPORTED_TYPE', `${path}: 중첩 object는 array 안에서만 허용됩니다(array 항목으로 작성)`)
    } else if (!ALLOWED_PRIMITIVES.has(base)) {
      throw new SchemaValidationError('E_UNSUPPORTED_TYPE', `${path}: 지원하지 않는 type '${base}'`)
    } else if (node.enum && (!Array.isArray(node.enum) || node.enum.some((e) => typeof e !== 'string'))) {
      throw new SchemaValidationError('E_INVALID_ENUM', `${path}: enum은 문자열 배열이어야 합니다`)
    }
  }

  if (root.additionalProperties === undefined) root.additionalProperties = false
  const requiredTop = new Set(root.required ?? [])
  for (const key of requiredTop) {
    if (!(key in root.properties)) {
      throw new SchemaValidationError('E_REQUIRED_NOT_SUBSET', `(루트): required '${key}'가 properties에 없습니다`)
    }
  }
  for (const [k, child] of Object.entries(root.properties)) {
    totalFields++
    walkField(child, k, 0)
  }

  if (totalFields > MAX_TOTAL_FIELDS) {
    throw new SchemaValidationError('E_TOO_MANY_FIELDS', `전체 필드는 ${MAX_TOTAL_FIELDS}개 이하여야 합니다(현재 ${totalFields})`)
  }

  return { schema: root, warnings }
}
