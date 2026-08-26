/**
 * 검색 스니펫 생성 — task-004 analyst 산출물3 "앱 레이어" 절.
 *
 * 원래 `src/app/api/search/_lib/query.ts`(라우트 전용 `_lib/`)에 있었으나, `/api/v1/
 * knowledge/search`(Phase 6)가 그 라우트 전용 파일을 cross-import해 쓰는 컨벤션 위반이
 * 발생했다(task-007 Reviewer MEDIUM 지적, REV-007 §5 — "다른 라우트가 import하는 걸
 * 전제하지 않은 위치"). 이 함수는 DB 접근이 없는 순수 함수라 두 라우트가 공유하기에
 * 적합하므로 `_lib/` 밖 공유 위치로 옮겼다(task-011 [MEDIUM] 항목7).
 */

/** fullText에서 첫 매치 지점 ±radius자 스니펫을 만든다. */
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
