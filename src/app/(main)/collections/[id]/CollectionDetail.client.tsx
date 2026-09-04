'use client'

import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { useEffect, useState } from 'react'
import FilterFields, { filterJsonToFormValue, formValueToFilterJson, type FilterFormValue } from '../_components/FilterFields.client'
import BackLink from '@/components/nav/BackLink'
import { TOUCH_TARGET, TOUCH_TARGET_FIELD } from '@/components/nav/touchTarget'

interface CollectionData {
  id: string
  name: string
  filterJson: Record<string, unknown>
}

interface MatchedRecording {
  recordingId: string
  title: string
  status: string
  createdAt: string
  notebook: { id: string; name: string } | null
}

export default function CollectionDetail({ id }: { id: string }) {
  const router = useRouter()
  const [collection, setCollection] = useState<CollectionData | null>(null)
  const [name, setName] = useState('')
  const [filter, setFilter] = useState<FilterFormValue | null>(null)
  const [recordings, setRecordings] = useState<MatchedRecording[] | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [recordingsError, setRecordingsError] = useState<string | null>(null)
  const [notice, setNotice] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)
  // 삭제는 `saving`과 분리한다 — 하나로 묶으면 삭제 중에 저장 버튼이 "저장 중…"으로 바뀐다.
  const [deleting, setDeleting] = useState(false)
  // save() 후 결과 목록 재조회를 트리거하는 용도(값 자체는 안 씀) — RecordingDetail.client.tsx와
  // 동일 관용구. effect 밖에서 async 함수를 정의해 호출하면 `react-hooks/set-state-in-effect`가
  // "effect 본문에서 동기 setState"로 오판한다(await 경계를 추적하지 못함).
  const [recordingsReloadKey, setRecordingsReloadKey] = useState(0)

  useEffect(() => {
    let cancelled = false
    async function load() {
      try {
        const res = await fetch(`/api/collections/${id}`, { cache: 'no-store' })
        const data = (await res.json().catch(() => ({}))) as { ok?: boolean; collection?: CollectionData; error?: string }
        if (cancelled) return
        if (!res.ok || !data.ok || !data.collection) {
          setError(data.error || '컬렉션을 불러오지 못했습니다')
          return
        }
        setCollection(data.collection)
        setName(data.collection.name)
        setFilter(filterJsonToFormValue(data.collection.filterJson))
      } catch {
        if (!cancelled) setError('불러오는 중 오류가 발생했습니다')
      }
    }
    void load()
    return () => {
      cancelled = true
    }
  }, [id])

  useEffect(() => {
    let cancelled = false
    async function loadRecordings() {
      setRecordingsError(null)
      try {
        const res = await fetch(`/api/collections/${id}/recordings`, { cache: 'no-store' })
        if (cancelled) return
        const data = (await res.json().catch(() => ({}))) as { ok?: boolean; recordings?: MatchedRecording[]; error?: string }
        if (cancelled) return
        if (!res.ok || !data.ok || !data.recordings) {
          setRecordingsError(data.error || '결과를 불러오지 못했습니다')
          return
        }
        setRecordings(data.recordings)
      } catch {
        if (!cancelled) setRecordingsError('결과를 불러오는 중 오류가 발생했습니다')
      }
    }
    void loadRecordings()
    return () => {
      cancelled = true
    }
  }, [id, recordingsReloadKey])

  async function save() {
    if (!filter) return
    setSaving(true)
    setError(null)
    setNotice(null)
    try {
      const res = await fetch(`/api/collections/${id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name, filterJson: formValueToFilterJson(filter) }),
      })
      const data = (await res.json().catch(() => ({}))) as { ok?: boolean; collection?: CollectionData; error?: string }
      if (!res.ok || !data.ok || !data.collection) {
        setError(data.error || '저장에 실패했습니다')
        return
      }
      setCollection(data.collection)
      setNotice('저장했습니다.')
      setRecordingsReloadKey((k) => k + 1)
    } catch {
      setError('저장 중 오류가 발생했습니다')
    } finally {
      setSaving(false)
    }
  }

  async function remove() {
    if (!confirm('이 스마트 컬렉션을 삭제하시겠습니까? (녹음 자체는 삭제되지 않습니다)')) return
    setDeleting(true)
    setError(null)
    setNotice(null)
    try {
      const res = await fetch(`/api/collections/${id}`, { method: 'DELETE' })
      const data = (await res.json().catch(() => ({}))) as { ok?: boolean; error?: string }
      if (!res.ok || !data.ok) {
        setError(data.error || '삭제에 실패했습니다')
        return
      }
      // task-030 후속 — 이전에는 "컬렉션이 삭제되었습니다."만 남는 막다른 화면이었다(사용자가
      // "빈 화면"으로 보고). 삭제 대상이 사라졌으므로 뒤로가기로 이 상세에 되돌아오지 않게
      // RecordingDetail과 동일하게 replace로 목록에 착지시킨다.
      router.replace('/collections')
    } catch {
      setError('삭제 중 오류가 발생했습니다')
    } finally {
      setDeleting(false)
    }
  }

  return (
    <main className="mx-auto flex w-full max-w-2xl flex-1 flex-col gap-6 px-4 py-6 sm:py-10">
      <div className="flex flex-col gap-1">
        <BackLink href="/collections" label="컬렉션 목록" />
        {/* task-030 후속 — h1이 `스마트 컬렉션`이라는 일반 라벨이라 `새 스마트 컬렉션`(생성
            화면)과 한 단어 차이였고, 그 아래 구성도 같아 두 화면을 구분할 단서가 없었다.
            RecordingDetail과 동일하게 h1은 대상 이름, 화면 성격은 작은 라벨로 낸다. */}
        <h1 className="text-xl font-semibold break-words text-fg">{collection?.name || '스마트 컬렉션'}</h1>
        {collection && <p className="text-sm text-fg-subtle">스마트 컬렉션</p>}
      </div>

      {error && <p className="text-sm text-red-600 dark:text-red-400">{error}</p>}
      {(!collection || !filter) && !error && <p className="text-sm text-fg-subtle">불러오는 중…</p>}

      {collection && filter && (
        <>
          {notice && <p className="rounded-md bg-emerald-50 dark:bg-emerald-950 px-3 py-2 text-sm text-emerald-700 dark:text-emerald-300">{notice}</p>}

          <div className="flex flex-col gap-4 rounded-lg border border-border bg-surface p-5">
            <label className="flex flex-col gap-1 text-sm">
              <span className="font-medium text-fg-muted">이름</span>
              <input
                className={`${TOUCH_TARGET_FIELD} rounded-md border border-border px-3 text-sm`}
                value={name}
                onChange={(e) => {
                  setName(e.target.value)
                  setNotice(null)
                }}
              />
            </label>

            <FilterFields
              value={filter}
              onChange={(v) => {
                setFilter(v)
                setNotice(null)
              }}
            />

            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                disabled={saving || deleting}
                onClick={save}
                className={`${TOUCH_TARGET} rounded-md bg-accent px-4 text-sm font-medium text-accent-fg disabled:opacity-50`}
              >
                {saving ? '저장 중…' : '저장'}
              </button>
              <button
                type="button"
                disabled={saving || deleting}
                onClick={remove}
                className={`${TOUCH_TARGET} rounded-md border border-red-300 dark:border-red-700 px-4 text-sm font-medium text-red-600 dark:text-red-400 disabled:opacity-50`}
              >
                {deleting ? '삭제 중…' : '컬렉션 삭제'}
              </button>
            </div>
          </div>

          <div className="flex flex-col gap-3">
            <h2 className="text-sm font-semibold text-fg">조건에 매칭되는 녹음 {recordings ? `(${recordings.length})` : ''}</h2>
            {recordingsError && <p className="text-sm text-red-600 dark:text-red-400">{recordingsError}</p>}
            {!recordings && !recordingsError && <p className="text-sm text-fg-subtle">불러오는 중…</p>}
            {recordings && recordings.length === 0 && <p className="text-sm text-fg-subtle">조건에 맞는 녹음이 없습니다.</p>}
            <ul className="flex flex-col gap-2">
              {recordings?.map((r) => (
                <li key={r.recordingId} className="rounded-lg border border-border bg-surface p-3">
                  <Link href={`/recordings/${r.recordingId}`} className={`${TOUCH_TARGET} font-medium break-words text-fg hover:underline`}>
                    {r.title}
                  </Link>
                  <span className="ml-2 rounded-full bg-surface-muted px-2 py-0.5 text-xs text-fg-muted">{r.status}</span>
                  {r.notebook && <span className="ml-2 text-xs text-fg-subtle">{r.notebook.name}</span>}
                </li>
              ))}
            </ul>
          </div>
        </>
      )}
    </main>
  )
}
