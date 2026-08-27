'use client'

/**
 * /recordings — 녹음 목록. task-013 긴급 수정: 이전엔 이 목록 페이지가 없어서
 * `/recordings/upload`(업로드)·`/recordings/[id]`(상세)로만 접근 가능했고, 업로드 후
 * 다시 돌아올 곳이 없었다. `templates/page.tsx`/`notebooks/page.tsx`와 동일한 목록 패턴을
 * 따른다. `GET /api/recordings`는 task-002에서 이미 구현되어 있다(`route.ts` 참고).
 */
import Link from 'next/link'
import { useEffect, useState } from 'react'
import { buildDeleteConfirmMessage } from './_lib/deleteConfirm'

interface RecordingListItem {
  id: string
  title: string
  status: string
  durationSec: number | null
  topic: string | null
  createdAt: string
}

const STATUS_LABEL: Record<string, string> = {
  UPLOADED: '업로드됨',
  TRANSCRIBING: '전사 중',
  TRANSCRIBED: '전사 완료',
  ANALYZING: '분석 중',
  ANALYZED: '분석 완료',
  FAILED: '실패',
}

const STATUS_STYLE: Record<string, string> = {
  UPLOADED: 'bg-neutral-100 text-neutral-600',
  TRANSCRIBING: 'bg-amber-50 text-amber-700',
  TRANSCRIBED: 'bg-blue-50 text-blue-600',
  ANALYZING: 'bg-amber-50 text-amber-700',
  ANALYZED: 'bg-green-50 text-green-700',
  FAILED: 'bg-red-50 text-red-700',
}

function formatDuration(sec: number | null): string | null {
  if (sec === null) return null
  const m = Math.floor(sec / 60)
  const s = Math.round(sec % 60)
  return `${m}:${String(s).padStart(2, '0')}`
}

export default function RecordingsPage() {
  const [recordings, setRecordings] = useState<RecordingListItem[] | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [deletingId, setDeletingId] = useState<string | null>(null)

  useEffect(() => {
    let cancelled = false
    async function load() {
      try {
        const res = await fetch('/api/recordings', { cache: 'no-store' })
        const data = (await res.json().catch(() => ({}))) as {
          ok?: boolean
          recordings?: RecordingListItem[]
          error?: string
        }
        if (cancelled) return
        if (!res.ok || !data.ok || !data.recordings) {
          setError(data.error || '녹음 목록을 불러오지 못했습니다')
          return
        }
        setRecordings(data.recordings)
      } catch {
        if (!cancelled) setError('녹음 목록을 불러오는 중 오류가 발생했습니다')
      }
    }
    void load()
    return () => {
      cancelled = true
    }
  }, [])

  async function remove(target: RecordingListItem) {
    if (!window.confirm(buildDeleteConfirmMessage(target.title, target.status))) return
    setDeletingId(target.id)
    setError(null)
    try {
      const res = await fetch(`/api/recordings/${target.id}`, { method: 'DELETE' })
      const data = (await res.json().catch(() => ({}))) as { ok?: boolean; error?: string }
      if (!res.ok || !data.ok) {
        setError(data.error || '삭제에 실패했습니다')
        return
      }
      setRecordings((prev) => (prev ? prev.filter((r) => r.id !== target.id) : prev))
    } catch {
      setError('삭제 중 오류가 발생했습니다')
    } finally {
      setDeletingId(null)
    }
  }

  return (
    <main className="mx-auto flex w-full max-w-2xl flex-1 flex-col gap-6 px-4 py-10">
      <div className="flex items-center justify-between">
        <h1 className="text-xl font-semibold text-neutral-900">녹음</h1>
        <Link
          href="/recordings/upload"
          className="rounded-md bg-neutral-900 px-4 py-2 text-sm font-medium text-white"
        >
          녹음 업로드
        </Link>
      </div>

      {error && <p className="text-sm text-red-600">{error}</p>}
      {!recordings && !error && <p className="text-sm text-neutral-500">불러오는 중…</p>}
      {recordings && recordings.length === 0 && (
        <p className="text-sm text-neutral-500">
          아직 녹음이 없습니다. &quot;녹음 업로드&quot;로 첫 녹음 파일을 올려 보세요.
        </p>
      )}

      {recordings && recordings.length > 0 && (
        <ul className="flex flex-col gap-3">
          {recordings.map((r) => {
            const duration = formatDuration(r.durationSec)
            return (
              <li key={r.id} className="rounded-lg border border-neutral-200 bg-white p-4">
                <div className="flex items-start justify-between gap-3">
                  <Link href={`/recordings/${r.id}`} className="font-medium text-neutral-900 hover:underline">
                    {r.title}
                  </Link>
                  <div className="flex shrink-0 items-center gap-2">
                    <span
                      className={`rounded-full px-2 py-0.5 text-xs ${STATUS_STYLE[r.status] ?? 'bg-neutral-100 text-neutral-600'}`}
                    >
                      {STATUS_LABEL[r.status] ?? r.status}
                    </span>
                    <button
                      type="button"
                      aria-label={`${r.title} 삭제`}
                      disabled={deletingId === r.id}
                      onClick={() => void remove(r)}
                      className="rounded-md border border-red-200 px-2 py-1 text-xs text-red-600 disabled:opacity-50"
                    >
                      {deletingId === r.id ? '삭제 중…' : '삭제'}
                    </button>
                  </div>
                </div>
                <div className="mt-1 flex flex-wrap items-center gap-2 text-xs text-neutral-500">
                  {duration && <span>{duration}</span>}
                  {r.topic && <span>{r.topic}</span>}
                  <span>{new Date(r.createdAt).toLocaleDateString('ko-KR')}</span>
                </div>
              </li>
            )
          })}
        </ul>
      )}
    </main>
  )
}
