/**
 * SmartCollection.filterJson 검증 + Prisma where 변환 — task-004 analyst 산출물2
 * (agent-vault `task-004-phase3-knowledge-db.md` "산출물 2") 스키마·의사코드를 그대로 옮김.
 * `src/app/api/collections/**` 라우트끼리만 쓰는 헬퍼라 Next.js 라우트 파일 명명 규칙(`route.ts`)에
 * 걸리지 않는 `_lib/` 아래 둔다(라우팅에 노출되지 않음).
 *
 * ajv 설정은 프로젝트 관례(`src/lib/ai/schemaValidate.ts`)와 동일하게
 * `new Ajv({ allErrors: true, strict: false })`.
 */
import Ajv from 'ajv'
import type { Prisma } from '@prisma/client'

const ajv = new Ajv({ allErrors: true, strict: false })

export interface SmartCollectionFilter {
  /** Tag.id(cuid) 배열 — name이 아님(태그 rename에 안전). */
  tags?: string[]
  /** "ANY"(기본, OR) | "ALL"(AND) — tags 배열 내부에만 적용. */
  tagsMode?: 'ANY' | 'ALL'
  /** Template.category 소문자 값. */
  category?: string
  notebookId?: string
  /** YYYY-MM-DD, Recording.createdAt 기준(Asia/Seoul), inclusive. */
  dateFrom?: string
  dateTo?: string
  /** Speaker.displayName 완전일치. */
  speakerName?: string
}

const DATE_PATTERN = '^\\d{4}-\\d{2}-\\d{2}$'

const FILTER_JSON_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  properties: {
    tags: { type: 'array', items: { type: 'string', minLength: 1 } },
    tagsMode: { type: 'string', enum: ['ANY', 'ALL'] },
    category: { type: 'string', minLength: 1 },
    notebookId: { type: 'string', minLength: 1 },
    dateFrom: { type: 'string', pattern: DATE_PATTERN },
    dateTo: { type: 'string', pattern: DATE_PATTERN },
    speakerName: { type: 'string', minLength: 1 },
  },
} as const

const validateFn = ajv.compile(FILTER_JSON_SCHEMA)

/** 빈 조건 처리(analyst 산출물2) — 키 부재·null·빈 배열·빈 문자열은 저장 전에 제거해
 *  "해당 조건 무시"를 쓰기 시점에 정규화한다. `{}`가 되면 사용자 전체 녹음을 의미한다. */
function sanitize(raw: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {}
  for (const [k, v] of Object.entries(raw)) {
    if (v === null || v === undefined) continue
    if (typeof v === 'string' && v.trim().length === 0) continue
    if (Array.isArray(v) && v.length === 0) continue
    out[k] = v
  }
  return out
}

export type ValidateFilterResult =
  | { ok: true; filter: SmartCollectionFilter }
  | { ok: false; errors: string[] }

/** 쓰기(POST/PATCH)와 읽기(GET .../recordings, 구버전 데이터 방어) 양쪽에서 호출한다. */
export function validateFilterJson(input: unknown): ValidateFilterResult {
  if (input === null || typeof input !== 'object' || Array.isArray(input)) {
    return { ok: false, errors: ['filterJson은 object여야 합니다'] }
  }

  const sanitized = sanitize(input as Record<string, unknown>)

  const valid = validateFn(sanitized)
  if (!valid) {
    const errors = (validateFn.errors ?? []).map((e) => `${e.instancePath || '(루트)'}: ${e.message ?? '스키마 위반'}`)
    return { ok: false, errors }
  }

  const filter = sanitized as SmartCollectionFilter
  if (filter.dateFrom && filter.dateTo && filter.dateFrom > filter.dateTo) {
    return { ok: false, errors: ['dateFrom은 dateTo보다 이후일 수 없습니다'] }
  }

  return { ok: true, filter }
}

/**
 * 이질 조건 종류 간 항상 AND(v1 고정). `tags` 배열 내부만 tagsMode로 ANY/ALL.
 * userId 스코프는 filterJson이 아니라 이 함수의 `userId` 인자(SmartCollection.userId)에서 온다.
 */
export function buildRecordingWhere(userId: string, f: SmartCollectionFilter): Prisma.RecordingWhereInput {
  const and: Prisma.RecordingWhereInput[] = [{ userId }]

  if (f.notebookId) and.push({ notebookId: f.notebookId })

  if (f.dateFrom) {
    and.push({ createdAt: { gte: new Date(`${f.dateFrom}T00:00:00+09:00`) } })
  }
  if (f.dateTo) {
    const endExclusive = new Date(`${f.dateTo}T00:00:00+09:00`)
    endExclusive.setUTCDate(endExclusive.getUTCDate() + 1)
    and.push({ createdAt: { lt: endExclusive } })
  }

  if (f.tags && f.tags.length > 0) {
    if (f.tagsMode === 'ALL') {
      for (const tagId of f.tags) and.push({ tags: { some: { tagId } } })
    } else {
      and.push({ tags: { some: { tagId: { in: f.tags } } } })
    }
  }

  // "해당 category의 Template로 수행돼 status:'DONE'인 Analysis가 1건 이상 있는 녹음"
  // (Recording에 category 컬럼이 없음 — Analysis.templateId → Template.category 경유, 실측).
  if (f.category) {
    and.push({ analyses: { some: { status: 'DONE', template: { category: f.category } } } })
  }

  if (f.speakerName) {
    and.push({ speakers: { some: { displayName: f.speakerName } } })
  }

  return { AND: and }
}
