/**
 * AI 채널 포맷팅 — task-009 "공유" 절 "`formatter.ts`: `llmClient.ts`로 Analysis 결과를
 * 채널 특성에 맞게 재구성(이메일은 섹션 구분 HTML)".
 *
 * `schemaValidate.ts`의 추출(`extractJson`)·재시도 문구(`RETRY_PARSE`/`RETRY_SCHEMA`)·실패
 * 타입(`AnalysisSchemaError`)은 그대로 재사용하지만, `runJsonAnalysis`/`validateOutput`
 * 자체는 재사용하지 않는다 — `validateOutput`은 템플릿 분석 전용의 R4 검사
 * (`checkPlaceholderLeftovers`, "값이 스켈레톤의 `<...>` 자리표시자를 그대로 베꼈는가")를
 * 항상 함께 돌리는데, 이 검사는 문자열 전체가 `^<.+>$`와 일치하면(줄바꿈 없이 한 태그로만
 * 이루어진 한 줄 HTML 등) 정상적인 `html` 필드를 "자리표시자 잔존"으로 오판할 수 있다(이
 * 포맷터에는 애초에 베낄 스켈레톤이 없다). 그래서 ajv 검증 + 1회 재시도만 이 파일에서 직접
 * 구현한다.
 *
 * ⚠️ LLM이 생성한 `html`은 이메일 본문에 그대로 삽입된다(문단·목록·강조 태그로 "섹션 구분"
 * 결과를 표현하기 위해 의도적으로 허용). REV-009 MEDIUM 지적("sanitizer 없음") 대응으로
 * ajv 검증을 통과한 `html`은 `htmlSanitize.sanitizeShareHtml`을 거친 뒤에만
 * `formatForEmail`을 벗어난다(아래 `evaluateFormatAttempt` 참고) — 신규 의존성 없이
 * 화이트리스트 태그(h2/h3/p/ul/li/a[href])만 남기는 경량 후처리 필터. 트레이드오프는
 * `htmlSanitize.ts` 파일 헤더 주석 참고.
 */
import Ajv from 'ajv'
import { extractJson } from '@/lib/ai/extractJson'
import { chatMessages, type LlmMessage } from '@/lib/ai/llmClient'
import { RETRY_PARSE, RETRY_SCHEMA, AnalysisSchemaError } from '@/lib/ai/schemaValidate'
import { sanitizeShareHtml } from '@/lib/share/htmlSanitize'
import type { FormattedShareContent, ShareSourceData } from '@/lib/share/types'

const RESULT_JSON_CHAR_BUDGET = 12_000

/** `html` 필드 길이 상한 — QA 결함 #1(2026-08-26) 대응. `subject`(maxLength:200)와 달리
 *  `html`은 상한이 전혀 없어서, `htmlSanitize.ts`의 정규식이 처리해야 할 입력 크기 자체가
 *  무제한이었다(그 정규식들의 O(n²) 취약점과 결합해 단일 요청으로 수십 초 동기 블로킹
 *  가능 — `htmlSanitize.ts`의 "알고리즘 복잡도 방어" 절 참고). ajv 검증 단계에서 애초에
 *  비정상적으로 긴 값을 거부하는 게 가장 직접적인 방어선이다(위반 시 기존 재시도
 *  경로로 자연스럽게 흘러간다). 40,000자는 이메일 본문 용도로 넉넉한 상한이면서도(입력
 *  쪽 `RESULT_JSON_CHAR_BUDGET=12,000`의 3배 이상) `htmlSanitize.ts`의 정규식 폭 제한
 *  상수(`MAX_ATTRS_SCAN`/`MAX_BLOCK_CONTENT_SCAN`)와 함께 최악의 경우도 짧게 묶는다. */
const FORMAT_HTML_MAX_LENGTH = 40_000

const SYSTEM_FORMAT = `너는 음성 녹음 분석 결과를 이메일 공유용으로 재구성하는 포맷팅 엔진이다.
어떤 경우에도 응답은 JSON 객체 하나뿐이다 — 인사말, 설명, 마크다운을 붙이지 않는다.
입력으로 주어진 분석 결과(JSON)의 사실만 사용한다 — 없는 내용을 지어내지 않는다.
subject는 녹음 제목을 포함한 짧은 한 줄, text는 이메일 일반 텍스트 버전(서식 없음),
html은 <h2>/<h3>로 섹션을 구분하고 <ul>/<li>로 목록을 표현한 이메일 본문 HTML 조각이다
(html/head/body 태그 없이 본문 내용만). 값은 한국어로 작성한다.`

const FORMAT_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['subject', 'text', 'html'],
  properties: {
    subject: { type: 'string', minLength: 1, maxLength: 200 },
    text: { type: 'string', minLength: 1 },
    html: { type: 'string', minLength: 1, maxLength: FORMAT_HTML_MAX_LENGTH },
  },
} as const

const ajv = new Ajv({ allErrors: true, strict: false })
const validateFormat = ajv.compile(FORMAT_SCHEMA)

type FormatAttempt =
  | { ok: true; data: FormattedShareContent }
  | { ok: false; parseError: true }
  | { ok: false; parseError: false; violations: string[] }

/** ajv 검증만(placeholder 잔존 검사 없이) — 위 파일 헤더 주석 참고. 검증을 통과한 `html`은
 *  반환 직전 `sanitizeShareHtml`을 거친다 — `formatForEmail`을 벗어나는 유일한 지점이라
 *  여기 한 곳에서만 처리하면 `previewEmail`/`sendEmailShare` 양쪽에 자동 적용된다. */
function evaluateFormatAttempt(raw: string): FormatAttempt {
  let parsed: unknown
  try {
    parsed = extractJson(raw)
  } catch {
    return { ok: false, parseError: true }
  }
  if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) {
    return { ok: false, parseError: true }
  }
  const valid = validateFormat(parsed)
  if (!valid) {
    const violations = (validateFormat.errors ?? []).map(
      (e) => `${e.instancePath || '(루트)'}: ${e.message ?? '스키마 위반'}`,
    )
    return { ok: false, parseError: false, violations }
  }
  const data = parsed as FormattedShareContent
  return { ok: true, data: { ...data, html: sanitizeShareHtml(data.html) } }
}

function truncateJson(json: unknown): string {
  const raw = JSON.stringify(json ?? {}, null, 2)
  return raw.length > RESULT_JSON_CHAR_BUDGET
    ? `${raw.slice(0, RESULT_JSON_CHAR_BUDGET)}\n...[중략: 분량 제한으로 일부 생략]`
    : raw
}

function pad2(n: number): string {
  return String(n).padStart(2, '0')
}

/** `promptBuilder.formatKst`와 동일한 KST 변환(별도 모듈 의존을 늘리지 않기 위해 값 하나만
 *  쓰는 이 함수는 인라인으로 둔다 — 순환 참조 우려도 없앤다). */
function formatKst(date: Date): string {
  const kst = new Date(date.getTime() + 9 * 60 * 60 * 1000)
  return `${kst.getUTCFullYear()}-${pad2(kst.getUTCMonth() + 1)}-${pad2(kst.getUTCDate())} ${pad2(kst.getUTCHours())}:${pad2(kst.getUTCMinutes())}`
}

export function buildEmailFormatMessages(source: ShareSourceData): LlmMessage[] {
  const userContent = `## 녹음 정보
- 제목: ${source.recordingTitle}
- 기록 시각: ${formatKst(source.recordingCreatedAt)}
- 템플릿: ${source.templateName}

## 분석 결과 (JSON)
${truncateJson(source.resultJson)}

## 공유 링크
${source.shareUrl}
(html 본문 마지막에 "자세히 보기" 형태로 이 링크를 <a href> 태그로 포함하라)

위 정보를 이메일 공유용으로 재구성하라.`

  return [
    { role: 'system', content: SYSTEM_FORMAT },
    { role: 'user', content: userContent },
  ]
}

function truncateForRetry(text: string, maxLen: number): string {
  return text.length > maxLen ? text.slice(0, maxLen) : text
}

/** `Analysis` 결과를 이메일 채널 형식(subject/text/html)으로 재구성한다(추출 관용 + ajv
 *  검증 + 1회 재시도 — `runJsonAnalysis`와 같은 흐름을 이 파일 안에서 직접 구현, 위 파일
 *  헤더 주석 참고). 실패(재시도까지 모두 실패)하면 예외를 던진다 — 호출부
 *  (`api/recordings/[id]/share/route.ts`)가 502로 응답한다. */
export async function formatForEmail(
  source: ShareSourceData,
  chatFn: typeof chatMessages = chatMessages,
): Promise<FormattedShareContent> {
  const messages = buildEmailFormatMessages(source)
  const callOpts = { temperature: 0.3 } // 상한은 llmBudget이 프롬프트 길이에서 유도(task-021)

  const raw1 = await chatFn(messages, callOpts)
  const attempt1 = evaluateFormatAttempt(raw1)
  if (attempt1.ok) return attempt1.data

  const retryMsg = attempt1.parseError ? RETRY_PARSE : RETRY_SCHEMA(attempt1.violations)
  const retryMessages: LlmMessage[] = [
    ...messages,
    { role: 'assistant', content: truncateForRetry(raw1, 8000) },
    { role: 'user', content: retryMsg },
  ]

  const raw2 = await chatFn(retryMessages, callOpts)
  const attempt2 = evaluateFormatAttempt(raw2)
  if (attempt2.ok) return attempt2.data

  throw new AnalysisSchemaError(attempt2.parseError ? ['JSON 파싱 실패'] : attempt2.violations, raw2)
}
