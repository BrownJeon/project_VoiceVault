/**
 * 마인드맵 생성 프롬프트 — task-009 "Analysis 결과 기반 마인드맵 생성 프롬프트
 * (`llmClient.ts` 사용, `resultJson` → 트리 구조 JSON) + `MindMap.dataJson` 저장".
 *
 * (task 문서는 필드명을 `MindMap.treeJson`으로 적었지만 `prisma/schema.prisma`의 실제
 * 컬럼명은 `dataJson`이다 — 이 파일은 스키마를 따르고, 저장은 API 라우트가 `dataJson`에
 * 한다. Leader/Reviewer 확인 필요 항목으로 진행 기록에 남긴다.)
 *
 * `schemaValidate.ts`의 `runJsonAnalysis`(추출 관용 + ajv 검증 + 1회 재시도)를 그대로
 * 재사용한다. `formatter.ts`(이메일 포맷팅)와 달리 여기서는 `validateOutput`의 R4
 * placeholder 잔존 검사가 오탐할 걱정이 없다 — 마인드맵 title은 일반 텍스트라 `^<.+>$`
 * (통째로 꺾쇠로 감싸인 문자열) 패턴과 우연히 일치할 가능성이 사실상 없기 때문이다.
 */
import { chatMessages, type LlmMessage } from '@/lib/ai/llmClient'
import { runJsonAnalysis } from '@/lib/ai/schemaValidate'
import {
  capMindMapTree,
  MINDMAP_MAX_CHILDREN,
  MINDMAP_MAX_DEPTH,
  MINDMAP_TITLE_MAX_LEN,
  type MindMapNode,
} from '@/lib/ai/mindmapTree'

const RESULT_JSON_CHAR_BUDGET = 12_000

const SYSTEM_MINDMAP = `너는 음성 녹음 분석 결과를 마인드맵 트리로 요약하는 엔진이다.
어떤 경우에도 응답은 JSON 객체 하나뿐이다 — 인사말, 설명, 마크다운을 붙이지 않는다.
분석 결과(JSON)에 있는 사실만 사용한다 — 없는 내용을 지어내지 않는다.
각 노드는 title(문자열)과 children(배열) 두 키만 갖는다 — id 등 다른 키를 추가하지 않는다.
루트 노드의 title은 녹음 제목이나 핵심 주제를 압축한 짧은 문구다.
각 자식 노드는 분석 결과의 상위 항목(섹션·카테고리) 하나씩을 대표하고, 그 아래 손자
노드는 해당 항목의 세부 사실 하나씩을 대표한다. 트리는 최대 ${MINDMAP_MAX_DEPTH}단계, 각
노드의 자식은 최대 ${MINDMAP_MAX_CHILDREN}개로 간결하게 구성한다. title은 한국어 짧은
문구로 작성한다(문장 전체를 옮기지 않는다).`

/** ajv용 JSON Schema. 재귀 트리 구조를 `$ref: '#'`(루트 자기 참조)로 표현한다 — ajv는
 *  draft-07 방식으로 이를 지원하며, 별도 `$defs`/`definitions` 분리가 필요 없다.
 *
 *  `maxItems`/`maxLength`는 `mindmapTree.ts`의 `capMindMapTree` 상한과 반드시 같은
 *  상수를 참조한다 — 값이 갈라지면(예: 스키마 8개, cap 10개) LLM이 cap 기준으로는
 *  정상인 트리를 만들어도 ajv가 먼저 거부해 불필요한 재시도·실패를 유발한다(단위테스트로
 *  실측한 회귀 — `mindmapPrompt.test.ts`).
 *
 *  같은 논리가 `required`에도 그대로 적용된다 — 이 스키마는 `$ref: '#'` 재귀라
 *  `required: ['title','children']`이면 **말단 노드까지** `children: []`를 명시하도록
 *  강제하는데, 프롬프트는 그것을 한 번도 지시하지 않는다. 그리고 `capMindMapTree`가
 *  `Array.isArray(node?.children) ? node.children : []`(mindmapTree.ts:43)로 누락을 이미
 *  정규화하므로 스키마가 앞서 거부할 이유가 없다 — 거부하면 cap 기준으로는 정상인 트리에
 *  불필요한 재시도·실패만 유발한다. 실데이터 실측에서 마인드맵 4회 중 2회가 정확히 이
 *  `/children/0/children/0: 필수 필드 'children' 누락`으로 502가 됐다(task-036). 그래서
 *  `required`는 `['title']`만 남긴다. */
export const MINDMAP_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['title'],
  properties: {
    title: { type: 'string', minLength: 1, maxLength: MINDMAP_TITLE_MAX_LEN },
    children: { type: 'array', maxItems: MINDMAP_MAX_CHILDREN, items: { $ref: '#' } },
  },
} as const

function truncateJson(json: unknown): string {
  const raw = JSON.stringify(json ?? {}, null, 2)
  return raw.length > RESULT_JSON_CHAR_BUDGET
    ? `${raw.slice(0, RESULT_JSON_CHAR_BUDGET)}\n...[중략: 분량 제한으로 일부 생략]`
    : raw
}

export function buildMindMapMessages(recordingTitle: string, templateName: string, resultJson: unknown): LlmMessage[] {
  const userContent = `## 녹음 제목
${recordingTitle}

## 분석 템플릿
${templateName}

## 분석 결과 (JSON)
${truncateJson(resultJson)}

위 분석 결과를 마인드맵 트리(JSON)로 요약하라.`

  return [
    { role: 'system', content: SYSTEM_MINDMAP },
    { role: 'user', content: userContent },
  ]
}

/** `Analysis.resultJson` → 마인드맵 트리. ajv 검증 통과 후 `capMindMapTree`로 깊이·폭·전체
 *  노드 수를 한 번 더 강제한다. 재시도까지 실패하면 `AnalysisSchemaError`를 던진다
 *  (`runJsonAnalysis` 계약 그대로) — 호출부가 502로 응답한다. */
export async function generateMindMapTree(
  recordingTitle: string,
  templateName: string,
  resultJson: unknown,
  chatFn: typeof chatMessages = chatMessages,
): Promise<MindMapNode> {
  const messages = buildMindMapMessages(recordingTitle, templateName, resultJson)
  const result = await runJsonAnalysis({
    messages,
    schema: MINDMAP_SCHEMA,
    callOpts: { temperature: 0.2 }, // 상한은 llmBudget이 프롬프트 길이에서 유도(task-021)
    chatFn,
  })
  return capMindMapTree(result.data as MindMapNode)
}
