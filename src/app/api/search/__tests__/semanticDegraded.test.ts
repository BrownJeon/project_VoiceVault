/**
 * task-029 QA — S4(semantic 실패 5종 → 항상 200) + S5(degraded.transient 판정).
 * 불변식 2: 화면 검색은 "의미검색을 조건으로 건 요청"이 아니므로 semantic이 어떤 이유로
 * 죽어도 503을 내지 않는다 — 항상 200 + keyword 결과 + degraded 안내.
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
import { kbSearch, KbHttpError } from '@/lib/ai/kbClient'
import { _resetBreakerForTests } from '@/lib/knowledge-api/semanticSearch'
import { GET } from '../route'

const SESSION_OWNER = { user: { id: 'user-A', email: 'a@test.com', name: null, role: 'OWNER' } }
const SESSION_MEMBER = { user: { id: 'user-B', email: 'b@test.com', name: null, role: 'MEMBER' } }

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
  _resetBreakerForTests()
  process.env.AI_API_BASE = 'http://m4.test'
  process.env.AI_API_KEY = 'test-key'
  // keyword 레그는 항상 1건 성공 — semantic이 죽어도 이 결과는 살아남아야 한다.
  ;(prisma.$queryRaw as jest.Mock).mockResolvedValue([{ recordingId: 'rec-kw', score: 1 }])
  ;(prisma.recording.findMany as jest.Mock).mockResolvedValue([dbRow('rec-kw')])
})

async function assertDegraded200(res: Response, reason: string, transientExpected: boolean) {
  expect(res.status).toBe(200) // 절대 503이 아니다
  const body = await res.json()
  expect(body.mode).toBe('keyword') // 강등되면 유효 모드는 keyword로 떨어진다
  expect(body.degraded.reason).toBe(reason)
  expect(body.degraded.transient).toBe(transientExpected)
  expect(body.results).toHaveLength(1) // keyword 결과는 그대로 살아있다
  expect(body.results[0].recordingId).toBe('rec-kw')
  return body
}

describe('S4/S5 — semantic 실패 5종: 전부 200 + keyword 결과 유지 + degraded.transient 정확', () => {
  test('SEMANTIC_TIMEOUT(transient=true) — AbortError', async () => {
    ;(auth as jest.Mock).mockResolvedValue(SESSION_OWNER)
    const abort = new Error('aborted')
    abort.name = 'AbortError'
    ;(kbSearch as jest.Mock).mockRejectedValue(abort)

    await assertDegraded200(await GET(req('q=가드패스')), 'SEMANTIC_TIMEOUT', true)
  })

  test('SEMANTIC_UPSTREAM_ERROR(transient=true) — KbHttpError(502)', async () => {
    ;(auth as jest.Mock).mockResolvedValue(SESSION_OWNER)
    ;(kbSearch as jest.Mock).mockRejectedValue(new KbHttpError('/v1/kb/x/search', 502, 'bad'))

    await assertDegraded200(await GET(req('q=가드패스')), 'SEMANTIC_UPSTREAM_ERROR', true)
  })

  test('SEMANTIC_CIRCUIT_OPEN(transient=true) — 연속 3회 실패 후 4번째는 kbSearch 미호출', async () => {
    ;(auth as jest.Mock).mockResolvedValue(SESSION_OWNER)
    ;(kbSearch as jest.Mock).mockRejectedValue(new KbHttpError('/v1/kb/x/search', 502, 'bad'))
    for (let i = 0; i < 3; i++) await GET(req('q=가드패스'))
    expect(kbSearch).toHaveBeenCalledTimes(3)

    const res = await GET(req('q=가드패스'))
    expect(kbSearch).toHaveBeenCalledTimes(3) // 4번째는 브레이커가 막아 호출하지 않는다
    await assertDegraded200(res, 'SEMANTIC_CIRCUIT_OPEN', true)
  })

  test('SEMANTIC_NOT_CONFIGURED(transient=false) — AI_API_KEY 미설정', async () => {
    ;(auth as jest.Mock).mockResolvedValue(SESSION_OWNER)
    delete process.env.AI_API_KEY

    const res = await GET(req('q=가드패스'))
    expect(kbSearch).not.toHaveBeenCalled() // 네트워크 호출 0회
    await assertDegraded200(res, 'SEMANTIC_NOT_CONFIGURED', false)
  })

  test('SEMANTIC_NOT_INDEXED_FOR_ISSUER(transient=false) — 비OWNER(MEMBER) 세션', async () => {
    ;(auth as jest.Mock).mockResolvedValue(SESSION_MEMBER)

    const res = await GET(req('q=가드패스'))
    expect(kbSearch).not.toHaveBeenCalled() // MEMBER는 애초에 색인 대상이 아니라 호출하지 않는다
    await assertDegraded200(res, 'SEMANTIC_NOT_INDEXED_FOR_ISSUER', false)
  })
})
