/**
 * task-029 QA — S1(테넌트 경계 변이검증) + S2("가드패스" 회귀).
 *
 * keyword 레그를 0건으로 고정(`$queryRaw`가 항상 빈 배열)해 semantic 전용 시나리오를 만든다 —
 * §0의 "가드패스" 재현(원문이 "가드 패스"라 FULLTEXT/LIKE 둘 다 못 잡는다)과 §T′ 테넌트 확인
 * 쿼리를 같은 fixture로 검증한다. 인증(auth)·테넌트 필터(recording.findMany where)는 절대
 * mock으로 우회하지 않는다 — mock 대상은 kbSearch(외부 네트워크)와 prisma뿐이다.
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

interface DbRow {
  id: string
  title: string
  status: string
  createdAt: Date
  notebook: null
  transcript: { fullText: string }
}

function dbRow(id: string): DbRow {
  return {
    id,
    title: `녹음-${id}`,
    status: 'DONE',
    createdAt: new Date('2026-08-28T00:00:00.000Z'),
    notebook: null,
    transcript: { fullText: '그대로 가드 패스를 연습할거에요' },
  }
}

function req(qs: string): NextRequest {
  return new NextRequest(`http://localhost/api/search?${qs}`)
}

/** Qdrant hit — recordingId만 metadata에 있으면 되고, userId는 애초에 payload에 없다. */
function semHit(recordingId: string, score = 0.53) {
  return {
    id: `pt-${recordingId}`,
    score,
    text: 'SPEAKER_00: 그대로 가드 패스를 연습할거에요',
    metadata: { sourceType: 'recording', recordingId, startSec: 1, endSec: 2 },
  }
}

beforeEach(() => {
  jest.clearAllMocks()
  _resetBreakerForTests()
  process.env.AI_API_BASE = 'http://m4.test'
  process.env.AI_API_KEY = 'test-key'
  ;(auth as jest.Mock).mockResolvedValue(SESSION)
  ;(prisma.$queryRaw as jest.Mock).mockResolvedValue([]) // keyword 레그 0건 고정
})

describe('S2 — "가드패스" 회귀: keyword 0건 + semantic 히트 → 응답에 나온다', () => {
  test('semantic-only 히트가 결과에 나오고 matchedBy=[semantic], approximate=true', async () => {
    ;(kbSearch as jest.Mock).mockResolvedValue([semHit('rec-1')])
    ;(prisma.recording.findMany as jest.Mock).mockResolvedValue([dbRow('rec-1')])

    const res = await GET(req('q=가드패스'))
    const body = await res.json()

    expect(res.status).toBe(200)
    expect(body.results).toHaveLength(1)
    expect(body.results[0].recordingId).toBe('rec-1')
    expect(body.results[0].matchedBy).toEqual(['semantic'])
    expect(body.approximate).toBe(true)
  })
})

describe('S1 — 테넌트 경계: §T′ 확인 쿼리 where.userId', () => {
  test('[변이검증 대상] 정상 상태 — 확인 쿼리 where에 세션 userId가 실리고, 그 필터를 통과한 행만 응답에 남는다', async () => {
    ;(kbSearch as jest.Mock).mockResolvedValue([semHit('rec-mine')])
    ;(prisma.recording.findMany as jest.Mock).mockResolvedValue([dbRow('rec-mine')])

    const res = await GET(req('q=가드패스'))
    const body = await res.json()

    const confirmCall = (prisma.recording.findMany as jest.Mock).mock.calls[0][0]
    expect(confirmCall.where.userId).toBe('user-A')
    expect(confirmCall.where.id.in).toContain('rec-mine')
    expect(body.results.map((r: { recordingId: string }) => r.recordingId)).toEqual(['rec-mine'])
  })

  test('타인 소유로 확인되는 recordingId는 §T′ 확인 쿼리에서 걸러져 응답에 없다', async () => {
    // Qdrant payload에는 userId가 없으므로 타인 소유 recordingId가 hit로 오는 것 자체는
    // 막을 수 없다 — 방어선은 오직 §T′ DB 확인 쿼리(where.userId)뿐이다. 실제 DB라면
    // userId 불일치로 0건을 돌려주는 상황을, mock이 빈 배열을 돌려주는 것으로 재현한다.
    ;(kbSearch as jest.Mock).mockResolvedValue([semHit('rec-of-owner-B')])
    ;(prisma.recording.findMany as jest.Mock).mockResolvedValue([])

    const res = await GET(req('q=가드패스'))
    const raw = await res.text()
    const body = JSON.parse(raw)

    expect(res.status).toBe(200)
    expect(body.results).toEqual([])
    expect(raw).not.toContain('rec-of-owner-B')
    const confirmCall = (prisma.recording.findMany as jest.Mock).mock.calls[0][0]
    expect(confirmCall.where.userId).toBe('user-A')
  })
})
