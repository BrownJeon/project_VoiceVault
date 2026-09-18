'use client'

/**
 * 템플릿 생성(`/templates/new`)·편집(`/templates/[id]`) 공용 폼.
 *
 * task-015 IMP-003 — 원래 `/templates/new/page.tsx` 안에만 있던 "필드 빌더 + JSON 직접
 * 편집 토글" UI를 그대로 추출했다(중복 구현 금지 지시). 생성/편집은 제출 시 호출하는
 * API(POST vs PATCH)와 버튼 문구만 다르므로 `onSubmit` 콜백 하나로 분기한다.
 *
 * `readOnly`는 시스템 템플릿 6종 전용이다 — API가 이미 403으로 막고 있지만 화면에서도
 * 입력을 잠그고 `disabledReason`으로 "왜 안 되는지"를 함께 보여준다(그냥 안 눌리면
 * 사용자가 고장으로 오인한다).
 */
import { useState } from 'react'
import type { FormEvent, ReactNode } from 'react'
import { buildSchemaFromFields, newField, schemaToFields, type FieldEntry, type FieldType } from './schemaFields'
import { TOUCH_TARGET, TOUCH_TARGET_FIELD, TOUCH_FIELD_TEXT } from '@/components/nav/touchTarget'

export interface TemplateFormValues {
  name: string
  category: string
  description: string
  promptTemplate: string
  outputSchema: unknown
}

export type TemplateFormSubmitResult = { ok: true } | { ok: false; error: string }

export const DEFAULT_PROMPT_TEMPLATE = `당신은 전사 내용을 분석하는 전문가다.

## 녹음 정보
- 제목: {{recordingTitle}}
- 녹음 일시: {{recordedAt}}
- 화자: {{speakerList}}

## 전사 내용
{{transcript}}

## 분석 지시
- summary는 핵심 내용을 3~5문장으로 요약하라.`

interface TemplateFormProps {
  initialName?: string
  initialCategory?: string
  initialDescription?: string
  initialPromptTemplate?: string
  /** 편집 모드에서만 전달. 간단 모드로 표현 불가능한 스키마면 자동으로 JSON 모드로 연다. */
  initialOutputSchema?: unknown
  submitLabel: string
  readOnly?: boolean
  /** `readOnly`일 때 화면에 그대로 노출할 사유(시스템 템플릿 안내 등). */
  disabledReason?: string
  onSubmit?: (values: TemplateFormValues) => Promise<TemplateFormSubmitResult>
  /** 저장 버튼 옆에 붙일 추가 액션(삭제·복사 등). */
  extraActions?: ReactNode
}

export default function TemplateForm({
  initialName = '',
  initialCategory = '',
  initialDescription = '',
  initialPromptTemplate = DEFAULT_PROMPT_TEMPLATE,
  initialOutputSchema,
  submitLabel,
  readOnly = false,
  disabledReason,
  onSubmit,
  extraActions,
}: TemplateFormProps) {
  const parsedFields = initialOutputSchema === undefined ? null : schemaToFields(initialOutputSchema)
  const startsInJsonMode = initialOutputSchema !== undefined && parsedFields === null

  const [name, setName] = useState(initialName)
  const [category, setCategory] = useState(initialCategory)
  const [description, setDescription] = useState(initialDescription)
  const [promptTemplate, setPromptTemplate] = useState(initialPromptTemplate)
  const [jsonMode, setJsonMode] = useState(startsInJsonMode)
  const [fields, setFields] = useState<FieldEntry[]>(
    parsedFields && parsedFields.length > 0 ? parsedFields : [newField()],
  )
  const [rawSchema, setRawSchema] = useState(
    initialOutputSchema === undefined ? '' : JSON.stringify(initialOutputSchema, null, 2),
  )
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)

  function updateField(key: string, patch: Partial<FieldEntry>) {
    setFields((prev) => prev.map((f) => (f.key === key ? { ...f, ...patch } : f)))
  }

  function toggleJsonMode(next: boolean) {
    // 필드 빌더 → JSON으로 넘어갈 때 지금까지 만든 필드를 직렬화해 이어서 편집하게 한다.
    // 단, 필드가 전부 비어 있고 이미 JSON 본문이 있으면 덮어쓰지 않는다 — 간단 모드로
    // 표현 불가능해 JSON 모드로 열린 스키마를, 사용자가 필드 모드를 잠깐 들렀다 돌아온
    // 것만으로 빈 스키마로 날려버리는 사고를 막기 위함이다.
    if (next) {
      const hasNamedField = fields.some((f) => f.name.trim())
      if (hasNamedField || !rawSchema.trim()) {
        setRawSchema(JSON.stringify(buildSchemaFromFields(fields), null, 2))
      }
    }
    setJsonMode(next)
  }

  async function handleSubmit(e: FormEvent) {
    e.preventDefault()
    if (readOnly || !onSubmit) return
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
      const result = await onSubmit({ name, category, description, promptTemplate, outputSchema })
      if (!result.ok) setError(result.error)
    } finally {
      setSaving(false)
    }
  }

  return (
    <form onSubmit={handleSubmit} className="flex flex-col gap-5 rounded-lg border border-border bg-surface p-5">
      <label className="flex flex-col gap-1 text-sm">
        <span className="font-medium text-fg-muted">이름</span>
        <input
          className={`${TOUCH_TARGET_FIELD} rounded-md border border-border px-3 text-sm disabled:bg-surface-muted disabled:text-fg-subtle`}
          value={name}
          onChange={(e) => setName(e.target.value)}
          disabled={readOnly}
          required
        />
      </label>

      <label className="flex flex-col gap-1 text-sm">
        <span className="font-medium text-fg-muted">카테고리 (영문 소문자)</span>
        <input
          className={`${TOUCH_TARGET_FIELD} rounded-md border border-border px-3 text-sm disabled:bg-surface-muted disabled:text-fg-subtle`}
          value={category}
          onChange={(e) => setCategory(e.target.value)}
          placeholder="예: report"
          disabled={readOnly}
          required
        />
      </label>

      <label className="flex flex-col gap-1 text-sm">
        <span className="font-medium text-fg-muted">설명 (선택)</span>
        <input
          className={`${TOUCH_TARGET_FIELD} rounded-md border border-border px-3 text-sm disabled:bg-surface-muted disabled:text-fg-subtle`}
          value={description}
          onChange={(e) => setDescription(e.target.value)}
          disabled={readOnly}
        />
      </label>

      <label className="flex flex-col gap-1 text-sm">
        <span className="font-medium text-fg-muted">프롬프트 템플릿</span>
        <p className="text-xs text-fg-subtle">
          {'{{transcript}}'}는 필수입니다. 사용 가능한 placeholder: {'{{recordingTitle}} {{recordedAt}} {{speakerList}} {{transcript}} {{topic}} {{purpose}} {{issues}}'}
          (배경 정보 조건 처리를 직접 넣지 않으면 저장 시 표준 블록이 자동 삽입됩니다.)
        </p>
        <textarea
          className="min-h-56 rounded-md border border-border px-3 py-2 font-mono text-xs disabled:bg-surface-muted disabled:text-fg-subtle"
          value={promptTemplate}
          onChange={(e) => setPromptTemplate(e.target.value)}
          disabled={readOnly}
          required
        />
      </label>

      <div className="flex flex-col gap-3">
        <div className="flex items-center justify-between">
          <span className="text-sm font-medium text-fg-muted">출력 형식 (outputSchema)</span>
          <label className="flex min-h-11 cursor-pointer items-center gap-2 text-xs text-fg-muted">
            <input
              type="checkbox"
              checked={jsonMode}
              onChange={(e) => toggleJsonMode(e.target.checked)}
              disabled={readOnly}
            />
            JSON 직접 편집
          </label>
        </div>

        {jsonMode ? (
          <textarea
            className="min-h-56 rounded-md border border-border px-3 py-2 font-mono text-xs disabled:bg-surface-muted disabled:text-fg-subtle"
            value={rawSchema}
            onChange={(e) => setRawSchema(e.target.value)}
            disabled={readOnly}
            aria-label="outputSchema JSON"
            placeholder='{"type":"object","properties":{"summary":{"type":"string","description":"요약"}},"required":["summary"],"additionalProperties":false}'
          />
        ) : (
          <div className="flex flex-col gap-3">
            {fields.map((f) => (
              <div key={f.key} className="flex flex-wrap items-center gap-2 rounded-md border border-border p-3">
                <input
                  className={`${TOUCH_TARGET_FIELD} w-full rounded-md border border-border px-2 text-sm disabled:bg-surface-muted disabled:text-fg-subtle sm:w-32`}
                  placeholder="필드명"
                  value={f.name}
                  onChange={(e) => updateField(f.key, { name: e.target.value })}
                  disabled={readOnly}
                />
                <select
                  className={`${TOUCH_TARGET_FIELD} rounded-md border border-border px-2 ${TOUCH_FIELD_TEXT} disabled:bg-surface-muted disabled:text-fg-subtle`}
                  value={f.type}
                  onChange={(e) => updateField(f.key, { type: e.target.value as FieldType })}
                  disabled={readOnly}
                  aria-label="필드 타입"
                >
                  <option value="string">string</option>
                  <option value="number">number</option>
                  <option value="integer">integer</option>
                  <option value="boolean">boolean</option>
                  <option value="string[]">string[] (배열)</option>
                </select>
                {f.type !== 'string[]' && (
                  <label className="flex items-center gap-1 text-xs text-fg-muted">
                    <input
                      type="checkbox"
                      checked={f.nullable}
                      onChange={(e) => updateField(f.key, { nullable: e.target.checked })}
                      disabled={readOnly}
                    />
                    null 허용
                  </label>
                )}
                <input
                  className={`${TOUCH_TARGET_FIELD} w-full min-w-0 flex-1 rounded-md border border-border px-2 text-sm disabled:bg-surface-muted disabled:text-fg-subtle sm:w-auto sm:min-w-40`}
                  placeholder="설명"
                  value={f.description}
                  onChange={(e) => updateField(f.key, { description: e.target.value })}
                  disabled={readOnly}
                />
                {!readOnly && (
                  <button
                    type="button"
                    onClick={() => setFields((prev) => prev.filter((x) => x.key !== f.key))}
                    className={`${TOUCH_TARGET} rounded-md px-2 text-xs text-red-600 dark:text-red-400`}
                  >
                    삭제
                  </button>
                )}
              </div>
            ))}
            {!readOnly && (
              <button
                type="button"
                onClick={() => setFields((prev) => [...prev, newField()])}
                className={`${TOUCH_TARGET} self-start rounded-md border border-border px-3 text-xs font-medium text-fg-muted`}
              >
                + 필드 추가
              </button>
            )}
            <p className="text-xs text-fg-subtle">
              모든 필드는 필수(required)로 저장됩니다. 중첩 구조가 필요하면 JSON 직접 편집을 사용하세요.
            </p>
          </div>
        )}
      </div>

      {error && <p className="text-sm text-red-600 dark:text-red-400">{error}</p>}
      {readOnly && disabledReason && (
        <p className="rounded-md bg-amber-50 dark:bg-amber-950 px-3 py-2 text-sm text-amber-700 dark:text-amber-300">{disabledReason}</p>
      )}

      <div className="flex flex-wrap gap-2">
        <button
          type="submit"
          disabled={saving || readOnly}
          title={readOnly ? disabledReason : undefined}
          className={`${TOUCH_TARGET} rounded-md bg-accent px-4 text-sm font-medium text-accent-fg disabled:opacity-50`}
        >
          {saving ? '저장 중…' : submitLabel}
        </button>
        {extraActions}
      </div>
    </form>
  )
}
