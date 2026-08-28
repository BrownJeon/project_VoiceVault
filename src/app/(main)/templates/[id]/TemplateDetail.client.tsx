'use client'

/**
 * 템플릿 상세·편집·삭제 화면 본체(task-015 IMP-003).
 *
 * 두 가지 "못 하는 경우"를 화면에서 명시적으로 설명하는 것이 이 화면의 핵심이다 —
 * 버튼만 비활성화하면 사용자는 고장으로 오인한다.
 *  1) **시스템 템플릿 6종**: `PATCH`/`DELETE`가 API에서 403. 폼을 읽기 전용으로 열고
 *     사유를 배너로 띄운 뒤, 대안으로 "복사해서 새 템플릿 만들기"를 제공한다.
 *  2) **분석에 이미 사용된 템플릿**: `Analysis.templateId`가 `onDelete: Restrict`
 *     (prisma/schema.prisma) — 삭제하면 DB가 FK로 거부하고 API가 409를 준다. 분석 기록이
 *     끊기지 않게 하려는 의도된 제약이라 UI에서도 삭제를 막고 "분석 N건" 근거를 보여준다.
 */
import Link from 'next/link'
import { useEffect, useState } from 'react'
import TemplateForm, { type TemplateFormSubmitResult } from '../_components/TemplateForm.client'
import BackLink from '@/components/nav/BackLink'
import { TOUCH_TARGET } from '@/components/nav/touchTarget'

interface TemplateDetailData {
  id: string
  name: string
  category: string
  description: string | null
  promptTemplate: string
  outputSchema: unknown
  isSystem: boolean
  createdAt: string
  updatedAt: string
}

const SYSTEM_REASON =
  '시스템 기본 템플릿은 모든 사용자가 함께 쓰는 공용 템플릿이라 수정·삭제할 수 없습니다. 내용을 바꾸려면 아래 "복사해서 새 템플릿 만들기"로 내 템플릿 사본을 만들어 편집하세요.'

export default function TemplateDetail({ id }: { id: string }) {
  const [template, setTemplate] = useState<TemplateDetailData | null>(null)
  const [analysesCount, setAnalysesCount] = useState(0)
  const [error, setError] = useState<string | null>(null)
  const [notice, setNotice] = useState<string | null>(null)
  const [deleting, setDeleting] = useState(false)
  const [deleted, setDeleted] = useState(false)

  useEffect(() => {
    let cancelled = false
    async function load() {
      try {
        const res = await fetch(`/api/templates/${id}`, { cache: 'no-store' })
        const data = (await res.json().catch(() => ({}))) as {
          ok?: boolean
          template?: TemplateDetailData
          analysesCount?: number
          error?: string
        }
        if (cancelled) return
        if (!res.ok || !data.ok || !data.template) {
          setError(data.error || '템플릿을 불러오지 못했습니다')
          return
        }
        setTemplate(data.template)
        setAnalysesCount(data.analysesCount ?? 0)
      } catch {
        if (!cancelled) setError('불러오는 중 오류가 발생했습니다')
      }
    }
    void load()
    return () => {
      cancelled = true
    }
  }, [id])

  async function handleSubmit(values: {
    name: string
    category: string
    description: string
    promptTemplate: string
    outputSchema: unknown
  }): Promise<TemplateFormSubmitResult> {
    setNotice(null)
    try {
      const res = await fetch(`/api/templates/${id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(values),
      })
      const data = (await res.json().catch(() => ({}))) as {
        ok?: boolean
        template?: TemplateDetailData
        warnings?: string[]
        error?: string
        code?: string
        token?: string
      }
      if (!res.ok || !data.ok || !data.template) {
        return {
          ok: false,
          error: [data.error, data.code, data.token].filter(Boolean).join(' — ') || '저장에 실패했습니다',
        }
      }
      setTemplate(data.template)
      setNotice(
        data.warnings && data.warnings.length > 0
          ? `저장했습니다. 경고: ${data.warnings.join(' · ')}`
          : '저장했습니다.',
      )
      return { ok: true }
    } catch {
      return { ok: false, error: '저장 중 오류가 발생했습니다' }
    }
  }

  async function remove() {
    if (!confirm('이 템플릿을 삭제하시겠습니까? 되돌릴 수 없습니다.')) return
    setDeleting(true)
    setError(null)
    try {
      const res = await fetch(`/api/templates/${id}`, { method: 'DELETE' })
      const data = (await res.json().catch(() => ({}))) as { ok?: boolean; error?: string }
      if (!res.ok || !data.ok) {
        setError(data.error || '삭제에 실패했습니다')
        return
      }
      setDeleted(true)
    } catch {
      setError('삭제 중 오류가 발생했습니다')
    } finally {
      setDeleting(false)
    }
  }

  if (deleted) {
    return (
      <main className="mx-auto flex w-full max-w-2xl flex-1 flex-col gap-4 px-4 py-6 sm:py-10">
        <p className="text-sm text-fg-muted">템플릿이 삭제되었습니다.</p>
        <BackLink href="/templates" label="템플릿 목록" />
      </main>
    )
  }

  const inUse = analysesCount > 0
  const deleteBlockedReason = template?.isSystem
    ? '시스템 기본 템플릿은 삭제할 수 없습니다.'
    : inUse
      ? `이 템플릿으로 만든 분석이 ${analysesCount}건 있어 삭제할 수 없습니다. 분석 기록이 끊기지 않도록 DB가 삭제를 막습니다(먼저 해당 분석을 정리해야 합니다).`
      : null

  return (
    <main className="mx-auto flex w-full max-w-2xl flex-1 flex-col gap-6 px-4 py-6 sm:py-10">
      {/* task-023 B-5 — 우측 끝의 작은 "목록으로" 텍스트 링크(터치 대상 미달)를 등록 화면과
          같은 `BackLink`로 통일한다. 상세마다 복귀 수단의 모양이 다르면 찾는 데 시간이 든다. */}
      <div className="flex flex-col gap-1">
        <BackLink href="/templates" label="템플릿 목록" />
        <h1 className="text-xl font-semibold text-fg">템플릿</h1>
      </div>

      {error && <p className="text-sm text-red-600 dark:text-red-400">{error}</p>}
      {!template && !error && <p className="text-sm text-fg-subtle">불러오는 중…</p>}

      {template && (
        <>
          <div className="flex flex-wrap items-center gap-2 text-xs text-fg-subtle">
            {/* 배지는 자기 배경(surface-muted)을 깔므로 부모의 fg-subtle을 상속받으면 안 된다
                (라이트 4.35:1). templates/page.tsx의 같은 배지와 동일하게 fg-muted를 명시한다. */}
            <span className="rounded-full bg-surface-muted px-2 py-0.5 text-fg-muted">{template.category}</span>
            {template.isSystem && <span className="rounded-full bg-blue-50 dark:bg-blue-950 px-2 py-0.5 text-blue-600 dark:text-blue-400">시스템</span>}
            {inUse && <span className="rounded-full bg-surface-muted px-2 py-0.5 text-fg-muted">분석 {analysesCount}건에 사용됨</span>}
          </div>

          {notice && <p className="rounded-md bg-emerald-50 dark:bg-emerald-950 px-3 py-2 text-sm text-emerald-700 dark:text-emerald-300">{notice}</p>}

          <TemplateForm
            key={template.updatedAt}
            initialName={template.name}
            initialCategory={template.category}
            initialDescription={template.description ?? ''}
            initialPromptTemplate={template.promptTemplate}
            initialOutputSchema={template.outputSchema}
            submitLabel="변경 저장"
            readOnly={template.isSystem}
            disabledReason={template.isSystem ? SYSTEM_REASON : undefined}
            onSubmit={handleSubmit}
            extraActions={
              <>
                <Link
                  href={`/templates/new?from=${template.id}`}
                  className={`${TOUCH_TARGET} rounded-md border border-border px-4 text-sm font-medium text-fg-muted`}
                >
                  복사해서 새 템플릿 만들기
                </Link>
                <button
                  type="button"
                  onClick={remove}
                  disabled={deleting || deleteBlockedReason !== null}
                  title={deleteBlockedReason ?? undefined}
                  className={`${TOUCH_TARGET} rounded-md border border-red-300 dark:border-red-700 px-4 text-sm font-medium text-red-600 dark:text-red-400 disabled:opacity-50`}
                >
                  템플릿 삭제
                </button>
              </>
            }
          />

          {deleteBlockedReason && !template.isSystem && (
            <p className="rounded-md bg-amber-50 dark:bg-amber-950 px-3 py-2 text-sm text-amber-700 dark:text-amber-300">{deleteBlockedReason}</p>
          )}
        </>
      )}
    </main>
  )
}
