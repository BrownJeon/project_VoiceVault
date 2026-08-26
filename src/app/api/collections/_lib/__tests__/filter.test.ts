/**
 * task-004 QA 검증 — Reviewer high_risk_areas #2 회귀 테스트
 * ("buildRecordingWhere — 신규 filterJson 키 추가 시 userId AND 조건이 항상 배열 첫
 *  요소로 유지되는지").
 *
 * `buildRecordingWhere`는 DB 접근 없는 순수 함수 — 반환된 where 절 객체를 직접 검사해
 * 어떤 filterJson 조합에서도 `AND` 배열의 첫 요소가 항상 `{ userId }`로 고정돼 있는지
 * 확인한다. IDOR 방어의 구조적 근거가 되는 지점이라 회귀 테스트로 고정해둔다.
 */
import { buildRecordingWhere, validateFilterJson, type SmartCollectionFilter } from '../filter'

const USER_ID = 'user-abc-123'

describe('buildRecordingWhere — userId AND 항상 포함(IDOR 방어 구조)', () => {
  test('빈 필터({})여도 AND 첫 요소는 { userId }다', () => {
    const where = buildRecordingWhere(USER_ID, {})
    expect(where.AND).toBeDefined()
    const and = where.AND as unknown[]
    expect(and[0]).toEqual({ userId: USER_ID })
  })

  test('모든 필터 키를 동시에 채워도 AND 첫 요소는 여전히 { userId }다', () => {
    const filter: SmartCollectionFilter = {
      tags: ['t1', 't2'],
      tagsMode: 'ALL',
      category: 'meeting',
      notebookId: 'nb1',
      dateFrom: '2026-08-01',
      dateTo: '2026-08-31',
      speakerName: '김부장',
    }
    const where = buildRecordingWhere(USER_ID, filter)
    const and = where.AND as unknown[]
    expect(and[0]).toEqual({ userId: USER_ID })
    // userId 조건이 다른 조건에 덮어써지거나 제거되지 않고 정확히 1번만 존재하는지도 확인.
    const userIdConditions = and.filter((c) => JSON.stringify(c).includes('"userId"'))
    expect(userIdConditions).toHaveLength(1)
  })

  test('tagsMode=ALL이면 tags 배열 원소마다 개별 AND 조건이 추가되지만 userId는 여전히 첫 요소', () => {
    const where = buildRecordingWhere(USER_ID, { tags: ['t1', 't2', 't3'], tagsMode: 'ALL' })
    const and = where.AND as unknown[]
    expect(and[0]).toEqual({ userId: USER_ID })
    // t1/t2/t3 각각 별도 조건 + userId 1개 = 4개
    expect(and).toHaveLength(4)
  })

  test('tagsMode=ANY(기본)이면 tags는 단일 in 조건 — userId 포함 총 2개', () => {
    const where = buildRecordingWhere(USER_ID, { tags: ['t1', 't2'] })
    const and = where.AND as unknown[]
    expect(and[0]).toEqual({ userId: USER_ID })
    expect(and).toHaveLength(2)
  })

  test('악의적으로 filterJson에 userId를 직접 넣으려 해도(ajv additionalProperties:false로 원천 차단되지만) buildRecordingWhere 자체도 인자로 받은 userId만 신뢰한다', () => {
    // validateFilterJson이 스키마 밖 키를 거부하는지 별도 확인(아래 describe) — 여기서는
    // buildRecordingWhere가 SmartCollectionFilter 타입 밖의 값을 신경쓰지 않고 항상
    // 함수 인자 userId만 사용함을 확인(타입상 filter에 userId 필드 자체가 없음).
    const where = buildRecordingWhere(USER_ID, { category: 'meeting' } as SmartCollectionFilter)
    const and = where.AND as unknown[]
    expect(and[0]).toEqual({ userId: USER_ID })
  })
})

describe('validateFilterJson — additionalProperties:false로 알 수 없는 키 거부', () => {
  test('userId 같은 스키마 밖 키를 필터에 넣으면 저장 자체가 거부된다', () => {
    const result = validateFilterJson({ category: 'meeting', userId: 'other-user' })
    expect(result.ok).toBe(false)
  })

  test('정상 필터는 통과한다', () => {
    const result = validateFilterJson({ category: 'meeting', tags: ['t1'] })
    expect(result.ok).toBe(true)
  })

  test('dateFrom > dateTo는 거부된다', () => {
    const result = validateFilterJson({ dateFrom: '2026-08-31', dateTo: '2026-08-01' })
    expect(result.ok).toBe(false)
  })

  test('빈 문자열/빈 배열 값은 sanitize로 제거되고 {}(전체 조회)로 통과한다', () => {
    const result = validateFilterJson({ category: '', tags: [], notebookId: null })
    expect(result.ok).toBe(true)
    if (result.ok) expect(result.filter).toEqual({})
  })
})
