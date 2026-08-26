/**
 * 시스템 기본 템플릿 6종 — task-003 analyst §1-D 산출물을 그대로 코드 상수로 옮긴 것.
 * `prisma/seed.ts`(DB 시딩)와 `src/lib/ai/__tests__/fixtures.ts`(단위테스트)가 동일하게
 * 이 배열을 소스 오브 트루스로 참조한다 — 프롬프트 본문을 두 곳에 중복 기재하지 않기 위함.
 *
 * id는 고정값(멱등 upsert 키), category는 소문자 고정(Phase 4 Obsidian 태그 `template/<category>`에
 * 그대로 쓰인다 — analyst §1-D 주석).
 */
import type { JsonSchemaNode } from './promptBuilder'

export interface SystemTemplateDef {
  id: string
  name: string
  category: string
  description: string
  promptTemplate: string
  outputSchema: JsonSchemaNode
}

export const SYSTEM_TEMPLATES: SystemTemplateDef[] = [
  {
    id: 'tpl-meeting',
    name: '회의록',
    category: 'meeting',
    description: '여러 사람이 안건을 논의하고 결정·할 일을 정하는 회의 녹음',
    promptTemplate: `당신은 꼼꼼한 회의록 작성 전문가다. 아래 전사 내용을 분석해 회의록을 구조화하라.

## 녹음 정보
- 제목: {{recordingTitle}}
- 녹음 일시: {{recordedAt}}
- 화자: {{speakerList}}

{{#background}}
## 배경 정보 (사용자 입력 — 아래 항목을 분석의 기준 맥락으로 삼아라)
{{#topic}}- 주제: {{topic}}{{/topic}}
{{#purpose}}- 목적: {{purpose}}{{/purpose}}
{{#issues}}- 사전 이슈/키워드: {{issues}}{{/issues}}
{{/background}}

## 전사 내용
{{transcript}}

## 분석 지시
- summary는 회의 전체 흐름을 3~5문장으로 요약하라.
- decisions에는 회의에서 실제로 확정된 결정만 담아라. 논의만 되고 결정되지 않은 것은 openIssues로 보내라.
- actionItems의 assignee는 전사에서 화자 이름·직함으로 확인될 때만 적고, 불명확하면 null로 두어라. dueDate는 언급된 기한을 "금요일까지"처럼 전사 표현 그대로 적고 없으면 null.
{{#purpose}}- 회의 목적("{{purpose}}")이 달성됐는지 summary 마지막 문장에서 언급하라.{{/purpose}}
{{#issues}}- 사전 이슈/키워드 각각이 회의에서 다뤄졌는지 확인하고, 다뤄지지 않았거나 미해결로 남은 항목은 openIssues에 포함하라.{{/issues}}
- 전사에 근거가 없는 내용은 절대 만들어내지 마라.`,
    outputSchema: {
      type: 'object',
      properties: {
        summary: { type: 'string', minLength: 1, description: '회의 전체 요약 (3~5문장)' },
        participants: { type: 'array', items: { type: 'string' }, description: '회의 참석자 이름 또는 화자 라벨' },
        agenda: { type: 'array', items: { type: 'string' }, description: '논의된 안건 목록 (한 줄씩)' },
        decisions: { type: 'array', items: { type: 'string' }, description: '회의에서 확정된 결정 사항' },
        actionItems: {
          type: 'array',
          description: '실행 항목(할 일)',
          items: {
            type: 'object',
            properties: {
              task: { type: 'string', description: '해야 할 일' },
              assignee: { type: ['string', 'null'], description: '담당자 — 전사에서 확인 안 되면 null' },
              dueDate: { type: ['string', 'null'], description: '기한 — 전사 표현 그대로, 없으면 null' },
            },
            required: ['task', 'assignee', 'dueDate'],
            additionalProperties: false,
          },
        },
        keyPoints: { type: 'array', items: { type: 'string' }, description: '결정 외에 기억할 핵심 논의 내용' },
        openIssues: { type: 'array', items: { type: 'string' }, description: '미해결·후속 논의가 필요한 항목' },
      },
      required: ['summary', 'participants', 'agenda', 'decisions', 'actionItems', 'keyPoints', 'openIssues'],
      additionalProperties: false,
    },
  },
  {
    id: 'tpl-lecture',
    name: '강의노트',
    category: 'lecture',
    description: '한 사람이 지식·개념을 설명하는 강의·세미나·교육 녹음',
    promptTemplate: `당신은 학습 노트 정리 전문가다. 아래 강의 전사 내용을 복습하기 좋은 구조화 노트로 정리하라.

## 녹음 정보
- 제목: {{recordingTitle}}
- 녹음 일시: {{recordedAt}}
- 화자: {{speakerList}}

{{#background}}
## 배경 정보 (사용자 입력 — 아래 항목을 분석의 기준 맥락으로 삼아라)
{{#topic}}- 주제: {{topic}}{{/topic}}
{{#purpose}}- 수강 목적: {{purpose}}{{/purpose}}
{{#issues}}- 관심 이슈/키워드: {{issues}}{{/issues}}
{{/background}}

## 전사 내용
{{transcript}}

## 분석 지시
- summary는 강의 전체를 3~5문장으로 요약하라.
- keyConcepts에는 강의에서 정의되거나 설명된 용어·개념을 강사의 설명에 근거해 정리하라.
- outline은 강의 흐름을 주제 단위로 나누고 각 주제의 세부 내용을 points에 담아라.
- reviewQuestions는 이 강의 내용을 스스로 점검할 수 있는 질문 3~5개를 만들어라(강의에 나온 내용만 근거로).
{{#purpose}}- 수강 목적("{{purpose}}")과 직접 관련된 내용을 keyConcepts와 summary에서 우선적으로 다뤄라.{{/purpose}}
- references에는 강의에서 언급된 책·자료·링크만 담고, 없으면 빈 배열로 두어라.`,
    outputSchema: {
      type: 'object',
      properties: {
        summary: { type: 'string', minLength: 1, description: '강의 전체 요약 (3~5문장)' },
        keyConcepts: {
          type: 'array',
          description: '핵심 개념·용어 정리',
          items: {
            type: 'object',
            properties: {
              term: { type: 'string', description: '용어·개념 이름' },
              definition: { type: 'string', description: '강의에서 설명된 정의·의미' },
            },
            required: ['term', 'definition'],
            additionalProperties: false,
          },
        },
        outline: {
          type: 'array',
          description: '강의 흐름 개요 (주제 단위)',
          items: {
            type: 'object',
            properties: {
              heading: { type: 'string', description: '주제 제목' },
              points: { type: 'array', items: { type: 'string' }, description: '해당 주제의 세부 내용' },
            },
            required: ['heading', 'points'],
            additionalProperties: false,
          },
        },
        examples: { type: 'array', items: { type: 'string' }, description: '강의에서 든 예시' },
        reviewQuestions: { type: 'array', items: { type: 'string' }, description: '복습용 자기 점검 질문 (3~5개)' },
        references: { type: 'array', items: { type: 'string' }, description: '언급된 책·자료·링크' },
      },
      required: ['summary', 'keyConcepts', 'outline', 'examples', 'reviewQuestions', 'references'],
      additionalProperties: false,
    },
  },
  {
    id: 'tpl-interview',
    name: '인터뷰정리',
    category: 'interview',
    description: '질문자와 답변자가 뚜렷한 인터뷰·상담 녹음',
    promptTemplate: `당신은 인터뷰 내용을 정리하는 전문 에디터다. 아래 인터뷰 전사를 구조화하라.

## 녹음 정보
- 제목: {{recordingTitle}}
- 녹음 일시: {{recordedAt}}
- 화자: {{speakerList}}

{{#background}}
## 배경 정보 (사용자 입력 — 아래 항목을 분석의 기준 맥락으로 삼아라)
{{#topic}}- 주제: {{topic}}{{/topic}}
{{#purpose}}- 인터뷰 목적: {{purpose}}{{/purpose}}
{{#issues}}- 사전 이슈/키워드: {{issues}}{{/issues}}
{{/background}}

## 전사 내용
{{transcript}}

## 분석 지시
- 화자 목록과 발언 패턴으로 질문자와 답변자를 구분하고, 답변자를 interviewee에 적어라(구분이 안 되면 null).
- qaPairs는 실제 질문-답변 흐름을 따라 질문 요지와 답변 요약으로 정리하라. 잡담·진행 멘트는 제외한다.
- keyQuotes의 quote는 전사 문장을 그대로 인용하라(요약·의역 금지).
{{#purpose}}- 인터뷰 목적("{{purpose}}")에 대한 답이 되는 내용을 insights에서 우선 정리하라.{{/purpose}}
{{#issues}}- 사전 이슈/키워드 중 인터뷰에서 답을 얻지 못한 항목은 followUps에 포함하라.{{/issues}}`,
    outputSchema: {
      type: 'object',
      properties: {
        summary: { type: 'string', minLength: 1, description: '인터뷰 전체 요약 (3~5문장)' },
        interviewee: { type: ['string', 'null'], description: '인터뷰 대상(답변자) — 특정 안 되면 null' },
        qaPairs: {
          type: 'array',
          description: '질문-답변 쌍',
          items: {
            type: 'object',
            properties: {
              question: { type: 'string', description: '질문 요지' },
              answer: { type: 'string', description: '답변 요약' },
            },
            required: ['question', 'answer'],
            additionalProperties: false,
          },
        },
        keyQuotes: {
          type: 'array',
          description: '인상적인 발언 인용',
          items: {
            type: 'object',
            properties: {
              quote: { type: 'string', description: '발언 원문 (전사 그대로)' },
              speaker: { type: 'string', description: '발언한 화자' },
            },
            required: ['quote', 'speaker'],
            additionalProperties: false,
          },
        },
        insights: { type: 'array', items: { type: 'string' }, description: '인터뷰에서 얻은 핵심 통찰' },
        followUps: { type: 'array', items: { type: 'string' }, description: '후속 질문·확인이 필요한 것' },
      },
      required: ['summary', 'interviewee', 'qaPairs', 'keyQuotes', 'insights', 'followUps'],
      additionalProperties: false,
    },
  },
  {
    id: 'tpl-call',
    name: '통화메모',
    category: 'call',
    description: '짧은 전화 통화 — 요청·약속·전달사항 위주',
    promptTemplate: `당신은 통화 내용을 놓치는 것 없이 메모로 남기는 비서다. 아래 통화 전사를 정리하라.

## 녹음 정보
- 제목: {{recordingTitle}}
- 녹음 일시: {{recordedAt}}
- 화자: {{speakerList}}

{{#background}}
## 배경 정보 (사용자 입력 — 아래 항목을 분석의 기준 맥락으로 삼아라)
{{#topic}}- 주제: {{topic}}{{/topic}}
{{#purpose}}- 통화 목적: {{purpose}}{{/purpose}}
{{#issues}}- 사전 이슈/키워드: {{issues}}{{/issues}}
{{/background}}

## 전사 내용
{{transcript}}

## 분석 지시
- summary는 2~3문장으로 짧게 정리하라.
- counterpart에는 통화 상대를 적어라(이름·소속이 전사에서 확인될 때만, 아니면 null).
- importantInfo에는 날짜·시간·금액·주소·연락처·예약번호 등 숫자·고유 정보를 빠짐없이 옮겨라. 전사 표현 그대로 적는다.
- commitments에는 누가 무엇을 언제까지 하기로 했는지 약속만 담아라. requests는 요청 단계에 머문 것이다.
{{#purpose}}- 통화 목적("{{purpose}}")이 달성됐는지 summary에서 언급하라.{{/purpose}}`,
    outputSchema: {
      type: 'object',
      properties: {
        summary: { type: 'string', minLength: 1, description: '통화 내용 요약 (2~3문장)' },
        counterpart: { type: ['string', 'null'], description: '통화 상대 — 특정 안 되면 null' },
        callPurpose: { type: ['string', 'null'], description: '통화 목적 한 줄 — 파악 안 되면 null' },
        requests: { type: 'array', items: { type: 'string' }, description: '요청받거나 요청한 사항' },
        commitments: {
          type: 'array',
          description: '통화에서 약속된 것',
          items: {
            type: 'object',
            properties: {
              who: { type: 'string', description: '약속한 사람' },
              what: { type: 'string', description: '약속 내용' },
              when: { type: ['string', 'null'], description: '약속 시점 — 전사 표현 그대로, 없으면 null' },
            },
            required: ['who', 'what', 'when'],
            additionalProperties: false,
          },
        },
        importantInfo: { type: 'array', items: { type: 'string' }, description: '날짜·금액·주소·연락처 등 놓치면 안 되는 정보' },
        nextSteps: { type: 'array', items: { type: 'string' }, description: '통화 후 해야 할 일' },
      },
      required: ['summary', 'counterpart', 'callPurpose', 'requests', 'commitments', 'importantInfo', 'nextSteps'],
      additionalProperties: false,
    },
  },
  {
    id: 'tpl-personal',
    name: '개인메모',
    category: 'personal',
    description: '혼자 말하며 남긴 생각·할 일·아이디어 메모',
    promptTemplate: `당신은 개인 음성 메모를 정리하는 조수다. 아래 혼잣말 전사를 정돈된 메모로 구조화하라.

## 녹음 정보
- 제목: {{recordingTitle}}
- 녹음 일시: {{recordedAt}}
- 화자: {{speakerList}}

{{#background}}
## 배경 정보 (사용자 입력 — 아래 항목을 분석의 기준 맥락으로 삼아라)
{{#topic}}- 주제: {{topic}}{{/topic}}
{{#purpose}}- 목적: {{purpose}}{{/purpose}}
{{#issues}}- 관련 이슈/키워드: {{issues}}{{/issues}}
{{/background}}

## 전사 내용
{{transcript}}

## 분석 지시
- summary는 1~3문장으로 정리하라.
- todos에는 화자가 하겠다고 말한 일만 담아라. priority는 화자의 어조·표현("제일 급하다", "이번 주 안에만" 등)에서 추정하되, 단서가 없으면 MEDIUM으로 두어라.
- thoughts(생각·고민)와 ideas(새로 떠올린 아이디어)를 구분하라.
- mood는 전사에서 감정·상태가 뚜렷하게 드러날 때만 한 줄로 적고, 아니면 null로 두어라.`,
    outputSchema: {
      type: 'object',
      properties: {
        summary: { type: 'string', minLength: 1, description: '메모 전체 요약 (1~3문장)' },
        thoughts: { type: 'array', items: { type: 'string' }, description: '핵심 생각·고민' },
        todos: {
          type: 'array',
          description: '언급된 할 일',
          items: {
            type: 'object',
            properties: {
              task: { type: 'string', description: '할 일 내용' },
              priority: { type: 'string', enum: ['HIGH', 'MEDIUM', 'LOW'], description: '화자의 어조·표현에서 추정한 우선순위' },
            },
            required: ['task', 'priority'],
            additionalProperties: false,
          },
        },
        ideas: { type: 'array', items: { type: 'string' }, description: '떠올린 아이디어' },
        mood: { type: ['string', 'null'], description: '메모에서 드러난 감정·상태 한 줄 — 뚜렷하지 않으면 null' },
      },
      required: ['summary', 'thoughts', 'todos', 'ideas', 'mood'],
      additionalProperties: false,
    },
  },
  {
    id: 'tpl-brainstorm',
    name: '브레인스토밍',
    category: 'brainstorm',
    description: '자유롭게 아이디어를 발산하는 브레인스토밍 세션',
    promptTemplate: `당신은 브레인스토밍 세션의 퍼실리테이터다. 아래 전사에서 나온 아이디어를 하나도 빠뜨리지 말고 구조화하라.

## 녹음 정보
- 제목: {{recordingTitle}}
- 녹음 일시: {{recordedAt}}
- 화자: {{speakerList}}

{{#background}}
## 배경 정보 (사용자 입력 — 아래 항목을 분석의 기준 맥락으로 삼아라)
{{#topic}}- 브레인스토밍 주제: {{topic}}{{/topic}}
{{#purpose}}- 목적: {{purpose}}{{/purpose}}
{{#issues}}- 사전 이슈/키워드: {{issues}}{{/issues}}
{{/background}}

## 전사 내용
{{transcript}}

## 분석 지시
- ideas에는 스쳐 지나간 아이디어까지 전부 담아라. 같은 아이디어의 반복은 하나로 합친다.
- proposedBy는 여러 화자가 있을 때만 채우고, 1인 세션이거나 불명확하면 null로 두어라.
- themes는 아이디어들을 관통하는 공통 주제로 묶어라.
- topPicks는 전사 내 반응·논의 깊이를 근거로 최대 3개만 골라라. 근거 없이 임의로 고르지 마라.
{{#topic}}- 브레인스토밍 주제("{{topic}}")에서 벗어난 아이디어도 버리지 말고 ideas에 포함하되 detail에 주제 밖임을 표시하라.{{/topic}}`,
    outputSchema: {
      type: 'object',
      properties: {
        summary: { type: 'string', minLength: 1, description: '세션 요약 (2~4문장)' },
        ideas: {
          type: 'array',
          description: '나온 아이디어 전부',
          items: {
            type: 'object',
            properties: {
              idea: { type: 'string', description: '아이디어 한 줄' },
              detail: { type: ['string', 'null'], description: '부연 설명 — 없으면 null' },
              proposedBy: { type: ['string', 'null'], description: '제안한 화자 — 1인 세션이거나 불명확하면 null' },
            },
            required: ['idea', 'detail', 'proposedBy'],
            additionalProperties: false,
          },
        },
        themes: { type: 'array', items: { type: 'string' }, description: '아이디어들을 묶는 공통 주제·군집' },
        topPicks: {
          type: 'array',
          maxItems: 3,
          description: '가장 유망한 아이디어 (최대 3개)',
          items: {
            type: 'object',
            properties: {
              idea: { type: 'string', description: '선정된 아이디어' },
              reason: { type: 'string', description: '유망하다고 본 근거 (전사 내 반응·논의 기반)' },
            },
            required: ['idea', 'reason'],
            additionalProperties: false,
          },
        },
        openQuestions: { type: 'array', items: { type: 'string' }, description: '검증·조사가 필요한 질문' },
        nextActions: { type: 'array', items: { type: 'string' }, description: '다음에 할 일' },
      },
      required: ['summary', 'ideas', 'themes', 'topPicks', 'openQuestions', 'nextActions'],
      additionalProperties: false,
    },
  },
]

/** category(영문 고정값) → 한글 표시명. 사용자 정의 템플릿의 임의 category는 매핑이 없어
 *  원문 그대로 폴백한다(자동 추천 templateList·템플릿 목록 UI 공용, analyst §4). */
const CATEGORY_KO: Record<string, string> = Object.fromEntries(SYSTEM_TEMPLATES.map((t) => [t.category, t.name]))

export function categoryLabel(category: string): string {
  return CATEGORY_KO[category] ?? category
}
