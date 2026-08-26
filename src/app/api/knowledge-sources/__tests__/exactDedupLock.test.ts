/**
 * task-006 QA 부가 검증 — Reviewer(REV-006) [LOW] "EXACT 중복 게이트가 checkDuplicate
 * 조회와 create 사이 트랜잭션이 없어 TOCTOU로 동일 EXACT 콘텐츠가 두 번 생성될 이론적
 * 여지" — developer 자체 지적 사항이었고 Reviewer도 LOW로 수용해 이번 QA의 필수
 * high_risk_areas 3건에는 포함되지 않았지만, Developer가 REV-006 대응과 병행해
 * `withUserLock('knowledge-dedup:'+userId, ...)`로 이미 닫아뒀기에(route.ts:174-201)
 * 이미 구축한 테스트 인프라로 저비용에 실행 검증까지 남겨둔다.
 *
 * 두 개의 거의 동시 POST(동일 EXACT 콘텐츠)를 흘려보내 락이 실제로 "조회→조건부 생성"
 * 구간을 직렬화하는지 확인한다 — 직렬화되면 두 번째 호출은 첫 번째가 만든 레코드를
 * 후보로 보게 되어 `created:false`로 정상 게이트되고, 오직 1건만 `prisma.create`된다.
 */
jest.mock('@/lib/auth', () => ({ auth: jest.fn() }))

jest.mock('@/lib/db', () => ({
  prisma: {
    knowledgeSource: { findMany: jest.fn(), create: jest.fn() },
    notebook: { findUnique: jest.fn() },
  },
}))

jest.mock('@/lib/vault/noteBuilder', () => ({
  knowledgeNoteBuilder: jest.fn().mockResolvedValue(undefined),
  removeKnowledgeNoteFile: jest.fn().mockResolvedValue(undefined),
}))

import { NextRequest } from 'next/server'
import { auth } from '@/lib/auth'
import { prisma } from '@/lib/db'
import { POST } from '../route'

const SESSION = { user: { id: 'user-1', email: 'owner@example.com', name: null, role: 'OWNER' } }
const SAME_CONTENT = '완전히 동일한 본문입니다. 동시에 두 번 POST됩니다.'

function jsonRequest(body: unknown): NextRequest {
  return new NextRequest('http://localhost/api/knowledge-sources', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  })
}

function flushMicrotasks(): Promise<void> {
  return new Promise((resolve) => setImmediate(resolve))
}

describe('EXACT 중복 게이트 TOCTOU — withUserLock 직렬화 검증(REV-006 [LOW] 수정 확인)', () => {
  beforeEach(() => {
    jest.clearAllMocks()
    ;(auth as jest.Mock).mockResolvedValue(SESSION)
  })

  test('동시에 도착한 두 EXACT-동일 POST 중 정확히 1건만 실제로 생성된다', async () => {
    // in-memory "DB" — findMany은 지금까지 create된 것만 반환(실제 DB의 read-your-writes를 흉내).
    const store: { id: string; title: string; content: string }[] = []
    let createGate: Promise<void> | null = null
    let releaseCreate: () => void = () => {}

    ;(prisma.knowledgeSource.findMany as jest.Mock).mockImplementation(async () => [...store])
    ;(prisma.knowledgeSource.create as jest.Mock).mockImplementation(
      async ({ data }: { data: { title: string; content: string } }) => {
        // 첫 번째 create만 인위적으로 지연시켜 두 요청이 겹치는 상황을 재현한다.
        if (createGate) await createGate
        const row = { id: `ks-${store.length + 1}`, ...data }
        store.push(row)
        return row
      },
    )

    const gatePromise = new Promise<void>((resolve) => {
      releaseCreate = resolve
    })

    const req1 = jsonRequest({ title: '문서 A', content: SAME_CONTENT })
    const req2 = jsonRequest({ title: '문서 B(동일 본문)', content: SAME_CONTENT })

    createGate = gatePromise
    const call1 = POST(req1)
    await flushMicrotasks()
    const call2 = POST(req2)
    await flushMicrotasks()

    releaseCreate()
    const [res1, res2] = await Promise.all([call1, call2])
    const [body1, body2] = await Promise.all([res1.json(), res2.json()])

    const createdResults = [body1, body2].filter((b) => b.created === true)
    const blockedResults = [body1, body2].filter((b) => b.created === false)

    // 락이 없었다면(TOCTOU) 둘 다 서로를 못 보고 created:true가 될 수 있었다 — 이제는
    // 정확히 1건만 생성되고 나머지는 duplicateCheck와 함께 차단돼야 한다.
    expect(createdResults).toHaveLength(1)
    expect(blockedResults).toHaveLength(1)
    expect(blockedResults[0].duplicateCheck.status).toBe('EXACT')
    expect(prisma.knowledgeSource.create).toHaveBeenCalledTimes(1)
  })
})
