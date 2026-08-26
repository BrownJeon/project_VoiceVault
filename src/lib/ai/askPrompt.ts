/**
 * Ask Q&A(Phase 7) — 검색 결과(KB search hits)를 출처 블록으로 조립하고, LLM 응답에서
 * `[출처N]` 인용 표기를 파싱해 `QaMessage.citations`용 구조로 되돌리는 순수 함수 모음
 * (DB/네트워크 접근 없음 — `kbClient.ts`/`kbSync.ts`가 그 역할).
 *
 * 출처 번호(N)는 이 모듈이 매 턴 `sources` 배열의 인덱스(1-base)로 직접 부여한다 — LLM이
 * 스스로 번호를 매기게 하지 않는다(모델이 번호를 생략·중복·오프바이원 할 수 있어, "우리가
 * 프롬프트에 넣은 순서 = 정답 인덱스"로 고정해야 `buildCitations`가 안전하게 역참조된다).
 */
import type { LlmMessage } from './llmClient'
import type { KbSearchHit } from './kbClient'

export type AskSourceType = 'RECORDING' | 'KNOWLEDGE'

export interface AskSource {
  sourceType: AskSourceType
  sourceId: string
  title: string
  snippet: string
  startSec?: number
  endSec?: number
}

export interface Citation {
  sourceType: AskSourceType
  sourceId: string
  title: string
  snippet: string
  /** RECORDING 출처에만 존재 — `QaMessage.citations` 스키마 주석(prisma/schema.prisma)의
   *  최소 계약 `{sourceType, sourceId, title, snippet}`에 UI가 "타임스탬프로 이동"
   *  (task-008 지시)을 구현할 수 있도록 추가한 선택 필드다(Json 컬럼이라 확장해도 계약을
   *  깨지 않음 — 최소 4필드는 항상 채워지고, 이 두 필드는 있을 때만 존재). */
  startSec?: number
  endSec?: number
}

/** 검색 결과 텍스트가 너무 길면 프롬프트 예산을 해칠 수 있어 표시용 snippet은 절단한다
 *  (원문 전체는 이미 KB 텍스트 청크 자체가 8,000자 상한이라 여기선 사용자 노출용 추가
 *  절단만 — `kbChunk.ts`의 `MAX_CHUNK_TEXT_CHARS`와 별개, UI 카드 가독성 목적). */
const SNIPPET_MAX_CHARS = 500

function truncateSnippet(text: string): string {
  return text.length > SNIPPET_MAX_CHARS ? `${text.slice(0, SNIPPET_MAX_CHARS)}…` : text
}

function asString(v: unknown, fallback = ''): string {
  return typeof v === 'string' ? v : fallback
}

function asNumber(v: unknown): number | undefined {
  return typeof v === 'number' && Number.isFinite(v) ? v : undefined
}

/** `kbClient.kbSearch()` 결과(hit.metadata)를 `kbChunk.ts`가 업서트 시 심어둔 필드
 *  (`sourceType`/`recordingId`.../`knowledgeSourceId`...)로 되돌린다. 알 수 없는
 *  metadata.sourceType(과거 스키마 잔존 등 방어적 케이스)은 건너뛴다. */
export function hitsToSources(hits: KbSearchHit[]): AskSource[] {
  const out: AskSource[] = []
  for (const hit of hits) {
    const meta = hit.metadata ?? {}
    const sourceType = meta.sourceType

    if (sourceType === 'recording') {
      out.push({
        sourceType: 'RECORDING',
        sourceId: asString(meta.recordingId),
        title: asString(meta.recordingTitle, '(제목 없음)'),
        snippet: truncateSnippet(hit.text),
        startSec: asNumber(meta.startSec),
        endSec: asNumber(meta.endSec),
      })
    } else if (sourceType === 'knowledge') {
      out.push({
        sourceType: 'KNOWLEDGE',
        sourceId: asString(meta.knowledgeSourceId),
        title: asString(meta.title, '(제목 없음)'),
        snippet: truncateSnippet(hit.text),
      })
    }
  }
  return out
}

function pad2(n: number): string {
  return String(n).padStart(2, '0')
}

/** `MM:SS`(task-008 지시 표기 그대로 — 1시간 넘는 녹음도 분:초로만 표기, 분이 두 자리를
 *  넘어가도 그대로 이어붙인다). */
export function formatMMSS(sec: number): string {
  const total = Math.max(0, Math.floor(sec))
  const m = Math.floor(total / 60)
  const s = total % 60
  return `${pad2(m)}:${pad2(s)}`
}

/** `[출처N: 제목 MM:SS~MM:SS]`(Recording, 타임스탬프 있음) 또는 `[출처N: 제목]`
 *  (KnowledgeSource, 타임스탬프 없음) — task-008 지시 표기 형식. */
export function formatSourceLabel(source: AskSource, index: number): string {
  if (source.sourceType === 'RECORDING' && source.startSec != null && source.endSec != null) {
    return `[출처${index}: ${source.title} ${formatMMSS(source.startSec)}~${formatMMSS(source.endSec)}]`
  }
  return `[출처${index}: ${source.title}]`
}

const NO_SOURCES_PLACEHOLDER = '(관련 발췌를 찾지 못했습니다.)'

/** 프롬프트에 삽입할 "## 참고 발췌" 블록 본문. */
export function buildSourceContext(sources: AskSource[]): string {
  if (sources.length === 0) return NO_SOURCES_PLACEHOLDER
  return sources.map((s, i) => `${formatSourceLabel(s, i + 1)}\n${s.snippet}`).join('\n\n')
}

export const ASK_SYSTEM_PROMPT = `너는 사용자의 개인 녹음·지식 저장소를 근거로 답하는 질의응답 어시스턴트다.
아래 "참고 발췌"에 제시된 내용에서만 근거를 찾아 답하라. 발췌에 없는 사실을 지어내지 마라.
답변 중 근거로 삼은 부분마다 반드시 [출처N] 형식으로 인용 표기하라(N은 발췌 번호, 여러 발췌를 근거로 썼으면 각각 표기).
참고 발췌가 없거나("(관련 발췌를 찾지 못했습니다.)") 질문에 답할 근거가 부족하면, 근거가 없다는 점을 답변에 명시하고 일반적인 지식으로만 답한다는 것을 밝혀라. 이 경우 [출처N] 표기를 쓰지 마라.
답변은 한국어로 작성한다.`

/** 히스토리에 섞여 들어가는 이전 턴의 `[출처N]`/`[출처N: 제목 ...]` 표기를 중립적인
 *  문구로 치환한다 — 이번 턴은 매번 `sources` 배열을 1부터 새로 번호 매기므로
 *  (`buildSourceContext`), 과거 턴의 번호가 이번 턴 번호와 겹치면 모델이 잘못된 발췌로
 *  오귀속할 위험이 있다(Reviewer REV-008 [MEDIUM] 대응 — `buildAskMessages`가 history의
 *  모든 메시지에 이 함수를 적용해 항상 이 위험을 제거한다, 호출측이 별도로 신경 쓸 필요
 *  없음). */
export function stripCitationMarkers(text: string): string {
  return text.replace(/\[출처\d+(?::[^\]]*)?\]/g, '[이전 답변의 출처 인용]')
}

/** [system, ...history, user(참고 발췌+질문)] — `buildAnalysisMessages`(promptBuilder.ts)와
 *  동일하게 system은 고정, 가변 컨텍스트는 마지막 user 메시지 하나에 몰아 넣는다.
 *  `history`는 같은 QaThread의 이전 메시지(citations 제외, content만)를 시간순으로 넘긴다
 *  — 각 메시지에 `stripCitationMarkers`를 적용해 이전 턴 번호가 이번 턴 번호와 섞이지
 *  않게 한다(위 함수 주석 참고). */
export function buildAskMessages(question: string, sources: AskSource[], history: LlmMessage[] = []): LlmMessage[] {
  const contextBlock = buildSourceContext(sources)
  const userContent = `## 참고 발췌\n${contextBlock}\n\n## 질문\n${question}`
  const sanitizedHistory = history.map((m) => ({ ...m, content: stripCitationMarkers(m.content) }))
  return [{ role: 'system', content: ASK_SYSTEM_PROMPT }, ...sanitizedHistory, { role: 'user', content: userContent }]
}

/** 답변 텍스트에서 `[출처N` 패턴을 찾아 참조된 발췌 번호(1-base, 오름차순, 중복 제거)를
 *  추출한다. `[출처12: ...]`처럼 여러 자리 숫자도 지원. */
export function parseCitedIndices(answer: string): number[] {
  const re = /\[출처(\d+)/g
  const found = new Set<number>()
  let m: RegExpExecArray | null
  while ((m = re.exec(answer)) !== null) {
    found.add(Number(m[1]))
  }
  return [...found].sort((a, b) => a - b)
}

/** 파싱된 인덱스를 실제 `sources` 배열로 역참조해 `QaMessage.citations`에 저장할 구조로
 *  변환한다. 범위 밖 인덱스(모델의 오프바이원·환각 등)는 조용히 건너뛴다. */
export function buildCitations(sources: AskSource[], citedIndices: number[]): Citation[] {
  const out: Citation[] = []
  for (const idx of citedIndices) {
    const source = sources[idx - 1]
    if (!source) continue
    out.push({
      sourceType: source.sourceType,
      sourceId: source.sourceId,
      title: source.title,
      snippet: source.snippet,
      ...(source.startSec != null ? { startSec: source.startSec } : {}),
      ...(source.endSec != null ? { endSec: source.endSec } : {}),
    })
  }
  return out
}
