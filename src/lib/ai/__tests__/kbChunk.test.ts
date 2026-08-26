/**
 * task-008 Developer 담당 단위 테스트 — 청크 분할(순수 함수, DB/네트워크 없음).
 */
import { chunkRecordingSegments, chunkKnowledgeContent, countKnowledgeChunks, type RecordingChunkSourceSegment } from '@/lib/ai/kbChunk'

const BASE_META = {
  recordingId: 'rec-1',
  recordingTitle: '주간 회의',
  notebookId: 'nb-1',
  speakerNames: ['진행자'],
  recordedAt: '2026-08-01T00:00:00.000Z',
}

function seg(seq: number, startSec: number, endSec: number, text = `문장${seq}`): RecordingChunkSourceSegment {
  return { seq, startSec, endSec, text, speakerLabel: null }
}

describe('chunkRecordingSegments', () => {
  test('빈 세그먼트 배열은 빈 청크를 반환한다', () => {
    expect(chunkRecordingSegments([], BASE_META)).toEqual([])
  })

  test('duration이 60초 미만·세그먼트 8개 미만이면 계속 한 청크로 누적된다', () => {
    const segments = [seg(0, 0, 10), seg(1, 10, 20), seg(2, 20, 30)]
    const chunks = chunkRecordingSegments(segments, BASE_META)
    expect(chunks).toHaveLength(1)
    expect(chunks[0].metadata.startSec).toBe(0)
    expect(chunks[0].metadata.endSec).toBe(30)
  })

  test('duration이 60초에 도달하면 세그먼트 8개 미만이어도 윈도우를 닫는다', () => {
    const segments = [seg(0, 0, 40), seg(1, 40, 65)] // 2번째 추가 후 duration=65>=60
    const chunks = chunkRecordingSegments(segments, BASE_META)
    expect(chunks).toHaveLength(1)
    expect(chunks[0].metadata.endSec).toBe(65)
  })

  test('세그먼트가 8개에 도달하면 duration이 60초 미만이어도 윈도우를 닫는다', () => {
    // 각 세그먼트 1초씩 9개 → 8개(seq0~7)에서 닫히고 나머지 1개(seq8)는 다음 청크
    const segments = Array.from({ length: 9 }, (_, i) => seg(i, i, i + 1))
    const chunks = chunkRecordingSegments(segments, BASE_META)
    expect(chunks).toHaveLength(2)
    expect(chunks[0].metadata.endSec).toBe(8)
    expect(chunks[1].metadata.endSec).toBe(9)
  })

  test('잔여 세그먼트(상한 미달)도 마지막 청크로 버리지 않고 포함한다', () => {
    const segments = [seg(0, 0, 10), seg(1, 10, 20), seg(2, 20, 30), seg(3, 30, 32)] // 30~32s는 상한 미달 잔여
    const chunks = chunkRecordingSegments(segments, BASE_META)
    expect(chunks).toHaveLength(1)
    expect(chunks[0].metadata.startSec).toBe(0)
    expect(chunks[0].metadata.endSec).toBe(32)
  })

  test('duration 상한을 넘는 시점에 청크가 실제로 분리된다(잔여 포함 2개)', () => {
    const segments = [seg(0, 0, 40), seg(1, 40, 65), seg(2, 65, 70)] // 첫 청크는 65s에서 닫히고, 70s 세그먼트는 다음 청크
    const chunks = chunkRecordingSegments(segments, BASE_META)
    expect(chunks).toHaveLength(2)
    expect(chunks[0].metadata.startSec).toBe(0)
    expect(chunks[0].metadata.endSec).toBe(65)
    expect(chunks[1].metadata.startSec).toBe(65)
    expect(chunks[1].metadata.endSec).toBe(70)
  })

  test('seq가 뒤섞여 들어와도 정렬 후 청크를 만든다', () => {
    const segments = [seg(2, 20, 30), seg(0, 0, 10), seg(1, 10, 20)]
    const chunks = chunkRecordingSegments(segments, BASE_META)
    expect(chunks[0].metadata.startSec).toBe(0)
    expect(chunks[0].metadata.endSec).toBe(30)
  })

  test('chunkIndex는 0부터 순차 부여되고 metadata에 sourceType/recordingId 등이 채워진다', () => {
    const segments = Array.from({ length: 9 }, (_, i) => seg(i, i, i + 1))
    const chunks = chunkRecordingSegments(segments, BASE_META)
    expect(chunks.map((c) => c.chunkIndex)).toEqual([0, 1])
    expect(chunks[0].metadata).toMatchObject({
      sourceType: 'recording',
      recordingId: 'rec-1',
      recordingTitle: '주간 회의',
      notebookId: 'nb-1',
      speakerNames: ['진행자'],
      recordedAt: '2026-08-01T00:00:00.000Z',
    })
  })

  test('화자 라벨이 있으면 텍스트에 접두어로 붙는다', () => {
    const segments = [{ seq: 0, startSec: 0, endSec: 5, text: '안녕하세요', speakerLabel: '김철수' }]
    const chunks = chunkRecordingSegments(segments, BASE_META)
    expect(chunks[0].text).toBe('김철수: 안녕하세요')
  })
})

describe('chunkKnowledgeContent', () => {
  const KMETA = { knowledgeSourceId: 'ks-1', title: '참고 문서', notebookId: 'nb-1', createdAt: '2026-08-01T00:00:00.000Z' }

  test('빈 문자열은 빈 청크를 반환한다', () => {
    expect(chunkKnowledgeContent('', KMETA)).toEqual([])
    expect(chunkKnowledgeContent('   ', KMETA)).toEqual([])
  })

  test('문장 6개 이하는 청크 1개로 묶인다', () => {
    const content = '첫째 문장이다. 둘째 문장이다. 셋째 문장이다.'
    const chunks = chunkKnowledgeContent(content, KMETA)
    expect(chunks).toHaveLength(1)
    expect(chunks[0].text).toContain('첫째 문장이다.')
    expect(chunks[0].text).toContain('셋째 문장이다.')
  })

  test('문장 7개는 청크 2개(6+1)로 나뉜다', () => {
    const content = Array.from({ length: 7 }, (_, i) => `문장${i}이다.`).join(' ')
    const chunks = chunkKnowledgeContent(content, KMETA)
    expect(chunks).toHaveLength(2)
    expect(chunks[0].chunkIndex).toBe(0)
    expect(chunks[1].chunkIndex).toBe(1)
  })

  test('줄바꿈도 문장 경계로 취급한다', () => {
    const content = '첫줄\n둘째줄\n셋째줄'
    const chunks = chunkKnowledgeContent(content, KMETA)
    expect(chunks).toHaveLength(1)
    expect(chunks[0].text).toBe('첫줄 둘째줄 셋째줄')
  })

  test('구분자가 전혀 없는 매우 긴 원문은 강제 절단되어 여러 청크로 나뉜다', () => {
    const content = 'a'.repeat(5_000) // 문장 경계 없음 → hardSplitLongSentence가 2000자 단위로 쪼갬
    const chunks = chunkKnowledgeContent(content, KMETA)
    expect(chunks.length).toBeGreaterThan(0)
    for (const c of chunks) expect(c.text.length).toBeLessThanOrEqual(8_000)
  })

  test('metadata에 sourceType/knowledgeSourceId 등이 채워진다', () => {
    const chunks = chunkKnowledgeContent('문장 하나.', KMETA)
    expect(chunks[0].metadata).toMatchObject({
      sourceType: 'knowledge',
      knowledgeSourceId: 'ks-1',
      title: '참고 문서',
      notebookId: 'nb-1',
      createdAt: '2026-08-01T00:00:00.000Z',
    })
  })
})

// Reviewer REV-008 [HIGH] 대응 — kbSync.ts가 PATCH/DELETE 시점에 "이전 content 기준
// 정확한 청크 수"를 알아내는 데 쓰는 헬퍼. chunkKnowledgeContent와 반드시 같은 개수를
// 반환해야 orphan 정리 범위가 정확하다(같은 groupSentencesIntoWindows를 공유하므로
// 어긋날 수 없지만, 회귀 방지를 위해 명시적으로 대조한다).
describe('countKnowledgeChunks', () => {
  const KMETA = { knowledgeSourceId: 'ks-1', title: '참고 문서', notebookId: 'nb-1', createdAt: '2026-08-01T00:00:00.000Z' }

  test('빈 문자열은 0', () => {
    expect(countKnowledgeChunks('')).toBe(0)
    expect(countKnowledgeChunks('   ')).toBe(0)
  })

  test('chunkKnowledgeContent(...).length와 항상 일치한다(경계 케이스 다수)', () => {
    const samples = [
      '문장 하나.',
      Array.from({ length: 6 }, (_, i) => `문장${i}.`).join(' '), // 정확히 1윈도우
      Array.from({ length: 7 }, (_, i) => `문장${i}.`).join(' '), // 6+1
      Array.from({ length: 23 }, (_, i) => `문장${i}.`).join(' '), // 6*3+5
      'a'.repeat(50_000), // 구분자 없음 → hardSplitLongSentence 경로
    ]
    for (const content of samples) {
      expect(countKnowledgeChunks(content)).toBe(chunkKnowledgeContent(content, KMETA).length)
    }
  })

  test('500,000자 대용량 문서(KnowledgeSource MAX_CONTENT_CHARS)도 lookahead 상한(20) 없이 정확한 개수를 반환한다', () => {
    // 6문장씩 묶이므로 문장 수를 아주 많이 만들어 청크 수가 20을 훨씬 초과하게 한다.
    const content = Array.from({ length: 5_000 }, (_, i) => `문장 ${i}번째 내용입니다.`).join(' ')
    const count = countKnowledgeChunks(content)
    expect(count).toBeGreaterThan(20) // 옛 lookahead=20으로는 정리가 불가능했던 규모
    expect(count).toBe(chunkKnowledgeContent(content, KMETA).length)
  })
})
