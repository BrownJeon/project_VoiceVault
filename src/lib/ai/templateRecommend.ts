/**
 * 템플릿 자동 추천 — task-003 analyst §4. 전사 완료 직후 batch 레인(우선순위 낮음, 실패해도
 * 비블로킹 — 추천 없음으로 폴백)에서 실행한다. §0의 조립·검증·재시도 파이프라인을 그대로
 * 재사용한다(별도 코드 경로 금지) — `runJsonAnalysis`(schemaValidate.ts)에 이 파일의
 * messages/schema/extraCheck만 다르게 넘긴다.
 */
import {
  formatTranscriptLines,
  renderPromptTemplate,
  SYSTEM_ANALYZE,
  type AnalysisLlmMessage,
  type BuildVarsRecording,
  type BuildVarsSegment,
  type BuildVarsSpeaker,
} from './promptBuilder'
import { categoryLabel } from './systemTemplates'

const RECOMMEND_ALLOWED_PLACEHOLDERS = new Set(['recordingTitle', 'speakerCount', 'topic', 'purpose', 'transcriptHead', 'templateList'])

/** analyst §4 추천 프롬프트(코드 상수 — DB 저장 아님). */
export const RECOMMEND_PROMPT = `너는 녹음 전사에 가장 알맞은 분석 템플릿을 고르는 분류기다.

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
- 어느 것도 잘 맞지 않으면 가장 가까운 2개를 고르되 reason에 확신이 낮음을 명시하라.`

const TRANSCRIPT_HEAD_BUDGET = 1_500

/** 전사 앞부분 1,500자, 줄 단위 스냅, 절단 시 표시 부착(analyst §4). `promptBuilder`의
 *  {{transcript}}용 24,000자 budget과 별개 규칙이라 여기서 따로 구현한다. */
export function buildTranscriptHead(fullTranscriptText: string): string {
  if (fullTranscriptText.length <= TRANSCRIPT_HEAD_BUDGET) return fullTranscriptText
  let head = fullTranscriptText.slice(0, TRANSCRIPT_HEAD_BUDGET)
  const nl = head.lastIndexOf('\n')
  if (nl !== -1) head = head.slice(0, nl)
  return `${head}\n...(이후 생략)`
}

export interface RecommendCandidate {
  id: string
  name: string
  description: string | null
  category: string
}

/** `- id: <id> | 이름: <name> | 설명: <description ?? category 한글명>`(analyst §4). */
export function buildTemplateListText(candidates: RecommendCandidate[]): string {
  return candidates
    .map((c) => `- id: ${c.id} | 이름: ${c.name} | 설명: ${c.description ?? categoryLabel(c.category)}`)
    .join('\n')
}

export interface RecommendMessagesResult {
  messages: AnalysisLlmMessage[]
  schema: object
}

/** §4 추천 outputSchema — enum에 후보 id를 동적으로 주입해 존재하지 않는 id를 스키마
 *  단계에서 차단한다. */
export function buildRecommendSchema(candidateIds: string[]): object {
  return {
    type: 'object',
    properties: {
      recommendations: {
        type: 'array',
        minItems: 2,
        maxItems: 2,
        description: '추천 템플릿 2개 (1순위 먼저)',
        items: {
          type: 'object',
          properties: {
            templateId: { type: 'string', enum: candidateIds, description: '후보 목록의 템플릿 id' },
            reason: { type: 'string', minLength: 1, description: '이 템플릿을 고른 근거 한 문장' },
          },
          required: ['templateId', 'reason'],
          additionalProperties: false,
        },
      },
    },
    required: ['recommendations'],
    additionalProperties: false,
  }
}

/** 후처리 검사(ajv로 못 잡는 것) — 두 추천 항목의 templateId가 동일하면 위반으로 취급해
 *  §3-4 재시도 경로에 태운다(analyst §4). `runJsonAnalysis`의 `extraCheck`로 주입한다. */
export function recommendDuplicateCheck(data: unknown): string[] {
  const recs = (data as { recommendations?: { templateId?: unknown }[] } | null)?.recommendations
  if (
    Array.isArray(recs) &&
    recs.length === 2 &&
    typeof recs[0]?.templateId === 'string' &&
    recs[0].templateId === recs[1]?.templateId
  ) {
    return ['/recommendations: templateId 두 항목이 동일함 — 서로 다른 템플릿 2개를 골라야 함']
  }
  return []
}

/** 추천용 messages+schema를 조립한다(§0 파이프라인 재사용 — system은 분석 경로와 동일한
 *  `SYSTEM_ANALYZE`를 쓴다: "JSON 객체 하나만" 등 공통 규범이 그대로 적용되기 때문). */
export function buildRecommendMessages(
  recording: Pick<BuildVarsRecording, 'title' | 'topic' | 'purpose'>,
  speakers: BuildVarsSpeaker[],
  segments: BuildVarsSegment[],
  candidates: RecommendCandidate[],
): RecommendMessagesResult {
  const fullTranscript = formatTranscriptLines(segments)
  const vars = {
    recordingTitle: recording.title,
    recordedAt: '',
    speakerList: '',
    transcript: '',
    topic: (recording.topic ?? '').trim(),
    purpose: (recording.purpose ?? '').trim(),
    issues: '',
    speakerCount: String(speakers.length),
    transcriptHead: buildTranscriptHead(fullTranscript),
    templateList: buildTemplateListText(candidates),
  }

  const rendered = renderPromptTemplate(RECOMMEND_PROMPT, vars, {
    allowedPlaceholders: RECOMMEND_ALLOWED_PLACEHOLDERS,
    requireTranscript: false,
  })

  const candidateIds = candidates.map((c) => c.id)
  return {
    messages: [
      { role: 'system', content: SYSTEM_ANALYZE },
      { role: 'user', content: rendered },
    ],
    schema: buildRecommendSchema(candidateIds),
  }
}
