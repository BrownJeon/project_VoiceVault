/**
 * `(main)` 라우트 그룹 공유 레이아웃 — task-013 긴급 수정.
 *
 * 이전까지 `src/app/(main)/` 전체에 레이아웃이 아예 없어서 recordings/templates/notebooks/
 * collections/knowledge/search/ask/admin이 서로 연결 없이 독립된 URL로만 접근 가능했다
 * (task-012 Reviewer/QA가 "목록 페이지 부재"만 비차단 참고사항으로 남겼던 것과 같은 뿌리
 * 원인 — 로그인 후 실제 흐름을 라이브로 타본 적이 없어 지금까지 발견되지 않음).
 *
 * `middleware.ts`가 이미 JWT 유효성만으로 미인증 접근을 `/login`으로 리다이렉트하지만(엣지
 * 런타임이라 role 등 상세 조회 불가 — 그 파일 상단 주석 참고), 여기서 `auth()`를 다시
 * 호출하는 이유는 두 가지: (1) role을 읽어 관리자 메뉴 노출 여부를 정해야 하고, (2) 토큰
 * 발급 후 계정이 삭제된 엣지 케이스(`auth()`가 이미 문서화한 케이스 — `src/lib/auth.ts`
 * 참고)에서 middleware는 통과시키지만 `auth()`는 null을 반환하므로 이중 방어가 된다.
 */
import { redirect } from 'next/navigation'
import { auth } from '@/lib/auth'
import MainNav from '@/components/nav/MainNav.client'
import KeyboardInset from '@/components/nav/KeyboardInset.client'

export default async function MainLayout({ children }: { children: React.ReactNode }) {
  const session = await auth()
  if (!session) redirect('/login')

  return (
    <>
      {/* 앱(WebView)에서 키보드가 입력창을 가리는 것을 막는다 — 렌더 출력은 없다.
          (main) 전체에 두는 이유는 업로드 제목뿐 아니라 Ask·검색·태그·부가정보 등
          입력창이 있는 화면이 전부 같은 조건이기 때문이다. */}
      <KeyboardInset />
      <MainNav email={session.user.email} isOwner={session.user.role === 'OWNER'} />
      {children}
    </>
  )
}
