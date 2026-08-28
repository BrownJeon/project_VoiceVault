/**
 * 전사 세그먼트 행의 공통 레이아웃 — task-023 B-6·B-7.
 *
 * `TranscriptViewer`(읽기 전용)와 `TranscriptEditor`(편집)는 "마크업 구조를 동일하게 유지"
 * 하는 것이 계약이다(`TranscriptEditor.tsx` 상단 주석 — Ask Q&A 인용 딥링크 앵커가 두
 * 컴포넌트에 같은 규칙으로 있어야 한다). 두 곳에 같은 클래스 문자열을 복사해 두면 한쪽만
 * 고쳐져 조용히 어긋나므로 상수로 뽑는다.
 *
 * ## B-6 — 412px에서 가로 스크롤 방지
 * 기존에는 화자 메타를 `w-24`(96px) 고정 폭 좌측 열에 두고 본문이 그 옆에 붙었다.
 * 412px 단말에서 본문에 남는 폭이 ~216px까지 줄어 읽기 어려웠다. `sm:` 미만에서는 메타를
 * 본문 **위로 올려** 가로 한 줄로 펴고, `sm:` 이상에서는 기존 좌측 열 배치를 그대로 둔다.
 *
 * ## B-7 — 524세그먼트 렌더 부담 (실측 기반)
 * 실측: 524세그먼트 = DOM 요소 3,680개(세그먼트당 7.0), 초기 렌더 jsdom 중앙값 88.7ms,
 * 선형 증가(1,048개 → 7,358요소/181ms). 가상화 라이브러리(신규 의존성) 대신 **CSS 한 줄**로
 * 화면 밖 세그먼트의 레이아웃·페인트를 건너뛴다.
 *
 * `content-visibility: auto`를 고른 이유 — 페이지네이션·접기와 달리 **세그먼트를 DOM에
 * 그대로 남긴다.** 이 프로젝트는 Ask Q&A 인용이 `/recordings/{id}#t-{startSec}` 딥링크로
 * 특정 세그먼트에 착지하는 계약이 있어(`kbChunk.ts` ↔ `id="t-<floor(startSec)>"`),
 * DOM에서 세그먼트를 빼는 방식은 그 링크를 조용히 죽인다. 브라우저는
 * `content-visibility: auto` 하위 콘텐츠에도 프래그먼트 내비게이션·페이지 내 찾기로
 * 도달할 수 있으므로 이 방식만 계약을 깨지 않는다.
 *
 * `contain-intrinsic-size: auto 5rem`의 `auto` 키워드는 한 번 실제로 렌더된 뒤에는 측정된
 * 실제 높이를 기억하게 한다 — 5rem은 첫 렌더 전 스크롤바 길이 추정치일 뿐이다.
 */

/**
 * 세그먼트 행 컨테이너. 화자색 좌측 보더 + Ask 딥링크 스크롤 여백 포함.
 *
 * ## 스크롤 여백이 커진 이유 (B-2의 부수 효과)
 * 이전 값은 16px였다. B-2에서 상단 바가 `sticky`가 되면서, 그대로 두면 Ask 인용 링크로
 * 착지한 세그먼트가 고정 헤더 **뒤에 가려진다** — 링크는 동작하는데 정작 인용된 발화가
 * 안 보이는 상태다.
 *
 * 헤더 높이 계산: 모바일 61px(`py-2` 16 + 터치대상 44 + 보더 1),
 * 데스크톱 69px(`py-3` 24 + 44 + 1). 다만 `sm:` 경계(640px) 부근에서는 링크 9개가
 * `flex-wrap`으로 두 줄이 되어 ~113px까지 커지므로(이 줄바꿈은 B-2 이전부터 있던 동작)
 * `sm:` 이상만 128px로 키운다.
 */
export const SEGMENT_ROW =
  'flex flex-col gap-1 border-l-4 pl-3 scroll-mt-20 sm:scroll-mt-32 sm:flex-row sm:gap-3 ' +
  '[content-visibility:auto] [contain-intrinsic-size:auto_5rem]'

/** 화자명·시간 메타. 모바일은 가로 한 줄, `sm:` 이상은 기존 96px 좌측 열. */
export const SEGMENT_META =
  'flex flex-row flex-wrap items-baseline gap-x-2 text-xs text-fg-subtle ' +
  'sm:w-24 sm:shrink-0 sm:flex-col sm:items-start sm:gap-x-0'
