/**
 * POST /api/recordings/[id]/context — 전사 부가정보(주제/목적/이슈) + 화자 표시명 저장
 * (task-002 "전사 부가정보 입력" 절, `ContextForm.tsx`가 호출). 전부 선택 입력이라
 * 빈 값은 null로 저장한다.
 *
 * 한글 NFC 정규화(task-002 지시사항 "한글 NFC 정규화 적용 지점 반영") — bjj
 * `techMatch.js`의 `normalize()`와 동일 이유: 사용자가 입력한 한글이 자모 분리형(NFD)
 * 등 다른 정규화 형태로 들어올 수 있어, 나중에 같은 값을 비교/매칭(예: 태그 자동화,
 * Ask Q&A 화자명 인용)할 때 저장 시점에 형태를 통일해두지 않으면 문자열이 달라 보이는
 * 사고가 난다.
 */
import { NextResponse } from 'next/server'
import type { NextRequest } from 'next/server'
import { auth } from '@/lib/auth'
import { prisma } from '@/lib/db'

export const dynamic = 'force-dynamic'

function nfcOrNull(v: unknown): string | null {
  if (typeof v !== 'string') return null
  const t = v.normalize('NFC').trim()
  return t.length > 0 ? t : null
}

export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const session = await auth()
  if (!session) return NextResponse.json({ ok: false, error: 'unauthorized' }, { status: 401 })

  const { id } = await params
  const recording = await prisma.recording.findUnique({ where: { id }, select: { id: true, userId: true } })
  if (!recording || recording.userId !== session.user.id) {
    return NextResponse.json({ ok: false, error: 'not found' }, { status: 404 })
  }

  const body = (await req.json().catch(() => ({}))) as {
    topic?: unknown
    purpose?: unknown
    issues?: unknown
    speakers?: unknown
  }

  await prisma.recording.update({
    where: { id },
    data: {
      topic: nfcOrNull(body.topic),
      purpose: nfcOrNull(body.purpose),
      issues: nfcOrNull(body.issues),
    },
  })

  if (Array.isArray(body.speakers)) {
    for (const entry of body.speakers) {
      if (!entry || typeof entry !== 'object') continue
      const speakerId = (entry as { id?: unknown }).id
      if (typeof speakerId !== 'string') continue
      const displayName = nfcOrNull((entry as { displayName?: unknown }).displayName)

      // recordingId로도 스코프해 다른 사용자/녹음의 Speaker를 건드리지 못하게 한다.
      await prisma.speaker.updateMany({
        where: { id: speakerId, recordingId: id },
        data: { displayName },
      })
    }
  }

  return NextResponse.json({ ok: true })
}
