# VoiceVault UI/UX 개선 (1차 검토 8건) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.
>
> **VoiceVault 프로젝트 규약**: 이 프로젝트는 `CLAUDE.md`에 명시된 5인 에이전트 팀(leader/developer/analyst/reviewer/qa)과 Agent Vault 이력 관리 규약을 쓴다. 이 문서는 그 팀이 소집되기 **전에** 사용자와 함께 작성한 "작업절차서"다. 팀을 소집해 실행할 때는 Leader가 이 문서를 근거로 `agent-vault/10-Flow/tasks/`에 task 이력서를 만들고, 각 Task를 Developer에게 배정한 뒤 Developer → Reviewer → QA 검증 순환(`CLAUDE.md` "검증 순환 워크플로우" 절)을 그대로 따른다.

**Goal:** 1차 검토에서 도출된 8가지 개선사항(프로필 화면, 모바일 반응형, 색상 대비, 카드 클릭 영역, 목록 복귀 버튼, 템플릿 분석/전사 진행률 표시, 상세화면 항목 순서)을 구현한다.

**Architecture:** 기존 Next.js 16 App Router 구조·Tailwind v4 클래스 관례·클라이언트 컴포넌트 fetch-on-mount 패턴을 그대로 따른다. 새 디자인 시스템이나 상태관리 라이브러리를 들여오지 않는다. 스키마 변경은 최소 2건(User.dataStorage, Analysis.stage)이며 둘 다 `@default` 값이 있어 무중단으로 반영된다(`prisma db push`, 이 프로젝트는 formal migration 파일을 쓰지 않는다).

**Tech Stack:** Next.js 16(App Router) + TypeScript + Tailwind v4 + Prisma 6(MariaDB) + Jest 30/@testing-library/react.

**Spec:** 별도 스펙 문서 없음 — 사용자가 1차 검토에서 정리한 8개 항목(아래 "원 항목 매핑" 표)과, 이 계획을 준비하며 2026-08-28에 진행한 코드베이스 조사·3건의 범위 확인 질문(AskUserQuestion) 답변이 이 계획의 근거다.

## 원 항목 → Task 매핑

작업 순서는 원 항목 번호가 아니라 **위험도·의존관계가 낮은 것부터** 재배열했다(빠른 성공 경험 확보 + Task 1의 색상 수정이 이후 신규 화면에도 자동 적용되도록 먼저 진행). 팀 소집 후에도 이 순서 그대로 진행할 것을 권장한다.

| Task | 내용 | 원 항목 |
|------|------|---------|
| 1 | 색상 대비 근본 수정(강제 다크모드 대응 + 저대비 텍스트) | 3 |
| 2 | 목록 카드 전체 클릭 가능하게 변경 | 4 |
| 3 | 등록 화면 "목록으로" 공통 버튼 | 5 |
| 4 | 녹음 상세화면 섹션 순서 변경 | 8 |
| 5 | 전사 진행 단계 라벨 표시 | 7 |
| 6 | 템플릿 분석 실시간 진행 단계 신호 | 6 |
| 7 | 계정 프로필 화면 신설 | 1 |
| 8 | 모바일 내비게이션(햄버거 메뉴) | 2 |
| 9 | 목록/상세 페이지 반응형 레이아웃 | 2 |
| 10 | 전사 뷰어 좁은 화면 대응 + 나머지 페이지 반응형 점검 | 2 |

## 범위 확인 결과 (사용자 답변, 2026-08-28)

- **Task 7 데이터 저장 위치**: 설정값(선호도)만 저장한다. 실제 로컬(디바이스) 저장 로직은 이번 범위 밖 — 별도 과제.
- **Task 7 결제**: 포트원 실 연동은 이번 범위 밖. 이미 구현된 토큰 잔액(`getTokenBalance`)·구독 상태(`resolveEffectiveState`) 조회 로직을 화면에 노출하는 것까지만 한다.
- **Task 6 진행률**: 경과시간 기반 가짜 %가 아니라, 서버가 실제로 아는 단계(LLM 1차 호출/재시도/저장)를 `Analysis.stage` 컬럼에 기록해 그대로 보여준다.
- **Task 1 원인**: 앱 자체는 항상 밝은 배경(`layout.tsx`가 `bg-neutral-50 text-neutral-900`을 강제)이고 `globals.css`의 다크모드 CSS는 죽은 코드다. 사용자가 본 "검은 배경"은 **Android Chrome의 "웹사이트 다크 테마 강제 적용"(forced dark)** 때문임을 직접 확인했다(그 옵션을 끄면 정상적으로 밝게 보임). 따라서 진짜 다크모드를 새로 만드는 게 아니라, 브라우저의 강제 다크 반전을 막는 것이 근본 수정이다.

## Global Constraints

- **소스 편집 위치**: NFS의 `VoiceVault/src`, `VoiceVault/prisma`가 유일한 편집 대상(source of truth)이다. `~/.node-local/voicevault/`는 실행 전용 미러이므로 절대 거기서 편집하지 않는다.
- **실행**: `npm run dev` / `npm run build` / `npm run start`는 스크립트 자체가 `scripts/sync-local.sh`로 동기화 후 `~/.node-local/voicevault`에서 실행한다 — 수동 조작 불필요.
- **테스트/린트/타입체크**: `npm test`, `npm run lint`, `npm run typecheck`는 NFS 루트(`VoiceVault/`)에서 직접 실행한다(동기화 불필요, `package.json`에 그렇게 정의돼 있다). 개별 테스트 파일만 돌리려면 `node ./node_modules/jest/bin/jest.js <path>`.
- **Prisma 스키마 변경 후**: `npx prisma generate`(NFS 루트에서 직접 가능) → `npm run db:push`(NAS MariaDB `voicevault` DB에 반영). 이 프로젝트는 `prisma migrate`를 쓰지 않는다(ACTIVE.md 실측 관례 그대로).
- **UI 텍스트**: 전부 한국어. 기존 Tailwind 클래스 관례(`text-neutral-*`, `bg-neutral-*`, `rounded-md`, `text-sm`/`text-xs`, 버튼은 `bg-neutral-900 text-white`(주 버튼) / `border border-neutral-300 text-neutral-700`(보조 버튼))를 그대로 따른다. 새 컴포넌트 라이브러리·CSS 프레임워크 도입 금지.
- **커밋**: Task 단위로 커밋한다. 커밋 메시지는 한글로, 무엇을 왜 바꿨는지 한 줄 요약.

---

## Task 1: 색상 대비 근본 수정 (원 항목 3)

브라우저의 강제 다크모드 반전을 막는 것이 핵심 수정이고, 입력요소 배경/글자색 명시와 저대비 텍스트 조정은 방어적 보강이다.

**Files:**
- Modify: `src/app/layout.tsx`
- Modify: `src/app/globals.css`
- Modify: 9개 파일의 `text-neutral-400` 14곳(아래 sed로 일괄 처리)

**Interfaces:** 없음(순수 UI/CSS 변경, 새 함수·타입 없음)

- [ ] **Step 1: 브라우저 강제 다크모드 반전을 막는 `color-scheme` 메타 추가**

`src/app/layout.tsx`를 읽고 `Metadata` import 옆에 `Viewport`를 추가하고, 기존 `metadata` export 아래에 `viewport` export를 추가한다:

```tsx
import type { Metadata, Viewport } from "next";
import { Geist, Geist_Mono } from "next/font/google";
import "./globals.css";

const geistSans = Geist({
  variable: "--font-geist-sans",
  subsets: ["latin"],
});

const geistMono = Geist_Mono({
  variable: "--font-geist-mono",
  subsets: ["latin"],
});

export const metadata: Metadata = {
  title: "VoiceVault",
  description: "녹음 전사 · 템플릿 AI 분석 · 지식저장소",
};

// Android Chrome 등의 "웹사이트 다크 테마 강제 적용" 기능은 color-scheme을 선언하지 않은
// 페이지를 자동으로 반전시킨다 — 이 앱은 아직 다크모드를 자체 구현하지 않았으므로(globals.css의
// 다크모드 블록은 실제로 쓰이지 않는 죽은 코드) light만 지원한다고 명시해 그 반전을 막는다.
// 특히 <input>/<textarea> 같은 네이티브 폼 컨트롤은 반전이 불완전하게 적용되어 흰 배경에
// 저대비 글자가 남는 증상이 있었다(2026-08-28 실기기로 확인).
export const viewport: Viewport = {
  colorScheme: "light",
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html
      lang="ko"
      className={`${geistSans.variable} ${geistMono.variable} h-full antialiased`}
    >
      <body className="min-h-full flex flex-col bg-neutral-50 text-neutral-900">{children}</body>
    </html>
  );
}
```

- [ ] **Step 2: `globals.css`의 죽은 다크모드 블록 제거 + 모든 입력요소에 명시적 배경/글자색 부여**

`src/app/globals.css` 전체를 다음으로 교체한다(다크모드 미디어쿼리는 `body`가 실제로 그 변수를 안 쓰므로 삭제 — 지금 두면 "다크모드가 이미 지원된다"는 오해를 남긴다. 대신 모든 `<input>`/`<textarea>`/`<select>`에 배경·글자색을 명시해, 어떤 컨텍스트에서 렌더링되든(강제 다크 재발·다른 브라우저 등) 회색 텍스트가 흰 배경에 묻히는 문제가 재발하지 않게 한다):

```css
@import "tailwindcss";

:root {
  --background: #ffffff;
  --foreground: #171717;
}

@theme inline {
  --color-background: var(--background);
  --color-foreground: var(--foreground);
  --font-sans: var(--font-geist-sans);
  --font-mono: var(--font-geist-mono);
}

body {
  background: var(--background);
  color: var(--foreground);
  font-family: Arial, Helvetica, sans-serif;
}

/* input/textarea/select는 프로젝트 전체에서 배경·글자색을 각자 지정하지 않고 브라우저
   기본값에 의존해 왔다 — Step 1의 color-scheme 선언으로 강제 다크 반전은 막히지만,
   방어적으로 여기서 한 번 더 명시해 둔다(Tailwind base 레이어에 둬서 개별 요소가
   bg-*/text-* 유틸리티 클래스로 얼마든지 다시 덮어쓸 수 있게 한다). */
@layer base {
  input,
  textarea,
  select {
    background-color: var(--color-white);
    color: var(--color-neutral-900);
  }
}
```

- [ ] **Step 3: 저대비(`text-neutral-400`) 텍스트를 한 단계 진하게 일괄 조정**

`text-neutral-400`(흰 배경 대비 약 2.9:1, WCAG AA 미달)이 상태 안내문·빈 상태 문구 등 사용자에게 중요한 텍스트에 14곳 쓰이고 있다. `text-neutral-500`(약 4.6:1)로 일괄 상향한다. 다음 명령을 VoiceVault 루트에서 실행:

```bash
cd /home/brownjeon/NFS/homes/brownjeon/project/VoiceVault
grep -rl 'text-neutral-400' src --include="*.tsx" | grep -v __tests__ | xargs sed -i 's/text-neutral-400/text-neutral-500/g'
```

영향받는 파일(참고용, 명령이 전부 처리한다): `src/app/(auth)/login/page.tsx:79`, `src/app/(auth)/invite/page.tsx:109,149`, `src/app/(main)/admin/keys/page.tsx:224,229`, `src/components/recording/TagPanel.tsx:238,295`(같은 줄의 `text-neutral-300`은 "이미 선택됨" 상태의 의도적 저대비 표시라 영향받지 않음), `src/components/recording/TranscriptEditor.tsx:162`, `src/components/recording/AnalysisResultPanel.tsx:264`, `src/components/analysis/MindMapPanel.tsx:80`, `src/components/analysis/ShareDialog.tsx:196,226,229,301,309`.

- [ ] **Step 4: 수동 확인**

```bash
npm run dev
```
브라우저(데스크톱이어도 무방 — Step 1의 수정은 브라우저 설정과 무관하게 항상 밝은 배경으로 렌더링되는지가 핵심)에서 `http://localhost:3008/recordings/upload`, `/templates/new`, `/notebooks`(새 노트북 폼 열기)에 접속해 모든 입력창이 흰 배경에 짙은 글자로 보이는지 확인한다. 가능하면 사용자의 실제 휴대폰에서 "웹사이트 다크 테마 강제 적용"을 다시 켠 상태로 동일 화면을 열어, 더 이상 반전되지 않고 항상 밝게 렌더링되는지 확인한다(Step 1이 정확히 이 재발을 막기 위한 수정).

- [ ] **Step 5: 커밋**

```bash
cd /home/brownjeon/NFS/homes/brownjeon/project/VoiceVault
git add src/app/layout.tsx src/app/globals.css src/app/\(auth\)/login/page.tsx "src/app/(auth)/invite/page.tsx" "src/app/(main)/admin/keys/page.tsx" src/components/recording/TagPanel.tsx src/components/recording/TranscriptEditor.tsx src/components/recording/AnalysisResultPanel.tsx src/components/analysis/MindMapPanel.tsx src/components/analysis/ShareDialog.tsx
git commit -m "색상 대비 개선: 브라우저 강제다크 반전 차단(color-scheme) + 입력요소 배경/글자색 명시 + 저대비 텍스트 상향"
```

---

## Task 2: 목록 카드 전체 클릭 가능하게 변경 (원 항목 4)

**Files:**
- Modify: `src/app/(main)/recordings/page.tsx`
- Modify: `src/app/(main)/templates/page.tsx`
- Modify: `src/app/(main)/notebooks/page.tsx`

**Interfaces:** 없음(마크업 변경만)

카드(`<li>`)에 `relative`를 주고, 제목 `<Link>`에 `absolute inset-0`을 씌우는 stretched-link 패턴을 쓴다 — 삭제 버튼처럼 카드 안에 별도 클릭 대상이 있으면 그 버튼에 `relative z-10`을 줘서 위로 올린다.

- [ ] **Step 1: `recordings/page.tsx` — 카드 전체 클릭 + 삭제 버튼은 별도 클릭 유지**

`src/app/(main)/recordings/page.tsx:122-143`을 다음으로 교체:

```tsx
              <li key={r.id} className="relative rounded-lg border border-neutral-200 bg-white p-4 hover:bg-neutral-50">
                <div className="flex items-start justify-between gap-3">
                  <Link href={`/recordings/${r.id}`} className="font-medium text-neutral-900 hover:underline">
                    <span className="absolute inset-0" aria-hidden="true" />
                    {r.title}
                  </Link>
                  <div className="relative z-10 flex shrink-0 items-center gap-2">
                    <span
                      className={`rounded-full px-2 py-0.5 text-xs ${STATUS_STYLE[r.status] ?? 'bg-neutral-100 text-neutral-600'}`}
                    >
                      {STATUS_LABEL[r.status] ?? r.status}
                    </span>
                    <button
                      type="button"
                      aria-label={`${r.title} 삭제`}
                      disabled={deletingId === r.id}
                      onClick={() => void remove(r)}
                      className="rounded-md border border-red-200 px-2 py-1 text-xs text-red-600 disabled:opacity-50"
                    >
                      {deletingId === r.id ? '삭제 중…' : '삭제'}
                    </button>
                  </div>
                </div>
```
(이 뒤 `<div className="mt-1 flex flex-wrap ...">`부터는 원본 그대로 유지)

- [ ] **Step 2: `templates/page.tsx` — 카드 전체 클릭**

`src/app/(main)/templates/page.tsx:67-76`을 다음으로 교체:

```tsx
            <li key={t.id} className="relative rounded-lg border border-neutral-200 bg-white p-4 hover:bg-neutral-50">
              <div className="flex items-center gap-2">
                <Link href={`/templates/${t.id}`} className="font-medium text-neutral-900 hover:underline">
                  <span className="absolute inset-0" aria-hidden="true" />
                  {t.name}
                </Link>
                <span className="rounded-full bg-neutral-100 px-2 py-0.5 text-xs text-neutral-500">{t.category}</span>
                {t.isSystem && (
                  <span className="rounded-full bg-blue-50 px-2 py-0.5 text-xs text-blue-600">시스템</span>
                )}
              </div>
```
(뒤의 `{t.description && ...}` 줄은 그대로 유지)

- [ ] **Step 3: `notebooks/page.tsx` — 카드 전체 클릭(삭제 버튼이 없어 가장 단순)**

`src/app/(main)/notebooks/page.tsx:155-158`을 다음으로 교체:

```tsx
            <li key={n.id} className="relative rounded-lg border border-neutral-200 bg-white p-4 hover:bg-neutral-50">
              <Link href={`/notebooks/${n.id}`} className="font-medium text-neutral-900 hover:underline">
                <span className="absolute inset-0" aria-hidden="true" />
                {n.name}
              </Link>
```

- [ ] **Step 4: 수동 확인**

`npm run dev` 후 `/recordings`, `/templates`, `/notebooks`에서 카드의 빈 여백(제목 텍스트 바깥)을 클릭해도 상세화면으로 이동하는지, `recordings`의 삭제 버튼은 여전히 삭제만 실행하고 상세로 이동하지 않는지 확인.

- [ ] **Step 5: 커밋**

```bash
git add "src/app/(main)/recordings/page.tsx" "src/app/(main)/templates/page.tsx" "src/app/(main)/notebooks/page.tsx"
git commit -m "목록 카드 전체 클릭 가능하도록 변경(stretched-link 패턴), 삭제 버튼은 별도 클릭 유지"
```

---

## Task 3: 등록 화면 "목록으로" 공통 버튼 (원 항목 5)

`recordings/upload`, `templates/new`, `collections/new`, `knowledge/new`(작성 폼 단계) 4곳에 목록 복귀 링크가 없다. 공용 컴포넌트 하나로 4곳에 동일하게 적용한다.

**Files:**
- Create: `src/components/nav/BackToListLink.tsx`
- Test: `src/components/nav/__tests__/BackToListLink.test.tsx`
- Modify: `src/app/(main)/recordings/upload/page.tsx`
- Modify: `src/app/(main)/templates/new/NewTemplate.client.tsx`
- Modify: `src/app/(main)/collections/new/page.tsx`
- Modify: `src/app/(main)/knowledge/new/page.tsx`

**Interfaces:**
- Produces: `BackToListLink({ href, label }: { href: string; label: string })` — 기본 export.

- [ ] **Step 1: 컴포넌트 테스트 작성**

`src/components/nav/__tests__/BackToListLink.test.tsx` 새로 작성:

```tsx
/** @jest-environment jsdom */
import { render, screen } from '@testing-library/react'
import '@testing-library/jest-dom'
import BackToListLink from '../BackToListLink'

jest.mock('next/link', () => {
  const MockLink = ({ href, children, ...rest }: { href: string; children: React.ReactNode }) => (
    <a href={href} {...rest}>
      {children}
    </a>
  )
  MockLink.displayName = 'MockNextLink'
  return MockLink
})

describe('BackToListLink', () => {
  test('지정한 href·label로 링크를 렌더링한다', () => {
    render(<BackToListLink href="/templates" label="템플릿 목록으로" />)
    expect(screen.getByRole('link', { name: '← 템플릿 목록으로' })).toHaveAttribute('href', '/templates')
  })
})
```

- [ ] **Step 2: 테스트 실행 → 실패 확인**

```bash
cd /home/brownjeon/NFS/homes/brownjeon/project/VoiceVault
node ./node_modules/jest/bin/jest.js src/components/nav/__tests__/BackToListLink.test.tsx
```
예상: `Cannot find module '../BackToListLink'`로 실패.

- [ ] **Step 3: 컴포넌트 구현**

`src/components/nav/BackToListLink.tsx` 새로 작성:

```tsx
import Link from 'next/link'

/** 등록/생성 화면 상단에 두는 목록 복귀 링크. `knowledge/new` 저장 완료 화면의
 *  "목록으로 이동" 스타일(`rounded-md border ...`과 다른, 텍스트 링크형)을 입력 폼
 *  단계에도 동일하게 적용하기 위한 공용 컴포넌트. */
export default function BackToListLink({ href, label }: { href: string; label: string }) {
  return (
    <Link href={href} className="text-sm text-neutral-500 hover:text-neutral-700 hover:underline">
      ← {label}
    </Link>
  )
}
```

- [ ] **Step 4: 테스트 재실행 → 통과 확인**

```bash
node ./node_modules/jest/bin/jest.js src/components/nav/__tests__/BackToListLink.test.tsx
```

- [ ] **Step 5: 4개 등록 화면에 적용**

`src/app/(main)/recordings/upload/page.tsx:50-52`:
```tsx
  return (
    <main className="mx-auto flex w-full max-w-lg flex-1 flex-col gap-6 px-4 py-10">
      <BackToListLink href="/recordings" label="녹음 목록으로" />
      <h1 className="text-xl font-semibold text-neutral-900">녹음 업로드</h1>
```
파일 상단 import 추가: `import BackToListLink from '@/components/nav/BackToListLink'`

`src/app/(main)/templates/new/NewTemplate.client.tsx:106-108`(로딩 중이 아닌 본 렌더 분기):
```tsx
  return (
    <main className="mx-auto flex w-full max-w-2xl flex-1 flex-col gap-6 px-4 py-10">
      <BackToListLink href="/templates" label="템플릿 목록으로" />
      <h1 className="text-xl font-semibold text-neutral-900">새 템플릿</h1>
```
로딩 분기(`97-104`)에도 동일하게 추가:
```tsx
  if (loading) {
    return (
      <main className="mx-auto flex w-full max-w-2xl flex-1 flex-col gap-6 px-4 py-10">
        <BackToListLink href="/templates" label="템플릿 목록으로" />
        <h1 className="text-xl font-semibold text-neutral-900">새 템플릿</h1>
        <p className="text-sm text-neutral-500">불러오는 중…</p>
      </main>
    )
  }
```
파일 상단 import 추가: `import BackToListLink from '@/components/nav/BackToListLink'`

`src/app/(main)/collections/new/page.tsx:46-48`:
```tsx
  return (
    <main className="mx-auto flex w-full max-w-2xl flex-1 flex-col gap-6 px-4 py-10">
      <BackToListLink href="/collections" label="컬렉션 목록으로" />
      <h1 className="text-xl font-semibold text-neutral-900">새 스마트 컬렉션</h1>
```
파일 상단 import 추가: `import BackToListLink from '@/components/nav/BackToListLink'`

`src/app/(main)/knowledge/new/page.tsx:224-226`(입력 폼 렌더 분기 — 저장 완료 분기는 이미 `172-196`에 자체 목록 링크가 있으므로 건드리지 않는다):
```tsx
  return (
    <main className="mx-auto flex w-full max-w-2xl flex-1 flex-col gap-6 px-4 py-10">
      <BackToListLink href="/knowledge" label="지식 목록으로" />
      <h1 className="text-xl font-semibold text-neutral-900">새 지식 추가</h1>
```
파일 상단 import 추가: `import BackToListLink from '@/components/nav/BackToListLink'`

- [ ] **Step 6: 타입체크 + 수동 확인**

```bash
npm run typecheck
npm run dev
```
`/recordings/upload`, `/templates/new`, `/collections/new`, `/knowledge/new` 각각에서 상단 "← ○○ 목록으로" 클릭 시 해당 목록으로 이동하는지 확인.

- [ ] **Step 7: 커밋**

```bash
git add src/components/nav/BackToListLink.tsx src/components/nav/__tests__/BackToListLink.test.tsx \
  "src/app/(main)/recordings/upload/page.tsx" "src/app/(main)/templates/new/NewTemplate.client.tsx" \
  "src/app/(main)/collections/new/page.tsx" "src/app/(main)/knowledge/new/page.tsx"
git commit -m "등록 화면 4곳에 공용 '목록으로' 복귀 링크 추가"
```

---

## Task 4: 녹음 상세화면 섹션 순서 변경 (원 항목 8)

**Files:**
- Modify: `src/app/(main)/recordings/[id]/RecordingDetail.client.tsx`

**Interfaces:** 없음(렌더 순서만 변경, 로직 변경 없음)

현재 순서: 태그(200) → 전사 결과(204) → 배경정보(218) → 템플릿 분석(227). "템플릿 분석" 섹션을 `isTranscribed` 블록 안에서 맨 앞으로 옮겨 태그 바로 다음, 전사 결과 앞에 오도록 한다.

- [ ] **Step 1: JSX 블록 순서 재배치**

`src/app/(main)/recordings/[id]/RecordingDetail.client.tsx:202-235`을 다음으로 교체(내용은 동일하고 `AnalysisResultPanel`이 `TranscriptEditor`보다 먼저 오도록 순서만 바뀜):

```tsx
      {isTranscribed && data.transcript && (
        <>
          <AnalysisResultPanel
            recordingId={data.id}
            analyses={data.analyses}
            mindMaps={data.mindMaps}
            transcriptContentVersion={data.transcript.contentVersion}
            onAnalysisChanged={() => setReloadKey((k) => k + 1)}
          />

          <section className="rounded-lg border border-neutral-200 bg-white p-5">
            <h2 className="mb-3 text-sm font-semibold text-neutral-900">전사 결과</h2>
            {/* task-015 IMP-002 — 읽기 전용 뷰어 대신 인라인 편집 변형을 쓴다(공유·export 등
                읽기 전용 경로는 계속 `TranscriptViewer`를 쓴다). 저장 성공 시 상세를 재조회해
                분석 stale 배지를 갱신한다. */}
            <TranscriptEditor
              recordingId={data.id}
              segments={data.transcript.segments}
              speakers={data.speakers}
              analyzing={data.status === 'ANALYZING'}
              onSaved={() => setReloadKey((k) => k + 1)}
            />
          </section>

          <ContextForm
            recordingId={data.id}
            initialTopic={data.topic}
            initialPurpose={data.purpose}
            initialIssues={data.issues}
            speakers={data.speakers.map((s) => ({ id: s.id, label: s.label, displayName: s.displayName }))}
            onSaved={() => setReloadKey((k) => k + 1)}
          />
        </>
      )}
```

- [ ] **Step 2: 수동 확인**

`npm run dev` 후 전사·분석이 완료된 녹음 상세화면을 열어 순서가 "태그 → 템플릿 분석 → 전사 결과 → 배경정보"인지 확인.

- [ ] **Step 3: 커밋**

```bash
git add "src/app/(main)/recordings/[id]/RecordingDetail.client.tsx"
git commit -m "녹음 상세화면: 템플릿 분석 섹션을 태그와 전사 결과 사이로 이동"
```

---

## Task 5: 전사 진행 단계 라벨 표시 (원 항목 7)

전사는 이미 `Transcript.progressPct`(0→5→75%까지 청크별→90→100)로 실측 퍼센트 바가 구현돼 있다. 여기 없는 것은 "지금 무슨 단계인지"를 말해주는 라벨뿐이다 — 서버 변경 없이 이미 있는 `progressPct` 구간으로 클라이언트에서 라벨을 도출한다(`src/lib/whisper/pipeline.ts`의 실제 갱신 지점: 5%=정규화+분할 완료, 5~80%=청크별 STT, 80%(diarize 호출 시작)~90%(diarize 완료)=화자분리, 90~100%=결과 저장).

**Files:**
- Modify: `src/app/(main)/recordings/[id]/RecordingDetail.client.tsx`

**Interfaces:** 없음

- [ ] **Step 1: 단계 라벨 도출 함수 추가**

`src/app/(main)/recordings/[id]/RecordingDetail.client.tsx`의 `STATUS_LABEL` 상수 아래에 추가:

```tsx
/** `lib/whisper/pipeline.ts`의 실제 진행률 갱신 지점(5/80/90/100%)에 맞춘 단계 설명 —
 *  서버가 별도로 단계 값을 내려주지 않으므로 progressPct 구간으로 클라이언트에서 도출한다. */
function transcribeStageLabel(pct: number): string {
  if (pct < 5) return '오디오 정규화 중'
  if (pct < 80) return '음성 인식(STT) 진행 중'
  if (pct < 90) return '화자 분리 중'
  return '결과 저장 중'
}
```

- [ ] **Step 2: 진행률 바 아래 단계 라벨 표시**

`RecordingDetail.client.tsx:179-189`를 다음으로 교체:

```tsx
      {inProgress && (
        <div className="flex flex-col gap-2 rounded-lg border border-neutral-200 bg-white p-5">
          <div className="h-2 w-full overflow-hidden rounded-full bg-neutral-100">
            <div
              className="h-full rounded-full bg-neutral-900 transition-all"
              style={{ width: `${Math.min(100, Math.max(0, progressPct))}%` }}
            />
          </div>
          <div className="flex items-center justify-between text-xs text-neutral-500">
            <span>{transcribeStageLabel(progressPct)}</span>
            <span>{progressPct}%</span>
          </div>
        </div>
      )}
```

- [ ] **Step 3: 수동 확인**

`npm run dev` 후 새 녹음을 업로드해 상세화면에서 진행률 바 아래 라벨이 "오디오 정규화 중 → 음성 인식(STT) 진행 중 → 화자 분리 중 → 결과 저장 중" 순서로 바뀌는지 확인(3초 폴링이므로 라벨 전환 확인에는 실제 업로드가 필요).

- [ ] **Step 4: 커밋**

```bash
git add "src/app/(main)/recordings/[id]/RecordingDetail.client.tsx"
git commit -m "전사 진행률 바에 현재 단계 라벨(정규화/STT/화자분리/저장) 추가"
```

---

## Task 6: 템플릿 분석 실시간 진행 단계 신호 (원 항목 6)

분석은 단일 LLM 호출이라 서버가 %를 모른다. 대신 실제로 서버가 아는 3단계(1차 LLM 호출 중 / 스키마 위반으로 재시도 중 / 결과 저장 중)를 `Analysis.stage` 컬럼에 기록하고 그대로 보여준다.

**Files:**
- Modify: `prisma/schema.prisma`
- Modify: `src/lib/ai/schemaValidate.ts`
- Modify: `src/lib/recordings/analysisRunner.ts`
- Modify: `src/components/recording/AnalysisResultPanel.tsx`
- Test: `src/lib/ai/__tests__/schemaValidate.test.ts`
- Test: `src/lib/recordings/__tests__/analysisRunner.test.ts`

**Interfaces:**
- Produces: `RunJsonAnalysisOptions.onAttempt?: (attempt: 1 | 2) => Promise<void> | void`(`schemaValidate.ts`) — 매 LLM 호출 직전에 호출됨.
- Produces: `Analysis.stage: string`(Prisma) — `'CALLING_LLM' | 'RETRYING' | 'SAVING'`.
- Consumes: `AnalysisResultItem.stage`(프론트, `RUNNING` 상태일 때만 의미 있음).

- [ ] **Step 1: 스키마에 `stage` 컬럼 추가**

`prisma/schema.prisma`의 `Analysis` 모델(196번째 줄 부근) `status` 필드 바로 아래에 추가:

```prisma
model Analysis {
  id          String   @id @default(cuid())
  recordingId String
  templateId  String
  resultJson  Json?
  /// PENDING | RUNNING | DONE | FAILED
  status      String   @default("PENDING")
  /// RUNNING 동안의 세부 단계 — CALLING_LLM(LLM 1차 호출 중) | RETRYING(스키마 위반으로
  /// 재시도 중) | SAVING(결과 저장·파생물 생성 중). DONE/FAILED로 넘어간 뒤에는 마지막
  /// 값 그대로 방치되며 프론트도 RUNNING일 때만 이 값을 읽는다.
  stage       String   @default("CALLING_LLM")
  errorMessage String? @db.Text
  transcriptVersion Int?
  createdAt   DateTime @default(now())
  updatedAt   DateTime @updatedAt

  recording Recording  @relation(fields: [recordingId], references: [id], onDelete: Cascade)
  template  Template   @relation(fields: [templateId], references: [id], onDelete: Restrict)
  mindMaps  MindMap[]

  @@index([recordingId])
  @@index([templateId])
}
```

```bash
cd /home/brownjeon/NFS/homes/brownjeon/project/VoiceVault
npx prisma generate
npm run db:push
```

- [ ] **Step 2: `runJsonAnalysis`에 단계 콜백 추가 — 테스트 먼저**

`src/lib/ai/__tests__/schemaValidate.test.ts`의 `describe('runJsonAnalysis — §3-2 재시도 흐름(1회 고정)', ...)` 블록 안에 테스트 추가:

```ts
  test('onAttempt가 1차·재시도 시도마다 호출된다', async () => {
    const chatFn = jest.fn().mockResolvedValueOnce(A_PARSEFAIL).mockResolvedValueOnce(A_VALID)
    const onAttempt = jest.fn()
    await runJsonAnalysis({ messages: baseMessages, schema: TPL_MEETING.outputSchema, chatFn, onAttempt })

    expect(onAttempt).toHaveBeenCalledTimes(2)
    expect(onAttempt).toHaveBeenNthCalledWith(1, 1)
    expect(onAttempt).toHaveBeenNthCalledWith(2, 2)
  })

  test('1차 시도가 바로 통과하면 onAttempt(1)만 호출된다', async () => {
    const chatFn = jest.fn().mockResolvedValueOnce(A_VALID)
    const onAttempt = jest.fn()
    await runJsonAnalysis({ messages: baseMessages, schema: TPL_MEETING.outputSchema, chatFn, onAttempt })

    expect(onAttempt).toHaveBeenCalledTimes(1)
    expect(onAttempt).toHaveBeenCalledWith(1)
  })
```

- [ ] **Step 3: 테스트 실행 → 실패 확인**

```bash
node ./node_modules/jest/bin/jest.js src/lib/ai/__tests__/schemaValidate.test.ts
```
예상: `onAttempt`가 정의되지 않은 옵션이라 두 신규 테스트가 실패(`onAttempt is not a function` 또는 호출 횟수 0).

- [ ] **Step 4: `runJsonAnalysis` 구현**

`src/lib/ai/schemaValidate.ts:196-251`을 다음으로 교체:

```ts
export interface RunJsonAnalysisOptions {
  /** [system, user] — 1차 시도 프롬프트(promptBuilder.buildAnalysisMessages 등으로 조립). */
  messages: LlmMessage[]
  schema: object
  callOpts?: LlmCallOptions
  /** 테스트에서 mock으로 주입 — 기본은 `llmClient.chatMessages`(home-m4-api 실호출). */
  chatFn?: ChatFn
  /** ajv로 못 잡는 추가 검사(예: 추천 경로의 templateId 중복 검사, templateRecommend.ts).
   *  위반이 있으면 §3-4 재시도 경로에 그대로 태운다(analyst §4 "동일한 조립·검증·재시도
   *  파이프라인을 재사용"). */
  extraCheck?: (data: unknown) => string[]
  /** 매 LLM 호출 직전에 호출된다(1=최초 시도, 2=스키마 위반 후 재시도). 진행 단계를
   *  외부(analysisRunner)에 알리는 용도 — 여기서 던진 예외는 그대로 위로 전파된다(호출부가
   *  자체적으로 실패를 감수할지 판단). */
  onAttempt?: (attempt: 1 | 2) => Promise<void> | void
}

export interface RunJsonAnalysisResult {
  data: unknown
  attempts: 1 | 2
}

function evaluateAttempt(
  raw: string,
  schema: object,
  extraCheck?: (data: unknown) => string[],
): AnalyzeResult {
  const result = extractAndValidate(raw, schema)
  if (!result.ok) return result
  if (extraCheck) {
    const extra = extraCheck(result.data)
    if (extra.length > 0) {
      return { ok: false, parseError: false, violations: finalizeViolations(extra) }
    }
  }
  return result
}

/** analyst §3-2 `runTemplateAnalysis` 실행 흐름 그대로(재시도 1회 고정). 템플릿 분석과
 *  자동 추천이 동일하게 재사용한다 — 차이는 messages/schema/extraCheck뿐. */
export async function runJsonAnalysis(opts: RunJsonAnalysisOptions): Promise<RunJsonAnalysisResult> {
  const chat = opts.chatFn ?? chatMessages

  await opts.onAttempt?.(1)
  const raw1 = await chat(opts.messages, opts.callOpts)
  const r1 = evaluateAttempt(raw1, opts.schema, opts.extraCheck)
  if (r1.ok) return { data: r1.data, attempts: 1 }

  const retryMsg = r1.parseError ? RETRY_PARSE : RETRY_SCHEMA(r1.violations)
  const retryMessages: LlmMessage[] = [
    ...opts.messages,
    { role: 'assistant', content: truncate(raw1, 8000) },
    { role: 'user', content: retryMsg },
  ]

  await opts.onAttempt?.(2)
  const raw2 = await chat(retryMessages, opts.callOpts)
  const r2 = evaluateAttempt(raw2, opts.schema, opts.extraCheck)
  if (r2.ok) return { data: r2.data, attempts: 2 }

  throw new AnalysisSchemaError(r2.parseError ? ['JSON 파싱 실패'] : r2.violations, raw2)
}
```
(바뀐 부분은 `onAttempt` 옵션과 두 번의 `await opts.onAttempt?.(...)` 호출뿐 — 나머지 로직은 그대로)

- [ ] **Step 5: 테스트 재실행 → 통과 확인**

```bash
node ./node_modules/jest/bin/jest.js src/lib/ai/__tests__/schemaValidate.test.ts
```

- [ ] **Step 6: `analysisRunner.ts`에서 단계 갱신 연결 — 테스트 먼저**

`src/lib/recordings/__tests__/analysisRunner.test.ts`에 테스트 추가(기존 `describe` 블록 안, 성공 케이스를 검증하는 테스트 근처에):

```ts
  test('onAttempt(1)가 호출되면 stage를 CALLING_LLM으로, onAttempt(2)면 RETRYING으로 갱신한다', async () => {
    ;(runJsonAnalysis as jest.Mock).mockImplementation(async (opts) => {
      await opts.onAttempt(1)
      await opts.onAttempt(2)
      return { data: { ok: true }, attempts: 2 }
    })
    ;(prisma.$transaction as jest.Mock).mockResolvedValue(undefined)

    await runAnalysisJob(params())

    const stageUpdates = (prisma.analysis.update as jest.Mock).mock.calls
      .map((call) => call[0].data.stage)
      .filter(Boolean)
    expect(stageUpdates).toEqual(['CALLING_LLM', 'RETRYING', 'SAVING'])
  })
```

(주의: `jest.mock('@/lib/ai/schemaValidate', ...)`이 이미 파일 상단에 있고 `runJsonAnalysis: jest.fn()`을 내보내므로, 이 테스트에서 `mockImplementation`으로 `onAttempt`를 실제로 호출해 콜백 배선을 검증한다.)

- [ ] **Step 7: 테스트 실행 → 실패 확인**

```bash
node ./node_modules/jest/bin/jest.js src/lib/recordings/__tests__/analysisRunner.test.ts
```
예상: `prisma.analysis.update`가 `stage` 데이터로 호출되지 않아 `stageUpdates`가 빈 배열 — 테스트 실패.

- [ ] **Step 8: `runAnalysisJob` 구현**

`src/lib/recordings/analysisRunner.ts`의 `runAnalysisJob` 함수 앞부분(`try { const result = await runJsonAnalysis({...` 부분)을 다음으로 교체:

```ts
export async function runAnalysisJob(p: AnalysisJobParams): Promise<void> {
  try {
    const result = await runJsonAnalysis({
      messages: p.messages,
      schema: p.schema,
      callOpts: { temperature: 0.2 }, // 상한은 llmBudget이 프롬프트 길이에서 유도(task-021)
      onAttempt: async (attempt) => {
        // 진행 상태 표시는 부가 기능이다 — 갱신에 실패해도 분석 자체는 계속 진행한다.
        await prisma.analysis
          .update({
            where: { id: p.analysisId },
            data: { stage: attempt === 1 ? 'CALLING_LLM' : 'RETRYING' },
          })
          .catch((e) => {
            console.error(`[${p.ctx}] 분석 단계(stage) 갱신 실패 analysis=${p.analysisId}`, e)
          })
      },
    })

    await prisma.analysis
      .update({ where: { id: p.analysisId }, data: { stage: 'SAVING' } })
      .catch((e) => {
        console.error(`[${p.ctx}] 분석 단계(stage) 갱신 실패 analysis=${p.analysisId}`, e)
      })

    await prisma.$transaction([
      prisma.analysis.update({
        where: { id: p.analysisId },
        data: { status: 'DONE', resultJson: result.data as Prisma.InputJsonValue, errorMessage: null },
      }),
      prisma.recording.update({ where: { id: p.recordingId }, data: { status: 'ANALYZED' } }),
    ])
```
(이 뒤 `// vault 노트·KB 색인은...`부터 파일 끝까지는 원본 그대로 — `catch (e)` 블록도 변경 없음)

- [ ] **Step 9: 테스트 재실행 → 통과 확인**

```bash
node ./node_modules/jest/bin/jest.js src/lib/recordings/__tests__/analysisRunner.test.ts
```

- [ ] **Step 10: 프론트 — 단계 라벨 + 경과시간 표시**

`src/components/recording/AnalysisResultPanel.tsx`의 `AnalysisResultItem` interface(38-49행)에 `stage` 필드 추가:

```tsx
export interface AnalysisResultItem {
  id: string
  templateId: string
  status: string
  /** RUNNING일 때만 의미 있음 — CALLING_LLM | RETRYING | SAVING. */
  stage: string
  resultJson: unknown
  errorMessage: string | null
  createdAt: string
  transcriptVersion?: number | null
  template: { id: string; name: string; category: string }
}
```

같은 파일 최상단 interface 정의부 위(또는 `TemplateOption` interface 앞)에 라벨 맵과 경과시간 포맷 함수 추가:

```tsx
const ANALYSIS_STAGE_LABEL: Record<string, string> = {
  CALLING_LLM: 'AI 모델에 분석을 요청하는 중',
  RETRYING: '결과 형식이 맞지 않아 재시도하는 중',
  SAVING: '분석 결과를 저장하는 중',
}

function formatElapsed(createdAt: string): string {
  const sec = Math.max(0, Math.floor((Date.now() - new Date(createdAt).getTime()) / 1000))
  const m = Math.floor(sec / 60)
  const s = sec % 60
  return m > 0 ? `${m}분 ${s}초` : `${s}초`
}
```

`310-316`행의 진행 중 표시 블록을 다음으로 교체:

```tsx
        {/* R5 — 실측 220초짜리 작업이라 표시가 없으면 "실패인지 진행 중인지" 알 수 없다.
            task-023 — 서버가 실제로 아는 단계(stage)와 경과시간을 함께 보여준다. */}
        {runningAnalyses.length > 0 && (
          <div className="flex flex-col gap-1 rounded-md bg-neutral-50 px-3 py-2">
            {runningAnalyses.map((a) => (
              <p key={a.id} className="text-xs text-neutral-600">
                <span className="font-medium text-neutral-700">{a.template.name}</span>
                {' — '}
                {ANALYSIS_STAGE_LABEL[a.stage] ?? '진행 중'}
                {' · '}
                {formatElapsed(a.createdAt)} 경과 — 완료되면 자동으로 표시됩니다(창을 닫아도 계속됩니다)
              </p>
            ))}
          </div>
        )}
```

- [ ] **Step 11: 컴포넌트 테스트 추가**

`src/components/recording/__tests__/AnalysisAsyncSurface.test.tsx`를 열어 `analyses` 목업 데이터를 만드는 헬퍼(`RUNNING` 상태 포함)를 확인하고, 거기 쓰이는 픽스처에 `stage: 'CALLING_LLM'`(또는 해당 테스트 의도에 맞는 값)을 추가해 타입 에러가 나지 않게 한다. 그 아래(또는 같은 파일)에 신규 테스트 추가:

```tsx
  test('RUNNING 분석은 stage 라벨과 경과시간을 보여준다', () => {
    const runningAnalysis = {
      id: 'an-1',
      templateId: 'tpl-1',
      status: 'RUNNING',
      stage: 'RETRYING',
      resultJson: null,
      errorMessage: null,
      createdAt: new Date(Date.now() - 65_000).toISOString(),
      template: { id: 'tpl-1', name: '회의록 템플릿', category: 'meeting' },
    }
    render(<AnalysisResultPanel recordingId="rec-1" analyses={[runningAnalysis]} />)

    expect(screen.getByText(/결과 형식이 맞지 않아 재시도하는 중/)).toBeInTheDocument()
    expect(screen.getByText(/1분 5초 경과/)).toBeInTheDocument()
  })
```
(이미 파일 상단에 `render`/`screen`/`AnalysisResultPanel` import와 `fetch` mock 설정이 있을 것이므로 그 관례를 그대로 따른다 — 이 테스트는 템플릿 목록·추천 호출이 실패해도 무방하므로 별도 mock 없이 기존 `beforeEach`의 fetch mock을 재사용한다.)

- [ ] **Step 12: 전체 테스트 + 타입체크**

```bash
cd /home/brownjeon/NFS/homes/brownjeon/project/VoiceVault
node ./node_modules/jest/bin/jest.js src/lib/ai/__tests__/schemaValidate.test.ts src/lib/recordings/__tests__/analysisRunner.test.ts src/components/recording/__tests__/AnalysisAsyncSurface.test.tsx
npm run typecheck
```

- [ ] **Step 13: 수동 확인**

`npm run dev` 후 전사 완료된 녹음에서 템플릿 분석을 실행해, "AI 모델에 분석을 요청하는 중 · N초 경과" 문구가 뜨고 3초 폴링마다 경과시간이 늘어나는지 확인.

- [ ] **Step 14: 커밋**

```bash
git add prisma/schema.prisma src/lib/ai/schemaValidate.ts src/lib/ai/__tests__/schemaValidate.test.ts \
  src/lib/recordings/analysisRunner.ts src/lib/recordings/__tests__/analysisRunner.test.ts \
  src/components/recording/AnalysisResultPanel.tsx src/components/recording/__tests__/AnalysisAsyncSurface.test.tsx
git commit -m "템플릿 분석에 실시간 진행 단계(Analysis.stage) 추가 — LLM 호출/재시도/저장 단계 + 경과시간 표시"
```

---

## Task 7: 계정 프로필 화면 신설 (원 항목 1)

**Files:**
- Modify: `prisma/schema.prisma`
- Modify: `src/lib/auth.ts`
- Create: `src/app/api/profile/route.ts`
- Test: `src/app/api/profile/__tests__/route.test.ts`
- Create: `src/app/api/billing/me/route.ts`
- Test: `src/app/api/billing/me/__tests__/route.test.ts`
- Create: `src/app/(main)/profile/page.tsx`
- Modify: `src/components/nav/MainNav.client.tsx`

**Interfaces:**
- Produces: `GET /api/profile` → `{ ok: true, profile: { id, email, name, image, plan, role, dataStorage } }`
- Produces: `PATCH /api/profile` body `{ name?: string; dataStorage?: 'SERVER' | 'LOCAL' }` → 같은 모양의 `profile`
- Produces: `GET /api/billing/me` → `{ ok: true, billing: { tokenBalance: number; subscription: { state, planCode, currentPeriodEnd, cancelAtPeriodEnd } | null; recentLedger: TokenLedgerEntry[]; recentPayments: PaymentOrder[] } }`
- Consumes: `getTokenBalance(userId)`(`@/lib/billing/tokenLedger`), `resolveEffectiveState(sub)`(`@/lib/billing/subscription`) — 기존 함수 그대로 재사용.

- [ ] **Step 1: `User.dataStorage` 컬럼 추가**

`prisma/schema.prisma`의 `User` 모델(15-52행) `plan` 필드 아래에 추가:

```prisma
  /// MEMBER 전용 — SUBSCRIPTION(정기결제) | TOKEN(선불 충전). OWNER는 null.
  plan          String?
  /// 데이터 저장 위치 선호도 — SERVER(기본, NAS에 저장) | LOCAL(이 기기에 저장, 준비 중).
  /// 현재는 설정값만 저장하고 실제 로컬 저장 로직은 구현하지 않는다(2026-08-28 범위 확정).
  dataStorage   String    @default("SERVER")
  createdAt     DateTime  @default(now())
```

```bash
cd /home/brownjeon/NFS/homes/brownjeon/project/VoiceVault
npx prisma generate
npm run db:push
```

- [ ] **Step 2: `auth()`가 Google 아바타(`image`)도 세션에 실어 나르도록 확장**

`src/lib/auth.ts`의 `AppSession` 타입(21-23행)과 `select`(28-31행)를 수정:

```ts
export type AppSession = {
  user: { id: string; email: string; name: string | null; image: string | null; role: string }
} | null

export async function auth(): Promise<AppSession> {
  const cookieStore = await cookies()
  const token = cookieStore.get(SESSION_COOKIE_NAME)?.value
  if (!token) return null

  const payload = await verifyJwt(token)
  if (!payload) return null

  try {
    const user = await prisma.user.findUnique({
      where: { id: payload.userId },
      select: { id: true, email: true, name: true, image: true, role: true },
    })
    // 토큰 발급 이후 계정이 삭제된 엣지 케이스 — 세션 없음으로 처리.
    if (!user) return null

    return { user: { id: user.id, email: user.email, name: user.name, image: user.image, role: user.role } }
  } catch (e) {
    console.error('[auth] failed to resolve session user', e)
    return null
  }
}
```
(바뀐 부분은 `select`에 `image: true` 추가 + 반환 리터럴에 `image: user.image` 추가 두 곳뿐 — 나머지는 원본 그대로)

- [ ] **Step 3: `/api/profile` 라우트 테스트 먼저 작성**

`src/app/api/profile/__tests__/route.test.ts` 새로 작성:

```ts
jest.mock('@/lib/auth', () => ({ auth: jest.fn() }))
jest.mock('@/lib/db', () => ({
  prisma: {
    user: { findUnique: jest.fn(), update: jest.fn() },
  },
}))

import { NextRequest } from 'next/server'
import { auth } from '@/lib/auth'
import { prisma } from '@/lib/db'
import { GET, PATCH } from '../route'

const SESSION = { user: { id: 'user-1', email: 'o@e.com', name: null, image: null, role: 'MEMBER' } }

const PROFILE_ROW = {
  id: 'user-1',
  email: 'o@e.com',
  name: '홍길동',
  image: 'https://example.com/a.png',
  plan: 'TOKEN',
  role: 'MEMBER',
  dataStorage: 'SERVER',
}

function patch(body: unknown) {
  const req = new NextRequest('http://localhost/api/profile', {
    method: 'PATCH',
    body: JSON.stringify(body),
    headers: { 'Content-Type': 'application/json' },
  })
  return PATCH(req)
}

describe('GET /api/profile', () => {
  beforeEach(() => {
    jest.clearAllMocks()
    ;(auth as jest.Mock).mockResolvedValue(SESSION)
  })

  test('미인증이면 401', async () => {
    ;(auth as jest.Mock).mockResolvedValue(null)
    const res = await GET()
    expect(res.status).toBe(401)
  })

  test('세션 사용자의 프로필을 반환한다', async () => {
    ;(prisma.user.findUnique as jest.Mock).mockResolvedValue(PROFILE_ROW)
    const res = await GET()
    const json = await res.json()
    expect(res.status).toBe(200)
    expect(json.profile).toEqual(PROFILE_ROW)
    expect((prisma.user.findUnique as jest.Mock).mock.calls[0][0]).toEqual({
      where: { id: 'user-1' },
      select: { id: true, email: true, name: true, image: true, plan: true, role: true, dataStorage: true },
    })
  })
})

describe('PATCH /api/profile', () => {
  beforeEach(() => {
    jest.clearAllMocks()
    ;(auth as jest.Mock).mockResolvedValue(SESSION)
  })

  test('이름과 dataStorage를 함께 수정한다', async () => {
    ;(prisma.user.update as jest.Mock).mockResolvedValue({ ...PROFILE_ROW, name: '김철수', dataStorage: 'LOCAL' })
    const res = await patch({ name: '김철수', dataStorage: 'LOCAL' })
    expect(res.status).toBe(200)
    expect((prisma.user.update as jest.Mock).mock.calls[0][0].data).toEqual({ name: '김철수', dataStorage: 'LOCAL' })
  })

  test('허용되지 않는 dataStorage 값은 400', async () => {
    const res = await patch({ dataStorage: 'PHONE' })
    expect(res.status).toBe(400)
    expect(prisma.user.update).not.toHaveBeenCalled()
  })

  test('빈 이름은 400', async () => {
    const res = await patch({ name: '   ' })
    expect(res.status).toBe(400)
    expect(prisma.user.update).not.toHaveBeenCalled()
  })
})
```

- [ ] **Step 4: 테스트 실행 → 실패 확인**

```bash
node ./node_modules/jest/bin/jest.js src/app/api/profile/__tests__/route.test.ts
```
예상: `Cannot find module '../route'`.

- [ ] **Step 5: `/api/profile` 라우트 구현**

`src/app/api/profile/route.ts` 새로 작성:

```ts
import { NextResponse } from 'next/server'
import { auth } from '@/lib/auth'
import { prisma } from '@/lib/db'

export const dynamic = 'force-dynamic'

const ALLOWED_DATA_STORAGE = new Set(['SERVER', 'LOCAL'])

const PROFILE_SELECT = {
  id: true,
  email: true,
  name: true,
  image: true,
  plan: true,
  role: true,
  dataStorage: true,
} as const

export async function GET() {
  const session = await auth()
  if (!session) return NextResponse.json({ ok: false, error: 'unauthorized' }, { status: 401 })

  const user = await prisma.user.findUnique({ where: { id: session.user.id }, select: PROFILE_SELECT })
  if (!user) return NextResponse.json({ ok: false, error: 'not found' }, { status: 404 })

  return NextResponse.json({ ok: true, profile: user })
}

export async function PATCH(req: Request) {
  const session = await auth()
  if (!session) return NextResponse.json({ ok: false, error: 'unauthorized' }, { status: 401 })

  const body = (await req.json().catch(() => ({}))) as { name?: unknown; dataStorage?: unknown }

  const data: { name?: string; dataStorage?: string } = {}
  if (typeof body.name === 'string') {
    const trimmed = body.name.trim()
    if (!trimmed) return NextResponse.json({ ok: false, error: '이름은 비울 수 없습니다' }, { status: 400 })
    data.name = trimmed
  }
  if (typeof body.dataStorage === 'string') {
    if (!ALLOWED_DATA_STORAGE.has(body.dataStorage)) {
      return NextResponse.json({ ok: false, error: '저장 위치 값이 올바르지 않습니다' }, { status: 400 })
    }
    data.dataStorage = body.dataStorage
  }
  if (Object.keys(data).length === 0) {
    return NextResponse.json({ ok: false, error: '변경할 값이 없습니다' }, { status: 400 })
  }

  const user = await prisma.user.update({ where: { id: session.user.id }, data, select: PROFILE_SELECT })
  return NextResponse.json({ ok: true, profile: user })
}
```

- [ ] **Step 6: 테스트 재실행 → 통과 확인**

```bash
node ./node_modules/jest/bin/jest.js src/app/api/profile/__tests__/route.test.ts
```

- [ ] **Step 7: `/api/billing/me` 라우트 테스트 먼저 작성**

`src/app/api/billing/me/__tests__/route.test.ts` 새로 작성:

```ts
jest.mock('@/lib/auth', () => ({ auth: jest.fn() }))
jest.mock('@/lib/db', () => ({
  prisma: {
    subscription: { findUnique: jest.fn() },
    tokenLedgerEntry: { findMany: jest.fn() },
    paymentOrder: { findMany: jest.fn() },
  },
}))
jest.mock('@/lib/billing/tokenLedger', () => ({ getTokenBalance: jest.fn() }))
jest.mock('@/lib/billing/subscription', () => ({ resolveEffectiveState: jest.fn() }))

import { auth } from '@/lib/auth'
import { prisma } from '@/lib/db'
import { getTokenBalance } from '@/lib/billing/tokenLedger'
import { resolveEffectiveState } from '@/lib/billing/subscription'
import { GET } from '../route'

const SESSION = { user: { id: 'user-1', email: 'o@e.com', name: null, image: null, role: 'MEMBER' } }

describe('GET /api/billing/me', () => {
  beforeEach(() => {
    jest.clearAllMocks()
    ;(auth as jest.Mock).mockResolvedValue(SESSION)
    ;(prisma.tokenLedgerEntry.findMany as jest.Mock).mockResolvedValue([])
    ;(prisma.paymentOrder.findMany as jest.Mock).mockResolvedValue([])
  })

  test('미인증이면 401', async () => {
    ;(auth as jest.Mock).mockResolvedValue(null)
    const res = await GET()
    expect(res.status).toBe(401)
  })

  test('구독이 없으면 subscription: null, 토큰 잔액·내역을 함께 반환한다', async () => {
    ;(getTokenBalance as jest.Mock).mockResolvedValue(120)
    ;(prisma.subscription.findUnique as jest.Mock).mockResolvedValue(null)
    ;(resolveEffectiveState as jest.Mock).mockResolvedValue('NONE')

    const res = await GET()
    const json = await res.json()

    expect(res.status).toBe(200)
    expect(json.billing.tokenBalance).toBe(120)
    expect(json.billing.subscription).toBeNull()
    expect(getTokenBalance).toHaveBeenCalledWith('user-1')
  })

  test('구독이 있으면 effectiveState를 반영한 상태를 반환한다', async () => {
    const sub = { planCode: 'BASIC', currentPeriodEnd: null, cancelAtPeriodEnd: false }
    ;(getTokenBalance as jest.Mock).mockResolvedValue(0)
    ;(prisma.subscription.findUnique as jest.Mock).mockResolvedValue(sub)
    ;(resolveEffectiveState as jest.Mock).mockResolvedValue('ACTIVE')

    const res = await GET()
    const json = await res.json()

    expect(json.billing.subscription).toEqual({
      state: 'ACTIVE',
      planCode: 'BASIC',
      currentPeriodEnd: null,
      cancelAtPeriodEnd: false,
    })
  })
})
```

- [ ] **Step 8: 테스트 실행 → 실패 확인**

```bash
node ./node_modules/jest/bin/jest.js src/app/api/billing/me/__tests__/route.test.ts
```

- [ ] **Step 9: `/api/billing/me` 라우트 구현**

`src/app/api/billing/me/route.ts` 새로 작성:

```ts
import { NextResponse } from 'next/server'
import { auth } from '@/lib/auth'
import { prisma } from '@/lib/db'
import { getTokenBalance } from '@/lib/billing/tokenLedger'
import { resolveEffectiveState } from '@/lib/billing/subscription'

export const dynamic = 'force-dynamic'

export async function GET() {
  const session = await auth()
  if (!session) return NextResponse.json({ ok: false, error: 'unauthorized' }, { status: 401 })

  const [tokenBalance, subscription, recentLedger, recentPayments] = await Promise.all([
    getTokenBalance(session.user.id),
    prisma.subscription.findUnique({ where: { userId: session.user.id } }),
    prisma.tokenLedgerEntry.findMany({
      where: { userId: session.user.id },
      orderBy: { createdAt: 'desc' },
      take: 20,
    }),
    prisma.paymentOrder.findMany({
      where: { userId: session.user.id },
      orderBy: { createdAt: 'desc' },
      take: 20,
    }),
  ])

  const subscriptionState = await resolveEffectiveState(subscription)

  return NextResponse.json({
    ok: true,
    billing: {
      tokenBalance,
      subscription: subscription
        ? {
            state: subscriptionState,
            planCode: subscription.planCode,
            currentPeriodEnd: subscription.currentPeriodEnd,
            cancelAtPeriodEnd: subscription.cancelAtPeriodEnd,
          }
        : null,
      recentLedger,
      recentPayments,
    },
  })
}
```

- [ ] **Step 10: 테스트 재실행 → 통과 확인**

```bash
node ./node_modules/jest/bin/jest.js src/app/api/billing/me/__tests__/route.test.ts
```

- [ ] **Step 11: `/profile` 화면 구현**

`src/app/(main)/profile/page.tsx` 새로 작성:

```tsx
'use client'

import { useEffect, useState } from 'react'
import { useRouter } from 'next/navigation'
import type { FormEvent } from 'react'

interface Profile {
  id: string
  email: string
  name: string | null
  image: string | null
  plan: string | null
  role: string
  dataStorage: string
}

interface LedgerEntry {
  id: string
  delta: number
  reason: string
  balanceAfter: number
  createdAt: string
}

interface PaymentOrderItem {
  id: string
  kind: string
  code: string
  amountKrw: number
  status: string
  createdAt: string
}

interface BillingInfo {
  tokenBalance: number
  subscription: { state: string; planCode: string | null; currentPeriodEnd: string | null; cancelAtPeriodEnd: boolean } | null
  recentLedger: LedgerEntry[]
  recentPayments: PaymentOrderItem[]
}

const SUBSCRIPTION_LABEL: Record<string, string> = {
  NONE: '구독 없음',
  ACTIVE: '구독 중',
  PAST_DUE: '결제 지연',
  CANCELED: '해지됨',
}

const DATA_STORAGE_LABEL: Record<string, string> = {
  SERVER: '서버(NAS)에 저장',
  LOCAL: '이 기기에 저장 (준비 중)',
}

export default function ProfilePage() {
  const router = useRouter()
  const [profile, setProfile] = useState<Profile | null>(null)
  const [billing, setBilling] = useState<BillingInfo | null>(null)
  const [error, setError] = useState<string | null>(null)

  const [name, setName] = useState('')
  const [dataStorage, setDataStorage] = useState('SERVER')
  const [saving, setSaving] = useState(false)
  const [saveError, setSaveError] = useState<string | null>(null)
  const [saveSuccess, setSaveSuccess] = useState(false)

  const [loggingOut, setLoggingOut] = useState(false)

  useEffect(() => {
    let cancelled = false
    async function load() {
      try {
        const [profileRes, billingRes] = await Promise.all([
          fetch('/api/profile', { cache: 'no-store' }),
          fetch('/api/billing/me', { cache: 'no-store' }),
        ])
        const profileData = (await profileRes.json().catch(() => ({}))) as { ok?: boolean; profile?: Profile; error?: string }
        const billingData = (await billingRes.json().catch(() => ({}))) as { ok?: boolean; billing?: BillingInfo }
        if (cancelled) return

        if (!profileRes.ok || !profileData.ok || !profileData.profile) {
          setError(profileData.error || '프로필 정보를 불러오지 못했습니다')
          return
        }
        setProfile(profileData.profile)
        setName(profileData.profile.name ?? '')
        setDataStorage(profileData.profile.dataStorage)

        if (billingRes.ok && billingData.ok && billingData.billing) {
          setBilling(billingData.billing)
        }
      } catch {
        if (!cancelled) setError('프로필 정보를 불러오는 중 오류가 발생했습니다')
      }
    }
    void load()
    return () => {
      cancelled = true
    }
  }, [])

  async function handleSave(e: FormEvent) {
    e.preventDefault()
    setSaving(true)
    setSaveError(null)
    setSaveSuccess(false)
    try {
      const res = await fetch('/api/profile', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name, dataStorage }),
      })
      const data = (await res.json().catch(() => ({}))) as { ok?: boolean; profile?: Profile; error?: string }
      if (!res.ok || !data.ok || !data.profile) {
        setSaveError(data.error || '저장에 실패했습니다')
        return
      }
      setProfile(data.profile)
      setSaveSuccess(true)
    } catch {
      setSaveError('저장 중 오류가 발생했습니다')
    } finally {
      setSaving(false)
    }
  }

  async function handleLogout() {
    setLoggingOut(true)
    try {
      await fetch('/api/auth/logout', { method: 'POST' })
    } catch {
      // 로그아웃 API가 실패해도 로그인 화면으로 보낸다 — MainNav.client.tsx와 동일한 관례.
    } finally {
      router.push('/login')
    }
  }

  if (error) {
    return (
      <main className="mx-auto flex w-full max-w-2xl flex-1 flex-col gap-4 px-4 py-10">
        <p className="text-sm text-red-600">{error}</p>
      </main>
    )
  }

  if (!profile) {
    return (
      <main className="mx-auto flex w-full max-w-2xl flex-1 flex-col gap-4 px-4 py-10">
        <p className="text-sm text-neutral-500">불러오는 중…</p>
      </main>
    )
  }

  return (
    <main className="mx-auto flex w-full max-w-2xl flex-1 flex-col gap-6 px-4 py-10">
      <h1 className="text-xl font-semibold text-neutral-900">프로필</h1>

      <section className="flex flex-col gap-3 rounded-lg border border-neutral-200 bg-white p-5">
        <h2 className="text-sm font-semibold text-neutral-900">로그인 계정</h2>
        <div className="flex items-center gap-3">
          {profile.image && (
            // eslint-disable-next-line @next/next/no-img-element -- Google 프로필 이미지(외부 호스트)
            <img src={profile.image} alt="" className="h-10 w-10 rounded-full" />
          )}
          <span className="text-sm text-neutral-700">{profile.email}</span>
        </div>
        <button
          type="button"
          disabled={loggingOut}
          onClick={() => void handleLogout()}
          className="self-start rounded-md border border-neutral-300 px-3 py-1.5 text-xs font-medium text-neutral-700 disabled:opacity-50"
        >
          {loggingOut ? '로그아웃 중…' : '로그아웃'}
        </button>
      </section>

      <form onSubmit={handleSave} className="flex flex-col gap-4 rounded-lg border border-neutral-200 bg-white p-5">
        <h2 className="text-sm font-semibold text-neutral-900">프로필 정보</h2>

        <label className="flex flex-col gap-1 text-sm">
          <span className="font-medium text-neutral-700">이름</span>
          <input
            className="rounded-md border border-neutral-300 px-3 py-2 text-sm"
            value={name}
            onChange={(e) => setName(e.target.value)}
          />
        </label>

        <label className="flex flex-col gap-1 text-sm">
          <span className="font-medium text-neutral-700">데이터 저장 위치</span>
          <select
            className="rounded-md border border-neutral-300 px-3 py-2 text-sm"
            value={dataStorage}
            onChange={(e) => setDataStorage(e.target.value)}
          >
            <option value="SERVER">{DATA_STORAGE_LABEL.SERVER}</option>
            <option value="LOCAL">{DATA_STORAGE_LABEL.LOCAL}</option>
          </select>
          <span className="text-xs text-neutral-500">
            현재는 선호도만 저장됩니다. 실제 로컬 저장 기능은 추후 별도로 제공됩니다.
          </span>
        </label>

        {saveError && <p className="text-sm text-red-600">{saveError}</p>}
        {saveSuccess && <p className="text-sm text-green-600">저장되었습니다</p>}

        <button
          type="submit"
          disabled={saving}
          className="self-start rounded-md bg-neutral-900 px-4 py-2 text-sm font-medium text-white disabled:opacity-50"
        >
          {saving ? '저장 중…' : '저장'}
        </button>
      </form>

      <section className="flex flex-col gap-4 rounded-lg border border-neutral-200 bg-white p-5">
        <h2 className="text-sm font-semibold text-neutral-900">결제 · 사용량</h2>

        {!billing && <p className="text-sm text-neutral-500">불러오는 중…</p>}

        {billing && profile.role === 'OWNER' && (
          <p className="text-sm text-neutral-600">OWNER 계정은 과금 없이 무제한으로 이용합니다.</p>
        )}

        {billing && profile.role !== 'OWNER' && (
          <>
            <div className="flex flex-col gap-1 text-sm">
              <span className="text-neutral-700">
                토큰 잔액: <span className="font-semibold text-neutral-900">{billing.tokenBalance} VVT</span>
              </span>
              <span className="text-neutral-700">
                정기권: {billing.subscription ? (SUBSCRIPTION_LABEL[billing.subscription.state] ?? billing.subscription.state) : '없음'}
                {billing.subscription?.planCode ? ` (${billing.subscription.planCode})` : ''}
              </span>
            </div>

            <div>
              <h3 className="mb-2 text-xs font-semibold text-neutral-500">최근 토큰 내역</h3>
              {billing.recentLedger.length === 0 ? (
                <p className="text-xs text-neutral-500">내역이 없습니다.</p>
              ) : (
                <ul className="flex flex-col gap-1 text-xs text-neutral-600">
                  {billing.recentLedger.map((entry) => (
                    <li key={entry.id} className="flex items-center justify-between gap-2">
                      <span>{entry.reason}</span>
                      <span className={entry.delta >= 0 ? 'text-green-700' : 'text-neutral-700'}>
                        {entry.delta >= 0 ? '+' : ''}
                        {entry.delta} VVT
                      </span>
                    </li>
                  ))}
                </ul>
              )}
            </div>

            <div>
              <h3 className="mb-2 text-xs font-semibold text-neutral-500">결제 내역</h3>
              {billing.recentPayments.length === 0 ? (
                <p className="text-xs text-neutral-500">결제 내역이 없습니다.</p>
              ) : (
                <ul className="flex flex-col gap-1 text-xs text-neutral-600">
                  {billing.recentPayments.map((p) => (
                    <li key={p.id} className="flex items-center justify-between gap-2">
                      <span>{p.code}</span>
                      <span>
                        {p.amountKrw.toLocaleString('ko-KR')}원 · {p.status}
                      </span>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </>
        )}
      </section>
    </main>
  )
}
```

- [ ] **Step 12: 내비게이션에 프로필 링크 추가**

`src/components/nav/MainNav.client.tsx`의 `NAV_LINKS`(24-34행)에 `/tags`와 `/knowledge` 사이 또는 `/ask` 다음에 추가(관리자 링크 바로 앞):

```tsx
const NAV_LINKS: NavLink[] = [
  { href: '/recordings', label: '녹음' },
  { href: '/templates', label: '템플릿' },
  { href: '/notebooks', label: '노트북' },
  { href: '/collections', label: '컬렉션' },
  { href: '/tags', label: '태그' },
  { href: '/knowledge', label: '지식소스' },
  { href: '/search', label: '검색' },
  { href: '/ask', label: 'Ask' },
  { href: '/profile', label: '프로필' },
  { href: '/admin/keys', label: '관리자', ownerOnly: true },
]
```

`src/components/nav/__tests__/MainNav.test.tsx`의 세 번째 테스트("공통 메뉴 링크와 로그인 이메일을 렌더링한다")에 한 줄 추가:
```tsx
    expect(screen.getByRole('link', { name: '프로필' })).toHaveAttribute('href', '/profile')
```

- [ ] **Step 13: 전체 테스트 + 타입체크**

```bash
cd /home/brownjeon/NFS/homes/brownjeon/project/VoiceVault
node ./node_modules/jest/bin/jest.js src/app/api/profile src/app/api/billing/me src/components/nav/__tests__/MainNav.test.tsx
npm run typecheck
npm run lint
```

- [ ] **Step 14: 수동 확인**

`npm run dev` 후 로그인 상태에서 `/profile` 접속 → 이메일·아바타 표시 확인 → 이름 수정 후 저장 → 새로고침해도 유지되는지 확인 → 데이터 저장 위치를 "이 기기에 저장"으로 바꾸고 저장 → 로그아웃 버튼 클릭 시 `/login`으로 이동하는지 확인.

- [ ] **Step 15: 커밋**

```bash
git add prisma/schema.prisma src/lib/auth.ts src/app/api/profile src/app/api/billing/me \
  "src/app/(main)/profile/page.tsx" src/components/nav/MainNav.client.tsx src/components/nav/__tests__/MainNav.test.tsx
git commit -m "계정 프로필 화면 신설: 정보 조회/수정, 데이터 저장 위치 설정값, 결제/토큰 조회, 로그아웃"
```

---

## Task 8: 모바일 내비게이션(햄버거 메뉴) (원 항목 2-a)

`md`(768px) 미만에서는 9~10개 링크가 `flex-wrap`으로 줄바꿈되며 헤더가 매우 길어진다. `md:` 이상은 기존 인라인 메뉴를 유지하고, 그 미만은 햄버거 토글로 접는다.

**Files:**
- Modify: `src/components/nav/MainNav.client.tsx`
- Test: `src/components/nav/__tests__/MainNav.test.tsx`

**Interfaces:** 없음(내부 상태 `menuOpen` 추가, 외부 props 변경 없음)

- [ ] **Step 1: 햄버거 토글 테스트 추가**

`src/components/nav/__tests__/MainNav.test.tsx`에 테스트 추가:

```tsx
  test('모바일 메뉴는 기본적으로 닫혀 있고, 버튼을 누르면 열린다', () => {
    render(<MainNav email="member@example.com" isOwner={false} />)

    expect(screen.queryByRole('navigation', { name: '주요 메뉴 (모바일)' })).not.toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: '메뉴 열기' }))
    expect(screen.getByRole('navigation', { name: '주요 메뉴 (모바일)' })).toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: '메뉴 닫기' }))
    expect(screen.queryByRole('navigation', { name: '주요 메뉴 (모바일)' })).not.toBeInTheDocument()
  })
```
파일 상단 import에 `fireEvent` 추가: `import { render, screen, fireEvent } from '@testing-library/react'`

- [ ] **Step 2: 테스트 실행 → 실패 확인**

```bash
node ./node_modules/jest/bin/jest.js src/components/nav/__tests__/MainNav.test.tsx
```

- [ ] **Step 3: `MainNav` 햄버거 메뉴 구현**

`src/components/nav/MainNav.client.tsx`의 `export default function MainNav(...)`부터 끝까지를 다음으로 교체:

```tsx
export default function MainNav({ email, isOwner }: { email: string; isOwner: boolean }) {
  const pathname = usePathname()
  const router = useRouter()
  const [loggingOut, setLoggingOut] = useState(false)
  const [menuOpen, setMenuOpen] = useState(false)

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
      <div className="mx-auto flex w-full max-w-5xl items-center justify-between gap-2 px-4 py-3">
        <Link href="/recordings" className="shrink-0 text-sm font-semibold text-neutral-900">
          VoiceVault
        </Link>

        <button
          type="button"
          aria-label={menuOpen ? '메뉴 닫기' : '메뉴 열기'}
          aria-expanded={menuOpen}
          onClick={() => setMenuOpen((v) => !v)}
          className="rounded-md border border-neutral-300 px-3 py-1.5 text-sm font-medium text-neutral-700 md:hidden"
        >
          {menuOpen ? '닫기' : '메뉴'}
        </button>

        <nav aria-label="주요 메뉴" className="hidden flex-1 flex-wrap items-center gap-1 md:flex">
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
        </nav>

        <div className="hidden shrink-0 items-center gap-3 md:flex">
          <span className="text-xs text-neutral-500">{email}</span>
          <button
            type="button"
            onClick={handleLogout}
            disabled={loggingOut}
            className="rounded-md border border-neutral-300 px-3 py-1.5 text-xs font-medium text-neutral-700 disabled:opacity-50"
          >
            {loggingOut ? '로그아웃 중…' : '로그아웃'}
          </button>
        </div>
      </div>

      {menuOpen && (
        <nav aria-label="주요 메뉴 (모바일)" className="flex flex-col gap-1 border-t border-neutral-200 px-4 py-3 md:hidden">
          {links.map((link) => (
            <Link
              key={link.href}
              href={link.href}
              aria-current={isActive(pathname, link.href) ? 'page' : undefined}
              onClick={() => setMenuOpen(false)}
              className={`rounded-md px-3 py-2 text-sm font-medium ${
                isActive(pathname, link.href)
                  ? 'bg-neutral-900 text-white'
                  : 'text-neutral-600 hover:bg-neutral-100'
              }`}
            >
              {link.label}
            </Link>
          ))}
          <div className="mt-2 flex items-center justify-between border-t border-neutral-100 pt-3">
            <span className="text-xs text-neutral-500">{email}</span>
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
      )}
    </header>
  )
}
```

- [ ] **Step 4: 테스트 재실행 → 전체 통과 확인**

```bash
node ./node_modules/jest/bin/jest.js src/components/nav/__tests__/MainNav.test.tsx
```
(기존 3개 테스트도 함께 통과해야 한다 — `menuOpen` 기본값이 `false`라 데스크톱 `nav`만 렌더링되므로 기존 `getByRole('link', ...)` 단언은 그대로 유지된다.)

- [ ] **Step 5: 수동 확인(좁은 화면)**

```bash
npm run dev
```
브라우저 개발자도구에서 반응형 모드로 폭을 약 390px(갤럭시 S26+ 세로 기준)로 맞추고 확인: 상단에 "메뉴" 버튼만 보이고 링크 9~10개가 줄바꿈되지 않는지, 버튼을 누르면 링크 목록+이메일+로그아웃이 아래로 펼쳐지는지, 링크 클릭 시 메뉴가 닫히며 이동하는지. 폭을 768px 이상으로 넓히면 기존 인라인 메뉴로 돌아오는지도 확인.

- [ ] **Step 6: 커밋**

```bash
git add src/components/nav/MainNav.client.tsx src/components/nav/__tests__/MainNav.test.tsx
git commit -m "모바일 내비게이션: md 미만에서 햄버거 메뉴로 전환"
```

---

## Task 9: 목록/상세 페이지 반응형 레이아웃 (원 항목 2-b)

헤더의 "제목 + 액션 버튼" 가로 배치(`justify-between`)가 좁은 화면(360~430px)에서 버튼이 눌리거나 줄바꿈 없이 잘릴 위험이 있는 지점들을 `flex-col → sm:flex-row`로 완화한다. Task 2에서 이미 카드 자체를 `relative`로 바꿔뒀으므로 그 위에 이어서 작업한다.

**Files:**
- Modify: `src/app/(main)/recordings/page.tsx`
- Modify: `src/app/(main)/templates/page.tsx`
- Modify: `src/app/(main)/notebooks/page.tsx`
- Modify: `src/app/(main)/recordings/[id]/RecordingDetail.client.tsx`

**Interfaces:** 없음

- [ ] **Step 1: 목록 페이지 상단 헤더(제목+버튼) 반응형**

세 파일 모두 동일 패턴 — `recordings/page.tsx:99`, `templates/page.tsx:46`, `notebooks/page.tsx:97`의 `<div className="flex items-center justify-between">`을 `<div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">`로 교체(내부 `<h1>`·버튼/링크는 그대로 유지).

- [ ] **Step 2: `recordings/page.tsx` 카드 내부 헤더(제목+상태배지+삭제버튼) 반응형**

`src/app/(main)/recordings/page.tsx:123`(Task 2에서 이미 `relative` 카드로 바꾼 뒤)의 `<div className="flex items-start justify-between gap-3">`를 `<div className="flex flex-col gap-2 min-[420px]:flex-row min-[420px]:items-start min-[420px]:justify-between">`로 교체 — 카드 내부는 목록 헤더보다 더 좁은 폭에서 깨지므로 `sm`(640px)이 아니라 임의값 브레이크포인트 `min-[420px]`을 써서 카드 폭(리스트 컨테이너가 `max-w-2xl`이라 카드 자체는 그보다 좁음) 기준으로 더 일찍 가로 배치로 전환되게 한다.

- [ ] **Step 3: 녹음 상세화면 헤더(제목+삭제버튼) 반응형**

`src/app/(main)/recordings/[id]/RecordingDetail.client.tsx:162`의 `<div className="flex items-start justify-between gap-3">`를 `<div className="flex flex-col gap-2 sm:flex-row sm:items-start sm:justify-between">`로 교체.

- [ ] **Step 4: 수동 확인**

`npm run dev` 후 개발자도구 반응형 모드 390px 폭에서 `/recordings`(목록+카드 내부), `/templates`, `/notebooks`, 녹음 상세화면을 각각 열어 제목과 버튼이 겹치거나 잘리지 않고 세로로 쌓이는지 확인. 768px 이상에서는 기존처럼 가로 배치인지도 확인.

- [ ] **Step 5: 커밋**

```bash
git add "src/app/(main)/recordings/page.tsx" "src/app/(main)/templates/page.tsx" "src/app/(main)/notebooks/page.tsx" "src/app/(main)/recordings/[id]/RecordingDetail.client.tsx"
git commit -m "목록/상세 페이지 헤더를 좁은 화면에서 세로 배치로 전환(반응형)"
```

---

## Task 10: 전사 뷰어 좁은 화면 대응 + 나머지 페이지 반응형 점검 (원 항목 2-c)

**Files:**
- Modify: `src/components/recording/TranscriptEditor.tsx`

**Interfaces:** 없음

- [ ] **Step 1: 세그먼트 행의 고정폭 타임스탬프 칼럼을 좁은 화면에서 가로 스택으로 전환**

`src/components/recording/TranscriptEditor.tsx:152`의
```tsx
            className="group flex gap-3 border-l-4 pl-3 scroll-mt-4"
```
를
```tsx
            className="group flex flex-col gap-1 border-l-4 pl-3 scroll-mt-4 sm:flex-row sm:gap-3"
```
로,

`:155`의
```tsx
            <div className="flex w-24 shrink-0 flex-col text-xs text-neutral-500">
```
를
```tsx
            <div className="flex flex-row items-center gap-2 text-xs text-neutral-500 sm:w-24 sm:shrink-0 sm:flex-col sm:items-start sm:gap-0">
```
로 교체한다(640px 미만에서는 화자명+시간이 한 줄로, 그 이상에서는 기존처럼 세로 24 고정폭 칼럼으로 렌더링).

- [ ] **Step 2: 수동 확인**

`npm run dev` 후 390px 폭에서 전사 완료된 녹음 상세의 "전사 결과" 섹션을 열어 각 세그먼트의 화자명·시간이 텍스트 위에 가로로 붙어 나오고 겹치지 않는지 확인. 768px 이상에서는 기존처럼 좌측 24폭 칼럼으로 돌아오는지도 확인.

- [ ] **Step 3: 커밋**

```bash
git add src/components/recording/TranscriptEditor.tsx
git commit -m "전사 뷰어: 좁은 화면에서 화자/시간 칼럼을 가로 스택으로 전환"
```

- [ ] **Step 4: 나머지 페이지 반응형 스윕 체크리스트 (선택, 시간 남으면 진행)**

Task 8~10에서 다루지 않은 나머지 화면들은 아래 페이지들이다. 각각 390px 폭에서 열어보고, Task 9와 동일한 패턴(`justify-between` 가로 배치 → `flex-col sm:flex-row`)이 필요한 지점이 보이면 그 자리에 동일하게 적용한다 — 이 체크리스트는 "무엇을 확인해야 하는지"까지만 정해둔 것이고, 실제 발견되는 개별 지점의 정확한 처방은 그때 코드를 보고 Task 9의 패턴을 그대로 적용하면 된다:

- [ ] `/collections`, `/collections/new`, `/collections/[id]`
- [ ] `/knowledge`, `/knowledge/new`, `/knowledge/[id]`
- [ ] `/tags`
- [ ] `/search`
- [ ] `/ask`, `/ask/[threadId]`
- [ ] `/templates/[id]`(템플릿 상세/편집 폼)
- [ ] `/admin/keys`(OWNER 전용이라 우선순위 낮음)

발견된 지점을 고치면 그때그때 파일 단위로 커밋한다(예: `git commit -m "지식소스 목록/상세 화면 좁은 화면 대응"`).

---

## 전체 완료 후

- [ ] `npm run lint && npm run typecheck && npm test`를 VoiceVault 루트에서 실행해 전부 통과하는지 최종 확인.
- [ ] `npm run build`(자동으로 sync-local 실행됨)로 프로덕션 빌드가 깨지지 않는지 확인.
- [ ] 실 배포 중인 pm2 `voicevault` 프로세스에 반영하려면(`ecosystem.config.js`, 포트 3008) 배포 시점은 사용자 승인 후 별도 진행 — 이 계획 자체는 배포까지 포함하지 않는다.
- [ ] 에이전트 팀으로 실행했다면 Leader가 `VoiceVault/agent-vault/10-Flow/tasks/`에 이 작업 전체를 아우르는 task 이력서를 만들고(또는 Task별로 나눠서), 완료 후 하단에 사용자용 한국어 "최종 요약"을 작성한다(`docs/agent-vault-protocol.md` 규약).
