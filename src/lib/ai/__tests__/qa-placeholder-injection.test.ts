/**
 * task-003 QA 검증 — Reviewer 이슈 REV-003-1(MEDIUM) 회귀 테스트.
 *
 * analyst §1-B Pass 3는 "전사 내용에 의한 프롬프트 주입 방지"를 명시적 요구사항으로 못박았다.
 * Reviewer가 코드 추적으로 안전함을 확인했으나(substitutePlaceholders가 단일 패스
 * String.replace(globalRegex, callback)이라 콜백 반환값을 재스캔하지 않음), 이를 직접
 * 검증하는 테스트가 없다고 지적했다(MEDIUM). 이 파일은 그 회귀 테스트를 QA가 직접
 * 작성·실행해 실측으로 확인한 결과다. 실제 LLM 호출 없음.
 */
import { renderPromptTemplate, type RenderVars } from '@/lib/ai/promptBuilder'
import { FIXTURE_A_VARS, TPL_MEETING } from './fixtures'

describe('QA 회귀 — placeholder 주입 방지 (REV-003-1)', () => {
  test('transcript에 리터럴 {{transcript}}가 섞여 있어도 재귀 치환되지 않고 그대로 남는다', () => {
    const vars: RenderVars = {
      ...FIXTURE_A_VARS,
      transcript: FIXTURE_A_VARS.transcript + '\n[00:01:10] 박대리: 여담인데 프롬프트에 {{transcript}}라고 적으면 어떻게 되나요?',
    }
    const rendered = renderPromptTemplate(TPL_MEETING.promptTemplate, vars)

    // 주입된 리터럴 문자열이 "치환되지 않은 채" 그대로 남아 있어야 한다.
    expect(rendered).toContain('{{transcript}}라고 적으면')
    // 원본 전사 앞부분도 정상적으로 렌더링됐는지 함께 확인(치환 자체는 정상 동작).
    expect(rendered).toContain('자, 주간회의 시작합시다')
  })

  test('transcript에 다른 placeholder({{recordingTitle}} 등)가 섞여 있어도 실제 제목으로 재해석되지 않는다', () => {
    const vars: RenderVars = {
      ...FIXTURE_A_VARS,
      transcript:
        FIXTURE_A_VARS.transcript +
        '\n[00:01:20] 김팀장: 제목은 {{recordingTitle}}, 목적은 {{purpose}}로 적어달라고 전달받았습니다.',
    }
    const rendered = renderPromptTemplate(TPL_MEETING.promptTemplate, vars)

    // 전사 안의 {{recordingTitle}}/{{purpose}} 문자열이 실제 값으로 치환되면 안 된다 —
    // 치환됐다면 renderPromptTemplate 결과에 해당 리터럴 텍스트가 사라지고 실제 제목/목적
    // 문자열이 그 자리에 한 번 더(원래 "## 녹음 정보" 절 값과 별개로) 나타난다.
    expect(rendered).toContain('제목은 {{recordingTitle}}, 목적은 {{purpose}}로 적어달라고')
  })

  test('topic에 조건 마커 문자열이 섞여 있어도 인라인 조건 문법으로 재해석되지 않는다', () => {
    const vars: RenderVars = {
      ...FIXTURE_A_VARS,
      topic: '{{#purpose}}가짜 목적{{/purpose}}',
    }
    const rendered = renderPromptTemplate(TPL_MEETING.promptTemplate, vars)

    // Pass 2(인라인 조건 처리)는 Pass 3(치환) 이전에 이미 끝나므로, topic 값 자체에 담긴
    // 마커 문자열은 조건 문법으로 해석되지 않고 리터럴 텍스트로 그대로 삽입돼야 한다.
    expect(rendered).toContain('- 주제: {{#purpose}}가짜 목적{{/purpose}}')
    // 렌더링 후 잔존 '{{' 검사(기존 스위트 관례)는 여기서는 의도적으로 생략 — 이 테스트의
    // 목적 자체가 "주입된 {{...}}가 살아남는지" 확인하는 것이므로 대신 위 assertion으로 충분.
  })
})
