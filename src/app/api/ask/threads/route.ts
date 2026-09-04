/**
 * GET /api/ask/threads — 로그인 사용자의 QaThread 목록(마지막 메시지 미리보기 포함).
 * POST /api/ask/threads — 새 스레드 생성.
 *
 * **Ask Q&A는 OWNER 전용 기능이다(task-008 지시에 없던 developer 판단 — 진행 기록에 근거
 * 남김)**: `docs.voicevault` KB 컬렉션에는 OWNER 소유 Recording/KnowledgeSource만 업서트된다
 * (`kbSync.ts` "OWNER 데이터만" 게이트, task-008 지시). `noteBuilder`/`knowledgeNoteBuilder`가
 * "vault는 단일 OWNER 전용이라 MEMBER 데이터가 섞이면 프라이버시 문제"라는 이유로 MEMBER를
 * no-op 처리해온 것과 대칭으로, 검색 쪽도 MEMBER가 Ask를 쓸 수 있게 두면 OWNER의 개인
 * 녹음·지식 내용을 MEMBER가 그대로 열람하게 되는 반대 방향의 프라이버시 문제가 생긴다.
 * KB 자체가 사용자별로 파티셔닝돼 있지 않으므로(단일 컬렉션), scope 필터로는 이 문제를
 * 막을 수 없다 — 기능 전체를 OWNER로 제한하는 것이 기존 원칙과 일관되고 가장 안전한
 * 선택이라 판단했다.
 */
import { NextResponse } from 'next/server'
import type { NextRequest } from 'next/server'
import { auth } from '@/lib/auth'
import { prisma } from '@/lib/db'

export const dynamic = 'force-dynamic'

export async function GET() {
  const session = await auth()
  if (!session) return NextResponse.json({ ok: false, error: 'unauthorized' }, { status: 401 })
  if (session.user.role !== 'OWNER') {
    return NextResponse.json({ ok: false, error: 'Ask Q&A는 OWNER 전용 기능입니다' }, { status: 403 })
  }

  const threads = await prisma.qaThread.findMany({
    where: { userId: session.user.id },
    orderBy: { updatedAt: 'desc' },
    include: {
      // `status`는 task-032가 추가했다 — 답변이 백그라운드로 돌면서 마지막 메시지가
      // `content:''`인 RUNNING 행일 수 있고, 그대로 내려보내면 목록 미리보기가 빈 줄이 된다.
      // 화면이 그 상태를 문구로 대체할 수 있도록 판단 근거를 함께 준다(select 필드 1개 추가).
      messages: {
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        take: 1,
        select: { content: true, role: true, createdAt: true, status: true },
      },
    },
  })

  return NextResponse.json({
    ok: true,
    threads: threads.map((t) => ({
      id: t.id,
      title: t.title,
      createdAt: t.createdAt,
      updatedAt: t.updatedAt,
      lastMessage: t.messages[0] ?? null,
    })),
  })
}

export async function POST(req: NextRequest) {
  const session = await auth()
  if (!session) return NextResponse.json({ ok: false, error: 'unauthorized' }, { status: 401 })
  if (session.user.role !== 'OWNER') {
    return NextResponse.json({ ok: false, error: 'Ask Q&A는 OWNER 전용 기능입니다' }, { status: 403 })
  }

  const body = (await req.json().catch(() => ({}))) as { title?: unknown }
  const title = typeof body.title === 'string' && body.title.trim() ? body.title.trim().slice(0, 200) : null

  const thread = await prisma.qaThread.create({ data: { userId: session.user.id, title } })
  return NextResponse.json({ ok: true, thread }, { status: 201 })
}
