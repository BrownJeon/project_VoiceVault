/**
 * task-003 analyst §5 "테스트 데이터셋"을 그대로 옮긴 mock 픽스처. 실제 LLM 호출 없이
 * `promptBuilder.ts`/`schemaValidate.ts` 단위테스트가 이 데이터를 소스 오브 트루스로
 * 참조한다(Phase 1 `alignSpeakers.test.ts`와 동일 원칙).
 */
import { SYSTEM_TEMPLATES } from '../systemTemplates'
import type { RenderVars } from '../promptBuilder'

export const TPL_MEETING = SYSTEM_TEMPLATES.find((t) => t.id === 'tpl-meeting')!
export const TPL_LECTURE = SYSTEM_TEMPLATES.find((t) => t.id === 'tpl-lecture')!
export const TPL_PERSONAL = SYSTEM_TEMPLATES.find((t) => t.id === 'tpl-personal')!

// ── Fixture A — 회의(2인, 부가정보 3종 전부 입력, tpl-meeting) ─────────────────

export const FIXTURE_A_VARS: RenderVars = {
  recordingTitle: '주간 제품 회의',
  recordedAt: '2026-08-25 10:00',
  speakerList: '김팀장(SPEAKER_00), 박대리(SPEAKER_01)',
  topic: '8월 4주차 제품 주간회의',
  purpose: '출시 일정 확정',
  issues: '결제 모듈 지연, 베타 피드백',
  transcript: `[00:00:02] 김팀장: 자, 주간회의 시작합시다. 오늘은 출시 일정을 확정해야 합니다.
[00:00:09] 박대리: 네. 먼저 결제 모듈 진행 상황부터 말씀드리면, PG사 심사가 일주일 지연됐습니다.
[00:00:18] 김팀장: 그러면 9월 5일 출시는 어렵겠네요. 9월 12일로 일주일 미루는 걸로 합시다.
[00:00:27] 박대리: 알겠습니다. 베타 피드백 중에 로그인 오류 제보가 세 건 있었는데, 이건 이번 주에 제가 수정하겠습니다.
[00:00:38] 김팀장: 좋아요. 그럼 수정 완료는 금요일까지로 하고, 저는 마케팅팀에 일정 변경을 공유하겠습니다.
[00:00:47] 박대리: 다크모드 요청도 몇 건 있었는데 이건 출시 후에 검토하는 게 좋겠습니다.
[00:00:54] 김팀장: 동의합니다. 그건 다음 분기 백로그로 넘기죠. 오늘 결정된 건 이걸로 정리합시다.`,
}

const A_VALID_OBJ = {
  summary:
    '8월 4주차 제품 주간회의로, 결제 모듈 PG사 심사 지연에 따라 출시일을 9월 5일에서 9월 12일로 연기하기로 확정했다. 베타 피드백의 로그인 오류 3건은 박대리가 금요일까지 수정하고, 김팀장은 마케팅팀에 일정 변경을 공유하기로 했다. 다크모드 요청은 다음 분기 백로그로 이관했다. 회의 목적인 출시 일정 확정은 달성되었다.',
  participants: ['김팀장', '박대리'],
  agenda: ['결제 모듈 진행 상황', '출시 일정 확정', '베타 피드백 처리'],
  decisions: ['출시일을 9월 12일로 일주일 연기', '다크모드 요청은 다음 분기 백로그로 이관'],
  actionItems: [
    { task: '로그인 오류 3건 수정', assignee: '박대리', dueDate: '금요일까지' },
    { task: '마케팅팀에 일정 변경 공유', assignee: '김팀장', dueDate: null },
  ],
  keyPoints: ['PG사 심사가 일주일 지연됨', '베타 피드백으로 로그인 오류 3건 제보'],
  openIssues: ['다크모드 지원 여부 — 다음 분기 재검토'],
}

export const A_VALID = JSON.stringify(A_VALID_OBJ)

export const A_FENCED = `다음은 요청하신 회의록입니다:

\`\`\`json
${JSON.stringify(A_VALID_OBJ, null, 2)}
\`\`\`

도움이 되었기를 바랍니다!`

export const A_VIOLATION = JSON.stringify({
  summary: '출시 일정을 논의했다.',
  participants: ['김팀장', '박대리'],
  agenda: [],
  decisions: '출시일을 9월 12일로 연기',
  keyPoints: [],
  openIssues: [],
  notes: '회의가 짧았음',
})

export const A_VIOLATION_EXPECTED = new Set([
  "(루트): 필수 필드 'actionItems' 누락",
  "(루트): 허용되지 않은 필드 'notes' 포함",
  '/decisions: 타입 오류 — array이어야 함(현재 string)',
])

export const A_PARSEFAIL =
  '전사 내용을 분석한 결과를 말씀드리겠습니다. 회의에서는 출시 일정이 연기되었고 담당자별 할 일이 정해졌습니다.'

// ── Fixture B — 강의(1인, 부가정보 topic만, tpl-lecture) ───────────────────────

export const FIXTURE_B_VARS: RenderVars = {
  recordingTitle: '타입스크립트 기초 3강',
  recordedAt: '2026-08-25 14:00',
  speakerList: '강사(SPEAKER_00)',
  topic: '제네릭',
  purpose: '',
  issues: '',
  transcript: `[00:00:01] 강사: 오늘은 타입스크립트의 제네릭을 배워보겠습니다. 제네릭은 타입을 매개변수처럼 받아서 재사용 가능한 컴포넌트를 만드는 문법입니다.
[00:00:14] 강사: 예를 들어 function identity<T>(arg: T): T 이렇게 쓰면, 문자열을 넣으면 문자열이, 숫자를 넣으면 숫자가 그대로 반환 타입이 됩니다.
[00:00:29] 강사: any를 쓰면 되지 않냐고 물을 수 있는데, any는 타입 정보를 잃어버리지만 제네릭은 타입 정보를 유지한다는 게 핵심 차이입니다.
[00:00:43] 강사: 제네릭에 제약을 걸 수도 있습니다. extends 키워드로 T extends { length: number } 라고 쓰면 length 속성이 있는 타입만 받습니다.
[00:00:58] 강사: 정리하면, 제네릭은 타입 안전성과 재사용성을 동시에 잡는 도구입니다. 다음 시간에는 제네릭 유틸리티 타입을 다루겠습니다.`,
}

export const B_VALID = JSON.stringify({
  summary:
    '타입스크립트 제네릭의 개념과 필요성을 다룬 강의다. 제네릭을 타입을 매개변수처럼 받는 문법으로 정의하고, identity 함수 예시로 동작을 보인 뒤 any와의 차이를 설명했다. extends를 이용한 제네릭 제약까지 다루고, 다음 시간 주제로 제네릭 유틸리티 타입을 예고했다.',
  keyConcepts: [
    { term: '제네릭', definition: '타입을 매개변수처럼 받아서 재사용 가능한 컴포넌트를 만드는 문법' },
    { term: '제네릭 제약', definition: 'extends 키워드로 받을 수 있는 타입의 조건을 거는 것 (예: length 속성이 있는 타입만 허용)' },
  ],
  outline: [
    { heading: '제네릭의 정의', points: ['타입을 매개변수처럼 받는 문법', '재사용 가능한 컴포넌트 작성이 목적'] },
    { heading: 'any와의 차이', points: ['any는 타입 정보를 잃어버림', '제네릭은 타입 정보를 유지함'] },
    { heading: '제네릭 제약', points: ['extends 키워드 사용', 'T extends { length: number }로 length 속성이 있는 타입만 허용'] },
  ],
  examples: ['function identity<T>(arg: T): T — 넣은 타입이 그대로 반환 타입이 되는 예시'],
  reviewQuestions: [
    '제네릭이 any와 다른 핵심 차이는 무엇인가?',
    '제네릭에 제약을 걸 때 사용하는 키워드는 무엇인가?',
    'identity 함수에 문자열을 넣으면 반환 타입은 무엇이 되는가?',
  ],
  references: [],
})

// ── Fixture C — 개인메모(1인, 부가정보 없음, tpl-personal) ─────────────────────

export const FIXTURE_C_VARS: RenderVars = {
  recordingTitle: '출근길 메모',
  recordedAt: '2026-08-25 08:40',
  speakerList: '나(SPEAKER_00)',
  topic: '',
  purpose: '',
  issues: '',
  transcript: `[00:00:02] 나: 출근하면서 생각난 것들 정리. 어제 회의에서 받은 피드백이 계속 마음에 걸리는데, 문서화가 부족하다는 지적은 맞는 말인 것 같다.
[00:00:15] 나: 오늘 꼭 해야 할 일. 첫째, API 문서 초안 작성. 이게 제일 급하다. 둘째, 미용실 예약. 이번 주 안에만 하면 된다.
[00:00:28] 나: 아 그리고 아이디어 하나. 팀 위키에 주간 결정사항 로그 페이지를 만들면 문서화 문제가 자연스럽게 해결될 것 같다.`,
}

export const C_VALID = JSON.stringify({
  summary: '출근길에 어제 회의 피드백을 돌아보며 오늘 할 일과 문서화 개선 아이디어를 정리한 메모다.',
  thoughts: ['문서화가 부족하다는 회의 피드백이 타당하다고 인정함'],
  todos: [
    { task: 'API 문서 초안 작성', priority: 'HIGH' },
    { task: '미용실 예약', priority: 'LOW' },
  ],
  ideas: ['팀 위키에 주간 결정사항 로그 페이지 만들기'],
  mood: '피드백에 대한 부담이 있지만 개선 의지가 있는 상태',
})

export const C_VIOLATION = JSON.stringify({
  summary: null,
  thoughts: [],
  todos: [{ task: 'API 문서 초안 작성', priority: 'URGENT' }],
  ideas: [],
  mood: null,
})

export const C_VIOLATION_EXPECTED = new Set([
  '/summary: 타입 오류 — string이어야 함(현재 null)',
  '/todos/0/priority: 허용값 [HIGH|MEDIUM|LOW] 중 하나여야 함(현재 "URGENT")',
])

export const C_PLACEHOLDER = JSON.stringify({
  summary: '<메모 전체 요약 (1~3문장)>',
  thoughts: ['문서화가 부족하다는 회의 피드백이 타당하다고 인정함'],
  todos: [
    { task: 'API 문서 초안 작성', priority: 'HIGH' },
    { task: '미용실 예약', priority: 'LOW' },
  ],
  ideas: ['팀 위키에 주간 결정사항 로그 페이지 만들기'],
  mood: '피드백에 대한 부담이 있지만 개선 의지가 있는 상태',
})

export const C_PLACEHOLDER_EXPECTED = new Set(['/summary: 자리표시자 <...>가 교체되지 않음 — 실제 내용으로 작성하라'])

// ── Fixture R — 자동 추천(Fixture B 입력 재사용) ────────────────────────────────

export const RECOMMEND_CANDIDATE_IDS = SYSTEM_TEMPLATES.map((t) => t.id)

export const R_VALID = JSON.stringify({
  recommendations: [
    { templateId: 'tpl-lecture', reason: '단일 화자가 개념 정의와 예시 중심으로 설명을 이어가는 전형적인 강의 형식이다.' },
    { templateId: 'tpl-personal', reason: '혼자 말하는 녹음이라는 점에서 차선으로 개인메모 정리도 가능하나 확신은 낮다.' },
  ],
})

export const R_DUPLICATE = JSON.stringify({
  recommendations: [
    { templateId: 'tpl-lecture', reason: 'A' },
    { templateId: 'tpl-lecture', reason: 'B' },
  ],
})

export const R_DUPLICATE_EXPECTED = new Set([
  '/recommendations: templateId 두 항목이 동일함 — 서로 다른 템플릿 2개를 골라야 함',
])

export const R_BADID = JSON.stringify({
  recommendations: [
    { templateId: 'tpl-unknown', reason: 'A' },
    { templateId: 'tpl-personal', reason: 'B' },
  ],
})

export const R_BADID_EXPECTED = new Set([
  '/recommendations/0/templateId: 허용값 [tpl-meeting|tpl-lecture|tpl-interview|tpl-call|tpl-personal|tpl-brainstorm] 중 하나여야 함(현재 "tpl-unknown")',
])
