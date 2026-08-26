/**
 * GET /api/collections/[id]/recordings — SmartCollection 조건으로 동적 조회(task-004 analyst
 * 산출물2 "사용처"). SmartCollection 로드(userId 대조) → filterJson ajv 재검증(구버전/수동
 * 조작 데이터 방어) → `buildRecordingWhere`로 Prisma where 구성 → 조회.
 */
import { NextResponse } from 'next/server'
import type { NextRequest } from 'next/server'
import { auth } from '@/lib/auth'
import { prisma } from '@/lib/db'
import { buildRecordingWhere, validateFilterJson } from '../../_lib/filter'

export const dynamic = 'force-dynamic'

export async function GET(_req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const session = await auth()
  if (!session) return NextResponse.json({ ok: false, error: 'unauthorized' }, { status: 401 })

  const { id } = await params
  const collection = await prisma.smartCollection.findUnique({ where: { id } })
  if (!collection || collection.userId !== session.user.id) {
    return NextResponse.json({ ok: false, error: 'not found' }, { status: 404 })
  }

  const result = validateFilterJson(collection.filterJson)
  if (!result.ok) {
    // 구버전/수동 조작으로 저장 당시 검증을 우회한 데이터 — 빈 필터(전체 녹음)로 안전 폴백하지
    // 않고 명시적으로 오류를 알린다(조용히 다른 조건 세트를 보여주는 것이 더 위험).
    console.error(`[api/collections/${id}/recordings] filterJson 검증 실패`, result.errors)
    return NextResponse.json({ ok: false, error: '이 컬렉션의 filterJson이 손상되었습니다', details: result.errors }, { status: 422 })
  }

  const recordings = await prisma.recording.findMany({
    where: buildRecordingWhere(session.user.id, result.filter),
    orderBy: { createdAt: 'desc' },
    include: {
      notebook: { select: { id: true, name: true } },
      tags: { include: { tag: true } },
    },
  })

  return NextResponse.json({ ok: true, collection, recordings })
}
