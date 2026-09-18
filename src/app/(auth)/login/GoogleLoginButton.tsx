'use client'

/**
 * "Google로 계속하기" 버튼 — 웹/앱 공용 (task-039).
 *
 * 웹: 그냥 `<a href="/api/auth/google?...">`(task-015 IMP-007 이전과 동일한 마크업·href).
 * 앱: Google이 WebView 내 OAuth를 거부하므로(`disallowed_useragent`) `platform=app`을 붙여
 *     **Custom Tab**에서 연다. 인증이 끝나면 서버가 `voicevault://auth/callback?code=`로
 *     302하고, `AppDeepLink`가 그 주소를 받아 세션으로 바꾼다.
 *
 * ★ `@capacitor/*`를 import하지 않는다 — 네이티브 접근은 전부 `src/lib/native/bridge.ts`
 *   경유다(같은 번들이 PC 브라우저에도 나가므로).
 * ★ 어느 경로에서도 폴백이 남는다 — 플러그인이 없으면 같은 URL로 일반 네비게이션한다.
 * ★ 네이티브 판정은 hydration 이후에만 반영된다(`useIsNativeApp`) — 렌더 중 `window`를
 *   그냥 읽으면 서버 렌더 결과와 어긋난다.
 */
import type { MouseEvent } from 'react'
import { buildGoogleAuthHref } from '@/lib/auth/oauth/next-path'
import { openExternal } from '@/lib/native/bridge'
import { useIsNativeApp } from '@/lib/native/useIsNativeApp'

export default function GoogleLoginButton({ callbackUrl }: { callbackUrl: string | null }) {
  const isNative = useIsNativeApp()

  const href = buildGoogleAuthHref(callbackUrl, isNative ? 'app' : 'web')

  async function onClick(e: MouseEvent<HTMLAnchorElement>) {
    if (!isNative) return
    e.preventDefault()
    const absolute = new URL(href, window.location.origin).toString()
    // 플러그인이 없거나 실패하면 일반 네비게이션으로 폴백한다 — 그 경우 WebView 안에서
    // 열려 Google이 거부할 수 있지만, "아무 일도 안 일어남"보다는 진단 가능한 실패다.
    const opened = await openExternal(absolute)
    if (!opened) window.location.href = absolute
  }

  return (
    <a
      href={href}
      onClick={onClick}
      className="flex min-h-11 w-full items-center justify-center gap-3 rounded-md border border-border bg-surface px-4 py-2.5 text-sm font-medium text-fg shadow-sm transition hover:bg-surface-muted"
    >
      <svg viewBox="0 0 24 24" width={18} height={18} aria-hidden focusable="false">
        <path fill="#4285F4" d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92a5.06 5.06 0 0 1-2.2 3.32v2.76h3.57c2.08-1.92 3.28-4.74 3.28-8.09z" />
        <path fill="#34A853" d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.76c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84A11 11 0 0 0 12 23z" />
        <path fill="#FBBC05" d="M5.84 14.11a6.6 6.6 0 0 1 0-4.22V7.05H2.18a11 11 0 0 0 0 9.9l3.66-2.84z" />
        <path fill="#EA4335" d="M12 4.75c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 1.46 14.97.5 12 .5A11 11 0 0 0 2.18 7.05l3.66 2.84c.87-2.6 3.3-4.14 6.16-4.14z" />
      </svg>
      Google로 계속하기
    </a>
  )
}
