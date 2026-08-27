/**
 * POST /api/recordings/[id]/context — 전사 부가정보(주제/목적/이슈) + 화자 표시명 저장
 * (task-002 "전사 부가정보 입력" 절, `ContextForm.tsx`가 호출). 전부 선택 입력이라
 * 빈 값은 null로 저장한다.
 *
 * **task-015 IMP-002b — 저장 후 파생물 재생성 트리거**: 화자 표시명은 vault 노트
 * (frontmatter `speakers`, "전사 원문" 블록의 화자 접두)와 Ask KB 청크(청크 text의
 * `화자명: ` 접두, `metadata.speakerNames`)에 **실제로 박히는 값**이고, topic/purpose는
 * 노트 frontmatter·info 콜아웃에 들어간다. 그런데 이 라우트는 지금까지 저장만 하고
 * 재생성을 호출하지 않아, 표시명을 고쳐도 다음 분석 DONE 때까지 vault·KB가 옛 이름을
 * 들고 있었다. IMP-002와 같은 트리거(`regenerateRecordingDerivatives`, 같은 직렬화 락)를
 * 달아 이 선례를 해소한다.
 *
 * **`Transcript.contentVersion`은 올리지 않는다**(analyst §5, AC-B3). 화자 표시명·부가정보는
 * 전사 "내용"이 아니라 메타데이터이고, 분석 결과의 사실 관계는 전사 내용에서 나온다 —
 * 표시명 오타를 고칠 때마다 기존 분석에 "수정 전 전사 기준" 배지가 뜨고 재분석(과금)을
 * 권하는 것은 사용자 기대 위반이다. 그래서 이 라우트는 결정적 파생물(vault·KB)만 다시
 * 만들고 LLM 파생물(Analysis·MindMap)의 stale 판정은 건드리지 않는다.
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
import { regenerateRecordingDerivatives } from '@/lib/recordings/derivatives'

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

  // 커밋 후 fire-and-forget(IMP-002b) — LLM을 부르지 않으므로 과금이 발생하지 않고
  // `contentVersion`도 건드리지 않는다(AC-B3). 실패해도 저장 자체는 이미 끝났고 두
  // 재생성 모두 멱등이라 다음 트리거에서 복구된다.
  regenerateRecordingDerivatives(id, `api/recordings/${id}/context`).catch((e) => {
    console.error(`[api/recordings/${id}/context] 파생물 재생성 실패 recording=${id}`, e)
  })

  return NextResponse.json({ ok: true })
}
