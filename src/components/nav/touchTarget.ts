/**
 * 최소 터치 대상 44×44px — task-023 B-3.
 *
 * 라운드 A의 `BackLink`가 이미 `min-h-11 min-w-11`(= 44×44px)로 쓰고 있던 기준을 전역
 * 상수로 뽑는다. 값이 화면마다 흩어져 있으면 새 버튼이 추가될 때마다 조용히 어긋난다.
 *
 * **왜 `sm:` 이상에서 되돌리지 않는가**: 터치 대상 최소 크기는 뷰포트가 아니라 입력 장치의
 * 문제고(터치스크린 노트북·태블릿은 `sm:` 이상 폭에서도 손가락으로 누른다), 라운드 A의
 * `BackLink`가 이미 전 폭에서 무조건 적용해 배포된 상태다. 두 가지 기준이 공존하면 어느
 * 쪽이 맞는지 다음 사람이 판단할 수 없다. 다만 이 결정은 데스크톱에서 버튼 높이를
 * 28~36px → 44px로 키운다(레이아웃이 깨지지는 않고 행 높이만 늘어난다).
 *
 * `inline-flex items-center justify-center`가 함께 있어야 `min-h`가 실제로 먹는다 —
 * `<a>`의 기본 `display:inline`에는 높이가 적용되지 않고, `<button>`도 라벨을 세로
 * 중앙에 두려면 flex 정렬이 필요하다.
 */

/** 라벨이 있는 버튼·링크(가로는 내용/패딩이 결정, 세로만 44px 보장). */
export const TOUCH_TARGET = 'inline-flex items-center justify-center min-h-11'

/** 아이콘·기호 하나짜리(× · ✏️ 등) — 가로도 44px를 보장해야 한다. */
export const TOUCH_TARGET_ICON = 'inline-flex items-center justify-center min-h-11 min-w-11'

/**
 * 네이티브 폼 컨트롤(`<input>`·`<select>`·`<textarea>`) 전용 — 높이만 키운다.
 * 이들은 replaced element라 `display:inline-flex`를 씌우면 브라우저마다 내부 렌더링이
 * 달라진다. 기본 `inline-block`이 이미 `min-height`를 존중하므로 flex 정렬이 필요 없다.
 */
export const TOUCH_TARGET_FIELD = 'min-h-11'
