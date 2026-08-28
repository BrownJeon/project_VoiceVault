/**
 * 화자별 색상 전사 뷰어(task-002). 서버/클라이언트 어느 쪽에서 렌더돼도 동작하도록
 * 순수 props → JSX만 다룬다('use client' 불필요 — 상태·이벤트 핸들러 없음).
 *
 * 세그먼트 div에 `id="t-<floor(startSec)>"`를 심어둔다(task-008 Ask Q&A 추가) — 인용
 * 청크의 metadata.startSec은 항상 그 청크에 포함된 첫 TranscriptSegment.startSec과
 * 정확히 같으므로(`kbChunk.ts` `chunkRecordingSegments`), Ask 화면이 같은
 * `Math.floor()` 규칙으로 만든 `#t-<startSec>` 해시 링크가 정확히 이 세그먼트로
 * 스크롤된다.
 */
import { SEGMENT_ROW, SEGMENT_META } from './segmentLayout'

export interface TranscriptViewerSpeaker {
  id: string
  label: string
  displayName: string | null
  colorHex: string | null
}

export interface TranscriptViewerSegment {
  id: string
  seq: number
  startSec: number
  endSec: number
  text: string
  speakerId: string | null
}

interface TranscriptViewerProps {
  segments: TranscriptViewerSegment[]
  speakers: TranscriptViewerSpeaker[]
}

const FALLBACK_COLOR = '#a3a3a3' // 화자 미상(speakerId=null) — analyst 정렬 규칙 B의 null 배정

function formatTime(sec: number): string {
  const total = Math.max(0, Math.floor(sec))
  const m = Math.floor(total / 60)
  const s = total % 60
  return `${m}:${String(s).padStart(2, '0')}`
}

export default function TranscriptViewer({ segments, speakers }: TranscriptViewerProps) {
  const speakerById = new Map(speakers.map((s) => [s.id, s]))

  if (segments.length === 0) {
    return <p className="text-sm text-fg-subtle">전사된 세그먼트가 없습니다.</p>
  }

  return (
    <div className="flex flex-col gap-3">
      {segments.map((seg) => {
        const speaker = seg.speakerId ? speakerById.get(seg.speakerId) : undefined
        const color = speaker?.colorHex || FALLBACK_COLOR
        const name = speaker?.displayName || speaker?.label || '화자 미상'

        return (
          <div key={seg.id} id={`t-${Math.floor(seg.startSec)}`} className={SEGMENT_ROW} style={{ borderColor: color }}>
            <div className={SEGMENT_META}>
              <span className="font-medium break-words" style={{ color }}>
                {name}
              </span>
              <span>
                {formatTime(seg.startSec)}–{formatTime(seg.endSec)}
              </span>
            </div>
            <p className="min-w-0 flex-1 text-sm leading-relaxed break-words text-fg">{seg.text}</p>
          </div>
        )
      })}
    </div>
  )
}
