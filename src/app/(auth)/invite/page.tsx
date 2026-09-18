'use client'

/**
 * /invite — 첫 Google 로그인의 초대코드 확인(StockInvest T-009 `/oauth/invite` 이식).
 *
 * 이 화면을 통과하기 전에는 계정이 없다. Google 인증에 성공해도 코드가 틀리면
 * 아무것도 만들어지지 않는다(`POST /api/auth/complete`가 유일한 생성 지점).
 * 기존 계정에 소셜을 연결하는 경우에는 이 화면이 나오지 않는다 — 이미 가입된 사람이다.
 *
 * 인증 정보는 httpOnly 쿠키라 이 화면이 직접 읽을 수 없다. 표시용 요약만
 * `GET /api/auth/pending`으로 받아온다.
 */
import { useEffect, useRef, useState } from 'react'
import { DEFAULT_NEXT_PATH } from '@/lib/auth/oauth/next-path'

interface Pending {
  email: string
  inviteRequired: boolean
}

export default function InvitePage() {
  const [pending, setPending] = useState<Pending | null>(null)
  const [loadError, setLoadError] = useState<string | null>(null)
  const [inviteCode, setInviteCode] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const codeRef = useRef<HTMLInputElement>(null)

  useEffect(() => {
    let alive = true
    fetch('/api/auth/pending')
      .then(async (r) => ({ status: r.status, body: (await r.json().catch(() => ({}))) as { ok?: boolean } & Partial<Pending> }))
      .then(({ status, body }) => {
        if (!alive) return
        if (status !== 200 || !body.ok) {
          setLoadError('인증 정보가 없거나 만료되었습니다. Google 로그인을 다시 시도해 주세요.')
          return
        }
        setPending(body as Pending)
      })
      .catch(() => {
        if (alive) setLoadError('네트워크 오류 — 다시 시도하세요')
      })
    return () => {
      alive = false
    }
  }, [])

  useEffect(() => {
    if (pending?.inviteRequired) codeRef.current?.focus()
  }, [pending])

  const canSubmit = pending !== null && (!pending.inviteRequired || inviteCode.trim().length > 0) && !busy

  async function onSubmit(e: React.FormEvent) {
    e.preventDefault()
    if (!canSubmit || !pending) return
    setBusy(true)
    setError(null)
    try {
      const res = await fetch('/api/auth/complete', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ inviteCode: pending.inviteRequired ? inviteCode : undefined }),
      })
      const data = (await res.json().catch(() => ({}))) as {
        ok?: boolean
        error?: string
        next?: string
        appRedirect?: string | null
      }
      if (!res.ok || !data.ok) {
        setError(data.error ?? `가입하지 못했습니다 (HTTP ${res.status})`)
        setBusy(false)
        return
      }
      // task-039 — 앱에서 시작한 가입이면 이 화면은 **Custom Tab 안**이다. 서버는 세션
      // 쿠키 대신 1회용 코드 딥링크를 줬으므로, 여기서 앱으로 돌려보낸다. 딥링크를 받은
      // 앱이 `/api/auth/app-exchange`에서 진짜 세션을 받는다. `data.appRedirect`는 서버가
      // `buildAppCallbackDeepLink`로 조립한 값이라 스킴·형식이 이미 고정돼 있다.
      if (typeof data.appRedirect === 'string' && data.appRedirect.length > 0) {
        window.location.replace(data.appRedirect)
        return
      }
      // task-013 — 이전엔 여기 `/notebooks`가 하드코딩돼 있어 `DEFAULT_NEXT_PATH`를 바꿔도
      // 신규가입(초대코드) 경로만 따로 갱신이 누락될 수 있었다. 단일 소스로 통일한다.
      // task-015 IMP-007 — `data.next`는 pending 쿠키의 `nextPath`(= OAuth state에 실린
      // 딥링크)라, 로그인 화면이 `callbackUrl`을 전파하기 시작한 지금은 신규가입 경로도
      // 자동으로 같은 딥링크에 착지한다. 값은 서명 토큰 검증(`verifyPendingSignup`)이
      // 다시 `sanitizeNextPath`를 거치게 하므로 여기서 추가 검증은 필요 없다.
      window.location.replace(data.next && data.next !== '/' ? data.next : DEFAULT_NEXT_PATH)
    } catch {
      setError('네트워크 오류 — 다시 시도하세요')
      setBusy(false)
    }
  }

  if (loadError !== null) {
    return (
      <main className="flex flex-1 flex-col items-center justify-center gap-4 px-4">
        <div role="alert" className="w-full max-w-sm rounded-md border border-red-200 dark:border-red-800 bg-red-50 dark:bg-red-950 px-4 py-3 text-sm text-red-700 dark:text-red-300">
          {loadError}
        </div>
        <a href="/login" className="inline-flex min-h-11 items-center text-sm text-fg-subtle underline hover:text-fg">
          로그인으로 돌아가기
        </a>
      </main>
    )
  }

  return (
    <main className="flex flex-1 flex-col items-center justify-center gap-6 px-4">
      <div className="flex w-full max-w-sm flex-col gap-5 rounded-xl border border-border bg-surface p-6 shadow-sm sm:p-8">
        <div className="text-center">
          <h1 className="text-lg font-semibold tracking-tight">초대코드 입력</h1>
          <p className="mt-1 text-sm text-fg-subtle">가입을 마치려면 초대코드가 필요합니다</p>
        </div>

        {pending && (
          <div className="rounded-md bg-surface-muted px-3 py-2 text-sm text-fg-muted">
            Google 인증 완료
            <div className="break-all text-xs text-fg-muted">{pending.email}</div>
          </div>
        )}

        <form onSubmit={onSubmit} className="flex flex-col gap-3">
          {pending?.inviteRequired && (
            <div className="flex flex-col gap-1">
              <label htmlFor="invite" className="text-sm font-medium text-fg-muted">
                초대코드
              </label>
              <input
                id="invite"
                ref={codeRef}
                type="text"
                autoComplete="off"
                autoCapitalize="none"
                spellCheck={false}
                value={inviteCode}
                onChange={(e) => setInviteCode(e.target.value)}
                placeholder="초대코드를 입력하세요"
                aria-invalid={error ? true : undefined}
                aria-describedby={error ? 'invite-error' : undefined}
                className="min-h-11 rounded-md border border-border px-3 py-2 font-mono text-sm tracking-wider outline-none focus:border-fg-subtle"
              />
            </div>
          )}

          <div id="invite-error" role="alert" className="min-h-[1.25rem] text-sm text-red-600 dark:text-red-400">
            {error ?? ''}
          </div>

          <button
            type="submit"
            disabled={!canSubmit}
            className="min-h-11 rounded-md bg-accent px-4 py-2.5 text-sm font-medium text-accent-fg transition disabled:opacity-50"
          >
            {busy ? '가입 처리 중…' : '가입 완료'}
          </button>
        </form>

        <a href="/login" className="inline-flex min-h-11 items-center justify-center text-center text-xs text-fg-subtle underline hover:text-fg-muted">
          취소하고 로그인으로 돌아가기
        </a>
      </div>
    </main>
  )
}
