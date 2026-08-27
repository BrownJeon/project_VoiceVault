/**
 * Recording 원자 노트 빌더 — task-005 analyst 산출물1~4를 그대로 구현한다.
 *
 * 두 층으로 나뉜다:
 *  - 순수 렌더러(`buildRecordingNote` 등, DB/파일시스템 접근 없음) — 단위 테스트가 반환
 *    문자열을 analyst 기대 전문과 스냅샷 비교하는 대상. `RecordingNoteInput`은 이미
 *    조회·정렬·선별이 끝난 값만 받는다(예: `relatedRecordings`는 이미 선정·정렬·5건 상한
 *    적용 완료).
 *  - DB 연동 래퍼(`noteBuilder(recordingId)`) — analyst 산출물7 "빌더 계약" 명명 그대로.
 *    Prisma 조회 → 위 입력 조립 → 렌더 → 파일 쓰기(경로 탈출 방지 이중 안전장치는
 *    `slug.ts`/`paths.ts` 참고) → 태그 허브 생성 → `mocBuilder` 재생성까지 담당한다.
 *
 * OWNER 전제(analyst "전제·범위 결정 4건" ①): MEMBER 소유 Recording은 `noteBuilder()`가
 * 조용히 no-op한다 — 원래 근거는 "knowledge-vault가 서버가 Obsidian으로 여는 단일(멀티유저
 * 아님) vault라 MEMBER 데이터가 섞이면 프라이버시 문제"였다.
 *
 * task-017로 vault가 계정별(`users/<userId>/knowledge-vault/`)로 분리되면서 그 근거 자체는
 * 사라졌지만, 게이트 해제는 "누구의 데이터가 파일로 쓰이기 시작하는가"를 바꾸는 제품
 * 결정이라 이번 라운드 범위 밖으로 명시 보류됐다(task-017 R3). 게이트는 그대로 둔다.
 */
import fs from 'node:fs/promises'
import path from 'node:path'
import { prisma } from '@/lib/db'
import type { JsonSchemaNode } from '@/lib/ai/promptBuilder'
import { slugFile, slugTag, resolveSlugCollisions, assertSafeIdSegment } from './slug'
import { resolveVaultPath, getVaultRoot } from './paths'
import { writeFileIfChanged, writeFileIfAbsent, walkMarkdownFiles } from './fsUtil'
import { mocBuilder } from './mocBuilder'
import { withUserLock } from './userLock'
import { formatKstFrontmatterDatetime, formatKstHumanDatetime, formatDurationClock, formatSegmentTime } from './kstDate'
import { analysisTranscriptVersion, isAnalysisStale } from '@/lib/recordings/staleness'

// 날짜 포맷 헬퍼는 `kstDate.ts`로 옮겼다(noteBuilder → mocBuilder 참조가 있어 mocBuilder가
// 다시 noteBuilder를 import하면 순환 참조가 생기기 때문 — kstDate.ts는 어느 쪽도
// import하지 않는 잎(leaf) 모듈). 기존 호출부·테스트 호환을 위해 그대로 재노출한다.
export { formatKstFrontmatterDatetime, formatKstHumanDatetime, formatDurationClock, formatSegmentTime }

// ── YAML 직렬화 ──────────────────────────────────────────────────────────────

/** 사용자 유래 문자열은 항상 쌍따옴표 인용(analyst 산출물1 "YAML 직렬화 규칙") —
 *  백슬래시를 먼저 이스케이프한 뒤 쌍따옴표를 이스케이프해야 순서가 안전하다. */
function yamlQuote(s: string): string {
  const escaped = s.replace(/\\/g, '\\\\').replace(/"/g, '\\"')
  return `"${escaped}"`
}

// ── 필드 레이블 사전 (analyst 산출물2) ───────────────────────────────────────

const FIELD_LABELS: Record<string, string> = {
  // 섹션(최상위 outputSchema 키)
  summary: '요약',
  participants: '참석자',
  agenda: '안건',
  decisions: '결정사항',
  actionItems: '액션아이템',
  keyPoints: '핵심 논의',
  openIssues: '미해결 이슈',
  keyConcepts: '핵심 개념',
  outline: '강의 개요',
  examples: '예시',
  reviewQuestions: '복습 질문',
  references: '참고 자료',
  interviewee: '인터뷰 대상',
  qaPairs: '질문과 답변',
  keyQuotes: '주요 인용',
  insights: '핵심 통찰',
  followUps: '후속 확인',
  counterpart: '통화 상대',
  callPurpose: '통화 목적',
  requests: '요청 사항',
  commitments: '약속',
  importantInfo: '중요 정보',
  nextSteps: '다음 할 일',
  thoughts: '생각',
  todos: '할 일',
  ideas: '아이디어',
  mood: '기분',
  themes: '공통 주제',
  topPicks: '유망 아이디어',
  openQuestions: '검증 필요 질문',
  nextActions: '다음 액션',
  // 표 헤더(하위 속성)
  task: '할 일',
  assignee: '담당',
  dueDate: '기한',
  term: '용어',
  definition: '정의',
  heading: '주제',
  points: '세부',
  question: '질문',
  answer: '답변',
  quote: '인용',
  speaker: '화자',
  who: '누가',
  what: '내용',
  when: '시점',
  idea: '아이디어',
  detail: '부연',
  proposedBy: '제안자',
  reason: '근거',
  priority: '우선순위',
}

function fieldLabel(key: string): string {
  return FIELD_LABELS[key] ?? key
}

// ── outputSchema 필드 렌더링 (analyst 산출물2 "값 타입별 렌더링 규칙") ────────

function orderedFieldKeys(schema: JsonSchemaNode): string[] {
  const required = schema.required && schema.required.length > 0 ? schema.required : []
  const propKeys = Object.keys(schema.properties ?? {})
  const rest = propKeys.filter((k) => !required.includes(k))
  return [...required, ...rest]
}

function itemOrderedKeys(itemSchema: JsonSchemaNode | undefined, sample: Record<string, unknown>): string[] {
  if (itemSchema?.required && itemSchema.required.length > 0) return itemSchema.required
  if (itemSchema?.properties) return Object.keys(itemSchema.properties)
  return Object.keys(sample)
}

function formatTableCell(v: unknown): string {
  if (v === null || v === undefined || v === '') return '—'
  return String(v).replace(/\|/g, '\\|').replace(/\r\n|\r|\n/g, '<br>')
}

function renderTable(objs: Record<string, unknown>[], itemSchema: JsonSchemaNode | undefined): string {
  const keys = itemOrderedKeys(itemSchema, objs[0] ?? {})
  const headerRow = `| ${keys.map(fieldLabel).join(' | ')} |`
  const sepRow = `| ${keys.map(() => '---').join(' | ')} |`
  const rows = objs.map((o) => `| ${keys.map((k) => formatTableCell(o[k])).join(' | ')} |`)
  return [headerRow, sepRow, ...rows].join('\n')
}

function renderParentChild(objs: Record<string, unknown>[], itemSchema: JsonSchemaNode | undefined): string {
  const lines: string[] = []
  for (const o of objs) {
    const keys = itemOrderedKeys(itemSchema, o)
    const [firstKey, ...restKeys] = keys
    lines.push(`- **${o[firstKey] ?? ''}**`)
    for (const k of restKeys) {
      const v = o[k]
      if (v === null || v === undefined) continue
      if (Array.isArray(v)) {
        for (const item of v) lines.push(`  - ${item}`)
      } else {
        lines.push(`  - ${fieldLabel(k)}: ${v}`)
      }
    }
  }
  return lines.join('\n')
}

function renderActionItems(objs: Record<string, unknown>[]): string {
  return objs
    .map((o) => {
      let line = `- [ ] ${o.task ?? ''}`
      if (o.assignee) line += ` — 담당: ${o.assignee}`
      if (o.dueDate) line += ` · 기한: ${o.dueDate}`
      return line
    })
    .join('\n')
}

function renderTodos(objs: Record<string, unknown>[]): string {
  return objs.map((o) => `- [ ] ${o.task ?? ''} (우선순위: ${o.priority ?? ''})`).join('\n')
}

/** analyst 산출물2 "값 타입별 렌더링 규칙" 표 그대로. `null`/빈 배열은 섹션 자체 생략
 *  (호출측이 반환값 `null`을 보고 `###` 헤딩까지 통째로 건너뛴다). */
function renderFieldValue(key: string, value: unknown, itemSchema: JsonSchemaNode | undefined): string | null {
  if (value === null || value === undefined) return null
  if (Array.isArray(value) && value.length === 0) return null

  if (typeof value === 'string') return value
  if (typeof value === 'number' || typeof value === 'boolean') return String(value)

  if (Array.isArray(value)) {
    const isPrimitiveArray = value.every((v) => typeof v !== 'object' || v === null)
    if (isPrimitiveArray) {
      return (value as unknown[]).map((v) => `- ${v}`).join('\n')
    }

    const objs = value as Record<string, unknown>[]
    if (key === 'actionItems') return renderActionItems(objs)
    if (key === 'todos') return renderTodos(objs)

    const hasArrayProp = objs.some((o) => Object.values(o).some((v) => Array.isArray(v)))
    if (hasArrayProp) return renderParentChild(objs, itemSchema)

    return renderTable(objs, itemSchema)
  }

  return null
}

// ── 입력 타입 ─────────────────────────────────────────────────────────────

export interface RecordingNoteAnalysisInput {
  /** Template.name — 표시용(정보 콜아웃, `## ` 헤딩). */
  templateName: string
  /** Template.category — 소문자 슬러그(사용자 정의 category는 이미 slugTag 적용된 값을 전달). */
  templateCategory: string
  resultJson: Record<string, unknown>
  outputSchema: JsonSchemaNode
  /** task-015 REV-015-2R M-3 — "수정 전 전사 기준" 경고 콜아웃을 그릴지, 그린다면 표시할 두
   *  버전. **판정은 여기서 하지 않는다** — DB 래퍼(`noteBuilderUnlocked`)가 `isAnalysisStale`로
   *  결론까지 낸 값을 넘기고 순수 렌더러는 그리기만 한다(렌더러가 DB를 다시 보지 않는다는 이
   *  파일의 2층 구조 유지 — AC-14의 `selectLatestDoneAnalyses`를 래퍼에 둔 것과 같은 원칙).
   *  null이면 미표시. */
  staleNotice: { analysisVersion: number; currentVersion: number } | null
}

export interface RecordingNoteSegmentInput {
  seq: number
  startSec: number
  endSec: number
  text: string
  /** `displayName ?? label`, speakerId가 null이면 null(→ "(화자 미상)"으로 렌더). */
  speakerLabel: string | null
}

export interface RecordingNoteRelatedInput {
  recordingId: string
  title: string
}

export interface RecordingNoteInput {
  recordingId: string
  title: string
  /** Recording.createdAt(스키마상 recordedAt 없음 — task-004 analyst 확인 그대로). */
  createdAt: Date
  /** DONE Analysis.updatedAt 최댓값. */
  updatedAt: Date
  durationSec: number | null
  topic: string | null
  purpose: string | null
  issues: string | null
  /** `displayName ?? label`, label asc 정렬 완료. */
  speakerDisplayNames: string[]
  /** DONE 분석들의 category, 렌더 순서·중복 제거 완료. */
  templateCategories: string[]
  /** 렌더할 DONE 분석(createdAt asc, id asc). task-015 IMP-002로 **templateId당 최신 1건**만
   *  넘긴다(선별은 `selectLatestDoneAnalyses`, 원래 스펙은 "DONE 전부"였다). */
  analyses: RecordingNoteAnalysisInput[]
  /** 전사 세그먼트(seq asc) — Transcript 없으면 null(→ "## 전사 원문" 섹션 자체 생략). */
  segments: RecordingNoteSegmentInput[] | null
  /** 사용자 태그(namespace/name 조합, Tag.name asc 정렬 완료, slugTag 결과가 빈 항목은 이미 제외). */
  userTags: string[]
  notebookId: string | null
  notebookName: string | null
  /** `resolveSlugCollisions` 적용 완료된 노트북 폴더명(= MOC basename). null이면 `_Inbox`. */
  notebookFolderName: string | null
  /** 이미 선정·정렬(공유 태그 수 desc → createdAt desc → id asc)·5건 상한 적용 완료. */
  relatedRecordings: RecordingNoteRelatedInput[]
}

// ── 렌더 대상 분석 선별(task-015 IMP-002 analyst §2 "재분석 시 vault 렌더 개정") ──────────

/** `selectLatestDoneAnalyses`가 최신 판정에 실제로 쓰는 필드만. */
export interface LatestDoneAnalysisCandidate {
  id: string
  templateId: string
  /** 이 분석이 세그먼트를 읽은 시점의 `Transcript.contentVersion`. 레거시 행은 null. */
  transcriptVersion: number | null
  createdAt: Date
}

/** `a`가 `b`보다 "더 최신"이면 음수(정렬하면 앞) — analyst §2 확정 기준
 *  ① transcriptVersion desc(null=0) ② createdAt desc ③ id 사전순 desc. */
function compareAnalysisRecency(a: LatestDoneAnalysisCandidate, b: LatestDoneAnalysisCandidate): number {
  const av = a.transcriptVersion ?? 0
  const bv = b.transcriptVersion ?? 0
  if (av !== bv) return bv - av
  const at = a.createdAt.getTime()
  const bt = b.createdAt.getTime()
  if (at !== bt) return bt - at
  // cuid는 서버 생성이라 항상 상이하므로 여기서 반드시 결판난다(결정적 tie-break).
  if (a.id === b.id) return 0
  return a.id < b.id ? 1 : -1
}

/**
 * DONE 분석 중 **templateId당 최신 1건**만 남긴다(task-015 IMP-002, [[task-005]] 산출물
 * 스펙 "DONE 전부 렌더"의 개정 조항).
 *
 * **왜 `createdAt`이 아니라 `transcriptVersion`이 1순위인가**: analyze 라우트는 세그먼트를
 * **읽은 뒤에** Analysis row를 만들고 그 사이에 과금 호출이 끼어 있다(`analyze/route.ts`
 * findUnique → checkAndCharge → create). 그래서 드물게 "구버전 전사를 먼저 읽었는데 row는
 * 나중에 생성"되는 역전이 가능한데, 버전을 1순위로 두면 그 race에서도 항상 최신 전사 기준
 * 분석이 렌더된다. `updatedAt`은 DONE 전이 시점이라(LLM 최대 120s×2) 역전 폭이 더 커서 기각.
 *
 * **DB의 Analysis row는 하나도 지우지 않는다** — 렌더에서만 빠질 뿐이라 이력·감사 원본과
 * `MindMap.analysisId` 참조는 그대로 보존된다(비파괴).
 *
 * 반환 순서는 **입력 순서를 그대로 보존**한다(호출측이 넘긴 createdAt asc, id asc) —
 * info 콜아웃·templateCategories 로직이 기존 정렬을 전제로 하기 때문.
 */
export function selectLatestDoneAnalyses<T extends LatestDoneAnalysisCandidate>(analyses: T[]): T[] {
  const winnerByTemplate = new Map<string, T>()
  for (const a of analyses) {
    const current = winnerByTemplate.get(a.templateId)
    if (!current || compareAnalysisRecency(a, current) < 0) winnerByTemplate.set(a.templateId, a)
  }
  const winnerIds = new Set([...winnerByTemplate.values()].map((a) => a.id))
  return analyses.filter((a) => winnerIds.has(a.id))
}

// ── 전사 세그먼트 상한(analyst 산출물2 "방어적 상한") ─────────────────────────

const TRANSCRIPT_SEGMENT_CHAR_CAP = 200_000

function buildTranscriptBlock(segments: RecordingNoteSegmentInput[]): string {
  const lines: string[] = [`> [!quote]- 전체 전사 (${segments.length}개 세그먼트)`]
  let used = 0
  for (let i = 0; i < segments.length; i++) {
    const seg = segments[i]
    const speakerLabel = seg.speakerLabel ?? '(화자 미상)'
    const text = seg.text.replace(/\r\n|\r|\n/g, ' ')
    if (used + text.length > TRANSCRIPT_SEGMENT_CHAR_CAP) {
      const omitted = segments.length - i
      lines.push(`> …(이하 ${omitted}개 세그먼트 생략 — 웹앱에서 전체 확인)`)
      break
    }
    lines.push(`> **${speakerLabel}** [${formatSegmentTime(seg.startSec)}-${formatSegmentTime(seg.endSec)}] ${text}`)
    used += text.length
  }
  return lines.join('\n')
}

// ── 프론트매터 ───────────────────────────────────────────────────────────────

interface FrontmatterInput {
  title: string
  recordingId: string
  notebookId: string | null
  created: Date
  updated: Date
  durationSec: number | null
  topic: string | null
  purpose: string | null
  templates: string[]
  speakers: string[]
  tags: string[]
  aliasTitle: string | null
}

function buildFrontmatter(input: FrontmatterInput): string {
  const lines: string[] = ['---']
  lines.push(`title: ${yamlQuote(input.title)}`)
  lines.push(`recordingId: ${input.recordingId}`)
  if (input.notebookId) lines.push(`notebookId: ${input.notebookId}`)
  lines.push(`created: ${formatKstFrontmatterDatetime(input.created)}`)
  lines.push(`updated: ${formatKstFrontmatterDatetime(input.updated)}`)
  if (input.durationSec != null) lines.push(`durationSec: ${input.durationSec}`)
  if (input.topic) lines.push(`topic: ${yamlQuote(input.topic)}`)
  if (input.purpose) lines.push(`purpose: ${yamlQuote(input.purpose)}`)

  if (input.templates.length > 0) {
    lines.push('templates:')
    for (const t of input.templates) lines.push(`  - ${t}`)
  }
  if (input.speakers.length > 0) {
    lines.push('speakers:')
    for (const s of input.speakers) lines.push(`  - ${yamlQuote(s)}`)
  }

  lines.push('tags:')
  for (const t of input.tags) lines.push(`  - ${t}`)

  if (input.aliasTitle) {
    lines.push('aliases:')
    lines.push(`  - ${yamlQuote(input.aliasTitle)}`)
  }

  lines.push('---')
  return lines.join('\n')
}

// ── info 콜아웃 (analyst 산출물2) ─────────────────────────────────────────────

function buildInfoCallout(input: {
  templateNames: string[]
  createdAt: Date
  durationSec: number | null
  speakerDisplayNames: string[]
  topic: string | null
  purpose: string | null
  issues: string | null
}): string {
  const head: string[] = [input.templateNames.join(', '), formatKstHumanDatetime(input.createdAt)]
  if (input.durationSec != null) head.push(formatDurationClock(input.durationSec))
  head.push(`화자 ${input.speakerDisplayNames.length}명 (${input.speakerDisplayNames.join(', ')})`)

  const lines = [`> [!info] ${head.join(' · ')}`]

  const meta: string[] = []
  if (input.topic) meta.push(`주제: ${input.topic}`)
  if (input.purpose) meta.push(`목적: ${input.purpose}`)
  if (input.issues) meta.push(`이슈: ${input.issues}`)
  if (meta.length > 0) lines.push(`> ${meta.join(' · ')}`)

  return lines.join('\n')
}

// ── 연결 섹션 (analyst 산출물3) ────────────────────────────────────────────────

function tagHubBasename(fullTag: string): string {
  return `tag-${fullTag.replace(/\//g, '-')}`
}

function buildConnectionsBlock(input: {
  notebookLink: { basename: string; displayName: string } | null
  userTags: string[]
  relatedRecordings: Array<{ basename: string; title: string }>
}): string | null {
  const lines: string[] = []

  if (input.notebookLink) {
    lines.push(`- 노트북: [[${input.notebookLink.basename}|📁 ${input.notebookLink.displayName}]]`)
  }
  if (input.userTags.length > 0) {
    const joined = input.userTags.map((t) => `[[${tagHubBasename(t)}|#${t}]]`).join(' · ')
    lines.push(`- 태그: ${joined}`)
  }
  if (input.relatedRecordings.length > 0) {
    lines.push('- 관련 녹음:')
    for (const r of input.relatedRecordings) {
      lines.push(`  - [[${r.basename}|${r.title}]]`)
    }
  }

  return lines.length > 0 ? lines.join('\n') : null
}

function buildTagHubContent(fullTag: string): string {
  return [
    '---',
    `title: ${yamlQuote(fullTag)}`,
    'tags:',
    '  - type/tag-hub',
    '---',
    '',
    `# 태그: ${fullTag}`,
    '',
    '이 태그가 달린 노트는 이 파일의 백링크 패널에서 확인한다.',
    '',
  ].join('\n')
}

// ── 파일 경로 ─────────────────────────────────────────────────────────────────

export function buildRecordingNoteBasename(title: string, recordingId: string): string {
  // Reviewer REV-005 [MEDIUM] 대응 — recordingId는 slugFile을 거치지 않으므로 별도로
  // "안전한 경로 세그먼트" 불변식을 검증한다(현재는 항상 Prisma cuid).
  return `${slugFile(title)}-${assertSafeIdSegment(recordingId, 'recordingId')}`
}

export function buildRecordingNoteRelPath(title: string, recordingId: string, notebookFolderName: string | null): string {
  const folder = notebookFolderName ?? '_Inbox'
  return path.posix.join(folder, `${buildRecordingNoteBasename(title, recordingId)}.md`)
}

// ── 관련 녹음 선정 (analyst 산출물3 "관련 녹음 선정 기준") ────────────────────

export interface RelatedCandidate {
  recordingId: string
  title: string
  createdAt: Date
  tagIds: Set<string>
}

const RELATED_RECORDINGS_LIMIT = 5

/** 같은 사용자 + 사용자 태그 1개 이상 공유 + 자기 자신 제외. 정렬: 공유 태그 수 desc →
 *  createdAt desc → id asc. 상한 5건(analyst 산출물3). */
export function selectRelatedRecordings(
  targetRecordingId: string,
  targetTagIds: Set<string>,
  candidates: RelatedCandidate[],
): RecordingNoteRelatedInput[] {
  if (targetTagIds.size === 0) return []

  const scored = candidates
    .filter((c) => c.recordingId !== targetRecordingId)
    .map((c) => {
      let shared = 0
      for (const t of c.tagIds) if (targetTagIds.has(t)) shared++
      return { ...c, shared }
    })
    .filter((c) => c.shared > 0)

  scored.sort((a, b) => {
    if (b.shared !== a.shared) return b.shared - a.shared
    const dt = b.createdAt.getTime() - a.createdAt.getTime()
    if (dt !== 0) return dt
    return a.recordingId < b.recordingId ? -1 : a.recordingId > b.recordingId ? 1 : 0
  })

  return scored.slice(0, RELATED_RECORDINGS_LIMIT).map((c) => ({ recordingId: c.recordingId, title: c.title }))
}

// ── 순수 렌더러 ────────────────────────────────────────────────────────────────

function renderAnalysisSection(analysis: RecordingNoteAnalysisInput): string[] {
  const blocks: string[] = [`## ${analysis.templateName}`]

  // task-015 REV-015-2R M-3 — stale 표시가 화면(`AnalysisResultPanel`)에만 있으면, 이 앱의
  // 주요 소비면인 Obsidian에서 **갱신된 "## 전사 원문" 바로 옆에 구버전 분석이 무표시로**
  // 실린다(전사 수정은 vault 노트를 즉시 재생성하지만 Analysis는 자동 재실행하지 않기 때문 —
  // `segments/[segmentId]/route.ts` 파생물 정책). 콜아웃 문법은 이 파일이 이미 쓰는
  // `> [!info]`/`> [!quote]-` 관례를 그대로 따른다.
  if (analysis.staleNotice) {
    const { analysisVersion, currentVersion } = analysis.staleNotice
    blocks.push(
      `> [!warning] 수정 전 전사 기준 (분석 v${analysisVersion} → 현재 v${currentVersion})\n` +
        '> 이 분석 이후 전사가 수정됐습니다. 아래 결과는 **수정 전 전사**에서 나온 것이라 이 노트의\n' +
        '> "## 전사 원문"과 어긋날 수 있습니다. 최신 전사 기준 결과가 필요하면 앱에서 다시 분석하세요\n' +
        '> (전사 수정만으로 분석을 자동 재실행하지 않는 것은 LLM 과금·소요시간 때문에 의도된 정책입니다).',
    )
  }

  const keys = orderedFieldKeys(analysis.outputSchema)

  for (const key of keys) {
    const value = analysis.resultJson[key]
    const itemSchema = analysis.outputSchema.properties?.[key]?.items
    const rendered = renderFieldValue(key, value, itemSchema)
    if (rendered === null) continue
    blocks.push(`### ${fieldLabel(key)}`)
    blocks.push(rendered)
  }

  return blocks
}

/** analyst 산출물7 테스트 데이터셋 3종이 검증하는 순수 렌더러 — DB/파일시스템에 접근하지
 *  않는다. 반환된 `content`를 analyst 기대 전문과 바이트 단위로 비교하는 것이 단위 테스트. */
export function buildRecordingNote(input: RecordingNoteInput): { relPath: string; content: string } {
  const relPath = buildRecordingNoteRelPath(input.title, input.recordingId, input.notebookFolderName)

  const fileTitle = slugFile(input.title)
  const aliasTitle = fileTitle !== input.title ? input.title : null

  const tags: string[] = ['type/recording']
  for (const cat of input.templateCategories) tags.push(`template/${cat}`)
  if (input.notebookName) {
    const nbTag = slugTag(input.notebookName)
    if (nbTag) tags.push(`notebook/${nbTag}`)
  }
  for (const t of input.userTags) tags.push(t)

  const frontmatter = buildFrontmatter({
    title: input.title,
    recordingId: input.recordingId,
    notebookId: input.notebookId,
    created: input.createdAt,
    updated: input.updatedAt,
    durationSec: input.durationSec,
    topic: input.topic,
    purpose: input.purpose,
    templates: input.templateCategories,
    speakers: input.speakerDisplayNames,
    tags,
    aliasTitle,
  })

  const blocks: string[] = []

  const seenCategory = new Set<string>()
  const infoTemplateNames: string[] = []
  for (const a of input.analyses) {
    if (!seenCategory.has(a.templateCategory)) {
      seenCategory.add(a.templateCategory)
      infoTemplateNames.push(a.templateName)
    }
  }

  blocks.push(
    buildInfoCallout({
      templateNames: infoTemplateNames,
      createdAt: input.createdAt,
      durationSec: input.durationSec,
      speakerDisplayNames: input.speakerDisplayNames,
      topic: input.topic,
      purpose: input.purpose,
      issues: input.issues,
    }),
  )

  for (const a of input.analyses) blocks.push(...renderAnalysisSection(a))

  const notebookLink =
    input.notebookFolderName && input.notebookName
      ? { basename: input.notebookFolderName, displayName: input.notebookName }
      : null
  const relatedForRender = input.relatedRecordings.map((r) => ({
    basename: buildRecordingNoteBasename(r.title, r.recordingId),
    title: r.title,
  }))
  const connections = buildConnectionsBlock({
    notebookLink,
    userTags: input.userTags,
    relatedRecordings: relatedForRender,
  })
  if (connections) {
    blocks.push('## 연결')
    blocks.push(connections)
  }

  if (input.segments && input.segments.length > 0) {
    blocks.push('## 전사 원문')
    blocks.push(buildTranscriptBlock(input.segments))
  }

  const content = `${frontmatter}\n\n${blocks.join('\n\n')}\n`
  return { relPath, content }
}

// ── KnowledgeSource 노트 (Phase 5에서 활성화 — 시그니처만 이번에 커버) ─────────

export interface KnowledgeSourceNoteInput {
  knowledgeSourceId: string
  title: string
  content: string
  notebookId: string | null
  notebookName: string | null
  notebookFolderName: string | null
  createdAt: Date
  sourceType: string
  originRef: string | null
  userTags: string[]
}

/** task-006(Phase 5)부터 `knowledgeNoteBuilder(knowledgeSourceId)`(아래) → API 라우트
 *  경로로 실제 호출된다. 순수 렌더러 자체는 task-005 analyst 산출물2 스펙 그대로. */
export function buildKnowledgeSourceNote(input: KnowledgeSourceNoteInput): { relPath: string; content: string } {
  // analyst 산출물2: 노트북 소속 여부와 무관하게 항상 `_Knowledge/` 아래(원자 노트의
  // `_Inbox` 폴백과 달리 KnowledgeSource는 폴더가 고정) — notebookName/notebookFolderName은
  // 프론트매터·연결 섹션 렌더링에만 쓰인다.
  // Reviewer REV-005 [MEDIUM] 대응 — knowledgeSourceId도 recordingId와 동일하게 검증한다.
  // Phase 5에서 KnowledgeSource가 외부 연동으로 확장되면 이 id가 외부 제공 값이 될
  // 가능성을 배제할 수 없다는 것이 Reviewer 지적이라, 지금부터 방어를 걸어둔다.
  const basename = `${slugFile(input.title)}-${assertSafeIdSegment(input.knowledgeSourceId, 'knowledgeSourceId')}`
  const relPath = path.posix.join('_Knowledge', `${basename}.md`)

  const fileTitle = slugFile(input.title)
  const aliasTitle = fileTitle !== input.title ? input.title : null

  const tags = ['type/knowledge']
  if (input.notebookName) {
    const nbTag = slugTag(input.notebookName)
    if (nbTag) tags.push(`notebook/${nbTag}`)
  }
  for (const t of input.userTags) tags.push(t)

  const lines: string[] = ['---']
  lines.push(`title: ${yamlQuote(input.title)}`)
  lines.push(`knowledgeSourceId: ${input.knowledgeSourceId}`)
  if (input.notebookId) lines.push(`notebookId: ${input.notebookId}`)
  lines.push(`created: ${formatKstFrontmatterDatetime(input.createdAt)}`)
  lines.push(`sourceType: ${input.sourceType}`)
  if (input.originRef) lines.push(`originRef: ${yamlQuote(input.originRef)}`)
  lines.push('tags:')
  for (const t of tags) lines.push(`  - ${t}`)
  if (aliasTitle) {
    lines.push('aliases:')
    lines.push(`  - ${yamlQuote(aliasTitle)}`)
  }
  lines.push('---')

  const notebookLink =
    input.notebookFolderName && input.notebookName
      ? { basename: input.notebookFolderName, displayName: input.notebookName }
      : null
  const connections = buildConnectionsBlock({ notebookLink, userTags: input.userTags, relatedRecordings: [] })

  const blocks = [input.content]
  if (connections) {
    blocks.push('## 연결')
    blocks.push(connections)
  }

  return { relPath, content: `${lines.join('\n')}\n\n${blocks.join('\n\n')}\n` }
}

// ── DB 연동 래퍼: knowledgeNoteBuilder(knowledgeSourceId) (task-006) ──────────
// `noteBuilder(recordingId)`와 동일한 "순수 렌더러(buildKnowledgeSourceNote) + DB
// 연동 래퍼" 2계층 원칙을 그대로 따른다 — task-006 지시("buildKnowledgeSourceNote가
// 실제로 KnowledgeSource 생성 시점에 호출되는지 확인/연결")를 충족하되, 노트북 폴더
// 해석·태그 정규화·고아 파일 정리 등 `noteBuilder()`가 이미 해결해 둔 공통 작업을
// 그대로 재사용하기 위해 developer가 이 래퍼를 추가했다(analyst 스펙에 래퍼 자체는
// 명시돼 있지 않음 — developer.md "analyst 스펙에 없으면 developer가 합리적으로
// 정하고 기록" 위임 범위, task-006 Developer 진행 기록에 근거 기록).
//
// Reviewer REV-006 [MEDIUM] 대응(task-006) — mocBuilder/baseBuilder가 REV-005([HIGH],
// task-005)로 이미 `withUserLock`을 도입해 "조회→스윕→쓰기" 시퀀스를 직렬화하는데,
// 이 두 함수만 락 없이 남아 있어 같은 knowledgeSourceId에 대한 PATCH/DELETE가 겹치면
// "DB엔 없는데 vault 노트만 잔존" 정합성 결함이 날 수 있었다. `knowledgeNoteBuilder`/
// `removeKnowledgeNoteFile` 둘 다 같은 키(`knowledge:${knowledgeSourceId}`)로 잠가
// 서로를 포함해 직렬화한다 — 아래 `*Unlocked` 내부 함수 + 잠금 래퍼로 분리하는 것도
// mocBuilder와 동일한 패턴.

async function cleanupStaleKnowledgeNoteFiles(userId: string, knowledgeSourceId: string, keepAbsPath: string): Promise<void> {
  const knowledgeDir = resolveVaultPath(userId, '_Knowledge')
  const files = await walkMarkdownFiles(knowledgeDir)
  const suffix = `-${knowledgeSourceId}.md`
  for (const f of files) {
    if (f.endsWith(suffix) && f !== keepAbsPath) {
      await fs.rm(f, { force: true }).catch(() => {})
    }
  }
}

/** KnowledgeSource 생성/수정 시 호출하는 DB 연동 래퍼(잠금 포함). `noteBuilder(recordingId)`
 *  와 동일하게 OWNER 소유가 아니면 조용히 no-op(vault는 단일 OWNER 전용 — analyst
 *  "전제·범위 결정" ①과 동일 원칙을 KnowledgeSource에도 적용). 호출측(API 라우트)이
 *  fire-and-forget으로 감싸므로 실패해도 KnowledgeSource DB 레코드는 정상 상태로 남는다. */
export async function knowledgeNoteBuilder(knowledgeSourceId: string): Promise<void> {
  return withUserLock(`knowledge:${knowledgeSourceId}`, () => knowledgeNoteBuilderUnlocked(knowledgeSourceId))
}

async function knowledgeNoteBuilderUnlocked(knowledgeSourceId: string): Promise<void> {
  const ks = await prisma.knowledgeSource.findUnique({
    where: { id: knowledgeSourceId },
    include: {
      user: { select: { id: true, role: true } },
      notebook: { select: { id: true, name: true } },
      tags: { include: { tag: true } },
    },
  })
  if (!ks) return
  if (ks.user.role !== 'OWNER') return

  const userId = ks.userId
  const notebooks = await prisma.notebook.findMany({ where: { userId }, select: { id: true, name: true } })
  const folderMap = resolveSlugCollisions(notebooks)
  const notebookFolderName = ks.notebookId ? folderMap.get(ks.notebookId) ?? null : null

  const sortedTags = [...ks.tags].sort((a, b) => a.tag.name.localeCompare(b.tag.name, 'ko'))
  const userTags: string[] = []
  for (const kt of sortedTags) {
    const nameSlug = slugTag(kt.tag.name)
    if (!nameSlug) continue
    const nsSlug = kt.tag.namespace ? slugTag(kt.tag.namespace) : ''
    userTags.push(nsSlug ? `${nsSlug}/${nameSlug}` : nameSlug)
  }

  const input: KnowledgeSourceNoteInput = {
    knowledgeSourceId: ks.id,
    title: ks.title,
    content: ks.content,
    notebookId: ks.notebookId,
    notebookName: ks.notebook?.name ?? null,
    notebookFolderName,
    createdAt: ks.createdAt,
    sourceType: ks.sourceType,
    originRef: ks.originRef,
    userTags,
  }

  const { relPath, content } = buildKnowledgeSourceNote(input)
  const targetAbsPath = resolveVaultPath(userId, relPath)

  await cleanupStaleKnowledgeNoteFiles(userId, ks.id, targetAbsPath)
  await writeFileIfChanged(targetAbsPath, content)

  for (const tag of userTags) {
    const hubPath = resolveVaultPath(userId, '_Tags', `${tagHubBasename(tag)}.md`)
    await writeFileIfAbsent(hubPath, buildTagHubContent(tag))
  }
}

/** KnowledgeSource 삭제 시 호출 — vault에 남아있는 해당 id의 노트 파일을 제거한다.
 *  `cleanupStaleKnowledgeNoteFiles`를 "보존할 경로 없음" 모드로 재사용한다.
 *
 *  task-017 — vault가 계정별로 분리되면서 `userId`가 필수 인자가 됐다(어느 계정의 vault를
 *  스윕할지 경로 계산에 필요). `removeRecordingNoteFile(recordingId, userId)`와 같은 형태다.
 *  호출측(`DELETE /api/knowledge-sources/[id]`)은 이미 `loadOwned(id, session.user.id)`로
 *  소유권을 확인한 뒤이므로 그 세션 userId를 그대로 넘긴다 — 여기서 DB를 다시 조회하지
 *  않는 이유이자, 다른 계정 vault를 지목할 수 없는 이유.
 *  `knowledgeNoteBuilder`와 **동일한 락 키**(`knowledge:${knowledgeSourceId}`)를 써서
 *  같은 id에 대한 PATCH(→knowledgeNoteBuilder)와 DELETE(→이 함수)가 겹쳐도 항상 하나가
 *  끝난 뒤 다음이 실행되도록 직렬화한다(Reviewer REV-006 [MEDIUM]). */
export async function removeKnowledgeNoteFile(knowledgeSourceId: string, userId: string): Promise<void> {
  return withUserLock(`knowledge:${knowledgeSourceId}`, () => cleanupStaleKnowledgeNoteFiles(userId, knowledgeSourceId, ''))
}

// ── DB 연동 래퍼: noteBuilder(recordingId) ────────────────────────────────────

const NOTE_SKIP_DIRS = new Set(['_MOC', '_Tags', '_Collections', '_Knowledge'])

async function cleanupStaleNoteFiles(userId: string, recordingId: string, keepAbsPath: string): Promise<void> {
  const all = await walkMarkdownFiles(getVaultRoot(userId), NOTE_SKIP_DIRS)
  const suffix = `-${recordingId}.md`
  for (const f of all) {
    if (f.endsWith(suffix) && f !== keepAbsPath) {
      await fs.rm(f, { force: true }).catch(() => {})
    }
  }
}

/**
 * Analysis가 `DONE`으로 확정된 시점에 호출하는 DB 연동 래퍼(analyst 산출물7 빌더 계약).
 * OWNER 소유가 아니면 조용히 no-op. 실패해도 이 함수를 호출하는 쪽(analyze 라우트)이
 * fire-and-forget으로 감싸므로 Analysis 자체는 정상 DONE 상태로 남는다.
 *
 * task-015 IMP-001 — 아래 `removeRecordingNoteFile`(녹음 삭제)과 **같은 락 키**
 * (`recording:${recordingId}`)로 직렬화한다. Knowledge 쪽이 REV-006 [MEDIUM]으로 이미
 * `knowledgeNoteBuilder`/`removeKnowledgeNoteFile` 쌍에 적용한 것과 동일한 조치다 —
 * 락이 없으면 "분석 DONE → 노트 쓰기"와 "녹음 삭제 → 노트 스윕"이 겹칠 때 스윕이 먼저
 * 끝나고 쓰기가 나중에 끝나 **DB엔 없는데 vault 노트만 영구히 남는** 정합성 결함이 난다
 * (task-005에서 mocBuilder가 겪었던 것과 같은 성격의 race).
 */
export async function noteBuilder(recordingId: string): Promise<void> {
  return withUserLock(`recording:${recordingId}`, () => noteBuilderUnlocked(recordingId))
}

async function noteBuilderUnlocked(recordingId: string): Promise<void> {
  const recording = await prisma.recording.findUnique({
    where: { id: recordingId },
    include: {
      user: { select: { id: true, role: true } },
      notebook: { select: { id: true, name: true } },
      speakers: { orderBy: { label: 'asc' } },
      transcript: { include: { segments: { orderBy: { seq: 'asc' }, include: { speaker: true } } } },
      analyses: {
        where: { status: 'DONE' },
        orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
        include: { template: true },
      },
      tags: { include: { tag: true } },
    },
  })
  if (!recording) return
  if (recording.user.role !== 'OWNER') return
  if (recording.analyses.length === 0) return

  // task-015 IMP-002 — 같은 템플릿으로 재분석하면 이전 분석도 DONE으로 남아 노트에 같은
  // 섹션이 여러 벌 쌓였다. 전사 수정 후 [다시 분석]이 일상 동작이 되면서 이 누적이 실질
  // 문제가 되므로 templateId당 최신 1건만 렌더한다(DB row는 보존).
  const renderedAnalyses = selectLatestDoneAnalyses(recording.analyses)

  const userId = recording.userId

  const notebooks = await prisma.notebook.findMany({ where: { userId }, select: { id: true, name: true } })
  const folderMap = resolveSlugCollisions(notebooks)
  const notebookFolderName = recording.notebookId ? folderMap.get(recording.notebookId) ?? null : null

  const sortedTags = [...recording.tags].sort((a, b) => a.tag.name.localeCompare(b.tag.name, 'ko'))
  const userTags: string[] = []
  for (const rt of sortedTags) {
    const nameSlug = slugTag(rt.tag.name)
    if (!nameSlug) continue
    const nsSlug = rt.tag.namespace ? slugTag(rt.tag.namespace) : ''
    userTags.push(nsSlug ? `${nsSlug}/${nameSlug}` : nameSlug)
  }

  // task-015 REV-015-2R M-3 — stale 판정은 **여기(래퍼)에서** 끝낸다. 순수 렌더러에 DB 값
  // (`Transcript.contentVersion`)을 흘려보내 렌더러가 판정하게 만들면 렌더러 계약이 커지고
  // `noteBuilder.test.ts`의 스냅샷 호출부까지 전파된다 — AC-14에서 `selectLatestDoneAnalyses`를
  // 래퍼에 둔 것과 같은 이유다. `contentVersion`이 null(전사 없음)이면 비교 기준이 없어
  // 미표시(`isAnalysisStale`의 "판정 불가는 stale 아님" 규칙과 같다).
  const transcriptContentVersion = recording.transcript?.contentVersion ?? null

  const analysesInput: RecordingNoteAnalysisInput[] = renderedAnalyses.map((a) => ({
    templateName: a.template.name,
    templateCategory: a.template.category,
    resultJson: (a.resultJson ?? {}) as Record<string, unknown>,
    outputSchema: a.template.outputSchema as JsonSchemaNode,
    staleNotice:
      transcriptContentVersion != null && isAnalysisStale(a, transcriptContentVersion)
        ? { analysisVersion: analysisTranscriptVersion(a), currentVersion: transcriptContentVersion }
        : null,
  }))

  const templateCategories: string[] = []
  for (const a of analysesInput) {
    if (!templateCategories.includes(a.templateCategory)) templateCategories.push(a.templateCategory)
  }

  // 프론트매터 `updated`는 **실제로 렌더된** 분석 기준이어야 한다 — 노트에 더 이상 실리지
  // 않는 옛 분석의 시각을 남기면 "노트가 갱신된 시점"을 오도한다.
  const updatedAt = renderedAnalyses.reduce(
    (max, a) => (a.updatedAt.getTime() > max.getTime() ? a.updatedAt : max),
    renderedAnalyses[0].updatedAt,
  )

  const speakerDisplayNames = recording.speakers.map((s) => s.displayName ?? s.label)

  const segments: RecordingNoteSegmentInput[] | null = recording.transcript
    ? recording.transcript.segments.map((seg) => ({
        seq: seg.seq,
        startSec: seg.startSec,
        endSec: seg.endSec,
        text: seg.text,
        speakerLabel: seg.speaker ? seg.speaker.displayName ?? seg.speaker.label : null,
      }))
    : null

  const targetTagIds = new Set(recording.tags.map((rt) => rt.tagId))
  let relatedRecordings: RecordingNoteRelatedInput[] = []
  if (targetTagIds.size > 0) {
    const candidates = await prisma.recording.findMany({
      where: { userId, id: { not: recordingId }, tags: { some: { tagId: { in: [...targetTagIds] } } } },
      select: { id: true, title: true, createdAt: true, tags: { select: { tagId: true } } },
    })
    relatedRecordings = selectRelatedRecordings(
      recordingId,
      targetTagIds,
      candidates.map((c) => ({
        recordingId: c.id,
        title: c.title,
        createdAt: c.createdAt,
        tagIds: new Set(c.tags.map((t) => t.tagId)),
      })),
    )
  }

  const input: RecordingNoteInput = {
    recordingId: recording.id,
    title: recording.title,
    createdAt: recording.createdAt,
    updatedAt,
    durationSec: recording.durationSec,
    topic: recording.topic,
    purpose: recording.purpose,
    issues: recording.issues,
    speakerDisplayNames,
    templateCategories,
    analyses: analysesInput,
    segments,
    userTags,
    notebookId: recording.notebookId,
    notebookName: recording.notebook?.name ?? null,
    notebookFolderName,
    relatedRecordings,
  }

  const { relPath, content } = buildRecordingNote(input)
  const targetAbsPath = resolveVaultPath(userId, relPath)

  await cleanupStaleNoteFiles(userId, recording.id, targetAbsPath)
  await writeFileIfChanged(targetAbsPath, content)

  for (const tag of userTags) {
    const hubPath = resolveVaultPath(userId, '_Tags', `${tagHubBasename(tag)}.md`)
    await writeFileIfAbsent(hubPath, buildTagHubContent(tag))
  }

  // 새로 생성/갱신된 노트가 소속 노트북 MOC에 반영되도록 함께 재생성한다 — task 지시("노트북
  // 생성/이름변경 시 MOC 동기화")에는 명시되지 않았지만, MOC가 항상 최신 상태를 반영하려면
  // 이 시점에도 갱신이 필요하다는 것이 합리적 판단이라 developer가 추가했다(developer.md
  // "analyst 스펙에 없으면 developer가 합리적으로 정하고 기록"). mocBuilder는 전량
  // 재생성+고아 스윕이라 여기서 호출해도 안전(멱등)하다.
  await mocBuilder(userId).catch((e) => {
    console.error(`[vault/noteBuilder] mocBuilder 갱신 실패 user=${userId}`, e)
  })
}

/**
 * Recording 삭제 시 호출(task-015 IMP-001) — vault에 남아있는 해당 녹음의 파생 노트를
 * 제거하고, 그 노트를 목록에 걸고 있던 노트북 MOC를 재생성한다.
 * `removeKnowledgeNoteFile`과 동일하게 `cleanupStaleNoteFiles`를 "보존할 경로 없음"
 * 모드로 재사용한다.
 *
 * **락 범위**: 노트 스윕과 MOC 재생성을 `noteBuilder()`와 같은 `recording:${recordingId}`
 * 락 **하나** 안에서 처리한다 — 스윕만 잠그고 MOC 재생성을 밖에 두면 그 사이에 끼어든
 * `noteBuilder()`가 방금 지운 노트를 되살리고도 MOC에는 반영되지 않는 어긋난 상태가
 * 만들어진다. `mocBuilder()`는 내부적으로 `moc:${userId}`라는 **다른** 키를 잡으므로
 * 중첩 호출이지만 교착 없이 동작한다(같은 키 재진입만 교착이며, `moc:*`를 잡은 쪽이
 * `recording:*`를 기다리는 역방향 대기는 존재하지 않는다).
 *
 * `.base`(`_Collections/*.base`)는 재생성하지 않는다 — `baseBuilder`는 SmartCollection과
 * Tag만 조회하고 Recording을 전혀 참조하지 않으며, 생성되는 `.base` 파일도 녹음 목록을
 * 박아넣은 것이 아니라 Obsidian Bases가 열람 시점에 평가하는 **필터 질의**라서 녹음이
 * 하나 사라져도 내용이 달라지지 않는다(baseBuilder.ts `baseBuilderUnlocked` 실측).
 */
export async function removeRecordingNoteFile(recordingId: string, userId: string): Promise<void> {
  return withUserLock(`recording:${recordingId}`, async () => {
    await cleanupStaleNoteFiles(userId, recordingId, '')
    await mocBuilder(userId)
  })
}
