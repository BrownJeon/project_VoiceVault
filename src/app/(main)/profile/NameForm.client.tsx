'use client'

/**
 * /profile ② 프로필 — 표시 이름 수정(사양 §1-3, 문구 §7 ②).
 *
 * 이번 라운드에서 사용자가 고칠 수 있는 유일한 프로필 항목이다. 클라이언트 검증은 편의일
 * 뿐이고 **판정의 진실원천은 서버**(`PATCH /api/profile`)다 — 같은 규칙(trim 후 1~80자)을
 * 양쪽에 두되, 서버가 400을 주면 서버 메시지를 그대로 보여준다.
 */
import { useRouter } from 'next/navigation'
import { useState } from 'react'
import type { FormEvent } from 'react'
import { TOUCH_TARGET, TOUCH_TARGET_FIELD } from '@/components/nav/touchTarget'

const NAME_MAX = 80

export default function NameForm({ initialName }: { initialName: string }) {
  const router = useRouter()
  const [name, setName] = useState(initialName)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [saved, setSaved] = useState(false)

  async function handleSubmit(e: FormEvent) {
    e.preventDefault()
    setSaved(false)

    const trimmed = name.trim()
    if (trimmed.length === 0) {
      setError('이름을 입력해주세요.')
      return
    }
    if (Array.from(trimmed).length > NAME_MAX) {
      setError('이름은 80자 이하여야 합니다.')
      return
    }

    setSaving(true)
    setError(null)
    try {
      const res = await fetch('/api/profile', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: trimmed }),
      })
      const data = (await res.json().catch(() => ({}))) as { ok?: boolean; name?: string; message?: string }
      if (!res.ok || !data.ok) {
        setError(data.message || '저장에 실패했습니다. 잠시 후 다시 시도해주세요.')
        return
      }
      setName(data.name ?? trimmed)
      setSaved(true)
      router.refresh()
    } catch {
      setError('저장에 실패했습니다. 잠시 후 다시 시도해주세요.')
    } finally {
      setSaving(false)
    }
  }

  return (
    <form onSubmit={handleSubmit} className="flex flex-col gap-3">
      <label className="flex flex-col gap-1 text-sm">
        <span className="font-medium text-fg-muted">표시 이름</span>
        <input
          className={`${TOUCH_TARGET_FIELD} rounded-md border border-border px-3 text-sm`}
          value={name}
          onChange={(e) => {
            setName(e.target.value)
            setSaved(false)
          }}
          placeholder="이름을 입력하세요"
          maxLength={NAME_MAX}
        />
      </label>

      {error && <p className="text-sm text-red-600 dark:text-red-400">{error}</p>}
      {saved && !error && <p className="text-sm text-fg-muted">저장되었습니다.</p>}

      <button
        type="submit"
        disabled={saving}
        className={`${TOUCH_TARGET} w-fit rounded-md bg-accent px-4 text-sm font-medium text-accent-fg disabled:opacity-50`}
      >
        {saving ? '저장 중…' : '저장'}
      </button>
    </form>
  )
}
