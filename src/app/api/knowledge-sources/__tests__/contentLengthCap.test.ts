/**
 * task-006 QA 검증 — Reviewer(REV-006) high_risk_areas #3 + [LOW] title 길이 검증.
 *
 * 원래 목적: "500,000자(MAX_CONTENT_CHARS) 상한이 FILE_UPLOAD 파싱 경로에만 있고
 * MANUAL(JSON) 생성/PATCH 수정 경로에는 없다"는 지적을 실제로 재현하는 것이었다.
 * QA가 이 테스트를 처음 작성했을 때는 실제로 재현됐다(POST/PATCH 둘 다 절단 없이
 * 원본 길이 그대로 `prisma.create`/`update`에 전달됨을 실행으로 확인). 작성 도중
 * Developer가 REV-006 [MEDIUM] 대응으로 `parseJsonInput`/PATCH 양쪽에
 * `fileParse.ts`와 동일한 `MAX_CONTENT_CHARS` 절단(+`truncated` 플래그)을 적용했고,
 * 겸사겸사 [LOW] title 길이 검증(`_lib/validation.ts`의 `titleLengthError`,
 * `MAX_TITLE_CHARS=191`)도 함께 추가했다. 이 테스트는 이제 그 수정이 실제로
 * 동작하는지를 검증하는 **회귀 테스트**로 전환됐다.
 *
 * `POST`/`PATCH` 라우트 핸들러를 직접 호출한다(코드 읽기가 아니라 실행 증거).
 * `@/lib/auth`·`@/lib/db`·`@/lib/vault/noteBuilder`만 mock하고(DB 인증 플러그인
 * 문제로 실 DB는 여전히 불가 — task-002~006 공통 환경 제약) 나머지 라우트 로직은
 * 실제 프로덕션 코드 그대로 실행한다.
 */
jest.mock('@/lib/auth', () => ({ auth: jest.fn() }))

jest.mock('@/lib/db', () => ({
  prisma: {
    knowledgeSource: {
      findMany: jest.fn(),
      create: jest.fn(),
      findUnique: jest.fn(),
      update: jest.fn(),
    },
    notebook: { findUnique: jest.fn() },
  },
}))

// vault 연동은 이 테스트의 관심사가 아니다 — fire-and-forget 호출이 실제 DB/fs를
// 건드리지 않도록 완전히 대체한다.
jest.mock('@/lib/vault/noteBuilder', () => ({
  knowledgeNoteBuilder: jest.fn().mockResolvedValue(undefined),
  removeKnowledgeNoteFile: jest.fn().mockResolvedValue(undefined),
}))

import { NextRequest } from 'next/server'
import { auth } from '@/lib/auth'
import { prisma } from '@/lib/db'
import { MAX_CONTENT_CHARS } from '@/lib/knowledge/fileParse'
import { MAX_TITLE_CHARS } from '../_lib/validation'
import { POST } from '../route'
import { PATCH } from '../[id]/route'

const SESSION = { user: { id: 'user-1', email: 'owner@example.com', name: null, role: 'OWNER' } }

function jsonRequest(url: string, method: string, body: unknown): NextRequest {
  return new NextRequest(url, {
    method,
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  })
}

describe('content 길이 상한 + title 길이 검증 — MANUAL POST/PATCH 경로 실행 검증(REV-006 수정 회귀 테스트)', () => {
  beforeEach(() => {
    jest.clearAllMocks()
    ;(auth as jest.Mock).mockResolvedValue(SESSION)
    ;(prisma.knowledgeSource.findMany as jest.Mock).mockResolvedValue([]) // 중복 후보 없음 — 이 파일의 관심사 밖
  })

  test('POST(MANUAL, JSON) — 500,000자 초과 content는 절단되고 truncated:true로 응답한다', async () => {
    const longContent = 'a'.repeat(MAX_CONTENT_CHARS + 12345)
    ;(prisma.knowledgeSource.create as jest.Mock).mockImplementation(
      async ({ data }: { data: Record<string, unknown> }) => ({
        id: 'ks-new-1',
        ...data,
        createdAt: new Date('2026-08-26T00:00:00Z'),
      }),
    )

    const req = jsonRequest('http://localhost/api/knowledge-sources', 'POST', {
      title: '아주 긴 문서',
      content: longContent,
    })
    const res = await POST(req)
    const body = await res.json()

    expect(res.status).toBe(201)
    const createArg = (prisma.knowledgeSource.create as jest.Mock).mock.calls[0][0] as { data: { content: string } }
    expect(createArg.data.content.length).toBe(MAX_CONTENT_CHARS) // fileParse.ts와 동일하게 정확히 상한까지만
    expect(body.truncated).toBe(true)
  })

  test('POST — 상한 이하 content는 절단되지 않고 truncated:false다', async () => {
    const okContent = 'a'.repeat(MAX_CONTENT_CHARS) // 경계값(포함)
    ;(prisma.knowledgeSource.create as jest.Mock).mockImplementation(
      async ({ data }: { data: Record<string, unknown> }) => ({ id: 'ks-2', ...data, createdAt: new Date() }),
    )
    const req = jsonRequest('http://localhost/api/knowledge-sources', 'POST', { title: '정상 문서', content: okContent })
    const res = await POST(req)
    const body = await res.json()

    expect(res.status).toBe(201)
    const createArg = (prisma.knowledgeSource.create as jest.Mock).mock.calls[0][0] as { data: { content: string } }
    expect(createArg.data.content.length).toBe(MAX_CONTENT_CHARS)
    expect(body.truncated).toBe(false)
  })

  test('PATCH — 500,000자 초과 content는 절단되고 truncated:true로 응답한다', async () => {
    ;(prisma.knowledgeSource.findUnique as jest.Mock).mockResolvedValue({ id: 'ks-1', userId: 'user-1' })
    ;(prisma.knowledgeSource.update as jest.Mock).mockImplementation(
      async ({ data }: { data: Record<string, unknown> }) => ({ id: 'ks-1', userId: 'user-1', ...data }),
    )

    const longContent = 'b'.repeat(MAX_CONTENT_CHARS + 999)
    const req = jsonRequest('http://localhost/api/knowledge-sources/ks-1', 'PATCH', { content: longContent })
    const res = await PATCH(req, { params: Promise.resolve({ id: 'ks-1' }) })
    const body = await res.json()

    expect(res.status).toBe(200)
    const updateArg = (prisma.knowledgeSource.update as jest.Mock).mock.calls[0][0] as { data: { content: string } }
    expect(updateArg.data.content.length).toBe(MAX_CONTENT_CHARS)
    expect(body.truncated).toBe(true)
  })

  test('POST — title이 MAX_TITLE_CHARS(191자)를 초과하면 400으로 우아하게 거부된다(REV-006 [LOW])', async () => {
    const longTitle = '가'.repeat(MAX_TITLE_CHARS + 1)
    const req = jsonRequest('http://localhost/api/knowledge-sources', 'POST', { title: longTitle, content: '본문' })
    const res = await POST(req)
    const body = await res.json()

    expect(res.status).toBe(400)
    expect(body.ok).toBe(false)
    expect(prisma.knowledgeSource.create).not.toHaveBeenCalled() // DB에 닿기 전에 거부됨
  })

  test('PATCH — title이 MAX_TITLE_CHARS(191자)를 초과하면 400으로 우아하게 거부된다', async () => {
    ;(prisma.knowledgeSource.findUnique as jest.Mock).mockResolvedValue({ id: 'ks-1', userId: 'user-1' })
    const longTitle = '나'.repeat(MAX_TITLE_CHARS + 1)
    const req = jsonRequest('http://localhost/api/knowledge-sources/ks-1', 'PATCH', { title: longTitle })
    const res = await PATCH(req, { params: Promise.resolve({ id: 'ks-1' }) })
    const body = await res.json()

    expect(res.status).toBe(400)
    expect(body.ok).toBe(false)
    expect(prisma.knowledgeSource.update).not.toHaveBeenCalled()
  })

  test('POST — 정확히 MAX_TITLE_CHARS(191자)인 title은 통과한다(경계값)', async () => {
    ;(prisma.knowledgeSource.create as jest.Mock).mockImplementation(
      async ({ data }: { data: Record<string, unknown> }) => ({ id: 'ks-3', ...data, createdAt: new Date() }),
    )
    const boundaryTitle = '다'.repeat(MAX_TITLE_CHARS)
    const req = jsonRequest('http://localhost/api/knowledge-sources', 'POST', { title: boundaryTitle, content: '본문' })
    const res = await POST(req)
    expect(res.status).toBe(201)
  })

  test('대조군 — FILE_UPLOAD 경로(fileParse.ts)와 MANUAL/PATCH 경로가 동일한 MAX_CONTENT_CHARS 상수를 공유한다', () => {
    expect(MAX_CONTENT_CHARS).toBe(500_000)
    expect(MAX_TITLE_CHARS).toBe(191)
  })
})
