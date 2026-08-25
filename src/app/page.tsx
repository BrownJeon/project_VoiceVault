import { redirect } from 'next/navigation'

/**
 * 루트 페이지 — Phase 0 시점엔 대시보드(노트북/녹음 목록)가 아직 없으므로 항상 로그인
 * 화면으로 보낸다. Phase 1 이후 대시보드가 생기면 `auth()`로 세션을 확인해 분기한다.
 */
export default function RootPage() {
  redirect('/login')
}
