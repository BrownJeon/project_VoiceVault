/**
 * 전사 교정(오인식 검출) 프롬프트 — task-038 P1. 문안은 task-038 §8-A Analyst 확정본 그대로다.
 *
 * ## `buildAnalysisMessages`를 재사용하지 않는 이유
 *
 * 그쪽은 mustache 렌더(사용자 템플릿) + `truncateTranscript`에 묶여 있다. 후자가 24,000자를
 * 넘으면 **전사 가운데를 잘라낸다** — 요약이 목적인 분석 경로에서는 허용되지만, 교정은 전
 * 구간을 빠짐없이 봐야 하므로 그 경로를 그대로 쓸 수 없다. 대신 **조립 3단 관례는 그대로
 * 복제**한다: `[system] + [user: 본문 + buildOutputFormat(schema) + ENFORCE_JSON_ONLY]`.
 *
 * ## SYSTEM 2번째 줄은 글자 그대로 복사한 것이다 — 재서술 금지
 *
 * task-037에서 `SYSTEM_ANALYZE`에만 있던 *"어떤 경우에도 응답은 JSON 객체 하나뿐이다 —
 * 인사말, 설명, 마크다운을 붙이지 않는다"* 문장이 `SYSTEM_MINDMAP`·`SYSTEM_FORMAT`에는 없어서
 * 실데이터 12회 중 4회가 사용자에게 **502**로 보였다(공유 1차 시도는 JSON이 아니라 마크다운
 * 문서를 반환). 30초 검증 녹음에서는 6/6 통과라 **테스트 데이터로는 영원히 안 잡히는 종류**였다.
 * 그래서 이 줄은 `promptBuilder.ts`의 `SYSTEM_ANALYZE` 2번째 줄에서 그대로 옮긴 검증된 문장이다.
 *
 * 3번째 줄(키 명시)은 같은 라운드의 두 번째 교훈이다 — `additionalProperties: false`를 유지하는
 * 이상 **스키마가 요구하는 키를 프롬프트가 직접 말해야** 한다(마인드맵은 이 문장이 없어 모델이
 * 전 노드에 `id`를 붙여 ajv 0/7 → 문장 추가 후 14/14가 됐다).
 */
import { chatMessages, type LlmMessage } from '@/lib/ai/llmClient'
import { runJsonAnalysis, type ChatFn } from '@/lib/ai/schemaValidate'
import { buildOutputFormat, ENFORCE_JSON_ONLY, type JsonSchemaNode } from '@/lib/ai/promptBuilder'
import {
  PROOFREAD_MAX_ITEMS_PER_BATCH,
  renderContextLine,
  renderTargetLine,
  type ProofreadBatch,
} from '@/lib/recordings/proofreadBatches'

/** task-038 §8-A 확정 문안(1,152자·17줄). 줄바꿈까지 그대로다 — 각 줄이 왜 있는지는 §8-C의
 *  실데이터 어휘 표가 근거다. 임의로 다듬지 말 것. */
export const SYSTEM_PROOFREAD = `너는 음성 인식(STT) 전사에서 잘못 인식된 단어를 찾아내는 교정 엔진이다.
어떤 경우에도 응답은 JSON 객체 하나뿐이다 — 인사말, 설명, 마크다운을 붙이지 않는다.
items의 각 항목은 seg, original, suggested, reason, confidence 다섯 키만 갖는다 — id, line, text 등 다른 키를 추가하지 않는다.
전사는 번호가 붙은 줄(보고 대상)과 "(문맥)" 접두어가 붙은 줄(앞뒤 참고용)로 주어진다. 문맥 줄은 판단에만 쓰고 절대 보고하지 않는다.
보고 조건: 그 단어를 그대로 두면 문맥상 의미가 성립하지 않고, 발음이 비슷한 다른 단어로 바꾸면 자연스러워지는 경우만 보고한다. 두 조건을 모두 만족하지 않으면 보고하지 않는다.
다음은 보고하지 않는다:
- 인명·지명·조직명·상표 등 고유명사. 같은 사람 이름이 조금씩 다르게 적힌 것도 보고하지 않는다.
- 분야 전문용어·기술명·외래어 음차. 낯선 단어라는 이유만으로는 보고하지 않는다. 단, 같은 전사 안에서 같은 말이 다른 형태로도 나타나거나(예: "도복"과 "도목"), 녹음 정보의 분야에서 널리 쓰이는 용어를 잘못 들은 것이 분명하면 보고한다.
- 구어체·축약·방언·비문·명령형·반말 등 말투. 문법이 어색해도 뜻이 통하면 보고하지 않는다.
- 말더듬·간투사·감탄사·웃음·되풀이("어", "아", "자", "이렇게"의 반복 등).
- 맞춤법·띄어쓰기·문장부호·숫자 표기.
- 문장이 도중에 잘린 것, 짧은 외마디, 같은 문장이 여러 줄에 반복된 것.
- 뜻을 알 수 없는 외국어·기호 조각. 원래 무슨 말이었는지 알 수 없으면 보고하지 않는다.
original은 해당 줄 텍스트 안에 그대로 들어 있는 연속된 조각을 글자 그대로 옮긴다 — 줄 전체가 아니라 잘못된 단어(필요하면 조사까지)만 최소 범위로 잡는다.
suggested는 original과 발음이 비슷해야 한다. 발음이 다른 "더 나은 표현"이나 문장 다듬기는 제안하지 않는다. original과 같은 값은 보고하지 않는다.
confidence: HIGH = 문맥이 명백히 깨지고 대체어가 하나로 특정된다 / MEDIUM = 의심은 되지만 대체어가 여럿이거나 분야 지식에 의존한다 / LOW = 근거가 약하다.
확실한 것만 보고한다. 의심스러운 곳이 없으면 items를 빈 배열로 둔다.`

/**
 * ajv 스키마(task-038 §8-A 확정형).
 *
 * `required`는 `seg`/`original`/`suggested`만 둔다 — `reason`/`confidence`는 후처리
 * (`normalizeProofreadItems`)가 정규화하므로 느슨하게 받는다(task-037 항목 2 관례: 모델이
 * 스키마에 없는 키를 붙이거나 있는 키를 빠뜨리는 것을 ajv로 죽이지 않는다).
 *
 * 루트 `items`는 **필수**다 — 빈 결과가 `{"items":[]}`로 고정돼야 `ENFORCE_JSON_ONLY`의
 * "required는 내용이 없어도 빈 배열로 반드시 포함" 규칙과 맞물린다.
 *
 * `maxItems`는 서버 절단과 **같은 상수**를 공유한다(값이 갈라지면 ajv가 먼저 거부해 헛재시도).
 */
export const PROOFREAD_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['items'],
  properties: {
    items: {
      type: 'array',
      maxItems: PROOFREAD_MAX_ITEMS_PER_BATCH,
      description: '잘못 인식된 것으로 의심되는 단어 목록. 없으면 빈 배열',
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['seg', 'original', 'suggested'],
        properties: {
          seg: { type: 'integer', description: '보고 대상 줄 번호(줄 앞의 숫자, 1부터)' },
          original: { type: 'string', minLength: 1, description: '해당 줄 텍스트에 글자 그대로 들어 있는 잘못된 조각' },
          suggested: { type: 'string', minLength: 1, description: 'original과 발음이 비슷한 올바른 단어' },
          reason: { type: 'string', description: '왜 잘못 인식됐다고 보는지 한 문장' },
          confidence: { type: 'string', enum: ['HIGH', 'MEDIUM', 'LOW'], description: '확신도' },
        },
      },
    },
  },
} as const

/**
 * 프롬프트에 싣는 녹음 메타.
 *
 * **`## 녹음 정보` 블록은 계획서에 없던 추가다(Analyst §8-A 근거)**: 계획의 동기 사례
 * `싱글렉→싱글셋` 자체가 *외래어 기술명*이라 제외 목록에 그대로 걸린다. 모델이 "이 분야
 * 용어를 잘못 들은 것"이라는 예외 조항을 쓰려면 **분야를 알아야** 하는데, 라이브 6건 중
 * `topic`이 있는 건이 1건뿐이고 `issues`는 0건이다. **제목**(`20260831_주짓수수업`)이
 * 유일하게 항상 있는 분야 신호라 제목은 무조건 넣는다. `purpose`는 분야 정보가 아니라 뺀다.
 * 비용은 최대 ~150자.
 */
export interface ProofreadRecordingInfo {
  title: string
  topic?: string | null
  issues?: string | null
}

function buildRecordingInfoBlock(info: ProofreadRecordingInfo): string {
  const lines = ['## 녹음 정보', `- 제목: ${info.title}`]
  const topic = info.topic?.trim()
  const issues = info.issues?.trim()
  if (topic) lines.push(`- 주제: ${topic}`)
  if (issues) lines.push(`- 사전 키워드: ${issues}`)
  return lines.join('\n')
}

/** 묶음 본문 — 문맥(앞) → 번호 줄 → 문맥(뒤). 번호는 묶음 안에서 1부터. */
export function renderBatchBody(batch: ProofreadBatch): string {
  const lines: string[] = []
  for (const seg of batch.leading) lines.push(renderContextLine(seg))
  batch.targets.forEach((seg, i) => lines.push(renderTargetLine(seg, i + 1)))
  for (const seg of batch.trailing) lines.push(renderContextLine(seg))
  return lines.join('\n')
}

export function buildProofreadMessages(info: ProofreadRecordingInfo, batch: ProofreadBatch): LlmMessage[] {
  const userContent = [
    buildRecordingInfoBlock(info),
    '',
    '## 전사 (번호 줄만 검사 대상)',
    renderBatchBody(batch),
    '',
    '위 번호 줄에서 잘못 인식된 단어를 찾아라.',
    '',
    buildOutputFormat(PROOFREAD_SCHEMA as unknown as JsonSchemaNode),
    '',
    ENFORCE_JSON_ONLY,
  ].join('\n')

  return [
    { role: 'system', content: SYSTEM_PROOFREAD },
    { role: 'user', content: userContent },
  ]
}

/** LLM이 돌려준 항목(검증 통과 직후 — 아직 정규화·폐기 판정 전). */
export interface RawProofreadItem {
  seg: number
  original: string
  suggested: string
  reason?: unknown
  confidence?: unknown
}

/**
 * 묶음 1개 검출. `resolveTimeoutMs`는 **호출자가 주입한다** — 백그라운드 경로는 시도마다
 * 예산을 다시 계산해야 하기 때문이다(재시도 프롬프트가 1차보다 ≈9,000자 크다).
 *
 * `chatFn` 기본 인자 노출은 `mindmapPrompt.generateMindMapTree` 관례다 — 테스트가 공용
 * home-m4-api를 실제로 부르지 않고 완결 검증할 수 있게 하는 유일한 지점이다.
 *
 * **계획서 시그니처와 다른 점**: 계획은 `detectProofreadBatch(batch, resolveTimeoutMs, chatFn)`
 * 이었지만 `## 녹음 정보` 블록(위 근거)이 추가되면서 `info`가 필요해져 첫 인자로 받는다.
 */
export async function detectProofreadBatch(
  info: ProofreadRecordingInfo,
  batch: ProofreadBatch,
  resolveTimeoutMs: (messages: LlmMessage[]) => number,
  chatFn: ChatFn = chatMessages,
  /** 사용자 설정 모델(task-040). 생략하면 서버 기본(`AI_API_MODEL`)을 쓴다. */
  model?: string | null,
): Promise<RawProofreadItem[]> {
  const messages = buildProofreadMessages(info, batch)
  const result = await runJsonAnalysis({
    messages,
    schema: PROOFREAD_SCHEMA as unknown as object,
    // 마인드맵 관례. 상한은 아래 resolveTimeoutMs가 결정한다.
    // `model`은 넣지 않으면 키 자체가 없어야 한다 — `undefined`를 실어 보내면 서버가 기본값을
    // 고르는 경로와 "빈 모델명을 받은" 경로가 뒤섞인다.
    callOpts: { temperature: 0.2, ...(model ? { model } : {}) },
    chatFn,
    resolveTimeoutMs,
  })
  const items = (result.data as { items?: unknown }).items
  return Array.isArray(items) ? (items as RawProofreadItem[]) : []
}
