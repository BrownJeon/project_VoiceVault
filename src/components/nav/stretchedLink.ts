/**
 * "카드 전체가 클릭 영역" 패턴 — task-023 항목4.
 *
 * 카드를 `<Link>`로 통째로 감싸지 않는 이유: 카드 안에 삭제 버튼 같은 다른 인터랙티브
 * 요소가 있어 링크 중첩(유효하지 않은 HTML)이 된다. 대신 제목 링크에 `::after` 오버레이를
 * 깔아 카드 전체를 덮는다 — 접근성 트리에는 링크가 하나만 남고, 히트 영역만 카드 크기가 된다.
 *
 * 사용 규칙(셋 다 지켜야 동작한다):
 *  1. 카드 컨테이너(`<li>`)에 `relative` — `::after`의 위치 기준이 된다.
 *  2. 제목 `<Link>`에 `STRETCHED_LINK`.
 *  3. 카드 안의 다른 인터랙티브 요소(삭제 버튼 등)에 `RAISED`(`relative z-10`) —
 *     안 붙이면 오버레이에 가려 눌리지 않는다.
 *
 * `focus-visible`은 링크 자신이 아니라 오버레이에 링을 그린다. 키보드 포커스 표시가
 * 제목 글자에만 붙으면 실제 클릭 가능한 범위(= 카드 전체)와 어긋나기 때문이다.
 *
 * 5개 목록 화면이 같은 문자열을 쓰므로 상수로 뽑는다 — 한 곳만 고쳐 나머지가 조용히
 * 어긋나는 일을 막는다.
 */
export const STRETCHED_LINK =
  'after:absolute after:inset-0 after:rounded-lg focus-visible:outline-none focus-visible:after:outline-2 focus-visible:after:outline-offset-2 focus-visible:after:outline-fg'

export const RAISED = 'relative z-10'
