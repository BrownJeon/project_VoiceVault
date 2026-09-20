/**
 * `Analysis.resultJson` → **문서 중간 표현(DocNode)** — task-042 §4-4.
 *
 * 왜 중간 표현이 필요한가: 같은 분석 결과를 (a) 내보내기 Markdown 파일과 (b) 화면
 * (`AnalysisDocView.tsx`) 양쪽에서 보여주는데, "어떤 키가 heading 이 되고 어떤 배열이
 * bullet 이 되고 빈 값이 무엇으로 보이는가" 하는 **구조 규칙을 두 벌 갖게 되면** 둘이
 * 조용히 갈라진다. 규칙은 이 파일의 `buildAnalysisDoc` **한 곳에만** 두고,
 * `docToMarkdown`(파일)과 `AnalysisDocView`(화면)는 DocNode 를 그리기만 한다.
 *
 * 이 파일의 재귀는 기존 `analysisExport.ts`의 비공개 `jsonToMarkdown`을 옮긴 것이다.
 * 1차(리팩터)에서는 구조 규칙 변경이 0건이었고, 내보내기 파일 출력이 바이트 단위로
 * 불변임을 `__tests__/analysisDocGolden.ts`(리팩터 **전** 코드로 뽑은 골든)로 증명했다.
 * **task-042 2차에서 object 배열 항목 heading 레벨만 `depth+3` → `depth+2` 로 의도적으로
 * 바꿨다**(아래 `buildNodes` 주석에 근거). 골든은 그 한 가지 — `#` 개수 — 만 달라졌고,
 * 본문 텍스트·bullet·`_(없음)_`·키 라벨은 한 글자도 바뀌지 않았음을 diff 로 확인했다.
 *
 * 순수 함수만 둔다 — DB·React 의존 없음.
 */

export type DocNode =
  /** `## 제목` — level 2~6. */
  | { kind: 'heading'; level: number; text: string }
  /** `- **Label**: value` — `value: null`이면 "없음"(직렬화기는 `_(없음)_`, 뷰는 `(없음)`). */
  | { kind: 'field'; label: string; value: string | null }
  /** `- item` × n — 전부 스칼라인 배열. 항목도 null이면 "없음"이다. */
  | { kind: 'bullets'; items: (string | null)[] }
  /** 최상위가 스칼라일 때의 방어 경로. */
  | { kind: 'paragraph'; text: string }
  /** null·undefined·빈 문자열·빈 배열·빈 객체. */
  | { kind: 'empty' }

/** camelCase/snake_case 키 → 사람이 읽기 좋은 라벨. (`analysisExport.ts`에서 이동) */
export function humanizeKey(key: string): string {
  const spaced = key.replace(/([a-z0-9])([A-Z])/g, '$1 $2').replace(/_/g, ' ').trim()
  if (spaced.length === 0) return key
  return spaced.charAt(0).toUpperCase() + spaced.slice(1)
}

/**
 * 스칼라 → 표시 문자열. "없음"은 **표기가 아니라 상태**이므로 `null`로 돌려주고, 그것을
 * `_(없음)_`(Markdown) / `(없음)`(화면) 중 무엇으로 그릴지는 각 렌더러가 정한다 — 기존
 * `scalarToText`가 `_(없음)_` 마크다운 표기를 값에 박아 넣던 자리다.
 */
export function scalarToDocValue(value: unknown): string | null {
  if (value === null || value === undefined || value === '') return null
  if (typeof value === 'boolean') return value ? '예' : '아니오'
  return String(value)
}

/** Markdown heading 은 6단계가 끝이다 — 그보다 깊은 중첩은 같은 레벨로 평탄해진다. */
const MAX_HEADING_LEVEL = 6

/** `_(없음)_` 는 Markdown 표기라 이 파일이 아니라 `docToMarkdown`만 안다. */
const MARKDOWN_EMPTY = '_(없음)_'

function buildNodes(value: unknown, depth: number): DocNode[] {
  if (value === null || value === undefined) return [{ kind: 'empty' }]

  if (Array.isArray(value)) {
    if (value.length === 0) return [{ kind: 'empty' }]
    const allScalar = value.every((v) => v === null || typeof v !== 'object')
    if (allScalar) {
      return [{ kind: 'bullets', items: value.map(scalarToDocValue) }]
    }
    // `depth + 2` — object 배열의 **항목 번호**(`#1`) 레벨. task-042 2차(2026-09-20)에
    // `depth + 3` 에서 한 단계 올렸다. 왜: 항목은 depth 로 들어가고 그 안의 키는
    // `depth + 1` 에서 `+2` 를 받아 결국 **둘 다 같은 레벨**이 됐다(강의노트 `outline`에서
    // `#### #1` 과 그 항목의 하위 키 `#### Points` 가 형제로 보였다). 여기를 `+2` 로 두면
    // 항목(depth+2) < 항목의 키(depth+3) 로 한 단계 벌어져 포함 관계가 제목 레벨에 드러난다.
    // 이 값은 내보내기 Markdown 파일의 `#` 개수도 함께 정한다 — 바꾸면 골든이 바뀐다.
    const level = Math.min(depth + 2, MAX_HEADING_LEVEL)
    return value.flatMap((v, i) => [
      { kind: 'heading', level, text: `#${i + 1}` } as DocNode,
      ...buildNodes(v, depth + 1),
    ])
  }

  if (typeof value === 'object') {
    const entries = Object.entries(value as Record<string, unknown>)
    if (entries.length === 0) return [{ kind: 'empty' }]
    const level = Math.min(depth + 2, MAX_HEADING_LEVEL)
    return entries.flatMap(([k, v]) => {
      const label = humanizeKey(k)
      if (v !== null && typeof v === 'object') {
        return [{ kind: 'heading', level, text: label } as DocNode, ...buildNodes(v, depth + 1)]
      }
      return [{ kind: 'field', label, value: scalarToDocValue(v) } as DocNode]
    })
  }

  const text = scalarToDocValue(value)
  return text === null ? [{ kind: 'empty' }] : [{ kind: 'paragraph', text }]
}

/**
 * `resultJson` → 평탄한 DocNode 리스트. 트리가 아닌 이유: Markdown 자체가 평탄하고
 * (계층은 heading 레벨로만 표현된다) DocNode 가 트리면 직렬화기가 규칙을 다시 갖게 된다.
 */
export function buildAnalysisDoc(value: unknown): DocNode[] {
  return buildNodes(value, 0)
}

/** DocNode 리스트 → Markdown 문자열. 판단하지 않고 그리기만 한다. */
export function docToMarkdown(nodes: DocNode[]): string {
  return nodes
    .map((node) => {
      switch (node.kind) {
        case 'heading':
          return `${'#'.repeat(node.level)} ${node.text}`
        case 'field':
          return `- **${node.label}**: ${node.value ?? MARKDOWN_EMPTY}`
        case 'bullets':
          return node.items.map((item) => `- ${item ?? MARKDOWN_EMPTY}`).join('\n')
        case 'paragraph':
          return node.text
        case 'empty':
          return MARKDOWN_EMPTY
      }
    })
    .join('\n\n')
}
