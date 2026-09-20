/**
 * task-042 골든 회귀 — **리팩터 전** `analysisExport.ts`의 비공개 `jsonToMarkdown(x, 0)`
 * 출력을 그대로 고정한 문자열이다. `scripts/gen-golden.ts`(일회성 생성기, 커밋하지 않음)를
 * 리팩터 **이전** 코드에서 실행해 뽑았다 — 사후에 새 코드 출력으로 만들면 증명력이 0이므로
 * 이 파일은 **손으로 고치지 않는다**. 구조 규칙을 의도적으로 바꾸는 라운드에서만,
 * 그 diff가 곧 승인 범위의 증거가 되도록 갱신한다.
 *
 * **task-042 2차(2026-09-20, 사용자 승인)에서 딱 한 번 그 갱신을 했다.** object 배열 항목
 * heading 을 `depth+3` → `depth+2` 로 내린 변경(`analysisDoc.ts` 참조) 때문이다. 갱신
 * 전/후 diff 는 **16줄 전부 `#### #N` → `### #N`** 이었고 그 외 단 한 줄도 바뀌지 않았다
 * (본문 텍스트·bullet·`_(없음)_`·키 라벨 전부 동일). 즉 이 파일은 여전히 "구조 규칙이
 * 승인된 범위 밖으로 새지 않았다"는 증거이며, 다음 라운드부터는 다시 손대지 않는다.
 */
export const MARKDOWN_GOLDEN: Record<string, string> = {
  meeting: "- **Summary**: 8월 4주차 제품 주간회의로, 결제 모듈 PG사 심사 지연에 따라 출시일을 9월 5일에서 9월 12일로 연기하기로 확정했다. 베타 피드백의 로그인 오류 3건은 박대리가 금요일까지 수정하고, 김팀장은 마케팅팀에 일정 변경을 공유하기로 했다. 다크모드 요청은 다음 분기 백로그로 이관했다. 회의 목적인 출시 일정 확정은 달성되었다.\n\n## Participants\n\n- 김팀장\n- 박대리\n\n## Agenda\n\n- 결제 모듈 진행 상황\n- 출시 일정 확정\n- 베타 피드백 처리\n\n## Decisions\n\n- 출시일을 9월 12일로 일주일 연기\n- 다크모드 요청은 다음 분기 백로그로 이관\n\n## Action Items\n\n### #1\n\n- **Task**: 로그인 오류 3건 수정\n\n- **Assignee**: 박대리\n\n- **Due Date**: 금요일까지\n\n### #2\n\n- **Task**: 마케팅팀에 일정 변경 공유\n\n- **Assignee**: 김팀장\n\n- **Due Date**: _(없음)_\n\n## Key Points\n\n- PG사 심사가 일주일 지연됨\n- 베타 피드백으로 로그인 오류 3건 제보\n\n## Open Issues\n\n- 다크모드 지원 여부 — 다음 분기 재검토",
  lecture: "- **Summary**: 타입스크립트 제네릭의 개념과 필요성을 다룬 강의다. 제네릭을 타입을 매개변수처럼 받는 문법으로 정의하고, identity 함수 예시로 동작을 보인 뒤 any와의 차이를 설명했다. extends를 이용한 제네릭 제약까지 다루고, 다음 시간 주제로 제네릭 유틸리티 타입을 예고했다.\n\n## Key Concepts\n\n### #1\n\n- **Term**: 제네릭\n\n- **Definition**: 타입을 매개변수처럼 받아서 재사용 가능한 컴포넌트를 만드는 문법\n\n### #2\n\n- **Term**: 제네릭 제약\n\n- **Definition**: extends 키워드로 받을 수 있는 타입의 조건을 거는 것 (예: length 속성이 있는 타입만 허용)\n\n## Outline\n\n### #1\n\n- **Heading**: 제네릭의 정의\n\n#### Points\n\n- 타입을 매개변수처럼 받는 문법\n- 재사용 가능한 컴포넌트 작성이 목적\n\n### #2\n\n- **Heading**: any와의 차이\n\n#### Points\n\n- any는 타입 정보를 잃어버림\n- 제네릭은 타입 정보를 유지함\n\n### #3\n\n- **Heading**: 제네릭 제약\n\n#### Points\n\n- extends 키워드 사용\n- T extends { length: number }로 length 속성이 있는 타입만 허용\n\n## Examples\n\n- function identity<T>(arg: T): T — 넣은 타입이 그대로 반환 타입이 되는 예시\n\n## Review Questions\n\n- 제네릭이 any와 다른 핵심 차이는 무엇인가?\n- 제네릭에 제약을 걸 때 사용하는 키워드는 무엇인가?\n- identity 함수에 문자열을 넣으면 반환 타입은 무엇이 되는가?\n\n## References\n\n_(없음)_",
  interview: "- **Summary**: 신규 사용자 온보딩 경험에 대한 1:1 인터뷰다. 첫 실행 화면에서 무엇을 해야 할지 몰랐다는 지적이 반복됐다.\n\n- **Interviewee**: _(없음)_\n\n## Qa Pairs\n\n### #1\n\n- **Question**: 첫 실행에서 가장 먼저 한 일은?\n\n- **Answer**: 화면을 한참 보다가 상단 버튼을 눌렀다.\n\n### #2\n\n- **Question**: 가장 불편했던 점은?\n\n- **Answer**: 녹음 파일을 어디에 올려야 하는지 안내가 없었다.\n\n## Key Quotes\n\n### #1\n\n- **Quote**: 뭘 눌러야 하는지 모르겠더라고요.\n\n- **Speaker**: SPEAKER_01\n\n## Insights\n\n- 첫 화면에 행동 유도가 없다\n- 업로드 진입점이 눈에 띄지 않는다\n\n## Follow Ups\n\n_(없음)_",
  call: "- **Summary**: 수리 예약 일정을 조정하는 통화였다. 금요일 오후 2시로 확정했다.\n\n- **Counterpart**: 가전 서비스센터\n\n- **Call Purpose**: _(없음)_\n\n## Requests\n\n- 방문 시간을 오후로 조정해 달라\n\n## Commitments\n\n### #1\n\n- **Who**: 서비스센터\n\n- **What**: 기사 방문\n\n- **When**: 금요일 14:00\n\n## Important Info\n\n- 접수번호 A-20260920-17\n- 방문비 15,000원\n\n## Next Steps\n\n_(없음)_",
  personal: "- **Summary**: 출근길에 어제 회의 피드백을 돌아보며 오늘 할 일과 문서화 개선 아이디어를 정리한 메모다.\n\n## Thoughts\n\n- 문서화가 부족하다는 회의 피드백이 타당하다고 인정함\n\n## Todos\n\n### #1\n\n- **Task**: API 문서 초안 작성\n\n- **Priority**: HIGH\n\n### #2\n\n- **Task**: 미용실 예약\n\n- **Priority**: LOW\n\n## Ideas\n\n- 팀 위키에 주간 결정사항 로그 페이지 만들기\n\n- **Mood**: 피드백에 대한 부담이 있지만 개선 의지가 있는 상태",
  brainstorm: "- **Summary**: 전사 결과를 더 잘 읽히게 만들 방법을 발산했다. 문서형 뷰와 요약 카드가 유력하게 꼽혔다.\n\n## Ideas\n\n### #1\n\n- **Idea**: 분석 결과를 문서 형태로 렌더한다\n\n- **Detail**: JSON 대신 제목·글머리표로 그린다\n\n- **Proposed By**: _(없음)_\n\n### #2\n\n- **Idea**: 한 줄 요약 카드를 상단에 고정한다\n\n- **Detail**: _(없음)_\n\n- **Proposed By**: SPEAKER_00\n\n## Themes\n\n- 가독성\n- 정보 위계\n\n## Top Picks\n\n### #1\n\n- **Idea**: 분석 결과를 문서 형태로 렌더한다\n\n- **Reason**: 모든 템플릿에 공통으로 적용된다\n\n## Open Questions\n\n- 긴 인용문은 접어야 하는가?\n\n## Next Actions\n\n- 프로토타입 한 화면 만들기",
  edgeEmpty: "## Empty Array\n\n_(없음)_\n\n## Empty Object\n\n_(없음)_\n\n- **Null Value**: _(없음)_\n\n- **Empty String**: _(없음)_\n\n- **Bool True**: 예\n\n- **Bool False**: 아니오\n\n- **Zero**: 0",
  edgeDeep: "## L1\n\n### L2\n\n#### L3\n\n##### L4\n\n###### L5\n\n###### L6\n\n###### L7\n\n- **L8**: 바닥",
  edgeMarkup: "- **Summary**: <img src=x onerror=\"alert(1)\">\n\n## Notes\n\n- **굵게**\n- # 제목처럼 보이는 값\n- [링크](javascript:alert(1))",
}
