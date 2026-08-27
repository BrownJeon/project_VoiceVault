/**
 * 전사 수정에 따른 분석 stale 판정 — task-015 IMP-002 analyst §2 "stale 판정 메커니즘".
 *
 * 순수 함수만 둔다(DB/네트워크 없음) — **실제 소비자 2곳**이 같은 규칙을 쓰게 하기 위한
 * 단일 출처다:
 *   1. 화면 — `components/recording/AnalysisResultPanel.tsx`(분석 이력의 "수정 전 전사 기준"
 *      배지·[다시 분석] 버튼, `MindMapPanel`로 배지 전파)
 *   2. vault — `lib/vault/noteBuilder.ts`의 `renderAnalysisSection`(`> [!warning]` 콜아웃,
 *      task-015 REV-015-2R M-3에서 추가 — 그전까지는 화면 전용이라 Obsidian에서 구버전
 *      분석이 무표시로 렌더됐다)
 * 규칙이 두 곳에 복붙되면 한 곳만 고쳐져 "화면은 stale인데 vault는 fresh로 렌더"하는
 * 어긋남이 조용히 생긴다.
 *
 * 서버 라우트는 stale을 **판정하지 않는다**(의도된 범위) — analyze 라우트는 읽기 시점
 * `contentVersion`을 스탬프만 하고(§4-3), 전사 수정이 분석을 자동 재실행하지 않으므로
 * 서버가 판정을 내릴 지점 자체가 없다. 소비자가 늘면 위 목록을 갱신할 것.
 */

/** `transcriptVersion`이 null인 레거시 Analysis는 0으로 간주한다(§2 — 백필 마이그레이션
 *  불필요: contentVersion 기본값도 0이라 첫 수정 전에는 전부 fresh, 첫 수정 후 전부 stale). */
export function analysisTranscriptVersion(analysis: { transcriptVersion: number | null }): number {
  return analysis.transcriptVersion ?? 0
}

/**
 * 분석이 "수정 전 전사" 기준인지 여부.
 *
 * `contentVersion`이 null/undefined면(= 전사 자체가 없는 녹음) 비교 기준이 없으므로 stale로
 * 보지 않는다 — 판정 불가를 stale로 표시하면 존재하지 않는 수정을 알리는 오탐이 된다.
 */
export function isAnalysisStale(
  analysis: { transcriptVersion: number | null },
  contentVersion: number | null | undefined,
): boolean {
  if (contentVersion == null) return false
  return analysisTranscriptVersion(analysis) !== contentVersion
}
