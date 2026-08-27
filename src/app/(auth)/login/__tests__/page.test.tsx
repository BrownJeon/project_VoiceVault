/** @jest-environment jsdom */
/**
 * task-015 IMP-007 — `/login` 화면의 딥링크(`callbackUrl`) 전파 회귀 테스트.
 *
 * 헬퍼(`buildGoogleAuthHref`/`sanitizeNextPath`)는 `src/lib/auth/oauth/__tests__/next-path.test.ts`
 * 가 이미 고정하고 있으나, **화면이 그 헬퍼를 실제로 쓰는지**(= 쿼리가 진짜 anchor의 href에
 * 반영되는지)는 원 라운드에서 검증되지 않았다. 이 파일이 그 공백을 메운다 — task-015 이전의
 * 하드코딩 상태(`href="/api/auth/google"` 고정)로 되돌리면 아래 전파 테스트들이 즉시 깨진다.
 *
 * 보안 관점의 핵심 불변식: 이 anchor의 target은 **항상** 동일 출처 `/api/auth/google`이며,
 * `callbackUrl`이 무엇이든 href가 외부 출처로 나가지 않는다. 최종 권한은 여전히 서버
 * (`/api/auth/google`이 다시 `sanitizeNextPath`를 적용)에 있다 — 화면은 defense in depth.
 *
 * `useSearchParams` mock은 `global`을 경유해 테스트마다 쿼리를 갈아끼운다(vault 테스트의
 * `__QA_TMP_VAULT_ROOT__` 패턴과 동일 — jest.mock 팩토리 호이스팅 순서에 영향받지 않는다).
 */
import { render, screen } from '@testing-library/react'
import '@testing-library/jest-dom'

jest.mock('next/navigation', () => ({
  useSearchParams: () =>
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    new URLSearchParams((global as any).__LOGIN_TEST_QUERY__ ?? ''),
}))

import LoginPage from '../page'

const GOOGLE_AUTH_PATH = '/api/auth/google'

function renderWithQuery(query: string) {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  ;(global as any).__LOGIN_TEST_QUERY__ = query
  render(<LoginPage />)
  return screen.getByRole('link', { name: 'Google로 계속하기' })
}

describe('LoginPage — Google 링크 딥링크 전파(IMP-007)', () => {
  afterEach(() => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    delete (global as any).__LOGIN_TEST_QUERY__
  })

  test('callbackUrl이 없으면 쿼리 없는 기본 링크를 렌더한다', () => {
    expect(renderWithQuery('')).toHaveAttribute('href', GOOGLE_AUTH_PATH)
  })

  test('callbackUrl이 실제로 href에 전파된다(하드코딩 회귀 방지)', () => {
    const link = renderWithQuery('callbackUrl=%2Frecordings%2Frec-1')
    expect(link).toHaveAttribute('href', `${GOOGLE_AUTH_PATH}?callbackUrl=%2Frecordings%2Frec-1`)
  })

  test('딥링크의 쿼리스트링·해시까지 보존해 전파한다', () => {
    const link = renderWithQuery(`callbackUrl=${encodeURIComponent('/recordings/rec-1?tab=analysis#t-42')}`)
    expect(link).toHaveAttribute(
      'href',
      `${GOOGLE_AUTH_PATH}?callbackUrl=${encodeURIComponent('/recordings/rec-1?tab=analysis#t-42')}`,
    )
  })

  test('기본 착지 경로와 같은 값이면 불필요한 쿼리를 붙이지 않는다', () => {
    // 서버 기본값과 결과가 동일하므로 링크를 단순하게 유지한다.
    expect(renderWithQuery('callbackUrl=%2Frecordings%2Fupload')).toHaveAttribute('href', GOOGLE_AUTH_PATH)
  })

  describe('악의적 callbackUrl 차단 — href는 항상 동일 출처 /api/auth/google', () => {
    const MALICIOUS: Array<[string, string]> = [
      ['절대 URL(외부 출처)', 'https://evil.example/steal'],
      ['프로토콜 상대 URL', '//evil.example/steal'],
      ['백슬래시 우회', '\\\\evil.example/steal'],
      ['javascript: 스킴', 'javascript:alert(1)'],
      ['data: 스킴', 'data:text/html,<script>alert(1)</script>'],
      ['개행 삽입(헤더 인젝션 시도)', '/recordings\r\nSet-Cookie: a=b'],
      ['NUL 문자', '/recordings\0/evil'],
      ['빈 문자열', ''],
      // REV-015 H1 — 경로 traversal이 pathname을 '//host'로 정규화시키는 클래스.
      // 수정 전에는 href가 '/api/auth/google?callbackUrl=%2F%2Fevil.example'로 나갔다.
      ['traversal → 프로토콜 상대 URL', '/..//evil.example'],
      ['traversal → 슬래시 3개', '/..///evil.example'],
      ['traversal → 중간 세그먼트 소거', '/a/../..//evil.example'],
      ['traversal + 백슬래시 변형', '/../\\evil.example'],
    ]

    test.each(MALICIOUS)('%s → 기본 링크로 대체된다', (_label, raw) => {
      const link = renderWithQuery(`callbackUrl=${encodeURIComponent(raw)}`)
      expect(link).toHaveAttribute('href', GOOGLE_AUTH_PATH)
    })

    test('어떤 입력이든 href는 /api/auth/google로 시작한다(외부 출처로 나갈 수 없다)', () => {
      for (const [, raw] of MALICIOUS) {
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        ;(global as any).__LOGIN_TEST_QUERY__ = `callbackUrl=${encodeURIComponent(raw)}`
        const { unmount } = render(<LoginPage />)
        const href = screen.getByRole('link', { name: 'Google로 계속하기' }).getAttribute('href') ?? ''
        expect(href.startsWith(GOOGLE_AUTH_PATH)).toBe(true)
        unmount()
      }
    })
  })

  test('`/`로 시작하지 않는 상대 경로는 거부가 아니라 루트 기준으로 정규화된다(여전히 동일 출처)', () => {
    // sanitizeNextPath는 sentinel origin 기준 URL 파싱이라 'recordings/rec-1'이
    // '/recordings/rec-1'로 해석된다 — 외부로 나갈 수 없으므로 차단 대상이 아니다.
    // 이 동작을 명시적으로 고정해 두어야 향후 "왜 막지 않지?"라는 오판을 막을 수 있다.
    const link = renderWithQuery('callbackUrl=recordings%2Frec-1')
    expect(link).toHaveAttribute('href', `${GOOGLE_AUTH_PATH}?callbackUrl=%2Frecordings%2Frec-1`)
  })

  describe('인증 플로우 경로는 로그인 루프가 되므로 전파하지 않는다', () => {
    test.each(['/login', '/invite', '/api/auth/google', '/api/auth/callback/google'])('%s → 기본 링크', (path) => {
      expect(renderWithQuery(`callbackUrl=${encodeURIComponent(path)}`)).toHaveAttribute('href', GOOGLE_AUTH_PATH)
    })
  })

  test('oauth_error 배너와 callbackUrl 전파가 동시에 동작한다(Suspense 경계 통합 회귀)', () => {
    const link = renderWithQuery('oauth_error=cancelled&callbackUrl=%2Fknowledge%2Fk1')

    expect(screen.getByRole('alert')).toHaveTextContent('Google 로그인을 취소했습니다.')
    expect(link).toHaveAttribute('href', `${GOOGLE_AUTH_PATH}?callbackUrl=%2Fknowledge%2Fk1`)
  })

  test('알 수 없는 oauth_error 코드는 일반 실패 문구로 대체된다', () => {
    renderWithQuery('oauth_error=서버가없는코드')

    expect(screen.getByRole('alert')).toHaveTextContent('로그인에 실패했습니다. 다시 시도해 주세요.')
  })

  test('오류 쿼리가 없으면 배너를 렌더하지 않는다', () => {
    renderWithQuery('callbackUrl=%2Fknowledge%2Fk1')

    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
  })
})
