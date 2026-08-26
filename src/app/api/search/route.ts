/**
 * GET /api/search?q=... — MariaDB FULLTEXT(`Recording(title,topic,purpose,issues)` +
 * `Transcript(fullText)`) 검색 + LIKE 폴백. task-004 analyst 산출물3 쿼리 형태 그대로.
 * Prisma `search:` API 대신 `$queryRaw` MATCH…AGAINST를 쓴다(라이브 DB 검증 불가 환경에서
 * 동작이 가장 예측 가능하다는 analyst 근거).
 */
import { NextResponse } from 'next/server'
import type { NextRequest } from 'next/server'
import { prisma } from '@/lib/db'
import { auth } from '@/lib/auth'
import { escapeLikePattern, hasShortToken, preprocessQuery } from './_lib/query'
import { buildSnippet } from '@/lib/search/snippet'

export const dynamic = 'force-dynamic'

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

export async function GET(req: NextRequest) {
  const session = await auth()
  if (!session) return NextResponse.json({ ok: false, error: 'unauthorized' }, { status: 401 })

  const q = req.nextUrl.searchParams.get('q')?.trim() ?? ''
  if (!q) return NextResponse.json({ ok: true, mode: null, results: [] })

  const { tokens, booleanQuery } = preprocessQuery(q)

  let hits: ScoredHit[]
  let mode: 'fulltext' | 'like'

  if (!booleanQuery || hasShortToken(tokens)) {
    // 트리거 (a) — 토큰이 없거나 min_token_size 미만인 토큰이 섞여 있으면 바로 LIKE.
    hits = await likeSearch(session.user.id, q)
    mode = 'like'
  } else {
    const fulltextHits = groupByMaxScore(await fulltextSearch(session.user.id, booleanQuery))
    if (fulltextHits.length === 0) {
      // 트리거 (b) — FULLTEXT 결과 0건.
      hits = await likeSearch(session.user.id, q)
      mode = 'like'
    } else {
      hits = fulltextHits
      mode = 'fulltext'
    }
  }

  if (hits.length === 0) {
    return NextResponse.json({ ok: true, mode, results: [] })
  }

  const ids = hits.map((h) => h.recordingId)
  const recordings = await prisma.recording.findMany({
    where: { id: { in: ids }, userId: session.user.id },
    select: {
      id: true,
      title: true,
      status: true,
      createdAt: true,
      notebook: { select: { id: true, name: true } },
      transcript: { select: { fullText: true } },
    },
  })
  const byId = new Map(recordings.map((r) => [r.id, r]))

  const results = hits
    .map((h) => {
      const r = byId.get(h.recordingId)
      if (!r) return null
      return {
        recordingId: r.id,
        title: r.title,
        status: r.status,
        createdAt: r.createdAt,
        notebook: r.notebook,
        score: h.score,
        snippet: buildSnippet(r.transcript?.fullText, tokens),
      }
    })
    .filter((r): r is NonNullable<typeof r> => r !== null)

  return NextResponse.json({ ok: true, mode, results })
}
