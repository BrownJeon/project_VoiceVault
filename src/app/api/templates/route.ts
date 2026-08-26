/**
 * GET /api/templates — 로그인한 사용자가 쓸 수 있는 템플릿 전체(시스템 6종 + 본인 소유
 * 사용자 정의) 목록.
 * POST /api/templates — 사용자 정의 템플릿 생성. `promptTemplate`은 §1-B Pass 0(구문),
 * `outputSchema`는 §1-E(`assertSupportedSchema`)로 저장 시 검증한다(task-003 developer
 * 인계 체크리스트 4항) — 오류 코드·대상 토큰을 그대로 응답에 실어 UI가 노출할 수 있게 한다.
 */
import { NextResponse } from 'next/server'
import type { NextRequest } from 'next/server'
import type { Prisma } from '@prisma/client'
import { auth } from '@/lib/auth'
import { prisma } from '@/lib/db'
import { validateTemplateSyntax, TemplateSyntaxError } from '@/lib/ai/promptBuilder'
import { assertSupportedSchema, SchemaValidationError } from '@/lib/ai/schemaValidate'

export const dynamic = 'force-dynamic'

export async function GET() {
  const session = await auth()
  if (!session) return NextResponse.json({ ok: false, error: 'unauthorized' }, { status: 401 })

  const templates = await prisma.template.findMany({
    where: { OR: [{ isSystem: true }, { userId: session.user.id }] },
    orderBy: [{ isSystem: 'desc' }, { createdAt: 'asc' }],
  })

  return NextResponse.json({ ok: true, templates })
}

export async function POST(req: NextRequest) {
  const session = await auth()
  if (!session) return NextResponse.json({ ok: false, error: 'unauthorized' }, { status: 401 })

  const body = (await req.json().catch(() => ({}))) as {
    name?: unknown
    category?: unknown
    description?: unknown
    promptTemplate?: unknown
    outputSchema?: unknown
  }

  const name = typeof body.name === 'string' ? body.name.trim().normalize('NFC') : ''
  const category = typeof body.category === 'string' ? body.category.trim().toLowerCase() : ''
  const description =
    typeof body.description === 'string' && body.description.trim() ? body.description.trim().normalize('NFC') : null
  const promptTemplate = typeof body.promptTemplate === 'string' ? body.promptTemplate : ''

  if (!name || !category || !promptTemplate) {
    return NextResponse.json({ ok: false, error: 'name/category/promptTemplate은 필수입니다' }, { status: 400 })
  }

  try {
    validateTemplateSyntax(promptTemplate)
  } catch (e) {
    if (e instanceof TemplateSyntaxError) {
      return NextResponse.json({ ok: false, error: e.message, code: e.code, token: e.token }, { status: 400 })
    }
    throw e
  }

  let normalizedSchema: unknown
  let warnings: string[] = []
  try {
    const result = assertSupportedSchema(body.outputSchema)
    normalizedSchema = result.schema
    warnings = result.warnings
  } catch (e) {
    if (e instanceof SchemaValidationError) {
      return NextResponse.json({ ok: false, error: e.message, code: e.code }, { status: 400 })
    }
    throw e
  }

  const template = await prisma.template.create({
    data: {
      userId: session.user.id,
      name,
      category,
      description,
      promptTemplate,
      outputSchema: normalizedSchema as Prisma.InputJsonValue,
      isSystem: false,
    },
  })

  return NextResponse.json({ ok: true, template, warnings }, { status: 201 })
}
