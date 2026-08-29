/**
 * Recording 분석 결과 Export — task-009 "Markdown/JSON export(Recording 분석 결과를
 * 파일로 내보내기 — 다운로드)". 순수 함수만 모아둔다(DB 접근 없음, 단위 테스트가 이
 * 함수들의 반환 문자열/객체를 직접 검증) — DB 조회는 호출부(`api/recordings/[id]/export`)가
 * 담당한다.
 *
 * `Analysis.resultJson`은 템플릿마다 구조가 다르므로(analyst가 설계한 outputSchema에 따라
 * 임의 깊이의 object/array), 스키마 정보 없이도 항상 읽을 수 있는 **범용 JSON→Markdown
 * 변환**을 쓴다(필드 라벨을 outputSchema의 description으로 예쁘게 바꾸는 것은 이번 범위
 * 밖 — Reviewer 확인 필요 항목).
 */

function pad2(n: number): string {
  return String(n).padStart(2, '0')
}

/** `promptBuilder.formatKst`와 동일한 KST 변환(순환 의존을 피하려고 인라인으로 둔다 —
 *  `share/formatter.ts`와 동일한 관례). */
function formatKst(date: Date): string {
  const kst = new Date(date.getTime() + 9 * 60 * 60 * 1000)
  return `${kst.getUTCFullYear()}-${pad2(kst.getUTCMonth() + 1)}-${pad2(kst.getUTCDate())} ${pad2(kst.getUTCHours())}:${pad2(kst.getUTCMinutes())}`
}

/** camelCase/snake_case 키 → 사람이 읽기 좋은 라벨. */
function humanizeKey(key: string): string {
  const spaced = key.replace(/([a-z0-9])([A-Z])/g, '$1 $2').replace(/_/g, ' ').trim()
  if (spaced.length === 0) return key
  return spaced.charAt(0).toUpperCase() + spaced.slice(1)
}

function scalarToText(value: unknown): string {
  if (value === null || value === undefined || value === '') return '_(없음)_'
  if (typeof value === 'boolean') return value ? '예' : '아니오'
  return String(value)
}

const MAX_HEADING_LEVEL = 6

/** `resultJson`을 재귀적으로 Markdown으로 변환한다. object는 하위 heading, array는 원시값
 *  목록이면 bullet list, object 배열이면 번호 매긴 하위 섹션으로 펼친다. */
function jsonToMarkdown(value: unknown, depth: number): string {
  if (value === null || value === undefined) return '_(없음)_'

  if (Array.isArray(value)) {
    if (value.length === 0) return '_(없음)_'
    const allScalar = value.every((v) => v === null || typeof v !== 'object')
    if (allScalar) {
      return value.map((v) => `- ${scalarToText(v)}`).join('\n')
    }
    const headingLevel = Math.min(depth + 3, MAX_HEADING_LEVEL)
    return value
      .map((v, i) => `${'#'.repeat(headingLevel)} #${i + 1}\n\n${jsonToMarkdown(v, depth + 1)}`)
      .join('\n\n')
  }

  if (typeof value === 'object') {
    const entries = Object.entries(value as Record<string, unknown>)
    if (entries.length === 0) return '_(없음)_'
    const headingLevel = Math.min(depth + 2, MAX_HEADING_LEVEL)
    return entries
      .map(([k, v]) => {
        const label = humanizeKey(k)
        if (v !== null && typeof v === 'object') {
          return `${'#'.repeat(headingLevel)} ${label}\n\n${jsonToMarkdown(v, depth + 1)}`
        }
        return `- **${label}**: ${scalarToText(v)}`
      })
      .join('\n\n')
  }

  return scalarToText(value)
}

export interface ExportRecordingMeta {
  title: string
  createdAt: Date
  topic: string | null
  purpose: string | null
  issues: string | null
}

export interface ExportAnalysisMeta {
  id: string
  templateName: string
  templateCategory: string
  createdAt: Date
  resultJson: unknown
}

/** Markdown 문서 전체(YAML frontmatter 없는 평문 Markdown — `noteBuilder.ts`의 Obsidian
 *  vault 노트와는 목적이 다르다: 이건 사용자가 그냥 다운로드해 아무 앱에서나 여는 파일). */
export function buildAnalysisMarkdown(recording: ExportRecordingMeta, analysis: ExportAnalysisMeta): string {
  const lines: string[] = [
    `# ${recording.title}`,
    '',
    `- 기록 시각: ${formatKst(recording.createdAt)}`,
    `- 분석 템플릿: ${analysis.templateName} (${analysis.templateCategory})`,
    `- 분석 시각: ${formatKst(analysis.createdAt)}`,
  ]
  if (recording.topic) lines.push(`- 주제: ${recording.topic}`)
  if (recording.purpose) lines.push(`- 목적: ${recording.purpose}`)
  if (recording.issues) lines.push(`- 사전 이슈: ${recording.issues}`)
  lines.push('', '## 분석 결과', '', jsonToMarkdown(analysis.resultJson, 0), '')
  return lines.join('\n')
}

export interface AnalysisExportJson {
  recording: {
    title: string
    createdAt: string
    topic: string | null
    purpose: string | null
    issues: string | null
  }
  analysis: {
    id: string
    templateName: string
    templateCategory: string
    createdAt: string
    resultJson: unknown
  }
  exportedAt: string
}

export function buildAnalysisJson(recording: ExportRecordingMeta, analysis: ExportAnalysisMeta): AnalysisExportJson {
  return {
    recording: {
      title: recording.title,
      createdAt: recording.createdAt.toISOString(),
      topic: recording.topic,
      purpose: recording.purpose,
      issues: recording.issues,
    },
    analysis: {
      id: analysis.id,
      templateName: analysis.templateName,
      templateCategory: analysis.templateCategory,
      createdAt: analysis.createdAt.toISOString(),
      resultJson: analysis.resultJson,
    },
    exportedAt: new Date().toISOString(),
  }
}

export interface ExportFilename {
  /** 구형 클라이언트용 ASCII-only 폴백(`Content-Disposition: ...; filename="..."`). */
  asciiFallback: string
  /** RFC 5987 `filename*=UTF-8''...` 값(한글 제목 그대로 표시). */
  utf8Encoded: string
}

const FILENAME_TITLE_MAX = 80

/** 제어문자(U+0000~U+001F, U+007F) + 헤더/경로에 위험한 문자(", /, \) 제거용 정규식.
 *  문자 코드로 조립한다 — 소스에 제어문자 리터럴이나 유니코드 이스케이프를 직접 쓰면
 *  편집 도구·diff에서 깨지기 쉽다(이 파일에서 실제로 한 번 겪은 문제). */
const CONTROL_AND_PATH_CHARS_RE = new RegExp(
  `[${Array.from({ length: 32 }, (_, i) => String.fromCharCode(i)).join('')}${String.fromCharCode(127)}"/\\\\]`,
  'g',
)

/** 다운로드 파일명 — Content-Disposition 헤더에 그대로 들어가므로 CR/LF·따옴표·경로
 *  구분자를 제거해 헤더 인젝션·경로 조작 여지를 없앤다(`mail/header-safe.ts`의
 *  `sanitizeHeaderText`와 같은 방어 원칙, 다만 이건 헤더가 아니라 파일명 문맥이라
 *  별도 함수로 둔다). */
export function buildExportFilename(recordingTitle: string, ext: 'md' | 'json' | 'zip'): ExportFilename {
  const cleaned = recordingTitle
    .replace(CONTROL_AND_PATH_CHARS_RE, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, FILENAME_TITLE_MAX)
  const safeTitle = cleaned || 'recording'

  const asciiOnly = safeTitle.replace(/[^\x20-\x7E]/g, '_').replace(/\s+/g, '_')
  const asciiFallback = `${asciiOnly || 'recording'}.${ext}`
  const utf8Encoded = `${encodeURIComponent(safeTitle)}.${ext}`

  return { asciiFallback, utf8Encoded }
}
