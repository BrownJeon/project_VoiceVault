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
import { buildGoogleAuthHref, GOOGLE_AUTH_PATH } from '@/lib/auth/oauth/next-path'

const ERROR_MESSAGES: Record<string, string> = {
  cancelled: 'Google 로그인을 취소했습니다.',
  email_unverified: '이 Google 계정의 이메일이 확인되지 않았습니다.',
  invalid_state: '로그인 요청이 만료되었거나 유효하지 않습니다. 다시 시도해 주세요.',
  not_configured: '서버에 Google 로그인이 아직 설정되지 않았습니다.',
  failed: '로그인에 실패했습니다. 다시 시도해 주세요.',
}

function GoogleLink({ href }: { href: string }) {
  return (
    <a
      href={href}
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

/**
 * `useSearchParams`는 Suspense 경계 안에서만 쓸 수 있다(정적 렌더 요구사항). 오류 배너와
 * Google 링크가 모두 쿼리를 읽으므로 한 컴포넌트로 합쳐 경계를 하나만 둔다. fallback은
 * 쿼리 없는 기본 링크라 스트리밍 중에도 버튼이 사라지지 않는다.
 */
function LoginBody() {
  const params = useSearchParams()
  const code = params.get('oauth_error')
  const message = code ? (ERROR_MESSAGES[code] ?? ERROR_MESSAGES.failed) : null

  return (
    <>
      {message && (
        <div role="alert" className="w-full rounded-md border border-red-200 dark:border-red-800 bg-red-50 dark:bg-red-950 px-4 py-3 text-sm text-red-700 dark:text-red-300">
          {message}
        </div>
      )}
      <GoogleLink href={buildGoogleAuthHref(params.get('callbackUrl'))} />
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

        <Suspense fallback={<GoogleLink href={GOOGLE_AUTH_PATH} />}>
          <LoginBody />
        </Suspense>

        <p className="text-center text-xs text-fg-subtle">
          초대받은 사용자만 신규 가입할 수 있습니다. 처음 로그인하면 초대코드를 입력하는 화면으로 이동합니다.
        </p>
      </div>
    </main>
  )
}
