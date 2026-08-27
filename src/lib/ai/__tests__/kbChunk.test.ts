/**
 * task-008 Developer 담당 단위 테스트 — 청크 분할(순수 함수, DB/네트워크 없음).
 */
import {
  chunkRecordingSegments,
  chunkKnowledgeContent,
  countKnowledgeChunks,
  countRecordingChunks,
  type RecordingChunkSourceSegment,
  type RecordingWindowSegment,
} from '@/lib/ai/kbChunk'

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

// task-015 IMP-001 — `DELETE /api/recordings/[id]`가 "삭제 **전에**" 세그먼트를 읽어 지워야 할
// KB point 범위 `[0, count)`를 계산하는 데 쓰는 헬퍼(삭제 후엔 FK CASCADE로 세그먼트가
// 사라져 개수를 알 수 없다). 이 값이 `chunkRecordingSegments`가 실제로 만든 청크 수보다
// 작으면 Qdrant에 orphan point가 영구히 남으므로, 두 함수의 일치가 이 테스트의 핵심이다
// (`countKnowledgeChunks`의 REV-008 [HIGH] 대응과 같은 성격).
describe('countRecordingChunks', () => {
  function win(seq: number, startSec: number, endSec: number): RecordingWindowSegment {
    return { seq, startSec, endSec }
  }

  /** 경계 계산 입력(RecordingWindowSegment)을 렌더 입력(RecordingChunkSourceSegment)으로 승격 */
  function asSource(segments: RecordingWindowSegment[], text = '내용'): RecordingChunkSourceSegment[] {
    return segments.map((s) => ({ ...s, text, speakerLabel: null }))
  }

  test('빈 세그먼트 배열은 0', () => {
    expect(countRecordingChunks([])).toBe(0)
  })

  test('세그먼트 1개는 상한 미달이어도 1(잔여 청크로 포함)', () => {
    expect(countRecordingChunks([win(0, 0, 1)])).toBe(1)
  })

  test('세그먼트 수 임계값(8) 전후 — 7개는 1, 8개는 1(정확히 닫힘), 9개는 2', () => {
    const short = (n: number) => Array.from({ length: n }, (_, i) => win(i, i, i + 1))
    expect(countRecordingChunks(short(7))).toBe(1)
    // 8번째에서 윈도우가 닫히고 잔여 버킷이 비므로 청크는 1개다(빈 청크가 추가되면 안 된다).
    expect(countRecordingChunks(short(8))).toBe(1)
    expect(countRecordingChunks(short(9))).toBe(2)
    expect(countRecordingChunks(short(16))).toBe(2)
    expect(countRecordingChunks(short(17))).toBe(3)
  })

  test('duration 임계값(60초) 전후 — 59초는 1, 정확히 60초는 닫힘(>= 비교)', () => {
    // 세그먼트 2개(8개 미만)이므로 duration 조건만으로 판정된다.
    expect(countRecordingChunks([win(0, 0, 30), win(1, 30, 59)])).toBe(1)
    expect(countRecordingChunks([win(0, 0, 30), win(1, 30, 60)])).toBe(1) // 닫히지만 잔여 없음 → 1
    expect(countRecordingChunks([win(0, 0, 30), win(1, 30, 60), win(2, 60, 61)])).toBe(2) // 60에서 닫고 잔여 1개
  })

  test('duration은 버킷 첫 세그먼트 startSec 기준으로 재계산된다(윈도우가 닫히면 0부터 다시 누적)', () => {
    // 각 세그먼트 61초씩 → 매번 첫 세그먼트에서 즉시 상한 도달 → 세그먼트 수 = 청크 수
    const segments = Array.from({ length: 3 }, (_, i) => win(i, i * 61, i * 61 + 61))
    expect(countRecordingChunks(segments)).toBe(3)
  })

  test('seq가 뒤섞여 들어와도 정렬 후 세므로 개수가 달라지지 않는다', () => {
    const ordered = Array.from({ length: 9 }, (_, i) => win(i, i, i + 1))
    const shuffled = [ordered[4], ordered[0], ordered[8], ordered[2], ordered[6], ordered[1], ordered[7], ordered[3], ordered[5]]
    expect(countRecordingChunks(shuffled)).toBe(countRecordingChunks(ordered))
    expect(countRecordingChunks(shuffled)).toBe(2)
  })

  test('청크 수는 text·speakerLabel에 전혀 의존하지 않는다(IMP-002 AC-2 불변식의 개수 측면)', () => {
    const base = Array.from({ length: 20 }, (_, i) => win(i, i * 5, i * 5 + 5))
    const short = chunkRecordingSegments(asSource(base, '짧음'), BASE_META)
    const long = chunkRecordingSegments(asSource(base, '아주 '.repeat(500)), BASE_META)
    expect(short).toHaveLength(countRecordingChunks(base))
    expect(long).toHaveLength(countRecordingChunks(base))
    // 경계(startSec/endSec)까지 동일해야 "삭제 없는 재업서트" 정책이 성립한다.
    expect(long.map((c) => [c.metadata.startSec, c.metadata.endSec])).toEqual(
      short.map((c) => [c.metadata.startSec, c.metadata.endSec]),
    )
  })

  test('chunkRecordingSegments(...).length와 항상 일치한다(경계 케이스 다수)', () => {
    const samples: RecordingWindowSegment[][] = [
      [],
      [win(0, 0, 1)],
      Array.from({ length: 8 }, (_, i) => win(i, i, i + 1)), // 정확히 1윈도우
      Array.from({ length: 9 }, (_, i) => win(i, i, i + 1)), // 8+1
      Array.from({ length: 23 }, (_, i) => win(i, i, i + 1)), // 8*2+7
      [win(0, 0, 40), win(1, 40, 65), win(2, 65, 70)], // duration 상한 경로
      Array.from({ length: 200 }, (_, i) => win(i, i * 12, i * 12 + 12)), // 두 조건이 번갈아 걸리는 대용량
      [win(2, 20, 30), win(0, 0, 10), win(1, 10, 20)], // 비정렬 입력
    ]
    for (const segments of samples) {
      expect(countRecordingChunks(segments)).toBe(chunkRecordingSegments(asSource(segments), BASE_META).length)
    }
  })

  test('1시간 분량(세그먼트 900개) 규모에서도 정확한 개수를 반환한다', () => {
    // 4초짜리 세그먼트 900개 = 3,600초. 8개(=32초)에서 매번 닫히므로 900/8 = 112.5 → 113청크.
    const segments = Array.from({ length: 900 }, (_, i) => win(i, i * 4, i * 4 + 4))
    const count = countRecordingChunks(segments)
    expect(count).toBe(113)
    expect(count).toBe(chunkRecordingSegments(asSource(segments), BASE_META).length)
  })
})
