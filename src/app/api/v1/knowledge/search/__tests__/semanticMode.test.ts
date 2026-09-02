/** 검증용 — §T′ scope 강제 + 폴백 매트릭스 + 사양 §8 케이스. */
jest.mock('@/lib/knowledge-api/apiKey', () => ({ verifyApiKey: jest.fn() }))
jest.mock('@/lib/db', () => ({
  prisma: { recording: { findMany: jest.fn() }, knowledgeSource: { findMany: jest.fn() } },
}))
jest.mock('@/lib/ai/kbClient', () => ({
  ...jest.requireActual('@/lib/ai/kbClient'),
  kbSearch: jest.fn(),
}))

import { NextRequest } from 'next/server'
import { prisma } from '@/lib/db'
import { verifyApiKey } from '@/lib/knowledge-api/apiKey'
import { kbSearch, KbHttpError } from '@/lib/ai/kbClient'
import { GET } from '../route'
import { _resetBreakerForTests, buildSemanticPrefilter } from '@/lib/knowledge-api/semanticSearch'
import { rrfFuse, groupHitsBySource } from '@/lib/knowledge-api/fuse'

const KEY_A = {
  id: 'key-1',
  projectName: 'p',
  issuerUserId: 'owner-A',
  issuerRole: 'OWNER',
  allowedNotebookIds: null as string[] | null,
  allowedTags: null as string[] | null,
  canPublish: false,
}
const req = (qs: string) =>
  new NextRequest(`http://localhost/api/v1/knowledge/search?${qs}`, {
    headers: { 'x-api-key': 'vvk_t' },
  })

/** Qdrant payload를 통째로 오염시킨 hit — 권한·표시 어느 쪽으로도 새면 안 된다. */
const POISONED_HIT = {
  id: 'point-1',
  score: 0.53,
  text: 'SPEAKER_00: 가드 패스는 이렇게 합니다',
  metadata: {
    sourceType: 'recording',
    recordingId: 'rec-1',
    recordingTitle: 'POISON_TITLE',
    title: 'POISON_TITLE',
    notebookId: 'nb-ATTACKER',
    userId: 'owner-B',
    tags: ['POISON_TAG'],
    createdAt: '1999-01-01T00:00:00.000Z',
    recordedAt: '1999-01-01T00:00:00.000Z',
    speakerNames: ['POISON_SPEAKER'],
    startSec: 812.4,
    endSec: 868.9,
  },
}
const DB_ROW = {
  id: 'rec-1',
  title: 'DB제목-주짓수수업',
  createdAt: new Date('2026-08-28T00:00:00.000Z'),
  notebookId: null,
  notebook: null,
  tags: [{ tag: { name: 'public' } }],
  transcript: { fullText: '전사 원문' },
}

beforeEach(() => {
  jest.clearAllMocks()
  _resetBreakerForTests()
  process.env.AI_API_BASE = 'http://m4.test'
  process.env.AI_API_KEY = 'test-key'
  ;(verifyApiKey as jest.Mock).mockResolvedValue({ ok: true, key: { ...KEY_A } })
  ;(prisma.recording.findMany as jest.Mock).mockResolvedValue([])
  ;(prisma.knowledgeSource.findMany as jest.Mock).mockResolvedValue([])
})

describe('§T′ — Qdrant는 후보 생성기, DB가 권한 근거', () => {
  test('오염된 metadata는 응답 어디에도 새지 않고, 표시값은 전부 DB 행에서 온다', async () => {
    ;(kbSearch as jest.Mock).mockResolvedValue([POISONED_HIT])
    ;(prisma.recording.findMany as jest.Mock)
      .mockResolvedValueOnce([])        // keyword leg
      .mockResolvedValueOnce([DB_ROW])  // §T′ 확인 쿼리
    const res = await GET(req('q=가드 패스하는 방법'))
    const raw = await res.text()
    const body = JSON.parse(raw)

    expect(res.status).toBe(200)
    for (const poison of ['POISON_TITLE', 'POISON_TAG', 'POISON_SPEAKER', 'nb-ATTACKER', 'owner-B', '1999-01-01']) {
      expect(raw).not.toContain(poison)
    }
    expect(body.results[0].title).toBe('DB제목-주짓수수업')
    expect(body.results[0].notebook).toBeNull()
    expect(body.results[0].tags).toEqual(['public'])
    expect(body.results[0].createdAt).toBe('2026-08-28T00:00:00.000Z')
    // Qdrant에서 허용된 값 넷만 들어온다
    expect(body.results[0].score).toBe(0.53)
    expect(body.results[0].matches).toEqual([{ score: 0.53, startSec: 812.4, endSec: 868.9, text: 'SPEAKER_00: 가드 패스는 이렇게 합니다' }])
    expect(body.results[0].matchedBy).toEqual(['semantic'])
    expect(body.mode).toBe('hybrid')
    expect(res.headers.get('X-VV-Search-Mode')).toBe('hybrid')
  })

  test('T1 — 확인 쿼리 where에 userId(§T)가 항상 있고 hit id는 in 목록으로만 들어간다', async () => {
    ;(kbSearch as jest.Mock).mockResolvedValue([
      { ...POISONED_HIT, metadata: { ...POISONED_HIT.metadata, recordingId: 'rec-of-owner-B' } },
    ])
    ;(prisma.recording.findMany as jest.Mock).mockResolvedValueOnce([]).mockResolvedValueOnce([])
    const res = await GET(req('q=가드'))
    const confirm = (prisma.recording.findMany as jest.Mock).mock.calls[1][0]
    expect(confirm.where.userId).toBe('owner-A')
    expect(confirm.where.id.in).toContain('rec-of-owner-B')
    expect((await res.json()).results).toEqual([])   // mock DB가 []이면 응답에도 없다
  })

  test('T2 — orphan point(삭제된 소스)는 DB 행이 없어 탈락', async () => {
    ;(kbSearch as jest.Mock).mockResolvedValue([
      { ...POISONED_HIT, metadata: { ...POISONED_HIT.metadata, recordingId: 'rec-deleted' } },
    ])
    const body = await (await GET(req('q=가드'))).json()
    expect(body.ok).toBe(true)
    expect(body.results).toEqual([])
  })

  test('T3 — stale notebook metadata를 믿지 않는다(DB 기준 default-deny)', async () => {
    ;(kbSearch as jest.Mock).mockResolvedValue([
      { ...POISONED_HIT, metadata: { ...POISONED_HIT.metadata, notebookId: 'nb-old' } },
    ])
    ;(verifyApiKey as jest.Mock).mockResolvedValue({ ok: true, key: { ...KEY_A, allowedNotebookIds: ['nb-old'] } })
    ;(prisma.recording.findMany as jest.Mock)
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([{ ...DB_ROW, notebookId: null }])
    expect((await (await GET(req('q=가드'))).json()).results).toEqual([])

    jest.clearAllMocks()
    _resetBreakerForTests()
    ;(verifyApiKey as jest.Mock).mockResolvedValue({ ok: true, key: { ...KEY_A, allowedNotebookIds: null } })
    ;(kbSearch as jest.Mock).mockResolvedValue([
      { ...POISONED_HIT, metadata: { ...POISONED_HIT.metadata, notebookId: 'nb-old' } },
    ])
    ;(prisma.recording.findMany as jest.Mock)
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([{ ...DB_ROW, notebookId: null }])
    ;(prisma.knowledgeSource.findMany as jest.Mock).mockResolvedValue([])
    expect((await (await GET(req('q=가드'))).json()).results).toHaveLength(1)
  })

  test('T10 — semantic-only 항목에도 §E(응답 tags 재필터)가 적용된다', async () => {
    ;(verifyApiKey as jest.Mock).mockResolvedValue({ ok: true, key: { ...KEY_A, allowedTags: ['public'] } })
    ;(kbSearch as jest.Mock).mockResolvedValue([POISONED_HIT])
    ;(prisma.recording.findMany as jest.Mock)
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([{ ...DB_ROW, tags: [{ tag: { name: 'public' } }, { tag: { name: 'therapy-notes' } }] }])
    const body = await (await GET(req('q=가드'))).json()
    expect(body.results[0].tags).toEqual(['public'])
  })
})

describe('§1-3 사전 필터(T4) · §5-3 폴백 매트릭스', () => {
  test('T4 — (a) 정확 id 목록은 any-of, (b) 와일드카드는 필터 없음, (c) notebookId 파라미터 우선', () => {
    expect(buildSemanticPrefilter(null, ['nb-1', 'nb-2'])).toEqual({ notebookId: ['nb-1', 'nb-2'] })
    expect(buildSemanticPrefilter(null, ['proj.*'])).toBeUndefined()
    expect(buildSemanticPrefilter(null, ['*'])).toBeUndefined()
    expect(buildSemanticPrefilter(null, null)).toBeUndefined()
    expect(buildSemanticPrefilter('nb-1', ['nb-1'])).toEqual({ notebookId: 'nb-1' })
  })

  test('T5 — mode=keyword면 kbSearch 미호출 + degraded null', async () => {
    const body = await (await GET(req('q=회의&mode=keyword'))).json()
    expect(kbSearch).not.toHaveBeenCalled()
    expect(body.mode).toBe('keyword')
    expect(body.degraded).toBeNull()
  })

  test('T6 — hybrid에서 타임아웃이면 200 + degraded(SEMANTIC_TIMEOUT) + keyword 결과 유지', async () => {
    const abort = new Error('aborted')
    abort.name = 'AbortError'
    ;(kbSearch as jest.Mock).mockRejectedValue(abort)
    ;(prisma.recording.findMany as jest.Mock).mockResolvedValue([DB_ROW])
    const res = await GET(req('q=회의'))
    const body = await res.json()
    expect(res.status).toBe(200)
    expect(body.mode).toBe('keyword')
    expect(body.degraded).toEqual({
      requested: 'hybrid',
      reason: 'SEMANTIC_TIMEOUT',
      message: '의미검색 응답이 제한 시간을 초과해 키워드 검색 결과만 반환했습니다',
    })
    expect(res.headers.get('X-VV-Search-Mode')).toBe('keyword')
    expect(body.results).toHaveLength(1)
  })

  test('T8 — 연속 3회 실패 후 4번째는 kbSearch 미호출(SEMANTIC_CIRCUIT_OPEN)', async () => {
    ;(kbSearch as jest.Mock).mockRejectedValue(new KbHttpError('/v1/kb/x/search', 502, 'bad'))
    for (let i = 0; i < 3; i++) await GET(req('q=회의'))
    expect(kbSearch).toHaveBeenCalledTimes(3)
    const body = await (await GET(req('q=회의'))).json()
    expect(kbSearch).toHaveBeenCalledTimes(3)      // 4번째는 호출하지 않는다
    expect(body.degraded.reason).toBe('SEMANTIC_CIRCUIT_OPEN')
    expect(body.degraded.message).toBe('의미검색이 일시 중지 상태여서 키워드 검색 결과만 반환했습니다')
    // T12 — 브레이커 open 중 mode=semantic이면 503 + 남은 cooldown
    const res = await GET(req('q=회의&mode=semantic'))
    expect(res.status).toBe(503)
    expect(Number(res.headers.get('Retry-After'))).toBeGreaterThan(0)
    expect((await res.json()).code).toBe('SEMANTIC_CIRCUIT_OPEN')
  })

  test('T9 — 비OWNER 발급자: hybrid는 200+degraded, semantic은 503, 둘 다 kbSearch 미호출', async () => {
    ;(verifyApiKey as jest.Mock).mockResolvedValue({ ok: true, key: { ...KEY_A, issuerRole: 'MEMBER' } })
    const body = await (await GET(req('q=회의'))).json()
    expect(kbSearch).not.toHaveBeenCalled()
    expect(body.degraded).toEqual({
      requested: 'hybrid',
      reason: 'SEMANTIC_NOT_INDEXED_FOR_ISSUER',
      message: '이 API 키 발급자의 데이터는 의미검색 색인 대상이 아니어서 키워드 검색 결과만 반환했습니다',
    })
    const res = await GET(req('q=회의&mode=semantic'))
    expect(res.status).toBe(503)
    expect(await res.json()).toEqual({
      ok: false,
      code: 'SEMANTIC_NOT_INDEXED_FOR_ISSUER',
      error: '이 API 키로는 의미검색을 사용할 수 없습니다. mode=keyword 로 호출해 주세요',
    })
  })

  test('E11 — AI_API_KEY 미설정이면 네트워크 호출 0회(SEMANTIC_NOT_CONFIGURED)', async () => {
    delete process.env.AI_API_KEY
    const body = await (await GET(req('q=회의'))).json()
    expect(kbSearch).not.toHaveBeenCalled()
    expect(body.degraded.reason).toBe('SEMANTIC_NOT_CONFIGURED')
    expect(body.degraded.message).toBe('의미검색이 이 서버에 설정되어 있지 않아 키워드 검색 결과만 반환했습니다')
  })

  test('T11 — mode=semantic + 업스트림 오류면 503 + Retry-After 30 (keyword 결과가 새지 않는다)', async () => {
    ;(kbSearch as jest.Mock).mockRejectedValue(new KbHttpError('/v1/kb/x/search', 502, 'bad'))
    ;(prisma.recording.findMany as jest.Mock).mockResolvedValue([DB_ROW])
    const res = await GET(req('q=회의&mode=semantic'))
    expect(res.status).toBe(503)
    expect(res.headers.get('Retry-After')).toBe('30')
    const body = await res.json()
    expect(body).toEqual({
      ok: false,
      code: 'SEMANTIC_UPSTREAM_ERROR',
      error: '의미검색을 일시적으로 사용할 수 없습니다. 잠시 후 다시 시도하거나 mode=keyword 로 호출해 주세요',
    })
    expect(JSON.stringify(body)).not.toContain('DB제목')
    expect(prisma.recording.findMany).not.toHaveBeenCalled()   // mode=semantic은 keyword 쿼리 자체를 돌리지 않는다
  })

  test('T12 — 잘못된 mode는 400', async () => {
    const res = await GET(req('q=회의&mode=fuzzy'))
    expect(res.status).toBe(400)
    expect((await res.json()).error).toBe("mode는 'hybrid'·'semantic'·'keyword' 중 하나여야 합니다")
  })

  test('T13 — 두 레그 모두 매치한 항목은 한 행 + matchedBy 두 값', async () => {
    ;(kbSearch as jest.Mock).mockResolvedValue([
      POISONED_HIT,
      { ...POISONED_HIT, id: 'p2', score: 0.49, text: '두번째 청크' },
      { ...POISONED_HIT, id: 'p3', score: 0.4, text: '세번째' },
      { ...POISONED_HIT, id: 'p4', score: 0.3, text: '네번째(버려짐)' },
    ])
    ;(prisma.recording.findMany as jest.Mock).mockResolvedValueOnce([DB_ROW]).mockResolvedValueOnce([DB_ROW])
    const body = await (await GET(req('q=가드'))).json()
    expect(body.results).toHaveLength(1)
    expect(body.results[0].matchedBy).toEqual(['keyword', 'semantic'])
    expect(body.results[0].score).toBe(0.53)
    expect(body.results[0].matches).toHaveLength(3)
    expect(body.results[0].snippet).toContain('전사 원문')   // keyword 매치면 기존 buildSnippet 유지
  })
})

describe('§2-2 RRF · §6-2 그룹핑', () => {
  test('T7 — keyword [A,B,C] / semantic [C,A,D] → [A,C,B,D]와 논문값 점수', () => {
    const out = rrfFuse(['recording:A', 'recording:B', 'recording:C'], ['recording:C', 'recording:A', 'recording:D'])
    expect(out.map((e) => e.key)).toEqual(['recording:A', 'recording:C', 'recording:B', 'recording:D'])
    expect(out.map((e) => Number(e.score.toFixed(6)))).toEqual([0.032522, 0.032266, 0.016129, 0.015873])
  })

  test('E3/E13 — sourceType 미상·id 부재·score 비숫자 hit는 폐기된다', () => {
    const { grouped, discarded } = groupHitsBySource([
      { id: '1', score: 0.9, text: 't', metadata: { sourceType: 'analysis', recordingId: 'r1' } },
      { id: '2', score: 0.9, text: 't', metadata: { sourceType: 'recording' } },
      { id: '3', score: 0.9, text: 't', metadata: { sourceType: 'recording', recordingId: 123 } },
      { id: '4', score: NaN, text: 't', metadata: { sourceType: 'recording', recordingId: 'r1' } },
      { id: '5', score: 0.8, text: 't', metadata: { sourceType: 'knowledge', knowledgeSourceId: 'k1', startSec: 5 } },
    ] as never)
    expect(discarded).toBe(4)
    expect([...grouped.keys()]).toEqual(['knowledge:k1'])
    expect(grouped.get('knowledge:k1')!.matches[0].startSec).toBeNull()  // knowledge 청크는 시각 없음
  })
})

describe('§5-3 성공 경로 · E8 limit', () => {
  const hit = (id: string, score: number) => ({
    id: `p-${id}`,
    score,
    text: `청크 ${id}`,
    metadata: { sourceType: 'recording', recordingId: id, startSec: 1, endSec: 2 },
  })
  const row = (id: string, iso: string) => ({
    id,
    title: `T-${id}`,
    createdAt: new Date(iso),
    notebookId: null,
    notebook: null,
    tags: [],
    transcript: { fullText: `본문 ${id} 회의` },
  })

  test('mode=semantic 정상 → 200 · mode:"semantic" · 점수 내림차순 · keyword 쿼리 미실행', async () => {
    ;(kbSearch as jest.Mock).mockResolvedValue([hit('C', 0.9), hit('A', 0.5), hit('D', 0.1)])
    ;(prisma.recording.findMany as jest.Mock).mockResolvedValueOnce([row('A', '2026-03-03'), row('C', '2026-01-01'), row('D', '2026-02-02')])
    const res = await GET(req('q=회의&mode=semantic'))
    const body = await res.json()
    expect(res.status).toBe(200)
    expect(body.mode).toBe('semantic')
    expect(body.degraded).toBeNull()
    expect(res.headers.get('X-VV-Search-Mode')).toBe('semantic')
    expect(body.results.map((r: { id: string }) => r.id)).toEqual(['C', 'A', 'D'])
    expect(prisma.recording.findMany).toHaveBeenCalledTimes(1)   // §T′ 확인 쿼리 하나뿐
    expect(body.results[0].snippet).toBe('청크 C')               // semantic-only → 청크 텍스트
  })

  test('hybrid 종단 RRF — keyword [A,B,C] / semantic [C,A,D] → [A,C,B,D], limit은 융합 뒤 적용', async () => {
    ;(kbSearch as jest.Mock).mockResolvedValue([hit('C', 0.9), hit('A', 0.5), hit('D', 0.1)])
    ;(prisma.recording.findMany as jest.Mock)
      .mockResolvedValueOnce([row('A', '2026-03-03'), row('B', '2026-02-02'), row('C', '2026-01-01')])  // keyword(createdAt desc)
      .mockResolvedValueOnce([row('C', '2026-01-01'), row('A', '2026-03-03'), row('D', '2026-02-02')])  // §T′
    const body = await (await GET(req('q=회의'))).json()
    expect(body.mode).toBe('hybrid')
    expect(body.results.map((r: { id: string }) => r.id)).toEqual(['A', 'C', 'B', 'D'])
    expect(body.results[0].matchedBy).toEqual(['keyword', 'semantic'])
    expect(body.results[2].matchedBy).toEqual(['keyword'])
    expect(body.results[3].matchedBy).toEqual(['semantic'])

    jest.clearAllMocks()
    _resetBreakerForTests()
    ;(verifyApiKey as jest.Mock).mockResolvedValue({ ok: true, key: { ...KEY_A } })
    ;(kbSearch as jest.Mock).mockResolvedValue([hit('C', 0.9), hit('A', 0.5), hit('D', 0.1)])
    ;(prisma.knowledgeSource.findMany as jest.Mock).mockResolvedValue([])
    ;(prisma.recording.findMany as jest.Mock)
      .mockResolvedValueOnce([row('A', '2026-03-03'), row('B', '2026-02-02'), row('C', '2026-01-01')])
      .mockResolvedValueOnce([row('C', '2026-01-01'), row('A', '2026-03-03'), row('D', '2026-02-02')])
    const limited = await (await GET(req('q=회의&limit=2'))).json()
    expect(limited.results.map((r: { id: string }) => r.id)).toEqual(['A', 'C'])
  })
})
