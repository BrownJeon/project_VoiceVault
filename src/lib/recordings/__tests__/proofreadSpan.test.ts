/**
 * task-038 — Span 위치 확정(resolveSpan)의 단위 계약.
 */

import { resolveSpan } from '@/lib/recordings/proofreadSpan'

describe('resolveSpan', () => {
  test('오프셋이 정확히 일치하면 그 위치를 반환한다', () => {
    const result = resolveSpan('hello world', 'world', 6)
    expect(result).toEqual({ ok: true, start: 6 })
  })

  test('정확히 1회 출현하면 오프셋과 무관하게 위치를 찾는다', () => {
    const result = resolveSpan('the quick brown fox', 'quick', 999)
    expect(result.ok).toBe(true)
    expect(result.ok && result.start).toBe(4)
  })

  test('0회 출현하면 NOT_FOUND', () => {
    const result = resolveSpan('hello world', 'xyz', 0)
    expect(result).toEqual({ ok: false, reason: 'NOT_FOUND' })
  })

  test('오프셋 불일치 && 2회 이상 출현하면 AMBIGUOUS', () => {
    // "the"는 위치 0과 14에 있는데, 오프셋 999에서 찾으므로 AMBIGUOUS
    const result = resolveSpan('the cat in the hat', 'the', 999)
    expect(result).toEqual({ ok: false, reason: 'AMBIGUOUS' })
  })

  test('부분 문자열도 정확히 찾는다', () => {
    const result = resolveSpan('wonderful world', 'wonder', 0)
    expect(result.ok).toBe(true)
  })

  test('공백을 포함한 여러 단어도 매칭한다', () => {
    const result = resolveSpan('the quick brown fox', 'quick brown', 4)
    expect(result.ok).toBe(true)
  })

  test('첫 번째와 마지막 위치를 정확히 찾는다', () => {
    const text = 'hello world'
    expect(resolveSpan(text, 'hello', 0).ok).toBe(true)
    expect(resolveSpan(text, 'world', 6).ok).toBe(true)
  })

  test('특수문자와 숫자도 처리한다', () => {
    const result = resolveSpan('file@2024.txt', '@2024', 4)
    expect(result.ok).toBe(true)
  })

  test('중복 공백도 정확히 매칭한다', () => {
    const result = resolveSpan('hello  world', 'hello  world', 0)
    expect(result.ok).toBe(true)
  })
})
