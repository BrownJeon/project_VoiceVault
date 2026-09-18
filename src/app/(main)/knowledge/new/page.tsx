'use client'

/**
 * /knowledge/new — KnowledgeSource 생성(텍스트 붙여넣기 / 파일 업로드 토글).
 * task-006 developer 담당. Leader 결정(task-006 승인) — POST 응답이 `created:false`
 * (EXACT 중복, `allowDuplicate:true` 없음)면 확인 다이얼로그를 띄우고, 사용자가
 * 확인하면 `allowDuplicate:true`로 재요청한다. SIMILAR는 차단 없이 생성 후 경고만
 * 표시한다.
 */
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { useEffect, useState } from 'react'
import type { FormEvent } from 'react'
import BackLink from '@/components/nav/BackLink'
import { TOUCH_TARGET, TOUCH_TARGET_FIELD, TOUCH_FIELD_TEXT } from '@/components/nav/touchTarget'

interface NotebookOption {
  id: string
  name: string
}

interface DuplicateMatch {
  knowledgeSourceId: string
  title: string
  score: number
  reason: string
}

interface DuplicateCheck {
  status: 'EXACT' | 'SIMILAR' | 'NONE'
  matches: DuplicateMatch[]
}

interface CreateResponse {
  ok?: boolean
  created?: boolean
  knowledgeSource?: { id: string }
  duplicateCheck?: DuplicateCheck
  truncated?: boolean
  error?: string
}

export default function NewKnowledgeSourcePage() {
  const router = useRouter()
  const [mode, setMode] = useState<'text' | 'file'>('text')
  const [title, setTitle] = useState('')
  const [content, setContent] = useState('')
  const [file, setFile] = useState<File | null>(null)
  const [notebookId, setNotebookId] = useState('')
  const [notebooks, setNotebooks] = useState<NotebookOption[]>([])
  const [tagNames, setTagNames] = useState('')
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [warning, setWarning] = useState<string | null>(null)
  const [similarMatches, setSimilarMatches] = useState<DuplicateMatch[]>([])
  // Reviewer REV-006 [MEDIUM] 대응 — 경고가 있을 때는 setWarning 직후 곧바로
  // router.push하면 컴포넌트가 언마운트되며 경고가 화면에 커밋될 새도 없이 사라진다
  // (analyst 산출물1 "생성 완료 화면에 경고 배너 표시" 요구사항이 죽은 코드가 되는 원인).
  // 경고가 있는 경우엔 자동 이동을 멈추고 이 화면에 머물며 배너+수동 이동 버튼을 보여준다.
  const [createdId, setCreatedId] = useState<string | null>(null)

  useEffect(() => {
    let cancelled = false
    async function load() {
      try {
        const res = await fetch('/api/notebooks', { cache: 'no-store' })
        const data = (await res.json().catch(() => ({}))) as { ok?: boolean; notebooks?: NotebookOption[] }
        if (!cancelled && data.ok && data.notebooks) setNotebooks(data.notebooks)
      } catch {
        // 노트북 목록은 선택 입력이라 실패해도 폼 자체는 계속 쓸 수 있게 조용히 무시한다.
      }
    }
    void load()
    return () => {
      cancelled = true
    }
  }, [])

  async function submit(allowDuplicate: boolean) {
    setSaving(true)
    setError(null)

    try {
      let res: Response

      if (mode === 'file') {
        if (!file) {
          setError('업로드할 파일을 선택하세요')
          return
        }
        const form = new FormData()
        form.append('file', file)
        if (title.trim()) form.append('title', title.trim())
        if (notebookId) form.append('notebookId', notebookId)
        if (tagNames.trim()) form.append('tagNames', tagNames.trim())
        if (allowDuplicate) form.append('allowDuplicate', 'true')
        res = await fetch('/api/knowledge-sources', { method: 'POST', body: form })
      } else {
        if (!title.trim() || !content.trim()) {
          setError('제목과 본문은 필수입니다')
          return
        }
        res = await fetch('/api/knowledge-sources', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            title: title.trim(),
            content,
            notebookId: notebookId || null,
            tagNames: tagNames
              .split(/[,\n]/)
              .map((t) => t.trim())
              .filter(Boolean),
            allowDuplicate,
          }),
        })
      }

      const data = (await res.json().catch(() => ({}))) as CreateResponse

      if (!res.ok || !data.ok) {
        setError(data.error || '저장에 실패했습니다')
        return
      }

      if (data.created === false && data.duplicateCheck) {
        const titles = data.duplicateCheck.matches.map((m) => m.title).join(', ') || '(제목 확인 불가)'
        const confirmed = window.confirm(`완전히 동일한 내용이 이미 있습니다(${titles}). 그래도 저장하시겠습니까?`)
        if (confirmed) {
          await submit(true)
          return
        }
        setError('저장이 취소되었습니다(중복 확인 필요)')
        return
      }

      if (!data.knowledgeSource) {
        setError('저장에 실패했습니다')
        return
      }

      // task-015 IMP-004 부수 효과 — task-006에 "중복 경고의 기존 소스 제목이 링크가
      // 아님"으로 남아 있던 항목. `/knowledge/[id]` 상세가 생겼으므로 유사 소스를 바로
      // 열어 비교할 수 있게 링크로 렌더링한다(제목만 나열하면 어느 것인지 찾아갈 수단이 없었다).
      const similar = data.duplicateCheck?.status === 'SIMILAR' ? data.duplicateCheck.matches : []
      const notes: string[] = []
      if (data.truncated) {
        notes.push('내용이 너무 길어 일부가 잘렸습니다')
      }

      if (notes.length > 0 || similar.length > 0) {
        // 경고가 있으면 여기 머물며 사용자가 실제로 읽을 시간을 준다 — 자동 이동 없음.
        setWarning(notes.length > 0 ? notes.join(' · ') : null)
        setSimilarMatches(similar)
        setCreatedId(data.knowledgeSource.id)
        return
      }

      router.push('/knowledge')
    } catch {
      setError('저장 중 오류가 발생했습니다')
    } finally {
      setSaving(false)
    }
  }

  async function handleSubmit(e: FormEvent) {
    e.preventDefault()
    await submit(false)
  }

  if (createdId) {
    return (
      <main className="mx-auto flex w-full max-w-2xl flex-1 flex-col gap-6 px-4 py-6 sm:py-10">
        <h1 className="text-xl font-semibold text-fg">저장 완료</h1>
        <div className="flex flex-col gap-3 rounded-lg border border-border bg-surface p-5">
          <p className="text-sm text-fg-muted">지식이 저장되었습니다.</p>
          {warning && (
            <p className="rounded-md bg-amber-50 dark:bg-amber-950 px-3 py-2 text-sm text-amber-700 dark:text-amber-300">{warning}</p>
          )}
          {similarMatches.length > 0 && (
            <div className="rounded-md bg-amber-50 dark:bg-amber-950 px-3 py-2 text-sm text-amber-700 dark:text-amber-300">
              <p>유사한 기존 지식이 있습니다:</p>
              <ul className="mt-1 flex flex-col gap-0.5">
                {similarMatches.map((m) => (
                  <li key={m.knowledgeSourceId}>
                    <Link href={`/knowledge/${m.knowledgeSourceId}`} className="inline-flex min-h-11 items-center break-words underline">
                      {m.title}
                    </Link>
                  </li>
                ))}
              </ul>
            </div>
          )}
          <div className="flex flex-wrap gap-2">
            <Link href="/knowledge" className={`${TOUCH_TARGET} rounded-md bg-accent px-4 text-sm font-medium text-accent-fg`}>
              목록으로 이동
            </Link>
            <Link
              href={`/knowledge/${createdId}`}
              className={`${TOUCH_TARGET} rounded-md border border-border px-4 text-sm font-medium text-fg-muted`}
            >
              방금 저장한 지식 열기
            </Link>
            <button
              type="button"
              onClick={() => {
                setCreatedId(null)
                setWarning(null)
                setSimilarMatches([])
                setTitle('')
                setContent('')
                setFile(null)
                setTagNames('')
              }}
              className={`${TOUCH_TARGET} rounded-md bg-surface-muted px-4 text-sm font-medium text-fg-muted`}
            >
              계속 추가하기
            </button>
          </div>
        </div>
      </main>
    )
  }

  return (
    <main className="mx-auto flex w-full max-w-2xl flex-1 flex-col gap-6 px-4 py-6 sm:py-10">
      <div className="flex flex-col gap-1">
        <BackLink href="/knowledge" label="지식 목록" />
        <h1 className="text-xl font-semibold text-fg">새 지식 추가</h1>
      </div>

      <div className="flex gap-2">
        <button
          type="button"
          onClick={() => setMode('text')}
          className={`${TOUCH_TARGET} rounded-md px-3 text-sm font-medium ${
            mode === 'text' ? 'bg-accent text-accent-fg' : 'bg-surface-muted text-fg-muted'
          }`}
        >
          텍스트 붙여넣기
        </button>
        <button
          type="button"
          onClick={() => setMode('file')}
          className={`${TOUCH_TARGET} rounded-md px-3 text-sm font-medium ${
            mode === 'file' ? 'bg-accent text-accent-fg' : 'bg-surface-muted text-fg-muted'
          }`}
        >
          파일 업로드
        </button>
      </div>

      <form onSubmit={handleSubmit} className="flex flex-col gap-4 rounded-lg border border-border bg-surface p-5">
        <label className="flex flex-col gap-1 text-sm">
          <span className="font-medium text-fg-muted">제목{mode === 'file' ? ' (선택)' : ''}</span>
          <input
            className={`${TOUCH_TARGET_FIELD} rounded-md border border-border px-3 text-sm`}
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            placeholder={mode === 'file' ? '비워두면 파일명을 사용합니다' : undefined}
            required={mode === 'text'}
          />
        </label>

        {mode === 'text' ? (
          <label className="flex flex-col gap-1 text-sm">
            <span className="font-medium text-fg-muted">본문</span>
            <textarea
              className="min-h-[220px] rounded-md border border-border px-3 py-2 text-sm"
              value={content}
              onChange={(e) => setContent(e.target.value)}
              required
            />
          </label>
        ) : (
          <label className="flex flex-col gap-1 text-sm">
            <span className="font-medium text-fg-muted">파일 (.txt, .md, .pdf, 최대 10MB)</span>
            <input
              type="file"
              accept=".txt,.md,.pdf,text/plain,text/markdown,application/pdf"
              onChange={(e) => setFile(e.target.files?.[0] ?? null)}
              className="text-sm"
            />
          </label>
        )}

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
          <span className="font-medium text-fg-muted">태그 (쉼표로 구분, 선택)</span>
          <input
            className={`${TOUCH_TARGET_FIELD} rounded-md border border-border px-3 text-sm`}
            value={tagNames}
            onChange={(e) => setTagNames(e.target.value)}
            placeholder="예: 참고자료, 회의"
          />
        </label>

        {error && <p className="text-sm text-red-600 dark:text-red-400">{error}</p>}

        <button
          type="submit"
          disabled={saving}
          className={`${TOUCH_TARGET} self-start rounded-md bg-accent px-4 text-sm font-medium text-accent-fg disabled:opacity-50`}
        >
          {saving ? '저장 중…' : '저장'}
        </button>
      </form>
    </main>
  )
}
