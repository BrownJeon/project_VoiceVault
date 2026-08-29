/**
 * PATCH /api/profile — 표시 이름(`User.name`) 수정. task-023 라운드 D 사양 §6.
 *
 * 이 라운드에서 사용자가 고칠 수 있는 프로필 항목은 `name` **하나뿐**이다(§1-3):
 * `email`·`oauthId`는 신원이라 수정 불가, `image`는 Google 아바타(업로드 인프라 없음),
 * `role`·`plan`은 권한/과금이라 사용자 수정 대상이 아니다. 스키마 변경 0건.
 *
 * **인가**: `auth()` 세션 필수 + `where: { id: session.user.id }`로 스코프. 본문·URL에서
 * 대상 사용자 id를 받지 않으므로 타인 프로필을 건드릴 경로 자체가 없다(§5).
 */
import { NextResponse } from 'next/server'
import type { NextRequest } from 'next/server'
import { auth } from '@/lib/auth'
import { prisma } from '@/lib/db'

export const dynamic = 'force-dynamic'

/** 화면 표시 한계 기준(§1-3). 컬럼은 VARCHAR(191)이라 여유가 있다. */
const NAME_MAX = 80

/** 제어문자(개행·널바이트 포함). 로그·파일명·헤더로 흘러가는 값이라 조용히 지우지 않고 거부한다. */
const CONTROL_CHARS = /\p{Cc}/u

export async function PATCH(req: NextRequest) {
  const session = await auth()
  if (!session) return NextResponse.json({ ok: false, error: 'unauthorized' }, { status: 401 })

  const body = (await req.json().catch(() => null)) as { name?: unknown } | null
  const raw = typeof body?.name === 'string' ? body.name : ''
  const name = raw.trim()

  if (name.length === 0) {
    return NextResponse.json({ ok: false, error: 'INVALID_NAME', message: '이름을 입력해주세요.' }, { status: 400 })
  }
  if (Array.from(name).length > NAME_MAX) {
    return NextResponse.json(
      { ok: false, error: 'INVALID_NAME', message: '이름은 80자 이하여야 합니다.' },
      { status: 400 },
    )
  }
  // 사양 §7에 제어문자 전용 문구가 없다 — 문구를 창작하지 않고 확정 문구를 재사용한다.
  // (정상 UI로는 도달할 수 없는 입력이라 문구보다 "거부한다"는 사실이 계약이다.)
  if (CONTROL_CHARS.test(name)) {
    return NextResponse.json({ ok: false, error: 'INVALID_NAME', message: '이름을 입력해주세요.' }, { status: 400 })
  }

  try {
    const updated = await prisma.user.update({
      where: { id: session.user.id },
      data: { name },
      select: { name: true },
    })
    return NextResponse.json({ ok: true, name: updated.name })
  } catch (e) {
    console.error('[api/profile] 표시 이름 갱신 실패', e)
    return NextResponse.json(
      { ok: false, error: 'UPDATE_FAILED', message: '저장에 실패했습니다. 잠시 후 다시 시도해주세요.' },
      { status: 500 },
    )
  }
}
