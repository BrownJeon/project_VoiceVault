/**
 * REV-007 CRITICAL-1/CRITICAL-2 재발 방지 회귀 테스트.
 *
 * CRITICAL-1: notebookId가 scope(allowedNotebookIds)를 통과하더라도, 그 notebook이 이
 * 키를 발급한 사용자(issuerUserId) 소유가 아니면 게시가 거부되어야 한다 — "존재하지 않음"과
 * "다른 사용자 소유"를 같은 메시지로 응답해 정보 유출도 막는다.
 *
 * CRITICAL-2: 중복 감지(checkDuplicate) 후보 쿼리가 notebookId로 좁혀져야 한다 — 그렇지
 * 않으면 scope 밖(같은 사용자의 다른 노트북) 문서의 제목+ID가 duplicateCheck로 유출된다.
 */
jest.mock('@/lib/knowledge-api/apiKey', () => ({
  verifyApiKey: jest.fn(),
}))

jest.mock('@/lib/db', () => ({
  prisma: {
    notebook: { findUnique: jest.fn() },
    knowledgeSource: { findMany: jest.fn(), create: jest.fn() },
  },
}))

jest.mock('@/lib/vault/noteBuilder', () => ({
  knowledgeNoteBuilder: jest.fn().mockResolvedValue(undefined),
}))

jest.mock('@/app/api/knowledge-sources/_lib/tags', () => ({
  attachTagNames: jest.fn().mockResolvedValue(undefined),
}))

import { NextRequest } from 'next/server'
import { prisma } from '@/lib/db'
import { verifyApiKey } from '@/lib/knowledge-api/apiKey'
import { POST } from '../route'

const PUBLISH_KEY = {
  id: 'key-1',
  projectName: 'bjj',
  issuerUserId: 'owner-A',
  allowedNotebookIds: null, // 무제한 — CRITICAL-1이 이 상태에서도 경계를 지키는지가 핵심
  allowedTags: null,
  canPublish: true,
}

function publishRequest(body: unknown): NextRequest {
  return new NextRequest('http://localhost/api/v1/knowledge/publish', {
    method: 'POST',
    headers: { 'x-api-key': 'vvk_test', 'content-type': 'application/json' },
    body: JSON.stringify(body),
  })
}

describe('publish — CRITICAL-1: notebookId가 issuerUserId 소유가 아니면 거부(scope 통과 여부 무관)', () => {
  beforeEach(() => {
    jest.clearAllMocks()
    ;(verifyApiKey as jest.Mock).mockResolvedValue({ ok: true, key: PUBLISH_KEY })
  })

  test('notebook이 다른 사용자(owner-B) 소유면 400 + "존재하지 않음"과 동일한 메시지, create는 절대 호출되지 않는다', async () => {
    ;(prisma.notebook.findUnique as jest.Mock).mockResolvedValue({ id: 'nb-B', userId: 'owner-B' })

    const res = await POST(publishRequest({ title: '제목', content: '충분히 긴 본문 내용입니다.', notebookId: 'nb-B' }))
    const body = (await res.json()) as { ok: boolean; error: string }

    expect(res.status).toBe(400)
    expect(body.error).toBe('notebookId가 존재하지 않습니다')
    expect(prisma.knowledgeSource.create).not.toHaveBeenCalled()
  })

  test('notebook이 아예 존재하지 않을 때와 동일한 메시지를 반환한다(타 사용자 notebookId 존재 여부를 흘리지 않기 위함)', async () => {
    ;(prisma.notebook.findUnique as jest.Mock).mockResolvedValue(null)

    const res = await POST(publishRequest({ title: '제목', content: '충분히 긴 본문 내용입니다.', notebookId: 'nb-nonexistent' }))
    const body = (await res.json()) as { ok: boolean; error: string }

    expect(res.status).toBe(400)
    expect(body.error).toBe('notebookId가 존재하지 않습니다')
  })

  test('notebook이 issuerUserId 소유면 정상 게시되고, 저장되는 userId는 항상 key.issuerUserId다', async () => {
    ;(prisma.notebook.findUnique as jest.Mock).mockResolvedValue({ id: 'nb-A', userId: 'owner-A' })
    ;(prisma.knowledgeSource.findMany as jest.Mock).mockResolvedValue([])
    ;(prisma.knowledgeSource.create as jest.Mock).mockResolvedValue({ id: 'ks-1', userId: 'owner-A', notebookId: 'nb-A' })

    const res = await POST(publishRequest({ title: '제목', content: '충분히 긴 본문 내용입니다.', notebookId: 'nb-A' }))
    const body = (await res.json()) as { ok: boolean; created: boolean }

    expect(res.status).toBe(201)
    expect(body.created).toBe(true)
    expect(prisma.knowledgeSource.create).toHaveBeenCalledWith(
      expect.objectContaining({ data: expect.objectContaining({ userId: 'owner-A', notebookId: 'nb-A' }) }),
    )
  })
})

describe('publish — CRITICAL-2: 중복 감지 후보 쿼리가 notebookId로 좁혀진다', () => {
  beforeEach(() => {
    jest.clearAllMocks()
    ;(verifyApiKey as jest.Mock).mockResolvedValue({ ok: true, key: PUBLISH_KEY })
    ;(prisma.notebook.findUnique as jest.Mock).mockResolvedValue({ id: 'nb-A', userId: 'owner-A' })
    ;(prisma.knowledgeSource.findMany as jest.Mock).mockResolvedValue([])
    ;(prisma.knowledgeSource.create as jest.Mock).mockResolvedValue({ id: 'ks-1', userId: 'owner-A', notebookId: 'nb-A' })
  })

  test('dedup 후보 조회 where에 userId뿐 아니라 notebookId도 포함된다(Phase 5는 userId만 — 이 경로는 다름)', async () => {
    await POST(publishRequest({ title: '제목', content: '충분히 긴 본문 내용입니다.', notebookId: 'nb-A' }))

    const call = (prisma.knowledgeSource.findMany as jest.Mock).mock.calls[0][0]
    expect(call.where).toEqual({ userId: 'owner-A', notebookId: 'nb-A' })
  })
})
