---
task_id: task-001
title: "Phase 0 — 프로젝트 스캐폴딩 (Next.js·Prisma·OAuth·초대코드·whisper-service·에이전트팀)"
status: done
roles_involved: [leader, developer, reviewer, qa]
related_tasks: []
tags:
  - type/task
  - domain/scaffolding
aliases:
  - phase0
  - 스캐폴딩
created: 2026-08-25
updated: 2026-08-25
---

## 목표 (Leader 작성)

승인된 설계 계획(`/home/brownjeon/.claude/plans/abundant-exploring-eich.md`, v5)의 Phase 0을 구현한다. VoiceVault는 플라우드노트를 벤치마킹한 전사·템플릿분석·지식저장소(Obsidian vault) 앱이며, Google OAuth+초대코드 로그인, LLM은 home-m4-api(`/v1/chat`, Claude CLI 아님), STT는 WhisperX+pyannote 상시 마이크로서비스를 쓴다.

### Phase 0 범위 (Developer 담당)

1. **Next.js 16 초기화** — TypeScript + Tailwind v4, App Router. 포트 3008(`ecosystem.config.js`).
2. **Prisma 1차 스키마** — 계획서 "데이터 모델" 절의 전체 모델(Notebook/Recording(+topic/purpose/issues)/Speaker/Transcript/TranscriptSegment/Template/Analysis/MindMap/Tag/RecordingTag/QaThread/QaMessage/User(+provider/oauthId/role/plan)/Subscription/TokenLedgerEntry/UsageEvent/ExternalApiKey/SmartCollection/KnowledgeSource/KnowledgeSourceTag/ShareLink/ShareLog) — `prisma/schema.prisma` + `prisma/seed.ts`(Owner 계정 시딩, 기본 템플릿 6종은 Phase 2에서 채움).
3. **Google OAuth + 초대코드 게이트** — `shared/auth-oauth/{providers/google.js, core/exchange.js}` import(어댑터·core/state 미사용), `TheThinker/src/lib/oauth/providers.ts` 패턴으로 자체 콜백(`/api/auth/google/callback`)에서 httpOnly 쿠키 세션 발급. `StockInvest/src/lib/auth/{signup-gate.ts, oauth/complete-gate.ts}`를 이식해 env `SIGNUP_INVITE_CODE` 기반 가입 게이트 적용.
4. **`src/lib/ai/llmClient.ts`** — `TradingInvest/src/lib/llm/`의 `HomeM4ApiCaller` 패턴으로 home-m4-api `/v1/chat` 클라이언트.
5. **`whisper-service/` 스켈레톤** — FastAPI, `GET /health`만 구현(모델 로딩은 Phase 1). `requirements.txt`(whisperx, pyannote.audio, fastapi, uvicorn).
6. **`.env.example`** — DB_*(MariaDB), SIGNUP_INVITE_CODE, GOOGLE_CLIENT_ID/SECRET, AI_API_BASE/AI_API_KEY, HF_TOKEN, SMTP_* 등 계획서에 등장하는 환경변수 전부.
7. **`ecosystem.config.js`** — Next.js(voicevault, PORT 3008) + whisper-service(voicevault-whisper, 127.0.0.1:8090) 2개 앱.
8. node_modules는 `~/.node-local/voicevault/`(NFS noexec 회피, 기존 프로젝트 관례).

### 완료 기준
- `npm run dev`로 로그인 화면이 뜨고, 초대코드 없이는 가입이 막히고 유효 코드로는 가입되는 것을 확인.
- `whisper-service`가 기동해 `/health` 200 응답.
- `npx prisma generate`/`migrate`가 에러 없이 통과(NAS MariaDB 접속 정보는 `.env`로만, 실제 DB 연결은 사용자 환경에 따름).

## Developer 진행 기록

<!-- 아래에 - [HH:MM] 형식으로 append -->

- [세션1] `create-next-app`(TS+Tailwind v4+App Router+src-dir)으로 스캐폴딩 생성(대문자 포함 디렉토리명이라 scratch에 `voicevault`로 생성 후 이동), `~/.node-local/voicevault/node_modules`로 node_modules 심볼릭 링크 연결까지 완료. 세션 중단.
- [세션2 재개] 코디네이터 지시로 이어서 진행 — 남은 7개 항목 순서대로 구현.
- [세션2] `prisma/schema.prisma` 작성 — 계획서 v2~v5 반영 전체 22개 모델(User~ShareLog). `npx prisma generate` 통과 확인.
- [세션2] `prisma/seed.ts` — Owner 계정만 upsert(OWNER_EMAIL 기반), 템플릿 시드는 Phase 2로 보류.
- [세션2] Google OAuth + 초대코드 게이트 구현 — `shared/auth-oauth/{providers/google.js, core/exchange.js}` 실제 코드 확인 후 이식. TheThinker `src/lib/oauth/*` 패턴(자체 콜백+httpOnly 쿠키, jose/jsonwebtoken 분리)과 StockInvest `signup-gate.ts`+`oauth/complete-gate.ts`(초대코드 pending 토큰 게이트) 패턴을 결합 — StockInvest의 커스텀 HMAC `token.ts` 대신 이미 쓰는 `jsonwebtoken`으로 pending 토큰 서명(신규 서드파티 도입 안 함). 라우트: `/api/auth/google`, `/api/auth/google/callback`, `/api/auth/pending`, `/api/auth/complete`, `/api/auth/logout`, `/api/auth/me`. 페이지: `(auth)/login`, `(auth)/invite`. `middleware.ts`는 화이트리스트 방식(TheThinker 패턴).
- [세션2] `src/lib/ai/llmClient.ts` — TradingInvest `HomeM4ApiCaller` 패턴 이식(POST /v1/chat, X-API-Key). `kb_collections` 자동주입 미사용 원칙을 주석으로 명시(developer.md forbidden 항목).
- [세션2] `whisper-service/{requirements.txt, main.py}` — `GET /health`만 스텁 구현, 모델 로딩 없음. pip install/실행 검증은 생략(무거운 의존성, 지시사항대로).
- [세션2] `.env.example` — DB(DATABASE_URL, Prisma 표준), SIGNUP_INVITE_CODE, OWNER_EMAIL/NAME, GOOGLE_CLIENT_ID/SECRET, OAUTH_CALLBACK_BASE, AI_API_*, HF_TOKEN, WHISPER_SERVICE_URL, SMTP_*, PORTONE_* 전부 나열.
- [세션2] `ecosystem.config.js` — voicevault(Next, 3008) + voicevault-whisper(uvicorn, 127.0.0.1:8090) 2개 pm2 앱.
- [세션2] **중요 트러블슈팅**: `npm install`을 NFS 루트(node_modules가 심볼릭 링크인 곳)에서 실행하면 npm이 그 심볼릭 링크를 지우고 실제 디렉터리로 재생성해버려(reify 단계) noexec NFS 위에 패키지가 설치되는 사고 재현(esbuild postinstall EACCES로 실측). → `npm install`은 반드시 `~/.node-local/voicevault`(package.json 복사본 보유)에서 실행하고, NFS 루트의 node_modules는 그 결과를 가리키는 심볼릭 링크만 유지하는 방식으로 전환(OdinueAnalysis 문서화된 절차와 동일).
- [세션2] **두 번째 트러블슈팅**: 위 방식으로 설치는 성공했지만 `next build`(Turbopack)가 "Symlink [project]/node_modules is invalid, it points out of the filesystem root"로 실패 — Turbopack은 `turbopack.root` 경계 밖으로 나가는 심볼릭 링크의 resolve를 아예 거부함(TheThinker가 `@workspace/auth-oauth` 단일 패키지에서 이미 겪은 문제와 동일 원인, 이번엔 node_modules 전체에서 발생). → TheThinker와 동일한 최종 해법 채택: `next dev`/`build`/`start`는 반드시 node_modules가 **실제로 존재하는** `~/.node-local/voicevault`에서 실행한다. `scripts/sync-local.sh`를 새로 만들어 `src/`·`public/`·설정 파일을 매 dev/build 실행 전 자동으로 node-local에 동기화(rsync)하도록 `package.json`의 `dev`/`build` 스크립트를 `bash scripts/sync-local.sh && cd $HOME/.node-local/voicevault && next ...` 형태로 변경. `ecosystem.config.js`도 `cwd`를 node-local로 수정. NFS 쪽 `src/`가 유일한 편집 대상(source of truth)이고 node-local은 실행 전용 미러 — **소스를 고친 뒤에는 반드시 `npm run dev`/`npm run build`를 다시 실행해 동기화해야** 반영된다(수동 rsync 불필요, 스크립트가 매번 자동 수행).
- [세션2] `@workspace/auth-oauth` file: 의존성도 상대경로(`file:../shared/auth-oauth`)가 node-local 기준으로는 다른 위치를 가리켜 깨짐 → 절대경로(`file:/home/.../project/shared/auth-oauth`)로 교체 + `.npmrc`에 `install-links=true`(TheThinker와 동일 이유: 심볼릭 링크 대신 실제 파일 복사로 설치해 Turbopack 경계 문제 회피).
- [세션2] 검증 완료: `npx prisma generate`(스키마 통과) / `npx tsc --noEmit`(0 에러) / `npm run build`(NFS 루트에서 실행, sync-local 경유, 성공 — 라우트 10개 전부 정상 등록) / `npm run dev` 기동 후 curl로 `/login`(200), `/`→`/login`(307 리다이렉트), `/api/auth/pending`(쿠키 없이 400 — 게이트 확인), `/api/auth/google`(Google 자격증명 미설정 시 503), `/api/auth/complete`(pending 쿠키 없이 400 — 초대코드 게이트가 OAuth를 안 거치면 절대 통과 못 하는 것 실측 확인) 전부 기대대로 동작.
- [세션2] Next 16의 dev 서버 자동 `AGENTS.md`/`CLAUDE.md` 생성 기능이 node-local 미러에 혼동 파일을 만들어 `next.config.ts`에 `agentRules: false` 추가로 비활성화(NFS 쪽 실제 CLAUDE.md는 전혀 건드려지지 않음, 확인 완료).

## Reviewer 감사 결과

- [세션1] 독립 감사 완료. 감사 대상: `src/lib/{jwt,session,auth,db}.ts`, `src/lib/auth/signup-gate.ts` + `oauth/{config,state,next-path,providers,provider-types,pending,complete-gate,users}.ts`, `src/middleware.ts`, `src/app/api/auth/{google,google/callback,pending,complete,logout,me}/route.ts`, `src/app/(auth)/{login,invite}/page.tsx`, `src/lib/ai/llmClient.ts`, `prisma/schema.prisma`, `.env.example`/`.env`/`.gitignore`, `ecosystem.config.js`, `scripts/sync-local.sh`, `package.json`. 독립 검증: `tsc --noEmit`(node-local, 0 에러) 재실행 확인, `npx prisma validate` 재실행 확인(스키마 valid) — developer 진행기록 주장과 일치.

### 6개 항목별 판정 요약

1. **OAuth 세션 httpOnly 쿠키만 발급** — PASS. `session.ts`/`jwt.ts`가 `Set-Cookie`로만 세션을 싣고, `google/callback/route.ts`가 명시적으로 어댑터의 `?token=` 리다이렉트 경로를 배제(주석 근거 있음). 쿼리파라미터·응답 body에 토큰 노출 코드 없음(grep 확인).
2. **초대코드 게이트가 모든 가입 경로 적용, 우회 경로 부재** — PASS(단, 아래 HIGH 이슈 1건 있음). `POST /api/auth/complete`가 `createOAuthUser`를 호출하는 유일한 코드 경로(grep 확인)이고, `evaluateOAuthCompletion()`이 pending 토큰(서명·만료·emailVerified) → 초대코드 순으로 검증하기 전엔 호출되지 않음. pending 토큰은 오직 `google/callback/route.ts`가 Google 인증 성공 후에만 서명 발급 — pending 토큰 없이 `/api/auth/complete`를 직접 호출하면 `verifyPendingSignup`이 `missing`으로 즉시 400 반환(실측 로그도 developer 기록에 있음). **다만 이 엔드포인트에 시도 횟수 제한이 전혀 없어 무차별 대입에 열려있음 — 아래 이슈 참고.**
3. **`llmClient.ts`가 `kb_collections` 자동주입 미사용** — PASS. `HomeM4ApiCaller.chat()`이 보내는 body는 `{model, messages, options}`뿐이고 `kb_collections` 필드 자체가 코드에 없음. 파일 상단 주석에 우회 허점과 회피 이유 명시.
4. **Prisma 스키마 일관성** — CONDITIONAL(이슈 있음). 22개 모델 전부 계획서와 대응(User~ShareLog). 대부분의 사용자 스코프 모델에 `@@index([userId,...])` 있으나 `SmartCollection`과 `ShareLink.createdBy`에 누락. `Template`(Cascade)↔`Analysis.template`(Restrict) FK 정책 조합이 향후 계정삭제 기능에서 충돌 가능 — 아래 이슈 참고.
5. **middleware.ts 화이트리스트 누락 여부** — PASS. `PUBLIC_PATHS={/, /login, /invite}` + `PUBLIC_PREFIXES=[/shared/]` 외 전 페이지 라우트가 기본 보호. Phase 0에 존재하는 페이지 라우트(`/`, `/login`, `/invite`)와 정확히 일치, 과다/과소 노출 없음. API는 의도적으로 미들웨어 범위 밖(각 라우트 자체 `auth()` 호출) — 이는 설계 문서화가 돼 있으나 향후 phase의 구조적 위험지점이라 `high_risk_areas`에 등록.
6. **.env.example에 실제 시크릿 없음, .env가 .gitignore에 포함** — PASS. `.env.example`은 전부 빈 값/플레이스홀더(`grep`으로 실제 키 패턴 없음 확인). `.gitignore`에 `.env*` 포함되어 `.env`(로컬 테스트용 JWT_SECRET·SIGNUP_INVITE_CODE 등 실값 포함) 커밋 대상에서 제외됨. 단, 이 프로젝트 디렉토리가 아직 git 저장소로 초기화되지 않은 상태(`git status` 시 "깃 저장소가 아닙니다") — git init 시점에 `.gitignore`가 실제로 적용되는지 최초 1회는 재확인 권장.

### 이슈 목록

```json
{
  "reviewId": "REV-001",
  "status": "PASS",
  "issues": [
    {
      "issue": "POST /api/auth/complete(초대코드 검증)에 시도 횟수 제한이 없음",
      "severity": "HIGH",
      "component": "src/app/api/auth/complete/route.ts, src/lib/auth/signup-gate.ts:51-63",
      "risk": "Google 계정만 있으면(무료·즉시 획득 가능) 15분 pending 토큰 창 안에서 SIGNUP_INVITE_CODE를 무제한 시도 가능. 토큰이 만료되면 /api/auth/google을 다시 타면 새 15분 창이 즉시 열려 시도 횟수 총합에 사실상 상한이 없음. checkSignupInvite()의 timingSafeEqualStr()는 타이밍 공격만 막을 뿐 무차별 대입 자체는 막지 못함.",
      "evidence": "signup-gate.ts의 checkSignupInvite()에 실패 카운터/락아웃 없음. complete/route.ts에도 IP 또는 pending-token(providerId) 단위 rate limit 코드가 전혀 없음(grep 'rate' 'limit' 무결과).",
      "recommendation": "IP 또는 pending-token(providerId) 단위로 실패 횟수를 세어 N회(예: 5회) 실패 시 일정 시간(예: 15분) 잠그는 로직을 signup-gate.ts 또는 complete/route.ts에 추가. 최소 방어로 실패마다 지수 백오프 지연이라도 우선 넣을 것을 권장. 메모리 카운터(Map)로 시작 가능 — 이 프로젝트 다른 곳의 'MVP는 Redis 없이 MariaDB 카운터로 시작' 원칙(계획서 '지식 API 게이트웨이' 절)과 동일하게 DB 카운터 테이블로 확장 가능."
    },
    {
      "issue": "SmartCollection 모델에 userId 인덱스 누락",
      "severity": "MEDIUM",
      "component": "prisma/schema.prisma:309-318",
      "risk": "userId로 필터링하는 조회(예: 사용자별 스마트 컬렉션 목록)가 데이터가 늘어나면 풀스캔됨. 다른 사용자-스코프 모델(Notebook/Recording/Template/KnowledgeSource/QaThread/TokenLedgerEntry/UsageEvent/ShareLog)은 전부 @@index([userId,...])가 있는데 SmartCollection만 빠짐.",
      "evidence": "model SmartCollection { ... userId String ... } 블록에 @@index 선언 자체가 없음(다른 모델과 대조해 확인).",
      "recommendation": "`@@index([userId])` 추가."
    },
    {
      "issue": "ShareLink.createdBy 인덱스 누락",
      "severity": "MEDIUM",
      "component": "prisma/schema.prisma:352-365",
      "risk": "recordingId에는 인덱스가 있지만 '내가 만든 공유 링크 목록/폐기 관리'처럼 createdBy로 조회하는 화면(Phase 8)이 풀스캔됨.",
      "evidence": "model ShareLink 블록에 @@index([recordingId])만 있고 createdBy용 인덱스 없음.",
      "recommendation": "`@@index([createdBy])` 추가."
    },
    {
      "issue": "Template(Cascade)↔Analysis.template(Restrict) FK 정책 조합이 향후 계정삭제 기능과 충돌 가능",
      "severity": "MEDIUM",
      "component": "prisma/schema.prisma:139-174 (Template.user relation, Analysis.template relation)",
      "risk": "User 삭제 시 그 사용자의 커스텀 Template도 Cascade로 함께 삭제되도록 돼 있는데, Analysis→Template 관계는 Restrict라 해당 Template을 참조하는 Analysis가 (같은 User 삭제 트랜잭션 안에서 Recording→Analysis 경로로 아직) 삭제되지 않은 시점에 Template 삭제가 시도되면 InnoDB가 두 cascade 경로의 처리 순서를 보장하지 않아 FK 제약 위반으로 User 삭제 자체가 실패할 수 있음. Phase 0엔 삭제 라우트가 없어 지금 당장 재현되지 않음(블로킹 아님) — Phase 9 회원탈퇴/구독해지 등에서 실제 계정 삭제 기능을 만들 때 재확인 필요.",
      "evidence": "Template.user: onDelete: Cascade / Analysis.template: onDelete: Restrict — 두 선언 병기 확인.",
      "recommendation": "지금 당장 스키마를 바꿀 필요는 없음. 다만 향후 사용자 삭제 기능 설계 시 애플리케이션 트랜잭션에서 Analysis를 먼저 명시적으로 처리(삭제 또는 템플릿 참조를 시스템 기본 템플릿으로 치환)한 뒤 Template을 삭제하는 순서를 강제할 것. agent-vault 30-Knowledge/decisions에 이 트레이드오프를 기록해두는 것을 권장."
    },
    {
      "issue": "timingSafeEqualStr()가 signup-gate.ts와 oauth/state.ts에 동일 로직으로 중복 정의됨",
      "severity": "LOW",
      "component": "src/lib/auth/signup-gate.ts:21-25, src/lib/auth/oauth/state.ts:63-67",
      "risk": "코드 중복 — 향후 한쪽만 수정되면(예: 해시 알고리즘 교체) 다른 쪽이 구식 로직으로 남을 위험.",
      "evidence": "두 파일에서 SHA-256 고정 길이화 + timingSafeEqual 로직이 글자 그대로 동일.",
      "recommendation": "공용 crypto 유틸(예: src/lib/crypto/timingSafe.ts)로 추출해 양쪽이 import."
    },
    {
      "issue": "package.json의 prisma.seed 설정이 deprecated된 package.json#prisma 필드 사용",
      "severity": "LOW",
      "component": "package.json (\"prisma\": {\"seed\": ...})",
      "risk": "Prisma 7에서 제거 예정 — `prisma validate`/`generate` 실행 시마다 경고 출력(기능 영향 없음, 향후 마이그레이션 필요).",
      "evidence": "npx prisma validate 실행 시 'The configuration property package.json#prisma is deprecated...' 경고 확인.",
      "recommendation": "급하지 않음. Phase 1 이후 여유 있을 때 prisma.config.ts로 이전 고려."
    },
    {
      "issue": "middleware.ts가 페이지만 보호하고 /api/*는 각 라우트 자체 책임 — 향후 phase 구조적 위험지점",
      "severity": "LOW",
      "component": "src/middleware.ts:41-46 (matcher), 향후 추가될 src/app/api/** 전반",
      "risk": "Phase 0 시점엔 미보호 데이터 라우트가 없어 문제 없음. 그러나 Phase 1+에서 데이터 API가 늘어날 때 특정 라우트에서 auth() 호출을 빠뜨리면 그 즉시 조용한 인증 우회가 생기는 구조 — 미들웨어가 잡아주지 못함(의도된 설계, 주석에 명시돼 있음).",
      "evidence": "middleware.ts matcher가 '/((?!api|_next/static|_next/image|favicon.ico).*)'로 api 전체를 명시적으로 제외.",
      "recommendation": "지금 당장 조치 불필요(설계 의도). QA가 매 Phase 종료 시 신규 API 라우트 목록에 auth() 호출 여부를 grep으로 점검하는 항목을 체크리스트에 상시 포함할 것을 권장 — high_risk_areas에 등록."
    }
  ],
  "summary": { "critical": 0, "high": 1, "medium": 3, "low": 3 },
  "high_risk_areas": [
    "POST /api/auth/complete에 초대코드 시도 횟수 제한이 없음 — QA가 유효/무효 코드 각 1회 테스트만으로는 이 갭을 드러내지 못함, 별도로 인지하고 있을 것",
    "pending 토큰 쿠키 없이 /api/auth/complete를 직접 POST하면 400으로 거부되는지 QA 재확인 권장(developer 기록엔 실측했다고 되어 있으나 reviewer가 코드 경로로만 검증, curl 재현은 QA 권장)",
    "Owner seed 계정이 초대코드 없이 최초 로그인되고, 재로그인 시에도 role=OWNER가 유지되는지 QA 실행 검증 필요(seed.ts와 users.ts 코드 분석상으로는 정상이나 실제 Google 계정으로 미검증)",
    "향후 phase에서 신규 API 라우트 추가 시 middleware가 보호해주지 않으므로 auth() 호출 누락 여부를 매 phase 종료 시 재확인"
  ]
}
```

### 판정: **PASS**

Critical 0건 + High 1건 → 판정 기준(Critical 0 + High ≤1)에 따라 PASS. QA 단계 진행 가능.

**Developer 권고(선택, 블로킹 아님)**: 위 HIGH 이슈(초대코드 무차별 대입 방어 부재)는 Phase 0 완료 기준(로그인 화면 노출, 게이트 동작)에는 영향 없어 지금 당장 블로킹은 아니지만, 실제 운영 노출 전(Phase 8~10 배포 전)에는 반드시 처리 권장. MEDIUM 인덱스 2건은 스키마 마이그레이션 비용이 매우 낮으므로 다음 스키마 변경(Phase 1) 때 함께 반영하는 것을 권장.

## QA 검증 결과

- [세션1] 실행 기반 검증 완료. `npm run dev`(NFS 루트에서 실행 → `scripts/sync-local.sh`가 `~/.node-local/voicevault`로 동기화 후 그쪽 cwd에서 `next dev -p 3008` 기동)로 실제 프로세스 기동 확인(`✓ Ready in 209ms`), 검증 종료 후 프로세스 정리(kill) 완료.

### 실행 결과

```
GET  /login                                  → 200
GET  /  (Cookie 없음)                        → 307 Temporary Redirect, location: /login
POST /api/auth/complete (pending 쿠키 없음)  → 400 {"ok":false,"error":"인증 정보가 만료되었습니다..."}
GET  /api/auth/pending  (쿠키 없음)          → 400 {"ok":false,"error":"missing"}
GET  /api/auth/google   (Google 자격증명 미설정) → 503 {"error":"Google OAuth is not configured"}
npx prisma generate     → 성공 (경고 1건: package.json#prisma deprecated — Reviewer가 이미 LOW로 기록한 것과 동일 건, 신규 아님)
npx tsc --noEmit (node-local) → 0 에러
```

### HIGH 이슈 재현 확인 (REV-001 — "POST /api/auth/complete 시도 횟수 제한 없음")

고치지 않고 **실제 재현 여부만** 확인 목적으로, `.env`의 `JWT_SECRET`(로컬 테스트값)을 이용해 `signPendingSignup()`과 동일한 payload 구조(`{i,e,nm,av,v,r}`)로 유효한 `vv_oauth_pending` 쿠키를 직접 서명해 만든 뒤(Google OAuth 없이 재현 가능함 자체가 이미 설계상 의도된 것 — pending 토큰은 순수 JWT라 이메일 인증 여부만 검증하지 시도 주체를 별도 식별하지 않음), 동일 pending 토큰으로 `POST /api/auth/complete`에 잘못된 `inviteCode`를 10회 연속 전송:

```
시도 1~10 전부: HTTP 403 {"ok":false,"error":"초대 코드가 올바르지 않습니다"}
```

10회 전부 즉시 403으로 응답했고 지연·잠금·경고 없이 11번째 시도도 동일하게 허용되는 상태 — Reviewer가 기록한 HIGH 이슈가 **실제로 재현됨을 실행으로 확인**. (계정 생성까지는 유발하지 않기 위해 정답 코드는 전송하지 않음 — 브루트포스 자체가 차단되지 않는다는 사실 확인에는 오답 반복만으로 충분하고, 로컬 DB에 불필요한 테스트 유저를 남기지 않기 위함.) Phase 0 완료 기준(로그인 화면 노출·게이트 동작)에는 영향 없어 **Fail 사유로 취급하지 않음** — Reviewer/Developer가 이미 "블로킹 아님, Phase 8~10 배포 전 처리 권장"으로 합의한 항목.

### whisper-service

`whisper-service/main.py` 직접 읽음 — `GET /health` 라우트가 `@app.get("/health")` + `def health() -> dict[str, str]: return {"status": "ok"}`로 실제 정의돼 있음 확인. pip install/기동 실측은 지시사항대로 생략(무거운 의존성, Developer도 Phase 0에서 동일하게 생략).

### git / .env

- `git status` 실행 시 "깃 저장소가 아닙니다"(파일 시스템 경계에서 중지) — VoiceVault 디렉토리가 아직 git 저장소로 초기화되지 않은 상태 재확인(Reviewer 기록과 일치).
- `.gitignore`에 `.env*` 패턴 존재 → `.env`가 커밋 대상에서 제외되는 규칙 자체는 존재함을 확인. 다만 git 저장소가 없어 `git check-ignore` 등으로 실제 무시 여부를 커밋 시점에 검증하는 것은 이번 세션에서 불가능 — Reviewer 권고대로 **git init 시점에 1회 재확인 필요** 항목으로 이월.

### 환경 제약으로 미검증 (결함 아님, 참고용 기록)

- Reviewer `high_risk_areas`의 "Owner seed 계정이 초대코드 없이 로그인되고 role=OWNER 유지" 항목: `.env`에 `GOOGLE_CLIENT_ID`/`GOOGLE_CLIENT_SECRET`이 비어 있어(`GET /api/auth/google` → 503 `NOT_CONFIGURED`) 실제 Google 계정을 통한 e2e 로그인 자체가 이번 환경에서 불가능. 코드 경로 분석(seed.ts/users.ts)까지는 이번 QA 범위 지시사항에 포함되지 않아 미수행. 다음 세션에서 실제 Google 자격증명이 채워지면 재검증 필요.

### 도메인 체크리스트 (Phase 0 범위 내)

- [x] `SIGNUP_INVITE_CODE` 게이트: pending 토큰 없이는 `/api/auth/complete` 400, 잘못된 코드는 403 — 차단 확인
- [x] OAuth 세션 쿠키: 이번 세션에서 실제 세션 발급까지는 못 갔으나(Google 자격증명 없음), `setSessionCookie` 호출부가 응답 body에 토큰을 싣지 않는 구조는 Reviewer 코드 감사로 이미 PASS — 재검증 범위 아님
- [x] `/health`(whisper-service) 라우트 정의 확인(코드 리딩)
- [x] `npx prisma generate` / `npx tsc --noEmit` 재확인 — 통과
- [x] `.env` / `.gitignore` / git 초기화 상태 확인

### 결과

```json
{ "taskId": "task-001", "status": "DONE", "deliverables": [], "blockers": [], "risk_level": "LOW" }
```

```
✅ 검증 통과
실행 결과: npm run dev 기동 성공(/login 200, / → /login 307), 초대코드 게이트(pending 없음 400, 잘못된 코드 403) 실행 확인, prisma generate/tsc --noEmit 통과, whisper-service /health 라우트 코드 확인, .env가 .gitignore(.env*)로 커밋 제외됨(git 미초기화 상태라 최종 확인은 git init 시점으로 이월)
도메인 체크리스트: 인증/가입 ✅ (Owner e2e 로그인은 Google 자격증명 부재로 환경상 미검증, 결함 아님) · whisper-service ✅(코드 확인) · Prisma/TS ✅
발견된 결함: 0건 (Critical/High 신규 결함 없음)
비고: Reviewer REV-001 HIGH 이슈(초대코드 무차별 대입 미차단)는 실행으로 재현 확인됨 — 다만 Phase 0 완료 기준 밖의 기존 합의 사항이라 Fail로 집계하지 않음. Developer/Leader는 Phase 8~10 배포 전 처리 여부를 계속 추적할 것.
```

## 최종 요약 (Leader 작성, 전 역할 완료 후)

**Phase 0(스캐폴딩) 완료.** Developer → Reviewer(PASS) → QA(Pass) 순환 전부 통과.

- Next.js 16+Prisma(22개 모델)+Google OAuth/초대코드 게이트+home-m4-api LLM 클라이언트+whisper-service 스켈레톤+에이전트팀 5인 구성까지 계획서(v5) Phase 0 범위 전부 구현됨.
- NFS noexec+Next 16 Turbopack이 프로젝트 밖 심볼릭 링크를 거부하는 문제를 TheThinker와 동일한 방식(`~/.node-local/voicevault` 실행 미러 + `scripts/sync-local.sh` 자동 동기화)으로 해결 — 이후 세션에서도 `npm run dev`/`build`는 NFS 루트에서 그대로 실행하면 된다(수동 조치 불필요).
- `npm run dev`/`prisma generate`/`tsc --noEmit` 전부 정상, 로그인 화면·초대코드 게이트(pending 없이 400, 오답 403)가 실행으로 확인됨.

**남겨진 항목(블로킹 아님, 다음 단계에서 추적)**
1. **[HIGH, 실행 재현 확인됨]** `POST /api/auth/complete`(초대코드 검증)에 시도 횟수 제한이 없어 무제한 무차별 대입이 가능하다. 실운영 노출 전(Phase 8~10 배포 전)까지는 반드시 IP/토큰 단위 실패 카운터+락아웃을 추가해야 한다.
2. **[MEDIUM]** `SmartCollection`, `ShareLink.createdBy`에 `@@index` 누락 — Phase 1 스키마 변경 때 함께 추가.
3. **[MEDIUM]** `Template`(Cascade)↔`Analysis.template`(Restrict) FK 조합이 향후 계정삭제 기능(Phase 9)과 충돌할 수 있음 — 계정 삭제 기능 설계 시 Analysis를 먼저 처리하는 순서를 코드로 강제할 것.
4. Google OAuth 자격증명이 아직 없어(`.env`가 로컬 테스트값) 실제 Google 로그인·Owner 계정 e2e는 미검증 — 사용자가 Google Cloud Console에서 OAuth 클라이언트를 발급해 `.env`에 채워야 다음 검증이 가능하다.
5. `whisper-service`는 코드(`/health` 스텁)만 있고 `pip install`/실행 검증은 아직 안 함(Phase 1에서 WhisperX 파이프라인 구현 시 함께 진행).
6. 프로젝트가 아직 git 저장소로 초기화되지 않음 — `git init` 시 `.env`가 실제로 무시되는지 1회 재확인 필요.
7. 홈서버 운영자가 해야 할 것(사용자 액션): home-m4-api API 키 발급(`HOME-SERVER_CONFIG/docs/ai-api-integration.md` §1), HuggingFace에서 `pyannote/speaker-diarization-3.1` 라이선스 동의(HF_TOKEN 발급 전 필요, Phase 1 착수 전).

**다음 작업**: Phase 1(업로드+전사+화자분리+부가정보 입력). 착수 전 위 4·7번(Google OAuth 자격증명, home-m4-api 키, HF_TOKEN)이 준비되면 훨씬 수월하게 실측 검증까지 진행할 수 있다.
