/**
 * task-004 QA 검증 — Reviewer high_risk_areas #1 회귀 테스트
 * ("검색어에 %, _, 따옴표류, SQL 예약어(+, -, *, " 등 FULLTEXT BOOLEAN 연산자) 포함 시
 *  정상 동작하는지 실행 기반으로 재확인 권장").
 *
 * `_lib/query.ts`는 DB 접근 없는 순수 함수이므로 실 DB 연결 없이도 이 전처리·이스케이프
 * 로직이 특수문자 입력에 대해 안전하게 동작하는지 직접 검증할 수 있다. route.ts는 이
 * 함수들의 반환값을 `$queryRaw` 태그드 템플릿(파라미터 바인딩)에만 넘기므로, 여기서
 * 검증하는 "연산자가 제거/이스케이프된 순수 문자열"이 곧 SQL 계층에서 안전함을 뜻한다.
 */
import { preprocessQuery, hasShortToken, escapeLikePattern, buildSnippet, FT_MIN_TOKEN_SIZE } from '../query'

describe('preprocessQuery — FULLTEXT BOOLEAN 연산자 제거', () => {
  test('+ - < > ( ) ~ * " @ 는 전부 제거되고 순수 토큰만 남는다', () => {
    const { tokens, booleanQuery } = preprocessQuery('+회의* -"메모" (킥오프) <중요> ~취소~ @태그')
    // 연산자 제거 후 토큰에 원본 연산자 문자가 하나도 남지 않아야 한다.
    for (const t of tokens) {
      expect(t).not.toMatch(/[+\-<>()~*"@]/)
    }
    // booleanQuery는 각 토큰을 +토큰* 로 감싼 형태여야 하고, 사용자가 넣은 연산자가
    // "그대로 살아남아 추가 연산자로 재해석"되는 경우가 없어야 한다(중첩 연산자 없음).
    expect(booleanQuery).not.toBeNull()
    expect(booleanQuery).not.toMatch(/\+\S*[+\-<>()~*"@]\S*\*/)
  })

  test('따옴표만 있는 입력("")은 연산자 제거 후 빈 토큰으로 걸러진다', () => {
    const { tokens, booleanQuery } = preprocessQuery('"" "" ""')
    expect(tokens).toEqual([])
    expect(booleanQuery).toBeNull()
  })

  test('SQL 예약어처럼 보이는 입력도 일반 텍스트 토큰으로만 처리된다(DROP TABLE 등)', () => {
    const { tokens, booleanQuery } = preprocessQuery('DROP TABLE Recording; --')
    // 세미콜론·대시는 preprocessQuery 책임 밖(자유 텍스트로 취급)이지만, 결과는 항상
    // `${booleanQuery}`로 파라미터 바인딩되므로 SQL 구조에 영향을 줄 수 없다(route.ts 확인).
    // 여기서는 "-"가 FULLTEXT 연산자로서는 제거됨만 확인.
    expect(booleanQuery).not.toBeNull()
    expect(tokens.join(' ')).not.toContain('--')
    expect(tokens).not.toContain('-')
  })

  test('정상적인 한글/영문 혼합 질의는 손실 없이 토큰화된다', () => {
    const { tokens, booleanQuery } = preprocessQuery('제품 로드맵 2026')
    expect(tokens).toEqual(['제품', '로드맵', '2026'])
    expect(booleanQuery).toBe('+제품* +로드맵* +2026*')
  })

  test('빈 문자열/공백만 입력하면 빈 결과', () => {
    expect(preprocessQuery('   ')).toEqual({ tokens: [], booleanQuery: null })
  })
})

describe('escapeLikePattern — LIKE 와일드카드 이스케이프', () => {
  test('%, _, \\ 가 전부 이스케이프된다', () => {
    expect(escapeLikePattern('50%_할인\\텍스트')).toBe('50\\%\\_할인\\\\텍스트')
  })

  test('% 만 있는 입력(전체 매치 시도)도 리터럴로 이스케이프된다', () => {
    // 이스케이프하지 않으면 '%%%' 는 LIKE에서 "아무 문자열"과 매치되어 사실상 전체 조회가
    // 되어버린다 — 이스케이프 후에는 리터럴 '%%%' 를 찾는 검색으로 안전하게 축소된다.
    expect(escapeLikePattern('%%%')).toBe('\\%\\%\\%')
  })

  test('_ 만 있는 입력(단일문자 와일드카드 남용)도 리터럴로 이스케이프된다', () => {
    expect(escapeLikePattern('___')).toBe('\\_\\_\\_')
  })

  test('이스케이프 문자 자체(\\)가 입력에 있어도 먼저 이스케이프되어 이중 해석되지 않는다', () => {
    // 순서가 틀리면(예: %,_ 먼저 이스케이프 후 \ 이스케이프) 결과가 오염될 수 있다 —
    // 구현이 \\ 를 가장 먼저 처리하는지 확인.
    expect(escapeLikePattern('\\%')).toBe('\\\\\\%')
  })

  test('일반 텍스트는 그대로 유지된다', () => {
    expect(escapeLikePattern('회의록 초안')).toBe('회의록 초안')
  })
})

describe('hasShortToken — min_token_size 미만 토큰 감지', () => {
  test(`길이가 FT_MIN_TOKEN_SIZE(${FT_MIN_TOKEN_SIZE}) 미만인 토큰이 있으면 true`, () => {
    expect(hasShortToken(['ab', '회', 'longenough'])).toBe(true)
  })

  test('전부 min_token_size 이상이면 false', () => {
    expect(hasShortToken(['회의록', 'longtoken'])).toBe(false)
  })

  test('빈 배열은 false(짧은 토큰이 없다는 의미)', () => {
    expect(hasShortToken([])).toBe(false)
  })
})

describe('buildSnippet — 특수문자 포함 전사에서도 안전하게 스니펫 생성', () => {
  test('따옴표·퍼센트가 섞인 전사에서도 매치 지점 주변을 정상적으로 잘라낸다', () => {
    const full = '가격은 "특가 50% 할인"이라고 말했고 그 다음 회의로 넘어갔다.'
    const snippet = buildSnippet(full, ['회의'], 10)
    expect(snippet).not.toBeNull()
    expect(snippet).toContain('회의')
  })

  test('토큰이 전사에 없으면 앞부분을 잘라 반환한다(예외 없음)', () => {
    const snippet = buildSnippet('전혀 다른 내용의 전사입니다.', ['존재하지않는토큰'], 10)
    expect(snippet).not.toBeNull()
  })

  test('fullText가 null/undefined면 null 반환', () => {
    expect(buildSnippet(null, ['a'])).toBeNull()
    expect(buildSnippet(undefined, ['a'])).toBeNull()
  })
})
