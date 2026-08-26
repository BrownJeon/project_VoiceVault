'use client'

/**
 * /templates/new — 사용자 정의 템플릿 생성(task-003 developer 담당 "필드 추가 폼 + JSON
 * 직접 편집 토글"). 간단 모드는 최상위 primitive/string배열 필드만 지원한다(중첩
 * object/array 등 복잡한 구조는 analyst §1-E 서브셋을 사용자가 직접 파악하기 어려워
 * JSON 모드로만 지원 — object 배열 등 고급 구조가 필요하면 JSON 모드를 켜야 한다).
 * `{{transcript}}` placeholder는 필수(§1-B Pass 0, E_MISSING_TRANSCRIPT)라 안내 문구로
 * 미리 알려준다.
 */
import { useRouter } from 'next/navigation'
import { useState } from 'react'
import type { FormEvent } from 'react'

type FieldType = 'string' | 'number' | 'integer' | 'boolean' | 'string[]'

interface FieldEntry {
  key: string
  name: string
  type: FieldType
  description: string
  nullable: boolean
}

let fieldSeq = 0
function newField(): FieldEntry {
  fieldSeq += 1
  return { key: `f${fieldSeq}`, name: '', type: 'string', description: '', nullable: false }
}

function buildSchemaFromFields(fields: FieldEntry[]): Record<string, unknown> {
  const properties: Record<string, unknown> = {}
  const required: string[] = []

  for (const f of fields) {
    const name = f.name.trim()
    if (!name) continue
    required.push(name)

    if (f.type === 'string[]') {
      properties[name] = {
        type: 'array',
        items: { type: 'string' },
        ...(f.description.trim() ? { description: f.description.trim() } : {}),
      }
    } else {
      properties[name] = {
        type: f.nullable ? [f.type, 'null'] : f.type,
        ...(f.description.trim() ? { description: f.description.trim() } : {}),
      }
    }
  }

  return { type: 'object', properties, required, additionalProperties: false }
}

const DEFAULT_PROMPT_TEMPLATE = `당신은 전사 내용을 분석하는 전문가다.

## 녹음 정보
- 제목: {{recordingTitle}}
- 녹음 일시: {{recordedAt}}
- 화자: {{speakerList}}

## 전사 내용
{{transcript}}

## 분석 지시
- summary는 핵심 내용을 3~5문장으로 요약하라.`

export default function NewTemplatePage() {
  const router = useRouter()
  const [name, setName] = useState('')
  const [category, setCategory] = useState('')
  const [description, setDescription] = useState('')
  const [promptTemplate, setPromptTemplate] = useState(DEFAULT_PROMPT_TEMPLATE)
  const [jsonMode, setJsonMode] = useState(false)
  const [fields, setFields] = useState<FieldEntry[]>([newField()])
  const [rawSchema, setRawSchema] = useState('')
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)

  function updateField(key: string, patch: Partial<FieldEntry>) {
    setFields((prev) => prev.map((f) => (f.key === key ? { ...f, ...patch } : f)))
  }

  async function handleSubmit(e: FormEvent) {
    e.preventDefault()
    setError(null)

    let outputSchema: unknown
    if (jsonMode) {
      try {
        outputSchema = JSON.parse(rawSchema)
      } catch {
        setError('JSON 형식이 올바르지 않습니다')
        return
      }
    } else {
      outputSchema = buildSchemaFromFields(fields)
    }

    setSaving(true)
    try {
      const res = await fetch('/api/templates', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name, category, description, promptTemplate, outputSchema }),
      })
      const data = (await res.json().catch(() => ({}))) as { ok?: boolean; error?: string; code?: string; token?: string }
      if (!res.ok || !data.ok) {
        setError([data.error, data.code, data.token].filter(Boolean).join(' — ') || '저장에 실패했습니다')
        return
      }
      router.push('/templates')
    } catch {
      setError('저장 중 오류가 발생했습니다')
    } finally {
      setSaving(false)
    }
  }

  return (
    <main className="mx-auto flex w-full max-w-2xl flex-1 flex-col gap-6 px-4 py-10">
      <h1 className="text-xl font-semibold text-neutral-900">새 템플릿</h1>

      <form onSubmit={handleSubmit} className="flex flex-col gap-5 rounded-lg border border-neutral-200 bg-white p-5">
        <label className="flex flex-col gap-1 text-sm">
          <span className="font-medium text-neutral-700">이름</span>
          <input
            className="rounded-md border border-neutral-300 px-3 py-2 text-sm"
            value={name}
            onChange={(e) => setName(e.target.value)}
            required
          />
        </label>

        <label className="flex flex-col gap-1 text-sm">
          <span className="font-medium text-neutral-700">카테고리 (영문 소문자)</span>
          <input
            className="rounded-md border border-neutral-300 px-3 py-2 text-sm"
            value={category}
            onChange={(e) => setCategory(e.target.value)}
            placeholder="예: report"
            required
          />
        </label>

        <label className="flex flex-col gap-1 text-sm">
          <span className="font-medium text-neutral-700">설명 (선택)</span>
          <input
            className="rounded-md border border-neutral-300 px-3 py-2 text-sm"
            value={description}
            onChange={(e) => setDescription(e.target.value)}
          />
        </label>

        <label className="flex flex-col gap-1 text-sm">
          <span className="font-medium text-neutral-700">프롬프트 템플릿</span>
          <p className="text-xs text-neutral-500">
            {'{{transcript}}'}는 필수입니다. 사용 가능한 placeholder: {'{{recordingTitle}} {{recordedAt}} {{speakerList}} {{transcript}} {{topic}} {{purpose}} {{issues}}'}
            (배경 정보 조건 처리를 직접 넣지 않으면 저장 시 표준 블록이 자동 삽입됩니다.)
          </p>
          <textarea
            className="min-h-56 rounded-md border border-neutral-300 px-3 py-2 font-mono text-xs"
            value={promptTemplate}
            onChange={(e) => setPromptTemplate(e.target.value)}
            required
          />
        </label>

        <div className="flex flex-col gap-3">
          <div className="flex items-center justify-between">
            <span className="text-sm font-medium text-neutral-700">출력 형식 (outputSchema)</span>
            <label className="flex items-center gap-2 text-xs text-neutral-600">
              <input type="checkbox" checked={jsonMode} onChange={(e) => setJsonMode(e.target.checked)} />
              JSON 직접 편집
            </label>
          </div>

          {jsonMode ? (
            <textarea
              className="min-h-56 rounded-md border border-neutral-300 px-3 py-2 font-mono text-xs"
              value={rawSchema}
              onChange={(e) => setRawSchema(e.target.value)}
              placeholder='{"type":"object","properties":{"summary":{"type":"string","description":"요약"}},"required":["summary"],"additionalProperties":false}'
            />
          ) : (
            <div className="flex flex-col gap-3">
              {fields.map((f) => (
                <div key={f.key} className="flex flex-wrap items-center gap-2 rounded-md border border-neutral-200 p-3">
                  <input
                    className="w-32 rounded-md border border-neutral-300 px-2 py-1.5 text-sm"
                    placeholder="필드명"
                    value={f.name}
                    onChange={(e) => updateField(f.key, { name: e.target.value })}
                  />
                  <select
                    className="rounded-md border border-neutral-300 px-2 py-1.5 text-sm"
                    value={f.type}
                    onChange={(e) => updateField(f.key, { type: e.target.value as FieldType })}
                  >
                    <option value="string">string</option>
                    <option value="number">number</option>
                    <option value="integer">integer</option>
                    <option value="boolean">boolean</option>
                    <option value="string[]">string[] (배열)</option>
                  </select>
                  {f.type !== 'string[]' && (
                    <label className="flex items-center gap-1 text-xs text-neutral-600">
                      <input
                        type="checkbox"
                        checked={f.nullable}
                        onChange={(e) => updateField(f.key, { nullable: e.target.checked })}
                      />
                      null 허용
                    </label>
                  )}
                  <input
                    className="min-w-40 flex-1 rounded-md border border-neutral-300 px-2 py-1.5 text-sm"
                    placeholder="설명"
                    value={f.description}
                    onChange={(e) => updateField(f.key, { description: e.target.value })}
                  />
                  <button
                    type="button"
                    onClick={() => setFields((prev) => prev.filter((x) => x.key !== f.key))}
                    className="text-xs text-red-600"
                  >
                    삭제
                  </button>
                </div>
              ))}
              <button
                type="button"
                onClick={() => setFields((prev) => [...prev, newField()])}
                className="self-start rounded-md border border-neutral-300 px-3 py-1.5 text-xs font-medium text-neutral-700"
              >
                + 필드 추가
              </button>
              <p className="text-xs text-neutral-500">모든 필드는 필수(required)로 저장됩니다. 중첩 구조가 필요하면 JSON 직접 편집을 사용하세요.</p>
            </div>
          )}
        </div>

        {error && <p className="text-sm text-red-600">{error}</p>}

        <div className="flex gap-2">
          <button
            type="submit"
            disabled={saving}
            className="rounded-md bg-neutral-900 px-4 py-2 text-sm font-medium text-white disabled:opacity-50"
          >
            저장
          </button>
        </div>
      </form>
    </main>
  )
}
