/**
 * `analysisDoc.ts` 단위테스트 — task-042 §4-7.
 *
 * 이 스위트의 **핵심은 ②(골든 회귀)**다. task-042 는 화면과 내보내기 파일이 같은 구조 규칙을
 * 쓰도록 `jsonToMarkdown`을 `buildAnalysisDoc`+`docToMarkdown`으로 쪼갠 리팩터이고, 그
 * 대가로 **내보내기 파일 출력이 바이트 단위로 불변**이어야 한다. `analysisDocGolden.ts`는
 * 리팩터 **전** 코드(`jsonToMarkdown`)로 뽑은 문자열이라, 이 비교가 통과한다는 것이
 * 출력 불변의 증거가 된다. 골든을 사후에 새 코드로 다시 뽑으면 증명력이 0이 된다.
 *
 * **task-042 2차(사용자 승인)에서 골든을 한 번 갱신했다** — object 배열 항목 heading 을
 * `depth+3` → `depth+2` 로 내린 변경 때문이다. 갱신 전/후 diff 는 268줄 중 **16줄, 전부
 * `#### #N` → `### #N`** 이었고 그 외에는 한 줄도 바뀌지 않았다. 이 스위트가 지금 지키는
 * 불변식은 "출력이 영원히 같다"가 아니라 **"승인되지 않은 출력 변화가 없다"** 이다.
 */
import { buildAnalysisDoc, docToMarkdown, humanizeKey, scalarToDocValue } from '../analysisDoc'
import { MARKDOWN_GOLDEN } from './analysisDocGolden'
import {
  TEMPLATE_FIXTURES,
  FIX_MEETING,
  FIX_LECTURE,
  FIX_EDGE_EMPTY,
  FIX_EDGE_DEEP,
  FIX_EDGE_MARKUP,
} from './analysisDocFixtures'

const ALL_FIXTURES: Record<string, unknown> = {
  ...TEMPLATE_FIXTURES,
  edgeEmpty: FIX_EDGE_EMPTY,
  edgeDeep: FIX_EDGE_DEEP,
  edgeMarkup: FIX_EDGE_MARKUP,
}

describe('골든 회귀 — 리팩터 전 jsonToMarkdown 출력과 바이트 단위로 같다', () => {
  test.each(Object.keys(ALL_FIXTURES))('%s', (key) => {
    expect(docToMarkdown(buildAnalysisDoc(ALL_FIXTURES[key]))).toBe(MARKDOWN_GOLDEN[key])
  })

  test('골든이 픽스처 전부를 덮는다(누락된 키가 있으면 위 each가 조용히 통과할 수 있다)', () => {
    expect(Object.keys(MARKDOWN_GOLDEN).sort()).toEqual(Object.keys(ALL_FIXTURES).sort())
    for (const v of Object.values(MARKDOWN_GOLDEN)) expect(typeof v).toBe('string')
  })
})

describe('buildAnalysisDoc — 시스템 템플릿 6종의 노드 종류·레벨', () => {
  test('회의록: 스칼라는 field, string 배열은 heading(L2)+bullets, object 배열은 heading(L2)+항목 heading(L3)', () => {
    const nodes = buildAnalysisDoc(FIX_MEETING)

    expect(nodes[0]).toEqual({ kind: 'field', label: 'Summary', value: expect.any(String) })

    const participants = nodes.findIndex((n) => n.kind === 'heading' && n.text === 'Participants')
    expect(nodes[participants]).toMatchObject({ kind: 'heading', level: 2 })
    expect(nodes[participants + 1]).toEqual({ kind: 'bullets', items: ['김팀장', '박대리'] })

    const actionItems = nodes.findIndex((n) => n.kind === 'heading' && n.text === 'Action Items')
    expect(nodes[actionItems]).toMatchObject({ kind: 'heading', level: 2 })
    // task-042 2차: 항목 heading 은 depth+2 라 컨테이너(L2) 바로 아래 L3 다.
    expect(nodes[actionItems + 1]).toEqual({ kind: 'heading', level: 3, text: '#1' })
    // null 허용 필드는 값이 아니라 null 로 담긴다(표기는 렌더러가 정한다).
    expect(nodes).toContainEqual({ kind: 'field', label: 'Due Date', value: null })
  })

  test('강의노트: 깊이 4(object 배열 안의 string 배열)도 노드 다섯 종류로 표현된다', () => {
    const nodes = buildAnalysisDoc(FIX_LECTURE)
    const outline = nodes.findIndex((n) => n.kind === 'heading' && n.text === 'Outline')
    expect(nodes[outline]).toMatchObject({ kind: 'heading', level: 2 })
    // task-042 2차: 항목(#1)=L3 < 그 항목의 하위 키(Points)=L4 로 한 단계 벌어진다.
    expect(nodes[outline + 1]).toEqual({ kind: 'heading', level: 3, text: '#1' })
    expect(nodes[outline + 2]).toEqual({ kind: 'field', label: 'Heading', value: '제네릭의 정의' })
    expect(nodes[outline + 3]).toEqual({ kind: 'heading', level: 4, text: 'Points' })
    expect(nodes[outline + 4]).toMatchObject({ kind: 'bullets' })
    // 빈 배열(references: [])은 empty 노드다.
    const references = nodes.findIndex((n) => n.kind === 'heading' && n.text === 'References')
    expect(nodes[references + 1]).toEqual({ kind: 'empty' })
  })

  test('6종 전부 DocNode 다섯 종류 밖의 형태를 만들지 않는다', () => {
    const allowed = new Set(['heading', 'field', 'bullets', 'paragraph', 'empty'])
    for (const [name, fixture] of Object.entries(TEMPLATE_FIXTURES)) {
      const nodes = buildAnalysisDoc(fixture)
      expect(nodes.length).toBeGreaterThan(0)
      for (const node of nodes) {
        expect(`${name}:${node.kind}`).toBe(`${name}:${allowed.has(node.kind) ? node.kind : 'INVALID'}`)
        if (node.kind === 'heading') {
          expect(node.level).toBeGreaterThanOrEqual(2)
          expect(node.level).toBeLessThanOrEqual(6)
        }
      }
    }
  })
})

describe('엣지케이스', () => {
  test('빈 배열·빈 객체는 heading + empty, null·빈 문자열은 value null 인 field', () => {
    const nodes = buildAnalysisDoc(FIX_EDGE_EMPTY)
    expect(nodes[0]).toEqual({ kind: 'heading', level: 2, text: 'Empty Array' })
    expect(nodes[1]).toEqual({ kind: 'empty' })
    expect(nodes[2]).toEqual({ kind: 'heading', level: 2, text: 'Empty Object' })
    expect(nodes[3]).toEqual({ kind: 'empty' })
    expect(nodes).toContainEqual({ kind: 'field', label: 'Null Value', value: null })
    expect(nodes).toContainEqual({ kind: 'field', label: 'Empty String', value: null })
  })

  test('boolean 은 예/아니오, 0 은 "0"(빈 값으로 취급하지 않는다)', () => {
    const nodes = buildAnalysisDoc(FIX_EDGE_EMPTY)
    expect(nodes).toContainEqual({ kind: 'field', label: 'Bool True', value: '예' })
    expect(nodes).toContainEqual({ kind: 'field', label: 'Bool False', value: '아니오' })
    expect(nodes).toContainEqual({ kind: 'field', label: 'Zero', value: '0' })
  })

  test('깊이 8 중첩은 heading level 6 에서 캡된다(Markdown 한계를 그대로 공유)', () => {
    const nodes = buildAnalysisDoc(FIX_EDGE_DEEP)
    const levels = nodes.filter((n) => n.kind === 'heading').map((n) => (n as { level: number }).level)
    expect(levels).toEqual([2, 3, 4, 5, 6, 6, 6])
    expect(nodes[nodes.length - 1]).toEqual({ kind: 'field', label: 'L8', value: '바닥' })
  })

  test('값 안의 마크업·마크다운은 해석되지 않고 문자열 그대로 담긴다', () => {
    const nodes = buildAnalysisDoc(FIX_EDGE_MARKUP)
    expect(nodes[0]).toEqual({ kind: 'field', label: 'Summary', value: '<img src=x onerror="alert(1)">' })
    expect(nodes).toContainEqual({
      kind: 'bullets',
      items: ['**굵게**', '# 제목처럼 보이는 값', '[링크](javascript:alert(1))'],
    })
  })

  test('최상위가 스칼라·null·빈 배열인 경우', () => {
    expect(buildAnalysisDoc('한 줄 결과')).toEqual([{ kind: 'paragraph', text: '한 줄 결과' }])
    expect(buildAnalysisDoc(true)).toEqual([{ kind: 'paragraph', text: '예' }])
    expect(buildAnalysisDoc(null)).toEqual([{ kind: 'empty' }])
    expect(buildAnalysisDoc('')).toEqual([{ kind: 'empty' }])
    expect(buildAnalysisDoc([])).toEqual([{ kind: 'empty' }])
    expect(buildAnalysisDoc({})).toEqual([{ kind: 'empty' }])
  })

  test('최상위 object 배열은 heading level 2 에서 시작한다(task-042 2차: depth+2)', () => {
    const nodes = buildAnalysisDoc([{ a: 1 }, { a: 2 }])
    expect(nodes[0]).toEqual({ kind: 'heading', level: 2, text: '#1' })
    expect(nodes[2]).toEqual({ kind: 'heading', level: 2, text: '#2' })
  })

  test('스칼라 배열 안의 null 항목도 "없음" 상태로 담긴다', () => {
    expect(buildAnalysisDoc({ xs: ['a', null, ''] })[1]).toEqual({
      kind: 'bullets',
      items: ['a', null, null],
    })
  })
})

describe('humanizeKey / scalarToDocValue (이동된 헬퍼)', () => {
  test('camelCase·snake_case 를 라벨로 바꾸고, 빈 키는 원문 폴백', () => {
    // camelCase 경계는 공백만 넣고 대문자는 그대로 둔다 — `actionItems` → `Action Items`
    // (task-042 §2 가 예시로 적은 "Action items" 는 기존 구현의 실제 동작과 다르다.
    //  이 라운드는 동작을 바꾸지 않으므로 실제 동작을 고정한다 — 골든도 `## Action Items` 다).
    expect(humanizeKey('actionItems')).toBe('Action Items')
    expect(humanizeKey('due_date')).toBe('Due date')
    expect(humanizeKey('')).toBe('')
    expect(humanizeKey('@@')).toBe('@@')
  })

  test('"없음"은 마크다운 표기가 아니라 null 로 돌려준다(렌더러가 표기를 정한다)', () => {
    expect(scalarToDocValue(null)).toBeNull()
    expect(scalarToDocValue(undefined)).toBeNull()
    expect(scalarToDocValue('')).toBeNull()
    expect(scalarToDocValue(false)).toBe('아니오')
    expect(scalarToDocValue(0)).toBe('0')
  })
})

describe('docToMarkdown', () => {
  test('노드 사이는 빈 줄, bullets 내부만 줄바꿈이다', () => {
    expect(
      docToMarkdown([
        { kind: 'heading', level: 2, text: 'T' },
        { kind: 'bullets', items: ['a', null] },
        { kind: 'field', label: 'L', value: null },
        { kind: 'empty' },
      ]),
    ).toBe('## T\n\n- a\n- _(없음)_\n\n- **L**: _(없음)_\n\n_(없음)_')
  })
})
