/**
 * GET /api/search?q=…&mode=hybrid|semantic|keyword — 화면 「검색」 메뉴(세션 인증 전용).
 *
 * task-004에서 MariaDB FULLTEXT(`Recording(title,topic,purpose,issues)` + `Transcript(fullText)`)
 * + LIKE 폴백으로 만들었고, task-029에서 `/v1/knowledge/search`(task-028)와 **같은 하이브리드
 * 사상**으로 전환했다. keyword 레그(아래 `keywordLeg`, task-004 로직 그대로)와 semantic 레그
 * (`runSemanticLeg` → home-m4-api `/v1/kb/docs.voicevault/search`)를 **병렬**로 돌리고 RRF로
 * 융합한다. 두 경로가 서로 다른 융합 로직을 갖게 되면 "화면과 API 결과가 왜 다르냐"를 영원히
 * 디버깅하게 되므로 `fuse.ts`·`semanticSearch.ts`를 그대로 재사용한다(task-029 §1).
 *
 * 이 전환의 계기: 사용자가 "가드"는 되는데 "가드패스"는 0건이라고 보고했는데, 원문에는
 * `"가드 패스"`(공백)만 있고 `"가드패스"`(붙임)는 0회였다 — LIKE/FULLTEXT는 원리적으로 못 잡고
 * 의미검색은 잡는다.
 *
 * **반드시 지켜야 하는 불변식(task-029 §3)**
 * 1) **테넌트 경계** — semantic 후보 확인 쿼리(§T′)의 `where`에 `userId: session.user.id`가
 *    **항상** 들어간다. Qdrant payload에는 `userId`가 없고(색인 시 우리가 적어둔 metadata뿐)
 *    Notebook 삭제 시 `Recording.notebookId`가 `SetNull`되며 stale해지는 실제 경로도 있다 →
 *    **Qdrant는 후보 생성기일 뿐이고 권한 근거는 언제나 DB다.** 응답 항목은 예외 없이
 *    `prisma.recording.findMany`가 돌려준 행에서만 만들어지고, Qdrant에서 읽는 값은
 *    `score`/`startSec`/`endSec`/`text`뿐이다. 이 필터가 빠지면 REV-007 CRITICAL의 세션판이
 *    그대로 재발한다.
 * 2) **semantic이 죽어도 검색은 성공한다** — 화면 검색은 대외 API와 달리 "의미검색을 조건으로
 *    건 요청"이 아니다. 어떤 경우에도 503을 내지 않고 200 + keyword 결과 + `degraded` 안내를 준다.
 * 3) **keyword-only 경로의 결과·순서는 기존과 완전히 동일** — `mode=keyword`와 semantic 강등
 *    시 FULLTEXT score desc / LIKE createdAt desc 순서를 **재정렬하지 않는다**.
 * 4) 질의문 `q`는 개인 데이터라 로그에 남기지 않는다.
 *
 * **서킷 브레이커는 화면 검색과 대외 API가 공유한다(모듈 스코프, 의도된 설계)** — M4는 하나다.
 * 경로별로 브레이커를 나누면 이미 포화된 M4에 실패 트래픽이 2배로 들어가는데, 그게 정확히
 * 2026-09-02 장애의 형태였다. 그래서 한쪽 경로의 연속 실패가 다른 쪽 semantic도 함께 멈춘다.
 *
 * **응답 계약 변경(task-029 §4-3)**: `mode`의 의미가 "FULLTEXT였나 LIKE였나"에서 "전체 유효
 * 검색 모드"(`hybrid|semantic|keyword`)로 바뀌었고, 옛 진단 정보는 `keywordMode`로 옮겼다.
 * 기존 결과 필드(`recordingId` 포함)는 전부 그대로 두고 `matchedBy`/`semanticScore`를 추가했다
 * (대외 API에 있는 `matches` 청크 상세는 싣지 않는다 — L-3, 아래 응답 조립부 주석 참고).
 *
 * **KnowledgeSource를 다루지 않는 이유(§2-2)**: semantic 레그는 `docs.voicevault` 컬렉션
 * 전체를 검색하므로 `knowledge:` 키도 돌려줄 수 있지만, 검색 메뉴는 원래 Recording 전용
 * 화면이고 Leader 실측 `knowledgeSource.count() = 0`(DB 전체)이다. 검증 불가능한 타입·링크
 * 분기를 늘리지 않기 위해 폐기하고 폐기 건수만 로그에 남긴다(후속 F-2).
 */
import { NextResponse } from 'next/server'
import type { NextRequest } from 'next/server'
import { prisma } from '@/lib/db'
import { auth } from '@/lib/auth'
import { escapeLikePattern, hasShortToken, preprocessQuery } from './_lib/query'
import {
  makeSourceKey,
  pickSnippet,
  rrfFuse,
  type Leg,
  type SourceKey,
} from '@/lib/knowledge-api/fuse'
import {
  runSemanticLeg,
  type SemanticDegradedReason,
  type SemanticOutcome,
} from '@/lib/knowledge-api/semanticSearch'

export const dynamic = 'force-dynamic'

/** semantic 후보 확인 쿼리 상한 — semantic 레그의 `top_k`가 50이라 소스 수는 그보다 많을 수 없다. */
const SEMANTIC_CONFIRM_CAP = 50
/** 응답 결과 상한(Leader 판정 L-2). keyword 레그의 SQL `LIMIT 50`과 같은 수라 keyword-only
 *  경로에서는 아무것도 자르지 않는다(불변식 3 유지). hybrid는 두 레그 합집합이라 최대 100건이
 *  될 수 있으므로 **§4-4 순위 정렬이 끝난 뒤** 상위 50건만 남긴다 — 정렬 전에 자르면 임의
 *  절단이 되지만, 정렬 후에 자르면 "정의된 순위의 상위 50"이다. */
const RESULT_LIMIT = 50

type SearchMode = 'hybrid' | 'semantic' | 'keyword'
type KeywordMode = 'fulltext' | 'like'
const SEARCH_MODES: readonly string[] = ['hybrid', 'semantic', 'keyword']

/** 잘못된 값이면 null(→ 400). 미지정은 `hybrid`가 기본이다(화면은 항상 미지정으로 호출한다 —
 *  `mode` 파라미터는 QA 검증과 대외 API 대칭성을 위해 열어둔 것이다, §4-3). */
function parseMode(raw: string | null): SearchMode | null {
  const value = raw?.trim()
  if (!value) return 'hybrid'
  return SEARCH_MODES.includes(value) ? (value as SearchMode) : null
}

/**
 * 화면용 강등 안내. `semanticSearch.ts`의 `SEMANTIC_DEGRADED_MESSAGES`는 **대외 API의 계약
 * 문구**라 그대로 쓰면 화면에 "이 API 키 발급자의 데이터는…" 같은 말이 뜬다(§4-6). 그래서
 * 같은 reason 코드에 대한 화면 문구를 여기 따로 둔다.
 *
 * `transient`(Leader 판정 L-1) — **화면에 띄울 가치가 있는 강등인가**. `true`는 "방금은 왜
 * 결과가 적지"를 설명하고 재시도하면 해소되는 일시적 장애고, `false`는 사용자가 취할 수 있는
 * 행동이 없는 **영구적 구성 상태**(의미검색 미설정 / MEMBER라 색인 대상 아님)라 검색할 때마다
 * 띄우면 소음일 뿐이고 role·색인 아키텍처를 노출할 이유도 없다.
 *
 * 판정을 **라우트가 내려주고 page.tsx는 `degraded.transient`만 보게** 한 이유: 화면이 reason
 * 문자열 목록을 들고 있으면 나중에 reason이 추가될 때 조용히 어긋난다. 여기서는 이 테이블이
 * `Record<SemanticDegradedReason, …>`라 union에 reason이 추가되면 **컴파일이 깨져** 판정을
 * 강제로 다시 내리게 된다.
 *
 * JSON 응답의 `degraded`는 네 경우 모두 그대로 채운다(QA·진단용) — 거르는 건 화면뿐이다.
 */
const UI_DEGRADED: Record<SemanticDegradedReason, { message: string; transient: boolean }> = {
  SEMANTIC_TIMEOUT: { message: '의미 검색이 제때 응답하지 않아 단어 검색 결과만 표시했습니다', transient: true },
  SEMANTIC_UPSTREAM_ERROR: { message: '의미 검색 서버에 문제가 있어 단어 검색 결과만 표시했습니다', transient: true },
  SEMANTIC_CIRCUIT_OPEN: { message: '의미 검색이 잠시 쉬는 중이라 단어 검색 결과만 표시했습니다', transient: true },
  SEMANTIC_NOT_CONFIGURED: { message: '의미 검색이 준비되지 않아 단어 검색 결과만 표시했습니다', transient: false },
  SEMANTIC_NOT_INDEXED_FOR_ISSUER: {
    message: '이 계정의 데이터는 아직 의미 검색 색인 대상이 아니어서 단어 검색 결과만 표시했습니다',
    transient: false,
  },
}

/** keyword 레그와 semantic 확인 쿼리가 **동일한 행 모양**을 돌려주도록 select를 공유한다. */
const RECORDING_SELECT = {
  id: true,
  title: true,
  status: true,
  createdAt: true,
  notebook: { select: { id: true, name: true } },
  transcript: { select: { fullText: true } },
} as const

interface RecordingRow {
  id: string
  title: string
  status: string
  createdAt: Date
  notebook: { id: string; name: string } | null
  transcript: { fullText: string } | null
}

interface ScoredHit {
  recordingId: string
  score: number
}

async function fulltextSearch(userId: string, booleanQuery: string): Promise<ScoredHit[]> {
  return prisma.$queryRaw<ScoredHit[]>`
    (SELECT r.id AS recordingId,
            MATCH(r.title, r.topic, r.purpose, r.issues) AGAINST (${booleanQuery} IN BOOLEAN MODE) AS score
       FROM \`Recording\` r
      WHERE r.userId = ${userId}
        AND MATCH(r.title, r.topic, r.purpose, r.issues) AGAINST (${booleanQuery} IN BOOLEAN MODE))
    UNION ALL
    (SELECT t.recordingId AS recordingId,
            MATCH(t.fullText) AGAINST (${booleanQuery} IN BOOLEAN MODE) AS score
       FROM \`Transcript\` t
       JOIN \`Recording\` r2 ON r2.id = t.recordingId AND r2.userId = ${userId}
      WHERE MATCH(t.fullText) AGAINST (${booleanQuery} IN BOOLEAN MODE))
    ORDER BY score DESC
    LIMIT 50
  `
}

async function likeSearch(userId: string, rawQuery: string): Promise<ScoredHit[]> {
  const pattern = `%${escapeLikePattern(rawQuery)}%`
  const rows = await prisma.$queryRaw<{ id: string }[]>`
    SELECT DISTINCT r.id AS id
      FROM \`Recording\` r LEFT JOIN \`Transcript\` t ON t.recordingId = r.id
     WHERE r.userId = ${userId}
       AND ( r.title LIKE ${pattern} ESCAPE '\\\\'
             OR r.topic LIKE ${pattern} ESCAPE '\\\\'
             OR r.purpose LIKE ${pattern} ESCAPE '\\\\'
             OR r.issues LIKE ${pattern} ESCAPE '\\\\'
             OR t.fullText LIKE ${pattern} ESCAPE '\\\\' )
     ORDER BY r.createdAt DESC
     LIMIT 50
  `
  // score 개념이 없으므로 createdAt desc(쿼리 정렬)로 이미 순서가 잡혀있다 — 등장 순서 그대로 유지.
  return rows.map((r) => ({ recordingId: r.id, score: 0 }))
}

/** recordingId로 group + max(score) — analyst 산출물3 "앱 레이어" 절. */
function groupByMaxScore(hits: ScoredHit[]): ScoredHit[] {
  const byId = new Map<string, number>()
  for (const h of hits) {
    const prev = byId.get(h.recordingId)
    if (prev === undefined || h.score > prev) byId.set(h.recordingId, h.score)
  }
  return [...byId.entries()]
    .map(([recordingId, score]) => ({ recordingId, score }))
    .sort((a, b) => b.score - a.score)
}

type KeywordRow = RecordingRow & { keywordScore: number }

/**
 * keyword 레그 — task-004 로직을 **한 글자도 바꾸지 않고** 함수로 감쌌다(불변식 3). 반환
 * `rows`의 배열 순서가 곧 keyword rank다: FULLTEXT score desc(`groupByMaxScore`) 또는
 * LIKE createdAt desc(SQL `ORDER BY`). 기존 라우트가 `hits.map(...)`으로 만들던 순서와 동일하다.
 */
async function keywordLeg(
  userId: string,
  q: string,
  booleanQuery: string | null,
  tokens: string[],
): Promise<{ keywordMode: KeywordMode; rows: KeywordRow[] }> {
  let hits: ScoredHit[]
  let keywordMode: KeywordMode

  if (!booleanQuery || hasShortToken(tokens)) {
    // 트리거 (a) — 토큰이 없거나 min_token_size 미만인 토큰이 섞여 있으면 바로 LIKE.
    hits = await likeSearch(userId, q)
    keywordMode = 'like'
  } else {
    const fulltextHits = groupByMaxScore(await fulltextSearch(userId, booleanQuery))
    if (fulltextHits.length === 0) {
      // 트리거 (b) — FULLTEXT 결과 0건.
      hits = await likeSearch(userId, q)
      keywordMode = 'like'
    } else {
      hits = fulltextHits
      keywordMode = 'fulltext'
    }
  }

  if (hits.length === 0) return { keywordMode, rows: [] }

  const ids = hits.map((h) => h.recordingId)
  const found = await prisma.recording.findMany({
    where: { id: { in: ids }, userId },
    select: RECORDING_SELECT,
  })
  const byId = new Map(found.map((r) => [r.id, r]))

  const rows = hits
    .map((h) => {
      const r = byId.get(h.recordingId)
      return r ? { ...r, keywordScore: h.score } : null
    })
    .filter((r): r is KeywordRow => r !== null)

  return { keywordMode, rows }
}

type MergedRow = RecordingRow & { keywordScore: number; matchedBy: Leg[] }

/**
 * 두 레그의 DB 행을 id 기준 한 행으로 합친다. **keyword 행을 먼저 넣는 삽입 순서가 하위호환의
 * 핵심**이다 — `mode=keyword`(및 semantic 강등)에서는 semantic 행이 하나도 없어 결과 배열이
 * 기존 라우트의 결과 배열과 정확히 같은 순서가 된다(불변식 3).
 */
function mergeLegRows(keywordRows: readonly KeywordRow[], semanticRows: readonly RecordingRow[]): MergedRow[] {
  const merged: MergedRow[] = []
  const byId = new Map<string, MergedRow>()

  for (const row of keywordRows) {
    if (byId.has(row.id)) continue
    const entry: MergedRow = { ...row, matchedBy: ['keyword'] }
    byId.set(row.id, entry)
    merged.push(entry)
  }
  for (const row of semanticRows) {
    const existing = byId.get(row.id)
    if (existing) {
      if (!existing.matchedBy.includes('semantic')) existing.matchedBy.push('semantic')
      continue
    }
    // semantic-only 항목엔 keyword 점수가 없다 — LIKE 경로가 이미 모든 행에 0을 쓰므로 같은 규약.
    const entry: MergedRow = { ...row, keywordScore: 0, matchedBy: ['semantic'] }
    byId.set(row.id, entry)
    merged.push(entry)
  }
  return merged
}

interface SearchItem {
  recordingId: string
  title: string
  status: string
  createdAt: Date
  notebook: { id: string; name: string } | null
  /** keyword 레그 점수(FULLTEXT score, LIKE·semantic-only는 0) — 기존 필드 의미 그대로. */
  score: number
  snippet: string | null
  /** ★신규(task-029) — 비어있지 않다. */
  matchedBy: Leg[]
  /** ★신규 — Qdrant COSINE 최고 청크 점수. keyword-only 항목은 null. */
  semanticScore: number | null
}

export async function GET(req: NextRequest) {
  const session = await auth()
  if (!session) return NextResponse.json({ ok: false, error: 'unauthorized' }, { status: 401 })

  const mode = parseMode(req.nextUrl.searchParams.get('mode'))
  if (mode === null) {
    return NextResponse.json(
      { ok: false, error: "mode는 'hybrid'·'semantic'·'keyword' 중 하나여야 합니다" },
      { status: 400 },
    )
  }

  const q = req.nextUrl.searchParams.get('q')?.trim() ?? ''
  // 빈 질의는 검색을 아예 하지 않는다 — 기존과 동일하게 200 + 빈 결과(mode도 null).
  if (!q)
    return NextResponse.json({ ok: true, mode: null, keywordMode: null, degraded: null, approximate: false, results: [] })

  const userId = session.user.id
  const { tokens, booleanQuery } = preprocessQuery(q)

  // ── 레그 실행(병렬, §4-1) — semantic이 keyword를 지연시키지 않는다 ────────────────
  const keywordPromise = mode === 'semantic' ? null : keywordLeg(userId, q, booleanQuery, tokens)
  // filter는 undefined — 검색 메뉴엔 notebook 파라미터가 없다. `SemanticLegKey`가 이미
  // `{id, issuerRole}`이라 세션 사용자를 시그니처 변경 없이 그대로 넘길 수 있다.
  // MEMBER 사용자는 `runSemanticLeg`가 `SEMANTIC_NOT_INDEXED_FOR_ISSUER`로 조용히 스킵한다
  // (`syncRecordingToKb`가 OWNER 소유만 색인하기 때문 — 설계상 정상).
  const semanticPromise: Promise<SemanticOutcome | null> =
    mode === 'keyword'
      ? Promise.resolve(null)
      : runSemanticLeg(q, { id: userId, issuerRole: session.user.role }, undefined)

  const [keyword, sem] = await Promise.all([keywordPromise, semanticPromise])

  // ── §T′ semantic 후보 DB 확인 — **여기가 semantic 경로의 권한 근거다** ──────────────
  // Qdrant hit의 id는 아래 `where.id.in`의 조회 키로만 들어가고 `userId`가 항상 함께 걸린다.
  // 타인 소유 녹음·삭제된 녹음(orphan point)·stale metadata는 전부 이 쿼리에서 탈락한다.
  // ⚠️ 이 쿼리의 where에서 `userId`가 빠지면 REV-007 CRITICAL이 그대로 재발한다.
  let semanticRows: RecordingRow[] = []
  let discardedKnowledgeKeys = 0
  if (sem?.status === 'ok') {
    const semanticKeys = [...sem.grouped.keys()]
    const recIds = semanticKeys
      .filter((k) => k.startsWith('recording:'))
      .map((k) => k.slice('recording:'.length))
    // 검색 메뉴는 Recording 전용이라 `knowledge:` 키는 폐기한다(§2-2) — 건수만 로그에 남긴다.
    discardedKnowledgeKeys = semanticKeys.length - recIds.length

    if (recIds.length > 0) {
      semanticRows = await prisma.recording.findMany({
        where: { id: { in: recIds }, userId },
        take: SEMANTIC_CONFIRM_CAP,
        select: RECORDING_SELECT,
      })
    }
  }

  const keywordRows = keyword?.rows ?? []
  const merged = mergeLegRows(keywordRows, semanticRows)

  /** Qdrant에서 가져오는 값은 여기 담긴 `score`/`startSec`/`endSec`/`text`가 전부다. */
  const semanticEntry = (id: string) =>
    sem?.status === 'ok' ? sem.grouped.get(makeSourceKey('recording', id)) : undefined

  const items: SearchItem[] = merged.map((r) => {
    const entry = semanticEntry(r.id)
    return {
      recordingId: r.id,
      title: r.title,
      status: r.status,
      createdAt: r.createdAt,
      notebook: r.notebook,
      score: r.keywordScore,
      // keyword로 걸린 항목은 기존과 동일한 토큰 하이라이트 스니펫(§4-5).
      snippet: pickSnippet({ matchedBy: r.matchedBy, text: r.transcript?.fullText }, q, entry, tokens),
      matchedBy: r.matchedBy,
      // `matches`(청크 상세)는 싣지 않는다(Leader 판정 L-3) — 화면 전용 엔드포인트인데 항목당
      // 최대 3청크×500자 × 50건이 아무도 안 쓰는 채로 나간다. 배지에는 `matchedBy`·
      // `semanticScore`면 충분하고, 청크 상세가 필요한 소비자는 대외 API를 쓴다.
      semanticScore: entry?.score ?? null,
    }
  })

  // ── 순위(§4-4) ────────────────────────────────────────────────────────────────
  const effectiveMode: SearchMode = mode === 'keyword' ? 'keyword' : sem?.status === 'ok' ? mode : 'keyword'
  const keyOf = (item: SearchItem): SourceKey => makeSourceKey('recording', item.recordingId)
  const byCreatedAtDesc = (a: SearchItem, b: SearchItem) => b.createdAt.getTime() - a.createdAt.getTime()
  /** 결정적 동률 처리 — semantic score 큰 쪽 → createdAt 최신 → id 사전순. */
  const tieBreak = (a: SearchItem, b: SearchItem) =>
    (b.semanticScore ?? -1) - (a.semanticScore ?? -1) ||
    byCreatedAtDesc(a, b) ||
    (a.recordingId < b.recordingId ? -1 : a.recordingId > b.recordingId ? 1 : 0)

  // semantic rank = `grouped` 삽입 순서(= Qdrant score desc) 중 **DB 확인을 통과한 키만**.
  const present = new Set<SourceKey>(items.map(keyOf))
  const semanticOrder: SourceKey[] =
    sem?.status === 'ok' ? [...sem.grouped.keys()].filter((k) => present.has(k)) : []

  let ordered: SearchItem[]
  if (effectiveMode === 'keyword') {
    // 기존 순서 그대로 — 여기서 재정렬하면 불변식 3이 깨진다.
    ordered = items
  } else if (effectiveMode === 'semantic') {
    const rank = new Map(semanticOrder.map((k, i) => [k, i]))
    ordered = items
      .slice()
      .sort(
        (a, b) =>
          (rank.get(keyOf(a)) ?? Number.MAX_SAFE_INTEGER) - (rank.get(keyOf(b)) ?? Number.MAX_SAFE_INTEGER) ||
          tieBreak(a, b),
      )
  } else {
    const keywordOrder = items.filter((item) => item.matchedBy.includes('keyword')).map(keyOf)
    const rrfScores = new Map(rrfFuse(keywordOrder, semanticOrder).map((entry) => [entry.key, entry.score]))
    ordered = items
      .slice()
      .sort((a, b) => (rrfScores.get(keyOf(b)) ?? 0) - (rrfScores.get(keyOf(a)) ?? 0) || tieBreak(a, b))
  }

  // 순위가 확정된 뒤에 자른다(L-2) — 정렬 전에 자르면 §4-4 순위 규칙 밖의 임의 절단이 된다.
  const results = ordered.slice(0, RESULT_LIMIT)

  /**
   * 화면에 보이는 게 **전부 근사 결과**인가(Leader 판정 L-5). 의미검색은 무관한 질의에도
   * 똑같이 결과를 낸다 — Leader 실측(task-029 §8)에서 무의미 타자열 `ㅁㄴㅇㄹ`의 최고점수
   * 0.5032가 의미 있는 질의 `주짓수 기술`(0.4571)보다 **높았다**. 점수 임계치를 어디에 잡아도
   * 진짜를 버리거나 쓰레기를 통과시키므로(색인된 녹음이 2건뿐이라 변별 대상이 없다) 조용히
   * 자르는 대신 **정직하게 라벨링**한다. 그래서 `KNOWLEDGE_SEMANTIC_MIN_SCORE=0`(비활성)이
   * 유지되어야 하고, 여기서 임계치를 새로 만들면 안 된다.
   *
   * 판정을 레그 원본 건수가 아니라 **절단·필터를 다 거친 `results`에서 파생**하는 이유:
   * 화면에 실제로 뜬 내용과 라벨이 어긋나면 안 되기 때문이다.
   */
  const approximate = results.length > 0 && results.every((r) => !r.matchedBy.includes('keyword'))

  // 불변식 2 — semantic이 죽어도 200이다. 강등 사유는 화면 문구로 알려준다.
  const degraded =
    mode !== 'keyword' && effectiveMode === 'keyword' && sem !== null && sem.status !== 'ok'
      ? { reason: sem.reason, ...UI_DEGRADED[sem.reason] }
      : null

  // 불변식 4 — 질의문 `q`는 개인 데이터라 남기지 않는다.
  const semStatusLabel = sem === null ? 'off' : sem.status === 'ok' ? 'ok' : sem.reason
  const semSourceCount = sem?.status === 'ok' ? sem.grouped.size : 0
  const semElapsedMs = sem !== null && sem.status !== 'skipped' ? sem.elapsedMs : 0
  console.info(
    `[api/search] mode=${mode}→${effectiveMode} kw=${keyword?.keywordMode ?? 'off'}/${keywordRows.length}건 ` +
      `sem=${semStatusLabel}/${semSourceCount}건 elapsedSem=${semElapsedMs}ms actor=${userId}` +
      (discardedKnowledgeKeys > 0 ? ` semKnowledgeDiscarded=${discardedKnowledgeKeys}` : '') +
      (sem?.status === 'ok' && sem.discarded > 0 ? ` semDiscardedHits=${sem.discarded}` : ''),
  )

  return NextResponse.json({
    ok: true,
    mode: effectiveMode,
    keywordMode: keyword?.keywordMode ?? null,
    degraded,
    approximate,
    results,
  })
}
