/**
 * 교정 설정의 판정 규칙 (task-040).
 *
 * 민감도는 **검출이 아니라 표시**를 거른다 — 화면(패널)과 설정 저장(라우트)이 같은 함수를
 * 봐야 "설정은 보통인데 목록은 높음만 나오는" 어긋남이 생기지 않는다.
 */
import {
  CONFIDENCE_ORDER,
  DEFAULT_MIN_CONFIDENCE,
  isConfidence,
  isValidModelName,
  passesConfidence,
} from '../proofreadSettings'

describe('passesConfidence — 민감도 필터', () => {
  test('HIGH 기준에서는 HIGH만 보인다', () => {
    expect(passesConfidence('HIGH', 'HIGH')).toBe(true)
    expect(passesConfidence('MEDIUM', 'HIGH')).toBe(false)
    expect(passesConfidence('LOW', 'HIGH')).toBe(false)
  })

  test('MEDIUM 기준에서는 HIGH와 MEDIUM이 보인다', () => {
    expect(passesConfidence('HIGH', 'MEDIUM')).toBe(true)
    expect(passesConfidence('MEDIUM', 'MEDIUM')).toBe(true)
    expect(passesConfidence('LOW', 'MEDIUM')).toBe(false)
  })

  test('LOW 기준에서는 전부 보인다', () => {
    for (const c of CONFIDENCE_ORDER) expect(passesConfidence(c, 'LOW')).toBe(true)
  })

  test('알 수 없는 값은 숨기지 않고 보여준다', () => {
    // 모델이 스키마 밖 값을 뱉었을 때 조용히 사라지면 사용자는 존재 자체를 모른다.
    expect(passesConfidence('WEIRD', 'HIGH')).toBe(true)
  })

  test('기본값은 전부 보기 — 설정 도입이 기존에 보이던 항목을 말없이 없애지 않는다', () => {
    // 오검출로 전사가 오염되는 것은 **기본 체크 상태**(HIGH만 선택)가 막는다.
    // 보여주는 것과 선택해 두는 것은 다른 문제다.
    expect(DEFAULT_MIN_CONFIDENCE).toBe('LOW')
    expect(passesConfidence('LOW', DEFAULT_MIN_CONFIDENCE)).toBe(true)
    expect(CONFIDENCE_ORDER[0]).toBe('HIGH') // 순서 자체는 엄격 → 느슨
  })
})

describe('isConfidence', () => {
  test('정의된 값만 통과한다', () => {
    expect(isConfidence('HIGH')).toBe(true)
    expect(isConfidence('LOW')).toBe(true)
    expect(isConfidence('high')).toBe(false)
    expect(isConfidence(null)).toBe(false)
    expect(isConfidence(3)).toBe(false)
  })
})

describe('isValidModelName — 저장 전 형식 검증', () => {
  test('Ollama 태그 형식을 받는다', () => {
    expect(isValidModelName('qwen2.5:14b-instruct')).toBe(true)
    expect(isValidModelName('llama3.1:8b')).toBe(true)
    expect(isValidModelName('org/model-name')).toBe(true)
  })

  test('빈 값·비문자열은 거절한다', () => {
    expect(isValidModelName('')).toBe(false)
    expect(isValidModelName(null)).toBe(false)
    expect(isValidModelName(42)).toBe(false)
  })

  test('공백·따옴표 등 이상한 문자는 거절한다', () => {
    // 모델명은 그대로 외부 API 본문에 실린다 — 형식을 좁혀 두는 편이 안전하다.
    expect(isValidModelName('model name')).toBe(false)
    expect(isValidModelName('model"; drop')).toBe(false)
    expect(isValidModelName('a'.repeat(101))).toBe(false)
  })
})
