/**
 * 검증용 — mode=keyword 하위호환 차등 테스트.
 * git HEAD의 옛 라우트와 새 라우트(mode=keyword)를 같은 mock DB·같은 무작위 픽스처로 돌려
 * ① prisma에 전달된 인자(where/select/take/orderBy)와 ② 응답 JSON(신규 additive 필드 제외)이
 * 완전히 같은지 비교한다.
 */
jest.mock('@/lib/knowledge-api/apiKey', () => ({ verifyApiKey: jest.fn() }))
jest.mock('@/lib/db', () => ({
  prisma: { recording: { findMany: jest.fn() }, knowledgeSource: { findMany: jest.fn() } },
}))
jest.mock('@/lib/ai/kbClient', () => ({
  ASK_KB_COLLECTION: 'docs.voicevault',
  kbSearch: jest.fn(),
}))

import { NextRequest } from 'next/server'
import { prisma } from '@/lib/db'
import { verifyApiKey } from '@/lib/knowledge-api/apiKey'
import { kbSearch } from '@/lib/ai/kbClient'
import { GET as NEW_GET } from '../route'
import { GET as OLD_GET } from './oldRoute.baseline'

// 결정적 난수(mulberry32) — 실패를 재현할 수 있어야 한다.
function rng(seed: number) {
  return () => {
    seed |= 0
    seed = (seed + 0x6d2b79f5) | 0
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

const TAGS = ['public', 'bjj', 'therapy-notes', 'project.a', 'project.b']
const NOTEBOOKS: (string | null)[] = ['nb-1', 'nb-2', 'nb-3', null]
// 동일 createdAt을 일부러 많이 만들어 stable sort 의존 순서까지 비교한다.
const DATES = ['2026-01-01', '2026-01-01', '2026-02-02', '2026-02-02', '2026-03-03']

function makeFixtures(r: () => number) {
  const pick = <T,>(a: readonly T[]) => a[Math.floor(r() * a.length)]
  const recordings = Array.from({ length: 12 }, (_, i) => ({
    id: `rec-${i}`,
    title: `녹음 ${i} 회의`,
    createdAt: new Date(pick(DATES)),
    notebookId: pick(NOTEBOOKS),
    notebook: null as { id: string; name: string } | null,
    tags: [{ tag: { name: pick(TAGS) } }, { tag: { name: pick(TAGS) } }],
    transcript: r() > 0.3 ? { fullText: `전사 본문 ${i} 회의 내용 가드 패스` } : null,
  }))
  for (const rec of recordings) {
    if (rec.notebookId) rec.notebook = { id: rec.notebookId, name: `북 ${rec.notebookId}` }
  }
  const knowledgeSources = Array.from({ length: 9 }, (_, i) => ({
    id: `ks-${i}`,
    title: `지식 ${i} 회의`,
    content: `지식 본문 ${i} 회의 자료`,
    sourceType: pick(['MANUAL', 'URL', 'FILE_UPLOAD']),
    originRef: r() > 0.5 ? `https://example.test/${i}` : null,
    createdAt: new Date(pick(DATES)),
    notebookId: pick(NOTEBOOKS),
    notebook: null as { id: string; name: string } | null,
    tags: [{ tag: { name: pick(TAGS) } }],
  }))
  for (const ks of knowledgeSources) {
    if (ks.notebookId) ks.notebook = { id: ks.notebookId, name: `북 ${ks.notebookId}` }
  }
  return { recordings, knowledgeSources }
}

const KEYS = [
  { id: 'k1', projectName: 'p', issuerUserId: 'owner-A', issuerRole: 'OWNER', allowedNotebookIds: null, allowedTags: null, canPublish: false },
  { id: 'k2', projectName: 'p', issuerUserId: 'owner-A', issuerRole: 'OWNER', allowedNotebookIds: ['nb-1', 'nb-2'], allowedTags: null, canPublish: false },
  { id: 'k3', projectName: 'p', issuerUserId: 'owner-A', issuerRole: 'OWNER', allowedNotebookIds: null, allowedTags: ['public', 'project.*'], canPublish: false },
  { id: 'k4', projectName: 'p', issuerUserId: 'owner-A', issuerRole: 'MEMBER', allowedNotebookIds: ['nb-1'], allowedTags: ['bjj'], canPublish: false },
]

const QUERIES = ['q=회의', 'q=회의&limit=3', 'q=회의&notebookId=nb-1', 'q=회의&tags=public', 'q=회의&tags=public,bjj&limit=50', 'q=가드']

function stripNewFields(body: Record<string, unknown>) {
  const clone = JSON.parse(JSON.stringify(body)) as Record<string, unknown>
  delete clone.mode
  delete clone.degraded
  for (const item of (clone.results as Record<string, unknown>[]) ?? []) {
    delete item.score
    delete item.matchedBy
    delete item.matches
  }
  return clone
}

describe('mode=keyword 하위호환 — 옛 라우트(git HEAD)와 차등 비교', () => {
  let cases = 0
  let nonEmpty = 0
  for (const key of KEYS) {
    for (const [qi, qs] of QUERIES.entries()) {
      test(`key=${key.id} qs=${qs}`, async () => {
        const fx = makeFixtures(rng(qi * 31 + key.id.charCodeAt(1)))
        ;(verifyApiKey as jest.Mock).mockResolvedValue({ ok: true, key })
        ;(prisma.recording.findMany as jest.Mock).mockReset().mockResolvedValue(fx.recordings)
        ;(prisma.knowledgeSource.findMany as jest.Mock).mockReset().mockResolvedValue(fx.knowledgeSources)
        ;(kbSearch as jest.Mock).mockReset()

        const oldRes = await OLD_GET(new NextRequest(`http://localhost/api/v1/knowledge/search?${qs}`, { headers: { 'x-api-key': 'vvk_t' } }))
        const oldBody = await oldRes.json()
        const oldRecArgs = (prisma.recording.findMany as jest.Mock).mock.calls.map((c) => c[0])
        const oldKsArgs = (prisma.knowledgeSource.findMany as jest.Mock).mock.calls.map((c) => c[0])

        ;(prisma.recording.findMany as jest.Mock).mockClear()
        ;(prisma.knowledgeSource.findMany as jest.Mock).mockClear()

        const newRes = await NEW_GET(new NextRequest(`http://localhost/api/v1/knowledge/search?${qs}&mode=keyword`, { headers: { 'x-api-key': 'vvk_t' } }))
        const newBody = await newRes.json()
        const newRecArgs = (prisma.recording.findMany as jest.Mock).mock.calls.map((c) => c[0])
        const newKsArgs = (prisma.knowledgeSource.findMany as jest.Mock).mock.calls.map((c) => c[0])

        expect(newRes.status).toBe(oldRes.status)
        expect(newRecArgs).toEqual(oldRecArgs)   // where/select/take/orderBy 전부
        expect(newKsArgs).toEqual(oldKsArgs)
        expect(kbSearch).not.toHaveBeenCalled()  // semantic 네트워크 호출 0회
        expect(stripNewFields(newBody)).toEqual(oldBody)
        cases += 1
        // 4xx(§A/§B 조기 차단)는 옛 라우트와 동일 본문이면 충분하다 — 신규 필드는 200에만 붙는다.
        if (newRes.status !== 200) return
        // 신규 필드는 additive 규격을 지킨다
        expect(newBody.mode).toBe('keyword')
        expect(newBody.degraded).toBeNull()
        expect(newRes.headers.get('X-VV-Search-Mode')).toBe('keyword')
        for (const item of newBody.results) {
          expect(item.score).toBeNull()
          expect(item.matchedBy).toEqual(['keyword'])
          expect(item.matches).toEqual([])
        }
        nonEmpty += newBody.results.length > 0 ? 1 : 0
      })
    }
  }
  afterAll(() => {
    console.log(`[backcompat] 비교한 조합 수 = ${cases} (결과가 비어있지 않았던 200 응답 = ${nonEmpty})`)
    // 대조군: 전 조합이 빈 결과였다면 이 테스트는 아무것도 증명하지 못한 것이다.
    expect(nonEmpty).toBeGreaterThan(10)
  })
})
