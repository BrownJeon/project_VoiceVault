/**
 * `slugTag`/`slugFile`/`resolveSlugCollisions` 단위 테스트 — task-005 analyst 산출물1/4의
 * 예시를 그대로 검증하고, developer.md "경로 탈출 방지가 최우선" 지시에 따라 path
 * traversal 시도를 막는 케이스를 중점적으로 추가한다(Reviewer 최우선 감사 항목).
 */
import { slugTag, slugFile, resolveSlugCollisions } from '../slug'

describe('slugTag — analyst 산출물1 예시', () => {
  test('"제품 회의" → 제품-회의', () => {
    expect(slugTag('제품 회의')).toBe('제품-회의')
  })

  test('"C++ 스터디" → c-스터디', () => {
    expect(slugTag('C++ 스터디')).toBe('c-스터디')
  })

  test('"2026" → t-2026 (전부 숫자면 t- 접두)', () => {
    expect(slugTag('2026')).toBe('t-2026')
  })

  test('공백만 있는 입력은 빈 문자열(호출측이 태그 생략)', () => {
    expect(slugTag('   ')).toBe('')
  })

  test('금지문자만 있는 입력(예: "###")도 빈 문자열', () => {
    expect(slugTag('###')).toBe('')
  })
})

describe('slugFile — analyst 산출물4 예시', () => {
  test('"주간 제품 회의: 8월 4주차" → 주간 제품 회의 8월 4주차', () => {
    expect(slugFile('주간 제품 회의: 8월 4주차')).toBe('주간 제품 회의 8월 4주차')
  })

  test('"아이디어 메모 #3 (출근길)" → 아이디어 메모 3 (출근길)', () => {
    expect(slugFile('아이디어 메모 #3 (출근길)')).toBe('아이디어 메모 3 (출근길)')
  })

  test('빈 문자열 입력 → untitled', () => {
    expect(slugFile('')).toBe('untitled')
  })

  test('60 코드포인트 초과 시 절단', () => {
    const long = '가'.repeat(80)
    const result = slugFile(long)
    expect(Array.from(result).length).toBeLessThanOrEqual(60)
    expect(result).toBe('가'.repeat(60))
  })
})

describe('slugFile — 경로 탈출 방지(1차 방어선, Reviewer 중점 감사 항목)', () => {
  test('".." → 빈 문자열이 되어 untitled로 폴백(순수 상위 디렉터리 세그먼트 차단)', () => {
    expect(slugFile('..')).toBe('untitled')
  })

  test('"." → untitled', () => {
    expect(slugFile('.')).toBe('untitled')
  })

  test('"..." (점 3개) → untitled', () => {
    expect(slugFile('...')).toBe('untitled')
  })

  test('"../../etc/passwd" → 결과 문자열에 경로 구분자가 전혀 남지 않는다', () => {
    const result = slugFile('../../etc/passwd')
    expect(result).not.toMatch(/[/\\]/)
    expect(result).not.toBe('..')
    expect(result).not.toBe('.')
  })

  test('"..\\\\..\\\\windows\\\\system32" (역슬래시) → 경로 구분자가 남지 않는다', () => {
    const result = slugFile('..\\..\\windows\\system32')
    expect(result).not.toMatch(/[/\\]/)
  })

  test('제목이 순수 슬래시로만 구성돼도(예: "///") untitled로 폴백', () => {
    expect(slugFile('///')).toBe('untitled')
  })

  test('제목이 "..title" 형태면 앞쪽 점만 제거되고 나머지는 보존(전체가 점은 아니므로 untitled 아님)', () => {
    const result = slugFile('..title')
    expect(result).toBe('title')
  })
})

describe('resolveSlugCollisions — analyst 산출물4 "노트북 폴더 slug 충돌"', () => {
  test('충돌 없으면 원래 slug 그대로', () => {
    const map = resolveSlugCollisions([
      { id: 'nb1', name: '제품 회의' },
      { id: 'nb2', name: '개발 회의' },
    ])
    expect(map.get('nb1')).toBe('제품 회의')
    expect(map.get('nb2')).toBe('개발 회의')
  })

  test('"회의"와 "회의?"처럼 slug가 충돌하면 둘 다 <slug>-<id 앞 6자>로 결정적 개명', () => {
    const map = resolveSlugCollisions([
      { id: 'nbAAAAAAxxxx', name: '회의' },
      { id: 'nbBBBBBByyyy', name: '회의?' },
    ])
    expect(map.get('nbAAAAAAxxxx')).toBe(`회의-${'nbAAAAAAxxxx'.slice(0, 6)}`)
    expect(map.get('nbBBBBBByyyy')).toBe(`회의-${'nbBBBBBByyyy'.slice(0, 6)}`)
    // 충돌하지 않은 항목이 섞여 있어도 그 항목은 영향받지 않는다.
  })

  test('입력이 같으면 결과가 항상 같다(결정적)', () => {
    const items = [
      { id: 'a1', name: '회의' },
      { id: 'a2', name: '회의' },
      { id: 'a3', name: '다른 이름' },
    ]
    const map1 = resolveSlugCollisions(items)
    const map2 = resolveSlugCollisions([...items])
    expect([...map1.entries()]).toEqual([...map2.entries()])
    expect(map1.get('a3')).toBe('다른 이름')
  })
})
