/**
 * task-004 analyst 산출물1 "테스트 케이스 6세트"를 그대로 이식한 단위 테스트 — Phase 1/2와
 * 동일 원칙(실제 LLM/DB 없이 순수 함수 검증). 케이스 #5는 tokenize NFC 보정(bjj 원본 대비
 * 수정 지점)의 회귀 가드다.
 */
import { matchTag, matchKeywords, extractKeywordSources, type TagCandidate } from '../autoTag'

const candidates: TagCandidate[] = [
  { id: 't1', name: '회의록' },
  { id: 't2', name: '회의' },
  { id: 't3', name: '프로젝트 킥오프 회의' },
  { id: 't4', name: '제품 로드맵 회의 상반기' },
  { id: 't5', name: '제품 로드맵 회의 하반기' },
]

describe('matchTag — analyst 6개 테스트 케이스', () => {
  test('#1 exact — "회의 록"(공백 포함) → t1, confidence 1.0', () => {
    const r = matchTag('회의 록', candidates)
    expect(r.matchType).toBe('exact')
    expect(r.tagId).toBe('t1')
    expect(r.confidence).toBe(1.0)
  })

  test('#2 alias — "미팅" → t2(회의), confidence 0.9', () => {
    const r = matchTag('미팅', candidates)
    expect(r.matchType).toBe('alias')
    expect(r.tagId).toBe('t2')
    expect(r.matchedName).toBe('회의')
    expect(r.confidence).toBe(0.9)
  })

  test('#3 fuzzy 성공 — "2026 프로젝트 킥오프 회의" → t3, confidence 0.75(유일)', () => {
    const r = matchTag('2026 프로젝트 킥오프 회의', candidates)
    expect(r.matchType).toBe('fuzzy')
    expect(r.tagId).toBe('t3')
    expect(r.confidence).toBeCloseTo(0.75)
  })

  test('#4 fuzzy 애매(미매칭) — "제품 로드맵 회의" → t4·t5 동시 0.75 → none', () => {
    const r = matchTag('제품 로드맵 회의', candidates)
    expect(r.matchType).toBe('none')
    expect(r.tagId).toBeNull()
    expect(r.confidence).toBe(0)
  })

  test('#5 한글 NFC — NFD "회의록" 입력도 t1 exact(tokenize 보정 회귀 가드)', () => {
    const nfd = '회의록'.normalize('NFD')
    expect(nfd).not.toBe('회의록'.normalize('NFC')) // 실제로 분해형인지 사전 확인
    const r = matchTag(nfd, candidates)
    expect(r.matchType).toBe('exact')
    expect(r.tagId).toBe('t1')
    expect(r.confidence).toBe(1.0)
  })

  test('#6 fuzzy 0후보(미매칭) — "회의실예약"(단일 토큰) → none', () => {
    const r = matchTag('회의실예약', candidates)
    expect(r.matchType).toBe('none')
    expect(r.tagId).toBeNull()
  })
})

describe('matchTag — 엣지케이스', () => {
  test('빈 문자열/공백만 입력 → none, tagId null', () => {
    expect(matchTag('   ', candidates).matchType).toBe('none')
  })

  test('후보가 비어있으면 항상 none', () => {
    expect(matchTag('회의', []).matchType).toBe('none')
  })
})

describe('extractKeywordSources — analyst 산출물1 입력 표', () => {
  test('topic은 전체를 키워드 1개로 포함', () => {
    expect(extractKeywordSources({ topic: '주간 회의' })).toEqual(['주간 회의'])
  })

  test('issues는 [,\\n·/] 구분자로 split·trim·빈값 제거', () => {
    const out = extractKeywordSources({ issues: '예산, 일정\n인력·채용/ \n ' })
    expect(out).toEqual(['예산', '일정', '인력', '채용'])
  })

  test('resultJson.keywords가 string[]일 때만 사용, 아니면 무시', () => {
    const out = extractKeywordSources({
      resultJsons: [{ keywords: ['a', 'b', ''] }, { keywords: 'not-an-array' }, { other: 1 }, null, 'x'],
    })
    expect(out).toEqual(['a', 'b'])
  })

  test('title은 소스에 포함하지 않는다(문장형 노이즈)', () => {
    const out = extractKeywordSources({ topic: null, issues: null })
    expect(out).toEqual([])
  })
})

describe('matchKeywords — dedupe 규칙', () => {
  test('같은 tagId로 수렴한 키워드 여러 개는 confidence 최고값 1건으로 dedupe', () => {
    // '미팅'(alias, 0.9)과 '회의'(exact, 1.0) 모두 t2로 수렴 → t2는 1건, confidence 1.0 채택
    const out = matchKeywords(['미팅', '회의'], candidates)
    const t2 = out.filter((s) => s.tagId === 't2')
    expect(t2).toHaveLength(1)
    expect(t2[0].confidence).toBe(1.0)
    expect(t2[0].matchType).toBe('exact')
  })

  test('미매칭(신규 태그 후보)은 normKeyword 기준 dedupe', () => {
    const out = matchKeywords(['회의실예약', '회의실예약'], candidates)
    const none = out.filter((s) => s.matchType === 'none')
    expect(none).toHaveLength(1)
    expect(none[0].rawKeyword).toBe('회의실예약')
  })

  test('defaultSelected — exact/alias는 true, fuzzy/none은 false', () => {
    const out = matchKeywords(['회의', '미팅', '2026 프로젝트 킥오프 회의', '회의실예약'], candidates)
    for (const s of out) {
      if (s.matchType === 'exact' || s.matchType === 'alias') expect(s.defaultSelected).toBe(true)
      else expect(s.defaultSelected).toBe(false)
    }
  })
})
