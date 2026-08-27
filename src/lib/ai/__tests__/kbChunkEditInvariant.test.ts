/**
 * task-015 IMP-002 — **AC-2 청크 불변식** 회귀 테스트.
 *
 * IMP-002가 "삭제 없는 순수 재업서트"만으로 KB를 최신화할 수 있다고 결론 낸 근거는 단 하나다:
 * 청크 경계(flush 조건)가 `duration ≥ 60초` 또는 `세그먼트 8개`뿐이라 **text 내용에 전혀
 * 비의존**이라는 것(`kbChunk.ts` `groupSegmentsIntoWindows`). 텍스트·화자만 고치면 청크 수·
 * 경계·`chunkIndex`가 모두 그대로여서 point ID가 바뀌지 않으므로 orphan point가 생기지 않는다.
 *
 * 이 불변식이 깨지는 순간(예: 누군가 "문장이 길면 나누자"며 길이 기준을 추가) 전사 수정은
 * orphan 청크를 남기기 시작하고, Ask Q&A가 지워진 문장을 계속 인용하게 된다 — 그 회귀를
 * 여기서 잡는다. task-008 이월 항목("Qdrant point 실삭제 미검증")에 의존하지 않으려면 이
 * 전제가 반드시 유지돼야 한다.
 */
import { chunkRecordingSegments, countRecordingChunks, type RecordingChunkSourceSegment } from '../kbChunk'

const META = {
  recordingId: 'rec-1',
  recordingTitle: '주간 회의',
  notebookId: null,
  speakerNames: ['김팀장', '이대리'],
  recordedAt: '2026-08-27T00:00:00.000Z',
}

/** 청크가 여러 개 만들어지도록 20개(= 8개 상한으로 3청크) 세그먼트를 만든다. */
function baseSegments(): RecordingChunkSourceSegment[] {
  return Array.from({ length: 20 }, (_, i) => ({
    seq: i,
    startSec: i * 4,
    endSec: i * 4 + 3.5,
    text: `원문 ${i}`,
    speakerLabel: i % 2 === 0 ? '김팀장' : '이대리',
  }))
}

function boundaries(segments: RecordingChunkSourceSegment[]) {
  return chunkRecordingSegments(segments, META).map((c) => ({
    chunkIndex: c.chunkIndex,
    startSec: c.metadata.startSec,
    endSec: c.metadata.endSec,
  }))
}

describe('AC-2 텍스트/화자만 수정하면 청크 경계와 개수가 불변이다', () => {
  test('텍스트 수정: 청크 수·chunkIndex·(startSec,endSec)이 전부 동일', () => {
    const before = baseSegments()
    const after = baseSegments()
    after[5].text = '아주 길게 고쳐 쓴 정정문 '.repeat(50) // 길이를 크게 바꿔도

    expect(boundaries(after)).toEqual(boundaries(before))
    expect(countRecordingChunks(after)).toBe(countRecordingChunks(before))
    expect(countRecordingChunks(before)).toBe(3)
  })

  test('텍스트를 아주 짧게 줄여도 청크 수가 줄지 않는다 — orphan point가 생길 여지 자체가 없다', () => {
    const before = baseSegments()
    const after = baseSegments().map((s) => ({ ...s, text: '.' }))

    expect(countRecordingChunks(after)).toBe(countRecordingChunks(before))
    expect(boundaries(after)).toEqual(boundaries(before))
  })

  test('화자 재할당: 청크 경계는 그대로고 청크 text의 화자 접두만 바뀐다', () => {
    const before = baseSegments()
    const after = baseSegments()
    after[0].speakerLabel = '박이사'

    expect(boundaries(after)).toEqual(boundaries(before))
    expect(chunkRecordingSegments(after, META)[0].text).toContain('박이사: 원문 0')
    expect(chunkRecordingSegments(before, META)[0].text).toContain('김팀장: 원문 0')
  })

  test('수정된 세그먼트가 속한 청크의 text에 정정문이 반영된다(같은 chunkIndex 유지)', () => {
    const after = baseSegments()
    after[5].text = '정정된 문장'

    const chunks = chunkRecordingSegments(after, META)
    const hit = chunks.find((c) => c.text.includes('정정된 문장'))
    expect(hit).toBeDefined()
    expect(hit!.chunkIndex).toBe(0) // 세그먼트 5는 여전히 첫 윈도우(0~7)에 속한다
  })

  test('반대로 시각(startSec/endSec)을 바꾸면 경계가 실제로 흔들린다 — v1이 시각 수정을 막는 이유', () => {
    const before = baseSegments()
    const after = baseSegments()
    after[1].endSec = 200 // duration 상한(60초)을 즉시 넘겨 윈도우가 조기에 닫힌다

    expect(boundaries(after)).not.toEqual(boundaries(before))
  })
})
