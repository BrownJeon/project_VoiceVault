'use client'

/**
 * 전사 교정 결과 패널(task-038 P4).
 *
 * ## 이 화면이 실제로 풀어야 하는 문제
 *
 * 35분 녹음이 세그먼트 524개다. 사용자가 전사를 처음부터 끝까지 읽어야 오인식을 찾을 수 있으니
 * 지금까지 아무도 고치지 않았다. **그래서 목표는 "전사를 읽지 않고도 교정할 수 있게" 만드는
 * 것**이고, 항목 행의 **문맥 스니펫**(span 앞뒤 ~30자, 대상만 강조)이 그 요구를 실제로
 * 충족시키는 부분이다 — 이 요소를 빼면 사용자는 결국 전사를 열어 확인해야 한다.
 *
 * ## 기본 체크가 HIGH만인 이유
 *
 * 지배적 실패 모드가 **전문용어·고유명사 오검출**이다(Analyst §8-C의 어휘 표). 전체 체크를
 * 기본값으로 두면 클릭 한 번으로 전사가 오염된다. 프롬프트의 `confidence` 정의가 "분야 지식에
 * 의존하면 MEDIUM"이라, 기술명 제안은 자동으로 기본 체크에서 빠지고 사용자가 눈으로 보고
 * 고르게 된다.
 *
 * ## stale 판정이 서버와 어긋나지 않는 이유
 *
 * 항목별 흐림 처리에 서버 적용 경로와 **같은 `resolveSpan`**을 쓴다. 표시 편의일 뿐이고
 * (서버가 적용 시 다시 검증한다) 판정 함수를 공유하므로 두 결론이 갈라지지 않는다.
 */
import { useMemo, useState } from 'react'
import { TOUCH_TARGET } from '@/components/nav/touchTarget'
import { resolveSpan } from '@/lib/recordings/proofreadSpan'
import { formatElapsed } from '@/lib/recordings/progressStages'

export interface ProofreadSuggestionItem {
  id: string
  segmentId: string
  original: string
  suggested: string
  charOffset: number
  reason: string
  confidence: string
  appliedAt: string | null
}

export interface ProofreadJobData {
  id: string
  status: string
  transcriptVersion: number
  totalBatches: number
  doneBatches: number
  failedBatches: number
  errorMessage: string | null
  updatedAt?: string
  createdAt?: string
  suggestions: ProofreadSuggestionItem[]
}

export interface ProofreadPanelSegment {
  id: string
  startSec: number
  text: string
}

interface ProofreadPanelProps {
  recordingId: string
  job: ProofreadJobData | null
  segments: ProofreadPanelSegment[]
  /** `Transcript.contentVersion` — job의 스냅샷 버전과 다르면 전체 stale 배너. */
  transcriptContentVersion: number
  /** 서버 기준 현재 시각(상위가 소유한 보정값) — 경과 표시용. */
  serverNowMs: number
  /** 재검사 버튼 상태·핸들러는 상위가 소유한다(헤딩 행의 [교정] 버튼과 같은 동작이라
   *  두 벌이 되면 안 된다). */
  starting: boolean
  onStart: () => void
  /** 세그먼트 편집 중이면 적용을 막는다 — 근거는 `disabledReason`을 넘기는 상위 주석 참고. */
  disabledReason?: string | null
  /** 적용 성공 시 상위가 상세를 재조회하게 한다. */
  onChanged: () => void
}

const CONFIDENCE_LABEL: Record<string, string> = { HIGH: '높음', MEDIUM: '보통', LOW: '낮음' }
const CONFIDENCE_CLASS: Record<string, string> = {
  HIGH: 'bg-amber-100 text-amber-900 dark:bg-amber-950 dark:text-amber-200',
  MEDIUM: 'bg-surface-muted text-fg-muted',
  LOW: 'bg-surface-muted text-fg-subtle',
}

/** 문맥 스니펫의 span 앞뒤 글자 수. */
const SNIPPET_PAD = 30

function buildSnippet(text: string, start: number, length: number) {
  const from = Math.max(0, start - SNIPPET_PAD)
  const to = Math.min(text.length, start + length + SNIPPET_PAD)
  return {
    before: (from > 0 ? '…' : '') + text.slice(from, start),
    target: text.slice(start, start + length),
    after: text.slice(start + length, to) + (to < text.length ? '…' : ''),
  }
}

const SKIP_REASON_LABEL: Record<string, string> = {
  STALE: '전사가 바뀜',
  AMBIGUOUS: '위치를 특정할 수 없음',
  ALREADY_APPLIED: '이미 적용됨',
  TOO_LONG: '길이 초과',
  EMPTY: '내용이 비게 됨',
}

export default function ProofreadPanel({
  recordingId,
  job,
  segments,
  transcriptContentVersion,
  serverNowMs,
  starting,
  onStart,
  disabledReason,
  onChanged,
}: ProofreadPanelProps) {
  const [applying, setApplying] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [notice, setNotice] = useState<string | null>(null)

  const segmentById = useMemo(() => new Map(segments.map((s) => [s.id, s])), [segments])

  /** 미적용 항목 + 현재 전사 기준 적용 가능 여부. 서버 적용 경로와 같은 `resolveSpan`을 쓴다. */
  const rows = useMemo(() => {
    if (!job) return []
    return job.suggestions
      .filter((s) => s.appliedAt == null)
      .map((s) => {
        const seg = segmentById.get(s.segmentId)
        const text = seg ? seg.text.normalize('NFC') : ''
        const span = seg ? resolveSpan(text, s.original, s.charOffset) : ({ ok: false, reason: 'NOT_FOUND' } as const)
        return {
          item: s,
          startSec: seg?.startSec ?? 0,
          applicable: span.ok,
          snippet: span.ok ? buildSnippet(text, span.start, s.original.normalize('NFC').length) : null,
        }
      })
  }, [job, segmentById])

  /**
   * 선택 상태 — **effect로 초기화하지 않는다.** 목록이 바뀌었는지는 렌더 중에 알 수 있으므로
   * `key`(목록 동일성의 대리값)를 선택과 함께 저장하고, 키가 다르면 기본값(**HIGH만**)을
   * 그대로 쓴다. effect + setState로 같은 일을 하면 `react-hooks/set-state-in-effect`가 잡는
   * 연쇄 렌더가 되고, 한 프레임 동안 낡은 선택이 화면에 남는다.
   */
  const rowSignature = `${job?.id ?? ''}|${rows.map((r) => r.item.id).join(',')}`
  const defaultSelected = useMemo(
    () => new Set(rows.filter((r) => r.applicable && r.item.confidence === 'HIGH').map((r) => r.item.id)),
    [rows],
  )
  const [selection, setSelection] = useState<{ key: string; ids: Set<string> } | null>(null)
  const selected = selection && selection.key === rowSignature ? selection.ids : defaultSelected
  const setSelected = (ids: Set<string>) => setSelection({ key: rowSignature, ids })

  if (!job) {
    return (
      <p className="mb-3 text-xs text-fg-muted">
        잘못 인식된 단어를 AI가 찾아 <span className="whitespace-nowrap">원문 → 제안</span>으로 보여줍니다. 전사를
        읽지 않아도 검토할 수 있습니다.
      </p>
    )
  }

  const running = job.status === 'RUNNING'
  const staleJob = job.transcriptVersion !== transcriptContentVersion
  const selectable = rows.filter((r) => r.applicable)

  function toggle(id: string) {
    const next = new Set(selected)
    if (next.has(id)) next.delete(id)
    else next.add(id)
    setSelected(next)
  }

  async function apply() {
    const itemIds = [...selected]
    if (itemIds.length === 0 || !job) return
    setApplying(true)
    setError(null)
    setNotice(null)
    try {
      const res = await fetch(`/api/recordings/${recordingId}/proofread/apply`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ jobId: job.id, itemIds }),
      })
      const data = (await res.json().catch(() => ({}))) as {
        ok?: boolean
        error?: string
        applied?: string[]
        skipped?: { id: string; reason: string }[]
        staleAnalysisCount?: number
      }
      if (!res.ok || !data.ok) {
        setError(data.error || '적용에 실패했습니다')
        return
      }
      const appliedCount = data.applied?.length ?? 0
      const skippedList = data.skipped ?? []
      const staleCount = data.staleAnalysisCount ?? 0
      // 토스트 문구 형식은 `TranscriptEditor`의 저장 안내와 같은 계열을 유지한다.
      const parts = [`적용됨 ${appliedCount}건`]
      if (skippedList.length > 0) {
        const reasons = [...new Set(skippedList.map((s) => SKIP_REASON_LABEL[s.reason] ?? s.reason))]
        parts.push(`건너뜀 ${skippedList.length}건(${reasons.join(', ')})`)
      }
      if (staleCount > 0) parts.push(`분석 ${staleCount}건이 수정 전 전사 기준입니다`)
      setNotice(parts.join(' · '))
      onChanged()
    } catch {
      setError('적용 중 오류가 발생했습니다')
    } finally {
      setApplying(false)
    }
  }

  const retryButton = (
    <button
      type="button"
      disabled={starting}
      onClick={onStart}
      className={`${TOUCH_TARGET} rounded-md border border-border px-3 text-xs text-fg-muted disabled:opacity-50`}
    >
      {starting ? '검사 중…' : '다시 검사'}
    </button>
  )

  return (
    <div className="mb-4 flex flex-col gap-2 rounded-md border border-border bg-surface-muted/40 p-3">
      {running && (
        <>
          {/* 진행률은 **실제 값만** 표시한다 — 가짜 퍼센트를 만들지 않는다(task-023 기조).
              총 묶음 수와 완료 수는 서버가 세는 값 그대로다. */}
          <p className="text-xs font-medium text-fg">
            {job.totalBatches}개 구간 중 {job.doneBatches}개 검사 완료
          </p>
          <div className="h-1.5 w-full overflow-hidden rounded-full bg-surface-muted">
            <div
              className="h-full rounded-full bg-accent transition-all motion-safe:animate-pulse"
              style={{ width: `${Math.round((job.doneBatches / Math.max(1, job.totalBatches)) * 100)}%` }}
            />
          </div>
          {job.updatedAt && (
            <p className="text-xs text-fg-muted">
              마지막 진척 {formatElapsed(Math.max(0, serverNowMs - Date.parse(job.updatedAt)))}
            </p>
          )}
          {job.failedBatches > 0 && (
            <p className="text-xs text-amber-700 dark:text-amber-300">
              {job.failedBatches}개 구간을 검사하지 못했습니다.
            </p>
          )}
        </>
      )}

      {!running && job.status === 'FAILED' && (
        <div className="flex flex-wrap items-center justify-between gap-2">
          <p className="min-w-0 flex-1 text-xs whitespace-pre-line text-red-600 dark:text-red-400">
            {job.errorMessage || '교정 검사에 실패했습니다.'}
          </p>
          {retryButton}
        </div>
      )}

      {!running && job.status === 'DONE' && job.errorMessage && (
        <p className="rounded-md bg-amber-50 px-3 py-2 text-xs whitespace-pre-line text-amber-800 dark:bg-amber-950 dark:text-amber-200">
          {job.errorMessage}
        </p>
      )}

      {!running && job.status === 'DONE' && rows.length === 0 && (
        <div className="flex flex-wrap items-center justify-between gap-2">
          <p className="text-xs text-fg-muted">의심되는 단어를 찾지 못했습니다.</p>
          {retryButton}
        </div>
      )}

      {staleJob && rows.length > 0 && (
        <p className="rounded-md bg-amber-50 px-3 py-2 text-xs text-amber-800 dark:bg-amber-950 dark:text-amber-200">
          검사 이후 전사가 수정됐습니다. 위치를 찾지 못한 항목은 선택할 수 없습니다.
        </p>
      )}

      {rows.length > 0 && (
        <>
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-xs text-fg-muted">{rows.length}건 검출</span>
            <button
              type="button"
              onClick={() =>
                setSelected(
                  new Set(selectable.filter((r) => r.item.confidence === 'HIGH').map((r) => r.item.id)),
                )
              }
              className={`${TOUCH_TARGET} rounded-md border border-border px-3 text-xs text-fg-muted`}
            >
              확신도 높음만
            </button>
            <button
              type="button"
              onClick={() => setSelected(new Set(selectable.map((r) => r.item.id)))}
              className={`${TOUCH_TARGET} rounded-md border border-border px-3 text-xs text-fg-muted`}
            >
              전체 선택
            </button>
            <button
              type="button"
              onClick={() => setSelected(new Set())}
              className={`${TOUCH_TARGET} rounded-md border border-border px-3 text-xs text-fg-muted`}
            >
              전체 해제
            </button>
            {!running && retryButton}
          </div>

          <ul className="flex flex-col gap-2">
            {rows.map((r) => (
              <li
                key={r.item.id}
                className={`flex items-start gap-2 rounded-md border border-border bg-surface p-2 ${r.applicable ? '' : 'opacity-50'}`}
              >
                <input
                  type="checkbox"
                  aria-label={`${r.item.original} → ${r.item.suggested} 적용`}
                  className="mt-1 size-4 shrink-0"
                  disabled={!r.applicable || applying}
                  checked={selected.has(r.item.id)}
                  onChange={() => toggle(r.item.id)}
                />
                <div className="min-w-0 flex-1">
                  <p className="flex flex-wrap items-center gap-2 text-sm break-words text-fg">
                    <span className="text-fg-muted line-through">{r.item.original}</span>
                    <span aria-hidden>→</span>
                    <span className="font-medium">{r.item.suggested}</span>
                    <span
                      className={`rounded px-1.5 py-0.5 text-[10px] ${CONFIDENCE_CLASS[r.item.confidence] ?? CONFIDENCE_CLASS.MEDIUM}`}
                    >
                      확신도 {CONFIDENCE_LABEL[r.item.confidence] ?? r.item.confidence}
                    </span>
                    {/* Ask 인용 딥링크가 쓰는 앵커 규칙을 그대로 재사용한다(`#t-<floor(startSec)>`). */}
                    <a href={`#t-${Math.floor(r.startSec)}`} className="text-xs text-accent underline">
                      해당 구간
                    </a>
                  </p>
                  {r.snippet ? (
                    <p className="mt-1 text-xs break-words text-fg-subtle">
                      {r.snippet.before}
                      <mark className="bg-amber-200 px-0.5 dark:bg-amber-800">{r.snippet.target}</mark>
                      {r.snippet.after}
                    </p>
                  ) : (
                    <p className="mt-1 text-xs text-fg-subtle">전사가 바뀌어 이 항목은 적용할 수 없습니다.</p>
                  )}
                  {r.item.reason && <p className="mt-1 text-xs text-fg-muted break-words">{r.item.reason}</p>}
                </div>
              </li>
            ))}
          </ul>

          {disabledReason && <p className="text-xs text-amber-700 dark:text-amber-300">{disabledReason}</p>}
          {error && <p className="text-xs text-red-600 dark:text-red-400">{error}</p>}

          <div>
            <button
              type="button"
              disabled={applying || selected.size === 0 || !!disabledReason}
              onClick={() => void apply()}
              className={`${TOUCH_TARGET} rounded-md bg-accent px-4 text-xs font-medium text-accent-fg disabled:opacity-50`}
            >
              {applying ? '적용 중…' : `선택 ${selected.size}건 적용`}
            </button>
          </div>
        </>
      )}

      {notice && <p className="text-xs text-fg-muted">{notice}</p>}
    </div>
  )
}
