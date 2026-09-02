/**
 * task-029 QA — S3(mode=keyword 하위호환). 불변식 3: keyword-only 경로의 결과·순서는
 * 기존과 완전히 동일해야 한다(FULLTEXT score desc / LIKE createdAt desc, 재정렬 금지).
 *
 * `keywordLeg`는 raw SQL 순서(`hits`)를 기준으로 응답을 다시 조립하고, `recording.findMany`가
 * 돌려주는 순서는 무시한다 — 그래서 각 테스트는 일부러 hydrate 결과를 raw hits와 다른 순서로
 * 돌려줘서 "정렬 기준이 SQL 순서인지, findMany 반환 순서인지"를 구분해 검증한다.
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

beforeEach(() => {
  jest.clearAllMocks()
  ;(auth as jest.Mock).mockResolvedValue(SESSION)
})

describe('S3 — FULLTEXT score desc 경로', () => {
  test('recording.findMany이 뒤섞인 순서로 돌려줘도 결과는 raw score 내림차순 그대로다', async () => {
    // q='가드패스'(4자, 짧은 토큰 없음) → booleanQuery 존재 → fulltextSearch 먼저 시도.
    ;(prisma.$queryRaw as jest.Mock).mockResolvedValueOnce([
      { recordingId: 'rec-c', score: 1.0 },
      { recordingId: 'rec-a', score: 5.0 },
      { recordingId: 'rec-b', score: 3.0 },
    ])
    // hydrate 응답은 일부러 알파벳 순서로 — 실제 DB는 findMany 반환 순서를 보장하지 않는다.
    ;(prisma.recording.findMany as jest.Mock).mockResolvedValueOnce([dbRow('rec-a'), dbRow('rec-b'), dbRow('rec-c')])

    const body = await (await GET(req('q=가드패스&mode=keyword'))).json()

    expect(body.mode).toBe('keyword')
    expect(body.keywordMode).toBe('fulltext')
    expect(body.results.map((r: { recordingId: string }) => r.recordingId)).toEqual(['rec-a', 'rec-b', 'rec-c'])
    expect(body.results.map((r: { score: number }) => r.score)).toEqual([5.0, 3.0, 1.0])
    expect(kbSearch).not.toHaveBeenCalled()
  })
})

describe('S3 — LIKE createdAt desc 경로', () => {
  test('트리거(b): FULLTEXT 0건 → LIKE 폴백, 결과는 likeSearch가 준 순서(=SQL createdAt desc) 그대로', async () => {
    ;(prisma.$queryRaw as jest.Mock)
      .mockResolvedValueOnce([]) // fulltextSearch 0건
      .mockResolvedValueOnce([{ id: 'rec-new' }, { id: 'rec-mid' }, { id: 'rec-old' }]) // likeSearch(SQL이 이미 createdAt desc)
    ;(prisma.recording.findMany as jest.Mock).mockResolvedValueOnce([dbRow('rec-old'), dbRow('rec-new'), dbRow('rec-mid')])

    const body = await (await GET(req('q=가드패스&mode=keyword'))).json()

    expect(body.keywordMode).toBe('like')
    expect(body.results.map((r: { recordingId: string }) => r.recordingId)).toEqual(['rec-new', 'rec-mid', 'rec-old'])
    expect(body.results.every((r: { score: number }) => r.score === 0)).toBe(true)
  })

  test('트리거(a): 짧은 토큰(min_token_size 미만) → 바로 LIKE, FULLTEXT는 아예 안 돈다', async () => {
    ;(prisma.$queryRaw as jest.Mock).mockResolvedValueOnce([{ id: 'rec-1' }])
    ;(prisma.recording.findMany as jest.Mock).mockResolvedValueOnce([dbRow('rec-1')])

    const body = await (await GET(req('q=가&mode=keyword'))).json() // 1글자 토큰 → hasShortToken

    expect(body.keywordMode).toBe('like')
    expect((prisma.$queryRaw as jest.Mock).mock.calls).toHaveLength(1) // fulltextSearch 호출 없음
    expect(body.results.map((r: { recordingId: string }) => r.recordingId)).toEqual(['rec-1'])
  })
})

test('S3 — mode=keyword에서는 semantic 네트워크 호출이 0회다', async () => {
  ;(auth as jest.Mock).mockResolvedValue(SESSION)
  ;(prisma.$queryRaw as jest.Mock).mockResolvedValueOnce([{ recordingId: 'rec-a', score: 1 }])
  ;(prisma.recording.findMany as jest.Mock).mockResolvedValueOnce([dbRow('rec-a')])

  await GET(req('q=가드패스&mode=keyword'))

  expect(kbSearch).not.toHaveBeenCalled()
})
