/**
 * `/v1/knowledge/search`의 semantic 레그 — home-m4-api `/v1/kb/docs.voicevault/search`
 * 호출 자격 판정(env·발급자 role·서킷 브레이커) → `kbSearch()` → 결과/실패 분류. task-028 §5·§6-3.
 *
 * ★ **이 모듈은 "후보 생성기"일 뿐 권한 판정을 하지 않는다.** 여기서 나온 id는 라우트가
 * `where: { id: { in }, userId: issuerUserId, ... }` DB 확인 쿼리(§T′)에 넣는 조회 키로만
 * 쓰이고, 그 쿼리가 돌려준 DB 행만 응답 후보가 된다. Qdrant 사전 필터(`buildSemanticPrefilter`)는
 * 후보를 줄이는 **최적화**일 뿐이라 잘못 보내도(넓게 보내도) 유출이 생기지 않는다 — 좁게 보내면
 * 재현율만 손해다(§1-3).
 *
 * 서킷 브레이커를 두는 이유(§5-1): 2026-09-02 M4 장애에서 런어웨이 `/api/chat` 하나가 슬롯을
 * 점유해 임베딩이 6분 넘게 줄을 섰다. 이미 포화된 M4에 대외 API 트래픽을 계속 얹는 것이 상황을
 * 악화시키므로 연속 실패가 임계에 닿으면 일정 시간 호출 자체를 멈춘다. `voicevault` pm2는
 * `instances: 1`(fork)이라 모듈 스코프 상태 하나가 곧 앱 전역 상태다(§0-12).
 */
import { ASK_KB_COLLECTION, kbSearch } from '@/lib/ai/kbClient'
import { groupHitsBySource, type SemanticSourceEntry, type SourceKey } from './fuse'

/** home-m4-api `SearchRequest.top_k` 상한(초과 시 HTTP 422 — Leader 실측 2026-09-02). */
const SEMANTIC_TOP_K = 50
/** home-m4-api `SearchRequest.query` 상한. 넘으면 앞부분만 임베딩한다(keyword 레그는 전문 사용). */
const SEMANTIC_QUERY_MAX_CHARS = 4000
/** semantic이 죽었을 때 소비자에게 안내하는 재시도 간격(초) — Leader 승인 재량값(L-2). */
export const SEMANTIC_RETRY_AFTER_SEC = 30

// ── env(재량값 3종 + 임계치)는 전부 이 모듈에서만 읽는다 ────────────────────────────
function readIntEnv(name: string, fallback: number): number {
  const raw = process.env[name]?.trim()
  if (!raw) return fallback
  const parsed = Number(raw)
  return Number.isFinite(parsed) && parsed > 0 ? Math.floor(parsed) : fallback
}

function readFloatEnv(name: string, fallback: number): number {
  const raw = process.env[name]?.trim()
  if (!raw) return fallback
  const parsed = Number(raw)
  return Number.isFinite(parsed) ? parsed : fallback
}

/** 10초 — Leader 승인(L-2). warm 실측 0.15초·bge-m3 콜드로드 0.71초 대비 약 14배 여유이고,
 *  kbClient 기본 30초보다 짧게 두는 이유는 이 API엔 keyword 폴백이 있어 오래 기다릴 가치가
 *  낮고 대외 소비자의 HTTP 클라이언트가 먼저 끊으면 폴백조차 전달하지 못하기 때문이다. */
const timeoutMs = () => readIntEnv('KNOWLEDGE_SEMANTIC_TIMEOUT_MS', 10_000)
const breakerThreshold = () => readIntEnv('KNOWLEDGE_SEMANTIC_BREAKER_THRESHOLD', 3)
const breakerCooldownMs = () => readIntEnv('KNOWLEDGE_SEMANTIC_BREAKER_COOLDOWN_MS', 60_000)
/** 0 = 비활성(v1 기본). 무관 질의의 점수 분포 실측(§9-M3) 전에는 임계치를 두지 않는다 —
 *  소비자가 응답의 `score`를 받아 스스로 자를 수 있다. */
const minScore = () => readFloatEnv('KNOWLEDGE_SEMANTIC_MIN_SCORE', 0)

export type SemanticSkipReason =
  | 'SEMANTIC_NOT_CONFIGURED'
  | 'SEMANTIC_NOT_INDEXED_FOR_ISSUER'
  | 'SEMANTIC_CIRCUIT_OPEN'
export type SemanticFailReason = 'SEMANTIC_TIMEOUT' | 'SEMANTIC_UPSTREAM_ERROR'
export type SemanticDegradedReason = SemanticSkipReason | SemanticFailReason

/** 소비자 응답 `degraded.message`(§5-4 확정 문구 — 창작 금지). */
export const SEMANTIC_DEGRADED_MESSAGES: Record<SemanticDegradedReason, string> = {
  SEMANTIC_TIMEOUT: '의미검색 응답이 제한 시간을 초과해 키워드 검색 결과만 반환했습니다',
  SEMANTIC_UPSTREAM_ERROR: '의미검색 서버 오류로 키워드 검색 결과만 반환했습니다',
  SEMANTIC_CIRCUIT_OPEN: '의미검색이 일시 중지 상태여서 키워드 검색 결과만 반환했습니다',
  SEMANTIC_NOT_CONFIGURED: '의미검색이 이 서버에 설정되어 있지 않아 키워드 검색 결과만 반환했습니다',
  SEMANTIC_NOT_INDEXED_FOR_ISSUER:
    '이 API 키 발급자의 데이터는 의미검색 색인 대상이 아니어서 키워드 검색 결과만 반환했습니다',
}

/** `mode=semantic` 명시 요청이 실패했을 때의 503 본문 `error`(§5-4 확정 문구). */
export function semanticUnavailableError(reason: SemanticDegradedReason): string {
  return reason === 'SEMANTIC_NOT_INDEXED_FOR_ISSUER'
    ? '이 API 키로는 의미검색을 사용할 수 없습니다. mode=keyword 로 호출해 주세요'
    : '의미검색을 일시적으로 사용할 수 없습니다. 잠시 후 다시 시도하거나 mode=keyword 로 호출해 주세요'
}

export type SemanticOutcome =
  | { status: 'ok'; grouped: Map<SourceKey, SemanticSourceEntry>; discarded: number; elapsedMs: number }
  | { status: 'skipped'; reason: SemanticSkipReason; retryAfterSec?: number }
  | { status: 'failed'; reason: SemanticFailReason; elapsedMs: number }

const breaker = { consecutiveFailures: 0, openUntil: 0 }

/** 테스트 전용 — 모듈 스코프 브레이커 상태를 초기화한다(프로세스 단일 상태라 테스트 간 격리 필요). */
export function _resetBreakerForTests(): void {
  breaker.consecutiveFailures = 0
  breaker.openUntil = 0
}

/**
 * Qdrant 사전 필터(§1-3) — **최적화 전용**. 와일드카드(`*`/`foo.*`)와 `null`은 Qdrant 필터로
 * 표현할 수 없으므로(home-m4-api `_build_qdrant_filter`는 스칼라 exact / 리스트 any-of만
 * 지원하고 `None`은 조건에서 조용히 빠진다) 그런 scope는 **필터 없이** 넓게 보낸다 — 좁게
 * 보내면 재현율이 깎이고, 넓게 보내도 §T′ DB 확인이 있어 유출은 없다.
 */
export function buildSemanticPrefilter(
  notebookIdParam: string | null,
  allowedNotebookIds: readonly string[] | null | undefined,
): Record<string, unknown> | undefined {
  if (notebookIdParam) return { notebookId: notebookIdParam }
  if (
    allowedNotebookIds &&
    allowedNotebookIds.length > 0 &&
    // §1-3 표의 "≤50개" 조건 — any-of 목록이 지나치게 길면 필터를 아예 보내지 않는다(넓은
    // 쪽으로 실패하므로 안전하다).
    allowedNotebookIds.length <= 50 &&
    allowedNotebookIds.every((s) => s !== '*' && !s.endsWith('.*'))
  ) {
    return { notebookId: [...allowedNotebookIds] }
  }
  return undefined
}

export interface SemanticLegKey {
  id: string
  issuerRole: string
}

/**
 * semantic 레그 1회 실행. **네트워크 오류를 던지지 않는다** — 모든 실패를 `SemanticOutcome`로
 * 분류해 돌려주므로 호출측(라우트)이 keyword 결과와 함께 `Promise.all`로 병렬 대기해도
 * 폴백이 추가 지연을 만들지 않는다.
 */
export async function runSemanticLeg(
  q: string,
  key: SemanticLegKey,
  filter: Record<string, unknown> | undefined,
  now: number = Date.now(),
): Promise<SemanticOutcome> {
  if (!process.env.AI_API_BASE?.trim() || !process.env.AI_API_KEY?.trim()) {
    // kbFetch가 던지는 일반 Error의 메시지를 파싱해 분기하지 않는다(task-027 R4 "메시지
    // 정규식 금지") — 호출 전에 env 존재만 확인하고 네트워크 호출 0회로 끝낸다.
    return { status: 'skipped', reason: 'SEMANTIC_NOT_CONFIGURED' }
  }
  if (key.issuerRole !== 'OWNER') {
    // `syncRecordingToKb`/`syncKnowledgeSourceToKb`가 OWNER 소유만 색인하므로(§0-8) 비OWNER
    // 발급자의 데이터는 Qdrant에 애초에 없다 — 호출하면 항상 0건 + M4 임베딩 비용만 든다.
    return { status: 'skipped', reason: 'SEMANTIC_NOT_INDEXED_FOR_ISSUER' }
  }
  if (breaker.openUntil > now) {
    return {
      status: 'skipped',
      reason: 'SEMANTIC_CIRCUIT_OPEN',
      retryAfterSec: Math.ceil((breaker.openUntil - now) / 1000),
    }
  }

  const startedAt = Date.now()
  try {
    const hits = await kbSearch(ASK_KB_COLLECTION, q.normalize('NFC').slice(0, SEMANTIC_QUERY_MAX_CHARS), {
      topK: SEMANTIC_TOP_K,
      filter,
      timeoutMs: timeoutMs(),
    })
    breaker.consecutiveFailures = 0
    breaker.openUntil = 0

    const threshold = minScore()
    const kept = threshold > 0 ? hits.filter((h) => typeof h.score === 'number' && h.score >= threshold) : hits
    const { grouped, discarded } = groupHitsBySource(kept)
    return { status: 'ok', grouped, discarded, elapsedMs: Date.now() - startedAt }
  } catch (err) {
    breaker.consecutiveFailures += 1
    if (breaker.consecutiveFailures >= breakerThreshold()) {
      breaker.openUntil = Date.now() + breakerCooldownMs()
    }
    // 타임아웃(AbortError)·네트워크 오류·KbHttpError를 모두 실패로 센다. 404/403은 재시도해도
    // 낫지 않으므로 M4를 계속 두드릴 이유가 없다(§5-2).
    const reason: SemanticFailReason =
      err instanceof Error && err.name === 'AbortError' ? 'SEMANTIC_TIMEOUT' : 'SEMANTIC_UPSTREAM_ERROR'
    const elapsedMs = Date.now() - startedAt
    // 질의문 `q`는 개인 데이터라 로그에 남기지 않는다.
    console.error(`[knowledge/search] semantic leg ${reason} elapsed=${elapsedMs}ms actor=${key.id}`, err)
    return { status: 'failed', reason, elapsedMs }
  }
}
