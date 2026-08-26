/**
 * GET /api/admin/keys — OWNER 전용, 발급된 ExternalApiKey 목록.
 * POST /api/admin/keys — OWNER 전용, 신규 키 발급(task-007 "{projectName, allowedNotebookIds?,
 * allowedTags?, rpm?, rpd?}" 입력 계약 + canPublish 추가분).
 *
 * **평문 키는 이 POST 응답에서만 노출된다.** DB(`ExternalApiKey.keyHash`)에는 해시만
 * 저장하므로(스키마 주석 "평문 키는 발급 시점 응답에만 노출") GET 목록·이후 어떤 조회로도
 * 원본 키를 복원하거나 일부라도 미리보기 할 수 없다 — home-m4-api는 Redis에 평문을 남겨
 * `key[:8]+...+key[-4:]` 프리뷰를 제공하지만, 여기선 그 방식 자체가 불가능하도록 스키마가
 * 이미 더 보수적으로 설계돼 있다(발급자는 응답을 받는 즉시 안전한 곳에 보관해야 한다).
 *
 * **`issuerUserId`는 항상 이 요청의 세션 사용자(`guard.session.user.id`)로 서버가 직접
 * 채운다 — body로 지정 불가.** REV-007 CRITICAL-1 대응: 이 값이 `/v1/knowledge/*`의
 * 테넌트 경계가 되므로, 클라이언트가 다른 사용자의 id를 끼워넣을 수 있으면 그 경계 자체가
 * 무의미해진다.
 */
import { NextResponse } from 'next/server'
import type { NextRequest } from 'next/server'
import { prisma } from '@/lib/db'
import { generateApiKey, hashApiKey } from '@/lib/knowledge-api/apiKey'
import { requireOwnerSession } from './_lib/guard'

export const dynamic = 'force-dynamic'

const MAX_PROJECT_NAME_CHARS = 64
const MAX_SCOPE_ITEMS = 50

interface ApiKeyRow {
  id: string
  projectName: string
  issuerUserId: string
  allowedNotebookIds: unknown
  allowedTags: unknown
  rpm: number | null
  rpd: number | null
  canPublish: boolean
  createdAt: Date
  revokedAt: Date | null
}

function serializeKey(row: ApiKeyRow) {
  return {
    id: row.id,
    projectName: row.projectName,
    issuerUserId: row.issuerUserId,
    allowedNotebookIds: row.allowedNotebookIds,
    allowedTags: row.allowedTags,
    rpm: row.rpm,
    rpd: row.rpd,
    canPublish: row.canPublish,
    createdAt: row.createdAt,
    revokedAt: row.revokedAt,
  }
}

export async function GET() {
  const guard = await requireOwnerSession()
  if ('response' in guard) return guard.response

  const rows = await prisma.externalApiKey.findMany({ orderBy: { createdAt: 'desc' } })
  return NextResponse.json({ ok: true, apiKeys: rows.map(serializeKey) })
}

interface CreateKeyBody {
  projectName?: unknown
  allowedNotebookIds?: unknown
  allowedTags?: unknown
  rpm?: unknown
  rpd?: unknown
  canPublish?: unknown
}

/** 문자열 배열만 통과, 공백 trim·빈값 제거·개수 상한(오남용 방지). `undefined` 반환 =
 *  "지정 안 함"(무제한 scope로 저장, `scope.ts` null/빈배열 컨벤션과 매칭). */
function parseScopeInput(value: unknown): string[] | undefined {
  if (value === undefined) return undefined
  if (!Array.isArray(value)) return undefined
  const out = value
    .filter((v): v is string => typeof v === 'string')
    .map((v) => v.trim())
    .filter((v) => v.length > 0)
    .slice(0, MAX_SCOPE_ITEMS)
  return out.length > 0 ? out : undefined
}

function parsePositiveInt(value: unknown): number | undefined {
  if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0) return undefined
  return Math.floor(value)
}

export async function POST(req: NextRequest) {
  const guard = await requireOwnerSession()
  if ('response' in guard) return guard.response

  const body = (await req.json().catch(() => ({}))) as CreateKeyBody

  const projectName = typeof body.projectName === 'string' ? body.projectName.trim() : ''
  if (!projectName) {
    return NextResponse.json({ ok: false, error: 'projectName은 필수입니다' }, { status: 400 })
  }
  if (projectName.length > MAX_PROJECT_NAME_CHARS) {
    return NextResponse.json({ ok: false, error: `projectName은 ${MAX_PROJECT_NAME_CHARS}자를 넘을 수 없습니다` }, { status: 400 })
  }

  const allowedNotebookIds = parseScopeInput(body.allowedNotebookIds)
  const allowedTags = parseScopeInput(body.allowedTags)
  const rpm = parsePositiveInt(body.rpm)
  const rpd = parsePositiveInt(body.rpd)
  const canPublish = body.canPublish === true

  const rawKey = generateApiKey()
  const keyHash = hashApiKey(rawKey)

  const row = await prisma.externalApiKey.create({
    data: {
      projectName,
      keyHash,
      // REV-007 CRITICAL-1 — 세션에서 나온 값만 사용(body로 지정 불가). 이 키가 접근 가능한
      // 데이터는 항상 이 사용자(발급한 OWNER) 소유로 고정된다.
      issuerUserId: guard.session.user.id,
      allowedNotebookIds,
      allowedTags,
      rpm,
      rpd,
      canPublish,
    },
  })

  return NextResponse.json({ ok: true, apiKey: serializeKey(row), key: rawKey }, { status: 201 })
}
