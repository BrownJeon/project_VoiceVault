/**
 * KnowledgeSource 중복 감지 — task-006 analyst 산출물1(agent-vault
 * `task-006-phase5-knowledge-source.md` "산출물 1") 의사코드를 그대로 옮긴 순수 함수
 * 모듈. AI 재호출 없음, DB 접근 없음(호출측이 `WHERE userId = ?`로 스코프한 후보를
 * 넘겨야 함 — 이 모듈은 userId를 모른다). 노트북 무관 사용자 전체 KnowledgeSource가
 * 비교 대상(analyst 스펙 — 다른 노트북에 있어도 중복은 중복).
 *
 * `normalizeTitle`/자카드 계산은 task-004 `src/lib/tags/autoTag.ts`의 `normalize()`·
 * `jaccard()`를 그대로 재사용한다(analyst 지시 — 이 프로젝트의 결정적 매칭 철학 유지).
 */
import crypto from 'node:crypto'
import { normalize as normalizeTitle, jaccard } from '@/lib/tags/autoTag'

// ── 임계값 상수 (analyst 산출물1, task-004 FUZZY_THRESHOLD 패턴 그대로 export) ──────

export const DEDUP_CONTENT_JACCARD = 0.85
export const DEDUP_TITLE_ASSISTED = 0.6
/** 정규화 내용이 이 길이 미만이면 3-gram 유사 판정을 통째로 스킵한다(EXACT 해시만
 *  적용) — 초단문 메모끼리 3-gram이 불안정해 오탐하는 것을 막기 위한 가드. 이 가드는
 *  rule 2·rule 3(유사 판정 전체)에 공통 적용된다(analyst "산출물4" 경계값 표 마지막 행 —
 *  titleEqual 값과 무관하게 NONE으로 판정). */
export const DEDUP_MIN_CONTENT = 50
/** 비교는 정규화 앞 2만 자 prefix로 결정적 — 성능 가드(analyst 산출물1). */
const NGRAM_PREFIX_CAP = 20_000

// ── 정규화 (한글 NFC) ──────────────────────────────────────────────────────

/** 공백·개행 전부 제거(줄바꿈 재배치·CRLF·연속공백에 불변). 문장부호는 유지한다
 *  (부호만 다른 문서는 EXACT는 아니지만 3-gram 유사 판정이 잡는다). */
export function normalizeContent(s: string): string {
  return s.normalize('NFC').toLowerCase().replace(/\s+/g, '')
}

export function contentHash(s: string): string {
  return crypto.createHash('sha256').update(normalizeContent(s), 'utf8').digest('hex')
}

/** 정규화된 내용의 앞 `NGRAM_PREFIX_CAP`자에서 길이 3 부분문자열 집합을 만든다. */
export function trigrams(s: string): Set<string> {
  const norm = normalizeContent(s).slice(0, NGRAM_PREFIX_CAP)
  const out = new Set<string>()
  for (let i = 0; i <= norm.length - 3; i++) {
    out.add(norm.slice(i, i + 3))
  }
  return out
}

// ── 판정 로직층 (합성 입력을 직접 주입해 경계를 고정하는 순수 함수) ─────────────

export type DedupReason = 'content-hash' | 'content-jaccard' | 'title+content'
export type DedupStatus = 'EXACT' | 'SIMILAR' | 'NONE'

export interface JudgeInput {
  /** contentHash 동일 여부. true면 다른 값과 무관하게 항상 EXACT(우선순위 최상위). */
  hashEqual: boolean
  /** normalizeTitle 완전일치 여부(양쪽 다 비어있지 않은 제목일 때만 true여야 한다 —
   *  호출측 책임). */
  titleEqual: boolean
  /** trigram 자카드 점수(0~1). */
  jaccard: number
  /** 양쪽 정규화 내용이 모두 `DEDUP_MIN_CONTENT` 이상인지 — false면 유사 판정 전체를
   *  스킵한다(rule 2·3 공통 가드). */
  bothLongEnough: boolean
}

export interface JudgeVerdict {
  status: DedupStatus
  score: number
  reason: DedupReason | null
}

/**
 * 우선순위 고정 판정(analyst 산출물1 "후보 1건당 판정" 그대로):
 * 1) hashEqual                                        → EXACT (score 1.0)
 * 2) bothLongEnough AND jaccard >= DEDUP_CONTENT_JACCARD → SIMILAR('content-jaccard')
 * 3) bothLongEnough AND titleEqual AND jaccard >= DEDUP_TITLE_ASSISTED → SIMILAR('title+content')
 * 4) 그 외                                             → NONE
 */
export function judge(input: JudgeInput): JudgeVerdict {
  if (input.hashEqual) return { status: 'EXACT', score: 1.0, reason: 'content-hash' }
  if (!input.bothLongEnough) return { status: 'NONE', score: 0, reason: null }
  if (input.jaccard >= DEDUP_CONTENT_JACCARD) {
    return { status: 'SIMILAR', score: input.jaccard, reason: 'content-jaccard' }
  }
  if (input.titleEqual && input.jaccard >= DEDUP_TITLE_ASSISTED) {
    return { status: 'SIMILAR', score: input.jaccard, reason: 'title+content' }
  }
  return { status: 'NONE', score: 0, reason: null }
}

// ── 문자열층 (후보와의 실제 비교) ────────────────────────────────────────────

export interface DedupCandidate {
  id: string
  title: string
  content: string
}

export interface DedupMatch {
  knowledgeSourceId: string
  title: string
  score: number
  reason: DedupReason
}

export interface DedupResult {
  status: DedupStatus
  /** 등급(EXACT>SIMILAR) · score 내림차순 상위 3건. */
  matches: DedupMatch[]
}

function judgeCandidate(input: { title: string; content: string }, candidate: DedupCandidate): DedupMatch | null {
  const hashEqual = contentHash(input.content) === contentHash(candidate.content)

  const inputNorm = normalizeContent(input.content)
  const candidateNorm = normalizeContent(candidate.content)
  const bothLongEnough = inputNorm.length >= DEDUP_MIN_CONTENT && candidateNorm.length >= DEDUP_MIN_CONTENT

  const inputTitleNorm = normalizeTitle(input.title)
  const candidateTitleNorm = normalizeTitle(candidate.title)
  const titleEqual = inputTitleNorm.length > 0 && inputTitleNorm === candidateTitleNorm

  // hashEqual이면 아래 자카드 계산은 verdict에 영향을 주지 않지만(judge()가 최우선
  // 분기), bothLongEnough일 때만 계산해 불필요한 trigram 생성을 피한다.
  const jaccardScore = bothLongEnough ? jaccard(trigrams(input.content), trigrams(candidate.content)) : 0

  const verdict = judge({ hashEqual, titleEqual, jaccard: jaccardScore, bothLongEnough })
  if (verdict.status === 'NONE' || verdict.reason === null) return null

  return { knowledgeSourceId: candidate.id, title: candidate.title, score: verdict.score, reason: verdict.reason }
}

/**
 * `candidates`는 이미 `WHERE userId = ?`로 스코프된 사용자 전체 KnowledgeSource여야
 * 한다(노트북 무관). 후보 중 최고 등급을 `status`로, 등급·score 내림차순 상위 3건을
 * `matches`로 반환한다.
 */
export function checkDuplicate(input: { title: string; content: string }, candidates: DedupCandidate[]): DedupResult {
  const matches: DedupMatch[] = []
  for (const candidate of candidates) {
    const m = judgeCandidate(input, candidate)
    if (m) matches.push(m)
  }

  matches.sort((a, b) => {
    const rankA = a.reason === 'content-hash' ? 1 : 0
    const rankB = b.reason === 'content-hash' ? 1 : 0
    if (rankA !== rankB) return rankB - rankA
    return b.score - a.score
  })

  const status: DedupStatus = matches.some((m) => m.reason === 'content-hash')
    ? 'EXACT'
    : matches.length > 0
      ? 'SIMILAR'
      : 'NONE'

  return { status, matches: matches.slice(0, 3) }
}
