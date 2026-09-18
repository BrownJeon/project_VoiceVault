'use client'

/**
 * 지식소스 상세·수정·삭제 화면(task-015 IMP-004). 목록만 있고 상세가 없어 한 번 넣은
 * 지식을 고칠 수단이 전혀 없던 것을 메운다 — API(`PATCH`/`DELETE /api/knowledge-sources/
 * [id]`)는 task-006에서 이미 구현돼 있었다.
 *
 * 삭제는 DB 레코드뿐 아니라 vault `_Knowledge/` 노트 파일(`removeKnowledgeNoteFile`)과
 * Ask Q&A용 Qdrant 청크(`deleteKnowledgeSourceFromKb`)까지 함께 정리된다 —
 * 확인 다이얼로그에서 그 범위를 미리 알려준다(되돌릴 수 없음).
 *
 * `notebookId`도 함께 수정할 수 있게 뒀다: API가 이미 지원하고, 노트북을 잘못 지정한
 * 지식을 고칠 다른 수단이 없기 때문이다(사용자 요구 "모든 항목에 수정·삭제 가능").
 */
import { useEffect, useState } from 'react'
import type { FormEvent } from 'react'
import SourceTypeBadge from '@/components/knowledge/SourceTypeBadge'
import BackLink from '@/components/nav/BackLink'
import { TOUCH_TARGET, TOUCH_TARGET_FIELD, TOUCH_FIELD_TEXT } from '@/components/nav/touchTarget'

interface TagItem {
  id: string
  name: string
  namespace: string | null
}

interface NotebookOption {
  id: string
  name: string
}

interface KnowledgeDetailData {
  id: string
  title: string
  content: string
  sourceType: string
  originRef: string | null
  createdAt: string
  notebook: NotebookOption | null
  tags: TagItem[]
}

export default function KnowledgeDetail({ id }: { id: string }) {
  const [source, setSource] = useState<KnowledgeDetailData | null>(null)
  const [notebooks, setNotebooks] = useState<NotebookOption[]>([])
  const [title, setTitle] = useState('')
  const [content, setContent] = useState('')
  const [tagNames, setTagNames] = useState('')
  const [notebookId, setNotebookId] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [notice, setNotice] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)
  const [deleted, setDeleted] = useState(false)

  useEffect(() => {
    let cancelled = false
    async function load() {
      try {
        const res = await fetch(`/api/knowledge-sources/${id}`, { cache: 'no-store' })
        const data = (await res.json().catch(() => ({}))) as {
          ok?: boolean
          knowledgeSource?: KnowledgeDetailData
          error?: string
        }
        if (cancelled) return
        if (!res.ok || !data.ok || !data.knowledgeSource) {
          setError(data.error || '지식을 불러오지 못했습니다')
          return
        }
        setSource(data.knowledgeSource)
        setTitle(data.knowledgeSource.title)
        setContent(data.knowledgeSource.content)
        setTagNames(data.knowledgeSource.tags.map((t) => t.name).join(', '))
        setNotebookId(data.knowledgeSource.notebook?.id ?? '')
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
    async function loadNotebooks() {
      try {
        const res = await fetch('/api/notebooks', { cache: 'no-store' })
        const data = (await res.json().catch(() => ({}))) as { ok?: boolean; notebooks?: NotebookOption[] }
        if (!cancelled && data.ok && data.notebooks) setNotebooks(data.notebooks)
      } catch {
        // 노트북 목록은 선택 입력이라 실패해도 본문 수정은 계속 가능해야 한다(생성 화면과 동일 정책).
      }
    }
    void loadNotebooks()
    return () => {
      cancelled = true
    }
  }, [])

  async function handleSubmit(e: FormEvent) {
    e.preventDefault()
    setError(null)
    setNotice(null)

    if (!title.trim() || !content.trim()) {
      // PATCH는 빈 문자열을 "변경 없음"으로 무시하므로(라우트 구현), 지웠다고 착각하지
      // 않도록 클라이언트에서 먼저 막는다.
      setError('제목과 본문은 비울 수 없습니다')
      return
    }

    setSaving(true)
    try {
      const res = await fetch(`/api/knowledge-sources/${id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          title: title.trim(),
          content,
          notebookId: notebookId || null,
          tagNames: tagNames
            .split(/[,\n]/)
            .map((t) => t.trim())
            .filter(Boolean),
        }),
      })
      const data = (await res.json().catch(() => ({}))) as { ok?: boolean; truncated?: boolean; error?: string }
      if (!res.ok || !data.ok) {
        setError(data.error || '저장에 실패했습니다')
        return
      }
      setNotice(data.truncated ? '저장했습니다. 내용이 너무 길어 일부가 잘렸습니다.' : '저장했습니다.')
      setSource((prev) =>
        prev
          ? {
              ...prev,
              title: title.trim(),
              content,
              notebook: notebooks.find((nb) => nb.id === notebookId) ?? null,
            }
          : prev,
      )
    } catch {
      setError('저장 중 오류가 발생했습니다')
    } finally {
      setSaving(false)
    }
  }

  async function remove() {
    if (
      !confirm(
        '이 지식을 삭제하시겠습니까? Obsidian vault 노트와 Ask 검색 색인도 함께 정리되며 되돌릴 수 없습니다.',
      )
    ) {
      return
    }
    setSaving(true)
    setError(null)
    try {
      const res = await fetch(`/api/knowledge-sources/${id}`, { method: 'DELETE' })
      const data = (await res.json().catch(() => ({}))) as { ok?: boolean; error?: string }
      if (!res.ok || !data.ok) {
        setError(data.error || '삭제에 실패했습니다')
        return
      }
      setDeleted(true)
    } catch {
      setError('삭제 중 오류가 발생했습니다')
    } finally {
      setSaving(false)
    }
  }

  if (deleted) {
    return (
      <main className="mx-auto flex w-full max-w-2xl flex-1 flex-col gap-4 px-4 py-6 sm:py-10">
        <p className="text-sm text-fg-muted">지식이 삭제되었습니다.</p>
        <BackLink href="/knowledge" label="지식 목록" />
      </main>
    )
  }

  return (
    <main className="mx-auto flex w-full max-w-2xl flex-1 flex-col gap-6 px-4 py-6 sm:py-10">
      <div className="flex flex-col gap-1">
        <BackLink href="/knowledge" label="지식 목록" />
        <h1 className="text-xl font-semibold text-fg">지식</h1>
      </div>

      {error && <p className="text-sm text-red-600 dark:text-red-400">{error}</p>}
      {!source && !error && <p className="text-sm text-fg-subtle">불러오는 중…</p>}

      {source && (
        <>
          <div className="flex flex-wrap items-center gap-2 text-xs text-fg-subtle">
            <SourceTypeBadge sourceType={source.sourceType} originRef={source.originRef} />
            <span>{new Date(source.createdAt).toLocaleDateString('ko-KR')}</span>
          </div>

          {notice && <p className="rounded-md bg-emerald-50 dark:bg-emerald-950 px-3 py-2 text-sm text-emerald-700 dark:text-emerald-300">{notice}</p>}

          <form onSubmit={handleSubmit} className="flex flex-col gap-4 rounded-lg border border-border bg-surface p-5">
            <label className="flex flex-col gap-1 text-sm">
              <span className="font-medium text-fg-muted">제목</span>
              <input
                className={`${TOUCH_TARGET_FIELD} rounded-md border border-border px-3 text-sm`}
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                required
              />
            </label>

            <label className="flex flex-col gap-1 text-sm">
              <span className="font-medium text-fg-muted">본문</span>
              <textarea
                className="min-h-[320px] rounded-md border border-border px-3 py-2 text-sm"
                value={content}
                onChange={(e) => setContent(e.target.value)}
                required
              />
            </label>

            <label className="flex flex-col gap-1 text-sm">
              <span className="font-medium text-fg-muted">노트북 (선택)</span>
              <select
                className={`${TOUCH_TARGET_FIELD} rounded-md border border-border px-3 ${TOUCH_FIELD_TEXT}`}
                value={notebookId}
                onChange={(e) => setNotebookId(e.target.value)}
              >
                <option value="">지정 안 함</option>
                {notebooks.map((nb) => (
                  <option key={nb.id} value={nb.id}>
                    {nb.name}
                  </option>
                ))}
              </select>
            </label>

            <label className="flex flex-col gap-1 text-sm">
              <span className="font-medium text-fg-muted">태그 (쉼표로 구분, 비우면 전체 해제)</span>
              <input
                className={`${TOUCH_TARGET_FIELD} rounded-md border border-border px-3 text-sm`}
                value={tagNames}
                onChange={(e) => setTagNames(e.target.value)}
                placeholder="예: 참고자료, 회의"
              />
            </label>

            <div className="flex flex-wrap gap-2">
              <button
                type="submit"
                disabled={saving}
                className={`${TOUCH_TARGET} rounded-md bg-accent px-4 text-sm font-medium text-accent-fg disabled:opacity-50`}
              >
                {saving ? '저장 중…' : '변경 저장'}
              </button>
              <button
                type="button"
                onClick={remove}
                disabled={saving}
                className={`${TOUCH_TARGET} rounded-md border border-red-300 dark:border-red-700 px-4 text-sm font-medium text-red-600 dark:text-red-400 disabled:opacity-50`}
              >
                지식 삭제
              </button>
            </div>
          </form>
        </>
      )}
    </main>
  )
}
