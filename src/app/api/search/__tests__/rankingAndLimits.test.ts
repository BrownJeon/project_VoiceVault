/**
 * task-029 QA — S6(approximate) + S7(RESULT_LIMIT은 정렬 후 절단).
 */
jest.mock('@/lib/auth', () => ({ auth: jest.fn() }))
jest.mock('@/lib/db', () => ({
  prisma: {
    $queryRaw: jest.fn(),
    recording: { findMany: jest.fn() },
  },
}))
jest.mock('@/lib/ai/kbClient', () => ({
  ...jest.requireActual('@/lib/ai/kbClient'),
  kbSearch: jest.fn(),
}))

import { NextRequest } from 'next/server'
import { prisma } from '@/lib/db'
import { auth } from '@/lib/auth'
import { kbSearch } from '@/lib/ai/kbClient'
import { _resetBreakerForTests } from '@/lib/knowledge-api/semanticSearch'
import { GET } from '../route'

const SESSION = { user: { id: 'user-A', email: 'a@test.com', name: null, role: 'OWNER' } }

function req(qs: string): NextRequest {
  return new NextRequest(`http://localhost/api/search?${qs}`)
}

function dbRow(id: string) {
  return {
    id,
    title: `T-${id}`,
    status: 'DONE',
    createdAt: new Date('2026-01-01T00:00:00.000Z'),
    notebook: null,
    transcript: { fullText: 'x' },
  }
}

function semHit(recordingId: string, score: number) {
  return {
    id: `pt-${recordingId}`,
    score,
    text: 't',
    metadata: { sourceType: 'recording', recordingId, startSec: 1, endSec: 2 },
  }
}

beforeEach(() => {
  jest.clearAllMocks()
  _resetBreakerForTests()
  process.env.AI_API_BASE = 'http://m4.test'
  process.env.AI_API_KEY = 'test-key'
  ;(auth as jest.Mock).mockResolvedValue(SESSION)
})

describe('S6 — approximate: 결과 전체가 semantic-only일 때만 true', () => {
  test('keyword 0건 + semantic만 있으면 true', async () => {
    ;(prisma.$queryRaw as jest.Mock).mockResolvedValue([])
    ;(kbSearch as jest.Mock).mockResolvedValue([semHit('rec-1', 0.5)])
    ;(prisma.recording.findMany as jest.Mock).mockResolvedValue([dbRow('rec-1')])

    const body = await (await GET(req('q=아무거나'))).json()
    expect(body.approximate).toBe(true)
  })

  test('keyword 항목이 하나라도 섞이면 false(semantic-only 항목이 있어도)', async () => {
    ;(prisma.$queryRaw as jest.Mock).mockResolvedValueOnce([{ recordingId: 'rec-kw', score: 1 }])
    ;(kbSearch as jest.Mock).mockResolvedValue([semHit('rec-sem', 0.5)])
    ;(prisma.recording.findMany as jest.Mock)
      .mockResolvedValueOnce([dbRow('rec-kw')]) // keyword hydrate
      .mockResolvedValueOnce([dbRow('rec-sem')]) // §T′ 확인

    const body = await (await GET(req('q=아무거나'))).json()
    expect(body.approximate).toBe(false)
    expect(body.results.map((r: { recordingId: string }) => r.recordingId).sort()).toEqual(['rec-kw', 'rec-sem'])
  })

  test('keyword-only(semantic 0건)면 false', async () => {
    ;(prisma.$queryRaw as jest.Mock).mockResolvedValueOnce([{ recordingId: 'rec-kw', score: 1 }])
    ;(kbSearch as jest.Mock).mockResolvedValue([])
    ;(prisma.recording.findMany as jest.Mock).mockResolvedValueOnce([dbRow('rec-kw')])

    const body = await (await GET(req('q=아무거나'))).json()
    expect(body.approximate).toBe(false)
  })

  test('결과 0건이면 false(빈 결과를 근사라고 부르지 않는다)', async () => {
    ;(prisma.$queryRaw as jest.Mock).mockResolvedValue([])
    ;(kbSearch as jest.Mock).mockResolvedValue([])

    const body = await (await GET(req('q=아무거나'))).json()
    expect(body.results).toEqual([])
    expect(body.approximate).toBe(false)
  })
})

describe('S7 — RESULT_LIMIT(50)은 RRF 정렬 이후에 적용된다', () => {
  test('원본 keyword 순위 꼴찌(rec-59)가 semantic 부스트로 1위가 되어 상위 50에 남고, 정렬 후 순위 밖(rec-58)은 잘린다', async () => {
    // keyword: rec-0(최고점 60) .. rec-59(최저점 1), 60개 — groupByMaxScore가 score desc로 정렬한다.
    const hits = Array.from({ length: 60 }, (_, i) => ({ recordingId: `rec-${i}`, score: 60 - i }))
    ;(prisma.$queryRaw as jest.Mock).mockResolvedValue(hits) // fulltextSearch 1회 호출분
    ;(prisma.recording.findMany as jest.Mock)
      .mockResolvedValueOnce(hits.map((h) => dbRow(h.recordingId))) // keyword hydrate(순서 무관)
      .mockResolvedValueOnce([dbRow('rec-59')]) // §T′ 확인 — semantic 히트가 가리키는 rec-59만 DB에 존재 확인됨

    // semantic: rec-59 하나만, 유일한 semantic 히트라 랭크 1위(i=0)
    ;(kbSearch as jest.Mock).mockResolvedValue([semHit('rec-59', 0.99)])

    const body = await (await GET(req('q=가드패스'))).json() // 기본 hybrid, 60자 넘는 짧은 토큰 없음

    const ids = body.results.map((r: { recordingId: string }) => r.recordingId)
    expect(body.results).toHaveLength(50)
    expect(ids[0]).toBe('rec-59') // 원래 keyword 꼴찌 → 정렬 후 1위로 상승
    expect(ids).not.toContain('rec-58') // 정렬 후 순위 밖으로 밀려 잘림 — "정렬 전 절단"이었다면 반대로 살아남았을 항목
    expect(ids).toContain('rec-48') // 절단 경계 안쪽은 그대로 유지
  })
})
