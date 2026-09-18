'use client'

/**
 * /recordings/upload — 녹음 업로드 화면(task-002). `POST /api/recordings`에 multipart
 * 전송 후 생성된 recording id로 `/recordings/[id]`로 이동해 전사 진행률을 이어서 본다.
 * "화자 수(선택)" 필드는 analyst 권장 사항(task-002 산출물3) — 알고 있으면 diarization
 * 정확도가 가장 크게 오른다.
 *
 * "노트북(선택)"은 task-031 §2-B — `POST /api/recordings`는 처음부터 `notebookId`를 받고
 * 소유권 검증까지 했는데(task-011 항목6) 이 화면이 보내지 않아 업로드 시점에 노트북을
 * 고를 수단이 없었다. 서버는 그대로 두고 UI만 채운 변경이다.
 *
 * task-039 — 안드로이드 앱(Capacitor)에서는 상단에 **앱 내 녹음** 패널이 추가로 뜬다.
 * 녹음이 끝나면 그 컴포넌트가 `File`을 만들어 아래 `file` 상태에 그대로 주입하므로
 * 제출 경로(`POST /api/recordings`)는 파일 선택과 완전히 동일하다 — 서버 변경 0건.
 * 웹 브라우저에서는 이 패널이 아예 마운트되지 않는다.
 */
import { useRouter } from 'next/navigation'
import { useEffect, useState } from 'react'
import type { FormEvent } from 'react'
import BackLink from '@/components/nav/BackLink'
import NativeRecorder from '@/components/recording/NativeRecorder'
import { useIsNativeApp } from '@/lib/native/useIsNativeApp'
import { TOUCH_TARGET, TOUCH_TARGET_FIELD, TOUCH_FIELD_TEXT } from '@/components/nav/touchTarget'

interface NotebookOption {
  id: string
  name: string
}

export default function RecordingUploadPage() {
  const router = useRouter()
  const [file, setFile] = useState<File | null>(null)
  const [title, setTitle] = useState('')
  const [numSpeakers, setNumSpeakers] = useState('')
  const [notebookId, setNotebookId] = useState('')
  const [notebooks, setNotebooks] = useState<NotebookOption[]>([])
  const [uploading, setUploading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  // 네이티브 여부는 hydration 이후에만 반영된다 — 렌더 중 `window`를 읽으면 서버 렌더와 어긋난다.
  const isNative = useIsNativeApp()

  useEffect(() => {
    let cancelled = false
    async function loadNotebooks() {
      try {
        const res = await fetch('/api/notebooks', { cache: 'no-store' })
        const data = (await res.json().catch(() => ({}))) as { ok?: boolean; notebooks?: NotebookOption[] }
        if (!cancelled && data.ok && data.notebooks) setNotebooks(data.notebooks)
      } catch {
        // 노트북은 선택 입력이라 목록 조회가 실패해도 업로드 자체는 계속 가능해야 한다
        // (`knowledge/new`·`KnowledgeDetail`과 같은 정책). 나중에 상세 화면에서 지정할 수 있다.
      }
    }
    void loadNotebooks()
    return () => {
      cancelled = true
    }
  }, [])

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
      // 값이 있을 때만 보낸다 — `(없음)`은 빈 문자열이고, 서버는 필드가 없으면 미지정으로 처리한다.
      if (notebookId) form.append('notebookId', notebookId)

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

      {isNative && (
        <NativeRecorder
          onRecorded={(recorded) => {
            setFile(recorded)
            setError(null)
          }}
        />
      )}

      <form onSubmit={handleSubmit} className="flex flex-col gap-4 rounded-lg border border-border bg-surface p-5">
        <label className="flex flex-col gap-1 text-sm">
          <span className="font-medium text-fg-muted">녹음 파일</span>
          <input
            type="file"
            accept="audio/*,video/mp4"
            onChange={(e) => setFile(e.target.files?.[0] ?? null)}
            className="text-sm"
          />
          {/* 앱 내 녹음으로 주입된 File 은 `<input type=file>` 에 반영되지 않는다(보안상
              value 를 스크립트로 세팅할 수 없다) — 무엇이 선택돼 있는지 따로 보여 준다. */}
          {file !== null && (
            <span className="text-xs text-fg-subtle">
              선택됨: {file.name} ({(file.size / (1024 * 1024)).toFixed(1)}MB)
            </span>
          )}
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
          <span className="font-medium text-fg-muted">노트북 (선택)</span>
          <select
            className={`${TOUCH_TARGET_FIELD} rounded-md border border-border px-3 ${TOUCH_FIELD_TEXT}`}
            value={notebookId}
            onChange={(e) => setNotebookId(e.target.value)}
          >
            <option value="">(없음)</option>
            {notebooks.map((nb) => (
              <option key={nb.id} value={nb.id}>
                {nb.name}
              </option>
            ))}
          </select>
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
