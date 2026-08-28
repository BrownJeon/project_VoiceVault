'use client'

/**
 * `/tags` — 태그 관리(생성·이름변경·삭제) 화면. task-015 IMP-005.
 *
 * **왜 별도 화면인가(배치 판단 근거)**
 *  1. Tag는 Recording·KnowledgeSource·SmartCollection이 함께 참조하는 **사용자 단위 자산**이다
 *     (`Tag.userId` 스코프, `@@unique([userId, name])`). 이름변경·삭제의 파급은 지금 보고 있는
 *     녹음 하나를 훨씬 넘어서므로(다른 녹음·지식소스·컬렉션 조건까지 바뀐다), 녹음 상세에
 *     인라인으로 두면 화면의 책임 범위와 조작의 파급 범위가 어긋난다. 녹음 상세(`TagPanel`)는
 *     "이 녹음에 붙였다 뗀다"까지만 담당한다.
 *  2. 반대로 `/tags/[id]` 상세 라우트는 두지 않는다 — Tag는 name(+namespace) 외에 본문이 없어
 *     상세 페이지에 담을 내용이 입력 한 칸뿐이다. 입력이 하나뿐인 엔티티는 목록 화면 인라인으로
 *     처리한다는 판단은 `/notebooks`(생성 인라인, 상세는 소속 녹음 목록이 있어서 존재)에서
 *     이미 쓴 기준과 같다.
 *  3. 목록·카드 레이아웃(`<ul><li>` + `max-w-2xl` 중앙정렬)은 `/notebooks`·`/templates` 목록과
 *     동일한 이 프로젝트 표준 패턴을 따른다.
 *
 * 삭제는 확인 다이얼로그 필수(task-015 공통 요구) — 문구는 `_lib/deleteConfirm.ts`가 만들고
 * 부착 건수(녹음/지식소스)를 근거로 함께 보여준다.
 */
import { useEffect, useState } from 'react'
import type { FormEvent } from 'react'
import { buildTagDeleteConfirmMessage } from './_lib/deleteConfirm'
import { TOUCH_TARGET, TOUCH_TARGET_FIELD } from '@/components/nav/touchTarget'

interface TagListItem {
  id: string
  name: string
  namespace: string | null
  _count: { recordings: number; knowledgeSources: number }
}

function sortByName(list: TagListItem[]): TagListItem[] {
  return [...list].sort((a, b) => a.name.localeCompare(b.name, 'ko'))
}

export default function TagsPage() {
  const [tags, setTags] = useState<TagListItem[] | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [busyId, setBusyId] = useState<string | null>(null)
  // 행별 편집 중인 이름. 저장 전까지 서버 상태(tags)를 건드리지 않는다.
  const [drafts, setDrafts] = useState<Record<string, string>>({})

  const [name, setName] = useState('')
  const [creating, setCreating] = useState(false)
  const [createError, setCreateError] = useState<string | null>(null)

  useEffect(() => {
    let cancelled = false
    async function load() {
      try {
        const res = await fetch('/api/tags', { cache: 'no-store' })
        const data = (await res.json().catch(() => ({}))) as { ok?: boolean; tags?: TagListItem[]; error?: string }
        if (cancelled) return
        if (!res.ok || !data.ok || !data.tags) {
          setError(data.error || '태그 목록을 불러오지 못했습니다')
          return
        }
        setTags(data.tags)
      } catch {
        if (!cancelled) setError('태그 목록을 불러오는 중 오류가 발생했습니다')
      }
    }
    void load()
    return () => {
      cancelled = true
    }
  }, [])

  async function handleCreate(e: FormEvent) {
    e.preventDefault()
    const trimmed = name.trim()
    if (!trimmed) {
      setCreateError('이름은 필수입니다')
      return
    }
    setCreating(true)
    setCreateError(null)
    try {
      const res = await fetch('/api/tags', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: trimmed }),
      })
      const data = (await res.json().catch(() => ({}))) as {
        ok?: boolean
        tag?: { id: string; name: string; namespace: string | null }
        error?: string
      }
      if (!res.ok || !data.ok || !data.tag) {
        setCreateError(data.error || '태그 생성에 실패했습니다')
        return
      }
      const created = data.tag
      // POST /api/tags는 같은 이름이 이미 있으면 **기존 태그를 200으로 그대로 돌려준다**
      // (라우트 주석 — 재시도 편의). 그 응답을 새 행으로 추가하면 목록에 중복이 생기므로
      // 이미 목록에 있는 id인지로 구분해 안내만 하고 목록은 그대로 둔다.
      if ((tags ?? []).some((t) => t.id === created.id)) {
        setCreateError('같은 이름의 태그가 이미 있습니다')
        return
      }
      setTags((prev) =>
        prev ? sortByName([...prev, { ...created, _count: { recordings: 0, knowledgeSources: 0 } }]) : prev,
      )
      setName('')
    } catch {
      setCreateError('태그 생성 중 오류가 발생했습니다')
    } finally {
      setCreating(false)
    }
  }

  async function rename(tag: TagListItem) {
    const next = (drafts[tag.id] ?? tag.name).trim()
    if (!next || next === tag.name) return
    setBusyId(tag.id)
    setError(null)
    try {
      const res = await fetch(`/api/tags/${tag.id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: next }),
      })
      const data = (await res.json().catch(() => ({}))) as { ok?: boolean; tag?: { name: string }; error?: string }
      if (!res.ok || !data.ok || !data.tag) {
        // 409(같은 이름 존재) 등 서버 사유를 그대로 노출한다.
        setError(data.error || '이름 변경에 실패했습니다')
        return
      }
      const savedName = data.tag.name
      setTags((prev) => (prev ? sortByName(prev.map((t) => (t.id === tag.id ? { ...t, name: savedName } : t))) : prev))
      setDrafts((prev) => {
        const rest = { ...prev }
        delete rest[tag.id]
        return rest
      })
    } catch {
      setError('이름 변경 중 오류가 발생했습니다')
    } finally {
      setBusyId(null)
    }
  }

  async function remove(tag: TagListItem) {
    if (!window.confirm(buildTagDeleteConfirmMessage(tag.name, tag._count))) return
    setBusyId(tag.id)
    setError(null)
    try {
      const res = await fetch(`/api/tags/${tag.id}`, { method: 'DELETE' })
      const data = (await res.json().catch(() => ({}))) as { ok?: boolean; error?: string }
      if (!res.ok || !data.ok) {
        setError(data.error || '삭제에 실패했습니다')
        return
      }
      setTags((prev) => (prev ? prev.filter((t) => t.id !== tag.id) : prev))
    } catch {
      setError('삭제 중 오류가 발생했습니다')
    } finally {
      setBusyId(null)
    }
  }

  return (
    <main className="mx-auto flex w-full max-w-2xl flex-1 flex-col gap-6 px-4 py-6 sm:py-10">
      <div>
        <h1 className="text-xl font-semibold text-fg">태그</h1>
        <p className="mt-1 text-sm text-fg-subtle">
          여기서 바꾼 이름·삭제는 이 태그를 쓰는 모든 녹음·지식소스에 함께 반영됩니다. 특정 녹음에만
          붙이거나 떼는 것은 녹음 상세 화면에서 합니다.
        </p>
      </div>

      <form onSubmit={handleCreate} className="flex flex-col gap-3 rounded-lg border border-border bg-surface p-4 sm:flex-row sm:items-end">
        <label className="flex flex-1 flex-col gap-1 text-sm">
          <span className="font-medium text-fg-muted">새 태그 이름</span>
          <input
            className={`${TOUCH_TARGET_FIELD} rounded-md border border-border px-3 text-sm`}
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="예: 회의록"
          />
        </label>
        <button
          type="submit"
          disabled={creating}
          className={`${TOUCH_TARGET} rounded-md bg-accent px-4 text-sm font-medium text-accent-fg disabled:opacity-50`}
        >
          {creating ? '만드는 중…' : '만들기'}
        </button>
        {createError && <p className="text-sm text-red-600 dark:text-red-400 sm:basis-full">{createError}</p>}
      </form>

      {error && <p className="text-sm text-red-600 dark:text-red-400">{error}</p>}
      {!tags && !error && <p className="text-sm text-fg-subtle">불러오는 중…</p>}
      {tags && tags.length === 0 && (
        <p className="text-sm text-fg-subtle">아직 태그가 없습니다. 위에서 만들거나, 녹음 상세에서 추천 태그를 부착해 보세요.</p>
      )}

      {tags && tags.length > 0 && (
        <ul className="flex flex-col gap-3">
          {tags.map((t) => {
            const draft = drafts[t.id] ?? t.name
            const busy = busyId === t.id
            return (
              <li key={t.id} className="flex flex-col gap-2 rounded-lg border border-border bg-surface p-4">
                <input
                  className={`${TOUCH_TARGET_FIELD} rounded-md border border-border px-3 text-sm`}
                  value={draft}
                  aria-label={`${t.name} 태그 이름`}
                  onChange={(e) => setDrafts((prev) => ({ ...prev, [t.id]: e.target.value }))}
                />
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-xs text-fg-subtle">
                    녹음 {t._count.recordings}개 · 지식소스 {t._count.knowledgeSources}개
                  </span>
                  <div className="flex gap-2">
                    <button
                      type="button"
                      disabled={busy || !draft.trim() || draft.trim() === t.name}
                      onClick={() => void rename(t)}
                      className={`${TOUCH_TARGET} rounded-md bg-accent px-3 text-sm font-medium text-accent-fg disabled:opacity-50`}
                    >
                      이름 저장
                    </button>
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => void remove(t)}
                      aria-label={`${t.name} 태그 삭제`}
                      className={`${TOUCH_TARGET} rounded-md border border-red-300 dark:border-red-700 px-3 text-sm font-medium text-red-600 dark:text-red-400 disabled:opacity-50`}
                    >
                      삭제
                    </button>
                  </div>
                </div>
              </li>
            )
          })}
        </ul>
      )}
    </main>
  )
}
