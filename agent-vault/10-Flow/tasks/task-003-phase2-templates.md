---
task_id: task-003
title: "Phase 2 — 템플릿 분석 (home-m4-api LLM, 부가정보 반영)"
status: done
roles_involved: [leader, analyst, developer, reviewer, qa]
related_tasks: [task-001-scaffolding, task-002-phase1-upload-transcribe]
tags:
  - type/task
  - domain/template
  - domain/llm
aliases:
  - phase2
  - 템플릿분석
created: 2026-08-26
updated: 2026-08-26
---

## 목표 (Leader 작성)

승인된 설계 계획(`/home/brownjeon/.claude/plans/abundant-exploring-eich.md`, v5)의 Phase 2를 구현한다. [[task-002-phase1-upload-transcribe]](Phase 1)까지 전사+화자분리+ContextForm이 완료돼 있다.

Phase 2 범위: 사전 정의 템플릿(기본 6종)으로 전사 결과를 home-m4-api LLM 분석 → 구조화 JSON 결과. `promptBuilder`/`schemaValidate`, 템플릿 자동 추천, 사용자 정의 템플릿 생성 UI까지 포함.

**환경 제약(참고, 블로킹 아님)**: `.env`의 `DATABASE_URL`이 잘못된 값(로컬 127.0.0.1:3306, NAS 아님)이라 Prisma 런타임 쿼리가 전부 실패하는 상태다(task-002 QA에서 확인). `AI_API_KEY`(home-m4-api)도 비어있다. 이번 Phase도 Phase 0/1과 동일한 원칙 — **코드 구현·mock 기반 단위 검증까지 진행**하고, 실제 DB/LLM 호출 기반 라이브 검증은 자격증명이 준비된 뒤로 이월한다.

### 1. Analyst 담당 (먼저 진행)

계획서 "템플릿 시스템" 절 + `.claude/agents/analyst.md` §2를 따라:

1. 기본 템플릿 6종(회의록/강의노트/인터뷰정리/통화메모/개인메모/브레인스토밍)의 `promptTemplate`+`outputSchema` 초안 — placeholder(`{{transcript}}`,`{{speakerList}}`,`{{recordingTitle}}`,`{{recordedAt}}`,`{{topic}}`,`{{purpose}}`,`{{issues}}`) 전부 반영, `Recording.topic/purpose/issues`가 없을 때는 "배경 정보" 블록을 생략하는 규칙 명시.
2. `outputSchema`(JSON Schema 서브셋) → "JSON 예시 스켈레톤 자동 생성" 규칙 — promptBuilder가 스키마만 보고 예시를 만들 수 있는 구체적 알고리즘(필드명/타입/설명 배열 → 예시 JSON 문자열).
3. Ollama 모델(home-m4-api, Claude 아님) 특성상 JSON 이탈 가능성이 높다는 전제로, "JSON 외 텍스트 금지" 강제 문구와 스키마 위반 시 재시도 프롬프트(위반 필드 명시) 문구를 구체적으로 작성.
4. 템플릿 자동 추천 로직: 전사 완료 직후 사용자 템플릿 목록(이름+설명)과 전사 앞부분 스니펫으로 top-2 추천을 받는 프롬프트 설계.
5. 테스트 데이터셋: 짧은 가상 전사 스니펫(회의/강의/개인메모 등 최소 3종) + 각 템플릿 적용 시 기대되는 outputSchema 준수 결과 예시(개발자가 mock LLM 응답으로 스키마 검증 로직을 테스트할 수 있게).

### 2. Developer 담당 (Analyst 스펙 수신 후)

- `prisma/seed.ts`에 기본 템플릿 6종 시드 추가(analyst의 promptTemplate/outputSchema 그대로).
- `src/lib/ai/promptBuilder.ts`: placeholder 치환 + outputSchema→예시 스켈레톤 생성 + "JSON 외 텍스트 금지" 문구 조립.
- `src/lib/ai/schemaValidate.ts`: ajv 기반 outputSchema 검증 + 위반 필드 명시 후 1회 재시도 로직(`llmClient.ts` 재사용).
- `src/app/api/templates/**`: 템플릿 CRUD(시스템 기본 템플릿은 읽기 전용, 사용자 정의는 CRUD).
- `src/app/(main)/templates/**`: 템플릿 목록/생성 UI(필드 추가 폼 + JSON 직접 편집 토글).
- `src/app/api/recordings/[id]/analyze/route.ts`(또는 유사): 템플릿 선택→분석 실행, `Analysis` 레코드 생성/갱신.
- 자동 추천 API: 전사 완료 후 batch 레인(우선순위 낮음)으로 top-2 템플릿 추천.
- 분석 결과 표시 UI(`AnalysisResultPanel` 등).
- **단위 테스트**: `promptBuilder.ts`/`schemaValidate.ts`는 실제 LLM 호출 없이 mock 응답(analyst가 제공한 테스트 데이터셋)으로 검증 가능해야 한다 — Phase 1의 `alignSpeakers.test.ts`와 동일 원칙.

### 완료 기준
- `npx tsc --noEmit`, `npm run build` 통과
- `promptBuilder`/`schemaValidate` 단위 테스트 통과(analyst 테스트 데이터셋 기반, mock 응답)
- 템플릿 CRUD UI/API가 코드 상 끊김 없이 연결(실제 DB 연결 불가로 라이브 e2e는 생략, Phase 0/1과 동일 원칙)
- Reviewer PASS(Critical 0 + High ≤1) → QA Pass

## Analyst 진행 기록

<!-- - [HH:MM] 형식으로 append -->

- [23:35] Phase 2 템플릿 프롬프트/스키마 체계 설계 완료 — 산출물 5종을 아래 §1~§5에 기록. 계획서 v5의 "템플릿 시스템" 절은 압축본이라 outputSchema 필드 표가 남아있지 않으므로, 필드 구성은 Plaud 템플릿 벤치마킹 + Phase 1 확정 데이터 기준으로 **이 문서에서 확정**한다. Ollama JSON 이탈 실측(재시도 임계치 조정)은 `AI_API_KEY` 공백으로 이월 — 초기 정책은 **1회 재시도 고정**이며 실측 후 조정 기준을 §3-4에 명시했다.
- [23:35] Phase 1 확정 데이터 반영 요약: `{{recordedAt}}`은 전용 컬럼이 없어 **`Recording.createdAt`으로 대체**(§1-A, 향후 recordedAt 컬럼 추가 시 교체 지점 1곳), 화자 표기는 **`Speaker.displayName ?? Speaker.label`**(§1-A), `Recording.topic/purpose/issues`는 trim 후 빈 값이면 "없음" 취급하고 **배경 정보 블록 자체를 생략**(§1-B 렌더링 규칙 — 조건부 블록 mini-문법으로 결정적 처리).

### [23:35] §0. 아키텍처 결정 — promptBuilder 계약

최종 프롬프트는 promptBuilder가 아래 4개 파트를 조립한다. **출력 형식 파트는 promptTemplate에 저장하지 않는다** — outputSchema에서 매번 자동 생성해 스키마·프롬프트 드리프트를 원천 차단한다.

```
chatMessages([
  { role: 'system', content: SYSTEM_ANALYZE },                  // §1-C 고정 상수
  { role: 'user',   content: render(promptTemplate, vars)       // §1-B 렌더링 (배경 정보 블록 포함)
                          + '\n\n' + buildOutputFormat(outputSchema)  // §2 (필드 정의 + 스켈레톤)
                          + '\n\n' + ENFORCE_JSON_ONLY }        // §3-1 고정 상수
], { temperature: 0.2, timeoutMs: 120_000 })
```

- promptTemplate = **placeholder를 포함한 사용자 메시지 본문 전체**(녹음 정보·배경 정보·전사·분석 지시). 시스템 6종은 §1-D 텍스트 그대로 시드.
- temperature는 구조화 출력 안정성을 위해 기본 0.3 대신 **0.2**로 override. 모델은 `AI_API_MODEL` 기본값(glm-4.7-flash) 사용 — llama3 대비 JSON 준수율이 높은 편이라 분석 경로 기본으로 적합.
- 자동 추천(§4)도 **동일한 조립·검증·재시도 파이프라인을 재사용**한다(별도 코드 경로 금지). 차이는 입력 vars와 outputSchema(동적 enum)뿐.

### §1. 기본 템플릿 6종 — promptTemplate + outputSchema

#### §1-A. placeholder 카탈로그와 값 생성 규칙 (`buildVars(recording)`)

| placeholder | 값 생성 규칙 |
|---|---|
| `{{recordingTitle}}` | `Recording.title` |
| `{{recordedAt}}` | `Recording.createdAt`을 KST `YYYY-MM-DD HH:mm`으로 포맷. **실제 녹음 시각 컬럼이 없어 업로드 시각으로 대체** — 향후 컬럼 추가 시 이 함수 1곳만 교체 |
| `{{speakerList}}` | `Speaker`를 label 오름차순 정렬 후 `displayName ? \`${displayName}(${label})\` : label`을 `', '`로 join. 화자 0명이면 `'(화자 정보 없음)'` |
| `{{transcript}}` | `TranscriptSegment`를 seq 오름차순으로 `[HH:MM:SS] <화자명>: <text.trim()>` 줄로 join(`\n`). 화자명 = `displayName ?? label ?? '(화자 미상)'`, 시각 = `floor(startSec)` 기준 HH:MM:SS. **글자 예산 `TRANSCRIPT_CHAR_BUDGET = 24000`**: 초과 시 앞 16,000자 + `'\n...[중략: 분량 제한으로 전사 일부 생략]...\n'` + 뒤 8,000자 (절단 경계는 줄 단위로 스냅). 초기값이며 실측 후 튜닝 대상 |
| `{{topic}}` / `{{purpose}}` / `{{issues}}` | `Recording.topic/purpose/issues`를 trim. **빈 문자열·null → "값 없음"으로 취급**(조건부 블록 판정에 사용) |

파생 조건 변수(치환용 아님, §1-B 조건 판정 전용): `background` = topic·purpose·issues 중 하나라도 값이 있으면 참.

#### §1-B. 렌더링 규칙 — 조건부 블록 mini-문법 (결정적, 4-pass)

문법 2종만 지원한다(mustache 전체 구현 금지 — 이 스펙에 정의된 것만):

- **블록 조건**: `{{#background}}` / `{{/background}}` — 각 마커가 **단독 줄**. `background` 참이면 내부 유지(마커 줄은 항상 제거), 거짓이면 블록 전체 제거.
- **인라인 조건**: 한 줄 안의 `{{#topic}}...{{/topic}}` (`topic|purpose|issues`만 허용) — 값이 있으면 내부 텍스트 유지, 없으면 제거. 제거 후 줄이 공백뿐이면 줄 자체를 삭제. 내부에 `{{topic}}` 등 치환 placeholder 포함 가능.

처리 순서(모든 조건 판정은 **렌더링된 텍스트가 아니라 vars 값** 기준):

```
Pass 0 (검증): 원본 promptTemplate에서 {{...}} 토큰 전수 스캔 —
        허용 집합(7개 placeholder + #background/#topic/#purpose/#issues 마커) 밖이면
        E_UNKNOWN_PLACEHOLDER(토큰명 포함) throw. 조건 마커 쌍 불일치면 E_UNBALANCED_MARKER.
        {{transcript}} 미포함이면 E_MISSING_TRANSCRIPT.
Pass 1: {{#background}} 블록 처리 (유지/제거)
Pass 2: 인라인 조건 처리 — 정규식 /\{\{#(topic|purpose|issues)\}\}(.*?)\{\{\/\1\}\}/g
Pass 3: 7개 placeholder 일괄 치환 — 정규식 콜백으로 **1회 동시 치환**
        (치환된 값 안의 '{{...}}' 문자열을 재스캔하지 않는다 — 전사 내용에 의한 주입 방지)
Pass 4: 연속 빈 줄 3개 이상 → 1개로 축약
```

Pass 0을 치환 **전** 원본에서 수행하므로, 전사·부가정보 값에 우연히 `{{...}}`가 들어 있어도 오류나 재해석이 일어나지 않는다.

#### §1-C. 공통 시스템 메시지 (`SYSTEM_ANALYZE`, 고정 상수)

```
너는 음성 녹음 전사를 구조화된 JSON으로 정리하는 분석 엔진이다.
어떤 경우에도 응답은 JSON 객체 하나뿐이다 — 인사말, 설명, 마크다운을 붙이지 않는다.
전사에 없는 사실을 만들어내지 않는다. 근거가 없으면 빈 배열 또는 null을 사용한다.
필드 값은 전사와 같은 언어(기본 한국어)로 작성한다.
```

#### §1-D. 템플릿 6종 정의

시드 공통 사항: `isSystem: true`, `userId: null`, **id는 아래 고정값으로 upsert**(멱등 시드). `description` 컬럼은 §4에서 필요해 **`Template.description String? @db.Text` 추가를 제안**한다(Phase 1의 `Speaker.colorHex` 전례와 동일하게 developer가 마이그레이션 동반 추가 — 자동 추천 프롬프트와 템플릿 목록 UI 양쪽에서 사용).

| id | name | category | description (추천 프롬프트·UI 공용) |
|---|---|---|---|
| `tpl-meeting` | 회의록 | `meeting` | 여러 사람이 안건을 논의하고 결정·할 일을 정하는 회의 녹음 |
| `tpl-lecture` | 강의노트 | `lecture` | 한 사람이 지식·개념을 설명하는 강의·세미나·교육 녹음 |
| `tpl-interview` | 인터뷰정리 | `interview` | 질문자와 답변자가 뚜렷한 인터뷰·상담 녹음 |
| `tpl-call` | 통화메모 | `call` | 짧은 전화 통화 — 요청·약속·전달사항 위주 |
| `tpl-personal` | 개인메모 | `personal` | 혼자 말하며 남긴 생각·할 일·아이디어 메모 |
| `tpl-brainstorm` | 브레인스토밍 | `brainstorm` | 자유롭게 아이디어를 발산하는 브레인스토밍 세션 |

category는 소문자 고정 — Phase 4의 Obsidian 태그 `template/<category>`에 그대로 쓰인다.

공통 outputSchema 규칙: draft-07 서브셋(ajv 기본), 루트 `additionalProperties: false`, 중첩 object에도 전부 `additionalProperties: false`, **모든 최상위 필드를 required**로 두되 "없을 수 있는" 값은 빈 배열 또는 `["<type>","null"]`로 표현(모델이 필드를 빼먹는 것 자체를 위반으로 잡기 위함), 모든 property에 `description`(§2 스켈레톤·필드 정의 생성의 원천).

---

**① tpl-meeting (회의록)** — promptTemplate:

```
당신은 꼼꼼한 회의록 작성 전문가다. 아래 전사 내용을 분석해 회의록을 구조화하라.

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
- 전사에 근거가 없는 내용은 절대 만들어내지 마라.
```

outputSchema:

```json
{
  "type": "object",
  "properties": {
    "summary": { "type": "string", "minLength": 1, "description": "회의 전체 요약 (3~5문장)" },
    "participants": { "type": "array", "items": { "type": "string" }, "description": "회의 참석자 이름 또는 화자 라벨" },
    "agenda": { "type": "array", "items": { "type": "string" }, "description": "논의된 안건 목록 (한 줄씩)" },
    "decisions": { "type": "array", "items": { "type": "string" }, "description": "회의에서 확정된 결정 사항" },
    "actionItems": {
      "type": "array", "description": "실행 항목(할 일)",
      "items": {
        "type": "object",
        "properties": {
          "task": { "type": "string", "description": "해야 할 일" },
          "assignee": { "type": ["string", "null"], "description": "담당자 — 전사에서 확인 안 되면 null" },
          "dueDate": { "type": ["string", "null"], "description": "기한 — 전사 표현 그대로, 없으면 null" }
        },
        "required": ["task", "assignee", "dueDate"], "additionalProperties": false
      }
    },
    "keyPoints": { "type": "array", "items": { "type": "string" }, "description": "결정 외에 기억할 핵심 논의 내용" },
    "openIssues": { "type": "array", "items": { "type": "string" }, "description": "미해결·후속 논의가 필요한 항목" }
  },
  "required": ["summary", "participants", "agenda", "decisions", "actionItems", "keyPoints", "openIssues"],
  "additionalProperties": false
}
```

---

**② tpl-lecture (강의노트)** — promptTemplate:

```
당신은 학습 노트 정리 전문가다. 아래 강의 전사 내용을 복습하기 좋은 구조화 노트로 정리하라.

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
- references에는 강의에서 언급된 책·자료·링크만 담고, 없으면 빈 배열로 두어라.
```

outputSchema:

```json
{
  "type": "object",
  "properties": {
    "summary": { "type": "string", "minLength": 1, "description": "강의 전체 요약 (3~5문장)" },
    "keyConcepts": {
      "type": "array", "description": "핵심 개념·용어 정리",
      "items": {
        "type": "object",
        "properties": {
          "term": { "type": "string", "description": "용어·개념 이름" },
          "definition": { "type": "string", "description": "강의에서 설명된 정의·의미" }
        },
        "required": ["term", "definition"], "additionalProperties": false
      }
    },
    "outline": {
      "type": "array", "description": "강의 흐름 개요 (주제 단위)",
      "items": {
        "type": "object",
        "properties": {
          "heading": { "type": "string", "description": "주제 제목" },
          "points": { "type": "array", "items": { "type": "string" }, "description": "해당 주제의 세부 내용" }
        },
        "required": ["heading", "points"], "additionalProperties": false
      }
    },
    "examples": { "type": "array", "items": { "type": "string" }, "description": "강의에서 든 예시" },
    "reviewQuestions": { "type": "array", "items": { "type": "string" }, "description": "복습용 자기 점검 질문 (3~5개)" },
    "references": { "type": "array", "items": { "type": "string" }, "description": "언급된 책·자료·링크" }
  },
  "required": ["summary", "keyConcepts", "outline", "examples", "reviewQuestions", "references"],
  "additionalProperties": false
}
```

---

**③ tpl-interview (인터뷰정리)** — promptTemplate:

```
당신은 인터뷰 내용을 정리하는 전문 에디터다. 아래 인터뷰 전사를 구조화하라.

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
{{#issues}}- 사전 이슈/키워드 중 인터뷰에서 답을 얻지 못한 항목은 followUps에 포함하라.{{/issues}}
```

outputSchema:

```json
{
  "type": "object",
  "properties": {
    "summary": { "type": "string", "minLength": 1, "description": "인터뷰 전체 요약 (3~5문장)" },
    "interviewee": { "type": ["string", "null"], "description": "인터뷰 대상(답변자) — 특정 안 되면 null" },
    "qaPairs": {
      "type": "array", "description": "질문-답변 쌍",
      "items": {
        "type": "object",
        "properties": {
          "question": { "type": "string", "description": "질문 요지" },
          "answer": { "type": "string", "description": "답변 요약" }
        },
        "required": ["question", "answer"], "additionalProperties": false
      }
    },
    "keyQuotes": {
      "type": "array", "description": "인상적인 발언 인용",
      "items": {
        "type": "object",
        "properties": {
          "quote": { "type": "string", "description": "발언 원문 (전사 그대로)" },
          "speaker": { "type": "string", "description": "발언한 화자" }
        },
        "required": ["quote", "speaker"], "additionalProperties": false
      }
    },
    "insights": { "type": "array", "items": { "type": "string" }, "description": "인터뷰에서 얻은 핵심 통찰" },
    "followUps": { "type": "array", "items": { "type": "string" }, "description": "후속 질문·확인이 필요한 것" }
  },
  "required": ["summary", "interviewee", "qaPairs", "keyQuotes", "insights", "followUps"],
  "additionalProperties": false
}
```

---

**④ tpl-call (통화메모)** — promptTemplate:

```
당신은 통화 내용을 놓치는 것 없이 메모로 남기는 비서다. 아래 통화 전사를 정리하라.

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
{{#purpose}}- 통화 목적("{{purpose}}")이 달성됐는지 summary에서 언급하라.{{/purpose}}
```

outputSchema:

```json
{
  "type": "object",
  "properties": {
    "summary": { "type": "string", "minLength": 1, "description": "통화 내용 요약 (2~3문장)" },
    "counterpart": { "type": ["string", "null"], "description": "통화 상대 — 특정 안 되면 null" },
    "callPurpose": { "type": ["string", "null"], "description": "통화 목적 한 줄 — 파악 안 되면 null" },
    "requests": { "type": "array", "items": { "type": "string" }, "description": "요청받거나 요청한 사항" },
    "commitments": {
      "type": "array", "description": "통화에서 약속된 것",
      "items": {
        "type": "object",
        "properties": {
          "who": { "type": "string", "description": "약속한 사람" },
          "what": { "type": "string", "description": "약속 내용" },
          "when": { "type": ["string", "null"], "description": "약속 시점 — 전사 표현 그대로, 없으면 null" }
        },
        "required": ["who", "what", "when"], "additionalProperties": false
      }
    },
    "importantInfo": { "type": "array", "items": { "type": "string" }, "description": "날짜·금액·주소·연락처 등 놓치면 안 되는 정보" },
    "nextSteps": { "type": "array", "items": { "type": "string" }, "description": "통화 후 해야 할 일" }
  },
  "required": ["summary", "counterpart", "callPurpose", "requests", "commitments", "importantInfo", "nextSteps"],
  "additionalProperties": false
}
```

---

**⑤ tpl-personal (개인메모)** — promptTemplate:

```
당신은 개인 음성 메모를 정리하는 조수다. 아래 혼잣말 전사를 정돈된 메모로 구조화하라.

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
- mood는 전사에서 감정·상태가 뚜렷하게 드러날 때만 한 줄로 적고, 아니면 null로 두어라.
```

outputSchema:

```json
{
  "type": "object",
  "properties": {
    "summary": { "type": "string", "minLength": 1, "description": "메모 전체 요약 (1~3문장)" },
    "thoughts": { "type": "array", "items": { "type": "string" }, "description": "핵심 생각·고민" },
    "todos": {
      "type": "array", "description": "언급된 할 일",
      "items": {
        "type": "object",
        "properties": {
          "task": { "type": "string", "description": "할 일 내용" },
          "priority": { "type": "string", "enum": ["HIGH", "MEDIUM", "LOW"], "description": "화자의 어조·표현에서 추정한 우선순위" }
        },
        "required": ["task", "priority"], "additionalProperties": false
      }
    },
    "ideas": { "type": "array", "items": { "type": "string" }, "description": "떠올린 아이디어" },
    "mood": { "type": ["string", "null"], "description": "메모에서 드러난 감정·상태 한 줄 — 뚜렷하지 않으면 null" }
  },
  "required": ["summary", "thoughts", "todos", "ideas", "mood"],
  "additionalProperties": false
}
```

---

**⑥ tpl-brainstorm (브레인스토밍)** — promptTemplate:

```
당신은 브레인스토밍 세션의 퍼실리테이터다. 아래 전사에서 나온 아이디어를 하나도 빠뜨리지 말고 구조화하라.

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
{{#topic}}- 브레인스토밍 주제("{{topic}}")에서 벗어난 아이디어도 버리지 말고 ideas에 포함하되 detail에 주제 밖임을 표시하라.{{/topic}}
```

outputSchema:

```json
{
  "type": "object",
  "properties": {
    "summary": { "type": "string", "minLength": 1, "description": "세션 요약 (2~4문장)" },
    "ideas": {
      "type": "array", "description": "나온 아이디어 전부",
      "items": {
        "type": "object",
        "properties": {
          "idea": { "type": "string", "description": "아이디어 한 줄" },
          "detail": { "type": ["string", "null"], "description": "부연 설명 — 없으면 null" },
          "proposedBy": { "type": ["string", "null"], "description": "제안한 화자 — 1인 세션이거나 불명확하면 null" }
        },
        "required": ["idea", "detail", "proposedBy"], "additionalProperties": false
      }
    },
    "themes": { "type": "array", "items": { "type": "string" }, "description": "아이디어들을 묶는 공통 주제·군집" },
    "topPicks": {
      "type": "array", "maxItems": 3, "description": "가장 유망한 아이디어 (최대 3개)",
      "items": {
        "type": "object",
        "properties": {
          "idea": { "type": "string", "description": "선정된 아이디어" },
          "reason": { "type": "string", "description": "유망하다고 본 근거 (전사 내 반응·논의 기반)" }
        },
        "required": ["idea", "reason"], "additionalProperties": false
      }
    },
    "openQuestions": { "type": "array", "items": { "type": "string" }, "description": "검증·조사가 필요한 질문" },
    "nextActions": { "type": "array", "items": { "type": "string" }, "description": "다음에 할 일" }
  },
  "required": ["summary", "ideas", "themes", "topPicks", "openQuestions", "nextActions"],
  "additionalProperties": false
}
```

#### §1-E. 사용자 정의 템플릿 검증 규칙

**promptTemplate 검증** (저장 시): §1-B Pass 0과 동일 — `{{transcript}}` 필수, 허용 밖 토큰 거부, 조건 마커 쌍 검사. 추가로 **배경 정보 자동 삽입 규칙**: 템플릿에 `{{#background}}`도 `{{topic}}`/`{{purpose}}`/`{{issues}}`도 전혀 없으면, promptBuilder가 렌더링 시 `{{transcript}}`가 있는 줄 **바로 위**에 시스템 템플릿과 동일한 표준 배경 정보 블록(§1-D의 `{{#background}}...{{/background}}` 부분, 상수 `STD_BACKGROUND_BLOCK`)을 삽입 후 렌더링한다 — 사용자가 신경 쓰지 않아도 부가정보가 반영되게.

**outputSchema 검증** (`assertSupportedSchema`, 저장 시):
1. 루트는 `type: "object"` + `properties` 필수. `additionalProperties`가 없으면 저장 시 `false`를 자동 주입. `required`는 properties 키의 부분집합이어야 함.
2. 허용 타입: `string` / `number` / `integer` / `boolean` / `["<primitive>","null"]` / `array`. array items는 string 또는 object. **중첩 한도**: 루트 object → array → object → (primitive·nullable primitive·string 배열)까지 — §1-D의 lecture `outline[].points`가 최대 깊이 사례.
3. 허용 키워드 화이트리스트: `type, properties, required, items, enum(문자열 배열만), description, title, minLength, maxItems, additionalProperties`. 그 외(`oneOf, anyOf, $ref, patternProperties, format` 등)는 `E_UNSUPPORTED_KEYWORD`로 거부.
4. 모든 property에 `description` 권장(스켈레톤 품질의 원천) — 없으면 필드명으로 대체하되 UI에서 경고 표시.
5. 상한: 최상위 property ≤ 12개, 전체 property ≤ 40개.

### §2. outputSchema → 예시 스켈레톤 / 필드 정의 자동 생성 (의사코드)

`buildOutputFormat(schema)`는 두 생성물을 묶는다:

```
buildOutputFormat(schema):
  return '## 출력 형식\n'
       + '아래 JSON 스키마 정의를 정확히 따르는 JSON 객체 하나만 출력하라.\n\n'
       + '필드 정의:\n' + schemaToFieldList(schema) + '\n'
       + '예시 스켈레톤 (구조 참고용 — <...> 자리표시자는 실제 분석 내용으로 교체하라):\n'
       + '```json 펜스 없이' 가 아니라 → 스켈레톤 문자열 그대로 삽입   // 펜스를 넣으면 모델이 펜스째 따라할 위험
```

**스켈레톤 생성** `schemaToSkeleton(schema) = JSON.stringify(nodeToExample(schema, key=null), null, 2)`:

```
nodeToExample(node, key):
  t = primaryType(node)          // node.type이 배열이면 "null"이 아닌 첫 타입
  switch t:
    "object"  → { 각 [k, child] of node.properties (선언 순서 유지): k: nodeToExample(child, k) }
    "array"   → item = nodeToExample(node.items, key)
                if primaryType(node.items) == "string": return [item₁, item₂]   // "<...> 1", "<...> 2"처럼 번호 부여
                else: return [item]                                             // object 항목은 1개만 (스켈레톤 길이 억제)
    "string"  → node.enum 있으면 node.enum[0]
                아니면 "<" + truncate(node.description ?? node.title ?? key, 40) + ">"
    "number" | "integer" → 0
    "boolean" → false
```

**필드 정의 생성** `schemaToFieldList(schema)` — properties를 깊이우선 순회하며 경로 표기로 한 줄씩:

```
walk(props, prefix, requiredSet):
  for [k, node] of props:
    path = prefix ? `${prefix}.${k}` : k                    // 배열 항목은 `${path}[]`
    typeLabel = type 표기 ("string", "string|null", "string 배열", "object 배열" 등)
    reqLabel  = requiredSet.has(k) ? "필수" : "선택"
    line = `- ${path} (${typeLabel}, ${reqLabel}): ${node.description ?? ''}`
    if node.enum:      line += ` 허용값: ${node.enum.join('|')}`
    if node.maxItems:  line += ` (최대 ${node.maxItems}개)`
    emit(line)
    if array-of-object: walk(node.items.properties, `${path}[]`, Set(node.items.required))
```

성질: 스켈레톤은 **항상 해당 스키마를 구조적으로 만족하는 JSON**이다(문자열 자리에 `<...>` 문자열, enum 자리에 첫 허용값, 숫자 0, 불리언 false) — 모델이 "이 모양 그대로, 내용만 바꿔라"로 이해하게 하는 것이 목적. 자리표시자 미치환은 §3-3의 R4 검사로 잡는다.

### §3. "JSON 외 텍스트 금지" 강제 문구 · 재시도 프롬프트 (실제 텍스트)

#### §3-1. `ENFORCE_JSON_ONLY` (사용자 메시지 맨 끝에 항상 부착)

```
## 출력 규칙 (반드시 준수)
- 출력은 위 스키마를 따르는 JSON 객체 하나뿐이어야 한다.
- JSON 앞뒤에 인사말, 설명, 마크다운 코드펜스(```), 주석 등 어떤 텍스트도 붙이지 마라.
- 첫 글자는 반드시 { 이고 마지막 글자는 반드시 } 여야 한다.
- 스키마에 없는 필드를 추가하지 마라. required 필드는 내용이 없어도 빈 배열([]) 또는 null로 반드시 포함하라.
- 예시 스켈레톤의 <...> 자리표시자는 실제 내용으로 교체하라. 그대로 복사하지 마라.
- 전사에 없는 내용을 지어내지 마라. 근거가 없으면 빈 배열 또는 null을 사용하라.
Respond with ONLY the JSON object. No prose, no markdown fences, no explanations.
```

(마지막 영어 1줄은 의도적 — llama 계열이 형식 지시는 영어 반복에 더 안정적으로 반응하는 경향.)

#### §3-2. 실행 흐름 (재시도 1회 고정)

```
runTemplateAnalysis(recording, template):
  vars   = buildVars(recording)                              // §1-A
  prompt = render(template.promptTemplate, vars)             // §1-B
         + buildOutputFormat(template.outputSchema)          // §2
         + ENFORCE_JSON_ONLY
  raw1 = chatMessages([sys(SYSTEM_ANALYZE), user(prompt)], { temperature: 0.2, timeoutMs: 120000 })
  r1   = extractAndValidate(raw1, template.outputSchema)     // §3-3
  if r1.ok: return { data: r1.data, attempts: 1 }

  retryMsg = r1.parseError ? RETRY_PARSE : RETRY_SCHEMA(r1.violations)
  raw2 = chatMessages([sys(SYSTEM_ANALYZE), user(prompt),
                       assistant(truncate(raw1, 8000)),      // 1차 응답을 대화 이력으로 제시 (8000자 초과 시 앞부분만)
                       user(retryMsg)], { temperature: 0.2, timeoutMs: 120000 })
  r2 = extractAndValidate(raw2, template.outputSchema)
  if r2.ok: return { data: r2.data, attempts: 2 }
  throw AnalysisSchemaError(r2.violations ?? ['JSON 파싱 실패'], raw2)
  // → 호출측: Analysis.status = FAILED, errorMessage = 위반 목록 join('\n') (raw는 서버 로그로만)
```

- **추출 관용 원칙**: 코드펜스·전후 잡담이 있어도 `extractJson`(bjj `extractJson.js` 이식 — ① 전체 parse ② 펜스 제거 후 parse ③ 첫 `{`~마지막 `}` 부분 parse ④ 실패)이 복구에 성공하면 **재시도 없이 성공 처리**한다(attempts=1). 재시도는 추출 실패 또는 스키마 위반일 때만.
- 각 시도는 별도 LLM 호출이므로 Phase 9에서 `UsageEvent(type=LLM)` 2건으로 계상된다(메모).

#### §3-3. 검증 규칙과 위반 목록 생성

ajv 설정: `new Ajv({ allErrors: true, strict: false })` (draft-07). 검증 통과 후 추가 검사 **R4**: 모든 문자열 값을 순회해 `/^<.+>$/` 매치가 있으면 위반(자리표시자 미치환). ajv 오류 → 한국어 위반 문구 변환표:

| ajv keyword | 위반 문구 형식 |
|---|---|
| `required` | `` `${path or '(루트)'}: 필수 필드 '${missingProperty}' 누락` `` |
| `type` | `` `${path}: 타입 오류 — ${허용타입 join('|')}이어야 함(현재 ${실제값의 타입})` `` |
| `additionalProperties` | `` `${path or '(루트)'}: 허용되지 않은 필드 '${additionalProperty}' 포함` `` |
| `enum` | `` `${path}: 허용값 [${allowedValues.join('|')}] 중 하나여야 함(현재 ${JSON.stringify(값)})` `` |
| `minLength` | `` `${path}: 최소 길이 ${limit} 미달(빈 값 불가)` `` |
| `maxItems` | `` `${path}: 항목 수 ${limit}개 초과` `` |
| (R4) | `` `${path}: 자리표시자 <...>가 교체되지 않음 — 실제 내용으로 작성하라` `` |

중복 문구는 제거하고 최대 10줄 + `- 외 N건`으로 절단. 테스트에서는 순서 무관 집합 비교를 권장(ajv 오류 순서는 구현 상세).

#### §3-4. 재시도 프롬프트 (실제 텍스트)

`RETRY_SCHEMA(violations)`:

```
방금 출력이 요구한 JSON 형식을 위반했다. 아래 위반 사항을 모두 수정해서, 완전한 JSON 객체 전체를 처음부터 다시 출력하라.

위반 사항:
{violations 각 줄 — §3-3 형식}

규칙 재확인:
- JSON 객체 하나만 출력한다. JSON 외 텍스트·코드펜스 금지.
- 위반된 필드만 고치는 것이 아니라 전체 JSON을 다시 출력한다.
- 스키마에 없는 필드는 제거하고, 누락된 required 필드는 빈 배열([]) 또는 null로라도 반드시 포함한다.
Respond with ONLY the corrected JSON object.
```

`RETRY_PARSE`:

```
방금 응답에서 유효한 JSON을 찾지 못했다. 설명·인사말·마크다운 없이, 요구한 스키마를 따르는 JSON 객체 하나만 처음부터 다시 출력하라. 첫 글자는 { 이고 마지막 글자는 } 여야 한다.
Respond with ONLY the JSON object.
```

**재시도 임계치 — 초기 정책과 실측 후 조정 기준**: 초기값 **1회 재시도 고정**(계획서·task 지시 그대로). `AI_API_KEY` 공백으로 실측은 이월하며, 자격증명 준비 후 glm-4.7-flash 기준 1차 시도 스키마 통과율을 측정해 **70% 미만이면** 순서대로 검토: ① home-m4-api `/v1/chat`이 Ollama의 `format: "json"` 파라미터를 패스스루하는지 확인 후 지원 시 `LlmCallOptions`에 추가(가장 효과 큼) ② 재시도 2회로 확대 ③ 스켈레톤에 실제 값이 채워진 미니 예시 1개 추가. llama3(8B)로 강등 운용할 경우 통과율이 눈에 띄게 낮아질 것으로 예상 — 분석 경로는 glm-4.7-flash 유지 권장.

### §4. 템플릿 자동 추천 프롬프트 설계

전사 완료 직후 batch 레인(우선순위 낮음, 실패해도 비블로킹 — 추천 없음으로 폴백)에서 실행. **§0의 동일 파이프라인 재사용** — vars와 outputSchema만 다르다.

**입력 vars**: `recordingTitle`, `speakerCount`(Speaker 수), `topic`/`purpose`(있을 때만 — §1-B 인라인 조건), `transcriptHead`(렌더링된 전사 앞 1,500자, 줄 단위 스냅, 절단 시 `...(이후 생략)` 부착), `templateList`(사용자가 볼 수 있는 전체 템플릿 = 시스템 6종 + 본인 소유 사용자 정의, 각 줄 `- id: <id> | 이름: <name> | 설명: <description ?? category 한글명>`).

**추천 프롬프트** (promptTemplate 상수 — DB 저장 아님, 코드 상수):

```
너는 녹음 전사에 가장 알맞은 분석 템플릿을 고르는 분류기다.

## 녹음 정보
- 제목: {{recordingTitle}}
- 화자 수: {{speakerCount}}
{{#topic}}- 주제: {{topic}}{{/topic}}
{{#purpose}}- 목적: {{purpose}}{{/purpose}}

## 전사 앞부분 (최대 1500자)
{{transcriptHead}}

## 템플릿 후보
{{templateList}}

## 지시
- 이 녹음의 성격에 가장 잘 맞는 템플릿 2개를 순서대로(1순위 먼저) 골라라.
- 서로 다른 템플릿 2개여야 하고, templateId는 반드시 위 후보의 id 중 하나여야 한다.
- reason은 전사에서 관찰한 근거(화자 수, 말투, 내용 구조)를 들어 한 문장으로 써라.
- 어느 것도 잘 맞지 않으면 가장 가까운 2개를 고르되 reason에 확신이 낮음을 명시하라.
```

(placeholder 확장: 추천 경로 한정으로 `{{speakerCount}}`, `{{transcriptHead}}`, `{{templateList}}`를 허용 집합에 추가 — Pass 0 허용 집합을 호출측에서 주입 가능하게 설계하라.)

**추천 outputSchema** (호출 시점에 동적 생성 — `enum`에 후보 id를 주입해 존재하지 않는 id를 스키마 단계에서 차단):

```json
{
  "type": "object",
  "properties": {
    "recommendations": {
      "type": "array", "minItems": 2, "maxItems": 2,
      "description": "추천 템플릿 2개 (1순위 먼저)",
      "items": {
        "type": "object",
        "properties": {
          "templateId": { "type": "string", "enum": ["<후보 id들을 여기 주입>"], "description": "후보 목록의 템플릿 id" },
          "reason": { "type": "string", "minLength": 1, "description": "이 템플릿을 고른 근거 한 문장" }
        },
        "required": ["templateId", "reason"], "additionalProperties": false
      }
    }
  },
  "required": ["recommendations"],
  "additionalProperties": false
}
```

**후처리 검사**(ajv로 못 잡는 것): 두 항목의 templateId가 동일하면 위반으로 취급해 §3-4 재시도 경로에 태운다 — 위반 문구: `/recommendations: templateId 두 항목이 동일함 — 서로 다른 템플릿 2개를 골라야 함`. 호출 옵션: `{ temperature: 0.2, timeoutMs: 60000 }`. 재시도까지 실패하면 조용히 추천 없음(에러 UI 금지, 서버 로그만).

### §5. 테스트 데이터셋 (mock LLM 응답 — `schemaValidate.ts`/`promptBuilder.ts` 단위 테스트용)

배치 제안: `src/lib/ai/__tests__/fixtures.ts` (Phase 1 `alignSpeakers.test.ts`와 동일 원칙 — 실제 LLM 호출 없음). 아래 데이터가 원본(source of truth)이다.

#### Fixture A — 회의 (2인, 부가정보 3종 전부 입력, tpl-meeting)

입력 vars:

```
recordingTitle: "주간 제품 회의"        recordedAt: "2026-08-25 10:00"
speakerList:   "김팀장(SPEAKER_00), 박대리(SPEAKER_01)"
topic: "8월 4주차 제품 주간회의"  purpose: "출시 일정 확정"  issues: "결제 모듈 지연, 베타 피드백"
transcript:
[00:00:02] 김팀장: 자, 주간회의 시작합시다. 오늘은 출시 일정을 확정해야 합니다.
[00:00:09] 박대리: 네. 먼저 결제 모듈 진행 상황부터 말씀드리면, PG사 심사가 일주일 지연됐습니다.
[00:00:18] 김팀장: 그러면 9월 5일 출시는 어렵겠네요. 9월 12일로 일주일 미루는 걸로 합시다.
[00:00:27] 박대리: 알겠습니다. 베타 피드백 중에 로그인 오류 제보가 세 건 있었는데, 이건 이번 주에 제가 수정하겠습니다.
[00:00:38] 김팀장: 좋아요. 그럼 수정 완료는 금요일까지로 하고, 저는 마케팅팀에 일정 변경을 공유하겠습니다.
[00:00:47] 박대리: 다크모드 요청도 몇 건 있었는데 이건 출시 후에 검토하는 게 좋겠습니다.
[00:00:54] 김팀장: 동의합니다. 그건 다음 분기 백로그로 넘기죠. 오늘 결정된 건 이걸로 정리합시다.
```

promptBuilder 렌더링 기대(assertion): `## 배경 정보` 헤더 존재, `- 주제:`·`- 목적:`·`- 사전 이슈/키워드:` 3줄 모두 존재, 지시부에 `회의 목적("출시 일정 확정")` 문자열 존재(인라인 조건+치환 동시 검증), `{{` 문자열 부재.

**A-valid** (스키마 준수 mock — ajv PASS, attempts=1):

```json
{
  "summary": "8월 4주차 제품 주간회의로, 결제 모듈 PG사 심사 지연에 따라 출시일을 9월 5일에서 9월 12일로 연기하기로 확정했다. 베타 피드백의 로그인 오류 3건은 박대리가 금요일까지 수정하고, 김팀장은 마케팅팀에 일정 변경을 공유하기로 했다. 다크모드 요청은 다음 분기 백로그로 이관했다. 회의 목적인 출시 일정 확정은 달성되었다.",
  "participants": ["김팀장", "박대리"],
  "agenda": ["결제 모듈 진행 상황", "출시 일정 확정", "베타 피드백 처리"],
  "decisions": ["출시일을 9월 12일로 일주일 연기", "다크모드 요청은 다음 분기 백로그로 이관"],
  "actionItems": [
    { "task": "로그인 오류 3건 수정", "assignee": "박대리", "dueDate": "금요일까지" },
    { "task": "마케팅팀에 일정 변경 공유", "assignee": "김팀장", "dueDate": null }
  ],
  "keyPoints": ["PG사 심사가 일주일 지연됨", "베타 피드백으로 로그인 오류 3건 제보"],
  "openIssues": ["다크모드 지원 여부 — 다음 분기 재검토"]
}
```

**A-fenced** (추출 관용 검증 — extractJson이 복구, ajv PASS, attempts=1이어야 함): A-valid JSON을 아래처럼 감싼 문자열.

```
다음은 요청하신 회의록입니다:

```json
{ ...A-valid 전체... }
```

도움이 되었기를 바랍니다!
```

**A-violation** (스키마 위반 mock — 재시도 경로 검증):

```json
{
  "summary": "출시 일정을 논의했다.",
  "participants": ["김팀장", "박대리"],
  "agenda": [],
  "decisions": "출시일을 9월 12일로 연기",
  "keyPoints": [],
  "openIssues": [],
  "notes": "회의가 짧았음"
}
```

기대 위반 목록(집합 비교):

```
(루트): 필수 필드 'actionItems' 누락
(루트): 허용되지 않은 필드 'notes' 포함
/decisions: 타입 오류 — array이어야 함(현재 string)
```

**A-parsefail** (추출 실패 mock — RETRY_PARSE 경로): `"전사 내용을 분석한 결과를 말씀드리겠습니다. 회의에서는 출시 일정이 연기되었고 담당자별 할 일이 정해졌습니다."` (중괄호 없음 → extractJson 4단계 전부 실패).

#### Fixture B — 강의 (1인, 부가정보 topic만, tpl-lecture)

입력 vars:

```
recordingTitle: "타입스크립트 기초 3강"   recordedAt: "2026-08-25 14:00"
speakerList: "강사(SPEAKER_00)"    topic: "제네릭"    purpose: (없음)    issues: (없음)
transcript:
[00:00:01] 강사: 오늘은 타입스크립트의 제네릭을 배워보겠습니다. 제네릭은 타입을 매개변수처럼 받아서 재사용 가능한 컴포넌트를 만드는 문법입니다.
[00:00:14] 강사: 예를 들어 function identity<T>(arg: T): T 이렇게 쓰면, 문자열을 넣으면 문자열이, 숫자를 넣으면 숫자가 그대로 반환 타입이 됩니다.
[00:00:29] 강사: any를 쓰면 되지 않냐고 물을 수 있는데, any는 타입 정보를 잃어버리지만 제네릭은 타입 정보를 유지한다는 게 핵심 차이입니다.
[00:00:43] 강사: 제네릭에 제약을 걸 수도 있습니다. extends 키워드로 T extends { length: number } 라고 쓰면 length 속성이 있는 타입만 받습니다.
[00:00:58] 강사: 정리하면, 제네릭은 타입 안전성과 재사용성을 동시에 잡는 도구입니다. 다음 시간에는 제네릭 유틸리티 타입을 다루겠습니다.
```

promptBuilder 렌더링 기대: `## 배경 정보` 헤더 존재(topic이 있으므로), `- 주제: 제네릭` 존재, **`- 수강 목적:` 줄과 `- 관심 이슈/키워드:` 줄은 부재**(인라인 조건 제거 + 빈 줄 삭제 검증), 지시부의 `{{#purpose}}` 줄도 부재.

**B-valid**:

```json
{
  "summary": "타입스크립트 제네릭의 개념과 필요성을 다룬 강의다. 제네릭을 타입을 매개변수처럼 받는 문법으로 정의하고, identity 함수 예시로 동작을 보인 뒤 any와의 차이를 설명했다. extends를 이용한 제네릭 제약까지 다루고, 다음 시간 주제로 제네릭 유틸리티 타입을 예고했다.",
  "keyConcepts": [
    { "term": "제네릭", "definition": "타입을 매개변수처럼 받아서 재사용 가능한 컴포넌트를 만드는 문법" },
    { "term": "제네릭 제약", "definition": "extends 키워드로 받을 수 있는 타입의 조건을 거는 것 (예: length 속성이 있는 타입만 허용)" }
  ],
  "outline": [
    { "heading": "제네릭의 정의", "points": ["타입을 매개변수처럼 받는 문법", "재사용 가능한 컴포넌트 작성이 목적"] },
    { "heading": "any와의 차이", "points": ["any는 타입 정보를 잃어버림", "제네릭은 타입 정보를 유지함"] },
    { "heading": "제네릭 제약", "points": ["extends 키워드 사용", "T extends { length: number }로 length 속성이 있는 타입만 허용"] }
  ],
  "examples": ["function identity<T>(arg: T): T — 넣은 타입이 그대로 반환 타입이 되는 예시"],
  "reviewQuestions": [
    "제네릭이 any와 다른 핵심 차이는 무엇인가?",
    "제네릭에 제약을 걸 때 사용하는 키워드는 무엇인가?",
    "identity 함수에 문자열을 넣으면 반환 타입은 무엇이 되는가?"
  ],
  "references": []
}
```

#### Fixture C — 개인메모 (1인, 부가정보 없음, tpl-personal)

입력 vars:

```
recordingTitle: "출근길 메모"   recordedAt: "2026-08-25 08:40"
speakerList: "나(SPEAKER_00)"   topic/purpose/issues: 전부 없음
transcript:
[00:00:02] 나: 출근하면서 생각난 것들 정리. 어제 회의에서 받은 피드백이 계속 마음에 걸리는데, 문서화가 부족하다는 지적은 맞는 말인 것 같다.
[00:00:15] 나: 오늘 꼭 해야 할 일. 첫째, API 문서 초안 작성. 이게 제일 급하다. 둘째, 미용실 예약. 이번 주 안에만 하면 된다.
[00:00:28] 나: 아 그리고 아이디어 하나. 팀 위키에 주간 결정사항 로그 페이지를 만들면 문서화 문제가 자연스럽게 해결될 것 같다.
```

promptBuilder 렌더링 기대: **`## 배경 정보` 헤더 자체가 부재**(background 블록 통째 생략 검증), `{{` 문자열 부재, `[00:00:02] 나:` 존재(displayName 반영 검증).

**C-valid**:

```json
{
  "summary": "출근길에 어제 회의 피드백을 돌아보며 오늘 할 일과 문서화 개선 아이디어를 정리한 메모다.",
  "thoughts": ["문서화가 부족하다는 회의 피드백이 타당하다고 인정함"],
  "todos": [
    { "task": "API 문서 초안 작성", "priority": "HIGH" },
    { "task": "미용실 예약", "priority": "LOW" }
  ],
  "ideas": ["팀 위키에 주간 결정사항 로그 페이지 만들기"],
  "mood": "피드백에 대한 부담이 있지만 개선 의지가 있는 상태"
}
```

**C-violation** (enum·null 위반 mock):

```json
{
  "summary": null,
  "thoughts": [],
  "todos": [{ "task": "API 문서 초안 작성", "priority": "URGENT" }],
  "ideas": [],
  "mood": null
}
```

기대 위반 목록(집합 비교):

```
/summary: 타입 오류 — string이어야 함(현재 null)
/todos/0/priority: 허용값 [HIGH|MEDIUM|LOW] 중 하나여야 함(현재 "URGENT")
```

**C-placeholder** (R4 검증 mock): C-valid에서 `"summary": "<메모 전체 요약 (1~3문장)>"`로 바꾼 것 → 기대 위반: `/summary: 자리표시자 <...>가 교체되지 않음 — 실제 내용으로 작성하라`.

#### Fixture R — 자동 추천 (Fixture B 입력 재사용)

templateList = §1-D 시스템 6종(id·이름·description). **R-valid**:

```json
{
  "recommendations": [
    { "templateId": "tpl-lecture", "reason": "단일 화자가 개념 정의와 예시 중심으로 설명을 이어가는 전형적인 강의 형식이다." },
    { "templateId": "tpl-personal", "reason": "혼자 말하는 녹음이라는 점에서 차선으로 개인메모 정리도 가능하나 확신은 낮다." }
  ]
}
```

**R-duplicate** (후처리 검사 mock): 두 항목 모두 `"templateId": "tpl-lecture"` → 기대 위반: `/recommendations: templateId 두 항목이 동일함 — 서로 다른 템플릿 2개를 골라야 함`. **R-badid**: `"templateId": "tpl-unknown"` → ajv enum 위반으로 잡혀야 함: `/recommendations/0/templateId: 허용값 [tpl-meeting|tpl-lecture|tpl-interview|tpl-call|tpl-personal|tpl-brainstorm] 중 하나여야 함(현재 "tpl-unknown")`.

### §6. developer 인계 체크리스트 · 열린 결정

1. `seed.ts`: §1-D의 6종을 **고정 id로 upsert**(멱등). `Template.description String? @db.Text` 컬럼 추가 마이그레이션 동반(§1-D 제안 — 채택 여부는 developer/reviewer 판단이나, 미채택 시 §4의 templateList 설명이 category 한글명 폴백만 남게 됨).
2. `promptBuilder.ts`: §1-A buildVars / §1-B 4-pass 렌더러(+§1-E 자동 삽입) / §2 buildOutputFormat / §0 메시지 조립. Pass 0 허용 placeholder 집합은 파라미터로 주입 가능하게(§4 추천 경로가 3개 추가 placeholder 사용).
3. `schemaValidate.ts`: §3-3 ajv 설정+위반 문구 변환+R4 검사, §3-2 실행 흐름(재시도 1회), §3-4 재시도 문구 상수. `extractJson.ts`는 bjj `extractJson.js` 이식(아직 lib/ai에 없음 — Phase 0 계획 파일 목록에 있던 것).
4. 템플릿 CRUD: 사용자 정의 저장 시 §1-E 검증(`E_UNKNOWN_PLACEHOLDER`/`E_UNBALANCED_MARKER`/`E_MISSING_TRANSCRIPT`/`E_UNSUPPORTED_KEYWORD`) — 오류 코드·대상 토큰을 UI에 그대로 노출.
5. 단위 테스트: §5의 A/B/C/R fixture 그대로 — 렌더링 assertion(배경 블록 생략·인라인 조건·치환), extractJson 관용(A-fenced), 위반 목록(A-violation·C-violation·C-placeholder·R-duplicate·R-badid), 재시도 흐름(A-parsefail→RETRY_PARSE, A-violation→RETRY_SCHEMA) — LLM은 전부 mock.
6. **열린 결정(실측 이월)**: ① `format: "json"` 패스스루 여부 확인(§3-4) ② `TRANSCRIPT_CHAR_BUDGET=24000` 튜닝 ③ 재시도 횟수(현행 1회) — 셋 다 `AI_API_KEY` 준비 후 glm-4.7-flash 실측으로 확정.

- [23:48] 이상으로 task-003 "1. Analyst 담당" 5개 항목 전부 산출 완료 — developer 착수 가능. 관련 이력: 화자 표기·정렬 규약은 [[task-002-phase1-upload-transcribe]]의 analyst 스펙(startSec/endSec 초 단위, displayName)과 정합 확인함.
- [23:41+] (검증 패스, 별도 세션) §0~§6 전체를 실제 `prisma/schema.prisma` 필드명과 재대조 완료 — task-002의 startMs/startSec류 불일치 없음 확인. ① `Template.promptTemplate(@db.Text)`/`outputSchema(Json)`/`category`/`isSystem`/`userId?` 실명 일치 ② `Template.description`은 실제 스키마에 부재 — §1-D·§6-1이 이미 "마이그레이션 동반 추가 제안"으로만 다루고 있어 정합(미채택 시 §4 templateList는 category 한글명 폴백) ③ `Recording.topic/purpose/issues`(issues만 @db.Text) 실존, `recordedAt` 컬럼 부재 → `createdAt` 대체 규칙(§1-A) 유효 ④ `Speaker.label/displayName`, `TranscriptSegment.seq/startSec(Float, 초)` 일치 ⑤ `Analysis.resultJson/status(FAILED)/errorMessage` — §3-2 실패 경로와 일치 ⑥ §5 fixture 기대 위반 목록(A-violation·C-violation·C-placeholder·R-duplicate·R-badid)을 각 outputSchema에 수기 대조 — ajv instancePath 표기 포함 전부 일치. 스펙 수정 사항 없음, developer 착수 기준 유효.

## Developer 진행 기록

<!-- - [HH:MM] 형식으로 append -->

- [00:20] analyst §0~§6 스펙(§5 fixture 포함) 전체 정독 완료, `prisma/schema.prisma` 실제 필드명 재확인. 구현 범위 그대로 착수 — 재설계 없음.

**생성 파일**
- `src/lib/ai/systemTemplates.ts` — §1-D 템플릿 6종(promptTemplate/outputSchema) 코드 상수화. `seed.ts`와 `__tests__/fixtures.ts`가 동일 배열을 참조(중복 방지). `categoryLabel()`(§4 templateList 폴백)도 여기서 export.
- `src/lib/ai/extractJson.ts` — bjj `extractJson.js` TS 이식(①원문 ②펜스제거 ③첫`{`~마지막`}` ④throw), 원본의 따옴표 내 개행 이스케이프 방어 그대로 유지.
- `src/lib/ai/promptBuilder.ts` — §1-A `buildVars`(KST 포맷은 UTC epoch+9h 후 UTC getter로 읽어 서버 시스템 타임존과 무관하게 결정적), §1-B 4-pass 렌더러(Pass0 검증→Pass1 배경블록→Pass2 인라인조건→Pass3 1회 동시치환→Pass4 빈줄축약), §1-E 표준 배경 블록 자동삽입, §2 `nodeToExample`/`schemaToFieldList`/`buildOutputFormat`, §3-1 `ENFORCE_JSON_ONLY`, §0 `buildAnalysisMessages`. `RenderVars`에 인덱스 시그니처(`[key:string]:string`)를 추가해 추천 경로의 3개 추가 placeholder(speakerCount/transcriptHead/templateList)를 같은 타입으로 수용.
- `src/lib/ai/schemaValidate.ts` — ajv(`allErrors:true, strict:false`, v8) 기반 §3-3 위반 문구 변환표(required/type/additionalProperties/enum/minLength/maxItems) + R4(자리표시자 잔존) + 중복제거/10줄절단, §3-2 `runJsonAnalysis`(재시도 1회 고정, `extraCheck` 훅으로 추천 경로 재사용), §3-4 재시도 문구 상수, §1-E `assertSupportedSchema`(허용 키워드 화이트리스트·타입 서브셋·object배열 1단계 중첩 상한·필드 수 상한 12/40 — 코드 E_ROOT_NOT_OBJECT/E_REQUIRED_NOT_SUBSET/E_UNSUPPORTED_TYPE/E_UNSUPPORTED_KEYWORD/E_NESTING_TOO_DEEP/E_TOO_MANY_FIELDS/E_INVALID_ENUM 자체 정의 — analyst 문서에 코드명이 없어 developer가 명명).
- `src/lib/ai/templateRecommend.ts` — §4 추천 프롬프트/동적 enum outputSchema/templateList 조립/중복 후처리 검사(`recommendDuplicateCheck`), §0 파이프라인 재사용(별도 실행 경로 없음). `{{transcript}}`가 필요 없는 코드 상수 템플릿이라 `requireTranscript:false` 옵션을 promptBuilder에 추가해 Pass0을 통과시킴(analyst 스펙에 없던 소규모 확장 — 정당성: E_MISSING_TRANSCRIPT 규칙의 취지는 "사용자가 실수로 전사 placeholder를 빼먹는 것" 방지이고, 추천 프롬프트는 developer가 관리하는 코드 상수라 해당 안 됨).
- `src/app/api/templates/route.ts`, `src/app/api/templates/[id]/route.ts` — CRUD. GET은 `isSystem OR userId=본인`, POST/PATCH는 `validateTemplateSyntax`+`assertSupportedSchema` 저장 시 검증(오류 코드·토큰 그대로 응답), 시스템 템플릿 PATCH/DELETE는 403, DELETE는 `Analysis.templateId onDelete:Restrict` FK 위반 시 409로 변환.
- `src/app/api/recordings/[id]/analyze/route.ts` — 템플릿 선택→분석. 소유권 검증(recording.userId, template isSystem/본인) 후 `buildVars`+`buildAnalysisMessages`+`runJsonAnalysis`(temperature 0.2, timeoutMs 120000) 동기 실행. `Analysis` 생성(RUNNING)→`Recording.status=ANALYZING`→성공 시 `DONE`+`Recording.status=ANALYZED`, 실패 시 `FAILED`+에러메시지(raw는 서버 로그로만)+`Recording.status`는 재시도 가능하도록 `TRANSCRIBED`로 원복. **동기 실행**(fire-and-forget 아님) — analyst 의사코드가 "호출측"을 동기 호출자로 전제했고 진행률 개념이 없어 파이프라인식 폴링 구조를 새로 만들지 않음(설계 판단, 사양 모순 아님).
- `src/app/api/recordings/[id]/recommend-template/route.ts` — 전 템플릿 목록 조회(2개 미만이면 즉시 빈 배열) → `templateRecommend.buildRecommendMessages`+`runJsonAnalysis`(timeoutMs 60000, extraCheck=중복검사). **모든 실패를 catch해 `{ok:true, recommendations:[]}`로 폴백** — analyst §4 "재시도까지 실패하면 조용히 추천 없음" 그대로.
- `src/app/(main)/templates/page.tsx`, `src/app/(main)/templates/new/page.tsx` — 목록(시스템 배지 표시) + 생성 폼(필드 추가 UI: 이름/타입/설명/nullable 체크박스, string[] 지원 ↔ JSON 직접 편집 토글). 간단 모드는 최상위 primitive/string배열만 지원 — object배열 등 중첩 구조는 JSON 모드 전용(스코프 판단, 폼으로 임의 중첩 스키마 편집 UI를 만드는 건 과설계로 판단).
- `src/components/recording/AnalysisResultPanel.tsx` — 템플릿 선택 드롭다운(⭐ 추천 배지) + 분석 실행 버튼 + 분석 이력(`<details>`로 JSON 결과/에러 표시). 마운트 시 1회 `/recommend-template` 호출(batch 레인). 초기 eslint에서 `react-hooks/set-state-in-effect`(추천 도착 시 effect 안에서 setSelectedId) 위반 발견 → effect 제거하고 렌더 중 파생값(`effectiveSelectedId = selectedId || recommendations[0]?.templateId || ''`)으로 대체해 해결.
- `src/lib/ai/__tests__/fixtures.ts`, `promptBuilder.test.ts`, `schemaValidate.test.ts` — §5 Fixture A/B/C/R 전량 이식 + 검증.

**수정 파일**
- `prisma/schema.prisma` — `Template.description String? @db.Text` 추가(§1-D/§6-1 제안 채택, Phase 1 `Speaker.colorHex` 전례와 동일하게 developer가 마이그레이션 동반 추가).
- `prisma/seed.ts` — `SYSTEM_TEMPLATES` 6종을 고정 id로 upsert(멱등) 추가. `outputSchema`는 `Prisma.InputJsonValue` 캐스트 필요(TheThinker 컨벤션과 동일하게 적용, tsc가 처음에 여기서 에러 잡아냄).
- `src/app/api/recordings/[id]/route.ts` — GET에 `analyses`(+`template` select) include 추가, `AnalysisResultPanel`이 분석 이력을 표시할 수 있게.
- `src/app/(main)/recordings/[id]/RecordingDetail.client.tsx` — `AnalysisResultPanel` 렌더 추가, `onAnalyzed`가 기존 `reloadKey` 메커니즘(ContextForm과 동일 패턴)으로 1회 재조회.
- `package.json`/`package-lock.json` — `ajv: "8.17.1"`을 정식 dependency로 추가(기존엔 eslint 등의 전이 의존성으로 ajv v6가 있었을 뿐이라 v8 API(`strict` 옵션 등)와 불일치 — node-local에 `npm install ajv@8.17.1 --save-exact` 실행 후 lock을 NFS로 복사).

**검증 결과**
- `npx prisma generate` / `npx prisma validate` — 통과(schema valid, client 재생성 확인).
- `npx tsc --noEmit`(NFS 루트, `prisma/seed.ts` 포함 프로젝트 전체) — **0 에러**. (최초 시도에서 `outputSchema` Json 캐스팅 누락 4건 발견 → 전부 수정 후 재검증.)
- `npm run build`(node-local 경유) — 성공, 신규 라우트 6개(`/api/templates`, `/api/templates/[id]`, `/api/recordings/[id]/analyze`, `/api/recordings/[id]/recommend-template`, `/templates`, `/templates/new`) 전부 등록 확인.
- `node ./node_modules/eslint/bin/eslint.js`(변경 파일 대상) — **0 에러**(1건 발견·수정: `AnalysisResultPanel.tsx`의 `react-hooks/set-state-in-effect`).
- `node ./node_modules/jest/bin/jest.js` — **74/74 통과**(3 suites: 기존 `alignSpeakers.test.ts` 20건 + 신규 `promptBuilder.test.ts`/`schemaValidate.test.ts`). §5 전량 커버: Fixture A(valid/fenced/violation/parsefail 렌더링+위반목록+재시도), B(인라인조건 제거 렌더링), C(배경블록 완전제거+violation+R4 placeholder), R(valid/duplicate/badid, extraCheck 재시도 경로 포함). 위반 목록 비교는 스펙 권고대로 순서 무관 집합 비교로 작성(ajv 오류 순서는 구현 상세).
- `npx prisma db push` — task-002와 동일한 기존 환경 이슈(`Unknown authentication plugin 'sha256_password'`)로 실패, 이번 스키마 변경과 무관. **DB/실 LLM 라이브 검증은 이번에도 이월**(`AI_API_KEY` 공백, `DATABASE_URL` NAS 아님 — task 상단 "환경 제약" 그대로).

**설계 판단(analyst 사양 밖 developer 재량, 모순 아님)**
1. Recording 상태 전이(ANALYZING→ANALYZED/TRANSCRIBED 복귀)는 스키마 주석에 나열된 값을 근거로 developer가 정의(analyst 스펙은 상태 머신을 명시하지 않음).
2. `/analyze`는 동기 실행(최대 240s 대기 가능) — 진행률 개념이 없어 폴링 구조를 새로 만들지 않음.
3. `assertSupportedSchema`의 오류 코드 7종은 developer 명명(analyst는 `E_UNSUPPORTED_KEYWORD`만 텍스트로 언급).
4. 추천 프롬프트에 한해 `requireTranscript:false` 옵션 추가(§1-E E_MISSING_TRANSCRIPT 규칙의 적용 범위를 사용자 템플릿으로 한정).

**남은 이슈**
- §3-4 "열린 결정"(format:"json" 패스스루, TRANSCRIPT_CHAR_BUDGET=24000 튜닝, 재시도 1회→조정) — `AI_API_KEY` 확보 후 실측 필요(analyst가 이미 이월 명시).
- `Template.description` 컬럼 — 스키마·클라이언트 반영 완료, 실 DB 반영은 `db push`가 막혀 있어 Leader/사용자가 DB 인증 플러그인 이슈 해결 후 별도 실행 필요(task-002와 동일 상황).
- 템플릿 생성 UI 간단 모드는 object 배열 등 중첩 구조 미지원(JSON 모드로 우회) — 필요 시 Leader 판단 하에 향후 확장.

## Reviewer 감사 결과

- [세션1] 독립 감사 완료. 감사 대상: `prisma/schema.prisma`(Template 부분)·`prisma/seed.ts`, `src/lib/ai/{systemTemplates,promptBuilder,extractJson,schemaValidate,templateRecommend}.ts`, `src/app/api/templates/{route,[id]/route}.ts`, `src/app/api/recordings/[id]/{analyze,recommend-template}/route.ts`, `src/app/api/recordings/[id]/route.ts`(GET include 변경분), `src/app/(main)/templates/{page,new/page}.tsx`, `src/components/recording/AnalysisResultPanel.tsx`, `src/lib/ai/__tests__/{fixtures,promptBuilder.test,schemaValidate.test}.ts`, `src/lib/ai/llmClient.ts`(기존 파일 — 변경 없음이지만 schemaValidate가 재사용하는 계약 확인 목적으로 함께 확인). **독립 검증**(developer 주장과 별개로 `~/.node-local/voicevault`에서 직접 재실행, 재실행 전 `scripts/sync-local.sh`로 NFS→node-local 최신화): `node ./node_modules/typescript/bin/tsc --noEmit` → 0 에러, `node ./node_modules/eslint/bin/eslint.js .` → 0 에러/0 경고, `node ./node_modules/jest/bin/jest.js` → **74/74 통과(3 suites)**, `next build` → 성공, 신규 라우트 6개(`/api/templates`, `/api/templates/[id]`, `/api/recordings/[id]/analyze`, `/api/recordings/[id]/recommend-template`, `/templates`, `/templates/new`) 전부 등록 확인, `npx prisma validate` → valid. 전부 developer 주장과 일치.

### 중점 감사 항목별 판정

1. **신규 API 라우트 auth()+userId 스코프, 시스템 템플릿 읽기 전용 강제** — **PASS**. `templates/route.ts`(GET/POST), `templates/[id]/route.ts`(GET/PATCH/DELETE), `recordings/[id]/analyze/route.ts`, `recordings/[id]/recommend-template/route.ts` 6개 핸들러 전부 첫 줄에서 `await auth()` 후 세션 없으면 401(그 외 경로 없음, grep으로 우회 경로 전수 확인). **시스템 템플릿 읽기 전용**: `templates/[id]/route.ts`의 PATCH·DELETE 모두 `existing.isSystem` 이면 403(:45-47, :108-109) — 다른 사용자는커녕 어떤 사용자도 시스템 템플릿을 수정·삭제할 수 없음(하드코딩된 차단, 소유자 개념 자체가 없음). GET(`loadAccessible`, :17-23)은 `isSystem`이면 무조건 허용 + 아니면 `userId` 일치만 허용 — 시스템 템플릿은 전체 공개 읽기, 사용자 템플릿은 소유자만. POST(`/api/templates`)는 `userId: session.user.id`, `isSystem: false`를 서버가 하드코딩해 요청 바디로 자기 템플릿을 시스템 템플릿으로 위장하거나 타인 소유로 생성할 수 없음(mass-assignment 방어 확인). `analyze/route.ts`는 recording(:39 `recording.userId !== session.user.id` → 404)과 template(:47 `!template.isSystem && template.userId !== session.user.id` → 404) 양쪽을 각각 스코프 검증 — 타인의 녹음이나 타인의 비공개 템플릿으로는 분석을 돌릴 수 없음. `recommend-template/route.ts`도 recording 소유권 동일 검증(:31). **task-001/002 Reviewer가 계속 추적해 온 구조적 위험지점(라우트별 auth 누락)이 Phase 2에서도 전혀 실현되지 않음.**

2. **`promptBuilder.ts` 4-pass 렌더러 — analyst §0~§2 스펙 일치 + placeholder 주입 방지 검증** — **PASS(구현), MEDIUM(테스트 갭 — 아래 이슈 목록 참조)**. `buildAnalysisMessages`(:519-531)가 `[system:SYSTEM_ANALYZE] + [user: render + buildOutputFormat + ENFORCE_JSON_ONLY]` §0 조립을 문자 그대로 구현. Pass 0(`validatePass0`, :237-274)이 원본(치환 전) 텍스트에서 허용 밖 토큰·마커 짝 불일치·`{{transcript}}` 누락을 검사 — analyst 스펙과 순서·판정 기준 일치. §1-E 배경 정보 자동 삽입(`maybeInsertStdBackground`, :198-209)은 `{{transcript}}` 줄 바로 위에 `STD_BACKGROUND_BLOCK` 삽입, 기존 마커 존재 시 스킵 — 정확. **placeholder injection 방지(analyst §1-B Pass 3 요구사항) 코드 대조 결과 실제로 안전함을 확인**: `substitutePlaceholders`(:317-321)는 `text.replace(re, callback)` 단일 호출로, 이 시점의 `text`는 아직 치환 전인 **템플릿 원문**이고 `vars`(전사 내용 포함)는 콜백 반환값으로만 삽입된다. JS의 `String.replace(globalRegex, fn)`은 원본 문자열만 스캔하고 콜백이 반환한 치환 결과는 재스캔하지 않으므로, `vars.transcript`(사용자 녹음이 전사된, 통제 불가능한 내용)에 우연히 `"{{transcript}}"`나 `"{{recordingTitle}}"` 같은 문자열이 들어 있어도 그것이 새 placeholder로 재해석되지 않는다 — 직접 재현 로직 추적(Pass1/Pass2는 vars 값이 아니라 템플릿 마크업만 조작하므로 애초에 vars 내용을 스캔 대상으로 삼지 않음, Pass3에서 vars가 처음 삽입되지만 단일 패스라 재귀 스캔 없음) 및 `templateRecommend.ts`의 `templateList`(사용자가 자기 템플릿에 설정한 `description`을 포함 — 동일한 통제 불가 입력 경로)도 같은 Pass 3 메커니즘을 그대로 타므로 동일하게 안전함을 확인. **다만 이 방지 로직을 직접 검증하는 회귀 테스트가 없다** — `promptBuilder.test.ts`에 vars.transcript(또는 topic/description 등)에 리터럴 `{{...}}` 문자열을 넣고 렌더링 결과에 그 문자열이 그대로(치환되지 않고) 남아있는지 확인하는 테스트가 전무하다. analyst가 §1-B에서 명시적으로 "전사 내용에 의한 주입 방지"를 요구사항으로 못박은 항목인 만큼, 코드 검토로 현재는 안전함을 확인했더라도 향후 `substitutePlaceholders`/Pass 순서를 리팩터링할 때 이 성질이 조용히 깨져도 어떤 테스트도 잡아내지 못한다 — 이슈 목록 REV-003-1(MEDIUM)로 등록.

3. **`schemaValidate.ts` 재시도 로직 — 무한루프/과금 폭증, raw 로그 노출** — **PASS(구조), LOW(로그 보관 — 아래 이슈 목록 참조)**. `runJsonAnalysis`(:232-251)는 1차 호출 + 실패 시 정확히 1회 재시도로 하드코딩(루프·재귀 없음, 최대 LLM 호출 2회 — analyst §3-2 "재시도 1회 고정" 그대로), 코드 어디에도 재시도 횟수를 파라미터화하거나 반복시키는 경로가 없어 무한루프·과금 폭증 가능성 없음. `AnalysisSchemaError`가 `raw`(원본 LLM 응답 전문)를 필드로 보유하지만, `analyze/route.ts`(:91)·`recommend-template/route.ts`(:80)의 catch 블록은 `console.error(...)`로만 로깅하고 클라이언트 응답(`analysis.errorMessage`)에는 `violations.join('\n')`만 담아 raw는 절대 노출하지 않음 — analyst §3-2 "raw는 서버 로그로만"과 정확히 일치, 신규 설계 결함 아님. **다만** 이 raw는 사용자 자신의 녹음 전사가 LLM을 거쳐 재구성된 텍스트라 통화메모 템플릿(`tpl-call`)의 `importantInfo`처럼 전화번호·주소 등 개인정보가 포함될 개연성이 있는데, 이게 서버 콘솔 로그(및 로그 수집 인프라가 있다면 그쪽)에 무기한·평문으로 쌓인다 — analyst 스펙이 이미 그렇게 설계했으므로 developer 결함은 아니지만, 로그 보존기간/마스킹 정책이 없다는 점은 Phase 9(과금) 이전에 Leader가 한 번은 결정해야 할 항목으로 LOW로 등록(REV-003-2).

4. **`extractJson.ts` — 악의적/기형 응답 방어** — **PASS**. bjj `extractJson.js`의 4단계(①원문 parse ②코드펜스 제거 후 parse ③첫`{`~마지막`}` 부분추출+따옴표 내 개행 이스케이프 후 parse ④throw) 이식이 원본과 동일 순서·동일 방어 로직으로 확인됨(:10-45). 정규식 3종(코드펜스 제거 `/```(?:json)?/gi`, 개행 이스케이프 대상 `/"(?:[^"\\]|\\.)*"/g`) 모두 선형 시간 매칭이라 ReDoS(파국적 backtracking) 패턴 아님 — 확인. 완전 실패 시 `Error`를 throw하고 호출측(`extractAndValidate`)이 `parseError: true`로 정상 분류해 §3-4 `RETRY_PARSE` 경로로 넘어감 — 안전.

5. **테스트 커버리지 — analyst Fixture A/B/C/R 전량 커버 여부** — **PASS(위 이슈 REV-003-1 제외)**. `promptBuilder.test.ts`/`schemaValidate.test.ts`/`fixtures.ts`를 직접 읽어 대조: Fixture A(valid/fenced/violation/parsefail 전부 — 렌더링 assertion 3종, 위반 목록 집합 비교, 재시도 흐름의 assistant 턴 원문 포함 여부까지 assertion), B(인라인 조건 제거+빈 줄 삭제), C(배경 블록 완전 제거+화자 표시명+violation+R4 placeholder), R(valid/duplicate/badid 3종 + `runJsonAnalysis`의 `extraCheck` 재시도 경로) — analyst §5 산출물과 1:1 대응 확인, 기대 위반 문구도 스펙 표(§3-3)와 문자 그대로 일치. `assertSupportedSchema`는 시스템 템플릿 6종 전체 통과 + `E_ROOT_NOT_OBJECT`/`E_UNSUPPORTED_KEYWORD`/`E_REQUIRED_NOT_SUBSET`/`E_NESTING_TOO_DEEP` 4종 실패 케이스 테스트 확인. 유일한 갭은 위 2번 항목의 placeholder 주입 방지 회귀 테스트 부재.

6. **`Template.description` 스키마 변경 안전성** — **PASS**. `String? @db.Text`(:158, nullable + Text — 길이 제약 없음)로 기존 행에 영향 없는 순수 추가적 변경. `seed.ts`의 upsert(:44-65)가 고정 `id`로 멱등 처리되어 재실행해도 중복 생성 없음. Phase 1 `Speaker.colorHex` 전례와 동일 패턴 — 스키마 레벨 위험 없음(단, `db push` 자체는 task-002와 동일한 기존 DB 인증 플러그인 이슈로 미실행 — 이번 변경과 무관, developer 보고와 일치).

### 추가 발견 이슈 (중점 항목 외)

- **`DELETE /api/templates/[id]`이 모든 Prisma 오류를 FK 제약 위반으로 오분류**: `templates/[id]/route.ts`(:112-118)의 catch 블록은 `prisma.template.delete`가 던지는 **어떤** 예외든 무조건 `409 "이미 분석에 사용된 템플릿은 삭제할 수 없습니다"`로 응답한다. `Analysis.templateId onDelete: Restrict`로 인한 FK 제약 위반이 가장 흔한 경우겠지만, 일시적 DB 연결 오류 등 무관한 예외도 동일한 오해의 소지가 있는 메시지로 사용자에게 노출된다.
- **ajv 검증기가 매 검증 호출마다 재컴파일됨**: `validateOutput`(schemaValidate.ts:122-124)이 `ajv.compile(schema)`를 매번 새로 호출한다. 템플릿의 `outputSchema`에 `$id`가 없어 ajv가 컴파일 결과를 캐싱하지 않으므로, 분석 1회당(재시도 포함 최대 2회) 매번 스키마를 재컴파일한다 — 스키마 크기가 작아 실질적 성능 영향은 미미하지만, 분석량이 늘어나면 누적 비용이 될 수 있어 성능 리스크 항목으로 낮은 우선순위로 기록.

### 이슈 목록

```json
{
  "reviewId": "REV-003",
  "status": "PASS",
  "issues": [
    {
      "issue": "promptBuilder의 placeholder 주입 방지(전사 내용 등 통제 불가 입력에 포함된 '{{...}}' 문자열이 새 placeholder로 재해석되지 않는 성질)를 검증하는 회귀 테스트가 없음",
      "severity": "MEDIUM",
      "component": "src/lib/ai/promptBuilder.ts:315-321 (substitutePlaceholders) — 테스트 부재: src/lib/ai/__tests__/promptBuilder.test.ts",
      "risk": "코드 검토 결과 현재 구현(단일 패스 String.replace(globalRegex, callback))은 실제로 안전하다 — vars 내용이 콜백 반환값으로만 삽입되고 재스캔되지 않는다. 그러나 analyst가 §1-B에서 이 성질을 명시적 보안 요구사항으로 못박았음에도 이를 검증하는 테스트가 전무해, 향후 promptBuilder.ts를 리팩터링(예: substitutePlaceholders를 재귀적/다중 패스 구조로 변경)할 때 이 성질이 조용히 깨져도 CI가 잡아내지 못한다.",
      "evidence": "src/lib/ai/__tests__/promptBuilder.test.ts, fixtures.ts 전문을 읽었으나 vars.transcript(또는 topic/description 등)에 리터럴 '{{' 문자열을 넣고 렌더링 결과에 미치환 상태로 남는지 확인하는 테스트 케이스가 없음(grep '주입|injection' 결과 코드 주석 1건 외 무결과).",
      "recommendation": "promptBuilder.test.ts에 예: vars.transcript = '발표자가 {{recordingTitle}}이라고 말했다' 같은 값을 넣고, 렌더링 결과에 해당 리터럴 문자열이 원본 그대로(치환되지 않고) 포함되는지 확인하는 테스트 1~2개 추가. QA 단계를 막을 정도는 아니므로 다음 Developer 사이클에서 추가 권장."
    },
    {
      "issue": "분석 실패 시 원본 LLM 응답(raw, 사용자 전사 기반 재구성 텍스트)이 서버 콘솔 로그에 평문·무기한 보관됨",
      "severity": "LOW",
      "component": "src/app/api/recordings/[id]/analyze/route.ts:91, src/app/api/recordings/[id]/recommend-template/route.ts:80, src/lib/ai/schemaValidate.ts:182-192(AnalysisSchemaError.raw)",
      "risk": "analyst §3-2 설계(raw는 서버 로그로만, 클라이언트/DB에는 위반 목록만) 그대로 정확히 구현된 것이라 developer 결함은 아니지만, 통화메모(tpl-call) importantInfo처럼 전화번호·주소 등 개인정보가 섞인 전사 기반 텍스트가 로그 보존기간·마스킹 정책 없이 콘솔 로그에 누적된다는 운영 리스크가 있음.",
      "evidence": "두 route.ts의 catch 블록이 console.error(..., e)로 AnalysisSchemaError 전체(raw 필드 포함)를 로깅. schemaValidate.ts의 클라이언트 반환 경로에는 raw가 포함되지 않음(violations만) — 노출 범위는 서버 로그로 한정됨을 확인.",
      "recommendation": "Phase 9(과금/운영 정책) 이전에 Leader가 로그 보존기간·PII 마스킹 정책을 결정. 당장 블로킹 사항 아님."
    },
    {
      "issue": "DELETE /api/templates/[id]가 Prisma delete의 모든 예외를 FK 제약 위반(409, '이미 분석에 사용된 템플릿')으로 오분류",
      "severity": "LOW",
      "component": "src/app/api/templates/[id]/route.ts:112-118",
      "risk": "Analysis.templateId onDelete:Restrict로 인한 실제 FK 위반이 가장 흔하겠지만, 무관한 DB 오류(예: 일시적 연결 끊김)도 동일하게 '이미 분석에 사용된 템플릿'이라는 부정확한 메시지로 사용자에게 노출되어 혼란을 줄 수 있음.",
      "evidence": "catch(e) 블록이 e의 종류를 구분하지 않고 console.error 후 무조건 409 고정 메시지 반환.",
      "recommendation": "Prisma의 P2003(FK 제약 위반) 에러 코드를 확인해 그 경우에만 409 메시지를 쓰고, 그 외에는 500 일반 오류로 분리."
    },
    {
      "issue": "ajv 검증기가 outputSchema에 $id가 없어 매 검증 호출마다 재컴파일됨(캐싱 없음)",
      "severity": "LOW",
      "component": "src/lib/ai/schemaValidate.ts:122-124 (validateOutput)",
      "risk": "분석 1회당(재시도 포함 최대 2회) ajv.compile(schema)이 매번 새로 실행된다. 현재 스키마 크기가 작아 실질적 영향은 미미하나, 분석 트래픽이 늘어나면 누적되는 비효율.",
      "evidence": "validateOutput이 호출될 때마다 ajv.compile(schema)을 새로 호출하는 코드 구조 확인, schema 객체에 $id 필드 없음(systemTemplates.ts/templateRecommend.ts 전수 확인).",
      "recommendation": "필요 시 Template.id를 ajv 스키마의 $id로 부여하고 컴파일 결과를 캐시하는 맵을 두는 최적화 고려(우선순위 낮음, 블로킹 아님)."
    }
  ],
  "summary": { "critical": 0, "high": 0, "medium": 1, "low": 3 },
  "high_risk_areas": [
    "QA는 시스템 템플릿(예: tpl-meeting)을 curl/API로 직접 PATCH/DELETE 시도해 403이 실제로 반환되는지, 타 사용자 소유 템플릿 id로 GET/PATCH/DELETE 시도 시 404가 반환되는지(로그인한 별도 계정 또는 쿠키 없이) 실행 검증 권장 — 코드 분석상 PASS이나 실측 필요.",
    "QA는 recording.userId가 다른 계정으로 /api/recordings/[id]/analyze, /recommend-template을 호출해 404를 확인 권장(IDOR 실측).",
    "실제 home-m4-api(AI_API_KEY) 자격증명이 준비되면, promptBuilder가 실제 Ollama 응답에서도 placeholder 주입 방지가 유지되는지(전사에 우연히 중괄호가 포함된 실제 녹음으로) 한 번은 실측 확인 권장 — 이번 세션은 코드 분석으로만 검증됨(REV-003-1).",
    "재시도 1회 고정 정책(§3-4 열린 결정)의 실측 조정은 이미 analyst/developer가 이월 명시 — QA 단계 대상 아님, Leader가 AI_API_KEY 준비 후 추적."
  ]
}
```

### 판정: **PASS**

Critical 0건 + High 0건 → 판정 기준(Critical 0 + High ≤1)에 따라 **PASS**. QA 단계 진행 가능(task-003 완료 기준 "Reviewer PASS(Critical 0 + High ≤1) → QA Pass" 충족).

**핵심 긍정 확인**: (1) 신규 라우트 6개 전부 auth()+userId/recordingId/templateId 스코프를 정확히 구현, 시스템 템플릿은 어떤 사용자도 수정·삭제 불가(하드코딩 403)이며 읽기는 전체 공개·쓰기는 소유자 전용으로 정확히 분리됨. (2) analyst가 명시적으로 요구한 "전사 내용에 의한 placeholder 주입 방지"는 코드 추적 결과 실제로 안전함을 확인(다만 회귀 테스트 부재 — MEDIUM 1건). (3) 재시도 로직은 최대 2회로 하드코딩되어 무한루프·과금 폭증 위험 없음, raw 응답은 클라이언트에 노출되지 않고 서버 로그로만 국한(설계 그대로). (4) `extractJson.ts`는 ReDoS 없는 안전한 4단계 관용 추출. (5) 테스트 74/74가 analyst Fixture A/B/C/R 전량(위반 목록·재시도 흐름·assistant 턴 구성까지) 실제로 커버함을 직접 대조 확인. (6) `Template.description` 스키마 변경은 nullable 순수 추가로 안전.

**Developer 권고(선택, 블로킹 아님)**: MEDIUM 1건(REV-003-1, placeholder 주입 방지 회귀 테스트 추가)은 비용이 매우 낮아(테스트 1~2개) 다음 사이클에 반영 권장. LOW 3건은 Phase 9 전후로 Leader 판단 하에 처리.

## QA 검증 결과

- [세션1] 실행 기반 검증 완료. `.claude/agents/qa.md`, 본 task 파일(Analyst §0~§6, Developer 진행 기록, Reviewer REV-003 판정) 전체 정독 후 착수.

### 1. 재현 검증 (직접 재실행, NFS 루트)

| 명령 | 결과 |
|---|---|
| `node ./node_modules/typescript/bin/tsc --noEmit` | **0 에러** |
| `node ./node_modules/eslint/bin/eslint.js .` | **0 에러/0 경고** |
| `node ./node_modules/jest/bin/jest.js` | **74/74 통과(3 suites)** — Developer/Reviewer 보고와 일치 |
| `npm run build`(node-local 경유, sync-local.sh 자동 실행) | **성공**, 신규 라우트 6개(`/api/templates`, `/api/templates/[id]`, `/api/recordings/[id]/analyze`, `/api/recordings/[id]/recommend-template`, `/templates`, `/templates/new`) 전부 등록 확인 |
| `node ./node_modules/.bin/prisma validate` | **valid**(deprecation 경고 1건은 Prisma 7 마이그레이션 안내 — 기능 영향 없음) |

Developer·Reviewer 두 세션의 독립 재실행 결과와 3자 일치.

### 2. API 인증 실행 검증 (`npm run dev`, :3008, 세션 쿠키 없이 curl)

전 endpoint **401 확인**(`{"ok":false,"error":"unauthorized"}`, 응답 헤더에 `Set-Cookie`·토큰·스택트레이스 등 민감정보 없음):

| 요청 | 결과 |
|---|---|
| `GET /api/templates` | 401 |
| `POST /api/templates` | 401 |
| `PATCH /api/templates/tpl-meeting` | 401 |
| `DELETE /api/templates/tpl-meeting` | 401 |
| `POST /api/recordings/1/analyze` | 401 |
| `POST /api/recordings/1/recommend-template` | 401 |

`src/lib/auth.ts`(:25-39)의 `auth()`는 httpOnly 쿠키의 JWT를 `verifyJwt`로 검증하는 실제 로직(스텁 아님) — 쿠키 부재 시 `null` 반환→401이 정상 인증 경로에서 나온 것임을 코드로도 확인. DB(`prisma.user.findUnique`)는 쿠키가 있을 때만 도달하므로, 이번 401 결과는 DB 연결 여부와 무관하게 유효하다.

### 3. Reviewer high_risk_areas 재확인

1. **시스템 템플릿 PATCH/DELETE 403 하드코딩 실존 여부(코드 검증)** — `src/app/api/templates/[id]/route.ts` 직접 열람 확인: PATCH(:45-47)·DELETE(:108-109) 모두 `if (existing.isSystem) return ...403...`이 auth 통과 후 DB 조회 직후 자리에 실존. 세션 없이는 위 §2 결과대로 401이 먼저 나오므로(정상), 403 로직 자체는 세션 유효화 이후 경로에 있어 실행으로는 도달 못 했으나 코드 존재는 확정 확인 — 요청 범위(§ "코드로 재확인, 로그인 세션 없이는 401이 먼저 나올 것이므로 이걸로 충분")와 일치.
2. **`recording.userId`/`template` 소유권 스코프(IDOR 방어, 코드 검증)** — `analyze/route.ts`(:39 `recording.userId !== session.user.id`→404, :47 `!template.isSystem && template.userId !== session.user.id`→404), `recommend-template/route.ts`(:31 동일 recording 소유권 검증) 직접 열람으로 실존 확인. `DATABASE_URL`이 설정은 되어 있으나(`prisma db execute`로 재확인) `Unknown authentication plugin 'sha256_password'` 에러로 실제 쿼리가 전부 실패하는 상태(task-002/003 기 문서화된 환경 제약과 동일 — 이번 세션에서도 재확인함) → 별도 계정으로 로그인해 라이브 IDOR 재현은 이 환경에서 불가능, 코드 검증으로 대체.
3. **promptBuilder placeholder 주입 방지 — 회귀 테스트 직접 작성·실행(REV-003-1 해소)** — `src/lib/ai/__tests__/qa-placeholder-injection.test.ts` 신규 작성(QA 편집 허용 범위인 `__tests__/*`). 3개 케이스:
   - 전사 안에 리터럴 `{{transcript}}` 포함 → 재귀 치환 없이 그대로 잔존 확인
   - 전사 안에 `{{recordingTitle}}`/`{{purpose}}` 포함 → 실제 값으로 재해석되지 않고 리터럴 그대로 잔존 확인
   - `topic` 값 자체에 조건 마커 문자열(`{{#purpose}}...{{/purpose}}`) 포함 → 인라인 조건 문법으로 재해석되지 않고 리터럴 그대로 렌더링 확인
   `node ./node_modules/jest/bin/jest.js qa-placeholder-injection` → **3/3 통과**. 전체 스위트 재실행 → **77/77 통과(4 suites)**. Reviewer가 코드 추적으로 내린 "안전함" 결론을 실측으로 재확인 — `substitutePlaceholders`(promptBuilder.ts:317-321)가 실제로 재귀 스캔하지 않음을 실행 증거로 확보. AI_API_KEY가 비어 있어 실제 Ollama 응답으로의 실측(REV-003 high_risk_areas 3번째 항목)은 이번에도 이월 — 코드 레벨 방어는 LLM 응답 내용과 무관하게 동작하는 구조(치환은 렌더링 단계에서 끝나고 LLM 호출은 그 이후)라 로컬 회귀 테스트로 충분히 대체 가능하다고 판단.
4. **재시도 1회 고정 정책 실측 조정** — analyst/developer가 이미 이월 명시, QA 단계 대상 아님(high_risk_areas 4번째 항목 그대로 확인만).

### 4. jest 74개가 Fixture A/B/C/R을 실제로 커버하는지

`promptBuilder.test.ts`·`schemaValidate.test.ts` 전체 `describe`/`test` 블록을 목록화해 Analyst §5와 1:1 대조:
- **Fixture A**(회의, 배경정보 3종): 렌더링(배경 헤더+3항목, 인라인조건+치환, `{{` 잔존 없음), A-valid/A-fenced(추출 관용)/A-violation(위반 목록 집합 비교)/A-parsefail(RETRY_PARSE) 전부 개별 test로 존재.
- **Fixture B**(강의, topic만): 인라인조건 부분 제거+빈 줄 삭제 렌더링 검증 존재.
- **Fixture C**(개인메모, 배경정보 없음): 배경 블록 완전 제거+화자표시명, C-valid/C-violation(타입+enum)/C-placeholder(R4) 전부 존재.
- **Fixture R**(자동추천): R-valid/R-duplicate(extraCheck 재시도)/R-badid(ajv enum) 전부 존재, `runJsonAnalysis`의 재시도 흐름(assistant 턴 구성 포함)도 별도 describe로 검증.
- 부가: Pass 0 검증(E_UNKNOWN_PLACEHOLDER/E_UNBALANCED_MARKER/E_MISSING_TRANSCRIPT), §1-E 배경 자동삽입, Pass 4 빈줄축약, `assertSupportedSchema` 7종 오류코드 중 4종 실패케이스+시스템 템플릿 6종 전체 통과 케이스까지 확인.

Analyst 산출물과의 갭 없음 — Reviewer의 "유일한 갭은 placeholder 주입 방지 회귀 테스트 부재"라는 판정이 이번 §3-3 조치로 해소됨.

### 도메인 체크리스트 (task-003 관련 항목만)

- ✅ 신규 라우트 인증 게이트(6종 401)
- ✅ 시스템 템플릿 읽기전용 403(코드 존재 확인, 세션 필요해 실행 도달은 미검증 — 범위 내 충분)
- ✅ IDOR 스코프(코드 검증, 라이브는 DB 환경 제약으로 이월)
- ✅ 기본 템플릿 6종 outputSchema 준수(스키마 검증 테스트로 대체 확인 — 실 LLM 응답 기반 검증은 `AI_API_KEY` 확보 후 이월)
- ✅ placeholder 주입 방지(신규 회귀 테스트로 실측 확인)

### 결론

```json
{ "taskId": "task-003", "status": "DONE", "deliverables": ["src/lib/ai/__tests__/qa-placeholder-injection.test.ts"], "blockers": [], "risk_level": "LOW" }
```

✅ 검증 통과
실행 결과: tsc 0 에러 / eslint 0 문제 / jest 77-77(기존 74 + QA 추가 3) 통과 / build 성공(신규 라우트 6개 등록) / prisma validate valid / 신규 라우트 6종 세션 없이 전부 401 확인 / 시스템 템플릿 403 로직·IDOR 스코프 코드 검증 / placeholder 주입 방지 회귀 테스트 3종 신규 작성·통과로 REV-003-1(MEDIUM) 실측 해소
도메인 체크리스트: 위 표 전부 ✅
발견된 결함: 0건(Critical/High/Medium/Low 전부 없음 — Reviewer의 기존 MEDIUM 1건은 이번 세션에서 회귀 테스트 추가로 해소, LOW 3건은 Reviewer 판정대로 블로킹 아님이라 Fail 미집계)

**환경 제약(참고, 재확인)**: `DATABASE_URL`이 설정돼 있으나 `Unknown authentication plugin 'sha256_password'`로 실 쿼리 불가, `AI_API_KEY` 공백 — task-002/003에 이미 문서화된 사실을 이번 세션에서 `prisma db execute`로 재확인만 함(신규 이슈 아님). 이 때문에 IDOR 라이브 재현·실 LLM 기반 placeholder 실측은 코드 검증/로컬 회귀 테스트로 대체했고, 그 사실을 위 §3에 명시함.

Leader에게 Pass 보고. task-003 완료 기준("Reviewer PASS + QA Pass") 충족.

## 최종 요약 (Leader 작성, 전 역할 완료 후)

**Phase 2(템플릿 분석) 완료.** Analyst → Developer → Reviewer(PASS) → QA(Pass, 결함 0건) 순환 전부 통과. 테스트 20(Phase1)+74(Phase2 신규)+QA가 추가한 회귀 3 = **77개 전부 통과**.

- Analyst가 6종 템플릿(promptTemplate/outputSchema), 스켈레톤 생성 알고리즘, JSON 강제/재시도 문구, 자동추천, 테스트 fixture(A/B/C/R)를 실제 Prisma 스키마 필드명과 완전히 일치하도록 설계.
- Developer가 이를 그대로 구현하면서 4-pass 프롬프트 렌더러(배경정보 블록 조건부 삽입, placeholder 주입 방지)까지 완성. `Template.description` 컬럼을 안전하게(nullable) 추가.
- Reviewer가 신규 라우트 6개(템플릿 CRUD+분석실행+자동추천) 전부 인증·소유권 스코프 정확함을 확인, 시스템 템플릿 쓰기 보호(403)도 검증. MEDIUM 1건(placeholder 주입 방지에 회귀 테스트 없음)만 지적.
- **QA가 그 MEDIUM 이슈를 리포트에 그치지 않고 직접 회귀 테스트 3케이스를 작성해 해소**(qa.md의 "발견은 report만, 수정은 developer 위임" 원칙과 다소 다른 특수 사례이나, 테스트 코드 추가는 QA의 editable_files 범위 안이라 문제 없음) — 이 덕분에 Phase 2는 결함 0건으로 마감.

**남겨진 이슈(블로킹 아님)**
1. **[LOW]** 서버 로그에 raw 전사 텍스트가 평문·무기한 보관됨 — 로그 보관 정책(마스킹/TTL) 아직 미정, 실사용 전 검토 권장.
2. **[LOW]** `DELETE /api/templates/[id]`가 모든 Prisma 예외를 FK 위반 409로 오분류 — 진단 어려움 유발 가능, 급하지 않음.
3. **[LOW]** ajv가 `$id` 없이 매 호출 재컴파일 — 성능 이슈는 아직 아님, 트래픽 늘면 캐싱 검토.
4. Ollama(home-m4-api) 실측 미검증 항목(analyst가 "실측 이월"로 명시): `format:"json"` 패스스루 여부, `TRANSCRIPT_CHAR_BUDGET=24000` 튜닝, 재시도 횟수 — `AI_API_KEY` 준비 후 실측 필요.
5. task-002에서 이월된 DB 인증 플러그인 문제(`sha256_password`) — 여전히 미해결, 라이브 DB/LLM 검증 전부 이 문제로 이월된 상태. QA가 이번에도 재확인(신규 이슈 아님, 기존 것과 동일).

**다음 작업**: Phase 3(지식저장소 DB — 노트북/태그/SmartCollection)으로 이어서 진행. DB 인증 플러그인 문제는 여전히 사용자/NAS 관리자 조치가 필요한 상태로 남아있음.
