'use client'

/**
 * /profile ① 계정 — Google 아바타 + 이름/이메일 + 로그아웃(사양 §1-2, 문구 §7 ①).
 *
 * **왜 클라이언트 컴포넌트인가**: 로그아웃 버튼의 onClick과 아바타 `<img onError>` 폴백이
 * 둘 다 이벤트 핸들러라 서버 컴포넌트에 둘 수 없다. 사양 §8의 신규 파일 목록에는 없지만
 * 설계 변경이 아니라 React의 제약이라 파일만 하나 늘렸다(문구·동작은 §7 그대로).
 *
 * 아바타는 `next/image`가 아니라 일반 `<img>`다 — Google 아바타 도메인을 위해
 * `next.config`의 `remotePatterns`를 건드리지 않기 위함(설정 변경 최소화, §1-2).
 * `referrerPolicy="no-referrer"`로 이 앱의 URL이 Google로 새어나가지 않게 한다.
 */
import { useRouter } from 'next/navigation'
import { useState } from 'react'
import { TOUCH_TARGET } from '@/components/nav/touchTarget'

function initialOf(name: string | null, email: string): string {
  const source = name?.trim() || email
  return Array.from(source)[0]?.toUpperCase() ?? '?'
}

export default function AccountPanel({
  email,
  name,
  image,
}: {
  email: string
  name: string | null
  image: string | null
}) {
  const router = useRouter()
  const [loggingOut, setLoggingOut] = useState(false)
  // 이미지 로드 실패(만료된 Google URL·오프라인 등)면 이니셜 원형으로 되돌린다.
  const [imageFailed, setImageFailed] = useState(false)

  async function handleLogout() {
    setLoggingOut(true)
    try {
      await fetch('/api/auth/logout', { method: 'POST' })
    } catch {
      // 요청이 실패해도 로그인 화면으로는 보낸다 — MainNav의 로그아웃과 동일한 계약.
    } finally {
      router.push('/login')
    }
  }

  const showImage = image != null && image !== '' && !imageFailed

  return (
    <section className="flex flex-col gap-3 rounded-lg border border-border bg-surface p-5">
      <h2 className="text-sm font-semibold text-fg">계정</h2>

      <div className="flex items-center gap-3">
        {showImage ? (
          // eslint-disable-next-line @next/next/no-img-element -- next/image는 remotePatterns 설정 변경을 요구한다(§1-2).
          <img
            src={image}
            alt=""
            width={48}
            height={48}
            referrerPolicy="no-referrer"
            onError={() => setImageFailed(true)}
            className="size-12 shrink-0 rounded-full border border-border object-cover"
          />
        ) : (
          <span
            aria-hidden="true"
            className="flex size-12 shrink-0 items-center justify-center rounded-full bg-surface-muted text-lg font-semibold text-fg-muted"
          >
            {initialOf(name, email)}
          </span>
        )}

        <div className="flex min-w-0 flex-col">
          {name && <span className="truncate text-sm font-medium text-fg">{name}</span>}
          <span className="truncate text-sm text-fg-muted">{email}</span>
          <span className="text-xs text-fg-subtle">Google 계정으로 로그인됨</span>
        </div>
      </div>

      <button
        type="button"
        onClick={handleLogout}
        disabled={loggingOut}
        className={`${TOUCH_TARGET} w-fit rounded-md border border-border px-4 text-sm font-medium text-fg-muted disabled:opacity-50`}
      >
        {loggingOut ? '로그아웃 중…' : '로그아웃'}
      </button>
    </section>
  )
}
