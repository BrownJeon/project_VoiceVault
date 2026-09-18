'use client'

/**
 * 전사 세그먼트 인라인 편집기(task-015 IMP-002 analyst §5).
 *
 * `TranscriptViewer`는 상태·이벤트가 전혀 없는 순수 컴포넌트(서버 렌더 가능)라 그대로 두고,
 * **편집이 필요한 화면에서만** 쓰는 클라이언트 변형을 따로 뒀다 — 뷰어에 'use client'를 달면
 * 공유 링크·export 같은 읽기 전용 경로까지 전부 클라이언트 번들로 끌려 들어간다.
 *
 * 마크업은 뷰어와 동일한 구조를 유지한다. 특히 `id="t-<floor(startSec)>"` 앵커는 Ask Q&A
 * 인용 딥링크가 스크롤 목표로 삼는 지점이라 편집 모드에서도 반드시 같은 규칙으로 유지해야
 * 한다(`kbChunk.ts`의 `metadata.startSec` ↔ 이 앵커가 한 쌍).
 *
 * 저장 단위는 **세그먼트 1건 즉시 저장**이다(§5) — 이 기능의 실제 use case가 "오타 하나
 * 고치기"라 일괄 편집 모드는 과설계이고, 부분 저장 실패 시 어디까지 반영됐는지 알기 어려운
 * 상태를 만든다.
 */
import { useState } from 'react'
import type { TranscriptViewerSegment, TranscriptViewerSpeaker } from './TranscriptViewer'
import { SEGMENT_ROW, SEGMENT_META } from './segmentLayout'
import { TOUCH_TARGET, TOUCH_TARGET_ICON, TOUCH_TARGET_FIELD, TOUCH_FIELD_TEXT_COMPACT } from '@/components/nav/touchTarget'
// 상한은 라우트와 **같은 모듈**에서 온다(task-038 P0) — 값이 두 벌이면 클라이언트 검증과
// 서버 검증이 조용히 어긋난다.
import { MAX_SEGMENT_TEXT_CHARS } from '@/lib/recordings/segmentEditRules'

export interface EditableTranscriptSegment extends TranscriptViewerSegment {
  /** 사람이 정정한 시각(ISO 문자열). null/undefined면 STT 원문 그대로. */
  editedAt?: string | null
}

export interface TranscriptEditorSaveResult {
  contentVersion: number
  staleAnalysisCount: number
}

interface TranscriptEditorProps {
  recordingId: string
  segments: EditableTranscriptSegment[]
  speakers: TranscriptViewerSpeaker[]
  /** false면 뷰어와 동일하게 읽기 전용으로만 렌더한다(전사 미완료 등). */
  editable?: boolean
  /** 분석 진행 중이면 "지금 도는 분석은 수정 전 전사 기준"임을 미리 알린다(§4-3). */
  analyzing?: boolean
  /** 저장 성공 시 호출 — 상위가 상세를 재조회해 분석 stale 배지를 갱신하는 용도. */
  onSaved?: (result: TranscriptEditorSaveResult) => void
  /**
   * 편집창이 열려 있는지 상위에 알린다(task-038 P4). 상위는 이 값으로 교정 일괄 적용을 막는다.
   *
   * **이 차단이 필요한 이유**: 사용자가 세그먼트 X의 편집창을 열어둔 채 일괄 적용이 X를 바꾸면,
   * 이후 [저장] 버튼이 **열어둘 때의 낡은 `draftText`로 PATCH를 보내 방금 적용한 교정을 조용히
   * 되돌린다.** 서버 입장에서는 정상 요청이라 어디에도 걸리지 않는다.
   */
  onEditingChange?: (editing: boolean) => void
}

const FALLBACK_COLOR = '#a3a3a3'

function formatTime(sec: number): string {
  const total = Math.max(0, Math.floor(sec))
  const m = Math.floor(total / 60)
  const s = total % 60
  return `${m}:${String(s).padStart(2, '0')}`
}

export default function TranscriptEditor({
  recordingId,
  segments,
  speakers,
  editable = true,
  analyzing = false,
  onSaved,
  onEditingChange,
}: TranscriptEditorProps) {
  const [editingId, setEditingId] = useState<string | null>(null)
  const [draftText, setDraftText] = useState('')
  const [draftSpeakerId, setDraftSpeakerId] = useState<string>('')
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [notice, setNotice] = useState<string | null>(null)

  const speakerById = new Map(speakers.map((s) => [s.id, s]))

  function startEdit(seg: EditableTranscriptSegment) {
    setEditingId(seg.id)
    onEditingChange?.(true)
    setDraftText(seg.text)
    setDraftSpeakerId(seg.speakerId ?? '')
    setError(null)
    setNotice(null)
  }

  function cancelEdit() {
    setEditingId(null)
    onEditingChange?.(false)
    setError(null)
  }

  async function save(seg: EditableTranscriptSegment) {
    const text = draftText.trim()
    // 서버도 같은 규칙으로 400을 내지만(라우트 검증), 왕복 없이 즉시 알려준다.
    if (text.length === 0) {
      setError('세그먼트 텍스트는 비울 수 없습니다')
      return
    }
    if (text.length > MAX_SEGMENT_TEXT_CHARS) {
      setError(`세그먼트 텍스트는 ${MAX_SEGMENT_TEXT_CHARS}자를 넘을 수 없습니다`)
      return
    }

    setSaving(true)
    setError(null)
    try {
      const res = await fetch(`/api/recordings/${recordingId}/segments/${seg.id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ text, speakerId: draftSpeakerId || null }),
      })
      const data = (await res.json().catch(() => ({}))) as {
        ok?: boolean
        error?: string
        contentVersion?: number
        staleAnalysisCount?: number
      }
      if (!res.ok || !data.ok) {
        setError(data.error || '저장에 실패했습니다')
        return
      }

      const staleCount = data.staleAnalysisCount ?? 0
      setNotice(
        staleCount > 0
          ? `저장됨 — 분석 ${staleCount}건이 수정 전 전사 기준입니다`
          : '저장됨',
      )
      setEditingId(null)
      onEditingChange?.(false)
      onSaved?.({ contentVersion: data.contentVersion ?? 0, staleAnalysisCount: staleCount })
    } catch {
      setError('저장 중 오류가 발생했습니다')
    } finally {
      setSaving(false)
    }
  }

  if (segments.length === 0) {
    return <p className="text-sm text-fg-subtle">전사된 세그먼트가 없습니다.</p>
  }

  return (
    <div className="flex flex-col gap-3">
      {analyzing && editable && (
        <p className="rounded-md bg-amber-50 dark:bg-amber-950 px-3 py-2 text-xs text-amber-800 dark:text-amber-200">
          진행 중인 분석은 수정 전 전사 기준이 됩니다.
        </p>
      )}
      {notice && <p className="text-xs text-fg-muted">{notice}</p>}

      {segments.map((seg) => {
        const speaker = seg.speakerId ? speakerById.get(seg.speakerId) : undefined
        const color = speaker?.colorHex || FALLBACK_COLOR
        const name = speaker?.displayName || speaker?.label || '화자 미상'
        const isEditing = editingId === seg.id

        return (
          <div
            key={seg.id}
            id={`t-${Math.floor(seg.startSec)}`}
            className={`group ${SEGMENT_ROW}`}
            style={{ borderColor: color }}
          >
            <div className={SEGMENT_META}>
              <span className="font-medium break-words" style={{ color }}>
                {name}
              </span>
              <span>
                {formatTime(seg.startSec)}–{formatTime(seg.endSec)}
              </span>
              {seg.editedAt && <span className="text-[10px] text-fg-subtle">수정됨</span>}
            </div>

            {isEditing ? (
              <div className="flex flex-1 flex-col gap-2">
                <textarea
                  aria-label="세그먼트 텍스트"
                  className="w-full rounded-md border border-border p-2 text-sm"
                  rows={4}
                  value={draftText}
                  onChange={(e) => setDraftText(e.target.value)}
                  // Esc=취소(§5). 저장은 명시적으로 버튼을 누르게 둔다 — 전사 원문은 개행이
                  // 의미를 갖는 텍스트라 Enter를 저장 단축키로 뺏으면 안 된다.
                  onKeyDown={(e) => {
                    if (e.key === 'Escape') cancelEdit()
                  }}
                />
                <select
                  aria-label="화자"
                  className={`${TOUCH_TARGET_FIELD} self-start rounded-md border border-border px-2 ${TOUCH_FIELD_TEXT_COMPACT}`}
                  value={draftSpeakerId}
                  onChange={(e) => setDraftSpeakerId(e.target.value)}
                >
                  <option value="">화자 미상</option>
                  {speakers.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.displayName || s.label}
                    </option>
                  ))}
                </select>
                {error && <p className="text-xs text-red-600 dark:text-red-400">{error}</p>}
                <div className="flex gap-2">
                  <button
                    type="button"
                    disabled={saving}
                    onClick={() => void save(seg)}
                    className={`${TOUCH_TARGET} rounded-md bg-accent px-4 text-xs font-medium text-accent-fg disabled:opacity-50`}
                  >
                    {saving ? '저장 중…' : '저장'}
                  </button>
                  <button
                    type="button"
                    disabled={saving}
                    onClick={cancelEdit}
                    className={`${TOUCH_TARGET} rounded-md border border-border px-4 text-xs text-fg-muted disabled:opacity-50`}
                  >
                    취소
                  </button>
                </div>
              </div>
            ) : (
              <div className="flex min-w-0 flex-1 items-start gap-2">
                <p className="min-w-0 flex-1 text-sm leading-relaxed break-words text-fg">{seg.text}</p>
                {editable && (
                  <button
                    type="button"
                    aria-label={`${formatTime(seg.startSec)} 세그먼트 수정`}
                    onClick={() => startEdit(seg)}
                    // 모바일에는 hover가 없다 — `opacity-0`을 전 폭에 걸어두면 터치 사용자에게
                    // 수정 버튼이 아예 보이지도, 눌리지도 않는다(기존 동작). `sm:` 이상에서만
                    // 기존 hover 노출 방식을 유지한다. `sm:focus:`는 키보드 접근을 위해 유지.
                    className={`${TOUCH_TARGET_ICON} shrink-0 rounded-md border border-border text-xs text-fg-subtle transition-opacity sm:opacity-0 sm:group-hover:opacity-100 sm:focus:opacity-100`}
                  >
                    ✏️
                  </button>
                )}
              </div>
            )}
          </div>
        )
      })}
    </div>
  )
}
