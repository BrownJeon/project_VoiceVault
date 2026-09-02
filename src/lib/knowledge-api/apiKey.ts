/**
 * ExternalApiKey 발급/검증 — home-m4-api `app/auth.py` + `app/store.py`(task-007 벤치마킹
 * 대상)의 "평문 키 발급 시 1회만 노출, DB엔 해시만, X-API-Key → 해시조회 → revoked 체크 →
 * rate limit" 흐름을 그대로 옮긴다.
 *
 * **`verifyApiKey()`가 `/v1/knowledge/*` 전체의 유일한 인증 진입점이다.** home-m4-api에서
 * 발견된 허점(`/v1/chat`의 KB 자동주입 경로가 `assert_collection_scope()`를 거치지 않고
 * `kb.search()`를 직접 호출해 scope를 우회)은 "인증 함수 자체가 뚫린" 문제가 아니라 "보조
 * 경로가 인증 이후 단계(scope 체크)를 아예 안 거친" 문제였다. 재발 방지를 위해 이 프로젝트는
 * (1) `/v1/knowledge/search`·`/v1/knowledge/publish` 두 라우트만 존재하고 그 외 보조/내부
 * 경로를 두지 않으며, (2) 두 라우트 모두 `verifyApiKey()` 이후 `scope.ts`의 `itemInScope()`
 * (또는 `notebookInScope`)를 **모든 필터 분기·모든 반환 항목**에 예외 없이 적용한다(각 route.ts
 * 주석 참고) — "주 경로만 체크하고 보조 경로는 빠뜨리는" 실수가 애초에 발생할 수 없도록 진입점
 * 자체를 하나로 좁혔다.
 *
 * **REV-007 CRITICAL-1 대응(2026-08-26)**: home-m4-api형 우회("보조 경로가 scope 체크를
 * 빠뜨림")는 위 설계로 막혀 있었지만, notebookId/tags "scope" 모델 자체에 사용자(테넌트)
 * 경계가 없었다 — `ExternalApiKey`에 `userId`가 없어 scope가 무제한인 키가 발급자(OWNER)
 * 본인이 아니라 이 배포에 가입한 모든 사용자의 데이터를 대상으로 동작하는 결함이 있었다.
 * `ApiKeyContext.issuerUserId`(발급 시 세션에서 서버가 직접 채움, 클라이언트 지정 불가)가
 * 그 경계를 표현하며, `/v1/knowledge/search`·`/v1/knowledge/publish`는 이제 이 값을 항상
 * `where: { userId: issuerUserId }`로 강제한 뒤에야 notebookId/tags scope를 "그 안에서의"
 * 추가 제한으로 적용한다.
 */
import { randomBytes, createHash } from 'node:crypto'
import { prisma } from '@/lib/db'
import { checkRateLimit } from './rateLimit'

const KEY_PREFIX = 'vvk_'

/** 예측 불가능한 평문 키 생성 — `ShareLink.token`과 동일 원칙(crypto 안전 난수만, 순번 등 금지). */
export function generateApiKey(): string {
  return `${KEY_PREFIX}${randomBytes(32).toString('base64url')}`
}

/** DB에는 이 해시만 저장한다(평문은 발급 응답에만 노출). */
export function hashApiKey(rawKey: string): string {
  return createHash('sha256').update(rawKey, 'utf8').digest('hex')
}

export interface ApiKeyContext {
  id: string
  projectName: string
  /** REV-007 CRITICAL-1 대응 — 이 키가 접근 가능한 데이터의 소유자(발급한 OWNER).
   *  `/v1/knowledge/*` 양쪽 라우트가 이 값을 항상 `where: { userId: ... }`에 강제해야
   *  한다 — allowedNotebookIds/allowedTags가 무제한이어도 이 경계는 절대 넘지 않는다. */
  issuerUserId: string
  /** 발급자(`issuerUserId`)의 `User.role` — task-028 §3-1. `/v1/knowledge/search`의 semantic
   *  레그가 "이 발급자의 데이터가 Qdrant 색인 대상인가"를 판정하는 데만 쓴다(`syncRecordingToKb`
   *  등이 OWNER 소유만 색인하므로 비OWNER 발급자는 semantic이 항상 0건 + M4 임베딩 비용만
   *  발생한다 → 호출 자체를 건너뛴다). **권한 판정에는 쓰지 않는다** — 테넌트 경계는 여전히
   *  `issuerUserId`(§T)이고 semantic 후보도 §T′ DB 확인을 통과해야 한다. 관계가 비어 있는
   *  비정상 행은 `'MEMBER'`로 읽어 default-deny 쪽으로 떨어뜨린다. */
  issuerRole: string
  /** null = 무제한(scope.ts 컨벤션) */
  allowedNotebookIds: string[] | null
  allowedTags: string[] | null
  canPublish: boolean
}

export type ApiKeyAuthResult =
  | { ok: true; key: ApiKeyContext }
  | { ok: false; status: 401 | 429; error: string; retryAfterSec?: number }

const DEFAULT_RPM = 60
const DEFAULT_RPD = 5000

function parseScopeList(value: unknown): string[] | null {
  if (!Array.isArray(value)) return null
  const strings = value.filter((v): v is string => typeof v === 'string' && v.length > 0)
  return strings.length > 0 ? strings : null
}

/**
 * `X-API-Key` 헤더 원문을 받아 해시 조회 → `revokedAt` 체크 → rate limit(MariaDB 카운터)
 * 순서로 검증한다(task-007 지정 순서 그대로). 통과하면 라우트가 이후 scope 체크에 쓸
 * `ApiKeyContext`를 반환한다 — scope 체크는 이 함수의 책임이 아니다(호출측이 반드시
 * `scope.ts`로 이어서 판정해야 한다).
 */
export async function verifyApiKey(rawKey: string | null, now: Date = new Date()): Promise<ApiKeyAuthResult> {
  if (!rawKey) {
    return { ok: false, status: 401, error: 'missing X-API-Key header' }
  }

  const keyHash = hashApiKey(rawKey)
  const row = await prisma.externalApiKey.findUnique({
    where: { keyHash },
    include: { issuer: { select: { role: true } } },
  })
  if (!row || row.revokedAt) {
    return { ok: false, status: 401, error: 'invalid or revoked api key' }
  }

  const rpm = row.rpm ?? DEFAULT_RPM
  const rpd = row.rpd ?? DEFAULT_RPD
  const decision = await checkRateLimit(row.id, rpm, rpd, now)
  if (!decision.allowed) {
    return { ok: false, status: 429, error: 'rate limit exceeded', retryAfterSec: decision.retryAfterSec }
  }

  return {
    ok: true,
    key: {
      id: row.id,
      projectName: row.projectName,
      issuerUserId: row.issuerUserId,
      issuerRole: row.issuer?.role ?? 'MEMBER',
      allowedNotebookIds: parseScopeList(row.allowedNotebookIds),
      allowedTags: parseScopeList(row.allowedTags),
      canPublish: row.canPublish,
    },
  }
}
