'use client'

/**
 * `(main)/layout.tsx`가 감싸는 상단 네비게이션 바. task-013 긴급 수정 — 이전까지
 * `src/app/(main)/` 전체에 페이지 간 이동 수단이 전혀 없어서, 로그인 후 기능들이 서로
 * 고립된 URL로만 접근 가능했다.
 *
 * `isOwner`는 서버(`layout.tsx`)가 `auth()`로 확인한 `session.user.role === 'OWNER'`를
 * prop으로 내려받은 값이다 — 이 컴포넌트가 직접 세션을 재확인하지 않는다(단일 조회 지점
 * 원칙). 다만 이건 표시 여부(UX)일 뿐이고, 실제 접근 차단은 언제나처럼
 * `/api/admin/keys*`(`requireOwnerSession`)가 서버에서 강제한다 — 여기서 링크를 숨겨도
 * URL을 직접 입력하면 여전히 API가 403을 돌려준다.
 */
import Link from 'next/link'
import { usePathname, useRouter } from 'next/navigation'
import { useState } from 'react'

interface NavLink {
  href: string
  label: string
  ownerOnly?: boolean
}

const NAV_LINKS: NavLink[] = [
  { href: '/recordings', label: '녹음' },
  { href: '/templates', label: '템플릿' },
  { href: '/notebooks', label: '노트북' },
  { href: '/collections', label: '컬렉션' },
  { href: '/tags', label: '태그' },
  { href: '/knowledge', label: '지식소스' },
  { href: '/search', label: '검색' },
  { href: '/ask', label: 'Ask' },
  { href: '/admin/keys', label: '관리자', ownerOnly: true },
]

function isActive(pathname: string, href: string): boolean {
  return pathname === href || pathname.startsWith(`${href}/`)
}

export default function MainNav({ email, isOwner }: { email: string; isOwner: boolean }) {
  const pathname = usePathname()
  const router = useRouter()
  const [loggingOut, setLoggingOut] = useState(false)

  async function handleLogout() {
    setLoggingOut(true)
    try {
      await fetch('/api/auth/logout', { method: 'POST' })
    } catch {
      // 요청이 실패해도 로그인 화면으로는 보낸다 — 쿠키가 그대로 남아있을 뿐이며, 다음
      // 보호된 요청에서 middleware가 유효한 토큰인지 다시 판단한다.
    } finally {
      router.push('/login')
    }
  }

  const links = NAV_LINKS.filter((link) => !link.ownerOnly || isOwner)

  return (
    <header className="border-b border-neutral-200 bg-white">
      <nav
        aria-label="주요 메뉴"
        className="mx-auto flex w-full max-w-5xl flex-wrap items-center gap-x-1 gap-y-2 px-4 py-3"
      >
        <Link href="/recordings" className="mr-4 shrink-0 text-sm font-semibold text-neutral-900">
          VoiceVault
        </Link>

        <div className="flex flex-1 flex-wrap items-center gap-1">
          {links.map((link) => (
            <Link
              key={link.href}
              href={link.href}
              aria-current={isActive(pathname, link.href) ? 'page' : undefined}
              className={`rounded-md px-3 py-1.5 text-sm font-medium ${
                isActive(pathname, link.href)
                  ? 'bg-neutral-900 text-white'
                  : 'text-neutral-600 hover:bg-neutral-100'
              }`}
            >
              {link.label}
            </Link>
          ))}
        </div>

        <div className="flex shrink-0 items-center gap-3">
          <span className="hidden text-xs text-neutral-500 sm:inline">{email}</span>
          <button
            type="button"
            onClick={handleLogout}
            disabled={loggingOut}
            className="rounded-md border border-neutral-300 px-3 py-1.5 text-xs font-medium text-neutral-700 disabled:opacity-50"
          >
            {loggingOut ? '로그아웃 중…' : '로그아웃'}
          </button>
        </div>
      </nav>
    </header>
  )
}
