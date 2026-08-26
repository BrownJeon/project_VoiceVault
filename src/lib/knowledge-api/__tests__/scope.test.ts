/**
 * task-007 "scope 매칭 함수(와일드카드·prefix·정확매치 전부)" 단위 테스트 — home-m4-api
 * `collection_in_scope()` 사상을 그대로 옮긴 `scopeAllows()` + 이 프로젝트 고유의
 * notebook/tag 합성 판정(`notebookInScope`/`tagsInScope`/`itemInScope`)을 검증한다.
 * 전부 순수 함수라 DB/AI mock이 필요 없다.
 */
import { scopeAllows, scopeAllowsAll, filterByScope, notebookInScope, tagsInScope, itemInScope } from '../scope'

describe('scopeAllows — home-m4-api collection_in_scope() 사상(*, prefix.*, 정확매치)', () => {
  test('"*"는 어떤 값도 허용', () => {
    expect(scopeAllows('anything', ['*'])).toBe(true)
    expect(scopeAllows('notebook-123', ['*'])).toBe(true)
  })

  test('"prefix.*"는 prefix로 시작하는 값만 허용(마지막 * 만 제거, "." 유지)', () => {
    expect(scopeAllows('project.bjj', ['project.*'])).toBe(true)
    expect(scopeAllows('project.tradinginvest', ['project.*'])).toBe(true)
    expect(scopeAllows('projectx', ['project.*'])).toBe(false) // "." 없이 이어붙은 값은 불일치
    expect(scopeAllows('other.tag', ['project.*'])).toBe(false)
  })

  test('정확매치 — scope 문자열과 완전히 같을 때만 허용', () => {
    expect(scopeAllows('signals.tradinginvest', ['signals.tradinginvest'])).toBe(true)
    expect(scopeAllows('signals.tradinginvest2', ['signals.tradinginvest'])).toBe(false)
  })

  test('여러 scope 항목 중 하나라도 매치하면 허용', () => {
    expect(scopeAllows('project.bjj', ['news.*', 'project.bjj', 'other.*'])).toBe(true)
  })

  test('매치하는 항목이 없으면 거부', () => {
    expect(scopeAllows('project.bjj', ['news.*', 'signals.exact'])).toBe(false)
  })

  test('null/undefined/빈 배열 = 무제한(전체 허용) — home-m4-api 하위호환 컨벤션과 동일', () => {
    expect(scopeAllows('anything', null)).toBe(true)
    expect(scopeAllows('anything', undefined)).toBe(true)
    expect(scopeAllows('anything', [])).toBe(true)
  })

  test('빈 문자열 값도 정확매치 규칙을 그대로 따른다(빈 scope 배열이 아닌 한)', () => {
    expect(scopeAllows('', ['exact-only'])).toBe(false)
    expect(scopeAllows('', ['*'])).toBe(true)
  })
})

describe('scopeAllowsAll / filterByScope', () => {
  test('scopeAllowsAll — 전부 통과해야 true, 하나라도 실패하면 false', () => {
    expect(scopeAllowsAll(['a', 'b'], ['a', 'b', 'c'])).toBe(true)
    expect(scopeAllowsAll(['a', 'x'], ['a', 'b', 'c'])).toBe(false)
    expect(scopeAllowsAll([], ['a'])).toBe(true) // 빈 배열은 자명하게 전부 통과
  })

  test('filterByScope — 통과하는 값만 순서 보존해 남긴다', () => {
    expect(filterByScope(['a', 'x', 'b'], ['a', 'b'])).toEqual(['a', 'b'])
    expect(filterByScope(['a', 'b'], null)).toEqual(['a', 'b']) // 무제한
  })
})

describe('notebookInScope — default-deny: scope가 제한돼 있는데 notebookId가 없으면 제외', () => {
  test('scope 무제한이면 notebookId가 null이어도 통과', () => {
    expect(notebookInScope(null, null)).toBe(true)
    expect(notebookInScope(null, [])).toBe(true)
  })

  test('scope 무제한이면 임의의 notebookId도 통과', () => {
    expect(notebookInScope('nb-1', null)).toBe(true)
  })

  test('scope가 제한돼 있고 notebookId가 목록에 있으면 통과', () => {
    expect(notebookInScope('nb-1', ['nb-1', 'nb-2'])).toBe(true)
  })

  test('scope가 제한돼 있고 notebookId가 목록에 없으면 거부', () => {
    expect(notebookInScope('nb-3', ['nb-1', 'nb-2'])).toBe(false)
  })

  test('scope가 제한돼 있는데 notebookId가 null이면 거부(default-deny, home-m4-api와의 의도적 차이)', () => {
    expect(notebookInScope(null, ['nb-1'])).toBe(false)
  })
})

describe('tagsInScope — default-deny: scope가 제한돼 있는데 태그가 하나도 없으면 제외', () => {
  test('scope 무제한이면 태그가 없어도 통과', () => {
    expect(tagsInScope([], null)).toBe(true)
  })

  test('scope가 제한돼 있으면 태그 중 최소 1개만 매치해도 통과', () => {
    expect(tagsInScope(['unrelated', 'project.bjj'], ['project.*'])).toBe(true)
  })

  test('scope가 제한돼 있는데 매치하는 태그가 하나도 없으면 거부', () => {
    expect(tagsInScope(['unrelated'], ['project.*'])).toBe(false)
  })

  test('scope가 제한돼 있는데 태그가 아예 없으면 거부', () => {
    expect(tagsInScope([], ['project.*'])).toBe(false)
  })
})

describe('itemInScope — notebook AND tag 합성 판정(search/publish 공통 최종 게이트)', () => {
  const key = { allowedNotebookIds: ['nb-1'], allowedTags: ['project.*'] }

  test('notebook·tag 둘 다 통과해야 true', () => {
    expect(itemInScope({ notebookId: 'nb-1', tagNames: ['project.bjj'] }, key)).toBe(true)
  })

  test('notebook만 밖이면 false', () => {
    expect(itemInScope({ notebookId: 'nb-2', tagNames: ['project.bjj'] }, key)).toBe(false)
  })

  test('tag만 밖이면 false', () => {
    expect(itemInScope({ notebookId: 'nb-1', tagNames: ['unrelated'] }, key)).toBe(false)
  })

  test('두 차원 모두 무제한이면 어떤 항목도 통과', () => {
    const unrestricted = { allowedNotebookIds: null, allowedTags: null }
    expect(itemInScope({ notebookId: null, tagNames: [] }, unrestricted)).toBe(true)
  })
})
