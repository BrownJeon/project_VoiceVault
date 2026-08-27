/**
 * GET /api/knowledge-sources/[id] — 상세(본인 소유만).
 * PATCH /api/knowledge-sources/[id] — title/content/notebookId/tagNames 수정.
 * DELETE /api/knowledge-sources/[id] — 삭제(vault 노트 파일도 함께 정리).
 *
 * PATCH/DELETE 모두 JSON 본문만 받는다(파일 재업로드는 v1 범위 밖 — 재업로드가
 * 필요하면 새 KnowledgeSource를 생성한다). 중복 감지는 생성 시점에만 실행한다
 * (task-006 analyst 산출물1 "감지 시점" — "POST 트랜잭션 insert 직전"으로 명시, 수정
 * 시 재검사는 스펙 범위 밖이라 developer가 실행하지 않기로 정함).
 */
import { NextResponse } from 'next/server'
import type { NextRequest } from 'next/server'
import { auth } from '@/lib/auth'
import { prisma } from '@/lib/db'
import { MAX_CONTENT_CHARS } from '@/lib/knowledge/fileParse'
import { knowledgeNoteBuilder, removeKnowledgeNoteFile } from '@/lib/vault/noteBuilder'
import { syncKnowledgeSourceToKb, deleteKnowledgeSourceFromKb } from '@/lib/ai/kbSync'
import { parseTagNamesInput, replaceTagNames } from '../_lib/tags'
import { titleLengthError } from '../_lib/validation'

export const dynamic = 'force-dynamic'

async function loadOwned(id: string, userId: string) {
  const ks = await prisma.knowledgeSource.findUnique({ where: { id } })
  if (!ks || ks.userId !== userId) return null
  return ks
}

export async function GET(_req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const session = await auth()
  if (!session) return NextResponse.json({ ok: false, error: 'unauthorized' }, { status: 401 })

  const { id } = await params
  const ks = await prisma.knowledgeSource.findUnique({
    where: { id },
    include: { notebook: { select: { id: true, name: true } }, tags: { include: { tag: true } } },
  })
  if (!ks || ks.userId !== session.user.id) {
    return NextResponse.json({ ok: false, error: 'not found' }, { status: 404 })
  }

  return NextResponse.json({
    ok: true,
    knowledgeSource: {
      id: ks.id,
      title: ks.title,
      content: ks.content,
      sourceType: ks.sourceType,
      originRef: ks.originRef,
      createdAt: ks.createdAt,
      notebook: ks.notebook,
      tags: ks.tags.map((t) => t.tag),
    },
  })
}

export async function PATCH(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const session = await auth()
  if (!session) return NextResponse.json({ ok: false, error: 'unauthorized' }, { status: 401 })

  const { id } = await params
  const existing = await loadOwned(id, session.user.id)
  if (!existing) return NextResponse.json({ ok: false, error: 'not found' }, { status: 404 })

  const body = (await req.json().catch(() => ({}))) as {
    title?: unknown
    content?: unknown
    notebookId?: unknown
    tagNames?: unknown
  }

  const data: { title?: string; content?: string; notebookId?: string | null } = {}
  let truncated = false

  if (typeof body.title === 'string' && body.title.trim()) {
    const title = body.title.trim().normalize('NFC')
    const titleError = titleLengthError(title)
    if (titleError) return NextResponse.json({ ok: false, error: titleError }, { status: 400 })
    data.title = title
  }
  if (typeof body.content === 'string' && body.content.trim()) {
    // Reviewer REV-006 [MEDIUM] 대응 — 생성 경로(parseJsonInput)와 동일하게 수정
    // 경로에도 500,000자 상한을 적용한다(analyst 산출물3 안전 여유를 PATCH에서도 유지).
    const normalized = body.content.normalize('NFC')
    truncated = normalized.length > MAX_CONTENT_CHARS
    data.content = truncated ? normalized.slice(0, MAX_CONTENT_CHARS) : normalized
  }
  if (body.notebookId !== undefined) {
    const notebookId = typeof body.notebookId === 'string' && body.notebookId.trim() ? body.notebookId.trim() : null
    if (notebookId) {
      const notebook = await prisma.notebook.findUnique({ where: { id: notebookId } })
      if (!notebook || notebook.userId !== session.user.id) {
        return NextResponse.json({ ok: false, error: 'notebookId가 올바르지 않습니다' }, { status: 400 })
      }
    }
    data.notebookId = notebookId
  }

  const knowledgeSource = await prisma.knowledgeSource.update({ where: { id }, data })

  if (body.tagNames !== undefined) {
    await replaceTagNames(session.user.id, id, parseTagNamesInput(body.tagNames))
  }

  // fire-and-forget — 제목이 바뀌면 basename도 바뀌므로 knowledgeNoteBuilder 내부의
  // cleanupStaleKnowledgeNoteFiles가 옛 파일을 함께 정리한다.
  knowledgeNoteBuilder(id).catch((e) => {
    console.error(`[api/knowledge-sources/${id}] vault 노트 갱신 실패`, e)
  })

  // fire-and-forget — task-008 "KnowledgeSource 수정 시" KB 업서트 트리거(content가
  // 바뀌었을 때만이 아니라 title 변경도 청크 metadata.title에 반영돼야 하므로 항상 실행).
  // `existing.content`(update 이전 원본)를 함께 넘겨 content가 짧아졌을 때 정확한 이전
  // 청크 수를 계산해 orphan을 정리한다(Reviewer REV-008 [HIGH] 대응, kbSync.ts 참고).
  syncKnowledgeSourceToKb(id, existing.content).catch((e) => {
    console.error(`[api/knowledge-sources/${id}] KB 동기화 실패`, e)
  })

  return NextResponse.json({ ok: true, knowledgeSource, truncated })
}

export async function DELETE(_req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const session = await auth()
  if (!session) return NextResponse.json({ ok: false, error: 'unauthorized' }, { status: 401 })

  const { id } = await params
  const existing = await loadOwned(id, session.user.id)
  if (!existing) return NextResponse.json({ ok: false, error: 'not found' }, { status: 404 })

  await prisma.knowledgeSource.delete({ where: { id } })

  // fire-and-forget — 삭제된 소스의 vault 노트 파일을 즉시 정리한다.
  removeKnowledgeNoteFile(id, session.user.id).catch((e) => {
    console.error(`[api/knowledge-sources/${id}] vault 노트 삭제 실패`, e)
  })

  // fire-and-forget — task-008 판단: 삭제된 소스를 Ask Q&A가 계속 검색 결과로 노출하면
  // 안 되므로 KB 청크도 함께 정리한다(vault 정리와 동일 시점·동일 실행 모델). `existing.
  // content`(삭제 전 이미 조회해둔 원본)로 정확한 청크 수를 계산한다 — 레코드가 지워진
  // 뒤에는 알 수 없다(Reviewer REV-008 [HIGH] 대응, kbSync.ts 참고).
  deleteKnowledgeSourceFromKb(id, existing.content).catch((e) => {
    console.error(`[api/knowledge-sources/${id}] KB 정리 실패`, e)
  })

  return NextResponse.json({ ok: true })
}
