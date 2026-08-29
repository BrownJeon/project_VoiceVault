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
 *
 * ## task-023 B-1·B-2 — 모바일 대응
 *
 * 링크 9개를 `flex-wrap`으로 늘어놓던 구조는 412px(갤럭시 S26+ CSS 뷰포트)에서 3~4줄로
 * 뭉갰다. 이제 `sm:` 미만에서는 로고+햄버거만 두고 메뉴를 드로어로 내린다. `sm:` 이상은
 * 기존 가로 배치를 그대로 유지한다(데스크톱 회귀 금지).
 *
 * 드로어 내용을 **열렸을 때만 렌더**하는 이유: 데스크톱 바에도 같은 링크·이메일이 있어
 * 항상 렌더하면 접근성 트리와 테스트(`getByRole`/`getByText`)에 같은 이름이 두 벌 잡힌다.
 * 조건부 렌더면 닫힌 기본 상태에서 DOM에 정확히 한 벌만 존재한다.
 *
 * 라우트 이동 시 자동 닫힘은 `pathname` 변화를 보는 effect 대신 **링크의 onClick**으로
 * 처리한다 — 드로어에서 나가는 유일한 경로가 그 링크들이고, effect 안 동기 setState는
 * 이 프로젝트가 반복해 걸렸던 `react-hooks/set-state-in-effect`를 다시 부른다.
 *
 * z 층위(B-2): 이 헤더가 `sticky top-0 z-30`이다. 목록 카드의 stretched-link 오버레이가
 * `z-10`(`stretchedLink.ts`)이라 그보다 위여야 스크롤 중에도 메뉴가 눌린다. 반대로
 * `ShareDialog`의 모달은 `z-50`이라 이 헤더보다 위에 남는다 — 세 값의 순서가 곧 계약이다.
 */
import Link from 'next/link'
import { usePathname, useRouter } from 'next/navigation'
import { useEffect, useRef, useState } from 'react'
import { TOUCH_TARGET, TOUCH_TARGET_ICON } from './touchTarget'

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

const DRAWER_ID = 'main-nav-drawer'

/** 포커스 트랩·초기 포커스 대상. `:not([disabled])`로 로그아웃 진행 중 버튼을 제외한다. */
const FOCUSABLE = 'a[href], button:not([disabled]), select, input, textarea, [tabindex]:not([tabindex="-1"])'

function isActive(pathname: string, href: string): boolean {
  return pathname === href || pathname.startsWith(`${href}/`)
}

export default function MainNav({ email, isOwner }: { email: string; isOwner: boolean }) {
  const pathname = usePathname()
  const router = useRouter()
  const [loggingOut, setLoggingOut] = useState(false)
  const [open, setOpen] = useState(false)
  const hamburgerRef = useRef<HTMLButtonElement>(null)
  const drawerRef = useRef<HTMLElement>(null)
  /**
   * 닫힐 때 햄버거로 포커스를 되돌릴지 여부(REV-023B-1).
   *
   * **라우트 이동 경로만 예외다** — 드로어 링크를 눌러 닫히는 경우에는 켜지 않는다.
   *
   * 기술적으로 불가능해서가 아니다. 햄버거 버튼은 라우트가 바뀌어도 **살아 있다** —
   * `(main)/layout.tsx`가 `MainNav`를 `key` 없이 `{children}`의 형제로 렌더하므로 App Router가
   * 같은 레이아웃 세그먼트 내 형제 라우트 이동에서 이 컴포넌트를 재마운트하지 않는다.
   *
   * 되돌리지 않는 진짜 이유는 **이 앱에 라우트 전환 포커스 관리가 아예 없다는 것**이다
   * (이동 후 새 페이지의 제목으로 포커스를 옮기는 처리가 어디에도 없다). 그 상태에서
   * 햄버거로만 포커스를 되돌리면 "메뉴를 눌러 페이지를 옮겼는데 포커스는 메뉴에 남아 있는"
   * 어중간한 상태가 된다. 현재는 링크가 드로어와 함께 사라지며 포커스가 body로 떨어지는데,
   * 이는 이 앱의 다른 모든 라우트 이동과 동일한 동작이다.
   *
   * → 라우트 전환 포커스 관리(WAI-ARIA APG 패턴)를 도입할 때 이 지점도 함께 정해야 한다.
   */
  const restoreFocusRef = useRef(false)

  /** Esc·배경 탭·햄버거 토글 — 닫은 뒤 포커스를 햄버거로 되돌린다. */
  function closeAndRestoreFocus() {
    restoreFocusRef.current = true
    setOpen(false)
  }

  /**
   * 포커스 이동. 열 때는 드로어 첫 요소로, 닫을 때는 햄버거로 되돌린다.
   * DOM 조작만 하고 setState가 없어 `react-hooks/set-state-in-effect`에 걸리지 않는다.
   * 닫힘 복귀를 effect에 둔 이유: 핸들러에서 `setOpen(false)` 직후 `.focus()`를 부르면
   * 아직 언마운트 전이라 동작이 렌더 타이밍에 의존한다. 커밋 이후로 미룬다.
   */
  useEffect(() => {
    if (open) {
      drawerRef.current?.querySelector<HTMLElement>(FOCUSABLE)?.focus()
    } else if (restoreFocusRef.current) {
      restoreFocusRef.current = false
      hamburgerRef.current?.focus()
    }
  }, [open])

  /**
   * Esc 닫기 + Tab 포커스 트랩.
   *
   * 트랩이 필요한 이유: 배경을 `bg-black/30`으로 가리는 모달형 UI라, 트랩이 없으면 Tab이
   * **시각적으로 가려진 배경 콘텐츠로 넘어간다**(어디에 포커스가 있는지 볼 수 없는 상태).
   * 배경 `inert` 대신 트랩을 고른 것은 레이아웃/자식 구조를 건드리지 않고 이 컴포넌트
   * 안에서 끝나기 때문이다.
   */
  useEffect(() => {
    if (!open) return
    function onKeyDown(e: KeyboardEvent) {
      if (e.key === 'Escape') {
        closeAndRestoreFocus()
        return
      }
      if (e.key !== 'Tab') return
      const drawer = drawerRef.current
      if (!drawer) return
      const nodes = drawer.querySelectorAll<HTMLElement>(FOCUSABLE)
      if (nodes.length === 0) return
      const first = nodes[0]
      const last = nodes[nodes.length - 1]
      const active = document.activeElement
      // 포커스가 드로어 밖에 있으면(배경 탭 직후 등) 어느 방향이든 드로어 안으로 되돌린다.
      if (!drawer.contains(active)) {
        e.preventDefault()
        ;(e.shiftKey ? last : first).focus()
      } else if (e.shiftKey && active === first) {
        e.preventDefault()
        last.focus()
      } else if (!e.shiftKey && active === last) {
        e.preventDefault()
        first.focus()
      }
    }
    document.addEventListener('keydown', onKeyDown)
    return () => document.removeEventListener('keydown', onKeyDown)
  }, [open])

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
    <header className="sticky top-0 z-30 border-b border-border bg-surface">
      <nav
        aria-label="주요 메뉴"
        className="mx-auto flex w-full max-w-5xl items-center gap-x-1 px-4 py-2 sm:flex-wrap sm:gap-y-2 sm:py-3"
      >
        <Link
          href="/recordings"
          className={`${TOUCH_TARGET} mr-auto shrink-0 text-sm font-semibold text-fg sm:mr-4`}
        >
          VoiceVault
        </Link>

        {/* 데스크톱 가로 배치 — 기존 모습 그대로. 모바일에서만 숨긴다. */}
        <div className="hidden flex-1 flex-wrap items-center gap-1 sm:flex">
          {links.map((link) => (
            <Link
              key={link.href}
              href={link.href}
              aria-current={isActive(pathname, link.href) ? 'page' : undefined}
              className={`${TOUCH_TARGET} rounded-md px-3 text-sm font-medium ${
                isActive(pathname, link.href)
                  ? 'bg-accent text-accent-fg'
                  : 'text-fg-muted hover:bg-surface-muted'
              }`}
            >
              {link.label}
            </Link>
          ))}
        </div>

        <div className="hidden min-w-0 shrink items-center gap-3 sm:flex">
          {/* task-023 라운드 D §1-1 — 이메일 표시가 곧 `/profile` 입구다. `NAV_LINKS`에 10번째
              항목을 추가하지 않는다(메뉴 밀도 유지, 드로어·데스크톱 모두 같은 규칙).
              색이 `fg-subtle`에서 `fg-muted`로 바뀐 것은 hover 배경이 tinted(`surface-muted`)라
              라운드 A의 계약("tinted 배경 위 텍스트는 `fg-muted`")을 지키기 위해서다. */}
          <Link
            href="/profile"
            aria-label="내 프로필"
            aria-current={isActive(pathname, '/profile') ? 'page' : undefined}
            className={`${TOUCH_TARGET} min-w-0 rounded-md px-2 text-xs text-fg-muted hover:bg-surface-muted`}
          >
            <span className="min-w-0 truncate">{email}</span>
          </Link>
          <button
            type="button"
            onClick={handleLogout}
            disabled={loggingOut}
            className={`${TOUCH_TARGET} rounded-md border border-border px-3 text-xs font-medium text-fg-muted disabled:opacity-50`}
          >
            {loggingOut ? '로그아웃 중…' : '로그아웃'}
          </button>
        </div>

        <button
          ref={hamburgerRef}
          type="button"
          onClick={() => (open ? closeAndRestoreFocus() : setOpen(true))}
          aria-expanded={open}
          aria-controls={DRAWER_ID}
          aria-label={open ? '메뉴 닫기' : '메뉴 열기'}
          className={`${TOUCH_TARGET_ICON} -mr-2 rounded-md text-fg-muted hover:bg-surface-muted sm:hidden`}
        >
          <span aria-hidden="true" className="text-lg leading-none">
            {open ? '✕' : '☰'}
          </span>
        </button>
      </nav>

      {open && (
        <>
          {/* 드로어 밖 탭으로 닫기. `fixed`라 위치는 화면 기준이고, 헤더(z-30)가 만든
              스태킹 컨텍스트 안이라 본문 콘텐츠 위에 깔린다. 패널은 아래에서 `relative z-10`
              으로 이 배경보다 위에 둔다(둘 다 positioned라 z 없이는 뒤에 온 배경이 이긴다). */}
          <div
            className="fixed inset-0 bg-black/30 sm:hidden"
            aria-hidden="true"
            onClick={closeAndRestoreFocus}
          />
          <nav
            ref={drawerRef}
            id={DRAWER_ID}
            aria-label="모바일 메뉴"
            className="relative z-10 flex max-h-[70vh] flex-col gap-1 overflow-y-auto border-t border-border bg-surface px-4 py-2 sm:hidden"
          >
            {links.map((link) => (
              <Link
                key={link.href}
                href={link.href}
                aria-current={isActive(pathname, link.href) ? 'page' : undefined}
                // 라우트가 바뀌는 경로라 `closeAndRestoreFocus`를 쓰지 않는다(의도적 예외).
                // 햄버거는 이 이동 뒤에도 살아 있다 — 사유는 위 `restoreFocusRef` 주석 참고.
                onClick={() => setOpen(false)}
                className={`${TOUCH_TARGET} justify-start rounded-md px-3 text-sm font-medium ${
                  isActive(pathname, link.href)
                    ? 'bg-accent text-accent-fg'
                    : 'text-fg-muted hover:bg-surface-muted'
                }`}
              >
                {link.label}
              </Link>
            ))}

            {/* 이전에는 이메일·로그아웃이 `hidden sm:inline`이라 모바일 사용자는 자기 계정이
                뭔지 볼 수도, 로그아웃할 수도 없었다. 드로어 안으로 옮긴다. */}
            <div className="mt-1 flex items-center justify-between gap-3 border-t border-border pt-2">
              {/* 데스크톱 바와 같은 규칙 — 이메일이 `/profile` 입구다(§1-1). 링크 이동이므로
                  다른 드로어 링크와 동일하게 `setOpen(false)`만 하고 포커스는 되돌리지 않는다. */}
              <Link
                href="/profile"
                aria-label="내 프로필"
                aria-current={isActive(pathname, '/profile') ? 'page' : undefined}
                onClick={() => setOpen(false)}
                className={`${TOUCH_TARGET} min-w-0 flex-1 justify-start rounded-md px-2 text-xs text-fg-muted hover:bg-surface-muted`}
              >
                <span className="min-w-0 truncate">{email}</span>
              </Link>
              <button
                type="button"
                onClick={handleLogout}
                disabled={loggingOut}
                className={`${TOUCH_TARGET} shrink-0 rounded-md border border-border px-3 text-xs font-medium text-fg-muted disabled:opacity-50`}
              >
                {loggingOut ? '로그아웃 중…' : '로그아웃'}
              </button>
            </div>
          </nav>
        </>
      )}
    </header>
  )
}
