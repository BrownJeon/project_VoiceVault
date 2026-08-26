/**
 * 전사 키워드 → 기존 Tag 결정적 매칭 — task-004 analyst 산출물1(agent-vault
 * `task-004-phase3-knowledge-db.md` "산출물 1") 의사코드를 그대로 옮긴 순수 함수 모듈.
 * AI 재호출 없음, DB 접근 없음(호출측이 `WHERE userId = ?`로 스코프한 후보를 넘겨야 함 —
 * 이 모듈은 userId를 모른다). Tag 자동 생성은 어디서도 하지 않는다(신규 태그는 항상
 * 사용자 확정 액션에서만 생성 — bjj `techMatch.js` §6 안전장치와 동일).
 *
 * bjj 원본 `tokenize()`는 NFC를 적용하지 않아 NFD 입력이 fuzzy 단계에서 무조건 불일치하는
 * 잠재 결함이 있었다(analyst 실측). 이 모듈은 `tokenize()`에도 NFC를 적용해 보정한다
 * (아래 두 함수의 첫 연산이 각각 NFC — "한글 NFC 정규화 적용 지점" ①②).
 */
import { TAG_ALIASES } from './tagAliases'

export const FUZZY_THRESHOLD = 0.75

/** 적용 지점 ① — exact/alias 비교용. 공백류(스페이스/하이픈/가운뎃점)를 전부 제거한다. */
export function normalize(s: string): string {
  return s.normalize('NFC').toLowerCase().replace(/[\s\-·ㆍ・]+/g, '')
}

/** 적용 지점 ② — fuzzy 비교용. normalize()는 공백을 아예 제거해 단어 경계 정보를 잃으므로
 *  fuzzy 단계에는 쓸 수 없다(원문에서 단어 집합을 만든다). */
export function tokenize(s: string): Set<string> {
  return new Set(
    s
      .normalize('NFC')
      .trim()
      .toLowerCase()
      .split(/[\s\-·ㆍ・]+/)
      .filter((t) => t.length > 0),
  )
}

export function jaccard(a: Set<string>, b: Set<string>): number {
  if (a.size === 0 && b.size === 0) return 0
  let intersection = 0
  for (const t of a) if (b.has(t)) intersection++
  const union = a.size + b.size - intersection
  return union > 0 ? intersection / union : 0
}

/** 적용 지점 ③ — TAG_ALIASES 키를 모듈 로드 시 1회만 normalize해 캐시한다. */
const NORMALIZED_ALIASES = new Map<string, string>(
  Object.entries(TAG_ALIASES).map(([alias, canonical]) => [normalize(alias), canonical]),
)

export interface TagCandidate {
  id: string
  name: string
}

export type MatchType = 'exact' | 'alias' | 'fuzzy' | 'none'

export interface MatchResult {
  rawKeyword: string
  normKeyword: string
  tagId: string | null
  matchType: MatchType
  matchedName: string | null
  confidence: number
}

/** 동일 정규화명이 후보 중 2개 이상(데이터 중복)이면 낮은 id를 결정적으로 채택한다 —
 *  이름이 문자 그대로 같으므로 오매칭 리스크가 아니라 데이터 중복 문제일 뿐이다. */
function pickLowestId<T extends { id: string }>(rows: T[]): T {
  return rows.reduce((min, r) => (r.id < min.id ? r : min), rows[0])
}

const noneResult = (raw: string, norm: string): MatchResult => ({
  rawKeyword: raw,
  normKeyword: norm,
  tagId: null,
  matchType: 'none',
  matchedName: null,
  confidence: 0,
})

/**
 * 4단계 매칭: exact → alias → fuzzy(자카드≥0.75 AND distinct tagId 유일) → none.
 * `candidates`는 이미 해당 사용자로 스코프된 `Tag {id, name}[]`여야 한다.
 */
export function matchTag(rawKeyword: string, candidates: TagCandidate[]): MatchResult {
  const raw = rawKeyword.trim()
  const norm = normalize(raw)
  if (!norm) return noneResult(raw, norm)

  const withNorm = candidates.map((c) => ({ ...c, __norm: normalize(c.name) }))

  // 1) exact
  const exact = withNorm.filter((c) => c.__norm === norm)
  if (exact.length > 0) {
    const picked = pickLowestId(exact)
    return { rawKeyword: raw, normKeyword: norm, tagId: picked.id, matchType: 'exact', matchedName: picked.name, confidence: 1.0 }
  }

  // 2) alias — canonical이 이 사용자 태그에 실존할 때만 인정(없으면 폴백, 오매칭 없음)
  const canonical = NORMALIZED_ALIASES.get(norm)
  if (canonical) {
    const canonicalNorm = normalize(canonical)
    const hit = withNorm.filter((c) => c.__norm === canonicalNorm)
    if (hit.length > 0) {
      const picked = pickLowestId(hit)
      return { rawKeyword: raw, normKeyword: norm, tagId: picked.id, matchType: 'alias', matchedName: picked.name, confidence: 0.9 }
    }
  }

  // 3) fuzzy — 토큰 자카드 ≥0.75 AND distinct tagId 유일할 때만(0개·2개 이상이면 미매칭)
  const rawTokens = tokenize(raw)
  const scored = withNorm
    .map((c) => ({ c, score: jaccard(rawTokens, tokenize(c.name)) }))
    .filter((x) => x.score >= FUZZY_THRESHOLD)
  const distinctIds = new Set(scored.map((x) => x.c.id))
  if (distinctIds.size === 1) {
    const { c, score } = scored[0]
    return { rawKeyword: raw, normKeyword: norm, tagId: c.id, matchType: 'fuzzy', matchedName: c.name, confidence: score }
  }

  // 4) 미매칭 — Tag 자동 생성 절대 금지
  return noneResult(raw, norm)
}

// ── 키워드 소스 추출 (analyst 산출물1 "입력" 표) ────────────────────────────────

export interface KeywordSourceInput {
  /** Recording.topic — 값 전체를 키워드 1개로. */
  topic?: string | null
  /** Recording.issues — `[,\n·/]` 구분자 split → trim → 빈값 제거. */
  issues?: string | null
  /** DONE 상태 Analysis.resultJson 목록(호출측이 필터링해 전달) — 최상위 keywords가
   *  string[]일 때만 각 원소 사용(현 시스템 템플릿 6종엔 없음, 사용자 정의 템플릿 forward-compat). */
  resultJsons?: unknown[]
}

/** Recording.title은 제외한다(문장형 노이즈 — analyst 산출물1 "입력" 표). */
export function extractKeywordSources(input: KeywordSourceInput): string[] {
  const out: string[] = []

  if (input.topic && input.topic.trim()) out.push(input.topic.trim())

  if (input.issues) {
    for (const part of input.issues.split(/[,\n·/]/)) {
      const t = part.trim()
      if (t) out.push(t)
    }
  }

  if (input.resultJsons) {
    for (const rj of input.resultJsons) {
      if (rj === null || typeof rj !== 'object' || Array.isArray(rj)) continue
      const keywords = (rj as Record<string, unknown>).keywords
      if (!Array.isArray(keywords)) continue
      for (const k of keywords) {
        if (typeof k === 'string' && k.trim()) out.push(k.trim())
      }
    }
  }

  return out
}

// ── 자동 태그 후보 API용 dedupe (analyst 산출물1 "confidence 게이트 → 행동 매핑") ──

export interface TagSuggestion extends MatchResult {
  /** exact/alias 는 기본 선택, fuzzy/none 은 기본 미선택(신규 태그 후보는 원문 그대로 노출). */
  defaultSelected: boolean
}

function toSuggestion(r: MatchResult): TagSuggestion {
  return { ...r, defaultSelected: r.matchType === 'exact' || r.matchType === 'alias' }
}

/**
 * 키워드 목록을 전부 매칭한 뒤, "같은 tagId로 수렴한 키워드 여러 개는 confidence 최고값
 * 1건으로 dedupe"(매칭분) + normKeyword 기준 dedupe(미매칭 = 신규 태그 후보분) 한다.
 */
export function matchKeywords(keywords: string[], candidates: TagCandidate[]): TagSuggestion[] {
  const byTagId = new Map<string, MatchResult>()
  const byNormNone = new Map<string, MatchResult>()

  for (const kw of keywords) {
    const r = matchTag(kw, candidates)
    if (!r.normKeyword) continue

    if (r.tagId) {
      const existing = byTagId.get(r.tagId)
      if (!existing || r.confidence > existing.confidence) byTagId.set(r.tagId, r)
    } else if (!byNormNone.has(r.normKeyword)) {
      byNormNone.set(r.normKeyword, r)
    }
  }

  return [...[...byTagId.values()].map(toSuggestion), ...[...byNormNone.values()].map(toSuggestion)]
}
