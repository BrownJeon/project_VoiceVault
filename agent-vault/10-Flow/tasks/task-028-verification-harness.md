---
task_id: task-028
title: "task-028 검증 하네스 원본 — QA가 __tests__로 이관할 소스"
status: handoff
roles_involved: [developer, reviewer, qa]
tags:
  - type/appendix
  - domain/search
  - domain/testing
aliases:
  - task-028 검증 하네스
created: 2026-09-02
updated: 2026-09-02
---

# task-028 검증 하네스 원본 (Developer → QA 인계)

> **왜 이 파일이 있나**: [[task-028-knowledge-api-semantic-search]] 구현을 검증하면서 만든 테스트를
> Developer가 `__tests__`에 커밋할 수 없다(역할 계약 `developer.md:58` — "**신규** `tests/*`
> (또는 `__tests__/*`) 작성 (qa 영역)", 2026-08-29 사용자 확정 규칙 + 이번 라운드 Leader 지시
> "`__tests__` **신규 작성 금지**"). 그런데 REV-028 HIGH-1이 지적한 대로 이 검증 도구가
> scratchpad에만 있으면 세션 종료와 함께 사라지고, 향후 리팩토링에서 §T′나 RRF가 조용히
> 깨져도 잡아줄 회귀 테스트가 남지 않는다.
>
> 그래서 **소스를 이 vault 파일에 그대로 보존**한다. 실행 가능한 `.ts`로 두지 않은 이유는
> `tsconfig.json`의 `include`가 `**/*.ts`(제외는 `node_modules`뿐)라서 vault 아래 `.ts`를 두면
> `npx tsc --noEmit`이 그 파일까지 컴파일해 빌드 검증을 오염시키기 때문이다.
>
> **QA 이관 방법**: 아래 코드 블록을 그대로 지정 경로에 저장하면 즉시 돈다. Developer가
> 실행해 각각 24/24, 18/18 그린을 확인했고, Reviewer(REV-028)가 독립 재현했다.
>
> ✅ **규칙은 미결이 아니다(2026-09-02 Leader 확인).** 2026-08-29에 사용자가 이미 확정했다 —
> **신규 테스트 = QA / 자기 변경으로 깨진 기존 테스트만 Developer가 갱신**. 따라서 이 부록의
> 소스를 `__tests__`로 옮기는 주체는 **QA**다. (초판은 `ACTIVE.md:208`의 낡은 "판단 대기"
> 문구를 읽고 미결로 적었으나, 그 줄 자체가 확정 이후 갱신되지 않은 문서 오류였다.)

## 1. 하위호환 차등 테스트 → `src/app/api/v1/knowledge/search/__tests__/keywordBackcompat.test.ts`

옛 라우트(git HEAD)와 새 라우트(`mode=keyword`)를 같은 mock DB·같은 결정적 픽스처로 돌려
prisma 인자와 응답 JSON이 완전히 같은지 비교한다. **키 4종 × 질의 6종 = 24조합 전부 통과.**

선행 조건: 같은 디렉터리에 비교 기준이 될 옛 라우트 사본이 필요하다.

```bash
# 이 라운드 이전 커밋(65d3e51) 기준 라우트를 비교 기준으로 고정한다
git show 65d3e51:src/app/api/v1/knowledge/search/route.ts \
  > src/app/api/v1/knowledge/search/__tests__/oldRoute.baseline.ts
```

> 이관 시 `import { GET as OLD_GET } from './oldRoute'`의 경로를 위 파일명에 맞게 바꿀 것.
> 기준 사본을 고정 커밋에서 뜨므로 이후 라우트가 바뀌어도 비교 기준은 흔들리지 않는다.

```typescript
/**
 * 검증 전용(리포지토리에 커밋하지 않음) — mode=keyword 하위호환 차등 테스트.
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
import { GET as NEW_GET } from '@/app/api/v1/knowledge/search/route'
import { GET as OLD_GET } from './oldRoute'

// 결정적 난수(mulberry32) — 실패를 재현할 수 있어야 한다.
function rng(seed: number) {
  return () => {
    seed |= 0; seed = (seed + 0x6d2b79f5) | 0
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

```

## 2. scope·폴백 테스트 → `src/app/api/v1/knowledge/search/__tests__/semanticMode.test.ts`

사양 §8의 T1~T13 + §7 엣지케이스를 덮는다. **18/18 통과.** 핵심은 첫 케이스(오염된 Qdrant
metadata가 응답 어디에도 새지 않는다)와 T1(§T′ 확인 쿼리의 `where.userId`)이다.

```typescript
/** 검증 전용(삭제 예정) — §T′ scope 강제 + 폴백 매트릭스 + 사양 §8 케이스. */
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
import { GET } from '@/app/api/v1/knowledge/search/route'
import { _resetBreakerForTests, buildSemanticPrefilter } from '@/lib/knowledge-api/semanticSearch'
import { rrfFuse, groupHitsBySource } from '@/lib/knowledge-api/fuse'

const KEY_A = { id: 'key-1', projectName: 'p', issuerUserId: 'owner-A', issuerRole: 'OWNER', allowedNotebookIds: null as string[] | null, allowedTags: null as string[] | null, canPublish: false }
const req = (qs: string) => new NextRequest(`http://localhost/api/v1/knowledge/search?${qs}`, { headers: { 'x-api-key': 'vvk_t' } })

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
  id: 'rec-1', title: 'DB제목-주짓수수업', createdAt: new Date('2026-08-28T00:00:00.000Z'),
  notebookId: null, notebook: null, tags: [{ tag: { name: 'public' } }], transcript: { fullText: '전사 원문' },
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
    ;(kbSearch as jest.Mock).mockResolvedValue([{ ...POISONED_HIT, metadata: { ...POISONED_HIT.metadata, recordingId: 'rec-of-owner-B' } }])
    ;(prisma.recording.findMany as jest.Mock).mockResolvedValueOnce([]).mockResolvedValueOnce([])
    const res = await GET(req('q=가드'))
    const confirm = (prisma.recording.findMany as jest.Mock).mock.calls[1][0]
    expect(confirm.where.userId).toBe('owner-A')
    expect(confirm.where.id.in).toContain('rec-of-owner-B')
    expect((await res.json()).results).toEqual([])   // mock DB가 []이면 응답에도 없다
  })

  test('T2 — orphan point(삭제된 소스)는 DB 행이 없어 탈락', async () => {
    ;(kbSearch as jest.Mock).mockResolvedValue([{ ...POISONED_HIT, metadata: { ...POISONED_HIT.metadata, recordingId: 'rec-deleted' } }])
    const body = await (await GET(req('q=가드'))).json()
    expect(body.ok).toBe(true)
    expect(body.results).toEqual([])
  })

  test('T3 — stale notebook metadata를 믿지 않는다(DB 기준 default-deny)', async () => {
    ;(kbSearch as jest.Mock).mockResolvedValue([{ ...POISONED_HIT, metadata: { ...POISONED_HIT.metadata, notebookId: 'nb-old' } }])
    ;(verifyApiKey as jest.Mock).mockResolvedValue({ ok: true, key: { ...KEY_A, allowedNotebookIds: ['nb-old'] } })
    ;(prisma.recording.findMany as jest.Mock).mockResolvedValueOnce([]).mockResolvedValueOnce([{ ...DB_ROW, notebookId: null }])
    expect((await (await GET(req('q=가드'))).json()).results).toEqual([])

    jest.clearAllMocks(); _resetBreakerForTests()
    ;(verifyApiKey as jest.Mock).mockResolvedValue({ ok: true, key: { ...KEY_A, allowedNotebookIds: null } })
    ;(kbSearch as jest.Mock).mockResolvedValue([{ ...POISONED_HIT, metadata: { ...POISONED_HIT.metadata, notebookId: 'nb-old' } }])
    ;(prisma.recording.findMany as jest.Mock).mockResolvedValueOnce([]).mockResolvedValueOnce([{ ...DB_ROW, notebookId: null }])
    ;(prisma.knowledgeSource.findMany as jest.Mock).mockResolvedValue([])
    expect((await (await GET(req('q=가드'))).json()).results).toHaveLength(1)
  })

  test('T10 — semantic-only 항목에도 §E(응답 tags 재필터)가 적용된다', async () => {
    ;(verifyApiKey as jest.Mock).mockResolvedValue({ ok: true, key: { ...KEY_A, allowedTags: ['public'] } })
    ;(kbSearch as jest.Mock).mockResolvedValue([POISONED_HIT])
    ;(prisma.recording.findMany as jest.Mock).mockResolvedValueOnce([])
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
    const abort = new Error('aborted'); abort.name = 'AbortError'
    ;(kbSearch as jest.Mock).mockRejectedValue(abort)
    ;(prisma.recording.findMany as jest.Mock).mockResolvedValue([DB_ROW])
    const res = await GET(req('q=회의'))
    const body = await res.json()
    expect(res.status).toBe(200)
    expect(body.mode).toBe('keyword')
    expect(body.degraded).toEqual({ requested: 'hybrid', reason: 'SEMANTIC_TIMEOUT', message: '의미검색 응답이 제한 시간을 초과해 키워드 검색 결과만 반환했습니다' })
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
    expect(body.degraded).toEqual({ requested: 'hybrid', reason: 'SEMANTIC_NOT_INDEXED_FOR_ISSUER', message: '이 API 키 발급자의 데이터는 의미검색 색인 대상이 아니어서 키워드 검색 결과만 반환했습니다' })
    const res = await GET(req('q=회의&mode=semantic'))
    expect(res.status).toBe(503)
    expect(await res.json()).toEqual({ ok: false, code: 'SEMANTIC_NOT_INDEXED_FOR_ISSUER', error: '이 API 키로는 의미검색을 사용할 수 없습니다. mode=keyword 로 호출해 주세요' })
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
    expect(body).toEqual({ ok: false, code: 'SEMANTIC_UPSTREAM_ERROR', error: '의미검색을 일시적으로 사용할 수 없습니다. 잠시 후 다시 시도하거나 mode=keyword 로 호출해 주세요' })
    expect(JSON.stringify(body)).not.toContain('DB제목')
    expect(prisma.recording.findMany).not.toHaveBeenCalled()   // mode=semantic은 keyword 쿼리 자체를 돌리지 않는다
  })

  test('T12 — 잘못된 mode는 400', async () => {
    const res = await GET(req('q=회의&mode=fuzzy'))
    expect(res.status).toBe(400)
    expect((await res.json()).error).toBe("mode는 'hybrid'·'semantic'·'keyword' 중 하나여야 합니다")
  })

  test('T13 — 두 레그 모두 매치한 항목은 한 행 + matchedBy 두 값', async () => {
    ;(kbSearch as jest.Mock).mockResolvedValue([POISONED_HIT, { ...POISONED_HIT, id: 'p2', score: 0.49, text: '두번째 청크' }, { ...POISONED_HIT, id: 'p3', score: 0.4, text: '세번째' }, { ...POISONED_HIT, id: 'p4', score: 0.3, text: '네번째(버려짐)' }])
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
  const hit = (id: string, score: number) => ({ id: `p-${id}`, score, text: `청크 ${id}`, metadata: { sourceType: 'recording', recordingId: id, startSec: 1, endSec: 2 } })
  const row = (id: string, iso: string) => ({ id, title: `T-${id}`, createdAt: new Date(iso), notebookId: null, notebook: null, tags: [], transcript: { fullText: `본문 ${id} 회의` } })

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

    jest.clearAllMocks(); _resetBreakerForTests()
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

```

## 3. 계약 스캐너 (선택) → `scripts/scan-tenant-filter.py` 또는 QA 도구함

`prisma.*.findMany`의 `where`에 `...tenantFilter`가 있는지, knowledge-api 계층이 Qdrant
metadata에서 허용 5필드 밖을 읽는지 정적 검사한다. 주석·문자열 리터럴을 지우고 검사한다
(1·2판에서 각각 독스트링·문자열 언급을 오신고했고 과잉신고 대조군이 잡아냈다).

검증된 대조군: 양성 6/6 clean, 음성 5/5 검출.

```python
"""계약 스캐너 — (1) search 라우트의 모든 prisma.*.findMany where에 ...tenantFilter가 있는가
(2) knowledge-api 계층이 Qdrant metadata에서 허용 필드 외를 읽는가."""
import re, sys

def strip_comments(s):
    """주석을 같은 길이의 공백으로 치환한다(행 번호 보존). 문자열 리터럴은 건드리지 않는다 —
    첫 실행에서 fuse.ts 상단 독스트링의 `metadata.notebookId` 언급을 위반으로 오신고했다."""
    out, i, n = [], 0, len(s)
    while i < n:
        c = s[i]
        if c == '/' and i + 1 < n and s[i+1] == '*':
            j = s.find('*/', i + 2)
            j = n if j < 0 else j + 2
            out.append(''.join(ch if ch == '\n' else ' ' for ch in s[i:j])); i = j
        elif c == '/' and i + 1 < n and s[i+1] == '/':
            j = s.find('\n', i)
            j = n if j < 0 else j
            out.append(' ' * (j - i)); i = j
        elif c in '\'"':
            # 2차 오신고: 문자열 리터럴 안의 `metadata.notebookId` 언급까지 위반으로 셌다.
            # 작은/큰따옴표 문자열 본문은 공백으로 지운다. 백틱 템플릿은 `${...}` 안에 실제
            # 코드가 들어갈 수 있어 손대지 않는다(잔여 한계 — 보고서에 명시).
            q, j = c, i + 1
            while j < n and s[j] != q:
                if s[j] == '\\': j += 1
                j += 1
            j = min(j + 1, n)
            out.append(''.join(ch if ch == '\n' else ' ' for ch in s[i:j])); i = j
        elif c == '`':
            q, j = c, i + 1
            while j < n and s[j] != q:
                if s[j] == '\\': j += 1
                j += 1
            out.append(s[i:min(j + 1, n)]); i = min(j + 1, n)
        else:
            out.append(c); i += 1
    return ''.join(out)

def _match_brace(s, i, op, cl):
    depth = 0
    for j in range(i, len(s)):
        if s[j] == op: depth += 1
        elif s[j] == cl:
            depth -= 1
            if depth == 0: return j
    raise ValueError('unbalanced')

def scan_tenant(src):
    findings, calls = [], 0
    for m in re.finditer(r'prisma\.(\w+)\.findMany\(', src):
        calls += 1
        open_paren = m.end() - 1
        end = _match_brace(src, open_paren, '(', ')')
        arg = src[open_paren:end + 1]
        wm = re.search(r'\bwhere:\s*\{', arg)
        line = src[:m.start()].count('\n') + 1
        if not wm:
            findings.append((line, m.group(1), 'where 절 없음'))
            continue
        wopen = wm.end() - 1
        where = arg[wopen:_match_brace(arg, wopen, '{', '}') + 1]
        if '...tenantFilter' not in where:
            findings.append((line, m.group(1), 'where에 ...tenantFilter 없음'))
    return calls, findings

ALLOWED_META = {'sourceType', 'recordingId', 'knowledgeSourceId', 'startSec', 'endSec'}

def scan_metadata(src):
    out = []
    for m in re.finditer(r'\b(?:meta|metadata)\.([A-Za-z_$][\w$]*)', src):
        field = m.group(1)
        if field not in ALLOWED_META:
            out.append((src[:m.start()].count('\n') + 1, field))
    return out

if __name__ == '__main__':
    mode, path = sys.argv[1], sys.argv[2]
    src = strip_comments(open(path, encoding='utf-8').read())
    if mode == 'tenant':
        calls, f = scan_tenant(src)
        print(f'findMany 호출 {calls}개 / 위반 {len(f)}건')
        for line, model, why in f: print(f'  L{line} prisma.{model}.findMany — {why}')
        sys.exit(1 if f else 0)
    else:
        f = scan_metadata(src)
        print(f'metadata 접근 위반 {len(f)}건 (허용: {sorted(ALLOWED_META)})')
        for line, field in f: print(f'  L{line} metadata.{field}')
        sys.exit(1 if f else 0)

```

## 4. 뮤테이션(반증) 절차 — 테스트가 실제로 잡는지 확인하는 법

| # | 뮤테이션 | 기대 |
|---|---|---|
| M1 | `byCreatedAtDesc`의 부호를 뒤집는다 | 하위호환 24중 18 RED |
| M2 | keyword recording 쿼리에서 `...tenantFilter` 제거 | 하위호환 24중 21 RED |
| M3 | §T′ 확인 쿼리에서 `...tenantFilter` 제거 | scope T1 RED |
| M4 | `fuse.ts`의 `text:`를 `meta.recordingTitle` 우선으로 바꾼다 | scope 오염 테스트 RED |

각 뮤테이션 전후로 `md5sum`을 비교해 원복을 확인할 것.
