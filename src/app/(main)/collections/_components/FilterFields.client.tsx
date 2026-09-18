'use client'

/**
 * SmartCollection.filterJson 편집 필드 — `/collections/new`와 `/collections/[id]`가 공유한다.
 * 키 이름·의미는 task-004 analyst 산출물2 스키마 v1 그대로(`../../../api/collections/_lib/filter.ts`
 * 와 짝을 이룬다). 라우트 파일이 아니므로 `_components/` 아래 둔다.
 */
import { useEffect, useState } from 'react'
import { TOUCH_TARGET_FIELD, TOUCH_FIELD_TEXT } from '@/components/nav/touchTarget'

export interface FilterFormValue {
  tagIds: string[]
  tagsMode: 'ANY' | 'ALL'
  category: string
  notebookId: string
  dateFrom: string
  dateTo: string
  speakerName: string
}

export const EMPTY_FILTER_FORM: FilterFormValue = {
  tagIds: [],
  tagsMode: 'ANY',
  category: '',
  notebookId: '',
  dateFrom: '',
  dateTo: '',
  speakerName: '',
}

/** 폼 값 → filterJson(빈 값은 아예 키를 넣지 않는다 — 서버도 동일하게 sanitize하지만
 *  UI에서 미리 정리해두면 저장된 JSON이 깔끔하다). */
export function formValueToFilterJson(v: FilterFormValue): Record<string, unknown> {
  const out: Record<string, unknown> = {}
  if (v.tagIds.length > 0) {
    out.tags = v.tagIds
    out.tagsMode = v.tagsMode
  }
  if (v.category.trim()) out.category = v.category.trim().toLowerCase()
  if (v.notebookId) out.notebookId = v.notebookId
  if (v.dateFrom) out.dateFrom = v.dateFrom
  if (v.dateTo) out.dateTo = v.dateTo
  if (v.speakerName.trim()) out.speakerName = v.speakerName.trim()
  return out
}

export function filterJsonToFormValue(f: Record<string, unknown> | null | undefined): FilterFormValue {
  if (!f || typeof f !== 'object') return { ...EMPTY_FILTER_FORM }
  return {
    tagIds: Array.isArray(f.tags) ? f.tags.filter((t): t is string => typeof t === 'string') : [],
    tagsMode: f.tagsMode === 'ALL' ? 'ALL' : 'ANY',
    category: typeof f.category === 'string' ? f.category : '',
    notebookId: typeof f.notebookId === 'string' ? f.notebookId : '',
    dateFrom: typeof f.dateFrom === 'string' ? f.dateFrom : '',
    dateTo: typeof f.dateTo === 'string' ? f.dateTo : '',
    speakerName: typeof f.speakerName === 'string' ? f.speakerName : '',
  }
}

interface TagOption {
  id: string
  name: string
}
interface NotebookOption {
  id: string
  name: string
}

export default function FilterFields({ value, onChange }: { value: FilterFormValue; onChange: (v: FilterFormValue) => void }) {
  const [tags, setTags] = useState<TagOption[]>([])
  const [notebooks, setNotebooks] = useState<NotebookOption[]>([])
  // task-012 폴리싱 — 마운트 직후(fetch 완료 전) tags가 초기값 []라 "아직 생성된 태그가
  // 없습니다"가 실제로는 로딩 중일 뿐인데도 잠깐 표시됐다 태그가 도착하면 사라지는 깜빡임이
  // 있었다. loaded로 "조회 완료 후 진짜로 0건"과 "아직 조회 중"을 구분한다.
  const [loaded, setLoaded] = useState(false)

  useEffect(() => {
    let cancelled = false
    async function load() {
      const [tagsRes, notebooksRes] = await Promise.all([
        fetch('/api/tags', { cache: 'no-store' }).then((r) => r.json().catch(() => ({}))),
        fetch('/api/notebooks', { cache: 'no-store' }).then((r) => r.json().catch(() => ({}))),
      ])
      if (cancelled) return
      if (tagsRes?.ok) setTags(tagsRes.tags ?? [])
      if (notebooksRes?.ok) setNotebooks(notebooksRes.notebooks ?? [])
      setLoaded(true)
    }
    void load()
    return () => {
      cancelled = true
    }
  }, [])

  function toggleTag(id: string) {
    const next = value.tagIds.includes(id) ? value.tagIds.filter((t) => t !== id) : [...value.tagIds, id]
    onChange({ ...value, tagIds: next })
  }

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-col gap-2">
        <span className="text-sm font-medium text-fg-muted">태그 (선택, 배열 내부는 ANY/ALL)</span>
        {!loaded && <p className="text-xs text-fg-subtle">태그를 불러오는 중…</p>}
        {loaded && tags.length === 0 && <p className="text-xs text-fg-subtle">아직 생성된 태그가 없습니다.</p>}
        <div className="flex flex-wrap gap-2">
          {tags.map((t) => (
            <label
              key={t.id}
              className={`inline-flex min-h-11 max-w-full cursor-pointer items-center rounded-full border px-3 text-xs break-words ${
                value.tagIds.includes(t.id) ? 'border-accent bg-accent text-accent-fg' : 'border-border text-fg-muted'
              }`}
            >
              <input type="checkbox" className="hidden" checked={value.tagIds.includes(t.id)} onChange={() => toggleTag(t.id)} />
              {t.name}
            </label>
          ))}
        </div>
        {value.tagIds.length > 0 && (
          <div className="flex flex-wrap items-center gap-x-3 text-xs text-fg-muted">
            <label className="flex min-h-11 cursor-pointer items-center gap-1">
              <input
                type="radio"
                checked={value.tagsMode === 'ANY'}
                onChange={() => onChange({ ...value, tagsMode: 'ANY' })}
              />
              ANY(하나라도 포함)
            </label>
            <label className="flex min-h-11 cursor-pointer items-center gap-1">
              <input
                type="radio"
                checked={value.tagsMode === 'ALL'}
                onChange={() => onChange({ ...value, tagsMode: 'ALL' })}
              />
              ALL(모두 포함)
            </label>
          </div>
        )}
      </div>

      <label className="flex flex-col gap-1 text-sm">
        <span className="font-medium text-fg-muted">노트북 (선택)</span>
        <select
          className={`${TOUCH_TARGET_FIELD} rounded-md border border-border px-3 ${TOUCH_FIELD_TEXT}`}
          value={value.notebookId}
          onChange={(e) => onChange({ ...value, notebookId: e.target.value })}
        >
          <option value="">(전체)</option>
          {notebooks.map((n) => (
            <option key={n.id} value={n.id}>
              {n.name}
            </option>
          ))}
        </select>
      </label>

      <label className="flex flex-col gap-1 text-sm">
        <span className="font-medium text-fg-muted">카테고리 (선택, 예: meeting/lecture/interview/call)</span>
        <input
          className={`${TOUCH_TARGET_FIELD} rounded-md border border-border px-3 text-sm`}
          value={value.category}
          onChange={(e) => onChange({ ...value, category: e.target.value })}
        />
      </label>

      <div className="flex flex-col gap-3 sm:flex-row">
        <label className="flex flex-1 flex-col gap-1 text-sm">
          <span className="font-medium text-fg-muted">시작일 (선택)</span>
          <input
            type="date"
            className={`${TOUCH_TARGET_FIELD} rounded-md border border-border px-3 text-sm`}
            value={value.dateFrom}
            onChange={(e) => onChange({ ...value, dateFrom: e.target.value })}
          />
        </label>
        <label className="flex flex-1 flex-col gap-1 text-sm">
          <span className="font-medium text-fg-muted">종료일 (선택)</span>
          <input
            type="date"
            className={`${TOUCH_TARGET_FIELD} rounded-md border border-border px-3 text-sm`}
            value={value.dateTo}
            onChange={(e) => onChange({ ...value, dateTo: e.target.value })}
          />
        </label>
      </div>

      <label className="flex flex-col gap-1 text-sm">
        <span className="font-medium text-fg-muted">화자 이름 (선택, 완전일치)</span>
        <input
          className={`${TOUCH_TARGET_FIELD} rounded-md border border-border px-3 text-sm`}
          value={value.speakerName}
          onChange={(e) => onChange({ ...value, speakerName: e.target.value })}
        />
      </label>
    </div>
  )
}
