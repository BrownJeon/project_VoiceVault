/**
 * Ask Q&A(Phase 7) — KB 업서트용 청크 생성. 순수 함수만 둔다(DB/네트워크 접근 없음) —
 * `noteBuilder.ts`의 "순수 렌더러 + DB 연동 래퍼" 2계층 원칙과 동일하게, 이 파일은 렌더러
 * 계층이고 DB 연동은 `kbSync.ts`가 담당한다.
 *
 * **슬라이딩 윈도우 파라미터는 task-008 지시("30~60초 분량 또는 문장 5~8개 단위")를 만족하는
 * developer 재량 해석이다** — 이 Phase는 analyst 단계 없이 진행하기로 결정됐고(task 파일
 * "Developer 담당" 상단 문구), 정확한 임계값·오버랩 여부까지는 명시돼 있지 않다. Recording은
 * TranscriptSegment에 정밀한 startSec/endSec이 있으므로 "구간 길이가 60초에 도달하거나
 * 세그먼트가 8개에 도달하면 윈도우를 닫는다"(상한 기준 하나만 사용)로 결정했다 — 처음엔
 * "30초/5개 이상이면 닫되 60초/8개에서 강제로 닫는다"는 이중 기준을 시도했으나, 하한이
 * 상한보다 항상 먼저 만족되어(30<60, 5<8) 상한 분기가 죽은 코드가 되고 모든 청크가 항상
 * 하한 근처의 아주 작은 크기로만 만들어지는 결함을 단위 테스트 작성 중 발견해(TDD) 상한
 * 기준 단일 조건으로 단순화했다 — 발화가 자연스럽게 이어지는 한 60초/8개까지 채워서 묶는
 * 것이 "30~60초 분량"이라는 목표 범위에 더 부합한다(비중첩 — 오버랩까지 두면 point ID를
 * chunkIndex 하나로 결정하기 어려워지고 중복 청크가 KB 검색 결과에 반복 노출되는 부작용이
 * 커서 제외). KnowledgeSource는 타임스탬프가 없어 문장 수 기준(6문장 고정 윈도우, 5~8
 * 범위의 중앙값)만 쓴다.
 */

export interface AskChunk {
  chunkIndex: number
  text: string
  metadata: Record<string, unknown>
}

/** home-m4-api `KbItem.text`의 `max_length=20000`(app/routes/kb.py)에 안전 여유를 두고
 *  청크 텍스트 자체를 방어적으로 절단한다 — 화자가 극단적으로 긴 발화를 한 번에 하거나,
 *  KnowledgeSource 원문에 문장 구분자가 전혀 없는 경우(§ hardSplitLongSentence)에도
 *  단일 청크가 상한을 넘지 않도록 하기 위함. */
const MAX_CHUNK_TEXT_CHARS = 8_000

function clampChunkText(text: string): string {
  return text.length > MAX_CHUNK_TEXT_CHARS ? text.slice(0, MAX_CHUNK_TEXT_CHARS) : text
}

// ── Recording(TranscriptSegment) 청크 ──────────────────────────────────────────

export interface RecordingChunkSourceSegment {
  seq: number
  startSec: number
  endSec: number
  text: string
  speakerLabel: string | null
}

export interface RecordingChunkMeta {
  recordingId: string
  recordingTitle: string
  notebookId: string | null
  speakerNames: string[]
  /** ISO 8601 — Recording.createdAt(스키마상 recordedAt 없음, noteBuilder.ts와 동일 전제). */
  recordedAt: string
}

const REC_MAX_WINDOW_SEC = 60
const REC_MAX_WINDOW_SEGMENTS = 8

/** 청크 "경계"를 정하는 데 실제로 필요한 필드만 — `countRecordingChunks`는 text/speakerLabel
 *  없이 개수만 세야 하므로(삭제된 녹음의 KB 청크 정리, task-015 IMP-001) 윈도우 계산 입력을
 *  이 최소 형태로 좁혀 둔다. */
export interface RecordingWindowSegment {
  seq: number
  startSec: number
  endSec: number
}

/** 세그먼트를 슬라이딩(비중첩) 윈도우로 묶는다. `chunkRecordingSegments`(렌더)와
 *  `countRecordingChunks`(개수)가 이 함수 하나를 공유하므로 두 경로의 경계 계산이 어긋날 수
 *  없다 — KnowledgeSource 쪽 `groupSentencesIntoWindows`/`countKnowledgeChunks` 관계와 동일한
 *  구조(Reviewer REV-008 [HIGH]에서 확립된 "정확한 이전 청크 수" 원칙). 입력은 seq 오름차순
 *  정렬을 전제하지 않는다(내부에서 정렬). */
function groupSegmentsIntoWindows<T extends RecordingWindowSegment>(segments: T[]): T[][] {
  if (segments.length === 0) return []
  const sorted = [...segments].sort((a, b) => a.seq - b.seq)

  const windows: T[][] = []
  let bucket: T[] = []

  for (const seg of sorted) {
    bucket.push(seg)
    const duration = bucket[bucket.length - 1].endSec - bucket[0].startSec
    if (duration >= REC_MAX_WINDOW_SEC || bucket.length >= REC_MAX_WINDOW_SEGMENTS) {
      windows.push(bucket)
      bucket = []
    }
  }
  // 남은 잔여 세그먼트(상한 미달이어도 버리지 않고 마지막 청크로 포함)
  if (bucket.length > 0) windows.push(bucket)

  return windows
}

/** Recording의 TranscriptSegment를 슬라이딩(비중첩) 윈도우로 묶어 KB 업서트용 청크를
 *  만든다. 입력은 이미 seq 오름차순 정렬을 전제하지 않는다(내부에서 정렬). */
export function chunkRecordingSegments(
  segments: RecordingChunkSourceSegment[],
  meta: RecordingChunkMeta,
): AskChunk[] {
  return groupSegmentsIntoWindows(segments).map((bucket, chunkIndex) => {
    const first = bucket[0]
    const last = bucket[bucket.length - 1]
    const text = clampChunkText(
      bucket.map((s) => (s.speakerLabel ? `${s.speakerLabel}: ${s.text.trim()}` : s.text.trim())).join(' '),
    )
    return {
      chunkIndex,
      text,
      metadata: {
        sourceType: 'recording',
        recordingId: meta.recordingId,
        recordingTitle: meta.recordingTitle,
        notebookId: meta.notebookId,
        startSec: first.startSec,
        endSec: last.endSec,
        speakerNames: meta.speakerNames,
        recordedAt: meta.recordedAt,
      },
    }
  })
}

/** 세그먼트만으로 청크 "개수"를 계산한다(metadata·본문 불필요 — 청크 경계는 seq/startSec/
 *  endSec에만 의존). Recording 삭제 시(task-015 IMP-001) 지워야 할 KB point 범위
 *  `[0, count)`를 정확히 알아내기 위한 헬퍼 — `countKnowledgeChunks`와 같은 역할이다. */
export function countRecordingChunks(segments: RecordingWindowSegment[]): number {
  return groupSegmentsIntoWindows(segments).length
}

// ── KnowledgeSource(content) 청크 ───────────────────────────────────────────────

export interface KnowledgeChunkMeta {
  knowledgeSourceId: string
  title: string
  notebookId: string | null
  /** ISO 8601 — KnowledgeSource.createdAt. */
  createdAt: string
}

const KNOWLEDGE_WINDOW_SENTENCES = 6
/** 문장 하나가 이보다 길면 구분자 없는 원문(예: 공백 없는 URL 덩어리)으로 보고 강제 절단한다. */
const HARD_SPLIT_CHARS = 2_000

/** 마침표/물음표/느낌표(전각 포함) 뒤 공백, 또는 줄바꿈을 문장 경계로 본다. */
const SENTENCE_SPLIT_RE = /(?<=[.!?。！？])\s+|\n+/

function hardSplitLongSentence(s: string): string[] {
  if (s.length <= HARD_SPLIT_CHARS) return [s]
  const out: string[] = []
  for (let i = 0; i < s.length; i += HARD_SPLIT_CHARS) out.push(s.slice(i, i + HARD_SPLIT_CHARS))
  return out
}

function splitSentences(content: string): string[] {
  return content
    .split(SENTENCE_SPLIT_RE)
    .map((s) => s.trim())
    .filter((s) => s.length > 0)
    .flatMap(hardSplitLongSentence)
}

function groupSentencesIntoWindows(sentences: string[]): string[][] {
  const windows: string[][] = []
  for (let i = 0; i < sentences.length; i += KNOWLEDGE_WINDOW_SENTENCES) {
    windows.push(sentences.slice(i, i + KNOWLEDGE_WINDOW_SENTENCES))
  }
  return windows
}

/** KnowledgeSource.content를 문장 단위로 나눈 뒤 고정 크기(6문장, 비중첩) 윈도우로 묶는다. */
export function chunkKnowledgeContent(content: string, meta: KnowledgeChunkMeta): AskChunk[] {
  const sentences = splitSentences(content)
  if (sentences.length === 0) return []

  return groupSentencesIntoWindows(sentences).map((group, i) => ({
    chunkIndex: i,
    text: clampChunkText(group.join(' ')),
    metadata: {
      sourceType: 'knowledge',
      knowledgeSourceId: meta.knowledgeSourceId,
      title: meta.title,
      notebookId: meta.notebookId,
      createdAt: meta.createdAt,
    },
  }))
}

/** `content`만으로 청크 "개수"를 계산한다(metadata 불필요 — 청크 경계는 content에만
 *  의존, `chunkKnowledgeContent`와 동일한 `groupSentencesIntoWindows`를 공유해 두 함수의
 *  경계 계산이 어긋날 일이 없다). Reviewer REV-008 [HIGH] 대응 — `kbSync.ts`가 PATCH/
 *  DELETE 시점에 "이전 content 기준 실제 청크 수"를 정확히 알아내 그 범위 전체를 KB에서
 *  정리하기 위한 헬퍼(이전엔 고정 lookahead=20으로 근사해 대용량 문서에서 orphan이
 *  영구적으로 남는 결함이 있었다). */
export function countKnowledgeChunks(content: string): number {
  const sentences = splitSentences(content)
  if (sentences.length === 0) return 0
  return groupSentencesIntoWindows(sentences).length
}
