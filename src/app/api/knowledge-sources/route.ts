/**
 * GET /api/knowledge-sources — 로그인 사용자의 KnowledgeSource 목록(+ 태그·노트북).
 * POST /api/knowledge-sources — 생성. 텍스트 붙여넣기(JSON)와 파일 업로드
 * (multipart/form-data) 두 경로를 Content-Type으로 분기한다(task-006 "Developer 담당").
 *
 * **EXACT 중복 게이트(Leader 결정, task-006 승인)**: 생성 직전 `checkDuplicate`(analyst
 * 산출물1, `src/lib/knowledge/dedup.ts`)를 실행해 결과를 항상 `duplicateCheck`로 반환한다.
 * SIMILAR는 순수 경고(항상 생성). **EXACT만** `allowDuplicate:true`가 없으면 실제 insert를
 * 하지 않고 `{ok:true, created:false, duplicateCheck}`(200)로 응답 — 클라이언트가 사용자
 * 확인 후 `allowDuplicate:true`로 재요청한다.
 */
import { NextResponse } from 'next/server'
import type { NextRequest } from 'next/server'
import path from 'node:path'
import { auth } from '@/lib/auth'
import { prisma } from '@/lib/db'
import { checkDuplicate } from '@/lib/knowledge/dedup'
import {
  parseUploadedFile,
  sanitizeOriginRefFilename,
  FileParseError,
  MAX_UPLOAD_BYTES,
  MAX_CONTENT_CHARS,
} from '@/lib/knowledge/fileParse'
import { knowledgeNoteBuilder } from '@/lib/vault/noteBuilder'
import { syncKnowledgeSourceToKb } from '@/lib/ai/kbSync'
import { withUserLock } from '@/lib/vault/userLock'
import { parseTagNamesInput, attachTagNames } from './_lib/tags'
import { titleLengthError } from './_lib/validation'

export const dynamic = 'force-dynamic'

type SourceType = 'MANUAL' | 'FILE_UPLOAD'

interface ParsedCreateInput {
  title: string
  content: string
  notebookId: string | null
  tagNames: string[]
  allowDuplicate: boolean
  sourceType: SourceType
  originRef: string | null
  truncated: boolean
}

async function parseMultipartInput(req: NextRequest): Promise<ParsedCreateInput | NextResponse> {
  const form = await req.formData().catch(() => null)
  const file = form?.get('file')
  if (!form || !(file instanceof File) || file.size === 0) {
    return NextResponse.json({ ok: false, error: '파일이 필요합니다' }, { status: 400 })
  }
  if (file.size > MAX_UPLOAD_BYTES) {
    return NextResponse.json({ ok: false, error: '파일 크기가 10MB를 초과합니다' }, { status: 400 })
  }

  const buf = Buffer.from(await file.arrayBuffer())
  let parsed: { text: string; truncated: boolean }
  try {
    parsed = await parseUploadedFile(file.name || 'file', buf)
  } catch (e) {
    if (e instanceof FileParseError) {
      return NextResponse.json({ ok: false, error: e.message }, { status: e.status })
    }
    throw e
  }

  const titleRaw = form.get('title')
  const title =
    (typeof titleRaw === 'string' && titleRaw.trim().normalize('NFC')) || path.parse(file.name || 'source').name

  const notebookIdRaw = form.get('notebookId')
  const notebookId = typeof notebookIdRaw === 'string' && notebookIdRaw.trim() ? notebookIdRaw.trim() : null

  const tagNamesRaw = form.get('tagNames')
  const tagNames = parseTagNamesInput(typeof tagNamesRaw === 'string' ? tagNamesRaw : null)

  const allowDuplicateRaw = form.get('allowDuplicate')
  const allowDuplicate = allowDuplicateRaw === 'true' || allowDuplicateRaw === '1'

  return {
    title,
    content: parsed.text,
    notebookId,
    tagNames,
    allowDuplicate,
    sourceType: 'FILE_UPLOAD',
    originRef: sanitizeOriginRefFilename(file.name || 'file'),
    truncated: parsed.truncated,
  }
}

async function parseJsonInput(req: NextRequest): Promise<ParsedCreateInput | NextResponse> {
  const body = (await req.json().catch(() => ({}))) as {
    title?: unknown
    content?: unknown
    notebookId?: unknown
    tagNames?: unknown
    allowDuplicate?: unknown
  }

  const title = typeof body.title === 'string' ? body.title.trim().normalize('NFC') : ''
  const rawContent = typeof body.content === 'string' ? body.content.normalize('NFC') : ''
  const notebookId = typeof body.notebookId === 'string' && body.notebookId.trim() ? body.notebookId.trim() : null
  const tagNames = parseTagNamesInput(body.tagNames)
  const allowDuplicate = body.allowDuplicate === true

  // Reviewer REV-006 [MEDIUM] 대응 — 500,000자 상한(analyst 산출물3 "MediumText 16MB
  // 대비 안전 여유")이 지금까지 파일 업로드 파싱 경로에만 걸려 있었다. 텍스트
  // 붙여넣기(MANUAL)가 가장 흔히 쓰일 생성 경로인데 여기 상한이 없으면 그 안전
  // 여유가 사실상 지켜지지 않으므로, `fileParse.ts`와 동일한 상수·동일한 절단
  // 방식(초과분 절단 + truncated:true)을 그대로 재사용한다.
  const truncated = rawContent.length > MAX_CONTENT_CHARS
  const content = truncated ? rawContent.slice(0, MAX_CONTENT_CHARS) : rawContent

  return {
    title,
    content,
    notebookId,
    tagNames,
    allowDuplicate,
    sourceType: 'MANUAL',
    originRef: null,
    truncated,
  }
}

export async function GET() {
  const session = await auth()
  if (!session) return NextResponse.json({ ok: false, error: 'unauthorized' }, { status: 401 })

  const sources = await prisma.knowledgeSource.findMany({
    where: { userId: session.user.id },
    orderBy: { createdAt: 'desc' },
    include: {
      notebook: { select: { id: true, name: true } },
      tags: { include: { tag: true } },
    },
  })

  return NextResponse.json({
    ok: true,
    knowledgeSources: sources.map((s) => ({
      id: s.id,
      title: s.title,
      sourceType: s.sourceType,
      originRef: s.originRef,
      createdAt: s.createdAt,
      notebook: s.notebook,
      tags: s.tags.map((t) => t.tag),
    })),
  })
}

export async function POST(req: NextRequest) {
  const session = await auth()
  if (!session) return NextResponse.json({ ok: false, error: 'unauthorized' }, { status: 401 })

  const contentType = req.headers.get('content-type') || ''
  const parsed = contentType.includes('multipart/form-data') ? await parseMultipartInput(req) : await parseJsonInput(req)
  if (parsed instanceof NextResponse) return parsed

  const { title, content, notebookId, tagNames, allowDuplicate, sourceType, originRef, truncated } = parsed

  if (!title) return NextResponse.json({ ok: false, error: 'title은 필수입니다' }, { status: 400 })
  const titleError = titleLengthError(title)
  if (titleError) return NextResponse.json({ ok: false, error: titleError }, { status: 400 })
  if (!content.trim()) return NextResponse.json({ ok: false, error: 'content는 필수입니다' }, { status: 400 })

  if (notebookId) {
    const notebook = await prisma.notebook.findUnique({ where: { id: notebookId } })
    if (!notebook || notebook.userId !== session.user.id) {
      return NextResponse.json({ ok: false, error: 'notebookId가 올바르지 않습니다' }, { status: 400 })
    }
  }

  // Reviewer REV-006 [LOW] 대응 — `checkDuplicate` 조회와 `create`가 트랜잭션 없이
  // 순차 실행되면, 같은 사용자가 동일 콘텐츠를 거의 동시에 두 번 POST할 때 둘 다
  // 서로의 in-flight insert를 보지 못해 EXACT 게이트를 우회할 수 있다(TOCTOU,
  // developer 자체 지적 + Reviewer 확인). 이미 존재하는 `withUserLock` 인프라로
  // "조회→조건부 생성" 구간 전체를 같은 사용자에 대해 직렬화해 저비용으로 닫는다.
  // analyst 산출물1 "노트북 무관 사용자 전체 KnowledgeSource가 비교 대상" — 이 모듈은
  // userId를 모르므로 호출측(여기)이 스코프한 후보를 넘긴다.
  const result = await withUserLock(`knowledge-dedup:${session.user.id}`, async () => {
    const candidates = await prisma.knowledgeSource.findMany({
      where: { userId: session.user.id },
      select: { id: true, title: true, content: true },
    })
    const duplicateCheck = checkDuplicate({ title, content }, candidates)

    // Leader 결정(task-006 승인) — EXACT만 allowDuplicate:true 없이는 생성을 막고 확인을 받는다.
    if (duplicateCheck.status === 'EXACT' && !allowDuplicate) {
      return { created: false as const, duplicateCheck }
    }

    const knowledgeSource = await prisma.knowledgeSource.create({
      data: { userId: session.user.id, notebookId, title, content, sourceType, originRef },
    })

    if (tagNames.length > 0) {
      await attachTagNames(session.user.id, knowledgeSource.id, tagNames)
    }

    return { created: true as const, duplicateCheck, knowledgeSource }
  })

  if (!result.created) {
    return NextResponse.json({ ok: true, created: false, duplicateCheck: result.duplicateCheck })
  }

  // fire-and-forget — task-006 "buildKnowledgeSourceNote 연결". Phase 1/4와 동일 실행
  // 모델(analysis DONE 시점 noteBuilder(recordingId) 호출과 동일하게, 응답을 막지 않는다).
  // `knowledgeNoteBuilder`는 자신만의 락(`knowledge:${id}`)을 쓰므로 위 사용자 단위
  // 락 밖에서 호출해도 안전하다.
  knowledgeNoteBuilder(result.knowledgeSource.id).catch((e) => {
    console.error(`[api/knowledge-sources] vault 노트 생성 실패 knowledgeSource=${result.knowledgeSource.id}`, e)
  })

  // fire-and-forget — task-008 "KnowledgeSource 생성 시" KB 업서트 트리거.
  syncKnowledgeSourceToKb(result.knowledgeSource.id).catch((e) => {
    console.error(`[api/knowledge-sources] KB 동기화 실패 knowledgeSource=${result.knowledgeSource.id}`, e)
  })

  return NextResponse.json(
    { ok: true, created: true, knowledgeSource: result.knowledgeSource, duplicateCheck: result.duplicateCheck, truncated },
    { status: 201 },
  )
}
