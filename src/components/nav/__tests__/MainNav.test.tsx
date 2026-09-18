/** @jest-environment jsdom */
/**
 * task-013 — Reviewer 감사 포인트("OWNER 전용 메뉴가 실제로 OWNER에게만 보이는지")를
 * 회귀 방지 테스트로 고정한다. 이 표시 여부는 UX일 뿐이고 실제 접근 차단은 언제나처럼
 * `/api/admin/keys*`(`requireOwnerSession`)가 서버에서 강제한다 — `MainNav.client.tsx`
 * 상단 주석 참고.
 *
 * task-023 B-1·B-2 — 모바일 드로어 회귀 테스트. 열림·닫힘·포커스 관리·키보드 네비게이션을 고정한다.
 * 드로어가 조건부 렌더이므로 닫힌 상태에서는 DOM에 들어가지 않는 점을 주의한다.
 */
import { render, screen, within, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import '@testing-library/jest-dom'
import MainNav from '../MainNav.client'
import fs from 'node:fs'
import path from 'node:path'

jest.mock('next/link', () => {
  const MockLink = ({ href, children, ...rest }: { href: string; children: React.ReactNode }) => (
    <a href={href} {...rest}>
      {children}
    </a>
  )
  MockLink.displayName = 'MockNextLink'
  return MockLink
})

jest.mock('next/navigation', () => ({
  usePathname: () => '/recordings',
  useRouter: () => ({ push: jest.fn() }),
}))

describe('MainNav', () => {
  test('MEMBER 세션이면 관리자 메뉴를 렌더링하지 않는다', () => {
    render(<MainNav email="member@example.com" isOwner={false} />)

    expect(screen.queryByRole('link', { name: '관리자' })).not.toBeInTheDocument()
  })

  test('OWNER 세션이면 관리자 메뉴를 렌더링한다', () => {
    render(<MainNav email="owner@example.com" isOwner={true} />)

    expect(screen.getByRole('link', { name: '관리자' })).toHaveAttribute('href', '/admin/keys')
  })

  test('공통 메뉴 링크와 로그인 이메일을 렌더링한다', () => {
    render(<MainNav email="member@example.com" isOwner={false} />)

    expect(screen.getByRole('link', { name: '녹음' })).toHaveAttribute('href', '/recordings')
    expect(screen.getByRole('link', { name: '노트북' })).toHaveAttribute('href', '/notebooks')
    // task-015 IMP-005 — 태그 관리 화면은 다른 화면에서 도달할 경로가 없어 네비게이션이 유일한 진입점이다.
    expect(screen.getByRole('link', { name: '태그' })).toHaveAttribute('href', '/tags')
    expect(screen.getByText('member@example.com')).toBeInTheDocument()
  })

  describe('Drawer behavior (task-023 B-1·B-2)', () => {
    test('기본은 드로어 닫힘 상태 — 햄버거가 aria-expanded=false이고 드로어가 미렌더', () => {
      render(<MainNav email="member@example.com" isOwner={false} />)

      const hamburger = screen.getByRole('button', { name: '메뉴 열기' })
      expect(hamburger).toHaveAttribute('aria-expanded', 'false')

      // 드로어가 닫혀 있으므로 드로어 내부 요소는 없어야 한다.
      const drawer = screen.queryByRole('navigation', { name: '모바일 메뉴' })
      expect(drawer).not.toBeInTheDocument()
    })

    test('햄버거 클릭 → 드로어 열림, aria-expanded=true, aria-controls가 드로어 id와 일치', async () => {
      const user = userEvent.setup()
      render(<MainNav email="member@example.com" isOwner={false} />)

      const hamburger = screen.getByRole('button', { name: '메뉴 열기' })
      await user.click(hamburger)

      expect(hamburger).toHaveAttribute('aria-expanded', 'true')

      const drawer = screen.getByRole('navigation', { name: '모바일 메뉴' })
      expect(drawer).toBeInTheDocument()
      expect(hamburger).toHaveAttribute('aria-controls', drawer.id)
    })

    test('드로어 열렸을 때: 링크 8개(MEMBER) + 이메일 + 로그아웃 버튼 존재', async () => {
      const user = userEvent.setup()
      render(<MainNav email="test@example.com" isOwner={false} />)

      const hamburger = screen.getByRole('button', { name: '메뉴 열기' })
      await user.click(hamburger)

      const drawer = screen.getByRole('navigation', { name: '모바일 메뉴' })

      // 드로어 스코프 내에서만 조회하여 데스크톱 바 요소와 구분
      expect(within(drawer).getByRole('link', { name: '녹음' })).toBeInTheDocument()
      expect(within(drawer).getByRole('link', { name: '템플릿' })).toBeInTheDocument()
      expect(within(drawer).getByRole('link', { name: '노트북' })).toBeInTheDocument()
      expect(within(drawer).getByRole('link', { name: '컬렉션' })).toBeInTheDocument()
      expect(within(drawer).getByRole('link', { name: '태그' })).toBeInTheDocument()
      expect(within(drawer).getByRole('link', { name: '지식소스' })).toBeInTheDocument()
      expect(within(drawer).getByRole('link', { name: '검색' })).toBeInTheDocument()
      expect(within(drawer).getByRole('link', { name: 'Ask' })).toBeInTheDocument()
      expect(within(drawer).getByText('test@example.com')).toBeInTheDocument()
      expect(within(drawer).getByRole('button', { name: '로그아웃' })).toBeInTheDocument()
    })

    test('OWNER면 드로어에 관리자 링크 표시 (총 9개)', async () => {
      const user = userEvent.setup()
      render(<MainNav email="owner@example.com" isOwner={true} />)

      const hamburger = screen.getByRole('button', { name: '메뉴 열기' })
      await user.click(hamburger)

      const drawer = screen.getByRole('navigation', { name: '모바일 메뉴' })
      expect(within(drawer).getByRole('link', { name: '관리자' })).toBeInTheDocument()
    })

    test('aria-current="page"가 데스크톱·드로어 양쪽 현재 페이지에 유지', async () => {
      const user = userEvent.setup()
      render(<MainNav email="member@example.com" isOwner={false} />)

      // 데스크톱 바에서 /recordings이 현재
      const desktopRecordings = screen.getAllByRole('link', { name: '녹음' })
      desktopRecordings.forEach((link) => {
        if (link.getAttribute('href') === '/recordings') {
          expect(link).toHaveAttribute('aria-current', 'page')
        }
      })

      // 드로어 열고 확인
      const hamburger = screen.getByRole('button', { name: '메뉴 열기' })
      await user.click(hamburger)

      const drawer = screen.getByRole('navigation', { name: '모바일 메뉴' })
      const drawerRecordings = within(drawer).getByRole('link', { name: '녹음' })
      expect(drawerRecordings).toHaveAttribute('aria-current', 'page')
    })

    test('Esc 키로 드로어 닫힘', async () => {
      const user = userEvent.setup()
      render(<MainNav email="member@example.com" isOwner={false} />)

      const hamburger = screen.getByRole('button', { name: '메뉴 열기' })
      await user.click(hamburger)

      expect(screen.getByRole('navigation', { name: '모바일 메뉴' })).toBeInTheDocument()

      await user.keyboard('{Escape}')

      expect(screen.queryByRole('navigation', { name: '모바일 메뉴' })).not.toBeInTheDocument()
    })

    test('배경 탭으로 드로어 닫힘', async () => {
      const user = userEvent.setup()
      const { container } = render(<MainNav email="member@example.com" isOwner={false} />)

      const hamburger = screen.getByRole('button', { name: '메뉴 열기' })
      await user.click(hamburger)

      expect(screen.getByRole('navigation', { name: '모바일 메뉴' })).toBeInTheDocument()

      // 배경(검은 오버레이) 탭
      const background = container.querySelector('.fixed.inset-0')
      await user.click(background!)

      expect(screen.queryByRole('navigation', { name: '모바일 메뉴' })).not.toBeInTheDocument()
    })

    test('드로어 링크 클릭으로 닫힘', async () => {
      const user = userEvent.setup()
      render(<MainNav email="member@example.com" isOwner={false} />)

      const hamburger = screen.getByRole('button', { name: '메뉴 열기' })
      await user.click(hamburger)

      const drawer = screen.getByRole('navigation', { name: '모바일 메뉴' })
      const link = within(drawer).getByRole('link', { name: '노트북' })
      await user.click(link)

      expect(screen.queryByRole('navigation', { name: '모바일 메뉴' })).not.toBeInTheDocument()
    })

    test('Esc/배경 탭으로 닫을 때 포커스가 햄버거로 복귀', async () => {
      const user = userEvent.setup()
      render(<MainNav email="member@example.com" isOwner={false} />)

      const hamburger = screen.getByRole('button', { name: '메뉴 열기' })
      await user.click(hamburger)

      // 드로어 내 링크로 포커스 이동
      const drawer = screen.getByRole('navigation', { name: '모바일 메뉴' })
      const firstLink = within(drawer).getByRole('link', { name: '녹음' })
      firstLink.focus()

      // Esc로 닫기
      await user.keyboard('{Escape}')

      // 포커스가 햄버거로 복귀해야 함 (effect 실행 대기)
      await waitFor(() => {
        expect(document.activeElement).toBe(hamburger)
      })
    })

    test('Tab/Shift+Tab이 드로어 안에서 순환', async () => {
      const user = userEvent.setup()
      render(<MainNav email="member@example.com" isOwner={false} />)

      const hamburger = screen.getByRole('button', { name: '메뉴 열기' })
      await user.click(hamburger)

      const drawer = screen.getByRole('navigation', { name: '모바일 메뉴' })
      const links = within(drawer).getAllByRole('link')
      const logoutButton = within(drawer).getByRole('button', { name: '로그아웃' })

      // 첫 링크에 포커스 설정
      links[0].focus()
      expect(document.activeElement).toBe(links[0])

      // Shift+Tab → 마지막 요소(로그아웃 버튼)로 순환
      await user.keyboard('{Shift>}{Tab}{/Shift}')
      expect(document.activeElement).toBe(logoutButton)

      // Tab → 첫 요소로 순환
      await user.keyboard('{Tab}')
      expect(document.activeElement).toBe(links[0])
    })

    test('드로어 열 때 포커스가 드로어 첫 요소로 이동', async () => {
      const user = userEvent.setup()
      render(<MainNav email="member@example.com" isOwner={false} />)

      const hamburger = screen.getByRole('button', { name: '메뉴 열기' })
      await user.click(hamburger)

      const drawer = screen.getByRole('navigation', { name: '모바일 메뉴' })
      const firstLink = within(drawer).getByRole('link', { name: '녹음' })

      // 열린 직후 포커스가 첫 요소에 있어야 함 (effect 실행 대기)
      await waitFor(() => {
        expect(document.activeElement).toBe(firstLink)
      })
    })

    test('드로어 링크 클릭으로 닫힐 때는 포커스가 햄버거로 복귀하지 않음 (의도적 예외)', async () => {
      const user = userEvent.setup()
      render(<MainNav email="member@example.com" isOwner={false} />)

      const hamburger = screen.getByRole('button', { name: '메뉴 열기' })
      await user.click(hamburger)

      const drawer = screen.getByRole('navigation', { name: '모바일 메뉴' })
      const link = within(drawer).getByRole('link', { name: '노트북' })

      // 링크 클릭 전 포커스 확인
      expect(document.activeElement).not.toBe(hamburger)

      await user.click(link)

      // 이 경로에서는 포커스가 햄버거로 돌아오지 않는다 (comment 참고: 라우트 전환 시
      // 포커스 관리가 앱 전체에 없으므로 이 상태가 정상)
      // 즉, 이 테스트는 "복귀하지 않는" 동작을 명시적으로 고정한다.
      expect(document.activeElement).not.toBe(hamburger)
    })
  })
})

/**
 * task-037 native-select (Reviewer M2) — **소스 레벨 전수 고정**.
 *
 * `src/` 어딘가에 `<select>`가 새로 추가되면서 폰트 크기 상수 참조를 빠뜨리면, 그 화면만
 * 조용히 16px 미만으로 돌아가 iOS Safari 자동확대가 되살아난다. 렌더 테스트는 그 화면에
 * 테스트가 있을 때만 잡아내므로(업로드 화면 1곳뿐), 여기서는 **소스를 직접 훑어** 모든
 * `<select>` 여는 태그가 두 상수 중 하나를 참조하는지 검사한다. 새로 추가되는 select도
 * 자동으로 걸린다. 이 파일에 둔 이유는 `touchTarget.ts`가 이 디렉터리 소유이기 때문이다.
 */
describe('touchTarget — 네이티브 select 폰트 크기 전수 검사', () => {
  test('src/의 모든 <select>가 TOUCH_FIELD_TEXT(_COMPACT)를 참조한다', () => {
    const SRC = path.resolve(__dirname, '../../..') // src/

    function walk(dir: string, out: string[] = []): string[] {
      for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        const full = path.join(dir, entry.name)
        if (entry.isDirectory()) {
          if (entry.name === '__tests__' || entry.name === 'node_modules') continue
          walk(full, out)
        } else if (entry.name.endsWith('.tsx')) {
          out.push(full)
        }
      }
      return out
    }

    const offenders: string[] = []
    let checked = 0

    for (const file of walk(SRC)) {
      const src = fs.readFileSync(file, 'utf8')
      for (const m of src.matchAll(/<select\b/g)) {
        // 여는 태그의 끝(`>`)은 속성값 안의 화살표 함수(`=>`)와 구분해야 하므로, 이 코드베이스의
        // 포매팅 관례대로 "제 줄에 혼자 있는 `>`"를 태그 끝으로 본다. 못 찾으면 넉넉히 800자.
        const rest = src.slice(m.index)
        const end = rest.search(/\n\s*>/)
        const openTag = rest.slice(0, end === -1 ? 800 : end)
        checked += 1
        if (!/TOUCH_FIELD_TEXT(_COMPACT)?\b/.test(openTag)) {
          offenders.push(`${path.relative(SRC, file)} (offset ${m.index})`)
        }
      }
    }

    expect(offenders).toEqual([])
    // 스캔 자체가 고장 나(경로 오류 등) 0건을 훑고 통과하는 일을 막는다.
    expect(checked).toBeGreaterThanOrEqual(11)
  })
})
