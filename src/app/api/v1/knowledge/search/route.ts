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
 */
import { NextResponse } from 'next/server'
import type { NextRequest } from 'next/server'
import { prisma } from '@/lib/db'
import { verifyApiKey } from '@/lib/knowledge-api/apiKey'
import { itemInScope, notebookInScope, scopeAllows, filterByScope } from '@/lib/knowledge-api/scope'
import { buildSnippet } from '@/app/api/search/_lib/query'

export const dynamic = 'force-dynamic'

const DEFAULT_LIMIT = 20
const MAX_LIMIT = 50
/** DB에서 넉넉히 후보를 가져온 뒤 scope로 걸러낸다(개인 규모 데이터 가정 — MVP). §T로
 *  후보 pool 자체가 이미 issuerUserId 소유로 좁혀지므로, REV-007 이전보다 절단 위험이
 *  크게 줄었다(다만 여전히 완전한 보장은 아님 — MEDIUM으로 남겨둔 후속 과제). */
const CANDIDATE_FETCH_CAP = 200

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

  const [recordings, knowledgeSources] = await Promise.all([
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

  const hasAnyRequestedTag = (tagNames: string[]) =>
    requestedTags.length === 0 || tagNames.some((t) => requestedTags.includes(t))

  // §E — 응답에 실을 태그 목록도 scope로 한 번 더 거른다(HIGH 대응, 위 docstring 참고).
  const visibleTags = (tagNames: string[]) => filterByScope(tagNames, key.allowedTags)

  // §C — Recording 후보를 scope로 최종 필터링(SQL where절은 사전 최적화일 뿐, 여기가 권한 근거).
  const scopedRecordings: UnifiedResult[] = recordings
    .map((r) => ({ ...r, tagNames: r.tags.map((t) => t.tag.name) }))
    .filter((r) => itemInScope({ notebookId: r.notebookId, tagNames: r.tagNames }, key) && hasAnyRequestedTag(r.tagNames))
    .map((r) => ({
      type: 'recording' as const,
      id: r.id,
      title: r.title,
      snippet: buildSnippet(r.transcript?.fullText, [q]),
      notebook: r.notebook,
      tags: visibleTags(r.tagNames),
      createdAt: r.createdAt,
    }))

  // §D — KnowledgeSource 후보도 동일하게 scope로 최종 필터링.
  const scopedKnowledge: UnifiedResult[] = knowledgeSources
    .map((k) => ({ ...k, tagNames: k.tags.map((t) => t.tag.name) }))
    .filter((k) => itemInScope({ notebookId: k.notebookId, tagNames: k.tagNames }, key) && hasAnyRequestedTag(k.tagNames))
    .map((k) => ({
      type: 'knowledge' as const,
      id: k.id,
      title: k.title,
      snippet: buildSnippet(k.content, [q]),
      notebook: k.notebook,
      tags: visibleTags(k.tagNames),
      createdAt: k.createdAt,
      sourceType: k.sourceType,
      originRef: k.originRef,
    }))

  const results = [...scopedRecordings, ...scopedKnowledge]
    .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime())
    .slice(0, limit)

  // REV-007 MEDIUM 대응 — DB 후보가 CANDIDATE_FETCH_CAP에서 끊겼을 수 있음을 소비자에게
  // 알린다(scope 필터링 이전 상위 N건에서 끊기므로, scope가 좁은 키가 오래된 항목을 찾을 때
  // 이 cap 안에 매치가 하나도 없어 "결과 없음"과 "더 있는데 못 봄"이 구분 안 되는 문제 완화).
  const candidatesTruncated = recordings.length === CANDIDATE_FETCH_CAP || knowledgeSources.length === CANDIDATE_FETCH_CAP

  return NextResponse.json({ ok: true, query: q, results, candidatesTruncated })
}
