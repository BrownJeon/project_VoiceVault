/**
 * task-042 §4-5 — 시스템 템플릿 6종의 `resultJson` 형태 픽스처.
 *
 * 회의록·강의노트·개인메모 3종은 `src/lib/ai/__tests__/fixtures.ts`의 A/B/C를 그대로
 * 재사용한다(같은 데이터를 두 벌 두지 않는다 — 그쪽이 소스 오브 트루스다). 나머지
 * 3종(인터뷰정리·통화메모·브레인스토밍)은 `systemTemplates.ts`의 `outputSchema`를
 * 그대로 따르는 최소 픽스처를 여기에 새로 만든다.
 *
 * **테스트 파일이 아니다**(`*.test.ts`가 아니므로 jest testMatch에 걸리지 않는다) —
 * `analysisDoc.test.ts`와 `AnalysisDocView.test.tsx`가 공유하는 데이터 모듈이다.
 */
import { A_VALID, B_VALID, C_VALID } from '@/lib/ai/__tests__/fixtures'

/** 회의록(tpl-meeting) — 깊이 3, object 배열 `actionItems`(null 허용 필드 포함). */
export const FIX_MEETING: unknown = JSON.parse(A_VALID)

/** 강의노트(tpl-lecture) — **깊이 4**. `outline[].points`가 object 배열 안의 string 배열이다. */
export const FIX_LECTURE: unknown = JSON.parse(B_VALID)

/** 개인메모(tpl-personal) — 깊이 3, enum 필드(`priority`) 포함. */
export const FIX_PERSONAL: unknown = JSON.parse(C_VALID)

/** 인터뷰정리(tpl-interview) — `interviewee`가 null, object 배열 2종. */
export const FIX_INTERVIEW: unknown = {
  summary: '신규 사용자 온보딩 경험에 대한 1:1 인터뷰다. 첫 실행 화면에서 무엇을 해야 할지 몰랐다는 지적이 반복됐다.',
  interviewee: null,
  qaPairs: [
    { question: '첫 실행에서 가장 먼저 한 일은?', answer: '화면을 한참 보다가 상단 버튼을 눌렀다.' },
    { question: '가장 불편했던 점은?', answer: '녹음 파일을 어디에 올려야 하는지 안내가 없었다.' },
  ],
  keyQuotes: [{ quote: '뭘 눌러야 하는지 모르겠더라고요.', speaker: 'SPEAKER_01' }],
  insights: ['첫 화면에 행동 유도가 없다', '업로드 진입점이 눈에 띄지 않는다'],
  followUps: [],
}

/** 통화메모(tpl-call) — null 스칼라 2종(`callPurpose`)과 빈 배열(`nextSteps`)을 동시에 가진다. */
export const FIX_CALL: unknown = {
  summary: '수리 예약 일정을 조정하는 통화였다. 금요일 오후 2시로 확정했다.',
  counterpart: '가전 서비스센터',
  callPurpose: null,
  requests: ['방문 시간을 오후로 조정해 달라'],
  commitments: [{ who: '서비스센터', what: '기사 방문', when: '금요일 14:00' }],
  importantInfo: ['접수번호 A-20260920-17', '방문비 15,000원'],
  nextSteps: [],
}

/** 브레인스토밍(tpl-brainstorm) — object 배열 항목 안에 null 필드가 둘(`detail`·`proposedBy`). */
export const FIX_BRAINSTORM: unknown = {
  summary: '전사 결과를 더 잘 읽히게 만들 방법을 발산했다. 문서형 뷰와 요약 카드가 유력하게 꼽혔다.',
  ideas: [
    { idea: '분석 결과를 문서 형태로 렌더한다', detail: 'JSON 대신 제목·글머리표로 그린다', proposedBy: null },
    { idea: '한 줄 요약 카드를 상단에 고정한다', detail: null, proposedBy: 'SPEAKER_00' },
  ],
  themes: ['가독성', '정보 위계'],
  topPicks: [{ idea: '분석 결과를 문서 형태로 렌더한다', reason: '모든 템플릿에 공통으로 적용된다' }],
  openQuestions: ['긴 인용문은 접어야 하는가?'],
  nextActions: ['프로토타입 한 화면 만들기'],
}

/** 6종 일괄 — 골든 회귀 테스트가 같은 순서·같은 키로 순회한다. */
export const TEMPLATE_FIXTURES: Record<string, unknown> = {
  meeting: FIX_MEETING,
  lecture: FIX_LECTURE,
  interview: FIX_INTERVIEW,
  call: FIX_CALL,
  personal: FIX_PERSONAL,
  brainstorm: FIX_BRAINSTORM,
}

// ── 엣지케이스(§4-5) ──────────────────────────────────────────────────────────

/** 빈 배열/빈 객체/null/boolean이 한 객체에 모두 들어 있는 형태. */
export const FIX_EDGE_EMPTY: unknown = {
  emptyArray: [],
  emptyObject: {},
  nullValue: null,
  emptyString: '',
  boolTrue: true,
  boolFalse: false,
  zero: 0,
}

/** 깊이 8 — `MAX_HEADING_LEVEL = 6` 캡이 걸리는지 확인용. */
export const FIX_EDGE_DEEP: unknown = {
  l1: { l2: { l3: { l4: { l5: { l6: { l7: { l8: '바닥' } } } } } } },
}

/** 값 안에 마크업·마크다운 유사 문자열이 들어 있는 경우(리터럴로 남아야 한다). */
export const FIX_EDGE_MARKUP: unknown = {
  summary: '<img src=x onerror="alert(1)">',
  notes: ['**굵게**', '# 제목처럼 보이는 값', '[링크](javascript:alert(1))'],
}
