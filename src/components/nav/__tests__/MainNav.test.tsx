/** @jest-environment jsdom */
/**
 * task-013 — Reviewer 감사 포인트("OWNER 전용 메뉴가 실제로 OWNER에게만 보이는지")를
 * 회귀 방지 테스트로 고정한다. 이 표시 여부는 UX일 뿐이고 실제 접근 차단은 언제나처럼
 * `/api/admin/keys*`(`requireOwnerSession`)가 서버에서 강제한다 — `MainNav.client.tsx`
 * 상단 주석 참고.
 */
import { render, screen } from '@testing-library/react'
import '@testing-library/jest-dom'
import MainNav from '../MainNav.client'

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
})
