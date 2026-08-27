/**
 * 녹음 삭제 확인 문구(task-015 IMP-001) — `/recordings` 목록과 `/recordings/[id]` 상세가
 * 같은 문구를 쓰도록 한 곳에 둔다. 페이지 모듈에 두면 상세 화면이 목록 페이지 컴포넌트까지
 * 번들에 끌고 들어오므로 별도 `_lib` 모듈로 분리했다(`(main)/collections/_components`,
 * `api/collections/_lib`과 같은 관례).
 *
 * task-015 "공통 검증 요구" — 삭제는 확인 다이얼로그 필수 + 되돌릴 수 없음을 명시.
 */

/** 아직 파이프라인이 돌고 있을 수 있는 상태 — 삭제 확인 문구에 취소 경고를 덧붙인다.
 *  `ANALYZING`도 포함한다: 전사는 끝났어도 분석 LLM 호출이 진행 중일 수 있다. */
export function isRecordingInProgress(status: string): boolean {
  return status === 'UPLOADED' || status === 'TRANSCRIBING' || status === 'ANALYZING'
}

export function buildDeleteConfirmMessage(title: string, status: string): string {
  const base = `"${title}"을(를) 삭제합니다.\n오디오 파일·전사·분석 결과·마인드맵·공유 링크·지식 색인이 모두 함께 사라지며 되돌릴 수 없습니다.`
  return isRecordingInProgress(status)
    ? `${base}\n\n이 녹음은 아직 처리 중입니다 — 삭제하면 진행 중인 전사·분석이 취소됩니다.\n\n계속할까요?`
    : `${base}\n\n계속할까요?`
}
