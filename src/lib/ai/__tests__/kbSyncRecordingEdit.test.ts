/**
 * task-015 IMP-002 — **AC-3(KB 재업서트)** + AC-B1(KB 쪽 화자명 전파) 회귀 테스트.
 *
 * 정책의 핵심 주장은 "전사를 텍스트만 고치면 삭제 없이 같은 point ID로 덮어쓰기만 하면
 * 된다"이다. 그 주장이 코드에서 실제로 성립하는지를 두 가지로 고정한다:
 *  ① 수정 전후의 upsert point ID 집합이 **완전히 동일**하고, 수정된 문장이 그 안에 담긴다.
 *  ② `kbDeleteItem`이 **한 번도** 호출되지 않는다 — 삭제가 끼어들면 그것은 곧 orphan 정리가
 *     필요하다는 뜻이고, 그 경로는 아직 실환경 검증이 끝나지 않았다(task-008 이월).
 *
 * `kbChunk.ts`의 실제 청크 로직은 mock하지 않는다(경계 계산이 프로덕션과 같아야 의미 있음).
 */
jest.mock('@/lib/db', () => ({ prisma: { recording: { findUnique: jest.fn() } } }))
jest.mock('@/lib/ai/kbClient', () => ({
  ASK_KB_COLLECTION: 'docs.voicevault',
  kbUpsert: jest.fn().mockResolvedValue({ upserted: 0, ids: [] }),
  kbDeleteItem: jest.fn().mockResolvedValue(undefined),
  makeKbPointId: jest.requireActual('@/lib/ai/kbClient').makeKbPointId,
}))

import { prisma } from '@/lib/db'
import { kbUpsert, kbDeleteItem, makeKbPointId } from '@/lib/ai/kbClient'
import { syncRecordingToKb } from '@/lib/ai/kbSync'

interface SeedSegment {
  seq: number
  startSec: number
  endSec: number
  text: string
  speakerName: string | null
}

function seed(segments: SeedSegment[], speakerNames: string[] = ['김팀장', '이대리']) {
  ;(prisma.recording.findUnique as jest.Mock).mockResolvedValue({
    id: 'rec-1',
    title: '주간 회의',
    notebookId: null,
    createdAt: new Date('2026-08-27T00:00:00.000Z'),
    user: { role: 'OWNER' },
    speakers: speakerNames.map((n, i) => ({ id: `spk-${i}`, label: `SPEAKER_0${i}`, displayName: n })),
    transcript: {
      segments: segments.map((s) => ({
        seq: s.seq,
        startSec: s.startSec,
        endSec: s.endSec,
        text: s.text,
        speaker: s.speakerName ? { displayName: s.speakerName, label: 'SPEAKER_00' } : null,
      })),
    },
  })
}

function baseSegments(): SeedSegment[] {
  return Array.from({ length: 20 }, (_, i) => ({
    seq: i,
    startSec: i * 4,
    endSec: i * 4 + 3.5,
    text: `원문 ${i}`,
    speakerName: i % 2 === 0 ? '김팀장' : '이대리',
  }))
}

/** 이번 실행에서 업서트된 모든 아이템(배치 분할을 감안해 평탄화). */
function upsertedItems(): Array<{ id: string; text: string; metadata: Record<string, unknown> }> {
  return (kbUpsert as jest.Mock).mock.calls.flatMap((c) => c[1])
}

describe('syncRecordingToKb — 전사 수정 후 재업서트(AC-3)', () => {
  beforeEach(() => jest.clearAllMocks())

  test('수정 전후 point ID 집합이 완전히 동일하고, 삭제는 한 번도 호출되지 않는다', async () => {
    seed(baseSegments())
    await syncRecordingToKb('rec-1')
    const before = upsertedItems().map((i) => i.id)

    jest.clearAllMocks()
    const edited = baseSegments()
    edited[5].text = '정정된 문장'
    seed(edited)
    await syncRecordingToKb('rec-1')
    const after = upsertedItems().map((i) => i.id)

    expect(after).toEqual(before)
    // point ID는 `makeKbPointId`가 만드는 결정적 UUID다 — 청크 인덱스가 그대로면 같은 ID다.
    expect(after[0]).toBe(makeKbPointId('recording', 'rec-1', 0))
    expect(kbDeleteItem).not.toHaveBeenCalled()
  })

  test('수정된 문장이 같은 point의 text에 담겨 덮어써진다', async () => {
    const edited = baseSegments()
    edited[5].text = '정정된 문장'
    seed(edited)

    await syncRecordingToKb('rec-1')

    const hit = upsertedItems().find((i) => i.text.includes('정정된 문장'))
    expect(hit).toBeDefined()
    expect(hit!.id).toBe(makeKbPointId('recording', 'rec-1', 0)) // 세그먼트 5는 여전히 첫 윈도우
  })

  test('AC-B1 화자 표시명이 청크 text 접두와 metadata.speakerNames에 반영된다', async () => {
    const edited = baseSegments()
    edited[0].speakerName = '박이사'
    seed(edited, ['박이사', '이대리'])

    await syncRecordingToKb('rec-1')

    const first = upsertedItems()[0]
    expect(first.text).toContain('박이사: 원문 0')
    expect(first.metadata.speakerNames).toEqual(['박이사', '이대리'])
  })

  test('OWNER가 아니면 조용히 no-op(기존 계약 유지)', async () => {
    ;(prisma.recording.findUnique as jest.Mock).mockResolvedValue({
      id: 'rec-1',
      user: { role: 'MEMBER' },
      transcript: { segments: [] },
      speakers: [],
    })

    await syncRecordingToKb('rec-1')

    expect(kbUpsert).not.toHaveBeenCalled()
  })
})
