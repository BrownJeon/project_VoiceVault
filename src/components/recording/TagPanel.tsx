'use client'

/**
 * 녹음 상세(`/recordings/[id]`)의 태그 부착·해제 패널 — task-015 IMP-005.
 *
 * ★ 불변식(깨뜨리지 말 것): `POST /api/tags/suggest`는 Tag를 만들지 않는다(task-004에서
 *   전수 grep으로 증명된 성질). 이 패널도 "태그 추천 받기"만으로는 **아무것도 생성·부착하지
 *   않는다** — 후보를 화면에 그릴 뿐이다. 생성·부착은 사용자가 후보를 골라 "선택한 태그 부착"을
 *   눌렀을 때 `POST /api/recordings/[id]/tags` **한 곳에서만** 일어난다(기존 태그는 `tagIds`,
 *   신규 후보는 `newTagNames` → 서버가 `upsert`로 생성). 후보의 `defaultSelected`(exact/alias)는
 *   체크박스를 미리 켜 둘 뿐이고, 제출은 언제나 사용자 클릭이다.
 *   자동 매칭(`src/lib/tags/autoTag.ts`)도 결정적 매칭만 하고 태그를 만들지 않는다 — 그 설계를
 *   화면 쪽에서 우회하지 않기 위해, 이 컴포넌트에는 "추천 응답을 받아 자동 부착"하는 경로가 없다.
 *
 * 해제(`DELETE /api/recordings/[id]/tags/[tagId]`)에는 확인 다이얼로그를 두지 않는다 — 태그 본체가
 * 아니라 `RecordingTag` 연결만 끊는 되돌릴 수 있는 조작이고(바로 아래 입력창에서 즉시 재부착 가능),
 * task-015 "삭제는 확인 다이얼로그 필수(되돌릴 수 없음 명시)" 요구는 되돌릴 수 없는 삭제에
 * 적용한다. 태그 **본체** 삭제는 `/tags` 관리 화면에서 파급 범위를 명시한 확인 문구와 함께 처리한다.
 */
import { useEffect, useState } from 'react'
import type { FormEvent } from 'react'
import { TOUCH_TARGET, TOUCH_TARGET_ICON, TOUCH_TARGET_FIELD } from '@/components/nav/touchTarget'

export interface TagPanelTag {
  id: string
  name: string
}

/** `/api/tags/suggest` 응답 1건 — `src/lib/tags/autoTag.ts`의 `TagSuggestion`과 같은 모양. */
interface TagSuggestionItem {
  rawKeyword: string
  tagId: string | null
  matchType: 'exact' | 'alias' | 'fuzzy' | 'none'
  matchedName: string | null
  confidence: number
  defaultSelected: boolean
}

/** 신규 후보(tagId=null)는 id가 없으므로 원문 키워드로 선택 키를 만든다. */
function suggestionKey(s: TagSuggestionItem): string {
  return s.tagId ? `tag:${s.tagId}` : `new:${s.rawKeyword}`
}

function suggestionLabel(s: TagSuggestionItem): string {
  return s.matchedName ?? s.rawKeyword
}

function suggestionBadge(s: TagSuggestionItem): string {
  switch (s.matchType) {
    case 'exact':
      return '기존 태그'
    case 'alias':
      return '기존 태그 · 별칭'
    case 'fuzzy':
      return `기존 태그 · 유사 ${Math.round(s.confidence * 100)}%`
    default:
      return '새 태그'
  }
}

function mergeTags(prev: TagPanelTag[], incoming: TagPanelTag[]): TagPanelTag[] {
  const byId = new Map(prev.map((t) => [t.id, t]))
  for (const t of incoming) byId.set(t.id, t)
  return [...byId.values()].sort((a, b) => a.name.localeCompare(b.name, 'ko'))
}

export default function TagPanel({ recordingId }: { recordingId: string }) {
  // null = 아직 조회 중(빈 배열과 구분해야 "아직 태그가 없습니다"가 깜빡이지 않는다 —
  // `collections/_components/FilterFields.client.tsx`가 task-012에서 정리한 관례).
  const [tags, setTags] = useState<TagPanelTag[] | null>(null)
  const [allTags, setAllTags] = useState<TagPanelTag[]>([])
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [input, setInput] = useState('')
  const [suggestions, setSuggestions] = useState<TagSuggestionItem[] | null>(null)
  const [selected, setSelected] = useState<string[]>([])
  const [suggesting, setSuggesting] = useState(false)

  useEffect(() => {
    let cancelled = false
    async function load() {
      try {
        const [attached, all] = await Promise.all([
          fetch(`/api/recordings/${recordingId}/tags`, { cache: 'no-store' }).then((r) => r.json().catch(() => ({}))),
          fetch('/api/tags', { cache: 'no-store' }).then((r) => r.json().catch(() => ({}))),
        ])
        if (cancelled) return
        if (attached?.ok) setTags(attached.tags ?? [])
        else setError('태그를 불러오지 못했습니다')
        // 전체 태그 목록은 입력 자동완성(datalist)용 보조 데이터라, 실패해도 부착을 막지 않는다.
        if (all?.ok) setAllTags(all.tags ?? [])
      } catch {
        if (!cancelled) setError('태그를 불러오는 중 오류가 발생했습니다')
      }
    }
    void load()
    return () => {
      cancelled = true
    }
  }, [recordingId])

  /** 부착은 이 함수 하나로만 일어난다(위 불변식 주석 참고). */
  async function attach(payload: { tagIds?: string[]; newTagNames?: string[] }): Promise<boolean> {
    setBusy(true)
    setError(null)
    try {
      const res = await fetch(`/api/recordings/${recordingId}/tags`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      })
      const data = (await res.json().catch(() => ({}))) as { ok?: boolean; tags?: TagPanelTag[]; error?: string }
      if (!res.ok || !data.ok || !data.tags) {
        setError(data.error || '태그 부착에 실패했습니다')
        return false
      }
      setTags(data.tags)
      // 새로 만들어진 태그도 자동완성 목록에 즉시 반영(다음 녹음에서 재사용 가능).
      setAllTags((prev) => mergeTags(prev, data.tags ?? []))
      return true
    } catch {
      setError('태그 부착 중 오류가 발생했습니다')
      return false
    } finally {
      setBusy(false)
    }
  }

  async function handleAdd(e: FormEvent) {
    e.preventDefault()
    const name = input.trim().normalize('NFC')
    if (!name) return
    // 이름이 정확히 같은 기존 태그가 있으면 그 id로 부착한다. 못 찾아 newTagNames로 보내도
    // 서버가 `userId_name` upsert라 중복 생성되지 않는다(어느 경로든 사용자 확정 액션).
    const existing = allTags.find((t) => t.name.normalize('NFC') === name)
    const ok = await attach(existing ? { tagIds: [existing.id] } : { newTagNames: [name] })
    if (ok) setInput('')
  }

  async function detach(tagId: string) {
    setBusy(true)
    setError(null)
    try {
      const res = await fetch(`/api/recordings/${recordingId}/tags/${tagId}`, { method: 'DELETE' })
      const data = (await res.json().catch(() => ({}))) as { ok?: boolean; error?: string }
      if (!res.ok || !data.ok) {
        setError(data.error || '태그 해제에 실패했습니다')
        return
      }
      setTags((prev) => (prev ? prev.filter((t) => t.id !== tagId) : prev))
    } catch {
      setError('태그 해제 중 오류가 발생했습니다')
    } finally {
      setBusy(false)
    }
  }

  /** 후보 조회 전용 — 여기서는 어떤 Tag도 만들지 않고 어떤 RecordingTag도 붙이지 않는다. */
  async function loadSuggestions() {
    setSuggesting(true)
    setError(null)
    try {
      const res = await fetch('/api/tags/suggest', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ recordingId }),
      })
      const data = (await res.json().catch(() => ({}))) as {
        ok?: boolean
        suggestions?: TagSuggestionItem[]
        error?: string
      }
      if (!res.ok || !data.ok || !data.suggestions) {
        setError(data.error || '추천 태그를 불러오지 못했습니다')
        return
      }
      const attachedIds = new Set((tags ?? []).map((t) => t.id))
      const fresh = data.suggestions.filter((s) => !(s.tagId && attachedIds.has(s.tagId)))
      setSuggestions(fresh)
      setSelected(fresh.filter((s) => s.defaultSelected).map(suggestionKey))
    } catch {
      setError('추천 태그를 불러오는 중 오류가 발생했습니다')
    } finally {
      setSuggesting(false)
    }
  }

  function toggleSuggestion(key: string) {
    setSelected((prev) => (prev.includes(key) ? prev.filter((k) => k !== key) : [...prev, key]))
  }

  async function applySuggestions() {
    if (!suggestions) return
    const chosen = suggestions.filter((s) => selected.includes(suggestionKey(s)))
    const tagIds = chosen.filter((s) => s.tagId).map((s) => s.tagId as string)
    const newTagNames = chosen.filter((s) => !s.tagId).map((s) => s.rawKeyword)
    if (tagIds.length === 0 && newTagNames.length === 0) {
      setError('부착할 태그를 하나 이상 선택하세요')
      return
    }
    const ok = await attach({ tagIds, newTagNames })
    if (ok) {
      setSuggestions(null)
      setSelected([])
    }
  }

  const unattached = allTags.filter((t) => !(tags ?? []).some((a) => a.id === t.id))

  return (
    <section className="flex flex-col gap-3 rounded-lg border border-border bg-surface p-5">
      <div className="flex items-center justify-between gap-3">
        <h2 className="text-sm font-semibold text-fg">태그</h2>
        <button
          type="button"
          disabled={suggesting || busy}
          onClick={() => void loadSuggestions()}
          className={`${TOUCH_TARGET} shrink-0 rounded-md border border-border px-3 text-xs font-medium text-fg-muted disabled:opacity-50`}
        >
          {suggesting ? '추천 받는 중…' : '태그 추천 받기'}
        </button>
      </div>

      {error && <p className="text-sm text-red-600 dark:text-red-400">{error}</p>}

      {!tags && !error && <p className="text-sm text-fg-subtle">불러오는 중…</p>}
      {tags && tags.length === 0 && <p className="text-sm text-fg-subtle">아직 부착된 태그가 없습니다.</p>}

      {tags && tags.length > 0 && (
        <ul className="flex flex-wrap gap-2">
          {tags.map((t) => (
            <li key={t.id} className="flex min-h-11 max-w-full items-center gap-1 rounded-full border border-border py-1 pl-3 text-xs text-fg-muted">
              <span className="min-w-0 break-words">{t.name}</span>
              <button
                type="button"
                disabled={busy}
                onClick={() => void detach(t.id)}
                aria-label={`${t.name} 태그 해제`}
                className={`${TOUCH_TARGET_ICON} shrink-0 rounded-full text-fg-subtle hover:text-red-600 dark:hover:text-red-400 disabled:opacity-50`}
              >
                ×
              </button>
            </li>
          ))}
        </ul>
      )}

      <form onSubmit={handleAdd} className="flex flex-col gap-2 sm:flex-row">
        <label className="flex flex-1 flex-col gap-1 text-sm">
          <input
            className={`${TOUCH_TARGET_FIELD} w-full rounded-md border border-border px-3 text-sm`}
            value={input}
            onChange={(e) => setInput(e.target.value)}
            list="tag-panel-existing"
            placeholder="태그 이름 (기존 태그는 자동완성)"
            aria-label="태그 이름"
          />
        </label>
        <datalist id="tag-panel-existing">
          {unattached.map((t) => (
            <option key={t.id} value={t.name} />
          ))}
        </datalist>
        <button
          type="submit"
          disabled={busy || !input.trim()}
          className={`${TOUCH_TARGET} shrink-0 rounded-md bg-accent px-4 text-sm font-medium text-accent-fg disabled:opacity-50`}
        >
          부착
        </button>
      </form>

      {suggestions && (
        <div className="flex flex-col gap-2 rounded-md border border-border bg-surface-muted p-3">
          {/* 이 블록의 배경이 bg-surface-muted라 fg-subtle은 라이트에서 4.35:1(AA 미달)이다.
              surface 위였다면 통과하지만 여기서는 안 된다 — fg-muted(7.17:1)를 쓴다. */}
          <p className="text-xs text-fg-muted">
            추천은 후보만 보여줍니다 — 선택해서 부착할 때만 태그가 만들어지거나 붙습니다.
          </p>
          {suggestions.length === 0 && (
            <p className="text-sm text-fg-muted">추천할 태그가 없습니다. 부가정보(주제·이슈)나 분석 결과가 있으면 후보가 늘어납니다.</p>
          )}
          {suggestions.length > 0 && (
            <>
              <ul className="flex flex-wrap gap-2">
                {suggestions.map((s) => {
                  const key = suggestionKey(s)
                  const checked = selected.includes(key)
                  return (
                    <li key={key}>
                      <label
                        className={`flex min-h-11 max-w-full cursor-pointer flex-wrap items-center gap-1 rounded-full border px-3 py-1 text-xs break-words ${
                          checked ? 'border-accent bg-accent text-accent-fg' : 'border-border text-fg-muted'
                        }`}
                      >
                        <input type="checkbox" className="sr-only" checked={checked} onChange={() => toggleSuggestion(key)} />
                        <span>{suggestionLabel(s)}</span>
                        {/* 배지 색은 칩 배경을 따라가야 한다 — 선택되면 칩이 accent로 반전되므로
                            accent-fg를 흐리게 쓴다. 미선택 칩은 자기 배경이 없어 조상의
                            bg-surface-muted를 그대로 물려받으므로 fg-subtle(4.35:1)을 쓸 수 없다 —
                            라벨과 같은 fg-muted로 맞춘다(원래 있던 한 단계 흐림은 포기). */}
                        <span className={checked ? 'text-accent-fg opacity-70' : 'text-fg-muted'}>
                          ({suggestionBadge(s)})
                        </span>
                      </label>
                    </li>
                  )
                })}
              </ul>
              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => void applySuggestions()}
                  className={`${TOUCH_TARGET} rounded-md bg-accent px-4 text-sm font-medium text-accent-fg disabled:opacity-50`}
                >
                  선택한 태그 부착
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setSuggestions(null)
                    setSelected([])
                  }}
                  className={`${TOUCH_TARGET} rounded-md border border-border px-4 text-sm font-medium text-fg-muted`}
                >
                  닫기
                </button>
              </div>
            </>
          )}
        </div>
      )}
    </section>
  )
}
