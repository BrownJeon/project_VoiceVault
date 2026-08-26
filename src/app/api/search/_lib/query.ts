/**
 * 검색 질의 전처리 + LIKE 폴백 판단 — task-004 analyst 산출물3(agent-vault
 * `task-004-phase3-knowledge-db.md` "산출물 3") 그대로. 순수 함수만 둔다(DB 접근 없음).
 * `src/app/api/search/**` 라우트 전용 헬퍼라 `route.ts` 명명 규칙에 걸리지 않는 `_lib/`에 둔다.
 */

/** InnoDB 기본 innodb_ft_min_token_size=3 가정(서버 conf를 전제하지 않는다 — analyst 산출물3
 *  "DB 인증 이슈로 현재 검증 불가하므로 서버 설정을 전제하지 말 것"). 운영 시 NAS MariaDB conf를
 *  2로 낮추면 이 env로 맞춰 조정할 수 있게 열어둔다. */
export const FT_MIN_TOKEN_SIZE = Number(process.env.FT_MIN_TOKEN_SIZE ?? 3)

export interface PreprocessedQuery {
  /** FULLTEXT 연산자 제거 후 토큰(스니펫 하이라이트에도 재사용). */
  tokens: string[]
  /** 각 토큰을 `+토큰*`으로 감싸 공백 join한 BOOLEAN MODE 질의 문자열. 빈 질의면 null. */
  booleanQuery: string | null
}

/** FULLTEXT BOOLEAN MODE 연산자(`+ - < > ( ) ~ * " @`) 제거 — 사용자 입력이 그대로
 *  연산자로 해석되는 것을 막는다. */
function stripBooleanOperators(token: string): string {
  return token.replace(/[+\-<>()~*"@]/g, '')
}

/** NFC → 공백 split → 연산자 제거 → `+토큰*` 조립(analyst 산출물3 "질의 전처리"). */
export function preprocessQuery(raw: string): PreprocessedQuery {
  const tokens = raw
    .normalize('NFC')
    .trim()
    .split(/\s+/)
    .map(stripBooleanOperators)
    .filter((t) => t.length > 0)

  if (tokens.length === 0) return { tokens: [], booleanQuery: null }
  return { tokens, booleanQuery: tokens.map((t) => `+${t}*`).join(' ') }
}

/** 폴백 트리거 (a) — 토큰 중 min_token_size 미만이 있으면 FULLTEXT가 아예 인덱싱하지
 *  못했을 가능성이 높아 LIKE로 바로 간다. 트리거 (b, FULLTEXT 결과 0건)는 라우트가 실행 후 판단한다. */
export function hasShortToken(tokens: string[]): boolean {
  return tokens.some((t) => t.length < FT_MIN_TOKEN_SIZE)
}

/** LIKE 패턴의 `% _ \` 를 이스케이프해 사용자 입력을 리터럴로 취급한다(`ESCAPE '\\'` 와 짝). */
export function escapeLikePattern(raw: string): string {
  return raw.replace(/\\/g, '\\\\').replace(/%/g, '\\%').replace(/_/g, '\\_')
}

/** fullText에서 첫 매치 지점 ±radius자 스니펫을 만든다(analyst 산출물3 "앱 레이어" 절). */
export function buildSnippet(fullText: string | null | undefined, tokens: string[], radius = 60): string | null {
  if (!fullText) return null
  const lower = fullText.toLowerCase()

  for (const tok of tokens) {
    const idx = lower.indexOf(tok.toLowerCase())
    if (idx < 0) continue
    const start = Math.max(0, idx - radius)
    const end = Math.min(fullText.length, idx + tok.length + radius)
    const body = fullText.slice(start, end).replace(/\s+/g, ' ').trim()
    return `${start > 0 ? '…' : ''}${body}${end < fullText.length ? '…' : ''}`
  }

  return fullText.slice(0, radius * 2).replace(/\s+/g, ' ').trim() || null
}
