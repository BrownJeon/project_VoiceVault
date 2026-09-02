/**
 * 하이브리드 검색 순위 융합 — 순수 함수만(DB·네트워크 접근 없음). task-028 §6-1/§6-2.
 *
 * ★ 이 모듈의 입력에는 Qdrant hit가 들어오지만, 여기서 뽑아 쓰는 값은 **`score`,
 * `startSec`/`endSec`, `text` 넷뿐**이다(task-028 §1-2 불변식 iii). `metadata.notebookId`·
 * `recordingTitle`·`title` 같은 값은 "우리가 예전에 색인할 때 적어둔 메모"일 뿐 현재 DB
 * 상태가 아니어서(Notebook 삭제 시 `Recording.notebookId`가 `SetNull`되지만 Qdrant metadata는
 * 옛 id를 그대로 들고 있다 — §0-10) **권한·표시 어느 쪽 근거로도 쓰지 않는다**. metadata의
 * id(`recordingId`/`knowledgeSourceId`)는 오직 DB 재확인 쿼리(§T′)의 `where.id.in` 조회
 * 키로만 나가고, 응답에 실리는 title/notebook/tags/createdAt은 전부 DB 행에서 온다.
 */
import type { KbSearchHit } from '@/lib/ai/kbClient'
import { buildSnippet } from '@/lib/search/snippet'

/** RRF 상수 k=60 — Cormack·Clarke·Buettcher, "Reciprocal Rank Fusion outperforms Condorcet
 *  and individual Rank Learning Methods"(SIGIR 2009)의 원 논문값. 점수 스케일이 서로 다른
 *  두 목록(LIKE는 점수 자체가 없고 Qdrant는 코사인)을 정규화 없이 합칠 수 있어 이 상황에
 *  정확히 맞는다. */
export const RRF_K = 60
/** `matches[].text` 상한. Ask의 `SNIPPET_MAX_CHARS`(500)와 같은 값이지만 그쪽 상수가
 *  `askPrompt.ts` 내부 private이라 재사용할 수 없어 여기 따로 둔다(task-028 §2-4). */
export const MATCH_TEXT_MAX_CHARS = 500
/** semantic-only 항목의 `snippet` 상한 — 기존 `buildSnippet`의 radius 60×2와 비슷한 크기. */
export const SEMANTIC_SNIPPET_MAX_CHARS = 240
export const MAX_MATCHES_PER_ITEM = 3

export type SourceKind = 'recording' | 'knowledge'
export type SourceKey = `${SourceKind}:${string}`
export type Leg = 'keyword' | 'semantic'

export function makeSourceKey(kind: SourceKind, id: string): SourceKey {
  return `${kind}:${id}`
}

export interface SemanticMatch {
  score: number
  /** Recording 청크만 값이 있다(KnowledgeSource 청크에는 시각 정보가 없다). */
  startSec: number | null
  endSec: number | null
  text: string
}

export interface SemanticSourceEntry {
  /** 이 소스에 속한 청크들 중 최고 점수. */
  score: number
  matches: SemanticMatch[]
}

export interface GroupHitsResult {
  grouped: Map<SourceKey, SemanticSourceEntry>
  /** sourceType/id/score가 규격에 맞지 않아 폐기한 hit 수(§7 E3·E13) — 호출측 로그용. */
  discarded: number
}

function clampText(text: string, max: number): string {
  return text.length > max ? text.slice(0, max) : text
}

function finiteOrNull(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) ? value : null
}

function readSourceKey(metadata: Record<string, unknown>): SourceKey | null {
  const sourceType = metadata.sourceType
  if (sourceType !== 'recording' && sourceType !== 'knowledge') return null
  const rawId = sourceType === 'recording' ? metadata.recordingId : metadata.knowledgeSourceId
  if (typeof rawId !== 'string' || rawId.length === 0) return null
  return makeSourceKey(sourceType, rawId)
}

/**
 * 청크 단위 Qdrant hit를 `(sourceType, sourceId)` 소스 단위로 묶는다. 소스 점수는 그 소스에
 * 속한 청크 중 최고 점수이고, 상위 `MAX_MATCHES_PER_ITEM`개 청크만 `matches`로 보존한다.
 *
 * 반환 Map의 **삽입 순서가 곧 semantic 레그의 rank**다 — home-m4-api(`app/kb.py`)는 Qdrant
 * 검색 결과를 점수 내림차순 그대로 돌려주므로 입력 hits가 이미 정렬돼 있다는 전제다(재정렬을
 * 하지 않는 이유: 사양 §6-2가 이 전제를 명시하고, 여기서 임의로 다시 정렬하면 상위 청크
 * 선택 규칙과 rank 규칙이 서로 다른 근거를 갖게 된다).
 */
export function groupHitsBySource(hits: readonly KbSearchHit[]): GroupHitsResult {
  const grouped = new Map<SourceKey, SemanticSourceEntry>()
  let discarded = 0

  for (const hit of hits) {
    const metadata = hit?.metadata
    if (!metadata || typeof metadata !== 'object') {
      discarded += 1
      continue
    }
    const key = readSourceKey(metadata as Record<string, unknown>)
    const score = finiteOrNull(hit.score)
    if (key === null || score === null) {
      discarded += 1
      continue
    }

    const isRecording = key.startsWith('recording:')
    const meta = metadata as Record<string, unknown>
    const entry = grouped.get(key) ?? { score, matches: [] }
    entry.score = Math.max(entry.score, score)
    if (entry.matches.length < MAX_MATCHES_PER_ITEM) {
      entry.matches.push({
        score,
        startSec: isRecording ? finiteOrNull(meta.startSec) : null,
        endSec: isRecording ? finiteOrNull(meta.endSec) : null,
        text: clampText(typeof hit.text === 'string' ? hit.text : '', MATCH_TEXT_MAX_CHARS),
      })
    }
    grouped.set(key, entry)
  }

  return { grouped, discarded }
}

export interface RrfEntry {
  key: SourceKey
  score: number
}

/**
 * Reciprocal Rank Fusion — `score(item) = Σ_leg 1/(k + rank_leg(item))`, 그 레그에 없으면
 * 항이 없다. rank는 1부터 센다. 반환값은 점수 내림차순으로 정렬된 `{key, score}` 배열이며,
 * **동점 처리는 호출측 책임**이다(semantic score·createdAt·id 같은 결정적 tie-break 재료를
 * 이 순수 함수는 갖고 있지 않다 — §2-2). 동점 사이의 상대 순서는 입력 순서를 보존한다
 * (`Array.prototype.sort`가 ES2019부터 stable).
 */
export function rrfFuse(
  keywordOrder: readonly SourceKey[],
  semanticOrder: readonly SourceKey[],
  k: number = RRF_K,
): RrfEntry[] {
  const scores = new Map<SourceKey, number>()
  const add = (order: readonly SourceKey[]) => {
    order.forEach((key, i) => {
      scores.set(key, (scores.get(key) ?? 0) + 1 / (k + i + 1))
    })
  }
  add(keywordOrder)
  add(semanticOrder)

  return [...scores.entries()]
    .map(([key, score]) => ({ key, score }))
    .sort((a, b) => b.score - a.score)
}

/**
 * 응답 `snippet` 결정 — keyword 레그에 걸린 항목은 **기존과 완전히 동일하게** 질의어 주변
 * 스니펫을 만들고(하위호환), semantic 레그에서만 온 항목은 최고 점수 청크의 앞부분을 쓴다.
 *
 * `highlightTokens`(선택, task-029 §4-5)는 하이라이트 대상 토큰 목록을 직접 지정한다.
 * 기본값이 `[q]`라 **기존 호출부(`/v1/knowledge/search`)의 동작은 바이트 단위로 불변**이다.
 * 화면 「검색」 메뉴(`/api/search`)는 `preprocessQuery`가 만든 전처리 토큰을 넘겨 기존
 * 하이라이트 품질(공백으로 나뉜 다중 토큰 매치)을 그대로 유지한다.
 */
export function pickSnippet(
  item: { matchedBy: readonly Leg[]; text: string | null | undefined },
  q: string,
  semanticEntry?: SemanticSourceEntry,
  highlightTokens?: readonly string[],
): string | null {
  const tokens = highlightTokens ? [...highlightTokens] : [q]
  if (item.matchedBy.includes('keyword')) return buildSnippet(item.text, tokens)
  const first = semanticEntry?.matches[0]
  if (!first) return buildSnippet(item.text, tokens)
  const body = clampText(first.text, SEMANTIC_SNIPPET_MAX_CHARS).replace(/\s+/g, ' ').trim()
  return body.length > 0 ? body : null
}
