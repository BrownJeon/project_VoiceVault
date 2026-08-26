/**
 * POST /v1/knowledge/publish — 대외 지식 API 게이트웨이(Phase 6). 외부 프로젝트가 자체
 * 생성한 노트/분석결과를 `KnowledgeSource(sourceType='EXTERNAL_PUBLISH')`로 게시한다
 * (계획서 "지식 API 게이트웨이" 절 — 선택적 기능, 강제 아님). `X-API-Key` write scope
 * (`ExternalApiKey.canPublish`) 필요 — 기본값 false(발급 시 명시적으로 켜야만 게시 가능).
 *
 * **테넌트 경계(§T, REV-007 CRITICAL-1 대응)**: 게시 대상 소유자는 `notebook.userId`를
 * 그대로 상속하는 게 아니라 **항상 `key.issuerUserId`로 고정**한다. `notebookId`는 여전히
 * 필수 파라미터지만, "그 notebookId가 존재하기만 하면 그 소유자 계정에 쓴다"가 아니라
 * "그 notebookId가 issuerUserId 소유이면서 scope 안에 있을 때만" 게시를 허용한다 — 이렇게
 * 하면 임의의(또는 우연히 알게 된) 타인 소유 notebookId를 넣어도 절대 그 계정에 쓰기가
 * 되지 않는다(REV-007 이전엔 `notebook.userId`를 그대로 신뢰해 이 경계가 없었다). notebook이
 * 존재하지 않는 경우와 존재하지만 다른 사용자 소유인 경우를 **같은 메시지**로 응답해
 * 다른 사용자의 notebookId 존재 여부를 흘리지 않는다.
 *
 * **scope 강제 지점**: §T(테넌트, 항상 최우선) → notebookId(§A, scope 밖이면 403 — 필수
 * 파라미터라 search의 §A보다 더 엄격, 없으면 400) → notebookId가 issuerUserId 소유인지
 * 재확인(§A2, 실패 시 존재 여부와 무관하게 동일한 400) → tagNames(§B, scope 밖 태그는
 * 조용히 드롭 — 게시자가 붙이려는 분류 힌트일 뿐 데이터 노출이 아니므로 전체 실패시키지
 * 않음, 개수도 상한).
 *
 * Phase 5(`/api/knowledge-sources` POST) 생성 로직을 재사용한다 — TOCTOU 방지 락
 * (`withUserLock`)은 락 키까지 완전히 동일하게 맞춰 내부 경로와 외부 게시 경로가 같은
 * 사용자에게 동시에 들어와도 안전하게 직렬화된다. **중복 감지(`checkDuplicate`)는 Phase 5와
 * 달리 notebookId로 후보를 좁힌다**(§C, REV-007 CRITICAL-2 대응) — Phase 5 내부 라우트는
 * 세션 인증된 본인이 자기 노트북 전체를 비교 대상으로 삼아도 안전하지만, 이 경로는 외부
 * API 키 호출이라 scope 밖(같은 사용자의 다른 비공개 노트북) 문서의 제목+ID가
 * `duplicateCheck.matches[]`로 응답에 흘러나가면 안 된다.
 */
import { NextResponse } from 'next/server'
import type { NextRequest } from 'next/server'
import { prisma } from '@/lib/db'
import { verifyApiKey } from '@/lib/knowledge-api/apiKey'
import { notebookInScope, filterByScope } from '@/lib/knowledge-api/scope'
import { checkDuplicate } from '@/lib/knowledge/dedup'
import { MAX_CONTENT_CHARS } from '@/lib/knowledge/fileParse'
import { knowledgeNoteBuilder } from '@/lib/vault/noteBuilder'
import { withUserLock } from '@/lib/vault/userLock'
import { titleLengthError } from '@/app/api/knowledge-sources/_lib/validation'
import { attachTagNames } from '@/app/api/knowledge-sources/_lib/tags'

export const dynamic = 'force-dynamic'

const MAX_TAG_ITEMS = 50

interface PublishBody {
  title?: unknown
  content?: unknown
  notebookId?: unknown
  tagNames?: unknown
  allowDuplicate?: unknown
}

function retryHeaders(retryAfterSec?: number): HeadersInit | undefined {
  return retryAfterSec !== undefined ? { 'Retry-After': String(retryAfterSec) } : undefined
}

/** REV-007 MEDIUM 대응 — admin 발급 폼(`MAX_SCOPE_ITEMS=50`)과 동일한 개수 상한을 둬서
 *  canPublish 키 하나로 한 번의 요청에 임의 개수의 Tag를 생성하지 못하게 막는다. */
function parseTagNames(raw: unknown): string[] {
  if (!Array.isArray(raw)) return []
  const out: string[] = []
  const seen = new Set<string>()
  for (const item of raw) {
    if (out.length >= MAX_TAG_ITEMS) break
    if (typeof item !== 'string') continue
    const t = item.trim().normalize('NFC')
    if (!t || seen.has(t)) continue
    seen.add(t)
    out.push(t)
  }
  return out
}

export async function POST(req: NextRequest) {
  // §0 — 인증(해시조회 → revokedAt체크 → rate limit). search와 동일한 유일한 진입점.
  const rawKey = req.headers.get('x-api-key')
  const authResult = await verifyApiKey(rawKey)
  if (!authResult.ok) {
    return NextResponse.json({ ok: false, error: authResult.error }, { status: authResult.status, headers: retryHeaders(authResult.retryAfterSec) })
  }
  const key = authResult.key

  if (!key.canPublish) {
    return NextResponse.json({ ok: false, error: 'write scope가 없는 키입니다(canPublish=false)' }, { status: 403 })
  }

  const body = (await req.json().catch(() => ({}))) as PublishBody

  const title = typeof body.title === 'string' ? body.title.trim().normalize('NFC') : ''
  if (!title) return NextResponse.json({ ok: false, error: 'title은 필수입니다' }, { status: 400 })
  const titleError = titleLengthError(title)
  if (titleError) return NextResponse.json({ ok: false, error: titleError }, { status: 400 })

  const rawContent = typeof body.content === 'string' ? body.content.normalize('NFC') : ''
  if (!rawContent.trim()) return NextResponse.json({ ok: false, error: 'content는 필수입니다' }, { status: 400 })
  const truncated = rawContent.length > MAX_CONTENT_CHARS
  const content = truncated ? rawContent.slice(0, MAX_CONTENT_CHARS) : rawContent

  // §T — 테넌트 경계. 게시 소유자는 항상 이 키를 발급한 OWNER로 고정한다(notebook 조회
  // 결과를 신뢰하지 않음 — 아래 §A2가 그 notebook이 실제로 이 사용자 소유인지 재확인한다).
  const userId = key.issuerUserId

  // §A — notebookId는 필수 + scope 체크가 조회보다 먼저(존재 유무 흘리지 않기 위함).
  const notebookId = typeof body.notebookId === 'string' ? body.notebookId.trim() : ''
  if (!notebookId) return NextResponse.json({ ok: false, error: 'notebookId는 필수입니다' }, { status: 400 })
  if (!notebookInScope(notebookId, key.allowedNotebookIds)) {
    return NextResponse.json({ ok: false, error: 'notebookId가 이 키의 허용 범위 밖입니다' }, { status: 403 })
  }

  // §A2 — notebook이 존재하지 않는 경우와 다른 사용자 소유인 경우를 같은 메시지로 응답한다
  // (REV-007 CRITICAL-1 대응 — 타인 소유 notebookId의 존재 여부를 흘리지 않기 위함).
  const notebook = await prisma.notebook.findUnique({ where: { id: notebookId } })
  if (!notebook || notebook.userId !== userId) {
    return NextResponse.json({ ok: false, error: 'notebookId가 존재하지 않습니다' }, { status: 400 })
  }

  // §B — scope 밖 태그는 조용히 드롭(전체 요청을 막지 않음 — 위 docstring 참고).
  const requestedTagNames = parseTagNames(body.tagNames)
  const tagNames = filterByScope(requestedTagNames, key.allowedTags)

  const allowDuplicate = body.allowDuplicate === true

  // Phase 5(route.ts) "withUserLock('knowledge-dedup:'+userId, ...)"와 완전히 동일한 락
  // 키를 써서 내부 경로·외부 게시 경로가 같은 사용자에 대해 함께 직렬화되도록 한다.
  const result = await withUserLock(`knowledge-dedup:${userId}`, async () => {
    // §C — REV-007 CRITICAL-2 대응: Phase 5와 달리 notebookId로 후보를 좁힌다(노트북 무관
    // 비교는 scope 밖 문서의 제목+ID를 매치 결과로 노출시킬 수 있음).
    const candidates = await prisma.knowledgeSource.findMany({
      where: { userId, notebookId },
      select: { id: true, title: true, content: true },
    })
    const duplicateCheck = checkDuplicate({ title, content }, candidates)

    if (duplicateCheck.status === 'EXACT' && !allowDuplicate) {
      return { created: false as const, duplicateCheck }
    }

    const knowledgeSource = await prisma.knowledgeSource.create({
      data: { userId, notebookId, title, content, sourceType: 'EXTERNAL_PUBLISH', originRef: key.projectName },
    })

    if (tagNames.length > 0) {
      await attachTagNames(userId, knowledgeSource.id, tagNames)
    }

    return { created: true as const, duplicateCheck, knowledgeSource }
  })

  if (!result.created) {
    return NextResponse.json({ ok: true, created: false, duplicateCheck: result.duplicateCheck })
  }

  knowledgeNoteBuilder(result.knowledgeSource.id).catch((e) => {
    console.error(`[api/v1/knowledge/publish] vault 노트 생성 실패 knowledgeSource=${result.knowledgeSource.id}`, e)
  })

  return NextResponse.json(
    { ok: true, created: true, knowledgeSource: result.knowledgeSource, duplicateCheck: result.duplicateCheck, truncated },
    { status: 201 },
  )
}
