/**
 * RRF 융합 및 Qdrant hit 그룹핑 순수 함수 테스트.
 * DB 의존성 0 — kbSearch 모듈과 독립적 검증.
 */
import { rrfFuse, groupHitsBySource } from '../fuse'

describe('fuse — RRF 순위 융합', () => {
  test('T7 — keyword [A,B,C] / semantic [C,A,D] → [A,C,B,D] (논문값 점수 일치)', () => {
    const out = rrfFuse(
      ['recording:A' as const, 'recording:B' as const, 'recording:C' as const],
      ['recording:C' as const, 'recording:A' as const, 'recording:D' as const],
    )
    expect(out.map((e) => e.key)).toEqual(['recording:A', 'recording:C', 'recording:B', 'recording:D'])
    expect(out.map((e) => Number(e.score.toFixed(6)))).toEqual([0.032522, 0.032266, 0.016129, 0.015873])
  })

  test('RRF 순위: b(양쪽 포함) > a > c', () => {
    // b = 1/62 + 1/61 = 0.032522 ← 1위 (양쪽에 나옴)
    // a = 1/61 = 0.016393
    // c = 1/62 = 0.016129
    const out = rrfFuse(
      ['recording:a' as const, 'recording:b' as const],
      ['recording:b' as const, 'recording:c' as const],
    )
    expect(out.map((e) => e.key)).toEqual(['recording:b', 'recording:a', 'recording:c'])
    expect(out.map((e) => Number(e.score.toFixed(6)))).toEqual([0.032522, 0.016393, 0.016129])
  })

  test('한쪽에만 있는 항목도 포함', () => {
    // a = 1/61 = 0.016393
    // b = 1/61 = 0.016393 (동률 with a)
    // c = 1/62 = 0.016129
    // 동률이면 stable sort로 입력 순서 [a, b, c] 유지
    const out = rrfFuse(
      ['recording:a' as const],
      ['recording:b' as const, 'recording:c' as const],
    )
    expect(out.map((e) => e.key)).toEqual(['recording:a', 'recording:b', 'recording:c'])
    expect(out.map((e) => Number(e.score.toFixed(6)))).toEqual([0.016393, 0.016393, 0.016129])
  })

  test('빈 배열 처리', () => {
    expect(rrfFuse([], ['recording:a' as const])).toEqual([{ key: 'recording:a', score: 1 / 61 }])
    expect(rrfFuse(['recording:a' as const], [])).toEqual([{ key: 'recording:a', score: 1 / 61 }])
    expect(rrfFuse([], [])).toEqual([])
  })
})

describe('fuse — Qdrant hit 그룹핑', () => {
  test('E3/E13 — sourceType 미상 / id 부재 / score 비숫자 hit는 폐기', () => {
    const { grouped, discarded } = groupHitsBySource([
      { id: '1', score: 0.9, text: 't', metadata: { sourceType: 'analysis', recordingId: 'r1' } },
      { id: '2', score: 0.9, text: 't', metadata: { sourceType: 'recording' } },
      { id: '3', score: 0.9, text: 't', metadata: { sourceType: 'recording', recordingId: 123 } },
      { id: '4', score: NaN, text: 't', metadata: { sourceType: 'recording', recordingId: 'r1' } },
      { id: '5', score: 0.8, text: 't', metadata: { sourceType: 'knowledge', knowledgeSourceId: 'k1', startSec: 5 } },
    ] as never)
    expect(discarded).toBe(4)
    expect([...grouped.keys()]).toEqual(['knowledge:k1'])
    expect(grouped.get('knowledge:k1')!.score).toBe(0.8)
    expect(grouped.get('knowledge:k1')!.matches[0].startSec).toBeNull()  // knowledge 청크는 시각 없음
  })

  test('같은 소스의 여러 청크 — 최고 점수 유지, matches 상위 3개', () => {
    const { grouped } = groupHitsBySource([
      { id: '1', score: 0.9, text: '청크A', metadata: { sourceType: 'recording', recordingId: 'r1', startSec: 10, endSec: 20 } },
      { id: '2', score: 0.8, text: '청크B', metadata: { sourceType: 'recording', recordingId: 'r1', startSec: 30, endSec: 40 } },
      { id: '3', score: 0.7, text: '청크C', metadata: { sourceType: 'recording', recordingId: 'r1', startSec: 50, endSec: 60 } },
      { id: '4', score: 0.6, text: '청크D', metadata: { sourceType: 'recording', recordingId: 'r1', startSec: 70, endSec: 80 } },
    ] as never)
    const entry = grouped.get('recording:r1')!
    expect(entry.score).toBe(0.9)
    expect(entry.matches).toHaveLength(3)
    expect(entry.matches[0].score).toBe(0.9)
    expect(entry.matches[1].score).toBe(0.8)
    expect(entry.matches[2].score).toBe(0.7)
  })

  test('recording과 knowledge 구분', () => {
    const { grouped } = groupHitsBySource([
      { id: '1', score: 0.9, text: 't', metadata: { sourceType: 'recording', recordingId: 'r1' } },
      { id: '2', score: 0.8, text: 't', metadata: { sourceType: 'knowledge', knowledgeSourceId: 'k1' } },
    ] as never)
    expect([...grouped.keys()]).toEqual(['recording:r1', 'knowledge:k1'])
  })

  test('삽입 순서 유지(점수 내림차순)', () => {
    const { grouped } = groupHitsBySource([
      { id: '3', score: 0.5, text: 't', metadata: { sourceType: 'recording', recordingId: 'r3' } },
      { id: '1', score: 0.9, text: 't', metadata: { sourceType: 'recording', recordingId: 'r1' } },
      { id: '2', score: 0.8, text: 't', metadata: { sourceType: 'recording', recordingId: 'r2' } },
    ] as never)
    expect([...grouped.keys()]).toEqual(['recording:r3', 'recording:r1', 'recording:r2'])  // 삽입 순서 유지
  })
})
