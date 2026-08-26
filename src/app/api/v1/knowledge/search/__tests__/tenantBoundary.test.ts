/**
 * REV-007 CRITICAL-1 재발 방지 회귀 테스트 — "notebookId/tags scope가 무제한(null)인 키라도
 * `key.issuerUserId` 밖의 다른 사용자 데이터는 절대 후보 pool에 들어오지 않는다"를 직접
 * 증명한다(Leader 지시: "issuerUserId가 다른 사용자의 notebookId/데이터는 scope='무제한'
 * 키로도 절대 조회/게시되지 않는다"). 라이브 DB가 없어 실제 재현은 불가능하므로, 여기서는
 * `prisma.recording.findMany`/`prisma.knowledgeSource.findMany`에 실제로 전달되는 `where`
 * 절에 `userId: key.issuerUserId`가 **항상** 포함되는지를 mock으로 가로채 검증한다 — 이
 * 필터가 있으면 실제 MariaDB는 다른 사용자 소유 row를 애초에 후보로 반환하지 않는다.
 */
jest.mock('@/lib/knowledge-api/apiKey', () => ({
  verifyApiKey: jest.fn(),
}))

jest.mock('@/lib/db', () => ({
  prisma: {
    recording: { findMany: jest.fn() },
    knowledgeSource: { findMany: jest.fn() },
  },
}))

import { NextRequest } from 'next/server'
import { prisma } from '@/lib/db'
import { verifyApiKey } from '@/lib/knowledge-api/apiKey'
import { GET } from '../route'

const UNRESTRICTED_KEY = {
  id: 'key-1',
  projectName: 'bjj',
  issuerUserId: 'owner-A',
  allowedNotebookIds: null, // 무제한
  allowedTags: null, // 무제한
  canPublish: false,
}

function searchRequest(qs: string): NextRequest {
  return new NextRequest(`http://localhost/api/v1/knowledge/search?${qs}`, {
    headers: { 'x-api-key': 'vvk_test' },
  })
}

describe('search — 테넌트 경계(§T): scope가 무제한이어도 issuerUserId 밖으로 절대 확장되지 않는다', () => {
  beforeEach(() => {
    jest.clearAllMocks()
    ;(verifyApiKey as jest.Mock).mockResolvedValue({ ok: true, key: UNRESTRICTED_KEY })
    ;(prisma.recording.findMany as jest.Mock).mockResolvedValue([])
    ;(prisma.knowledgeSource.findMany as jest.Mock).mockResolvedValue([])
  })

  test('notebookId/tags 파라미터를 전혀 안 줘도 Recording 쿼리 where에 issuerUserId가 항상 포함된다', async () => {
    await GET(searchRequest('q=회의'))

    const call = (prisma.recording.findMany as jest.Mock).mock.calls[0][0]
    expect(call.where.userId).toBe('owner-A')
  })

  test('KnowledgeSource 쿼리 where에도 issuerUserId가 항상 포함된다', async () => {
    await GET(searchRequest('q=회의'))

    const call = (prisma.knowledgeSource.findMany as jest.Mock).mock.calls[0][0]
    expect(call.where.userId).toBe('owner-A')
  })

  test('scope가 무제한이라 notebookId 파라미터도 없이 검색해도, 쿼리 자체가 다른 사용자 userId로 확장되지 않는다(타 사용자 id를 흉내낸 값이 where에 등장하지 않음)', async () => {
    await GET(searchRequest('q=아무거나'))

    const recCall = (prisma.recording.findMany as jest.Mock).mock.calls[0][0]
    const ksCall = (prisma.knowledgeSource.findMany as jest.Mock).mock.calls[0][0]
    expect(recCall.where.userId).not.toBe('owner-B')
    expect(ksCall.where.userId).not.toBe('owner-B')
    expect(recCall.where.userId).toBe(UNRESTRICTED_KEY.issuerUserId)
    expect(ksCall.where.userId).toBe(UNRESTRICTED_KEY.issuerUserId)
  })

  test('notebookId 파라미터를 지정해도 issuerUserId 필터가 사라지지 않는다(AND로 유지)', async () => {
    await GET(searchRequest('q=회의&notebookId=nb-1'))

    const call = (prisma.recording.findMany as jest.Mock).mock.calls[0][0]
    expect(call.where.userId).toBe('owner-A')
    expect(call.where.notebookId).toBe('nb-1')
  })
})

describe('search — HIGH 대응: 응답 tags 필드가 allowedTags scope로 다시 걸러진다', () => {
  test('여러 태그 중 하나만 scope 안에 있어도 항목은 노출되지만, 응답 tags에는 scope 안 태그만 남는다', async () => {
    const scopedKey = { ...UNRESTRICTED_KEY, allowedTags: ['public'] }
    ;(verifyApiKey as jest.Mock).mockResolvedValue({ ok: true, key: scopedKey })
    ;(prisma.recording.findMany as jest.Mock).mockResolvedValue([
      {
        id: 'rec-1',
        title: '민감 회의',
        createdAt: new Date('2026-01-01'),
        notebookId: null,
        notebook: null,
        tags: [{ tag: { name: 'public' } }, { tag: { name: 'therapy-notes' } }],
        transcript: { fullText: '내용' },
      },
    ])
    ;(prisma.knowledgeSource.findMany as jest.Mock).mockResolvedValue([])

    const res = await GET(searchRequest('q=회의'))
    const body = (await res.json()) as { results: { tags: string[] }[] }

    expect(body.results).toHaveLength(1)
    expect(body.results[0].tags).toEqual(['public'])
    expect(body.results[0].tags).not.toContain('therapy-notes')
  })
})
