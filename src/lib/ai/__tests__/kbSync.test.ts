/**
 * task-008 Reviewer REV-008 [HIGH] 재검증용 회귀 테스트 — "KB 고아 청크 정리 폭
 * (ORPHAN_CLEANUP_LOOKAHEAD=20)이 실제 콘텐츠 규모(최대 500,000자)에 비해 부족해
 * 삭제·축소된 KnowledgeSource가 Ask Q&A에서 계속 검색·인용될 수 있다"에 대한 수정
 * (`kbSync.ts` — 고정 lookahead 대신 호출측이 이미 로드해 둔 `existing.content`로
 * `countKnowledgeChunks()`를 호출해 정확한 이전 청크 수를 계산, 그 범위 전체를 정리)이
 * 실제로 "몇 개의 delete 호출이 어떤 인덱스로 몇 번 시도되는지"를 보장하는지 mock 기반
 * 단위 테스트로 검증한다. 라이브 KB 서버가 없어(task-008 "환경 제약") 실제 Qdrant 삭제
 * 성공 여부는 검증 못 하지만, 로직 자체(delete 호출 인덱스·횟수·중단 시점)는 여기서
 * 결정론적으로 검증한다.
 *
 * `@/lib/db`(prisma)와 `@/lib/ai/kbClient`(HTTP 클라이언트)만 mock한다 — `kbChunk.ts`의
 * 실제 청크 분할/카운트 로직은 그대로 사용해, mock 문서 콘텐츠가 실제로 몇 개의 청크로
 * 나뉘는지를 프로덕션 코드와 동일한 규칙으로 계산한다.
 */
import { prisma } from '@/lib/db'
import { kbDeleteItem, kbUpsert } from '@/lib/ai/kbClient'
import { countKnowledgeChunks } from '@/lib/ai/kbChunk'
import { deleteKnowledgeSourceFromKb, syncKnowledgeSourceToKb } from '@/lib/ai/kbSync'

jest.mock('@/lib/db', () => ({
  prisma: {
    knowledgeSource: { findUnique: jest.fn() },
    recording: { findUnique: jest.fn() },
  },
}))

jest.mock('@/lib/ai/kbClient', () => ({
  ASK_KB_COLLECTION: 'docs.voicevault',
  kbUpsert: jest.fn().mockResolvedValue({ upserted: 0, ids: [] }),
  kbDeleteItem: jest.fn().mockResolvedValue(undefined),
  makeKbPointId: jest.fn((sourceType: string, sourceId: string, chunkIndex: number) => `pt:${sourceType}:${sourceId}:${chunkIndex}`),
}))

const mockedFindUnique = prisma.knowledgeSource.findUnique as jest.Mock
const mockedKbUpsert = kbUpsert as jest.Mock
const mockedKbDeleteItem = kbDeleteItem as jest.Mock

/** 정확히 N개의 청크(문장 6개씩)로 나뉘는 콘텐츠를 만든다(N*6개 문장, 나머지 없이 딱
 *  떨어짐) — kbChunk.test.ts와 동일한 구성 방식. */
function contentWithChunkCount(n: number): string {
  return Array.from({ length: n * 6 }, (_, i) => `문장${i}.`).join(' ')
}

/** mock한 `makeKbPointId`의 결정적 포맷(`pt:{sourceType}:{sourceId}:{chunkIndex}`)에서
 *  chunkIndex를 뽑는다. */
function chunkIndexOf(pointId: string): number {
  return Number(pointId.split(':').pop())
}

/** `kbDeleteItem`이 실제로 호출된 point id들에서, 주어진 (sourceType, sourceId)에
 *  해당하는 chunkIndex만 정렬해 뽑는다 — "어떤 인덱스로 delete를 시도했는지" 검증 헬퍼.
 *  (upsert 경로의 `makeKbPointId` 호출과 절대 섞이지 않도록 `kbDeleteItem.mock.calls`
 *  자체에서 직접 읽는다.) */
function deletedChunkIndexes(sourceType: string, sourceId: string): number[] {
  const prefix = `pt:${sourceType}:${sourceId}:`
  return mockedKbDeleteItem.mock.calls
    .map(([, pointId]) => pointId as string)
    .filter((pid) => pid.startsWith(prefix))
    .map(chunkIndexOf)
    .sort((a, b) => a - b)
}

/** `kbUpsert`에 실제로 전달된 items의 id들(여러 배치 호출 전부 합산)에서, 주어진
 *  (sourceType, sourceId)에 해당하는 chunkIndex만 정렬해 뽑는다 — "어떤 인덱스가
 *  upsert됐는지" 검증 헬퍼. */
function upsertedChunkIndexes(sourceType: string, sourceId: string): number[] {
  const prefix = `pt:${sourceType}:${sourceId}:`
  return mockedKbUpsert.mock.calls
    .flatMap(([, items]) => items as Array<{ id: string }>)
    .map((item) => item.id)
    .filter((id) => id.startsWith(prefix))
    .map(chunkIndexOf)
    .sort((a, b) => a - b)
}

function ownedKnowledgeSource(content: string) {
  return {
    id: 'ks-1',
    content,
    title: '참고 문서',
    notebookId: 'nb-1',
    createdAt: new Date('2026-08-01T00:00:00.000Z'),
    user: { role: 'OWNER' as const },
  }
}

beforeEach(() => {
  jest.clearAllMocks()
  mockedKbUpsert.mockResolvedValue({ upserted: 0, ids: [] })
  mockedKbDeleteItem.mockResolvedValue(undefined)
})

describe('deleteKnowledgeSourceFromKb — REV-008 [HIGH] 회귀(대용량 문서 삭제)', () => {
  test('100개 청크였던 문서를 삭제하면 인덱스 0~99 전부(정확히 100회) 삭제를 시도한다 — 옛 lookahead=20으로는 20개만 시도됐던 결함', async () => {
    const previousContent = contentWithChunkCount(100)
    expect(countKnowledgeChunks(previousContent)).toBe(100) // 전제 확인

    await deleteKnowledgeSourceFromKb('ks-1', previousContent)

    const indexes = deletedChunkIndexes('knowledge', 'ks-1')
    expect(indexes).toEqual(Array.from({ length: 100 }, (_, i) => i)) // 0..99, 빠짐없이
    expect(mockedKbDeleteItem).toHaveBeenCalledTimes(100)
  })

  test('청크가 3개뿐인 작은 문서는 딱 3회만 삭제를 시도한다(과다삭제 없음)', async () => {
    const content = contentWithChunkCount(3)
    await deleteKnowledgeSourceFromKb('ks-1', content)
    expect(deletedChunkIndexes('knowledge', 'ks-1')).toEqual([0, 1, 2])
  })

  test('빈 콘텐츠였다면 삭제를 전혀 시도하지 않는다', async () => {
    await deleteKnowledgeSourceFromKb('ks-1', '')
    expect(mockedKbDeleteItem).not.toHaveBeenCalled()
  })
})

describe('syncKnowledgeSourceToKb — REV-008 [HIGH] 회귀(대용량 문서 축소)', () => {
  test('100개 청크 문서를 3개로 축소하면(PATCH) 새 3개는 upsert되고 이전 4~100번째 청크(인덱스 3~99, 97개) 전부 삭제를 시도한다', async () => {
    const previousContent = contentWithChunkCount(100)
    const newContent = contentWithChunkCount(3)
    mockedFindUnique.mockResolvedValue(ownedKnowledgeSource(newContent))

    await syncKnowledgeSourceToKb('ks-1', previousContent)

    // upsert: 새 3개 청크(인덱스 0,1,2)만 새로 올라간다.
    expect(mockedKbUpsert).toHaveBeenCalledTimes(1)
    const upsertItems = mockedKbUpsert.mock.calls[0][1] as Array<{ id: string }>
    expect(upsertItems).toHaveLength(3)

    // delete: 인덱스 3~99(97개) 전부 삭제 시도 — 옛 lookahead=20이었다면 3~22(20개)만
    // 시도되고 23~99(77개)는 KB에 영구히 남아 있었을 범위.
    const deletedIndexes = deletedChunkIndexes('knowledge', 'ks-1')
    expect(deletedIndexes).toEqual(Array.from({ length: 97 }, (_, i) => i + 3))
    expect(mockedKbDeleteItem).toHaveBeenCalledTimes(97)
  })

  test('50개 청크 문서를 1개로 축소하면 인덱스 1~49(49개) 전부 삭제를 시도한다(20개 상한을 넘는 규모에서도 빠짐없이)', async () => {
    const previousContent = contentWithChunkCount(50)
    const newContent = contentWithChunkCount(1)
    mockedFindUnique.mockResolvedValue(ownedKnowledgeSource(newContent))

    await syncKnowledgeSourceToKb('ks-1', previousContent)

    const deletedIndexes = deletedChunkIndexes('knowledge', 'ks-1')
    expect(deletedIndexes).toEqual(Array.from({ length: 49 }, (_, i) => i + 1))
  })

  test('청크 수가 늘어난 경우(문서가 커짐)엔 삭제를 전혀 시도하지 않는다', async () => {
    const previousContent = contentWithChunkCount(2)
    const newContent = contentWithChunkCount(5)
    mockedFindUnique.mockResolvedValue(ownedKnowledgeSource(newContent))

    await syncKnowledgeSourceToKb('ks-1', previousContent)

    expect(mockedKbDeleteItem).not.toHaveBeenCalled()
    expect(mockedKbUpsert).toHaveBeenCalledTimes(1)
  })

  test('청크 수가 그대로면(제목만 변경 등) 삭제를 전혀 시도하지 않는다', async () => {
    const content = contentWithChunkCount(4)
    mockedFindUnique.mockResolvedValue(ownedKnowledgeSource(content))

    await syncKnowledgeSourceToKb('ks-1', content)

    expect(mockedKbDeleteItem).not.toHaveBeenCalled()
  })

  test('previousContent를 생략하면(POST 생성 경로) upsert만 하고 정리는 시도하지 않는다', async () => {
    const content = contentWithChunkCount(5)
    mockedFindUnique.mockResolvedValue(ownedKnowledgeSource(content))

    await syncKnowledgeSourceToKb('ks-1')

    expect(mockedKbUpsert).toHaveBeenCalledTimes(1)
    expect(mockedKbDeleteItem).not.toHaveBeenCalled()
  })

  test('MEMBER 소유면 previousContent가 커도 upsert·delete 모두 시도하지 않는다(OWNER 게이트 유지 확인)', async () => {
    const previousContent = contentWithChunkCount(100)
    const newContent = contentWithChunkCount(3)
    mockedFindUnique.mockResolvedValue({ ...ownedKnowledgeSource(newContent), user: { role: 'MEMBER' } })

    await syncKnowledgeSourceToKb('ks-1', previousContent)

    expect(mockedKbUpsert).not.toHaveBeenCalled()
    expect(mockedKbDeleteItem).not.toHaveBeenCalled()
  })

  test('존재하지 않는 KnowledgeSource(findUnique null)면 아무것도 시도하지 않는다', async () => {
    mockedFindUnique.mockResolvedValue(null)
    await syncKnowledgeSourceToKb('ks-missing', contentWithChunkCount(100))
    expect(mockedKbUpsert).not.toHaveBeenCalled()
    expect(mockedKbDeleteItem).not.toHaveBeenCalled()
  })
})

describe('upsertChunks 배치 분할 — REV-008-R2 [HIGH] 회귀(home-m4-api UpsertRequest.items 200개 상한)', () => {
  test('정확히 200개 청크는 단일 배치(kbUpsert 1회)로 처리된다', async () => {
    const content = contentWithChunkCount(200)
    mockedFindUnique.mockResolvedValue(ownedKnowledgeSource(content))

    await syncKnowledgeSourceToKb('ks-1')

    expect(mockedKbUpsert).toHaveBeenCalledTimes(1)
    expect(mockedKbUpsert.mock.calls[0][1]).toHaveLength(200)
  })

  test('201개 청크는 두 배치(200+1)로 나뉜다', async () => {
    const content = contentWithChunkCount(201)
    mockedFindUnique.mockResolvedValue(ownedKnowledgeSource(content))

    await syncKnowledgeSourceToKb('ks-1')

    expect(mockedKbUpsert).toHaveBeenCalledTimes(2)
    expect(mockedKbUpsert.mock.calls[0][1]).toHaveLength(200)
    expect(mockedKbUpsert.mock.calls[1][1]).toHaveLength(1)
  })

  test('250개 청크는 kbUpsert가 두 번(200개+50개) 호출된다 — 단일 호출로 보내면 home-m4-api가 422로 전체 거부하던 결함', async () => {
    const content = contentWithChunkCount(250)
    mockedFindUnique.mockResolvedValue(ownedKnowledgeSource(content))

    await syncKnowledgeSourceToKb('ks-1')

    expect(mockedKbUpsert).toHaveBeenCalledTimes(2)
    const firstBatch = mockedKbUpsert.mock.calls[0][1] as Array<{ id: string }>
    const secondBatch = mockedKbUpsert.mock.calls[1][1] as Array<{ id: string }>
    expect(firstBatch).toHaveLength(200)
    expect(secondBatch).toHaveLength(50)
    // 배치 경계에서 아이템이 유실되거나 중복되지 않았는지 — 두 배치 id 전부 합쳐 250개,
    // chunkIndex 0..249에 대응하는 makeKbPointId 호출도 정확히 250회.
    expect(firstBatch.length + secondBatch.length).toBe(250)
    expect(upsertedChunkIndexes('knowledge', 'ks-1')).toEqual(Array.from({ length: 250 }, (_, i) => i))
  })

  test('첫 배치가 실패해도 두 번째 배치는 계속 시도되고(색인 커버리지 최대화), 최종적으로 실패가 상위로 전파된다', async () => {
    const content = contentWithChunkCount(250)
    mockedFindUnique.mockResolvedValue(ownedKnowledgeSource(content))
    mockedKbUpsert.mockRejectedValueOnce(new Error('422 Unprocessable')).mockResolvedValueOnce({ upserted: 50, ids: [] })

    await expect(syncKnowledgeSourceToKb('ks-1')).rejects.toThrow(/일부 배치 실패/)

    // 첫 배치 실패가 두 번째 배치 시도를 막지 않았어야 한다.
    expect(mockedKbUpsert).toHaveBeenCalledTimes(2)
  })

  test('모든 배치가 실패해도 각 배치가 전부 시도되고, 실패 범위가 오류 메시지에 포함된다', async () => {
    const content = contentWithChunkCount(450) // 3배치: 0-199, 200-399, 400-449
    mockedFindUnique.mockResolvedValue(ownedKnowledgeSource(content))
    mockedKbUpsert.mockRejectedValue(new Error('network error'))

    await expect(syncKnowledgeSourceToKb('ks-1')).rejects.toThrow(/0-199[\s\S]*200-399[\s\S]*400-449/)
    expect(mockedKbUpsert).toHaveBeenCalledTimes(3)
  })

  test('청크가 200개 미만이면(기존 동작) 여전히 단일 배치로 처리된다 — 회귀 없음', async () => {
    const content = contentWithChunkCount(5)
    mockedFindUnique.mockResolvedValue(ownedKnowledgeSource(content))

    await syncKnowledgeSourceToKb('ks-1')

    expect(mockedKbUpsert).toHaveBeenCalledTimes(1)
    expect(mockedKbUpsert.mock.calls[0][1]).toHaveLength(5)
  })
})
