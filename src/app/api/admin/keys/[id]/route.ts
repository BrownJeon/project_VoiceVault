/**
 * DELETE /api/admin/keys/[id] — OWNER 전용, 키 폐기. `ExternalApiKey` 행을 삭제하지 않고
 * `revokedAt`을 세팅하는 소프트 폐기다(`ShareLink.revokedAt`과 동일 컨벤션) — 감사 이력을
 * 남기고, `ExternalApiUsage`(rate limit 카운터, `onDelete: Cascade`)가 하드 삭제 시 함께
 * 사라지는 것도 피한다.
 */
import { NextResponse } from 'next/server'
import { prisma } from '@/lib/db'
import { requireOwnerSession } from '../_lib/guard'

export const dynamic = 'force-dynamic'

export async function DELETE(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const guard = await requireOwnerSession()
  if ('response' in guard) return guard.response

  const { id } = await params
  const row = await prisma.externalApiKey.findUnique({ where: { id } })
  if (!row) return NextResponse.json({ ok: false, error: 'not found' }, { status: 404 })

  if (row.revokedAt) {
    return NextResponse.json({ ok: true, apiKey: { id: row.id, revokedAt: row.revokedAt } })
  }

  const updated = await prisma.externalApiKey.update({ where: { id }, data: { revokedAt: new Date() } })
  return NextResponse.json({ ok: true, apiKey: { id: updated.id, revokedAt: updated.revokedAt } })
}
