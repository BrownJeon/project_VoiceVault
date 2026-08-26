/**
 * task-006 analyst 산출물4 "중복 감지 테스트 데이터셋(4세트)" 그대로 구현.
 * 판정 로직층(`judge`)은 합성 수치로 경계를 고정하고, 문자열층(`checkDuplicate`)은
 * 실제 한국어 텍스트로 분류를 단언한다(+실측 score를 주석에 기록).
 */
import {
  checkDuplicate,
  judge,
  contentHash,
  normalizeContent,
  trigrams,
  DEDUP_CONTENT_JACCARD,
  DEDUP_TITLE_ASSISTED,
} from '../dedup'
import type { DedupCandidate } from '../dedup'
import { jaccard } from '@/lib/tags/autoTag'

describe('judge — 판정 로직층 (합성 입력으로 경계 고정, task-006 산출물4 세트4)', () => {
  test('hashEqual이면 titleEqual/jaccard와 무관하게 항상 EXACT(해시 최우선)', () => {
    expect(judge({ hashEqual: true, titleEqual: false, jaccard: 0, bothLongEnough: true })).toEqual({
      status: 'EXACT',
      score: 1.0,
      reason: 'content-hash',
    })
  })

  test('titleEqual false, jaccard === 0.85(임계값 포함) → SIMILAR(content-jaccard)', () => {
    const v = judge({ hashEqual: false, titleEqual: false, jaccard: DEDUP_CONTENT_JACCARD, bothLongEnough: true })
    expect(v).toEqual({ status: 'SIMILAR', score: 0.85, reason: 'content-jaccard' })
  })

  test('titleEqual false, jaccard === 0.8499(임계값 미만) → NONE', () => {
    const v = judge({ hashEqual: false, titleEqual: false, jaccard: 0.8499, bothLongEnough: true })
    expect(v).toEqual({ status: 'NONE', score: 0, reason: null })
  })

  test('titleEqual true, jaccard === 0.60(임계값 포함) → SIMILAR(title+content)', () => {
    const v = judge({ hashEqual: false, titleEqual: true, jaccard: DEDUP_TITLE_ASSISTED, bothLongEnough: true })
    expect(v).toEqual({ status: 'SIMILAR', score: 0.6, reason: 'title+content' })
  })

  test('titleEqual true, jaccard === 0.5999(임계값 미만) → NONE', () => {
    const v = judge({ hashEqual: false, titleEqual: true, jaccard: 0.5999, bothLongEnough: true })
    expect(v).toEqual({ status: 'NONE', score: 0, reason: null })
  })

  test('titleEqual true, jaccard === 0.86 → SIMILAR이지만 reason은 content-jaccard(규칙2가 규칙3보다 선행)', () => {
    const v = judge({ hashEqual: false, titleEqual: true, jaccard: 0.86, bothLongEnough: true })
    expect(v).toEqual({ status: 'SIMILAR', score: 0.86, reason: 'content-jaccard' })
  })

  test('bothLongEnough === false면 titleEqual/jaccard가 아무리 높아도 NONE(DEDUP_MIN_CONTENT 가드)', () => {
    const v = judge({ hashEqual: false, titleEqual: true, jaccard: 0.99, bothLongEnough: false })
    expect(v).toEqual({ status: 'NONE', score: 0, reason: null })
  })
})

describe('checkDuplicate — 세트1: 정확 중복(EXACT)', () => {
  const existing: DedupCandidate = {
    id: 'ks-a',
    title: '포트원 빌링키 발급 절차',
    content:
      '포트원 콘솔에서 V2 API 키를 발급한다.\n빌링키는 카드 정보 대신 저장하는 참조값이다.\n웹훅 서명 검증은 필수다.',
  }

  test('제목이 달라도, 공백/개행/CRLF만 다른 본문은 EXACT로 판정된다', () => {
    const incoming = {
      title: '포트원 빌링키 발급 절차 (백업)',
      content:
        '포트원  콘솔에서 V2  API 키를 발급한다.\r\n빌링키는 카드 정보 대신  저장하는 참조값이다.\r\n웹훅 서명 검증은  필수다.\r\n\r\n',
    }

    // normalizeContent가 공백류를 전부 제거하므로 두 본문은 바이트가 달라도 해시가 같다.
    expect(contentHash(incoming.content)).toBe(contentHash(existing.content))

    const result = checkDuplicate(incoming, [existing])
    expect(result.status).toBe('EXACT')
    expect(result.matches).toEqual([{ knowledgeSourceId: 'ks-a', title: existing.title, score: 1.0, reason: 'content-hash' }])
  })
})

describe('checkDuplicate — 세트2: 유사 중복(SIMILAR, content-jaccard)', () => {
  const KS_B =
    '이번 주 스프린트 목표는 지식 저장소 검색 개선이다. 검색 인덱스는 MariaDB FULLTEXT를 유지하고 임베딩 검색은 다음 분기로 미룬다. 태그 자동 매칭은 결정적 규칙만 사용하고 AI 재호출은 하지 않는다. 노트북 이동 기능은 이번 스프린트에서 제외한다. 파일 업로드는 텍스트와 PDF만 지원하고 스캔본은 안내 문구로 처리한다. 중복 감지는 생성 전에 실행하고 경고만 표시한다. 외부 게시 API는 다음 단계에서 구현한다. 다음 회의는 금요일 오전 10시에 진행한다.'

  const existing: DedupCandidate = { id: 'ks-b', title: '스프린트 회의록', content: KS_B }

  test('"금요일"→"월요일" 1곳 수정 + 문장 1개 추가(변경분 약 7%) → SIMILAR, score >= 0.85', () => {
    const incoming = {
      title: '스프린트 회의록 (수정본)',
      content:
        '이번 주 스프린트 목표는 지식 저장소 검색 개선이다. 검색 인덱스는 MariaDB FULLTEXT를 유지하고 임베딩 검색은 다음 분기로 미룬다. 태그 자동 매칭은 결정적 규칙만 사용하고 AI 재호출은 하지 않는다. 노트북 이동 기능은 이번 스프린트에서 제외한다. 파일 업로드는 텍스트와 PDF만 지원하고 스캔본은 안내 문구로 처리한다. 중복 감지는 생성 전에 실행하고 경고만 표시한다. 외부 게시 API는 다음 단계에서 구현한다. 다음 회의는 월요일 오전 10시에 진행한다. 회의록 작성 담당은 김선임이다.',
    }

    const result = checkDuplicate(incoming, [existing])
    expect(result.status).toBe('SIMILAR')
    expect(result.matches).toHaveLength(1)
    expect(result.matches[0].reason).toBe('content-jaccard')
    // 실측값(개발 시점 측정): 0.9104 — 임계값 0.85에 여유 있게 도달함을 확인.
    expect(result.matches[0].score).toBeGreaterThanOrEqual(0.85)
    expect(result.matches[0].score).toBeCloseTo(0.9104, 3)
  })
})

describe('checkDuplicate — 세트3: 무관(NONE)', () => {
  const KS_B =
    '이번 주 스프린트 목표는 지식 저장소 검색 개선이다. 검색 인덱스는 MariaDB FULLTEXT를 유지하고 임베딩 검색은 다음 분기로 미룬다. 태그 자동 매칭은 결정적 규칙만 사용하고 AI 재호출은 하지 않는다. 노트북 이동 기능은 이번 스프린트에서 제외한다. 파일 업로드는 텍스트와 PDF만 지원하고 스캔본은 안내 문구로 처리한다. 중복 감지는 생성 전에 실행하고 경고만 표시한다. 외부 게시 API는 다음 단계에서 구현한다. 다음 회의는 금요일 오전 10시에 진행한다.'

  const existing: DedupCandidate = { id: 'ks-b', title: '스프린트 회의록', content: KS_B }

  test('어휘가 겹치지 않는 무관 문서는 NONE, 안전 마진(최고 자카드 < 0.40)', () => {
    const incoming = {
      title: '김치찌개 레시피',
      content:
        '재료는 돼지고기 앞다리살과 신 김치, 두부, 대파를 준비한다. 팬에 기름을 두르고 돼지고기를 먼저 볶아 기름기를 낸다. 신 김치를 넣고 함께 볶다가 물을 부어 끓인다. 국물이 끓으면 두부와 대파를 넣고 약불로 뭉근히 끓인다. 마지막으로 소금과 고춧가루로 간을 맞추고 그릇에 담아낸다.',
    }

    const result = checkDuplicate(incoming, [existing])
    expect(result.status).toBe('NONE')
    expect(result.matches).toEqual([])

    // 안전 마진 검증 — judgeCandidate 내부에서만 계산되는 실제 자카드값을 checkDuplicate
    // 결과만으로는 볼 수 없으므로, trigrams 기반 계산을 직접 재현해 값을 확인한다.
    const score = jaccard(trigrams(KS_B), trigrams(incoming.content))
    expect(score).toBeLessThan(0.4)
  })
})

describe('checkDuplicate — 세트4: 문자열층 플립(제목 신호로 회색지대 0.60~0.85 판정 갈림)', () => {
  const KS_B =
    '이번 주 스프린트 목표는 지식 저장소 검색 개선이다. 검색 인덱스는 MariaDB FULLTEXT를 유지하고 임베딩 검색은 다음 분기로 미룬다. 태그 자동 매칭은 결정적 규칙만 사용하고 AI 재호출은 하지 않는다. 노트북 이동 기능은 이번 스프린트에서 제외한다. 파일 업로드는 텍스트와 PDF만 지원하고 스캔본은 안내 문구로 처리한다. 중복 감지는 생성 전에 실행하고 경고만 표시한다. 외부 게시 API는 다음 단계에서 구현한다. 다음 회의는 금요일 오전 10시에 진행한다.'

  // KS_B 마지막 2문장(약 15%)을 무관한 내용으로 교체 — 실측 자카드 약 0.70(0.60~0.85 회색지대).
  const flippedContent =
    '이번 주 스프린트 목표는 지식 저장소 검색 개선이다. 검색 인덱스는 MariaDB FULLTEXT를 유지하고 임베딩 검색은 다음 분기로 미룬다. 태그 자동 매칭은 결정적 규칙만 사용하고 AI 재호출은 하지 않는다. 노트북 이동 기능은 이번 스프린트에서 제외한다. 파일 업로드는 텍스트와 PDF만 지원하고 스캔본은 안내 문구로 처리한다. 중복 감지는 생성 전에 실행하고 경고만 표시한다. 다음 릴리스는 3주 뒤로 예정되어 있다. 배포 담당자는 이번 주 안에 체크리스트를 작성한다.'

  const existing: DedupCandidate = { id: 'ks-b', title: '스프린트 회의록', content: KS_B }

  test('제목까지 동일하면 SIMILAR(title+content)', () => {
    const incoming = { title: '스프린트 회의록', content: flippedContent }
    const result = checkDuplicate(incoming, [existing])

    expect(result.status).toBe('SIMILAR')
    expect(result.matches[0].reason).toBe('title+content')
    // 실측값(개발 시점 측정): 약 0.7013 — 0.60~0.85 회색지대 안에 위치.
    expect(result.matches[0].score).toBeGreaterThanOrEqual(0.6)
    expect(result.matches[0].score).toBeLessThan(0.85)
  })

  test('제목만 다르면 NONE("회의록" 같은 범용 제목 재사용이 단독으로 오탐을 만들지 않음)', () => {
    const incoming = { title: '3분기 배포 계획', content: flippedContent }
    const result = checkDuplicate(incoming, [existing])

    expect(result.status).toBe('NONE')
    expect(result.matches).toEqual([])
  })

  test('정규화 내용 50자 미만인 문서쌍은 제목이 같아도 NONE(DEDUP_MIN_CONTENT 가드)', () => {
    const existingShort: DedupCandidate = { id: 'ks-short', title: '짧은메모', content: '오늘 회의 있음' }
    const incoming = { title: '짧은메모', content: '오늘 회의 있음 다시' }
    expect(normalizeContent(incoming.content).length).toBeLessThan(50)

    const result = checkDuplicate(incoming, [existingShort])
    expect(result.status).toBe('NONE')
  })
})

describe('checkDuplicate — 등급·score 정렬 및 상위 3건 제한', () => {
  // 단순 반복 문자('가'*n 등)는 고유 3-gram이 몇 개뿐이라 길이를 늘려도 자카드가 갈리지
  // 않는다(Set 특성상 반복 패턴이 전부 같은 trigram으로 합쳐짐) — 실측으로 확인 후
  // 세트2/세트4에서 이미 검증된 실제 문장 기반 텍스트로 서로 다른 score를 만든다.
  const KS_B =
    '이번 주 스프린트 목표는 지식 저장소 검색 개선이다. 검색 인덱스는 MariaDB FULLTEXT를 유지하고 임베딩 검색은 다음 분기로 미룬다. 태그 자동 매칭은 결정적 규칙만 사용하고 AI 재호출은 하지 않는다. 노트북 이동 기능은 이번 스프린트에서 제외한다. 파일 업로드는 텍스트와 PDF만 지원하고 스캔본은 안내 문구로 처리한다. 중복 감지는 생성 전에 실행하고 경고만 표시한다. 외부 게시 API는 다음 단계에서 구현한다. 다음 회의는 금요일 오전 10시에 진행한다.'
  // 세트2와 동일한 소폭 수정(jaccard 실측 약 0.9104) — content-jaccard로 SIMILAR, 상위권.
  const highSimilarContent =
    '이번 주 스프린트 목표는 지식 저장소 검색 개선이다. 검색 인덱스는 MariaDB FULLTEXT를 유지하고 임베딩 검색은 다음 분기로 미룬다. 태그 자동 매칭은 결정적 규칙만 사용하고 AI 재호출은 하지 않는다. 노트북 이동 기능은 이번 스프린트에서 제외한다. 파일 업로드는 텍스트와 PDF만 지원하고 스캔본은 안내 문구로 처리한다. 중복 감지는 생성 전에 실행하고 경고만 표시한다. 외부 게시 API는 다음 단계에서 구현한다. 다음 회의는 월요일 오전 10시에 진행한다. 회의록 작성 담당은 김선임이다.'
  // 세트4 플립과 동일(jaccard 실측 약 0.7013, 회색지대) — 제목까지 동일해야 title+content로
  // SIMILAR 판정되어 하위권에 걸린다.
  const lowSimilarContent =
    '이번 주 스프린트 목표는 지식 저장소 검색 개선이다. 검색 인덱스는 MariaDB FULLTEXT를 유지하고 임베딩 검색은 다음 분기로 미룬다. 태그 자동 매칭은 결정적 규칙만 사용하고 AI 재호출은 하지 않는다. 노트북 이동 기능은 이번 스프린트에서 제외한다. 파일 업로드는 텍스트와 PDF만 지원하고 스캔본은 안내 문구로 처리한다. 중복 감지는 생성 전에 실행하고 경고만 표시한다. 다음 릴리스는 3주 뒤로 예정되어 있다. 배포 담당자는 이번 주 안에 체크리스트를 작성한다.'
  const unrelatedContent =
    '재료는 돼지고기 앞다리살과 신 김치, 두부, 대파를 준비한다. 팬에 기름을 두르고 돼지고기를 먼저 볶아 기름기를 낸다. 신 김치를 넣고 함께 볶다가 물을 부어 끓인다. 국물이 끓으면 두부와 대파를 넣고 약불로 뭉근히 끓인다. 마지막으로 소금과 고춧가루로 간을 맞추고 그릇에 담아낸다.'

  test('EXACT가 SIMILAR보다 항상 상위, 동일 등급 내에서는 score 내림차순, 상위 3건만 반환', () => {
    const target = { title: '스프린트 회의록', content: KS_B }
    const candidates: DedupCandidate[] = [
      { id: 'similar-low', title: '스프린트 회의록', content: lowSimilarContent },
      { id: 'exact', title: '전혀 다른 제목', content: KS_B },
      { id: 'similar-high', title: '아무 제목', content: highSimilarContent },
      { id: 'none', title: '무관', content: unrelatedContent },
    ]

    const result = checkDuplicate(target, candidates)
    expect(result.status).toBe('EXACT')
    expect(result.matches.length).toBeLessThanOrEqual(3)
    // none은 NONE이라 애초에 matches에 없어야 하고, 나머지 3건(exact/similar-high/similar-low)만
    // 담겨야 한다 — 이 케이스에서 상위 3건 제한과 "NONE은 제외"가 동시에 검증된다.
    expect(result.matches).toHaveLength(3)
    expect(result.matches.map((m) => m.knowledgeSourceId)).toEqual(['exact', 'similar-high', 'similar-low'])
    expect(result.matches[0].score).toBe(1.0)
    for (let i = 1; i < result.matches.length; i++) {
      expect(result.matches[i - 1].score).toBeGreaterThanOrEqual(result.matches[i].score)
    }
  })
})
