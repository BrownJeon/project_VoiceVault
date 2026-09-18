/**
 * 템플릿 분석 프롬프트 조립 — task-003 analyst §0~§2 의사코드를 그대로 구현한다.
 *
 * 최종 프롬프트는 4개 파트로 조립된다(§0 아키텍처 결정):
 *   [system: SYSTEM_ANALYZE] + [user: render(promptTemplate, vars) + buildOutputFormat(outputSchema) + ENFORCE_JSON_ONLY]
 * 출력 형식 파트(§2)는 promptTemplate에 저장하지 않고 outputSchema에서 매번 자동 생성한다 —
 * 스키마·프롬프트 드리프트를 원천 차단하기 위함(analyst §0).
 */

// ── §2 최소 JSON Schema 서브셋 타입 ──────────────────────────────────────────

export interface JsonSchemaNode {
  type?: string | string[]
  properties?: Record<string, JsonSchemaNode>
  required?: string[]
  items?: JsonSchemaNode
  enum?: string[]
  description?: string
  title?: string
  minLength?: number
  maxItems?: number
  additionalProperties?: boolean
}

// ── §1-A buildVars ───────────────────────────────────────────────────────────

/** 전사 전체 글자수 상한 — 초과 시 앞/뒤만 남기고 중략(analyst §1-A 초기값, 실측 후 튜닝 대상). */
export const TRANSCRIPT_CHAR_BUDGET = 24_000
const TRANSCRIPT_FRONT_CHARS = 16_000
const TRANSCRIPT_BACK_CHARS = 8_000

export interface RenderVars {
  recordingTitle: string
  recordedAt: string
  speakerList: string
  transcript: string
  topic: string
  purpose: string
  issues: string
  /** 인덱스 시그니처 — 자동 추천 경로(templateRecommend.ts)가 speakerCount/transcriptHead/
   *  templateList 등 추가 placeholder를 같은 vars 객체에 담아 넘길 수 있게 한다(analyst §4). */
  [key: string]: string
}

export interface BuildVarsRecording {
  title: string
  createdAt: Date
  topic: string | null
  purpose: string | null
  issues: string | null
}

export interface BuildVarsSpeaker {
  label: string
  displayName: string | null
}

export interface BuildVarsSegment {
  seq: number
  startSec: number
  text: string
  speaker: BuildVarsSpeaker | null
}

function pad2(n: number): string {
  return String(n).padStart(2, '0')
}

/** `Recording.createdAt`을 KST(UTC+9) `YYYY-MM-DD HH:mm`으로 포맷 — 실행 서버의 시스템
 *  타임존 설정과 무관하게 결정적으로 동작하도록 UTC epoch에 9시간을 더해 UTC getter로 읽는다.
 *  실제 녹음 시각 컬럼이 없어 업로드 시각(createdAt)으로 대체한다(analyst §1-A —
 *  향후 recordedAt 컬럼 추가 시 이 함수 1곳만 교체). */
export function formatKst(date: Date): string {
  const kst = new Date(date.getTime() + 9 * 60 * 60 * 1000)
  const y = kst.getUTCFullYear()
  const mo = pad2(kst.getUTCMonth() + 1)
  const d = pad2(kst.getUTCDate())
  const h = pad2(kst.getUTCHours())
  const mi = pad2(kst.getUTCMinutes())
  return `${y}-${mo}-${d} ${h}:${mi}`
}

function cmpStr(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0
}

/** `[HH:MM:SS]` 본문용 타임스탬프. task-038에서 교정 묶음 렌더(`proofreadBatches.ts`)가
 *  같은 표기를 쓰기 위해 export로 바꿨다 — 포맷 함수를 하나 더 만들면 60분 초과 녹음에서
 *  `[72:10]`이냐 `[1:12:10]`이냐를 두 곳에서 각각 정하게 된다. */
export function formatTimestamp(startSec: number): string {
  const total = Math.max(0, Math.floor(startSec))
  const h = Math.floor(total / 3600)
  const m = Math.floor((total % 3600) / 60)
  const s = total % 60
  return `${pad2(h)}:${pad2(m)}:${pad2(s)}`
}

/** `{{speakerList}}` — label 오름차순 정렬, `displayName(label)` 또는 `label`을 `, `로 join.
 *  화자가 없으면 '(화자 정보 없음)'(analyst §1-A). */
export function buildSpeakerList(speakers: BuildVarsSpeaker[]): string {
  if (speakers.length === 0) return '(화자 정보 없음)'
  return [...speakers]
    .sort((a, b) => cmpStr(a.label, b.label))
    .map((s) => (s.displayName ? `${s.displayName}(${s.label})` : s.label))
    .join(', ')
}

/** `{{transcript}}` 원문(글자 예산 적용 전) — seq 오름차순 `[HH:MM:SS] <화자명>: <text>` 줄 join.
 *  `templateRecommend.ts`의 transcriptHead도 이 원문을 재사용한다(analyst §4). */
export function formatTranscriptLines(segments: BuildVarsSegment[]): string {
  return [...segments]
    .sort((a, b) => a.seq - b.seq)
    .map((seg) => {
      const speakerName = seg.speaker ? (seg.speaker.displayName ?? seg.speaker.label) : '(화자 미상)'
      return `[${formatTimestamp(seg.startSec)}] ${speakerName}: ${seg.text.trim()}`
    })
    .join('\n')
}

/** 글자 예산(24,000) 초과 시 앞 16,000자 + 중략 표시 + 뒤 8,000자로 절단, 줄 경계로 스냅
 *  (analyst §1-A). */
export function truncateTranscript(fullText: string): string {
  if (fullText.length <= TRANSCRIPT_CHAR_BUDGET) return fullText

  let front = fullText.slice(0, TRANSCRIPT_FRONT_CHARS)
  const frontNl = front.lastIndexOf('\n')
  if (frontNl !== -1) front = front.slice(0, frontNl)

  let back = fullText.slice(fullText.length - TRANSCRIPT_BACK_CHARS)
  const backNl = back.indexOf('\n')
  if (backNl !== -1) back = back.slice(backNl + 1)

  return `${front}\n...[중략: 분량 제한으로 전사 일부 생략]...\n${back}`
}

function trimOrEmpty(v: string | null): string {
  return v ? v.trim() : ''
}

/** §1-A `buildVars(recording)` — placeholder 7종 값 생성. */
export function buildVars(
  recording: BuildVarsRecording,
  speakers: BuildVarsSpeaker[],
  segments: BuildVarsSegment[],
): RenderVars {
  return {
    recordingTitle: recording.title,
    recordedAt: formatKst(recording.createdAt),
    speakerList: buildSpeakerList(speakers),
    transcript: truncateTranscript(formatTranscriptLines(segments)),
    topic: trimOrEmpty(recording.topic),
    purpose: trimOrEmpty(recording.purpose),
    issues: trimOrEmpty(recording.issues),
  }
}

// ── §1-C 공통 시스템 메시지 ────────────────────────────────────────────────────

export const SYSTEM_ANALYZE = `너는 음성 녹음 전사를 구조화된 JSON으로 정리하는 분석 엔진이다.
어떤 경우에도 응답은 JSON 객체 하나뿐이다 — 인사말, 설명, 마크다운을 붙이지 않는다.
전사에 없는 사실을 만들어내지 않는다. 근거가 없으면 빈 배열 또는 null을 사용한다.
필드 값은 전사와 같은 언어(기본 한국어)로 작성한다.`

// ── §1-E 배경 정보 표준 블록(사용자 템플릿에 배경 정보 처리가 전혀 없을 때 자동 삽입) ──────

export const STD_BACKGROUND_BLOCK = `{{#background}}
## 배경 정보 (사용자 입력 — 아래 항목을 분석의 기준 맥락으로 삼아라)
{{#topic}}- 주제: {{topic}}{{/topic}}
{{#purpose}}- 목적: {{purpose}}{{/purpose}}
{{#issues}}- 사전 이슈/키워드: {{issues}}{{/issues}}
{{/background}}`

const CONDITION_MARKER_NAMES = new Set(['background', 'topic', 'purpose', 'issues'])
export const DEFAULT_ALLOWED_PLACEHOLDERS = new Set([
  'recordingTitle',
  'recordedAt',
  'speakerList',
  'transcript',
  'topic',
  'purpose',
  'issues',
])

export type TemplateSyntaxErrorCode = 'E_UNKNOWN_PLACEHOLDER' | 'E_UNBALANCED_MARKER' | 'E_MISSING_TRANSCRIPT'

export class TemplateSyntaxError extends Error {
  code: TemplateSyntaxErrorCode
  token?: string

  constructor(code: TemplateSyntaxErrorCode, message: string, token?: string) {
    super(message)
    this.name = 'TemplateSyntaxError'
    this.code = code
    this.token = token
  }
}

/** 템플릿에 배경 정보 처리(`{{#background}}` 또는 topic/purpose/issues 토큰)가 전혀 없으면
 *  `{{transcript}}` 줄 바로 위에 표준 배경 정보 블록을 삽입한다(analyst §1-E "사용자가 신경
 *  쓰지 않아도 부가정보가 반영되게"). */
function maybeInsertStdBackground(template: string): string {
  const hasHandling = /\{\{\/?#?(background|topic|purpose|issues)\}\}/.test(template)
  if (hasHandling) return template

  const lines = template.split('\n')
  const idx = lines.findIndex((l) => l.includes('{{transcript}}'))
  if (idx === -1) return template // Pass 0이 E_MISSING_TRANSCRIPT로 잡는다

  const blockLines = STD_BACKGROUND_BLOCK.split('\n')
  lines.splice(idx, 0, ...blockLines, '')
  return lines.join('\n')
}

interface Pass0Token {
  raw: string
  kind: 'placeholder' | 'open' | 'close'
  name: string
}

function scanTokens(template: string): Pass0Token[] {
  const tokens: Pass0Token[] = []
  const re = /\{\{([^}]*)\}\}/g
  let m: RegExpExecArray | null
  while ((m = re.exec(template)) !== null) {
    const inner = m[1]
    if (inner.startsWith('#')) {
      tokens.push({ raw: m[0], kind: 'open', name: inner.slice(1) })
    } else if (inner.startsWith('/')) {
      tokens.push({ raw: m[0], kind: 'close', name: inner.slice(1) })
    } else {
      tokens.push({ raw: m[0], kind: 'placeholder', name: inner })
    }
  }
  return tokens
}

/** Pass 0(검증) — 허용 밖 토큰·마커 짝 불일치·{{transcript}} 누락을 원본(치환 전) 텍스트
 *  기준으로 검사한다(analyst §1-B). `requireTranscript=false`는 추천 프롬프트처럼
 *  `{{transcript}}`가 애초에 필요 없는 코드 상수 템플릿 전용(templateRecommend.ts). */
function validatePass0(
  template: string,
  allowedPlaceholders: Set<string>,
  requireTranscript: boolean,
): void {
  const tokens = scanTokens(template)
  let sawTranscript = false
  const stack: string[] = []

  for (const t of tokens) {
    if (t.kind === 'placeholder') {
      if (t.name === 'transcript') sawTranscript = true
      if (!allowedPlaceholders.has(t.name)) {
        throw new TemplateSyntaxError('E_UNKNOWN_PLACEHOLDER', `알 수 없는 placeholder: ${t.raw}`, t.raw)
      }
    } else if (t.kind === 'open') {
      if (!CONDITION_MARKER_NAMES.has(t.name)) {
        throw new TemplateSyntaxError('E_UNKNOWN_PLACEHOLDER', `알 수 없는 조건 마커: ${t.raw}`, t.raw)
      }
      stack.push(t.name)
    } else {
      if (!CONDITION_MARKER_NAMES.has(t.name)) {
        throw new TemplateSyntaxError('E_UNKNOWN_PLACEHOLDER', `알 수 없는 조건 마커: ${t.raw}`, t.raw)
      }
      const top = stack.pop()
      if (top !== t.name) {
        throw new TemplateSyntaxError('E_UNBALANCED_MARKER', `조건 마커 짝이 맞지 않음: ${t.raw}`, t.raw)
      }
    }
  }

  if (stack.length > 0) {
    throw new TemplateSyntaxError('E_UNBALANCED_MARKER', `닫히지 않은 조건 마커: {{#${stack[stack.length - 1]}}}`)
  }
  if (requireTranscript && !sawTranscript) {
    throw new TemplateSyntaxError('E_MISSING_TRANSCRIPT', '{{transcript}} placeholder가 없습니다')
  }
}

/** Pass 1 — `{{#background}}...{{/background}}` 블록 처리. 마커는 각각 단독 줄이어야 한다
 *  (analyst §1-B). background가 참이면 마커 줄만 제거하고 내부는 유지, 거짓이면 블록 전체를
 *  제거한다. */
function processBackgroundBlock(text: string, backgroundTruthy: boolean): string {
  const lines = text.split('\n')
  const openIdx = lines.findIndex((l) => l.trim() === '{{#background}}')
  if (openIdx === -1) return text

  const closeIdx = lines.findIndex((l, i) => i > openIdx && l.trim() === '{{/background}}')
  if (closeIdx === -1) return text // Pass 0 balance 검사가 이미 걸렀어야 함(방어적 no-op)

  const newLines = backgroundTruthy
    ? [...lines.slice(0, openIdx), ...lines.slice(openIdx + 1, closeIdx), ...lines.slice(closeIdx + 1)]
    : [...lines.slice(0, openIdx), ...lines.slice(closeIdx + 1)]
  return newLines.join('\n')
}

/** Pass 2 — 한 줄 안의 인라인 조건(`{{#topic}}...{{/topic}}` 등)을 처리한다. 값이 있으면
 *  내부 텍스트만 남기고, 없으면 제거한다. 제거 후 그 줄이 통째로 공백뿐이면 줄 자체를
 *  삭제한다(analyst §1-B — 원래부터 있던 빈 줄은 건드리지 않도록 "이 줄에 인라인 조건이
 *  있었는가"를 별도로 추적한다). */
function processInlineConditions(text: string, vars: RenderVars): string {
  const inlineRe = /\{\{#(topic|purpose|issues)\}\}(.*?)\{\{\/\1\}\}/g
  const lines = text.split('\n')
  const out: string[] = []

  for (const line of lines) {
    let hadMatch = false
    const replaced = line.replace(inlineRe, (_m, name: 'topic' | 'purpose' | 'issues', inner: string) => {
      hadMatch = true
      return (vars[name] ?? '').trim() !== '' ? inner : ''
    })
    if (hadMatch && replaced.trim() === '') continue
    out.push(replaced)
  }

  return out.join('\n')
}

/** Pass 3 — 7개 placeholder 일괄 치환(1회 동시 치환, 콜백 방식이라 치환된 값 안의 `{{...}}`는
 *  재스캔되지 않는다 — 전사 내용에 의한 프롬프트 주입 방지, analyst §1-B). */
function substitutePlaceholders(text: string, vars: Record<string, string>): string {
  const names = Object.keys(vars).sort((a, b) => b.length - a.length) // 부분 문자열 충돌 방지(예: topic vs topicX는 없지만 방어적으로)
  const re = new RegExp(`\\{\\{(${names.join('|')})\\}\\}`, 'g')
  return text.replace(re, (_m, name: string) => vars[name] ?? '')
}

/** Pass 4 — 연속 빈 줄 3개 이상을 1개로 축약(analyst §1-B). */
function collapseBlankRuns(text: string): string {
  const lines = text.split('\n')
  const out: string[] = []
  let i = 0
  while (i < lines.length) {
    if (lines[i].trim() === '') {
      let j = i
      while (j < lines.length && lines[j].trim() === '') j++
      const runLen = j - i
      const keep = runLen >= 3 ? 1 : runLen
      for (let k = 0; k < keep; k++) out.push('')
      i = j
    } else {
      out.push(lines[i])
      i++
    }
  }
  return out.join('\n')
}

export interface RenderOptions {
  /** Pass 0에서 허용할 plain placeholder 이름 집합. 기본은 7종 기본 placeholder
   *  (analyst §1-B "Pass 0 허용 placeholder 집합은 파라미터로 주입 가능하게" — 추천 경로가
   *  3개 추가 placeholder를 쓴다, templateRecommend.ts 참고). */
  allowedPlaceholders?: Set<string>
  /** `{{transcript}}` 필수 여부(기본 true). 추천 프롬프트처럼 transcript가 필요 없는 코드
   *  상수 템플릿에서만 false로 넘긴다. */
  requireTranscript?: boolean
  /** 배경 정보 처리가 없는 템플릿에 표준 블록을 자동 삽입할지(기본 true, §1-E). */
  autoInsertBackground?: boolean
}

/** analyst §1-B 4-pass 렌더러 + §1-E 배경 정보 자동 삽입. */
export function renderPromptTemplate(promptTemplate: string, vars: RenderVars, opts?: RenderOptions): string {
  const allowedPlaceholders = opts?.allowedPlaceholders ?? DEFAULT_ALLOWED_PLACEHOLDERS
  const requireTranscript = opts?.requireTranscript ?? true
  const autoInsertBackground = opts?.autoInsertBackground ?? true

  const template = autoInsertBackground ? maybeInsertStdBackground(promptTemplate) : promptTemplate
  validatePass0(template, allowedPlaceholders, requireTranscript)

  const backgroundTruthy =
    (vars.topic ?? '').trim() !== '' || (vars.purpose ?? '').trim() !== '' || (vars.issues ?? '').trim() !== ''

  let text = template
  text = processBackgroundBlock(text, backgroundTruthy)
  text = processInlineConditions(text, vars)
  text = substitutePlaceholders(text, vars)
  text = collapseBlankRuns(text)
  return text
}

/** 사용자 정의 템플릿 저장 시 promptTemplate 구문만 검증(§1-E) — 실제 렌더링 없이 Pass 0을
 *  돌리기 위해 더미 vars로 renderPromptTemplate을 호출한다. 오류 시 그대로 throw. */
export function validateTemplateSyntax(promptTemplate: string, allowedPlaceholders?: Set<string>): void {
  const dummyVars: RenderVars = {
    recordingTitle: '',
    recordedAt: '',
    speakerList: '',
    transcript: '',
    topic: '',
    purpose: '',
    issues: '',
  }
  renderPromptTemplate(promptTemplate, dummyVars, { allowedPlaceholders, autoInsertBackground: false })
}

// ── §2 outputSchema → 예시 스켈레톤 / 필드 정의 자동 생성 ─────────────────────────

function primaryType(node: JsonSchemaNode | undefined): string | undefined {
  if (!node || node.type === undefined) return undefined
  if (Array.isArray(node.type)) {
    return node.type.find((t) => t !== 'null') ?? node.type[0]
  }
  return node.type
}

function truncateLabel(s: string, n: number): string {
  return s.length > n ? s.slice(0, n) : s
}

function stringExample(node: JsonSchemaNode, key: string | null, suffix?: string): string {
  if (node.enum && node.enum.length > 0) return node.enum[0]
  const label = truncateLabel(node.description ?? node.title ?? key ?? '', 40)
  return suffix ? `<${label}> ${suffix}` : `<${label}>`
}

/** §2 `nodeToExample(node, key)` 의사코드 그대로. */
function nodeToExample(node: JsonSchemaNode, key: string | null): unknown {
  const t = primaryType(node)
  switch (t) {
    case 'object': {
      const out: Record<string, unknown> = {}
      for (const [k, child] of Object.entries(node.properties ?? {})) {
        out[k] = nodeToExample(child, k)
      }
      return out
    }
    case 'array': {
      const itemNode = node.items
      if (!itemNode) return []
      if (primaryType(itemNode) === 'string') {
        return [stringExample(itemNode, key, '1'), stringExample(itemNode, key, '2')]
      }
      return [nodeToExample(itemNode, key)]
    }
    case 'string':
      return stringExample(node, key)
    case 'number':
    case 'integer':
      return 0
    case 'boolean':
      return false
    default:
      return null
  }
}

export function schemaToSkeleton(schema: JsonSchemaNode): string {
  return JSON.stringify(nodeToExample(schema, null), null, 2)
}

function typeLabel(node: JsonSchemaNode): string {
  const types = Array.isArray(node.type) ? node.type : [node.type]
  const hasNull = types.includes('null')
  const base = types.find((t) => t !== 'null')

  if (base === 'array') {
    const itemBase = primaryType(node.items)
    return itemBase === 'object' ? 'object 배열' : `${itemBase ?? 'string'} 배열`
  }
  return hasNull ? `${base}|null` : `${base}`
}

function walkFieldList(
  props: Record<string, JsonSchemaNode>,
  prefix: string,
  requiredSet: Set<string>,
  lines: string[],
): void {
  for (const [k, node] of Object.entries(props)) {
    const path = prefix ? `${prefix}.${k}` : k
    const reqLabel = requiredSet.has(k) ? '필수' : '선택'
    let line = `- ${path} (${typeLabel(node)}, ${reqLabel}): ${node.description ?? ''}`
    if (node.enum) line += ` 허용값: ${node.enum.join('|')}`
    if (node.maxItems != null) line += ` (최대 ${node.maxItems}개)`
    lines.push(line)

    const isArrayOfObject = primaryType(node) === 'array' && primaryType(node.items) === 'object'
    if (isArrayOfObject && node.items?.properties) {
      walkFieldList(node.items.properties, `${path}[]`, new Set(node.items.required ?? []), lines)
    }
  }
}

export function schemaToFieldList(schema: JsonSchemaNode): string {
  const lines: string[] = []
  walkFieldList(schema.properties ?? {}, '', new Set(schema.required ?? []), lines)
  return lines.join('\n')
}

/** §2 `buildOutputFormat(schema)` — 필드 정의 + 예시 스켈레톤(코드펜스 없이 그대로 삽입 —
 *  펜스를 넣으면 모델이 펜스째 따라할 위험이 있다는 analyst 주석 그대로 반영). */
export function buildOutputFormat(schema: JsonSchemaNode): string {
  return [
    '## 출력 형식',
    '아래 JSON 스키마 정의를 정확히 따르는 JSON 객체 하나만 출력하라.',
    '',
    '필드 정의:',
    schemaToFieldList(schema),
    '',
    '예시 스켈레톤 (구조 참고용 — <...> 자리표시자는 실제 분석 내용으로 교체하라):',
    schemaToSkeleton(schema),
  ].join('\n')
}

// ── §3-1 JSON 강제 문구 ───────────────────────────────────────────────────────

export const ENFORCE_JSON_ONLY = `## 출력 규칙 (반드시 준수)
- 출력은 위 스키마를 따르는 JSON 객체 하나뿐이어야 한다.
- JSON 앞뒤에 인사말, 설명, 마크다운 코드펜스(\`\`\`), 주석 등 어떤 텍스트도 붙이지 마라.
- 첫 글자는 반드시 { 이고 마지막 글자는 반드시 } 여야 한다.
- 스키마에 없는 필드를 추가하지 마라. required 필드는 내용이 없어도 빈 배열([]) 또는 null로 반드시 포함하라.
- 예시 스켈레톤의 <...> 자리표시자는 실제 내용으로 교체하라. 그대로 복사하지 마라.
- 전사에 없는 내용을 지어내지 마라. 근거가 없으면 빈 배열 또는 null을 사용하라.
Respond with ONLY the JSON object. No prose, no markdown fences, no explanations.`

// ── §0 메시지 조립 ────────────────────────────────────────────────────────────

export interface AnalysisLlmMessage {
  role: 'system' | 'user' | 'assistant'
  content: string
}

/** §0 아키텍처 결정 그대로: [system: SYSTEM_ANALYZE] + [user: render + buildOutputFormat + ENFORCE_JSON_ONLY]. */
export function buildAnalysisMessages(
  vars: RenderVars,
  promptTemplate: string,
  outputSchema: JsonSchemaNode,
  renderOpts?: RenderOptions,
): AnalysisLlmMessage[] {
  const rendered = renderPromptTemplate(promptTemplate, vars, renderOpts)
  const userContent = `${rendered}\n\n${buildOutputFormat(outputSchema)}\n\n${ENFORCE_JSON_ONLY}`
  return [
    { role: 'system', content: SYSTEM_ANALYZE },
    { role: 'user', content: userContent },
  ]
}
