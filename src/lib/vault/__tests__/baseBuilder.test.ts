/**
 * `buildBaseContent` 순수 렌더러 단위 테스트 — task-005 analyst 산출물6 "완전 예시"를
 * 바이트 단위로 비교한다. 완전 예시의 filterJson은 `{"tags":["<'제품' Tag.id>"],
 * "tagsMode":"ANY","notebookId":"nbmock0001","dateFrom":"2026-08-01","dateTo":"2026-08-31"}`,
 * 컬렉션명 "8월 제품 관련" — `tagmockprd01`(namespace:"domain", name:"제품")이
 * `domain/제품`으로 해석되는 것까지가 검증 대상(analyst 산출물7 "baseBuilder 기대 산출").
 */
import { buildBaseContent, type BaseFilterInput } from '../baseBuilder'

describe('buildBaseContent — analyst 산출물6 "완전 예시"', () => {
  test('단일 태그(ANY) + notebookId + dateFrom/dateTo', () => {
    const filter: BaseFilterInput = {
      tags: ['tagmockprd01'],
      tagsMode: 'ANY',
      notebookId: 'nbmock0001',
      dateFrom: '2026-08-01',
      dateTo: '2026-08-31',
    }
    const resolvedTagStrings = ['domain/제품'] // tagmockprd01 → slugTag(domain)/slugTag(제품)

    const content = buildBaseContent('8월 제품 관련', filter, resolvedTagStrings)

    expect(content).toBe(
      `filters:
  and:
    - file.hasTag("type/recording")
    - file.hasTag("domain/제품")
    - 'note.notebookId == "nbmock0001"'
    - 'note.created >= date("2026-08-01")'
    - 'note.created < date("2026-09-01")'
properties:
  note.created:
    displayName: 생성일
  note.templates:
    displayName: 템플릿
  note.speakers:
    displayName: 화자
views:
  - type: table
    name: "8월 제품 관련"
    order:
      - file.name
      - note.created
      - note.templates
      - note.speakers
`,
    )
  })

  test('조건이 없으면(빈 filterJson) type/recording 한 줄만 남는다', () => {
    const content = buildBaseContent('전체', {}, [])
    expect(content).toContain('    - file.hasTag("type/recording")\n')
    expect(content).not.toContain('note.notebookId')
    expect(content).not.toContain('date(')
  })

  test('삭제된 tagId로 resolvedTagStrings가 비면(전부 생략) or: 절 자체가 생략된다("빈 or: 금지")', () => {
    const content = buildBaseContent('전체', { tags: ['deleted-tag-id'], tagsMode: 'ANY' }, [])
    expect(content).not.toContain('or:')
    expect(content).not.toContain('domain/')
  })

  test('ANY + 태그 2개 이상이면 or: 블록으로 중첩(analyst 산출물6 매핑표 — 미실증, docstring 참고)', () => {
    const content = buildBaseContent('전체', { tags: ['a', 'b'], tagsMode: 'ANY' }, ['개발', 'domain/제품'])
    expect(content).toContain(
      `    - or:
        - file.hasTag("개발")
        - file.hasTag("domain/제품")`,
    )
  })

  test('ALL + 태그 2개 이상이면 and: 목록에 개별 push(or: 없음)', () => {
    const content = buildBaseContent('전체', { tags: ['a', 'b'], tagsMode: 'ALL' }, ['개발', 'domain/제품'])
    expect(content).toContain('    - file.hasTag("개발")\n')
    expect(content).toContain('    - file.hasTag("domain/제품")\n')
    expect(content).not.toContain('or:')
  })

  test('category만 있으면 template/<category> 태그로 매핑', () => {
    const content = buildBaseContent('전체', { category: 'meeting' }, [])
    expect(content).toContain('    - file.hasTag("template/meeting")\n')
  })

  test('speakerName은 .contains()로 매핑', () => {
    const content = buildBaseContent('전체', { speakerName: '김부장' }, [])
    expect(content).toContain(`    - 'note.speakers.contains("김부장")'\n`)
  })
})
