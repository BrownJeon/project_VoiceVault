/**
 * 교정 설정 조회·저장 (task-040).
 *
 * `GET`  → 현재 설정 + 고를 수 있는 모델 목록.
 * `PUT`  → 설정 저장(upsert). 설정을 한 번도 안 건드린 사용자는 행이 없고 기본값으로 동작한다.
 *
 * 설정은 **사용자별**이다. 소유권 개념이 따로 없고 세션의 userId가 곧 대상이라, 다른 사용자의
 * 설정을 가리킬 수 있는 입력 자체가 없다(라우트에 id 파라미터를 두지 않은 이유).
 *
 * 모델 목록 조회가 실패해도 200을 준다 — 목록은 편의일 뿐이고, 그것 때문에 설정 화면 전체가
 * 죽으면 "모델을 못 고르는 것"이 "설정을 아예 못 바꾸는 것"으로 번진다(`listAvailableModels`
 * 가 던지지 않고 빈 배열을 주는 것과 같은 기조).
 */
import { NextResponse } from 'next/server'
import { auth } from '@/lib/auth'
import { prisma } from '@/lib/db'
import { listAvailableModels } from '@/lib/ai/llmClient'
import {
  CONFIDENCE_ORDER,
  DEFAULT_MIN_CONFIDENCE,
  getProofreadSettings,
  isConfidence,
  isValidModelName,
} from '@/lib/recordings/proofreadSettings'

export const dynamic = 'force-dynamic'

export async function GET() {
  const session = await auth()
  if (!session) return NextResponse.json({ ok: false, error: '로그인이 필요합니다' }, { status: 401 })

  const [settings, models] = await Promise.all([
    getProofreadSettings(session.user.id),
    listAvailableModels(),
  ])

  return NextResponse.json({
    ok: true,
    settings,
    models,
    confidenceOptions: CONFIDENCE_ORDER,
    /** 화면이 "기본값" 항목에 무엇이 쓰이는지 알려줄 수 있게 함께 내려준다. */
    defaultModel: process.env.AI_API_MODEL?.trim() || null,
  })
}

export async function PUT(req: Request) {
  const session = await auth()
  if (!session) return NextResponse.json({ ok: false, error: '로그인이 필요합니다' }, { status: 401 })

  const body = (await req.json().catch(() => ({}))) as { model?: unknown; minConfidence?: unknown }

  // `null`·빈 문자열은 "서버 기본값을 쓴다"는 뜻이다 — 지우기와 고르기를 한 필드로 다룬다.
  let model: string | null = null
  if (body.model != null && body.model !== '') {
    if (!isValidModelName(body.model)) {
      return NextResponse.json({ ok: false, error: '모델 이름 형식이 올바르지 않습니다' }, { status: 400 })
    }
    model = body.model
  }

  // 설치 모델 목록과 대조하지 않는다: 목록 조회가 실패했을 때 저장까지 막히고, M4에 방금 받은
  // 모델이 목록 캐시에 아직 없을 수도 있다. 잘못 고르면 그 교정 작업만 실패하고 사유가 남는다.
  const minConfidence = isConfidence(body.minConfidence) ? body.minConfidence : DEFAULT_MIN_CONFIDENCE

  const saved = await prisma.proofreadSetting.upsert({
    where: { userId: session.user.id },
    create: { userId: session.user.id, model, minConfidence },
    update: { model, minConfidence },
    select: { model: true, minConfidence: true },
  })

  return NextResponse.json({ ok: true, settings: { model: saved.model ?? null, minConfidence: saved.minConfidence } })
}
