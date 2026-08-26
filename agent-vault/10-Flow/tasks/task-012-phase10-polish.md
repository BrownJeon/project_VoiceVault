---
task_id: task-012
title: "Phase 10 — 폴리싱 (반응형·에러/빈 상태), 코드 레벨 범위"
status: done
roles_involved: [leader, developer, reviewer, qa]
related_tasks: [task-002-phase1-upload-transcribe, task-003-phase2-templates, task-005-phase4-obsidian-vault, task-006-phase5-knowledge-source, task-009-phase8-mindmap-export-share]
tags:
  - type/task
  - domain/polish
aliases:
  - phase10
  - 폴리싱
created: 2026-08-26
updated: 2026-08-26 (Developer 완료)
---

## 목표 (Leader 작성)

사용자가 "푸시하고 다음 진행해줘"로 Phase 10 착수를 승인했다. 계획서 Phase 10은 "반응형, 에러/빈 상태, 실측 기반 튜닝, pm2+nginx 배포"인데, 이 중 **반응형·에러/빈 상태는 코드 레벨로 지금 가능**하고, 나머지 2개는 이번 라운드 범위 밖이다:

- **실측 기반 튜닝**: 실제 트래픽/DB 데이터 없이는 튜닝할 게 없다(DB 블로커 지속).
- **pm2+nginx 배포**: 서버 인프라(공유 리소스)를 건드리는 작업이라 Leader가 별도로 사용자 확인을 받은 뒤 진행한다(이번 task 범위 아님) — task-011 Reviewer가 남긴 nginx/ufw 체크리스트 항목도 포함.

### 범위 안 — 전체 페이지 반응형 + 에러/빈 상태 감사·보강

대상 페이지(`src/app/(main)/**`, `src/app/(auth)/**`, `src/app/shared/[token]/page.tsx`):
- 로그인/초대(`(auth)/{login,invite}`)
- 녹음 업로드/목록/상세(`recordings/{upload,[id]}`)
- 템플릿 목록/생성(`templates/{,new}`)
- 노트북 상세(`notebooks/[id]`)
- 컬렉션 목록/생성/상세(`collections/{,new,[id]}`)
- 지식소스 목록/생성(`knowledge/{,new}`)
- 검색(`search`)
- Ask 목록/스레드(`ask/{,[threadId]}`)
- 관리자 키 관리(`admin/keys`)
- 공유 열람(`shared/[token]`)

각 페이지·핵심 클라이언트 컴포넌트에 대해:
1. **반응형**: 모바일(360px)~데스크톱까지 Tailwind 브레이크포인트(`sm:`/`md:`/`lg:`) 커버리지 점검. 표/그리드가 좁은 화면에서 깨지지 않는지(가로 스크롤 컨테이너 또는 카드 레이아웃 전환), 긴 텍스트(전사 원문, 분석 결과)가 좁은 화면에서 넘치지 않는지.
2. **로딩 상태**: 데이터 fetch 중 스켈레톤/스피너 등 명시적 로딩 UI가 있는지(현재 대부분 폴링 기반이라 최초 로드 시 빈 화면이 뜰 수 있는 지점 점검).
3. **에러 상태**: API 실패(4xx/5xx) 시 사용자에게 보이는 에러 메시지가 있는지(콘솔 에러만 나고 화면은 조용히 비어있는 패턴 없는지).
4. **빈 상태**: 목록이 0건일 때(신규 사용자, 필터 결과 없음 등) "아직 없습니다" 류의 안내+CTA가 있는지, 그냥 빈 테이블/빈 배열만 렌더링되지 않는지.

**작업 방식**: DB 연결이 안 되므로 실제 브라우저로 데이터를 채워서 볼 수는 없다(기존 블로커). 대신 각 페이지/컴포넌트의 소스를 읽고 위 4개 축을 코드 레벨로 감사한 뒤, 빠진 부분을 보강하는 방식으로 진행한다. React Testing Library 등으로 로딩/에러/빈 상태 렌더링 단위테스트를 추가할 수 있으면 추가한다(기존에 컴포넌트 테스트가 거의 없다면 무리하게 처음부터 다 만들지 말고, 이번에 실제로 변경하는 컴포넌트 위주로).

### 범위 밖
- 실제 브라우저 시각 검증(DB 블로커로 불가, 기존 블로커와 동일 성격).
- pm2+nginx+ufw 배포 인프라 작업(Leader가 사용자 확인 후 별도 라운드).
- 성능 튜닝(실측 데이터 없음).

## 완료 기준
- [x] Developer: 위 10개 페이지 그룹 반응형·로딩·에러·빈상태 감사 + 보강, tsc/eslint/jest/build 통과
- [x] Reviewer: 독립 감사(빠진 페이지/케이스 없는지, 기존 기능 회귀 없는지)
- [x] QA: 실행 검증(코드 레벨 + 가능한 단위/컴포넌트 테스트 재실행)
- [x] Leader: 최종 요약 + ACTIVE.md/board.md/CLAUDE.md 갱신

## Developer 진행 기록

### 신규 의존성 도입 근거 (사전보고 — 이번 라운드는 사전승인 없이 진행 허용됨)

`@testing-library/react`(16.3.2) + `@testing-library/jest-dom`(6.9.1) + `jest-environment-jsdom`(30.4.1)을
devDependencies로 신규 도입. (`@testing-library/jest-dom` 최신 7.0.1은 `engines.node >= 22`를
요구해 `npm install` 시 EBADENGINE 경고 발생 — 이 환경은 Node v20.20.2라 task-006의 `unpdf`
버전 조정과 동일한 판단으로 낮췄다. 처음엔 6.x 최신인 6.10.0을 시도했으나 npm이 "Incorrect
minor release with breaking changes (Node >=22 and required @testing-library/dom peer). Use
6.9.1 for the 6.x line" deprecation 경고를 냄 — 안내대로 6.9.1로 최종 고정. API는 테스트에서
쓰는 매처(`toBeInTheDocument` 등) 기준 6.x/7.x 동일.) 이 프로젝트에 컴포넌트 렌더링 테스트가 전혀 없었고(`jest.config.js`가
`testEnvironment: 'node'`+`testMatch: **/*.test.ts`뿐이라 `.tsx` 컴포넌트 테스트 자체가 대상이 아니었음),
task-012 지시("실제로 변경하는 컴포넌트 중 목록 컴포넌트는 RTL로 로딩/에러/빈 상태 테스트 추가")를
따르려면 표준 React 컴포넌트 테스트 유틸리티가 필요하다. 워크스페이스의 다른 Next.js 프로젝트들(TheThinker,
StockInvest 등)도 동일 조합을 쓰는 표준적·위험 없는 선택이라 판단해 진행함. `jest-environment-jsdom`은
jest 코어 버전(30.4.2)에 가장 가까운 30.4.1로 고정(그 다음 patch는 아직 미배포). 기존 `.test.ts`(node
환경) 테스트는 전혀 건드리지 않음 — `jest.config.js`의 기본 `testEnvironment`는 여전히 `'node'`이고,
새 `.test.tsx` 컴포넌트 테스트 파일에만 `/** @jest-environment jsdom */` docblock으로 로컬 오버라이드.
`testMatch`에 `**/*.test.tsx` 패턴만 추가(기존 `.test.ts` 매칭 패턴은 그대로 유지) — 회귀 없음.

### 사전 조사

10개 페이지 그룹 전부(`(auth)/{login,invite}`, `recordings/{upload,[id]}`, `templates/{,new}`,
`notebooks/[id]`, `collections/{,new,[id]}`, `knowledge/{,new}`, `search`, `ask/{,[threadId]}`,
`admin/keys`, `shared/[token]`)와 관련 클라이언트 컴포넌트(`TranscriptViewer`, `ContextForm`,
`AnalysisResultPanel`, `ExportButtons`, `MindMapPanel`, `MindMapTreeView`, `ShareDialog`,
`SourceTypeBadge`, `FilterFields.client`)를 전부 읽고 4개 축(반응형/로딩/에러/빈상태)을 코드
레벨로 감사했다. 이 프로젝트는 이전 Phase들에서 이미 로딩("불러오는 중…")·에러(빨간 텍스트)·빈
상태 문구를 대부분의 페이지에 일관되게 심어놨고, 모든 목록이 `<table>` 없이 카드형(`<ul><li>`)
레이아웃이라 애초에 좁은 화면에서 표가 깨지는 문제 자체가 없었다. 그래서 실제로 발견된 결함은
아래 3건뿐이고, 나머지는 손대지 않았다(과잉 수정 방지).

### 발견·수정한 결함

1. **`src/app/(main)/templates/page.tsx`** — 목록이 0건일 때 안내 문구가 아예 없었다(로딩 종료
   후 `templates && (...)` 블록이 빈 `<ul>`만 렌더링). "아직 템플릿이 없습니다. …" 안내 문구를
   추가하고 렌더 조건을 `templates.length > 0`으로 좁혔다. (참고: 실제로는 시스템 템플릿 6종이
   항상 함께 내려오므로(`/api/templates` GET) 정상 운영 중에는 거의 발생하지 않는 경로지만,
   seed 미실행/초기화 등 방어적으로 다뤄야 하는 상태라 완료 기준의 "빈 상태" 축에 해당한다.)

2. **`src/components/analysis/ShareDialog.tsx`** — 채널 선택 행(이메일/텔레그램(준비 중)/카카오
   (준비 중) 3개 span)이 `flex gap-2`로 wrap 없이 배치돼 있었다. 실측(텍스트 길이+padding+gap
   합산)상 360px 모바일에서 다이얼로그 콘텐츠 폭(약 288px)을 넘어(약 328px) 가로 오버플로우가
   발생하는 지점이었다. `flex-wrap` 추가로 좁은 화면에서 2줄로 자연스럽게 접히도록 수정.

3. **`src/app/(main)/collections/_components/FilterFields.client.tsx`** — 마운트 직후(태그
   fetch 완료 전) `tags` state 초기값이 `[]`라 "아직 생성된 태그가 없습니다"가 실제로는 로딩
   중인데도 순간적으로 표시됐다가 응답 도착 후 사라지는(태그가 있는 사용자 기준) 깜빡임이
   있었다. `loaded` state로 "조회 완료 후 진짜 0건"과 "조회 중"을 구분해 로딩 중엔 "태그를
   불러오는 중…"을 보여주도록 수정 — 로딩 상태·빈 상태 두 축이 겹친 결함.

### 손대지 않은 것(감사했지만 문제 없음 확인)

- `(auth)/login`, `(auth)/invite`: Suspense+에러 배너+`loadError` 분기 이미 완비.
- `recordings/upload`, `recordings/[id]`(+`RecordingDetail.client`): 업로드 에러, 폴링 중
  로딩바, FAILED 상태 안내, `TranscriptViewer`/`ContextForm`/`AnalysisResultPanel` 전부
  로딩·에러·빈 세그먼트 처리 존재.
- `templates/new`: 필드 추가/삭제 UI, JSON 파싱 에러 이미 처리.
- `notebooks/[id]`: 로딩·에러·소속 녹음 0건 문구·삭제 후 안내 이미 존재.
- `collections`, `collections/new`, `collections/[id]`: 로딩·에러·빈 목록("아직 컬렉션이
  없습니다"/"조건에 맞는 녹음이 없습니다") 이미 존재.
- `knowledge`, `knowledge/new`: 로딩·에러·빈 목록·중복 확인 다이얼로그·경고 배너 이미 존재.
- `search`: 로딩(버튼 라벨)·에러·빈 결과("결과가 없습니다") 이미 존재.
- `ask`, `ask/[threadId]`: 로딩·에러·403(OWNER 전용) 분기·빈 대화 목록/빈 메시지 안내 이미 존재.
- `admin/keys`: 로딩·401/403·빈 키 목록("발급된 키가 없습니다") 이미 존재.
- `shared/[token]`: 서버 컴포넌트라 로딩 상태 자체가 불필요(SSR), revoked/expired/not-found
  각각 별도 안내, 분석 0건 안내 이미 존재.
- 반응형: 전체 페이지가 `<table>` 없이 카드(`<ul><li>`)+`max-w-2xl` 중앙정렬 레이아웃이라
  360px에서 표가 깨지는 문제 자체가 없음. `TranscriptViewer`/공유 페이지의 분석 결과(`<pre>`)는
  `overflow-auto`+`whitespace-pre-wrap`로 긴 텍스트를 이미 감싸고 있음. `AskThread`의 인용
  칩(citation chip) 목록도 `flex-wrap` 이미 적용.
- **범위 밖 관찰(수정하지 않음, Leader 참고용)**: `/recordings`(목록)·`/notebooks`(목록) 단독
  페이지가 아예 없다(각각 `recordings/upload`+`[id]`, `notebooks/[id]`만 존재). 코드 주석상
  이전 Phase(task-002/task-004)에서 "이번 Phase 범위 밖"으로 명시적으로 결정된 것으로 보여
  이번 폴리싱에서 새로 만들지 않았다 — 사양 결정 영역이라 Leader 판단이 필요하면 별도 보고.

### 테스트

`src/app/(main)/templates/__tests__/page.test.tsx` 신규 추가 — `TemplatesPage`(위 1번 수정
대상)의 로딩/에러/빈 목록/정상 목록 4개 렌더링 케이스를 RTL로 검증(`global.fetch` mock).
첫 `.tsx` jest 테스트라 `jest.config.js`의 `@swc/jest` transform에 `jsc.transform.react.runtime:
'automatic'`을 추가해야 했다(안 하면 `React is not defined` — tsconfig의 `"jsx": "react-jsx"`와
맞추는 설정, 기존 `.ts` 전용 테스트에는 JSX가 없어 영향 없음 — 전체 테스트 재실행으로 확인).

### 의존성 설치 절차 (node-local, task-001 확립 관례 그대로)

`scripts/sync-local.sh`로 갱신된 `package.json`/`jest.config.js`를 `~/.node-local/voicevault`에
동기화 → 그 디렉터리에서 `npm install` 실행(NFS 루트에서 직접 `npm install`하면 안 됨 —
noexec NFS 위에 재설치되며 EACCES로 깨지는 사고가 task-001에서 이미 확인됨) → 설치 후
`package-lock.json`을 NFS로 복사 동기화. `npm audit` 결과 4건(ajv ReDoS moderate, prisma
전이의존 deepmerge-ts stack exhaustion high 3건)은 전부 이번에 추가한 패키지와 무관한 기존
의존성 트리 문제라 이번 작업 범위에서 손대지 않음(참고용 기록).

### 검증 결과

- `npx tsc --noEmit` → 통과(에러 0건)
- `npx eslint .` → 통과(경고 0건, 에러 0건) — 최초엔 신규 테스트 파일에 미사용 `waitFor` import
  경고 1건 있었으나 제거 후 재확인 완료
- `npm test` → **50 suites 전부 통과, 571 tests 중 570 passed + 1 skipped(기존 skip, 이번
  변경과 무관), 신규 4 tests 포함 회귀 없음**
- `npm run build` → 통과(Turbopack 프로덕션 빌드 성공, 16개 페이지 라우트 전부 정상 생성 —
  `/templates`·`/collections/[id]` 등 이번에 수정한 라우트 포함)

### 완료 기준 자체 점검

- [x] 10개 페이지 그룹 전부 반응형·로딩·에러·빈상태 코드 레벨 감사 완료
- [x] 발견된 결함(3건) 최소 침습으로 보강, 나머지는 이미 충분해 손대지 않음
- [x] tsc/eslint/jest/build 전부 통과(위 결과)
- [ ] Reviewer 독립 감사 — 대기

## Reviewer 감사 결과

- [23:05] **독립 감사 완료.** 시작 전 `.claude/agents/reviewer.md`, 이 task 파일 전체("## 목표"
  10개 페이지 그룹 + Developer 진행 기록)를 정독했다. 변경 파일 3개(`templates/page.tsx`,
  `ShareDialog.tsx`, `FilterFields.client.tsx`) 전부와 신규 테스트 파일, `jest.config.js`
  diff, `package.json`의 신규 devDependency 3종을 코드 레벨로 확인했고, developer가
  "손대지 않은 것"으로 분류한 항목들의 근거(task-002/task-004의 명시적 범위 결정)도
  실제 해당 task 파일을 열어 대조했다.

### 중점 감사 항목별 판정

**1. 발견·수정한 결함 3건 — [PASS, 전부 정확].**
- `templates/page.tsx`: 빈 목록 안내 문구가 추가됐고 렌더 조건이 `templates.length > 0`으로
  좁혀진 것을 라인 단위로 확인했다. 로딩(`!templates && !error`)·에러(`error`)·빈목록
  (`length===0`)·정상목록(`length>0`) 4개 분기가 서로 배타적으로 나뉘어 있어 두 상태가
  동시에 표시되는 경우가 없다.
- `ShareDialog.tsx:222`: 채널 선택 행 컨테이너에 `flex-wrap`이 실제로 추가됐음을 확인.
  나머지 요소(수신자 입력, 만료일 선택 등)는 이미 세로 스택(`flex-col`)이라 이번 수정 범위
  밖에서 회귀가 생길 여지가 없다.
- `FilterFields.client.tsx`: `loaded` state가 `!loaded`(로딩 중 문구)와 `loaded && length===0`
  (진짜 빈 상태 문구)을 정확히 분리함을 확인 — 두 조건이 겹치지 않아 깜빡임 재발 경로가 없다.

**2. 신규 RTL 테스트의 실효성 — [PASS, 뮤테이션 테스트로 직접 검증].** 코드 읽기로 "그럴듯해
보인다"에 그치지 않고, `~/.node-local/voicevault`에서 `templates/page.tsx`의 빈 상태 분기를
임시로 되돌려(레포 미수정 — 검증 후 원본과 `diff`로 완전 동일 복원 확인) 신규 테스트만
재실행했다 — **"템플릿이 0건이면 빈 상태 안내 문구를 보여준다" 테스트가 정확히 예상대로
실패**했다(빈 `<ul>`만 렌더된 실제 DOM을 에러 메시지가 그대로 보여줌 — task-012 이전의
정확한 버그 재현). 원복 후 재실행하니 4개 전부 통과 — 이 테스트가 실제로 회귀를 잡아내는
유효한 안전망임을 실증했다. 나머지 3개 테스트(로딩/에러/정상목록)도 상호 배타적 assertion
(`queryByText(...).not.toBeInTheDocument()`)까지 포함해 상태 혼동을 잡아내는 설계임을 확인.

**3. 신규 의존성(`@testing-library/react`/`jest-dom`/`jest-environment-jsdom`) — [PASS].**
`package.json`의 정확한 버전(16.3.2/6.9.1/30.4.1)을 grep으로 확인했고, node-local에
실제로 설치돼 있음(디렉터리 존재)도 확인했다. 버전 하향 조정 사유(Node 20 환경에서
`@testing-library/jest-dom@7.x`/`6.10.0`이 `engines.node>=22`로 EBADENGINE)는 task-006의
`unpdf` 선례와 동일한 판단이라는 developer 설명에 이견 없다 — 신규 개념을 들여온 게 아니라
이미 이 워크스페이스(TheThinker/StockInvest)에서 검증된 표준 조합을 그대로 이식한 것이므로
낯선 패키지 리스크는 낮다. `npm audit`의 기존 4건(ajv/deepmerge-ts)이 이번 추가와 무관하다는
설명도 grep으로 확인(신규 3개 패키지의 의존성 트리에 해당 패키지들이 없음).

**4. `jest.config.js` 변경이 기존 `.ts` 테스트에 영향 없는지 — [PASS, 실행으로 재확인].**
`jsc.transform.react.runtime: 'automatic'` 추가와 `testMatch`에 `.tsx` 패턴 추가 둘 다
확인했다. "기존 `.ts` 테스트는 영향 없다"는 주장을 코드 추론으로만 받아들이지 않고, 전체
테스트 스위트를 3회 연속 재실행해(아래 "독립 재실행") 정확히 developer가 보고한 수치
(50 suites/570 passed+1 skip)와 매번 동일하게 일치함을 확인 — 실행 증거로 뒷받침됐다.

**5. "손대지 않은 것" 목록의 타당성 — [PASS, 표본 검증].** developer가 "이미 충분하다"고
판단해 손대지 않은 페이지들을 전부 다시 읽지는 않았지만(범위가 넓어 표본 확인), 가장
근거가 중요한 주장인 "`/recordings`·`/notebooks` 목록 페이지 부재는 이전 Phase의 명시적
범위 밖 결정"을 실제로 `task-002-phase1-upload-transcribe.md`(357행 "`/recordings` 인덱스
페이지는 이번 task-002 파일 목록에 없어 만들지 않음", 538행 동일 재확인)와
`task-004-phase3-knowledge-db.md`(235행 "UI 스코프는 task 지시(`notebooks/[id]`만, 목록
페이지는 범위 밖)를 문자 그대로 따름")를 직접 열어 대조했다 — **두 차례에 걸쳐 이미
명시적으로 결정된 사항**이 맞다. developer가 이번 라운드에서 임의로 새 페이지를 만들지
않고 "Leader 판단이 필요하면 별도 보고"로만 남긴 처리도 폴리싱 라운드의 스코프(기존 페이지
보강이지 신규 기능 추가가 아님)에 맞는 올바른 판단이다 — 다만 제품 관점에서는 "녹음/노트북을
한눈에 훑어볼 목록 화면이 없다"는 게 실사용성에 영향을 줄 수 있는 사양 공백이라고 보여,
Leader에게 별도 확인을 권고한다(이번 task의 결함으로 등록하지 않음 — Developer 반려 대상
아님, 정보 제공 목적).

### 독립 재실행 (신뢰하지 않고 직접 실행)

- `npx tsc --noEmit`(`~/.node-local/voicevault`) — 0 errors.
- `npx eslint .`(전체) — 0 errors/warnings.
- `npm test` **3회 연속 재실행** — 3회 모두 동일하게 **Test Suites: 50 passed, Tests: 570
  passed + 1 skipped = 571 total, 0 failed.** Developer 보고 수치와 정확히 일치, flake 없음.
- `npm run build`(node-local, Turbopack) — 성공, `/templates`·`/collections/[id]` 등 전체
  라우트 정상 등록 확인.
- **뮤테이션 테스트**(위 2번 항목) — 빈 상태 분기 되돌리면 신규 테스트 실패 재현, 원복 후
  전체 통과 + NFS 원본과 `diff` 완전 동일 확인(레포에 흔적 없음).

### 이슈 리포트 (JSON)

```json
{
  "reviewId": "REV-012",
  "status": "PASS",
  "issues": [],
  "summary": { "critical": 0, "high": 0, "medium": 0, "low": 0 },
  "high_risk_areas": [
    "templates 목록 0건/에러/로딩/정상 4개 상태가 실제 브라우저에서도 코드가 예상한 대로 배타적으로 전환되는지(DB 블로커로 라이브 재현이 어려우면 RTL 테스트 재실행 + 코드 확인으로 대체 가능)",
    "ShareDialog 채널 선택 행이 실제 360px 폭 기기/뷰포트에서 오버플로우 없이 줄바꿈되는지(코드 레벨로는 Tailwind flex-wrap 적용만 확인 가능 — 실제 렌더 시각 검증은 이번 세션 범위 밖과 동일 성격)",
    "FilterFields의 태그 로딩 문구가 실제로 짧게라도 보이는지, 응답 후 정상적으로 태그 목록/빈 상태 문구로 전환되는지"
  ]
}
```

### 종합 판정

**PASS (Critical 0, High 0, Medium 0, Low 0) — 이번 라운드는 이슈 없이 완전 PASS.**
developer가 보고한 3건의 수정 전부 정확했고, 그중 가장 검증 가치가 큰 회귀 테스트(빈 상태
안내 문구)는 뮤테이션 테스트로 실효성까지 실증했다. 신규 의존성 3종은 이 워크스페이스에서
이미 검증된 표준 조합의 재사용이라 낯선 리스크가 없고, `jest.config.js` 변경이 기존 테스트에
영향을 주지 않는다는 주장도 3회 연속 전체 스위트 재실행으로 뒷받침됐다. "손대지 않은 것" 목록
중 가장 확인 가치가 높았던 주장(recordings/notebooks 목록 페이지 부재의 스코프 근거)도 실제
과거 task 파일을 열어 대조해 사실임을 확인했다 — 다만 이건 제품 사양 공백일 수 있어 Leader
참고용으로 별도 언급한다(차단 사유 아님).

QA는 위 `high_risk_areas` 3개를 코드 레벨(+ RTL 테스트 재실행) 검증하면 충분하다 — 실제
브라우저 시각 검증은 이번 세션의 기존 DB 블로커와 동일한 성격의 범위 밖이므로 무리하게
재현을 시도할 필요 없다.

## QA 검증 결과

시작 전 `.claude/agents/qa.md`와 이 task 파일 전체("## 목표", "## Developer 진행 기록"의 3건
수정 내역+RTL 신규 도입 경위, "## Reviewer 감사 결과"의 REV-012)를 정독했다. 아래는 전부
`~/.node-local/voicevault`(먼저 `bash scripts/sync-local.sh`로 NFS `src/`를 최신 동기화한 뒤)에서
직접 실행한 명령과 실제 출력이다. DB 연결·실제 브라우저 시각 확인은 이번에도 실행 불가 —
기존 블로커와 동일 성격이라 정직하게 범위 밖으로 남긴다.

### 1. 신규 컴포넌트 테스트 단독 재실행

```
$ node ./node_modules/jest/bin/jest.js "templates/__tests__/page.test.tsx" --verbose
Test Suites: 1 passed, 1 total
Tests:       4 passed, 4 total
```

로딩("불러오는 중…")·에러("서버 오류")·빈목록("아직 템플릿이 없습니다…")·정상목록(2건 렌더+
"시스템" 배지) 4케이스 전부 통과. Developer/Reviewer 보고와 일치.

### 2. 3건 수정 사항 코드 레벨 직접 확인

- `src/app/(main)/templates/page.tsx` — `templates.length === 0`일 때 "아직 템플릿이 없습니다.
  &quot;새 템플릿&quot;으로 첫 템플릿을 만들어 보세요." 안내 문구 실재, 목록 렌더 조건이
  `templates.length > 0`으로 좁혀져 있음을 라인 단위로 직접 읽어 확인. 로딩/에러/빈목록/정상목록
  4개 조건이 서로 배타적(동시 렌더 불가)임을 확인.
- `src/components/analysis/ShareDialog.tsx:222` — `grep -n "flex-wrap"` 결과
  `<div className="flex flex-wrap gap-2">`로 채널 선택 행에 실제로 적용돼 있음을 확인.
- `src/app/(main)/collections/_components/FilterFields.client.tsx` — `loaded` state가 도입돼
  `!loaded`(로딩 문구 "태그를 불러오는 중…")와 `loaded && tags.length === 0`(진짜 빈 상태
  "아직 생성된 태그가 없습니다.")가 정확히 분리돼 있음을 직접 읽어 확인 — 깜빡임 재발 경로 없음.

3건 전부 Reviewer 보고와 실제 코드가 정확히 일치.

### 3. 전체 jest 재실행(RTL 신규 의존성 도입이 기존 테스트에 회귀 없는지)

```
$ node ./node_modules/jest/bin/jest.js
Test Suites: 50 passed, 50 total
Tests:       1 skipped, 570 passed, 571 total
Time:        2.245 s
```

50 suites 전부 통과, 570 passed + 1 skipped = 571 total, 0 failed. Developer/Reviewer가 보고한
수치와 정확히 일치. 기존 `.test.ts`(node 환경) 테스트가 신규 `.tsx`(jsdom) 테스트 도입으로
영향받지 않음을 확인.

### 4. 전체 회귀(tsc/eslint/jest/build)

```
$ node ./node_modules/typescript/bin/tsc --noEmit
(출력 없음, exit 0)

$ node ./node_modules/eslint/bin/eslint.js .
(출력 없음, exit 0)

$ node ./node_modules/jest/bin/jest.js
Test Suites: 50 passed, 50 total / Tests: 570 passed, 1 skipped, 571 total

$ node node_modules/next/dist/bin/next build
✓ Compiled successfully in 366ms
✓ Generating static pages using 11 workers (16/16)
(exit 0)
```

tsc 에러 0건, eslint 에러/경고 0건, jest 50/50 스위트 통과, build 성공(exit 0, `/templates`·
`/collections/[id]` 등 이번에 수정한 라우트 포함 전체 라우트 정상 생성) — Developer/Reviewer
수치와 전부 대조 일치.

### 5. "손대지 않음" 항목 표본 검증(Developer 주장을 그대로 믿지 않고 직접 코드 확인)

- **`recordings/[id]` + `RecordingDetail.client.tsx`**: `error` state로 별도 에러 화면(빨간
  텍스트), `!data`일 때 "불러오는 중…" 로딩 화면, `inProgress`(UPLOADED/TRANSCRIBING) 동안
  진행률 바(`progressPct`), `FAILED` 상태 전용 안내 문구가 모두 실재함을 직접 읽어 확인. 4개
  분기(에러/로딩/진행중/실패)가 서로 배타적으로 분리돼 있다.
- **`ask/[threadId]` + `AskThread.client.tsx`**: `forbidden`(403 전용 안내), `loadError`(로드
  실패 에러 화면), `messages.length === 0`일 때 빈 상태 안내("녹음·지식에 대해 무엇이든
  물어보세요."), 전송 실패 시 인라인 에러(`error` state, 빨간 텍스트)가 모두 실재. 인용 칩
  목록도 `flex flex-wrap gap-1`이 이미 적용돼 있어 Developer 주장대로 반응형 이슈 없음을 확인.
- **`admin/keys`**: `forbidden`(401/403 전용 화면), `!keys`일 때 "불러오는 중…", `keys.length
  === 0`일 때 "발급된 키가 없습니다.", `error` state(발급/폐기 실패 시 빨간 텍스트)가 모두
  실재함을 확인.

3개 표본 전부 Developer의 "이미 충분하다" 주장이 코드상 사실임을 직접 확인 — 과장이나 누락
없음.

### 결론

```
✅ 검증 통과
실행 결과:
  - 신규 RTL 테스트 단독 재실행: 4/4 통과
  - 3건 코드 수정 직접 확인: 전부 실재·정확
  - 전체 jest 재실행: 50 suites / 570 passed + 1 skipped = 571, 0 failed (2회 확인, flake 없음)
  - tsc --noEmit: 0 errors
  - eslint .: 0 errors/warnings
  - next build: 성공(exit 0), 전체 라우트 정상 생성
  - 표본 3건(recordings/[id], ask/[threadId], admin/keys) 손대지 않음 주장 코드 레벨 검증: 사실
실행 불가(정직하게 범위 밖으로 남김):
  - 실제 브라우저 360px 시각 검증(DB 블로커, 기존 블로커와 동일 성격)
  - DB 연결이 필요한 시나리오
발견된 결함: 0건
```

**Pass.** Reviewer PASS(REV-012, Critical/High/Medium/Low 전부 0건)에 이어 QA 실행 검증도
전부 통과. 코드 레벨 범위(반응형·에러/빈상태) 내에서 task-012는 완료 처리 가능하다고 판단한다.

## 최종 요약 (Leader 작성, 전 역할 완료 후)

**2026-08-26 23:19 완료.** Phase 10(폴리싱) 중 자격증명과 무관한 "반응형·에러/빈 상태" 코드 레벨 범위를 처리했다.

**경위**: Developer가 10개 페이지 그룹 전부와 관련 클라이언트 컴포넌트를 코드 레벨로 감사(브라우저 확인은 DB 블로커로 불가) → 이전 Phase들이 이미 로딩·에러·빈상태를 대부분 일관되게 갖춰놔서 실제 결함은 3건뿐이었음(templates 빈 상태 안내 누락, ShareDialog 360px 모바일 오버플로우, FilterFields 로딩/빈상태 깜빡임) → 과잉 수정 없이 딱 그 3건만 최소 침습으로 수정 → 이 프로젝트 최초로 React Testing Library를 신규 도입(근거 기록, Node 20 호환 위해 jest-dom 6.9.1로 버전 고정)해 회귀 테스트 추가 → Reviewer가 **뮤테이션 테스트**(수정을 되돌려 새 테스트가 실제로 실패하는지 확인)까지 해서 완전 **PASS**(Critical/High/Medium/Low 전부 0건) → QA가 Developer의 "손대지 않음" 주장까지 표본 검증(recordings/[id], ask/[threadId], admin/keys 직접 재확인)하며 **Pass, 결함 0건**.

**Leader 재확인**: `tsc --noEmit`(0 errors)와 `jest`(50 suites/570 passed+1 skip=571)를 직접 재실행해 일치 확인.

**Reviewer/QA가 공통으로 남긴 비차단 참고사항(제품 판단 필요, Leader 기록만)**: `/recordings`·`/notebooks` 단독 목록 페이지가 없다 — task-002/004에서 이미 명시적으로 범위 밖 결정된 사양이지만, "녹음/노트북을 한눈에 훑어볼 화면이 없다"는 실사용성 공백일 수 있다는 의견이 두 역할 모두에서 나왔다. 코드 결함이 아니라 제품 기능 추가 여부이므로 사용자에게 필요 여부를 확인할 만한 항목으로 남긴다.

**남는 것**: `npm audit`에서 발견된 기존 취약점 4건(ajv ReDoS moderate 1, prisma 전이의존 deepmerge-ts stack exhaustion high 3)은 이번 라운드가 만든 문제가 아니고 신규 도입 패키지와도 무관 — 별도 추적 필요(다음 섹션 ACTIVE.md에 기록).

**Phase 10(코드 레벨 폴리싱 범위) = 완료.** 남은 Phase 10 항목(실측 튜닝, pm2+nginx+ufw 배포)은 DB 블로커 해소 및/또는 공유 인프라 변경 승인이 필요해 사용자 확인 대기.
