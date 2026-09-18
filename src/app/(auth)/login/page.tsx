'use client'

/**
 * /login — Google 로그인 진입 화면.
 * `GOOGLE_CLIENT_ID`/`GOOGLE_CLIENT_SECRET`/`OAUTH_CALLBACK_BASE`가 비어 있어도 화면
 * 자체는 뜬다(완료 기준: "UI가 뜨고 가입 차단 로직이 코드상 존재하는지가 중요") — 버튼을
 * 눌렀을 때 서버가 503을 돌려줄 뿐이다.
 *
 * task-015 IMP-007 — Google 링크가 `/api/auth/google`로 하드코딩돼 있어, middleware가
 * 미인증 접근을 `/login?callbackUrl=<원래경로>`로 보내도 그 값이 OAuth 시작 라우트까지
 * 이어지지 않았다(= 딥링크 보존이 죽은 코드). 이제 `buildGoogleAuthHref()`로 전파한다.
 * 값 검증은 그 함수가 `sanitizeNextPath`를 그대로 쓰고, 최종 권한은 서버
 * (`/api/auth/google` → `createOAuthState`)에 남는다 — `next-path.ts` 주석 참고.
 */
import { Suspense } from 'react'
import { useSearchParams } from 'next/navigation'
import GoogleLoginButton from './GoogleLoginButton'
import AppDeepLink from './AppDeepLink'

const ERROR_MESSAGES: Record<string, string> = {
  cancelled: 'Google 로그인을 취소했습니다.',
  email_unverified: '이 Google 계정의 이메일이 확인되지 않았습니다.',
  invalid_state: '로그인 요청이 만료되었거나 유효하지 않습니다. 다시 시도해 주세요.',
  not_configured: '서버에 Google 로그인이 아직 설정되지 않았습니다.',
  app_code_invalid: '앱 로그인 정보가 만료되었습니다. 다시 시도해 주세요.',
  failed: '로그인에 실패했습니다. 다시 시도해 주세요.',
}

/**
 * `useSearchParams`는 Suspense 경계 안에서만 쓸 수 있다(정적 렌더 요구사항). 오류 배너와
 * Google 링크가 모두 쿼리를 읽으므로 한 컴포넌트로 합쳐 경계를 하나만 둔다. fallback은
 * 쿼리 없는 기본 링크라 스트리밍 중에도 버튼이 사라지지 않는다.
 */
function LoginBody() {
  const params = useSearchParams()
  const code = params.get('oauth_error')
  const message = code ? (ERROR_MESSAGES[code] ?? ERROR_MESSAGES.failed) : null
  const callbackUrl = params.get('callbackUrl')

  return (
    <>
      {message && (
        <div role="alert" className="w-full rounded-md border border-red-200 dark:border-red-800 bg-red-50 dark:bg-red-950 px-4 py-3 text-sm text-red-700 dark:text-red-300">
          {message}
        </div>
      )}
      {/* task-039 — 앱에서 Custom Tab 로그인을 마치고 돌아오는 딥링크 수신부. 웹에서는
          Capacitor 브리지가 없어 아무 동작도 하지 않는다(그리는 것도 없다). */}
      <AppDeepLink callbackUrl={callbackUrl} />
      <GoogleLoginButton callbackUrl={callbackUrl} />
    </>
  )
}

export default function LoginPage() {
  return (
    <main className="flex flex-1 flex-col items-center justify-center gap-6 px-4">
      <div className="flex w-full max-w-sm flex-col items-center gap-6 rounded-xl border border-border bg-surface p-6 shadow-sm sm:p-8">
        <div className="flex flex-col items-center gap-1 text-center">
          <h1 className="text-xl font-semibold tracking-tight">VoiceVault</h1>
          <p className="text-sm text-fg-subtle">녹음 전사 · 템플릿 AI 분석 · 지식저장소</p>
        </div>

        <Suspense fallback={<GoogleLoginButton callbackUrl={null} />}>
          <LoginBody />
        </Suspense>

        <p className="text-center text-xs text-fg-subtle">
          초대받은 사용자만 신규 가입할 수 있습니다. 처음 로그인하면 초대코드를 입력하는 화면으로 이동합니다.
        </p>
      </div>
    </main>
  )
}
