/**
 * 청크 전사(로컬 타임스탬프) 병합 + pyannote 화자분리 결과 정렬 — task-002 analyst
 * 진행기록 "산출물 2" 의사코드를 그대로 옮긴 순수 함수 모음. 외부 의존성(Prisma/fetch
 * 등) 전혀 없이 입력→출력만으로 동작해 단위테스트로 완전히 검증 가능하게 설계했다
 * (`pipeline.ts`가 이 함수들을 오케스트레이션한다).
 *
 * 의미론은 whisperx의 `whisperx.assign_word_speakers`(교집합 합산 → argmax)와 동일하게
 * 유지하되, 동률 처리(규칙 A1/A2/A3)와 무음 구간 최근접 할당(규칙 B)을 추가한다 —
 * analyst 진행기록 "라이브러리 재사용 검토 결론" 참고.
 *
 * 구간 규약: [startSec, endSec) — 전부 초 단위 float, round3(소수 3자리 반올림)으로 통일.
 * Phase 0에서 확정된 Prisma 스키마가 startMs가 아니라 startSec/endSec(Float)이라 이
 * 파일도 ms 변환을 전혀 하지 않는다(analyst 진행기록 "스키마 정합성 주의" 참고).
 */

// ── 상수 (analyst 확정값) ────────────────────────────────────────────────────

/** top2 오버랩이 top1의 이 비율 이상이면 동률로 간주. */
export const TIE_RATIO = 0.8
/** 오버랩이 0인 세그먼트를 최근접 turn에 붙일 때 허용하는 최대 간격(초). */
export const NEAREST_MAX_GAP_SEC = 2.0

/** 화자 등장 순서대로 배정하는 고정 10색 팔레트 — 재조회 시 색 안정성 확보(analyst 산출물2 후처리). */
export const SPEAKER_COLOR_PALETTE = [
  '#ef4444', // red
  '#f97316', // orange
  '#eab308', // yellow
  '#22c55e', // green
  '#06b6d4', // cyan
  '#3b82f6', // blue
  '#8b5cf6', // violet
  '#ec4899', // pink
  '#84cc16', // lime
  '#14b8a6', // teal
] as const

// ── 입출력 타입 ───────────────────────────────────────────────────────────────

/** whisper-service `POST /transcribe-chunk` 응답 중 정렬에 필요한 부분만. */
export interface ChunkSegmentInput {
  startSec: number
  endSec: number
  text: string
}

export interface ChunkTranscribeInput {
  /** ffprobe 실측 청크 길이(초) — whisper-service 응답의 durationSec 그대로. 오프셋
   *  누적에 이 값을 쓴다(청크 인덱스 × 600 금지 — 마지막 청크는 짧고 오차가 누적됨). */
  durationSec: number
  segments: ChunkSegmentInput[]
}

/** MERGE 1단계 산출물 — 전역 타임스탬프로 보정되고 seq가 부여된 세그먼트. */
export interface MergedSegment {
  seq: number
  startSec: number
  endSec: number
  text: string
}

/** whisper-service `POST /diarize` 응답의 turn 하나. */
export interface DiarizeTurn {
  startSec: number
  endSec: number
  label: string
}

/** ALIGN 2단계 산출물 — 화자 라벨이 배정된(또는 미배정 null) 세그먼트. */
export interface AlignedSegment extends MergedSegment {
  speakerLabel: string | null
}

export interface SpeakerAssignment {
  label: string
  colorHex: string
}

// ── 유틸 ─────────────────────────────────────────────────────────────────────

/** 소수 3자리 반올림 — 구간 규약. */
export function round3(value: number): number {
  return Math.round(value * 1000) / 1000
}

/** 결정적 문자열 비교(로케일 영향을 받는 `localeCompare` 대신 UTF-16 코드유닛 비교) —
 *  "동일 입력 재실행 시 결과 완전 동일"(공통 불변식 ⑤)을 실행 환경(ICU)과 무관하게 보장한다. */
function cmpStr(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0
}

// ── 1단계 — 청크 병합(전역 타임스탬프 보정) ───────────────────────────────────

/**
 * 청크별 로컬 타임스탬프 세그먼트를 전역 타임스탬프로 보정해 하나의 배열로 합친다.
 * 빈 텍스트·역전 구간(endSec <= startSec)은 제거하고, startSec 기준 안정 정렬 후
 * seq(0-base)를 새로 부여한다.
 */
export function mergeChunks(chunks: ChunkTranscribeInput[]): MergedSegment[] {
  const merged: Omit<MergedSegment, 'seq'>[] = []
  let offset = 0

  for (const chunk of chunks) {
    for (const s of chunk.segments) {
      const text = s.text.trim()
      if (!text) continue
      if (s.endSec <= s.startSec) continue
      merged.push({
        startSec: round3(offset + s.startSec),
        endSec: round3(offset + s.endSec),
        text,
      })
    }
    offset += chunk.durationSec
  }

  // Array.prototype.sort는 ES2019+에서 안정 정렬이 보장된다(Node 20 기준 충족).
  merged.sort((a, b) => a.startSec - b.startSec)

  return merged.map((m, i) => ({ ...m, seq: i }))
}

/** 세그먼트 text를 seq 순으로 개행 join — Transcript.fullText. */
export function buildFullText(segments: Pick<MergedSegment, 'text'>[]): string {
  return segments.map((s) => s.text).join('\n')
}

// ── 2단계 — 화자 할당 ─────────────────────────────────────────────────────────

/**
 * 병합된 세그먼트(T)에 diarization turns(D)를 겹침 기준으로 배정한다.
 *
 * - 일반 케이스: 화자별 겹침 초를 합산해 최대인 화자에 배정.
 * - 동률(top1 대비 TIE_RATIO 이상인 후보가 여럿): A1(직전 화자 우선) → A2(세그먼트
 *   중간점을 포함하는 turn 우선, 사전순 최소) → A3(사전순 최소).
 * - 겹침이 전혀 없는 세그먼트(무음/잡음): 최근접 turn에 배정(간격 ≤ NEAREST_MAX_GAP_SEC),
 *   아니면 speakerLabel=null(미상).
 *
 * `turns`끼리는 겹칠 수 있다(중첩 발화) — 이 함수는 그 전제를 그대로 반영한다.
 */
export function alignSpeakers(segments: MergedSegment[], turns: DiarizeTurn[]): AlignedSegment[] {
  const sortedTurns = [...turns].sort((a, b) => a.startSec - b.startSec)
  const result: AlignedSegment[] = []
  let prevSpeaker: string | null = null
  let j = 0

  for (const t of segments) {
    // 안전 전진: 이후 어떤 t와도 겹칠 수 없는(t.startSec가 비내림차순이므로 한번 조건을
    // 만족하면 계속 만족) turn만 건너뛴다.
    while (j < sortedTurns.length && sortedTurns[j].endSec <= t.startSec) j++

    const overlapBySpeaker = new Map<string, number>()
    let k = j
    while (k < sortedTurns.length && sortedTurns[k].startSec < t.endSec) {
      const turn = sortedTurns[k]
      const ov = Math.min(t.endSec, turn.endSec) - Math.max(t.startSec, turn.startSec)
      if (ov > 0) {
        // round3 필수 — startSec/endSec가 이미 반올림된 값이라도 부동소수점 뺄셈이
        // 예: 0.4 대신 0.39999999999997726을 만들어 TIE_RATIO 경계 비교(0.8×top1)를
        // 오판시키는 사례를 재현 확인함(S3 seq10 픽스처, 아래 __tests__ 참고).
        overlapBySpeaker.set(turn.label, round3((overlapBySpeaker.get(turn.label) ?? 0) + ov))
      }
      k++
    }

    if (overlapBySpeaker.size === 0) {
      // ── 규칙 B: 무음/공백 구간 ── 전체 선형 탐색(입력 규모상 충분), gap 동률이면
      // sortedTurns 순회 순서(startSec 오름차순 = "더 이른 turn")가 이미 우선순위를 준다.
      let best: DiarizeTurn | null = null
      let bestGap = Infinity
      for (const d of sortedTurns) {
        const gap = Math.max(0, d.startSec - t.endSec, t.startSec - d.endSec)
        if (gap < bestGap) {
          bestGap = gap
          best = d
        }
      }
      const speakerLabel = best !== null && bestGap <= NEAREST_MAX_GAP_SEC ? best.label : null
      result.push({ ...t, speakerLabel })
      // prevSpeaker는 갱신하지 않는다(의사코드 그대로).
      continue
    }

    const ranked = [...overlapBySpeaker.entries()]
      .map(([label, ov]) => ({ label, ov }))
      .sort((a, b) => b.ov - a.ov || cmpStr(a.label, b.label))

    const top1 = ranked[0]
    const ties = ranked.filter((r) => r.ov >= TIE_RATIO * top1.ov)

    let assignedLabel: string
    if (ties.length === 1) {
      // ── 일반 케이스: 최대 오버랩 ──
      assignedLabel = top1.label
    } else if (prevSpeaker !== null && ties.some((r) => r.label === prevSpeaker)) {
      // ── 규칙 A1: 직전 화자 우선(경계 지터 대비 화자 연속성 사전확률) ──
      assignedLabel = prevSpeaker
    } else {
      const mid = (t.startSec + t.endSec) / 2
      const tieLabels = new Set(ties.map((r) => r.label))
      const cands = new Set(
        sortedTurns
          .filter((d) => tieLabels.has(d.label) && mid >= d.startSec && mid < d.endSec)
          .map((d) => d.label),
      )
      if (cands.size >= 1) {
        // ── 규칙 A2: 중간점을 포함하는 turn, 사전순 최소 ──
        assignedLabel = [...cands].sort(cmpStr)[0]
      } else {
        // ── 규칙 A3: 결정성 보장을 위한 최종 폴백 ──
        assignedLabel = [...tieLabels].sort(cmpStr)[0]
      }
    }

    result.push({ ...t, speakerLabel: assignedLabel })
    prevSpeaker = assignedLabel
  }

  return result
}

// ── 3단계 — Speaker 레코드 생성·후처리 ─────────────────────────────────────────

/**
 * 실제로 세그먼트에 할당된 label만, 최초 등장 seq 순으로 수집한다. 어떤 세그먼트에도
 * 할당되지 않은 label(기침·소음이 만든 스퓨리어스 클러스터 등)은 자연스럽게 제외되어
 * Speaker 레코드가 생성되지 않는다(analyst "과분할 안전장치" 1차 방어).
 */
export function collectUsedLabels(aligned: AlignedSegment[]): string[] {
  const seen = new Set<string>()
  const order: string[] = []
  for (const seg of aligned) {
    if (seg.speakerLabel !== null && !seen.has(seg.speakerLabel)) {
      seen.add(seg.speakerLabel)
      order.push(seg.speakerLabel)
    }
  }
  return order
}

/** 등장 순서대로 고정 팔레트에서 색을 배정한다(팔레트보다 화자가 많으면 순환). */
export function assignSpeakerColors(usedLabels: string[]): SpeakerAssignment[] {
  return usedLabels.map((label, i) => ({
    label,
    colorHex: SPEAKER_COLOR_PALETTE[i % SPEAKER_COLOR_PALETTE.length],
  }))
}
