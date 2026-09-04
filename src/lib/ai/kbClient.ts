/**
 * home-m4-api KB(RAG, Qdrant) 클라이언트 — `/v1/kb/{collection}/{upsert,search,items/{id},stats}`.
 * VoiceVault 전체에서 이 4개 엔드포인트를 부르는 유일한 경로다(developer.md "외부 API는
 * 반드시 전용 클라이언트 모듈 경유"). 요청/응답 스키마는 `HOME-SERVER_CONFIG/docs/
 * ai-api-integration.md` §4-3과 home-m4-api 실제 구현(`app/routes/kb.py`, `app/kb.py`)을
 * 직접 대조해 확정했다:
 *   - upsert: `POST /v1/kb/{coll}/upsert` body `{items:[{id?, text, metadata?}]}`
 *     (`text` 1~20000자, items 1~200개) → `{upserted, ids}`
 *   - search: `POST /v1/kb/{coll}/search` body `{query, top_k?, filter?}`
 *     (`query` 1~4000자, top_k 1~50) → `{hits:[{id, score, text, metadata}]}`
 *   - delete item: `DELETE /v1/kb/{coll}/items/{point_id}` → `{ok, deleted}`
 *   - stats: `GET /v1/kb/{coll}/stats` → `{name, model, dim, points_count, vectors_count, status}`
 *     (컬렉션 부재 시 404 — 재색인 preflight용, task-027)
 *
 * ⚠️ 이 모듈은 `/v1/kb/{coll}/search`만 직접 호출한다 — `llmClient.ts`가 이미 명시한
 * `/v1/chat`의 `kb_collections` 자동주입(scope 우회 허점, `assert_collection_scope()`를
 * 거치지 않음)은 여기서도 절대 쓰지 않는다. Ask Q&A(`askPrompt.ts`)는 이 모듈의 검색
 * 결과를 프롬프트에 수동으로 삽입해 `llmClient.ts`(`/v1/chat`, kb_collections 없이)로
 * 넘긴다.
 *
 * **컬렉션 자체 생성은 이 모듈의 책임이 아니다** — `POST /v1/kb/collections`는
 * X-Admin-Token 전용(app/routes/kb.py)이라 애플리케이션 코드가 호출할 권한이 없다.
 * 운영자가 사전에 `docs.voicevault`(model: bge-m3) 컬렉션을 1회 생성해둬야 하며, 이
 * 프로젝트 환경은 `AI_API_KEY` 자체가 아직 미설정이라(task-008 "환경 제약") 실제
 * upsert/search는 이번 Phase에서 라이브 검증하지 못했다 — 코드 계약만 스키마 대조로
 * 확정했다.
 */
import { createHash } from 'node:crypto'

/** Ask Q&A 전용 컬렉션(계획서 "Ask Q&A" 절 확정값, `docs.<topic>` 명명 규칙). 환경변수화
 *  하지 않는다 — 프로젝트 전체에서 정확히 이 이름 하나만 쓰기로 계획서에 고정돼 있다. */
export const ASK_KB_COLLECTION = 'docs.voicevault'

export interface KbUpsertItem {
  /** 미지정 시 home-m4-api가 `sha256(text)` 기반으로 자동 채우지만, VoiceVault는 항상
   *  `makeKbPointId()`로 직접 계산한 결정적 id를 명시해 넘�다(재분석·재수정 시 같은
   *  (sourceType, sourceId, chunkIndex) 조합이면 항상 같은 point를 덮어쓰게 하기 위함 —
   *  텍스트 내용이 사소하게 달라져도 같은 슬롯을 갱신해야 중복 청크가 쌓이지 않는다). */
  id: string
  text: string
  metadata?: Record<string, unknown>
}

export interface KbUpsertResult {
  upserted: number
  ids: string[]
}

export interface KbSearchHit {
  id: string
  score: number
  text: string
  metadata: Record<string, unknown>
}

export interface KbSearchOptions {
  /** 1~50, 기본은 서버 기본값(top_k 미지정). */
  topK?: number
  /** `{key: value}` → `metadata.key` exact match, `{key: [v1,v2]}` → any-of(app/kb.py
   *  `_build_qdrant_filter` 규칙 그대로). */
  filter?: Record<string, unknown>
  timeoutMs?: number
}

/** home-m4-api KB 엔드포인트가 non-2xx를 돌려줬을 때 던지는 오류. 메시지 포맷은 이전
 *  `new Error(...)` 시절과 완전히 동일하게 유지하되(기존 로그·catch 문자열 비교 호환),
 *  **HTTP 상태 코드를 구조화된 필드로 노출**한다 — 재색인 스크립트(`kbReindex.ts`)가
 *  "컬렉션 자체가 없다(404)"와 "그 밖의 장애(401/502/네트워크)"를 구분해 각각 다른
 *  안내로 끝내야 하는데(task-027 R4), 메시지 정규식으로 상태 코드를 다시 뽑아내는 것은
 *  포맷이 바뀌는 순간 조용히 오작동하기 때문이다. */
export class KbHttpError extends Error {
  readonly status: number
  readonly path: string
  readonly body: string

  constructor(path: string, status: number, body: string) {
    super(`home-m4-api KB ${path} HTTP ${status}: ${body}`)
    this.name = 'KbHttpError'
    this.status = status
    this.path = path
    this.body = body
  }
}

function readBase(): string {
  const base = process.env.AI_API_BASE?.trim()
  if (!base) throw new Error('AI_API_BASE environment variable is not set')
  return base.replace(/\/+$/, '')
}

function readApiKey(): string {
  const key = process.env.AI_API_KEY?.trim()
  if (!key) throw new Error('AI_API_KEY environment variable is not set')
  return key
}

async function kbFetch<T>(path: string, init: RequestInit, timeoutMs: number): Promise<T> {
  const base = readBase()
  const apiKey = readApiKey()
  const ctrl = new AbortController()
  const timer = setTimeout(() => ctrl.abort(), timeoutMs)

  try {
    const res = await fetch(`${base}${path}`, {
      ...init,
      headers: { 'Content-Type': 'application/json', 'X-API-Key': apiKey, ...(init.headers ?? {}) },
      signal: ctrl.signal,
      cache: 'no-store',
    })

    if (!res.ok) {
      const body = await res.text().catch(() => '')
      throw new KbHttpError(path, res.status, body.slice(0, 300))
    }

    return (await res.json()) as T
  } finally {
    clearTimeout(timer)
  }
}

/** KB 호출 1회의 응답 대기 상한. **export인 이유는 소비자가 있어서다** — Ask 고아 판정
 *  임계(`ask/orphanCleanup.ts`의 `ASK_STALL_MS`)가 "검색 + LLM 1회"의 결정적 상한에서
 *  유도되므로, 이 값이 바뀌면 그 임계가 함께 따라와야 한다(task-032). */
export const KB_DEFAULT_TIMEOUT_MS = 30_000

/** 최대 200개(home-m4-api `UpsertRequest.items` 상한, `Field(min_length=1, max_length=200)`,
 *  `app/routes/kb.py:36`) — 이 함수 자체는 배치 분할을 하지 않는다(단일 HTTP 요청 1개 =
 *  `items` 1묶음). Recording 경로는 `MAX_RECORDING_MIN=60`분 상한으로 최대 약 60청크라
 *  항상 이 상한 아래지만, KnowledgeSource 경로는 청크 수 상한이 없어(`content` 최대
 *  500,000자, 6문장 고정 윈도우) 실사용 문서에서도 200개를 쉽게 넘을 수 있다 — 이 함수를
 *  직접 호출하지 말고 항상 `kbSync.ts`의 `upsertChunks()`(200개 단위 배치 분할 래퍼,
 *  Reviewer REV-008-R2 [HIGH] 대응)를 통해서만 사용해야 한다. */
export async function kbUpsert(collection: string, items: KbUpsertItem[], timeoutMs = KB_DEFAULT_TIMEOUT_MS): Promise<KbUpsertResult> {
  return kbFetch<KbUpsertResult>(
    `/v1/kb/${encodeURIComponent(collection)}/upsert`,
    { method: 'POST', body: JSON.stringify({ items }) },
    timeoutMs,
  )
}

export async function kbSearch(collection: string, query: string, opts?: KbSearchOptions): Promise<KbSearchHit[]> {
  const body: Record<string, unknown> = { query }
  if (opts?.topK != null) body.top_k = opts.topK
  if (opts?.filter) body.filter = opts.filter

  const res = await kbFetch<{ hits: KbSearchHit[] }>(
    `/v1/kb/${encodeURIComponent(collection)}/search`,
    { method: 'POST', body: JSON.stringify(body) },
    opts?.timeoutMs ?? KB_DEFAULT_TIMEOUT_MS,
  )
  return res.hits
}

/** 청크 재구성으로 이전 point가 고아가 됐을 때 정리용(`kbSync.ts`). 404(존재하지 않는
 *  point)는 호출측이 항상 무시해도 되는 정상 상황이다. */
export async function kbDeleteItem(collection: string, pointId: string, timeoutMs = KB_DEFAULT_TIMEOUT_MS): Promise<void> {
  await kbFetch<{ ok: boolean; deleted: string }>(
    `/v1/kb/${encodeURIComponent(collection)}/items/${encodeURIComponent(pointId)}`,
    { method: 'DELETE' },
    timeoutMs,
  )
}

export interface KbCollectionStats {
  name?: string
  model?: string
  dim?: number
  points_count: number | null
  vectors_count: number | null
  status: string
}

/** `GET /v1/kb/{coll}/stats` — 컬렉션 메타 + 현재 point 수. **재색인 스크립트의 사전
 *  점검(preflight) 전용**이다(task-027 R4).
 *
 *  왜 `search`가 아니라 `stats`인가: 둘 다 컬렉션이 없으면 404(`app/kb.py`
 *  `collection_stats`/`search`의 `LookupError` → `app/routes/kb.py` 404)를 주지만,
 *  `search`는 질의 문자열을 bge-m3로 임베딩해야 해서 공유 서버(M4)에 불필요한 CPU
 *  비용을 지운다. `stats`는 Qdrant 메타 조회 한 번뿐이다. 쓰기도 하지 않는다. */
export async function kbCollectionStats(collection: string, timeoutMs = KB_DEFAULT_TIMEOUT_MS): Promise<KbCollectionStats> {
  return kbFetch<KbCollectionStats>(
    `/v1/kb/${encodeURIComponent(collection)}/stats`,
    { method: 'GET' },
    timeoutMs,
  )
}

// ── 결정적 point ID ───────────────────────────────────────────────────────────

/** 32자리 hex → `xxxxxxxx-xxxx-xxxx-xxxx-xxxxxxxxxxxx` UUID 문자열로 포맷. Python
 *  `str(uuid.UUID(hex))`와 동일하게 값 검증(버전 비트 등) 없이 순수 재배치만 한다 —
 *  home-m4-api `app/kb.py`의 `make_point_id()`가 하는 일과 정확히 같다. */
function hexToUuid(hex32: string): string {
  return `${hex32.slice(0, 8)}-${hex32.slice(8, 12)}-${hex32.slice(12, 16)}-${hex32.slice(16, 20)}-${hex32.slice(20, 32)}`
}

/** 결정적 point ID — `sha256(sourceType:sourceId:chunkIndex)`의 앞 32 hex를 UUID로 포맷.
 *  home-m4-api `make_point_id(text)`(텍스트 자체를 해시)와 원리는 같지만(sha256 → 32hex →
 *  UUID), 해시 입력을 텍스트가 아니라 "어느 소스의 몇 번째 청크인가"로 바꾼 것이 이
 *  함수의 핵심 설계 결정이다(task-008 지시 "recordingId+chunkIndex 해시") — 텍스트
 *  기반이면 재분석으로 문장 하나만 바뀌어도 point id가 통째로 바뀌어 이전 point가
 *  고아로 남지만, (소스, 청크 순번) 기반이면 같은 슬롯을 항상 덮어써 갱신이 자연스럽다. */
export function makeKbPointId(sourceType: 'recording' | 'knowledge', sourceId: string, chunkIndex: number): string {
  const seed = `${sourceType}:${sourceId}:${chunkIndex}`
  const hex = createHash('sha256').update(seed, 'utf8').digest('hex').slice(0, 32)
  return hexToUuid(hex)
}
