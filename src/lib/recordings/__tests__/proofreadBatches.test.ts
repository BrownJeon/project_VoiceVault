/**
 * task-038 — 교정 묶음 계획(planProofreadBatches)의 단위 계약.
 */

import { planProofreadBatches, PROOFREAD_BATCH_CHAR_BUDGET, PROOFREAD_BATCH_MAX_SEGMENTS } from '@/lib/recordings/proofreadBatches'
import type { ProofreadSegment } from '@/lib/recordings/proofreadBatches'

function seg(id: string, seq: number, text: string): ProofreadSegment {
  return {
    id,
    seq,
    startSec: seq * 10,
    text,
    speaker: { label: 'SPEAKER', displayName: 'Speaker' },
  }
}

describe('planProofreadBatches', () => {
  test('빈 배열은 빈 묶음을 반환한다', () => {
    expect(planProofreadBatches([])).toEqual([])
  })

  test('모든 세그먼트가 보고 대상에 정확히 한 번씩 등장한다', () => {
    const segments = [seg('s1', 1, 'a'), seg('s2', 2, 'bb'), seg('s3', 3, 'ccc')]
    const batches = planProofreadBatches(segments)

    const allTargets = batches.flatMap(b => b.targets)
    expect(allTargets).toHaveLength(3)
    expect(allTargets.map(t => t.id)).toEqual(['s1', 's2', 's3'])
  })

  test('문맥 세그먼트는 보고 대상에 중복되지 않는다', () => {
    const segments = Array.from({ length: 10 }, (_, i) => seg(`s${i + 1}`, i + 1, 'x'.repeat(5)))
    const batches = planProofreadBatches(segments)

    for (const batch of batches) {
      const targetIds = new Set(batch.targets.map(t => t.id))
      for (const ctx of [...batch.leading, ...batch.trailing]) {
        expect(targetIds.has(ctx.id)).toBe(false)
      }
    }
  })

  test('세그먼트 개수 상한(64)을 초과하면 새로운 묶음을 시작한다', () => {
    const segments = Array.from({ length: 100 }, (_, i) => seg(`s${i + 1}`, i + 1, 'short'))
    const batches = planProofreadBatches(segments)

    expect(batches.length).toBeGreaterThan(1)
    for (const batch of batches) {
      expect(batch.targets.length).toBeLessThanOrEqual(PROOFREAD_BATCH_MAX_SEGMENTS)
    }
  })

  test('렌더 길이 예산(3000자)을 초과하면 새로운 묶음을 시작한다', () => {
    // 긴 세그먼트 여러 개로 예산을 넘김
    const segments = Array.from({ length: 20 }, (_, i) =>
      seg(`s${i + 1}`, i + 1, 'x'.repeat(200))
    )
    const batches = planProofreadBatches(segments)

    expect(batches.length).toBeGreaterThan(1)
  })

  test('5000자 단일 세그먼트는 자신의 묶음이 된다', () => {
    const largeText = 'x'.repeat(5000)
    const segments = [seg('s1', 1, largeText), seg('s2', 2, 'small')]
    const batches = planProofreadBatches(segments)

    expect(batches.length).toBeGreaterThanOrEqual(2)
    // 첫 번째 묶음은 대용량 세그먼트 1개
    expect(batches[0].targets).toHaveLength(1)
    expect(batches[0].targets[0].id).toBe('s1')
  })

  test('seq 순서대로 정렬된다', () => {
    // seq 순서를 무작위로 섞어서 입력
    const segments = [
      seg('s3', 3, 'c'),
      seg('s1', 1, 'a'),
      seg('s2', 2, 'b'),
    ]
    const batches = planProofreadBatches(segments)

    const allTargets = batches.flatMap(b => b.targets)
    expect(allTargets.map(t => t.seq)).toEqual([1, 2, 3])
  })

  test('64개 세그먼트는 한 묶음이 된다', () => {
    const segments = Array.from({ length: 64 }, (_, i) => seg(`s${i + 1}`, i + 1, 'a'))
    const batches = planProofreadBatches(segments)

    // 64개가 한 묶음의 상한이므로 1개 묶음
    expect(batches).toHaveLength(1)
    expect(batches[0].targets).toHaveLength(64)
  })

  test('65개 세그먼트는 여러 묶음으로 나뉜다', () => {
    const segments = Array.from({ length: 65 }, (_, i) => seg(`s${i + 1}`, i + 1, 'a'))
    const batches = planProofreadBatches(segments)

    expect(batches.length).toBeGreaterThan(1)
    const totalTargets = batches.reduce((sum, b) => sum + b.targets.length, 0)
    expect(totalTargets).toBe(65)
  })

  test('묶음의 index는 0부터 시작한다', () => {
    const segments = Array.from({ length: 100 }, (_, i) => seg(`s${i + 1}`, i + 1, 'a'))
    const batches = planProofreadBatches(segments)

    for (let i = 0; i < batches.length; i++) {
      expect(batches[i].index).toBe(i)
    }
  })
})
