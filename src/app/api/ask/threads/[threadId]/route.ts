/**
 * GET /api/ask/threads/[threadId] — 스레드 상세(메시지 전체, createdAt 오름차순).
 * DELETE /api/ask/threads/[threadId] — 스레드 삭제(메시지는 `onDelete: Cascade`로 함께 삭제).
 *
 * OWNER 전용 게이트는 `threads/route.ts` 상단 주석 참고 — 이 파일도 동일 원칙.
 *
 * 이 GET은 task-032부터 **답변 진행 상태의 폴링 지점**이자 **고아 정리(lazy sweep) 지점**을
 * 겸한다 — 시효를 넘긴 `RUNNING` 답변을 그 자리에서 마감(+환불)한다. 근거·계약은 아래 GET
 * 본문 주석과 `lib/ask/orphanCleanup.ts` 헤더 참고.
 */
import { NextResponse } from 'next/server'
import type { NextRequest } from 'next/server'
import type { Prisma } from '@prisma/client'
import { auth } from '@/lib/auth'
import { prisma } from '@/lib/db'
import { sweepAskThreadOrphans } from '@/lib/ask/orphanCleanup'

export const dynamic = 'force-dynamic'

/** 본조회와 sweep 후 재조회가 **반드시 같은 모양**이어야 한다 — 두 벌로 두면 정리가 일어난
 *  응답에서만 정렬·필드가 달라져 화면이 조용히 달라진다. 한 곳에서만 정의한다.
 *
 *  `id`를 2순위 키로 두는 이유(task-032): 질문·답변 두 행이 **같은 트랜잭션**에서 만들어져
 *  `createdAt`이 같은 밀리초에 찍힐 수 있는데, 그때 1순위만으로는 순서가 미정이라 답변
 *  말풍선이 질문 위로 올라갈 수 있다. `cuid()`는 생성 순서대로 증가해 안정적인 tiebreaker다. */
const THREAD_MESSAGES_QUERY = {
  orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
} satisfies Pick<Prisma.QaMessageFindManyArgs, 'orderBy'>

async function loadOwnedThread(threadId: string, userId: string) {
  const thread = await prisma.qaThread.findUnique({ where: { id: threadId } })
  if (!thread || thread.userId !== userId) return null
  return thread
}

export async function GET(_req: NextRequest, { params }: { params: Promise<{ threadId: string }> }) {
  const session = await auth()
  if (!session) return NextResponse.json({ ok: false, error: 'unauthorized' }, { status: 401 })
  if (session.user.role !== 'OWNER') {
    return NextResponse.json({ ok: false, error: 'Ask Q&A는 OWNER 전용 기능입니다' }, { status: 403 })
  }

  const { threadId } = await params
  const thread = await loadOwnedThread(threadId, session.user.id)
  if (!thread) return NextResponse.json({ ok: false, error: 'not found' }, { status: 404 })

  let messages = await prisma.qaMessage.findMany({ where: { threadId }, ...THREAD_MESSAGES_QUERY })

  // ── 고아 정리(lazy sweep) ────────────────────────────────────────────────────
  // **이 폴링 GET이 정리 지점인 이유**: 다음 폴링 예약 여부는 응답을 처리한 뒤에야 결정되므로,
  // 정체 임계를 넘긴 뒤 반드시 폴링 GET이 1회 더 여기 도착한다. 그 GET에서 정리하면 응답에
  // 이미 FAILED가 실려, 사용자는 진행 중 말풍선 대신 곧장 실패 사유를 본다. 폴링이 멈춘
  // 뒤에는 새로고침·재접속의 GET이 같은 역할을 한다.
  //
  // **정상 경로 추가 쿼리 0**: 판정은 위에서 이미 읽은 메시지 목록만으로 한다. 쓰기·재조회는
  // 고아를 실제로 발견했을 때만 일어나고, 그 빈도는 재기동 사건 단위다.
  // `sweepAskThreadOrphans`는 계약상 throw하지 않는다 — 정리 실패가 폴링 화면 전체를 에러로
  // 덮으면 안 되기 때문이다(orphanCleanup.ts 헤더).
  const swept = await sweepAskThreadOrphans(thread.userId, messages)
  if (swept) {
    // 재조회가 실패하면 원본을 그대로 응답한다 — 정리는 이미 커밋됐으므로 다음 폴링이 새
    // 상태를 본다. 여기서 500을 내면 정리에 성공하고도 화면을 죽이는 셈이다.
    const refreshed = await prisma.qaMessage
      .findMany({ where: { threadId }, ...THREAD_MESSAGES_QUERY })
      .catch(() => null)
    if (refreshed) messages = refreshed
  }

  return NextResponse.json({ ok: true, thread, messages })
}

export async function DELETE(_req: NextRequest, { params }: { params: Promise<{ threadId: string }> }) {
  const session = await auth()
  if (!session) return NextResponse.json({ ok: false, error: 'unauthorized' }, { status: 401 })
  if (session.user.role !== 'OWNER') {
    return NextResponse.json({ ok: false, error: 'Ask Q&A는 OWNER 전용 기능입니다' }, { status: 403 })
  }

  const { threadId } = await params
  const thread = await loadOwnedThread(threadId, session.user.id)
  if (!thread) return NextResponse.json({ ok: false, error: 'not found' }, { status: 404 })

  await prisma.qaThread.delete({ where: { id: threadId } })
  return NextResponse.json({ ok: true })
}
