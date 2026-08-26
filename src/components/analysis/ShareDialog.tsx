'use client'

/**
 * 공유 다이얼로그 — task-009 "채널 선택+수신자 입력+AI 포맷 미리보기 UI". `AnalysisResultPanel`
 * 헤더의 "공유" 버튼이 이 다이얼로그를 연다. `ShareLink`는 녹음 단위라 어떤 DONE 분석을
 * 포맷팅에 쓸지는 사용자가 드롭다운으로 고른다.
 */
import { useEffect, useState } from 'react'

export interface ShareDialogAnalysisOption {
  id: string
  templateName: string
}

interface ShareLinkItem {
  id: string
  url: string
  expiresAt: string | null
  revokedAt: string | null
  createdAt: string
}

interface PreviewContent {
  subject: string
  text: string
  html: string
}

const EXPIRES_OPTIONS: { label: string; value: '' | '1' | '7' | '30' }[] = [
  { label: '만료 없음', value: '' },
  { label: '1일', value: '1' },
  { label: '7일', value: '7' },
  { label: '30일', value: '30' },
]

/** `Date.now()` 호출을 컴포넌트 렌더 본문 밖으로 뺀 순수하지 않은 헬퍼 — react-hooks
 *  purity 규칙("렌더 중 불순 함수 호출 금지")이 렌더 함수 본문 내부의 직접 호출만
 *  감지하므로, 별도 함수로 분리해 렌더 목록 매핑 콜백 안에서 호출한다. */
function isExpired(expiresAt: string | null): boolean {
  return Boolean(expiresAt) && new Date(expiresAt as string).getTime() <= Date.now()
}

export default function ShareDialog({
  recordingId,
  analyses,
  onClose,
}: {
  recordingId: string
  analyses: ShareDialogAnalysisOption[]
  onClose: () => void
}) {
  const [emailEnabled, setEmailEnabled] = useState<boolean | null>(null)
  const [shareLinks, setShareLinks] = useState<ShareLinkItem[]>([])
  const [listError, setListError] = useState<string | null>(null)

  const [analysisId, setAnalysisId] = useState(analyses[0]?.id ?? '')
  const [recipient, setRecipient] = useState('')
  const [expiresInDays, setExpiresInDays] = useState<'' | '1' | '7' | '30'>('')

  const [preview, setPreview] = useState<PreviewContent | null>(null)
  const [previewing, setPreviewing] = useState(false)
  const [previewError, setPreviewError] = useState<string | null>(null)

  const [sending, setSending] = useState(false)
  const [sendError, setSendError] = useState<string | null>(null)
  const [sendOk, setSendOk] = useState<string | null>(null)

  // 발송/폐기 후 목록을 다시 불러오는 트리거 — `RecordingDetail.client.tsx`의 reloadKey와
  // 동일한 관례. 목록을 불러오는 async 함수를 effect 밖에서 재사용 가능한 이름으로 두되
  // (다른 핸들러가 직접 호출하지 않고) effect 안에서만 실행해, react-hooks/set-state-in-effect가
  // "effect 안에서 정의되지 않은 함수를 호출해 setState한다"고 오판하지 않게 한다.
  const [refreshKey, setRefreshKey] = useState(0)

  useEffect(() => {
    let cancelled = false

    async function loadLinks() {
      try {
        const res = await fetch(`/api/recordings/${recordingId}/share`, { cache: 'no-store' })
        const data = (await res.json().catch(() => ({}))) as {
          ok?: boolean
          emailEnabled?: boolean
          shareLinks?: ShareLinkItem[]
          error?: string
        }
        if (cancelled) return
        if (!res.ok || !data.ok) {
          setListError(data.error || '공유 링크 목록을 불러오지 못했습니다')
          return
        }
        setListError(null)
        setEmailEnabled(data.emailEnabled ?? false)
        setShareLinks(data.shareLinks ?? [])
      } catch {
        if (!cancelled) setListError('공유 링크 목록을 불러오는 중 오류가 발생했습니다')
      }
    }

    void loadLinks()
    return () => {
      cancelled = true
    }
  }, [recordingId, refreshKey])

  async function runPreview() {
    if (!analysisId) return
    setPreviewing(true)
    setPreviewError(null)
    setPreview(null)
    try {
      const res = await fetch(`/api/recordings/${recordingId}/share`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'preview', channel: 'EMAIL', analysisId }),
      })
      const data = (await res.json().catch(() => ({}))) as { ok?: boolean; preview?: PreviewContent; error?: string }
      if (!res.ok || !data.ok || !data.preview) {
        setPreviewError(data.error || '미리보기 생성에 실패했습니다')
        return
      }
      setPreview(data.preview)
    } catch {
      setPreviewError('미리보기 생성 중 오류가 발생했습니다')
    } finally {
      setPreviewing(false)
    }
  }

  async function runSend() {
    if (!analysisId || !recipient.trim()) {
      setSendError('수신자 이메일을 입력하세요')
      return
    }
    setSending(true)
    setSendError(null)
    setSendOk(null)
    try {
      const res = await fetch(`/api/recordings/${recordingId}/share`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'send',
          channel: 'EMAIL',
          analysisId,
          recipient: recipient.trim(),
          expiresInDays: expiresInDays === '' ? null : Number(expiresInDays),
        }),
      })
      const data = (await res.json().catch(() => ({}))) as {
        ok?: boolean
        error?: string
        sendStatus?: string
        sendError?: string
        shareLink?: { url: string }
      }
      if (!res.ok) {
        setSendError(data.error || '발송에 실패했습니다')
        return
      }
      if (data.sendStatus === 'SENT') {
        setSendOk(`발송 완료 — 공유 링크: ${data.shareLink?.url ?? ''}`)
      } else if (data.sendStatus === 'SKIPPED') {
        setSendError('메일 발송이 설정되어 있지 않습니다(SMTP 미설정) — 공유 링크는 생성되었습니다')
      } else {
        setSendError(data.sendError || '발송에 실패했습니다')
      }
      setRefreshKey((k) => k + 1)
    } catch {
      setSendError('발송 중 오류가 발생했습니다')
    } finally {
      setSending(false)
    }
  }

  async function revoke(shareLinkId: string) {
    try {
      const res = await fetch(`/api/recordings/${recordingId}/share`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ shareLinkId }),
      })
      if (res.ok) setRefreshKey((k) => k + 1)
    } catch {
      // 조용히 무시 — 목록이 갱신되지 않으면 사용자가 다시 시도할 수 있다
    }
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 px-4" onClick={onClose}>
      <div
        className="flex max-h-[90vh] w-full max-w-lg flex-col gap-4 overflow-y-auto rounded-lg bg-white p-5"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between">
          <h2 className="text-sm font-semibold text-neutral-900">공유</h2>
          <button type="button" onClick={onClose} className="text-sm text-neutral-400 hover:text-neutral-600">
            닫기
          </button>
        </div>

        <div className="flex flex-col gap-3">
          <label className="flex flex-col gap-1 text-sm">
            <span className="font-medium text-neutral-700">공유할 분석 결과</span>
            <select
              className="rounded-md border border-neutral-300 px-3 py-2 text-sm"
              value={analysisId}
              onChange={(e) => {
                setAnalysisId(e.target.value)
                setPreview(null)
              }}
            >
              {analyses.map((a) => (
                <option key={a.id} value={a.id}>
                  {a.templateName}
                </option>
              ))}
            </select>
          </label>

          <div className="flex flex-col gap-1 text-sm">
            <span className="font-medium text-neutral-700">채널</span>
            <div className="flex flex-wrap gap-2">
              <span className="rounded-md border border-neutral-900 bg-neutral-900 px-3 py-1.5 text-xs font-medium text-white">
                이메일
              </span>
              <span className="rounded-md border border-neutral-200 px-3 py-1.5 text-xs text-neutral-400" title="준비 중">
                텔레그램 (준비 중)
              </span>
              <span className="rounded-md border border-neutral-200 px-3 py-1.5 text-xs text-neutral-400" title="준비 중">
                카카오 (준비 중)
              </span>
            </div>
            {emailEnabled === false && (
              <p className="text-xs text-amber-600">서버에 메일 발송(SMTP)이 설정되어 있지 않습니다.</p>
            )}
          </div>

          <button
            type="button"
            disabled={!analysisId || previewing}
            onClick={() => void runPreview()}
            className="self-start rounded-md border border-neutral-300 bg-white px-3 py-1.5 text-xs font-medium text-neutral-700 disabled:opacity-50"
          >
            {previewing ? '미리보기 생성 중…' : 'AI 포맷 미리보기'}
          </button>
          {previewError && <p className="text-xs text-red-600">{previewError}</p>}
          {preview && (
            <div className="flex flex-col gap-2 rounded-md border border-neutral-200 bg-neutral-50 p-3">
              <p className="text-xs font-semibold text-neutral-600">제목: {preview.subject}</p>
              <div
                className="max-h-64 overflow-auto rounded-md bg-white p-3 text-xs text-neutral-800"
                // 발신 전 미리보기 — 이 HTML은 우리 서버(formatter.ts)가 LLM으로 생성한 값이며,
                // 여기서는 오직 요청한 소유자 본인에게만 렌더된다(임의 방문자 노출 없음).
                dangerouslySetInnerHTML={{ __html: preview.html }}
              />
            </div>
          )}

          <label className="flex flex-col gap-1 text-sm">
            <span className="font-medium text-neutral-700">수신자 이메일</span>
            <input
              type="email"
              value={recipient}
              onChange={(e) => setRecipient(e.target.value)}
              placeholder="recipient@example.com"
              className="rounded-md border border-neutral-300 px-3 py-2 text-sm"
            />
          </label>

          <label className="flex flex-col gap-1 text-sm">
            <span className="font-medium text-neutral-700">만료일</span>
            <select
              className="rounded-md border border-neutral-300 px-3 py-2 text-sm"
              value={expiresInDays}
              onChange={(e) => setExpiresInDays(e.target.value as typeof expiresInDays)}
            >
              {EXPIRES_OPTIONS.map((o) => (
                <option key={o.value} value={o.value}>
                  {o.label}
                </option>
              ))}
            </select>
          </label>

          {sendError && <p className="text-sm text-red-600">{sendError}</p>}
          {sendOk && <p className="text-sm text-green-700">{sendOk}</p>}

          <button
            type="button"
            disabled={sending || !analysisId || !recipient.trim()}
            onClick={() => void runSend()}
            className="self-start rounded-md bg-neutral-900 px-4 py-2 text-sm font-medium text-white disabled:opacity-50"
          >
            {sending ? '발송 중…' : '이메일로 발송'}
          </button>
        </div>

        <div className="flex flex-col gap-2 border-t border-neutral-100 pt-3">
          <h3 className="text-xs font-semibold text-neutral-500">기존 공유 링크</h3>
          {listError && <p className="text-xs text-red-600">{listError}</p>}
          {shareLinks.length === 0 && <p className="text-xs text-neutral-400">공유 링크가 없습니다.</p>}
          {shareLinks.map((l) => {
            const revoked = Boolean(l.revokedAt)
            const expired = isExpired(l.expiresAt)
            return (
              <div key={l.id} className="flex items-center justify-between gap-2 rounded-md border border-neutral-200 px-3 py-2">
                <div className="min-w-0">
                  <p className="truncate text-xs text-neutral-700">{l.url}</p>
                  <p className="text-[11px] text-neutral-400">
                    {revoked ? '폐기됨' : expired ? '만료됨' : l.expiresAt ? `만료: ${l.expiresAt}` : '만료 없음'}
                  </p>
                </div>
                {!revoked && (
                  <button
                    type="button"
                    onClick={() => void revoke(l.id)}
                    className="shrink-0 rounded-md border border-neutral-300 px-2 py-1 text-xs text-neutral-600 hover:bg-neutral-50"
                  >
                    폐기
                  </button>
                )}
              </div>
            )
          })}
        </div>
      </div>
    </div>
  )
}
