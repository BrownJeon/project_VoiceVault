'use client'

/**
 * /recordings/upload — 녹음 업로드 화면(task-002). `POST /api/recordings`에 multipart
 * 전송 후 생성된 recording id로 `/recordings/[id]`로 이동해 전사 진행률을 이어서 본다.
 * "화자 수(선택)" 필드는 analyst 권장 사항(task-002 산출물3) — 알고 있으면 diarization
 * 정확도가 가장 크게 오른다.
 */
import { useRouter } from 'next/navigation'
import { useState } from 'react'
import type { FormEvent } from 'react'
import BackLink from '@/components/nav/BackLink'
import { TOUCH_TARGET, TOUCH_TARGET_FIELD } from '@/components/nav/touchTarget'

export default function RecordingUploadPage() {
  const router = useRouter()
  const [file, setFile] = useState<File | null>(null)
  const [title, setTitle] = useState('')
  const [numSpeakers, setNumSpeakers] = useState('')
  const [uploading, setUploading] = useState(false)
  const [error, setError] = useState<string | null>(null)

  async function handleSubmit(e: FormEvent) {
    e.preventDefault()
    if (!file) {
      setError('업로드할 파일을 선택하세요')
      return
    }

    setUploading(true)
    setError(null)
    try {
      const form = new FormData()
      form.append('file', file)
      if (title.trim()) form.append('title', title.trim())
      if (numSpeakers.trim()) form.append('numSpeakers', numSpeakers.trim())

      const res = await fetch('/api/recordings', { method: 'POST', body: form })
      const data = (await res.json().catch(() => ({}))) as { ok?: boolean; id?: string; error?: string }
      if (!res.ok || !data.ok || !data.id) {
        setError(data.error || '업로드에 실패했습니다')
        return
      }
      router.push(`/recordings/${data.id}`)
    } catch {
      setError('업로드 중 오류가 발생했습니다')
    } finally {
      setUploading(false)
    }
  }

  return (
    <main className="mx-auto flex w-full max-w-lg flex-1 flex-col gap-6 px-4 py-6 sm:py-10">
      <div className="flex flex-col gap-1">
        <BackLink href="/recordings" label="녹음 목록" />
        <h1 className="text-xl font-semibold text-fg">녹음 업로드</h1>
      </div>

      <form onSubmit={handleSubmit} className="flex flex-col gap-4 rounded-lg border border-border bg-surface p-5">
        <label className="flex flex-col gap-1 text-sm">
          <span className="font-medium text-fg-muted">녹음 파일</span>
          <input
            type="file"
            accept="audio/*,video/mp4"
            onChange={(e) => setFile(e.target.files?.[0] ?? null)}
            className="text-sm"
          />
        </label>

        <label className="flex flex-col gap-1 text-sm">
          <span className="font-medium text-fg-muted">제목 (선택)</span>
          <input
            className={`${TOUCH_TARGET_FIELD} rounded-md border border-border px-3 text-sm`}
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            placeholder="비워두면 파일명을 사용합니다"
          />
        </label>

        <label className="flex flex-col gap-1 text-sm">
          <span className="font-medium text-fg-muted">화자 수 (선택)</span>
          <input
            type="number"
            min={1}
            max={20}
            className={`${TOUCH_TARGET_FIELD} rounded-md border border-border px-3 text-sm`}
            value={numSpeakers}
            onChange={(e) => setNumSpeakers(e.target.value)}
            placeholder="정확히 알면 화자분리 정확도가 크게 올라갑니다"
          />
        </label>

        {error && <p className="text-sm text-red-600 dark:text-red-400">{error}</p>}

        <button
          type="submit"
          disabled={uploading}
          className={`${TOUCH_TARGET} rounded-md bg-accent px-4 text-sm font-medium text-accent-fg disabled:opacity-50`}
        >
          {uploading ? '업로드 중…' : '업로드 및 전사 시작'}
        </button>
      </form>
    </main>
  )
}
