/**
 * GET /v1/knowledge/search — 대외 지식 API 게이트웨이(Phase 6). `X-API-Key`로만 인증한다
 * (세션 쿠키 없이도 유효 키면 동작 — 이 프로젝트 최초의 비-세션 인증 경로). Recording +
 * KnowledgeSource를 통합 검색한다(task-007 "Ask Q&A와 동일 검색 로직 재사용" 지시는
 * Ask Q&A(Phase 7)가 아직 구현되지 않아 문자 그대로 재사용할 대상이 없다 — 대신 이미 존재하는
 * Phase 3 `/api/search`의 사상(FULLTEXT 우선)을 검토했으나, 대외 API는 admin이 임의로 지정한
 * notebook/tag scope 목록을 매 쿼리마다 안전하게 결합해야 해서, 손으로 짠 FULLTEXT raw SQL에
 * 동적 스코프 조건까지 얹는 것보다 Prisma의 타입 세이프 `contains` 필터를 쓰는 편이 scope
 * 우회 버그가 끼어들 여지가 훨씬 적다고 판단했다 — Reviewer 확인·승인 완료(REV-007)).
 *
 * **scope 강제 지점(빠짐없이 훑을 것)**:
 * 0) **테넌트 경계(§T, REV-007 CRITICAL-1 대응)** — `key.issuerUserId`를 Recording·
 *    KnowledgeSource 두 쿼리의 `where.userId`에 항상 포함한다. notebookId/tags가 무제한
 *    (null/빈배열)이어도 이 필터는 절대 빠지지 않는다 — 이게 없으면 "무제한 scope"가
 *    이 배포에 가입한 모든 사용자의 데이터를 대상으로 확장돼버린다(REV-007에서 발견된
 *    결함, 지금은 SQL where절에 항상 포함시켜 애초에 후보 pool에 다른 사용자 데이터가
 *    들어오지 않게 막는다 — §C/§D의 앱 레이어 필터와 별개의 독립된 방어선).
 * 1) `notebookId` 쿼리 파라미터를 준 경우 — `notebookInScope()`로 즉시 403(§A).
 * 2) `tags` 쿼리 파라미터를 준 경우 — 각 태그가 `scopeAllows()`를 통과해야 함, 하나라도
 *    실패하면 403(§B).
 * 3) **DB에서 후보를 가져온 뒤에도** Recording·KnowledgeSource 각각 `itemInScope()`로
 *    다시 필터링한다(§C, §D) — SQL where절의 `notebookId` 사전 필터는 성능 최적화일 뿐
 *    권한의 근거가 아니다(사전 필터를 안 걸었거나 잘못 걸었더라도 이 앱 레이어 필터가
 *    최종 방어선이 되도록 설계 — home-m4-api `/v1/chat` 우회 재발 방지 원칙).
 * 4) **응답 tags 필드도 scope로 한 번 더 거른다(§E, REV-007 HIGH 대응)** — `tagsInScope`가
 *    "태그 중 최소 1개만 매치해도 항목 전체 통과"(OR)이기 때문에, 항목은 노출돼도 그 항목의
 *    scope 밖 태그명까지 응답에 실리면 안 된다. `filterByScope(tagNames, key.allowedTags)`로
 *    응답에 포함할 태그 목록 자체를 다시 좁힌다.
 * 5) **semantic 후보 DB 재확인(§T′, task-028)** — `mode=hybrid|semantic`에서 Qdrant가 돌려준
 *    hit의 id는 `where: { id: { in }, userId: issuerUserId, ... }` 확인 쿼리의 **조회 키로만**
 *    쓴다. Qdrant payload에는 `userId`도 `tags`도 없고(색인 시 우리가 적어둔 metadata일 뿐),
 *    Notebook 삭제 시 `Recording.notebookId`가 `SetNull`되는데 파생물 재생성이 그 경로에서
 *    호출되지 않아 **metadata가 stale해지는 실제 경로가 있다** — 그래서 Qdrant는 후보
 *    생성기일 뿐이고 권한 근거는 언제나 DB다. 응답 항목은 예외 없이 `prisma.*.findMany`가
 *    돌려준 행에서만 만들어지며, Qdrant에서 읽는 값은 `score`/`startSec`/`endSec`/`text`뿐이다.
 *
 * **검색 모드(task-028)**: `mode=keyword`는 위 LIKE 경로와 정렬(`createdAt desc`)을 그대로
 * 재현하고(semantic 네트워크 호출 0회), `mode=hybrid`(기본)는 두 레그를 병렬 실행해 RRF로
 * 융합하며, `mode=semantic`은 의미검색만 쓴다. hybrid에서 semantic이 죽으면 200 + `degraded`로
 * 강등하고(keyword 결과는 그대로 준다), `semantic` 명시 요청이 죽으면 503을 준다 — 소비자가
 * 의미검색을 **조건으로** 걸었는데 keyword 결과를 몰래 주면 계약 위반이기 때문이다.
 */
import { NextResponse } from 'next/server'
import type { NextRequest } from 'next/server'
import { prisma } from '@/lib/db'
import { verifyApiKey } from '@/lib/knowledge-api/apiKey'
import { itemInScope, notebookInScope, scopeAllows, filterByScope } from '@/lib/knowledge-api/scope'
import {
  makeSourceKey,
  pickSnippet,
  rrfFuse,
  type Leg,
  type SemanticMatch,
  type SourceKey,
  type SourceKind,
} from '@/lib/knowledge-api/fuse'
import {
  SEMANTIC_DEGRADED_MESSAGES,
  SEMANTIC_RETRY_AFTER_SEC,
  buildSemanticPrefilter,
  runSemanticLeg,
  semanticUnavailableError,
  type SemanticOutcome,
} from '@/lib/knowledge-api/semanticSearch'

export const dynamic = 'force-dynamic'

const DEFAULT_LIMIT = 20
const MAX_LIMIT = 50
/** DB에서 넉넉히 후보를 가져온 뒤 scope로 걸러낸다(개인 규모 데이터 가정 — MVP). §T로
 *  후보 pool 자체가 이미 issuerUserId 소유로 좁혀지므로, REV-007 이전보다 절단 위험이
 *  크게 줄었다(다만 여전히 완전한 보장은 아님 — MEDIUM으로 남겨둔 후속 과제). */
const CANDIDATE_FETCH_CAP = 200
/** semantic 후보 확인 쿼리 상한 — semantic 레그의 `top_k`가 50이라 소스 수는 그보다 많을 수
 *  없다(§6-4). keyword 레그의 `CANDIDATE_FETCH_CAP`과는 성격이 달라 별도 상수로 둔다. */
const SEMANTIC_CONFIRM_CAP = 50

type SearchMode = 'hybrid' | 'semantic' | 'keyword'
const SEARCH_MODES: readonly string[] = ['hybrid', 'semantic', 'keyword']

/** 잘못된 값이면 null(→ 400). 미지정은 `hybrid`가 기본이다 — Leader 판정 L-1(실 소비자가
 *  0개인 지금이 기본값을 정할 수 있는 유일한 시점이고, 옛 계약은 `mode=keyword`로 그대로 남는다). */
function parseMode(raw: string | null): SearchMode | null {
  const value = raw?.trim()
  if (!value) return 'hybrid'
  return SEARCH_MODES.includes(value) ? (value as SearchMode) : null
}

/** 두 레그의 DB 행을 `(type, id)` 기준으로 한 행으로 합친다. **keyword 행을 먼저 넣는 삽입
 *  순서가 하위호환의 핵심**이다 — `mode=keyword`에서는 semantic 행이 하나도 없어 결과 배열이
 *  기존 `[...scopedRecordings, ...scopedKnowledge]`와 정확히 같은 순서가 되고, 뒤이은
 *  `createdAt desc` 정렬은 stable(ES2019)이라 동일 시각 항목의 상대 순서까지 보존된다. */
function mergeLegRows<T extends { id: string }>(
  keywordRows: readonly T[],
  semanticRows: readonly T[],
): (T & { matchedBy: Leg[] })[] {
  const merged: (T & { matchedBy: Leg[] })[] = []
  const byId = new Map<string, T & { matchedBy: Leg[] }>()
  for (const row of keywordRows) {
    if (byId.has(row.id)) continue
    const entry = { ...row, matchedBy: ['keyword'] as Leg[] }
    byId.set(row.id, entry)
    merged.push(entry)
  }
  for (const row of semanticRows) {
    const existing = byId.get(row.id)
    if (existing) {
      if (!existing.matchedBy.includes('semantic')) existing.matchedBy.push('semantic')
      continue
    }
    const entry = { ...row, matchedBy: ['semantic'] as Leg[] }
    byId.set(row.id, entry)
    merged.push(entry)
  }
  return merged
}

interface UnifiedResult {
  type: 'recording' | 'knowledge'
  id: string
  title: string
  snippet: string | null
  notebook: { id: string; name: string } | null
  tags: string[]
  createdAt: Date
  sourceType?: string
  originRef?: string | null
  /** ★신규(task-028) — Qdrant COSINE 최고 청크 점수. keyword-only 항목은 null. */
  score: number | null
  /** ★신규 — 비어있지 않다. */
  matchedBy: Leg[]
  /** ★신규 — semantic 매치 청크 상위 3개. keyword-only 항목은 []. */
  matches: SemanticMatch[]
}

function retryHeaders(retryAfterSec?: number): HeadersInit | undefined {
  return retryAfterSec !== undefined ? { 'Retry-After': String(retryAfterSec) } : undefined
}

export async function GET(req: NextRequest) {
  // §0 — 인증(해시조회 → revokedAt체크 → rate limit). 이 함수 하나가 /v1/knowledge/* 전체의
  // 유일한 인증 진입점이다(apiKey.ts 상단 docstring 참고).
  const rawKey = req.headers.get('x-api-key')
  const authResult = await verifyApiKey(rawKey)
  if (!authResult.ok) {
    return NextResponse.json({ ok: false, error: authResult.error }, { status: authResult.status, headers: retryHeaders(authResult.retryAfterSec) })
  }
  const key = authResult.key

  const q = req.nextUrl.searchParams.get('q')?.trim() ?? ''
  if (!q) return NextResponse.json({ ok: false, error: 'q는 필수입니다' }, { status: 400 })

  const mode = parseMode(req.nextUrl.searchParams.get('mode'))
  if (mode === null) {
    return NextResponse.json(
      { ok: false, error: "mode는 'hybrid'·'semantic'·'keyword' 중 하나여야 합니다" },
      { status: 400 },
    )
  }

  // §A — notebookId 파라미터 scope 체크.
  const notebookIdParam = req.nextUrl.searchParams.get('notebookId')?.trim() || null
  if (notebookIdParam && !notebookInScope(notebookIdParam, key.allowedNotebookIds)) {
    return NextResponse.json({ ok: false, error: 'notebookId가 이 키의 허용 범위 밖입니다' }, { status: 403 })
  }

  // §B — tags 파라미터 scope 체크(요청한 태그 전부가 허용 목록을 통과해야 함).
  const tagsParam = req.nextUrl.searchParams.get('tags')
  const requestedTags = tagsParam
    ? tagsParam.split(',').map((t) => t.trim()).filter(Boolean)
    : []
  const disallowedTags = requestedTags.filter((t) => !scopeAllows(t, key.allowedTags))
  if (disallowedTags.length > 0) {
    return NextResponse.json({ ok: false, error: `허용되지 않은 태그: ${disallowedTags.join(', ')}` }, { status: 403 })
  }

  const limitRaw = Number(req.nextUrl.searchParams.get('limit') ?? '')
  const limit = Number.isFinite(limitRaw) && limitRaw > 0 ? Math.min(Math.floor(limitRaw), MAX_LIMIT) : DEFAULT_LIMIT

  const notebookFilter = notebookIdParam ? { notebookId: notebookIdParam } : {}
  // §T — 테넌트 경계. notebookFilter/scope와 별개로 항상 포함(순서 무관하게 AND 결합).
  const tenantFilter = { userId: key.issuerUserId }

  // ── 레그 실행(병렬, §5-2) — 아래 keyword 쿼리 두 개는 기존 코드 그대로다(§T `tenantFilter`가
  //    유지되는지 Reviewer가 diff로 바로 볼 수 있도록 옮기지 않았다).
  const keywordPromise = mode === 'semantic' ? null : Promise.all([
    prisma.recording.findMany({
      where: {
        ...tenantFilter,
        ...notebookFilter,
        OR: [
          { title: { contains: q } },
          { topic: { contains: q } },
          { purpose: { contains: q } },
          { issues: { contains: q } },
          { transcript: { fullText: { contains: q } } },
        ],
      },
      take: CANDIDATE_FETCH_CAP,
      orderBy: { createdAt: 'desc' },
      select: {
        id: true,
        title: true,
        createdAt: true,
        notebookId: true,
        notebook: { select: { id: true, name: true } },
        tags: { select: { tag: { select: { name: true } } } },
        transcript: { select: { fullText: true } },
      },
    }),
    prisma.knowledgeSource.findMany({
      where: {
        ...tenantFilter,
        ...notebookFilter,
        OR: [{ title: { contains: q } }, { content: { contains: q } }],
      },
      take: CANDIDATE_FETCH_CAP,
      orderBy: { createdAt: 'desc' },
      select: {
        id: true,
        title: true,
        content: true,
        sourceType: true,
        originRef: true,
        createdAt: true,
        notebookId: true,
        notebook: { select: { id: true, name: true } },
        tags: { select: { tag: { select: { name: true } } } },
      },
    }),
  ])

  const semanticPromise: Promise<SemanticOutcome | null> =
    mode === 'keyword'
      ? Promise.resolve(null)
      : runSemanticLeg(q, key, buildSemanticPrefilter(notebookIdParam, key.allowedNotebookIds))

  const [keywordRows, sem] = await Promise.all([keywordPromise, semanticPromise])

  // `mode=semantic`은 소비자가 의미검색을 **조건으로** 건 요청이다 — 실패했는데 keyword 결과를
  // 몰래 주면 계약 위반이므로 503으로 끝낸다(§5-3). 이 분기가 병합·응답 조립보다 앞에 있어야
  // keyword 결과가 503 본문으로 샐 여지 자체가 없다(그리고 이 모드에선 keyword 쿼리 자체를
  // 실행하지 않는다).
  if (mode === 'semantic' && (sem === null || sem.status !== 'ok')) {
    const reason = sem?.status === 'skipped' || sem?.status === 'failed' ? sem.reason : 'SEMANTIC_UPSTREAM_ERROR'
    const retryAfterSec =
      sem?.status === 'skipped' && sem.retryAfterSec !== undefined ? sem.retryAfterSec : SEMANTIC_RETRY_AFTER_SEC
    return NextResponse.json(
      { ok: false, code: reason, error: semanticUnavailableError(reason) },
      { status: 503, headers: retryHeaders(retryAfterSec) },
    )
  }

  type KeywordLegRows = NonNullable<Awaited<typeof keywordPromise>>
  type RecordingRow = KeywordLegRows[0][number]
  type KnowledgeRow = KeywordLegRows[1][number]

  const recordings: RecordingRow[] = keywordRows?.[0] ?? []
  const knowledgeSources: KnowledgeRow[] = keywordRows?.[1] ?? []

  // ── §T′ semantic 후보 DB 확인 — **여기가 semantic 경로의 권한 근거다** ──────────────
  // Qdrant hit의 id는 아래 `where.id.in`의 조회 키로만 들어가고, §T `tenantFilter`와
  // `notebookFilter`가 그 옆에 항상 함께 걸린다. 타인 소유 소스·삭제된 소스(orphan point)·
  // Notebook 삭제로 stale해진 metadata는 전부 이 쿼리에서 탈락한다.
  // ⚠️ 이 두 쿼리의 where에서 tenantFilter가 빠지면 REV-007 CRITICAL이 그대로 재발한다.
  let semanticRecordings: RecordingRow[] = []
  let semanticKnowledge: KnowledgeRow[] = []
  if (sem?.status === 'ok') {
    const semanticKeys = [...sem.grouped.keys()]
    const recIds = semanticKeys.filter((k) => k.startsWith('recording:')).map((k) => k.slice('recording:'.length))
    const ksIds = semanticKeys.filter((k) => k.startsWith('knowledge:')).map((k) => k.slice('knowledge:'.length))

    const [confirmedRecordings, confirmedKnowledge] = await Promise.all([
      recIds.length > 0
        ? prisma.recording.findMany({
            where: {
              id: { in: recIds },
              ...tenantFilter,
              ...notebookFilter,
            },
            take: SEMANTIC_CONFIRM_CAP,
            select: {
              id: true,
              title: true,
              createdAt: true,
              notebookId: true,
              notebook: { select: { id: true, name: true } },
              tags: { select: { tag: { select: { name: true } } } },
              transcript: { select: { fullText: true } },
            },
          })
        : Promise.resolve([] as RecordingRow[]),
      ksIds.length > 0
        ? prisma.knowledgeSource.findMany({
            where: {
              id: { in: ksIds },
              ...tenantFilter,
              ...notebookFilter,
            },
            take: SEMANTIC_CONFIRM_CAP,
            select: {
              id: true,
              title: true,
              content: true,
              sourceType: true,
              originRef: true,
              createdAt: true,
              notebookId: true,
              notebook: { select: { id: true, name: true } },
              tags: { select: { tag: { select: { name: true } } } },
            },
          })
        : Promise.resolve([] as KnowledgeRow[]),
    ])
    semanticRecordings = confirmedRecordings
    semanticKnowledge = confirmedKnowledge
  }

  const hasAnyRequestedTag = (tagNames: string[]) =>
    requestedTags.length === 0 || tagNames.some((t) => requestedTags.includes(t))

  // §E — 응답에 실을 태그 목록도 scope로 한 번 더 거른다(HIGH 대응, 위 docstring 참고).
  const visibleTags = (tagNames: string[]) => filterByScope(tagNames, key.allowedTags)

  /** Qdrant에서 가져오는 값은 여기 담긴 `score`/`startSec`/`endSec`/`text`가 전부다(§1-2 불변식 iii). */
  const semanticEntry = (kind: SourceKind, id: string) =>
    sem?.status === 'ok' ? sem.grouped.get(makeSourceKey(kind, id)) : undefined

  // §C — Recording 후보를 scope로 최종 필터링(SQL where절은 사전 최적화일 뿐, 여기가 권한 근거).
  const scopedRecordings: UnifiedResult[] = mergeLegRows(recordings, semanticRecordings)
    .map((r) => ({ ...r, tagNames: r.tags.map((t) => t.tag.name) }))
    .filter((r) => itemInScope({ notebookId: r.notebookId, tagNames: r.tagNames }, key) && hasAnyRequestedTag(r.tagNames))
    .map((r) => {
      const entry = semanticEntry('recording', r.id)
      return {
        type: 'recording' as const,
        id: r.id,
        title: r.title,
        snippet: pickSnippet({ matchedBy: r.matchedBy, text: r.transcript?.fullText }, q, entry),
        notebook: r.notebook,
        tags: visibleTags(r.tagNames),
        createdAt: r.createdAt,
        score: entry?.score ?? null,
        matchedBy: r.matchedBy,
        matches: entry?.matches ?? [],
      }
    })

  // §D — KnowledgeSource 후보도 동일하게 scope로 최종 필터링.
  const scopedKnowledge: UnifiedResult[] = mergeLegRows(knowledgeSources, semanticKnowledge)
    .map((k) => ({ ...k, tagNames: k.tags.map((t) => t.tag.name) }))
    .filter((k) => itemInScope({ notebookId: k.notebookId, tagNames: k.tagNames }, key) && hasAnyRequestedTag(k.tagNames))
    .map((k) => {
      const entry = semanticEntry('knowledge', k.id)
      return {
        type: 'knowledge' as const,
        id: k.id,
        title: k.title,
        snippet: pickSnippet({ matchedBy: k.matchedBy, text: k.content }, q, entry),
        notebook: k.notebook,
        tags: visibleTags(k.tagNames),
        createdAt: k.createdAt,
        sourceType: k.sourceType,
        originRef: k.originRef,
        score: entry?.score ?? null,
        matchedBy: k.matchedBy,
        matches: entry?.matches ?? [],
      }
    })

  // ── 순위(§2-2) ────────────────────────────────────────────────────────────────
  const effectiveMode: SearchMode = mode === 'keyword' ? 'keyword' : sem?.status === 'ok' ? mode : 'keyword'
  const keyOf = (item: UnifiedResult): SourceKey => makeSourceKey(item.type, item.id)
  const byCreatedAtDesc = (a: UnifiedResult, b: UnifiedResult) => b.createdAt.getTime() - a.createdAt.getTime()
  /** 결정적 동률 처리 — semantic score 큰 쪽 → createdAt 최신 → id 사전순(§2-2). */
  const tieBreak = (a: UnifiedResult, b: UnifiedResult) =>
    (b.score ?? -1) - (a.score ?? -1) || byCreatedAtDesc(a, b) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0)

  const merged = [...scopedRecordings, ...scopedKnowledge]
  let ordered: UnifiedResult[]
  if (effectiveMode === 'keyword') {
    // 기존 정렬 그대로(하위호환) — 배열 구성 순서도 기존과 같아 결과가 바이트 단위로 동일하다.
    ordered = merged.sort(byCreatedAtDesc)
  } else if (effectiveMode === 'semantic') {
    ordered = merged.sort(tieBreak)
  } else {
    const present = new Set<SourceKey>(merged.map(keyOf))
    const keywordOrder = merged
      .filter((item) => item.matchedBy.includes('keyword'))
      .slice()
      .sort(byCreatedAtDesc)
      .map(keyOf)
    const semanticOrder = sem?.status === 'ok' ? [...sem.grouped.keys()].filter((k) => present.has(k)) : []
    const rrfScores = new Map(rrfFuse(keywordOrder, semanticOrder).map((entry) => [entry.key, entry.score]))
    ordered = merged.sort(
      (a, b) => (rrfScores.get(keyOf(b)) ?? 0) - (rrfScores.get(keyOf(a)) ?? 0) || tieBreak(a, b),
    )
  }
  const results = ordered.slice(0, limit)

  // REV-007 MEDIUM 대응 — DB 후보가 CANDIDATE_FETCH_CAP에서 끊겼을 수 있음을 소비자에게
  // 알린다(scope 필터링 이전 상위 N건에서 끊기므로, scope가 좁은 키가 오래된 항목을 찾을 때
  // 이 cap 안에 매치가 하나도 없어 "결과 없음"과 "더 있는데 못 봄"이 구분 안 되는 문제 완화).
  // 의미 불변: keyword 후보 절단 여부만 나타낸다(semantic은 본래 top-k라 여기에 섞지 않는다).
  const candidatesTruncated = recordings.length === CANDIDATE_FETCH_CAP || knowledgeSources.length === CANDIDATE_FETCH_CAP

  const degraded =
    mode !== 'keyword' && effectiveMode === 'keyword' && sem !== null && sem.status !== 'ok'
      ? { requested: mode, reason: sem.reason, message: SEMANTIC_DEGRADED_MESSAGES[sem.reason] }
      : null

  // §9-M2(semantic 지연 분포 실측)의 데이터 소스. 질의문 `q`는 개인 데이터라 남기지 않는다.
  const semStatusLabel = sem === null ? 'off' : sem.status === 'ok' ? 'ok' : sem.reason
  const semSourceCount = sem?.status === 'ok' ? sem.grouped.size : 0
  const semElapsedMs = sem !== null && sem.status !== 'skipped' ? sem.elapsedMs : 0
  console.info(
    `[knowledge/search] mode=${mode}\u2192${effectiveMode} kw=${recordings.length + knowledgeSources.length}건 ` +
      `sem=${semStatusLabel}/${semSourceCount}건 elapsedSem=${semElapsedMs}ms keyId=${key.id}` +
      (sem?.status === 'ok' && sem.discarded > 0 ? ` semDiscardedHits=${sem.discarded}` : ''),
  )

  return NextResponse.json(
    { ok: true, query: q, mode: effectiveMode, degraded, results, candidatesTruncated },
    { headers: { 'X-VV-Search-Mode': effectiveMode } },
  )
}
