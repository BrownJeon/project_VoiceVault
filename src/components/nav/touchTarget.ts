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

/**
 * 네이티브 폼 컨트롤의 **모바일 폰트 크기 16px 보장** — task-037 B-1 재검증(native-select).
 *
 * **왜 16px인가**: iOS Safari는 폰트가 16px 미만인 폼 컨트롤에 포커스가 가면 페이지를 자동으로
 * 확대한다(그리고 확대된 채로 남아 이후 조작이 전부 불편해진다). 정확히 16px 이상이면 확대가
 * 일어나지 않는다 — Tailwind 기본값으로 `text-base`(1rem = 16px)가 경계선이고 `text-sm`(14px)·
 * `text-xs`(12px)는 모두 트리거 조건에 걸린다.
 *
 * **왜 `sm:`(뷰포트 폭)이 아니라 `hover:hover`(입력 장치)로 되돌리는가** — 1차 구현은
 * `sm:text-sm`이었으나 Reviewer M1에서 구멍이 확인됐다: `sm:`은 min-width 640px인데 **iPhone
 * 가로 모드가 844~932px**라, 세로에서는 16px이던 셀렉트가 가로로 돌리면 14px가 되어 자동확대가
 * 되살아난다. "어떤 화면에서는 되고 어떤 화면에서는 안 된다"는 상태는 아예 안 고친 것보다
 * 진단이 어렵다. 자동확대는 뷰포트 폭이 아니라 **입력 장치**의 문제이므로 게이팅도 입력 장치로
 * 한다 — `(hover: hover)`는 정밀 포인터(마우스·트랙패드)가 있는 환경에서만 참이라, 터치 기기는
 * 폭과 무관하게 16px를 유지하고 데스크톱만 원래 밀도로 돌아간다.
 *
 * **이 선택이 안전한 이유**: 만에 하나 이 임의 변형(Tailwind v4 arbitrary variant)이 빌드에서
 * 생성되지 않더라도 남는 값은 `text-base` — 즉 전 구간 16px이라 **결함이 되살아나는 방향의
 * 실패는 없다**(데스크톱이 2px 커질 뿐). 그래서 폭 게이팅과 달리 이쪽은 실패해도 구멍이 없다.
 */
export const TOUCH_FIELD_TEXT = 'text-base [@media(hover:hover)]:text-sm'

/** 조밀한 보조 컨트롤(원래 `text-xs`였던 곳) — 마우스가 있는 환경에서만 12px로 되돌린다. */
export const TOUCH_FIELD_TEXT_COMPACT = 'text-base [@media(hover:hover)]:text-xs'
