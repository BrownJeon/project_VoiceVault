'use client'

/**
 * 템플릿 생성 화면 본체. 폼 UI는 `_components/TemplateForm.client.tsx`(편집 화면과 공용)에
 * 있고, 여기서는 "복사 원본 로딩 → POST /api/templates → 목록 이동"만 담당한다.
 *
 * 간단 모드는 최상위 primitive/string배열 필드만 지원한다(중첩 object/array 등 복잡한
 * 구조는 analyst §1-E 서브셋을 사용자가 직접 파악하기 어려워 JSON 모드로만 지원).
 * `{{transcript}}` placeholder는 필수(§1-B Pass 0, E_MISSING_TRANSCRIPT)라 폼이 안내
 * 문구로 미리 알려준다.
 */
import { useRouter } from 'next/navigation'
import { useEffect, useState } from 'react'
import TemplateForm, { DEFAULT_PROMPT_TEMPLATE, type TemplateFormSubmitResult } from '../_components/TemplateForm.client'
import BackLink from '@/components/nav/BackLink'

interface TemplateSeed {
  name: string
  category: string
  description: string
  promptTemplate: string
  outputSchema: unknown
}

export default function NewTemplate({ fromId }: { fromId: string | null }) {
  const router = useRouter()
  const [seed, setSeed] = useState<TemplateSeed | null>(null)
  const [loading, setLoading] = useState(Boolean(fromId))
  const [loadError, setLoadError] = useState<string | null>(null)

  useEffect(() => {
    if (!fromId) return
    let cancelled = false
    async function load() {
      try {
        const res = await fetch(`/api/templates/${fromId}`, { cache: 'no-store' })
        const data = (await res.json().catch(() => ({}))) as {
          ok?: boolean
          template?: { name: string; category: string; description: string | null; promptTemplate: string; outputSchema: unknown }
          error?: string
        }
        if (cancelled) return
        if (!res.ok || !data.ok || !data.template) {
          setLoadError(data.error || '복사할 템플릿을 불러오지 못했습니다')
          return
        }
        setSeed({
          name: `${data.template.name} 복사본`,
          category: data.template.category,
          description: data.template.description ?? '',
          promptTemplate: data.template.promptTemplate,
          outputSchema: data.template.outputSchema,
        })
      } catch {
        if (!cancelled) setLoadError('복사할 템플릿을 불러오는 중 오류가 발생했습니다')
      } finally {
        if (!cancelled) setLoading(false)
      }
    }
    void load()
    return () => {
      cancelled = true
    }
  }, [fromId])

  async function handleSubmit(values: {
    name: string
    category: string
    description: string
    promptTemplate: string
    outputSchema: unknown
  }): Promise<TemplateFormSubmitResult> {
    try {
      const res = await fetch('/api/templates', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(values),
      })
      const data = (await res.json().catch(() => ({}))) as {
        ok?: boolean
        error?: string
        code?: string
        token?: string
      }
      if (!res.ok || !data.ok) {
        return {
          ok: false,
          error: [data.error, data.code, data.token].filter(Boolean).join(' — ') || '저장에 실패했습니다',
        }
      }
      router.push('/templates')
      return { ok: true }
    } catch {
      return { ok: false, error: '저장 중 오류가 발생했습니다' }
    }
  }

  if (loading) {
    return (
      <main className="mx-auto flex w-full max-w-2xl flex-1 flex-col gap-6 px-4 py-6 sm:py-10">
        <div className="flex flex-col gap-1">
          <BackLink href="/templates" label="템플릿 목록" />
          <h1 className="text-xl font-semibold text-fg">새 템플릿</h1>
        </div>
        <p className="text-sm text-fg-subtle">불러오는 중…</p>
      </main>
    )
  }

  return (
    <main className="mx-auto flex w-full max-w-2xl flex-1 flex-col gap-6 px-4 py-6 sm:py-10">
      <div className="flex flex-col gap-1">
        <BackLink href="/templates" label="템플릿 목록" />
        <h1 className="text-xl font-semibold text-fg">새 템플릿</h1>
      </div>
      {loadError && <p className="text-sm text-red-600 dark:text-red-400">{loadError}</p>}

      <TemplateForm
        initialName={seed?.name ?? ''}
        initialCategory={seed?.category ?? ''}
        initialDescription={seed?.description ?? ''}
        initialPromptTemplate={seed?.promptTemplate ?? DEFAULT_PROMPT_TEMPLATE}
        initialOutputSchema={seed?.outputSchema}
        submitLabel="저장"
        onSubmit={handleSubmit}
      />
    </main>
  )
}
