import { redirect } from 'next/navigation'
import { auth } from '@/lib/auth'
import { DEFAULT_NEXT_PATH } from '@/lib/auth/oauth/next-path'

/**
 * 루트 페이지.
 *
 * ── 앱 로그인 유지가 안 되던 진짜 원인(2026-09-20) ──────────────────────────
 * 이 파일이 Phase 0 이후 계속 "항상 `/login`으로 보낸다"는 임시 코드로 남아 있었다
 * (아래 옛 주석: "Phase 1 이후 세션을 확인해 분기한다"). Phase 1~10이 전부 끝난 지금까지
 * 그 TODO가 방치돼 있었고, `/login` 페이지도 세션 여부와 무관하게 항상 로그인 폼을
 * 그렸다 — 즉 **세션 쿠키가 완벽하게 살아있어도 `/`에 도착하면 무조건 로그인 화면이 떴다.**
 *
 * 웹 브라우저 사용자는 로그인 후 안쪽 페이지(`/recordings/...`)에 머물러서 이 버그를 거의
 * 안 만난다. 하지만 안드로이드 앱(`capacitor.config.ts`의 `server.url`)은 **이 빈 루트가
 * 앱을 켤 때마다 매번 로드하는 첫 화면**이라 100% 재현됐다 — WebView 쿠키 저장 문제가
 * 아니라 순수 서버 쪽 리다이렉트 로직 버그였다. 이전 라운드의 `CookieManager.flush()`
 * 수정(네이티브)은 무해하지만 이 증상의 원인이 아니었다.
 *
 * `/api/auth/app-exchange`(OAuth 로그인 완료 경로)의 기본 착지점과 같은 상수를 쓴다 —
 * 로그인 직후 착지와 "이미 로그인된 채 루트로 들어옴" 착지가 서로 다른 곳이면 안 된다.
 */
export default async function RootPage() {
  const session = await auth()
  redirect(session ? DEFAULT_NEXT_PATH : '/login')
}
