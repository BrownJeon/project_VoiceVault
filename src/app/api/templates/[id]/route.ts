/**
 * GET /api/templates/[id] — 템플릿 상세(시스템 템플릿 또는 본인 소유).
 * PATCH /api/templates/[id] — 사용자 정의 템플릿 수정(시스템 템플릿은 읽기 전용 — 403).
 * DELETE /api/templates/[id] — 사용자 정의 템플릿 삭제(시스템 템플릿은 403). 이미 분석에
 * 쓰인 템플릿은 `Analysis.templateId`가 `onDelete: Restrict`라 FK 제약으로 자동 거부된다.
 */
import { NextResponse } from 'next/server'
import type { NextRequest } from 'next/server'
import type { Prisma } from '@prisma/client'
import { auth } from '@/lib/auth'
import { prisma } from '@/lib/db'
import { validateTemplateSyntax, TemplateSyntaxError } from '@/lib/ai/promptBuilder'
import { assertSupportedSchema, SchemaValidationError } from '@/lib/ai/schemaValidate'

export const dynamic = 'force-dynamic'

async function loadAccessible(id: string, userId: string) {
  const template = await prisma.template.findUnique({ where: { id } })
  if (!template) return null
  if (template.isSystem) return template
  if (template.userId === userId) return template
  return null
}

export async function GET(_req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const session = await auth()
  if (!session) return NextResponse.json({ ok: false, error: 'unauthorized' }, { status: 401 })

  const { id } = await params
  const template = await loadAccessible(id, session.user.id)
  if (!template) return NextResponse.json({ ok: false, error: 'not found' }, { status: 404 })

  // task-015 IMP-003 — 상세 화면이 "이 템플릿으로 만든 분석 N건" 경고를 띄우고 삭제
  // 버튼을 미리 막기 위한 값(`Analysis.templateId`가 onDelete: Restrict라 분석이 하나라도
  // 있으면 DELETE가 409로 거부된다). 본인 녹음의 분석만 센다 — 시스템 템플릿은 전 사용자
  // 공용이라 조건 없이 세면 타 사용자의 사용량이 노출된다(테넌트 경계 유지).
  const analysesCount = await prisma.analysis.count({
    where: { templateId: id, recording: { userId: session.user.id } },
  })

  return NextResponse.json({ ok: true, template, analysesCount })
}

export async function PATCH(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const session = await auth()
  if (!session) return NextResponse.json({ ok: false, error: 'unauthorized' }, { status: 401 })

  const { id } = await params
  const existing = await prisma.template.findUnique({ where: { id } })
  if (!existing || (!existing.isSystem && existing.userId !== session.user.id)) {
    return NextResponse.json({ ok: false, error: 'not found' }, { status: 404 })
  }
  if (existing.isSystem) {
    return NextResponse.json({ ok: false, error: '시스템 템플릿은 읽기 전용입니다' }, { status: 403 })
  }

  const body = (await req.json().catch(() => ({}))) as {
    name?: unknown
    category?: unknown
    description?: unknown
    promptTemplate?: unknown
    outputSchema?: unknown
  }

  const data: Prisma.TemplateUpdateInput = {}

  if (typeof body.name === 'string' && body.name.trim()) {
    data.name = body.name.trim().normalize('NFC')
  }
  if (typeof body.category === 'string' && body.category.trim()) {
    data.category = body.category.trim().toLowerCase()
  }
  if ('description' in body) {
    data.description =
      typeof body.description === 'string' && body.description.trim() ? body.description.trim().normalize('NFC') : null
  }
  if (typeof body.promptTemplate === 'string') {
    try {
      validateTemplateSyntax(body.promptTemplate)
    } catch (e) {
      if (e instanceof TemplateSyntaxError) {
        return NextResponse.json({ ok: false, error: e.message, code: e.code, token: e.token }, { status: 400 })
      }
      throw e
    }
    data.promptTemplate = body.promptTemplate
  }

  let warnings: string[] = []
  if (body.outputSchema !== undefined) {
    try {
      const result = assertSupportedSchema(body.outputSchema)
      data.outputSchema = result.schema as Prisma.InputJsonValue
      warnings = result.warnings
    } catch (e) {
      if (e instanceof SchemaValidationError) {
        return NextResponse.json({ ok: false, error: e.message, code: e.code }, { status: 400 })
      }
      throw e
    }
  }

  const template = await prisma.template.update({ where: { id }, data })
  return NextResponse.json({ ok: true, template, warnings })
}

export async function DELETE(_req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const session = await auth()
  if (!session) return NextResponse.json({ ok: false, error: 'unauthorized' }, { status: 401 })

  const { id } = await params
  const existing = await prisma.template.findUnique({ where: { id } })
  if (!existing || (!existing.isSystem && existing.userId !== session.user.id)) {
    return NextResponse.json({ ok: false, error: 'not found' }, { status: 404 })
  }
  if (existing.isSystem) {
    return NextResponse.json({ ok: false, error: '시스템 템플릿은 삭제할 수 없습니다' }, { status: 403 })
  }

  try {
    await prisma.template.delete({ where: { id } })
  } catch (e) {
    // Analysis.templateId는 onDelete: Restrict — 이미 분석 이력이 있는 템플릿은 FK 제약으로 거부된다.
    console.error(`[api/templates/${id}] 삭제 실패`, e)
    return NextResponse.json({ ok: false, error: '이미 분석에 사용된 템플릿은 삭제할 수 없습니다' }, { status: 409 })
  }

  return NextResponse.json({ ok: true })
}
