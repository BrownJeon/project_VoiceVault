---
tags:
  - type/board
---
# 칸반 보드

## Backlog

> **잔여 작업 전체는 [[task-024-post-023-backlog]]에 정의돼 있다** — 우선순위·착수 조건·선결 요건 포함.
> 아래는 그 요약이며, 상세는 반드시 그 문서를 볼 것.

**C군 — 실측 없이는 판단 불가**
- C-1 전사 24k자 절단 ↔ LLM 타임아웃 (**묶어서 결정**, analyst 영역)
- C-2 `mindmap`·`ask`·`share` 동기 경로 — **실측이 아예 없다**
- C-3 whisper `max_memory_restart: 8G`의 60분 적정성 (35분은 통과, 피크 미기록)
- C-4 diarize 계수 수집 — 라운드 C 로그가 **자동으로 쌓이는 중**. 표본 2건 이상이면 잠정 임계 확정

**D군 — 정합성·기술 부채**
- D-2 전사 편집 키 입력당 전 세그먼트 리렌더(22배, 실측 완료) — B-1 체감 확인 후 착수 판단
- D-3 세그먼트 동시 수정 lost update — **재현 여부부터**
- D-4 분석 실패 시 녹음 삭제 환불 계약 불일치
- D-5 `formatter.ts`/`schemaValidate.ts` ajv 로직 중복
- D-6 npm audit 4건(전이 의존, 상위 업그레이드 대기 — 정기 재확인만)

**E군 — 외부 조건 대기 (지금 할 것 없음)**
- 실 PG(포트원) 연동 — 사용자 계약·사업자 등록 후. 구조 설계는 [[task-010-phase9-billing-structure]] 완료
  - **★ 선행 조건(2026-08-30 확정)**: 실 TOKEN 사용자를 받기 **전에** `Analysis`/`Recording`에
    차감 스탬프(`chargedTokens Int?` + `chargePlan String?`, nullable 추가 = `prisma db push` 무중단,
    롤백은 컬럼 drop)를 도입할 것. task-025의 환불 재구성은 plan·cost를 **추론**하는데, 그 추론이
    틀릴 수 있는 창(plan 변경·가격 개정·STT ±1 VVT 경계)이 남아 있다. OWNER 단독인 지금은 실피해가
    0이지만 TOKEN 사용자가 생기면 곧바로 금전 오차가 된다 → [[task-025-cleanup-spec]] §3-4·§3-5
- HOME-SERVER_CONFIG 저장소-실서버 드리프트 — **VoiceVault 범위 밖**

## Todo

> 권장 착수 순서: **A-1 → A-3 → A-2+D-1 → A-4**, B-1은 사용자 협조 대기이므로 **병행**한다.

- **★ A-1 고아 `RUNNING` × 409 가드 — 재분석이 영구히 막힌다** 🔴
  분석 중 pm2 재기동 → `Analysis`가 `RUNNING`으로 영원히 남음 → 중복 가드가 RUNNING 존재만 보므로
  **그 템플릿은 다시는 분석 불가**(버튼이 그냥 비활성으로 보임). 라운드 C는 **표시만** 했고
  빠져나갈 길이 없어 "다시 실행하세요"라고 안내조차 하지 않는다. 해법: ①STALL 초과 RUNNING을 FAILED로
  마감하는 정리 배치, 또는 ②가드가 시효 지난 RUNNING을 차단 근거에서 제외(분석 상한이 결정적 20분이라
  이중과금 위험 없음). **`TRANSCRIBING` 고아도 같은 구조 — 함께 처리**
  → [[task-024-post-023-backlog]] A-1 · [[task-023-roundC-progress-spec]] §3-4

- **★ A-3 자동복구 등록부에 VoiceVault 미등록** 🟠
  **실측 확인(08-29)**: `HOME-SERVER_CONFIG/servers/linux/autostart/projects.json`에 6개만 있고
  VoiceVault가 없다. `pm2 dump`에는 있어 `resurrect`로는 뜨지만 **5분 순찰·헬스체크 대상이 아니다.**
  이 워크스페이스가 **네 번 겪은 "pm2 online인데 무응답" 사고의 유일한 사각지대.**
  `health_path`는 `/`가 307이라 `/login` 등으로 확정 필요. `voicevault-whisper`는 모델 로딩 지연
  오탐 주의 → [[task-024-post-023-backlog]] A-3

- **★ A-2 `/profile`「영구 삭제」 200 경로 검증** 🔴 (+ **D-1** 선독 순서 뮤테이션 재작성을 **함께**)
  프로덕션에 **성공 경로를 아무도 실행해 본 적 없는 파괴적 버튼**이 있다. 사용자에게 "누르지 않기"로
  안내된 상태. **전용 테스트 계정**에 녹음·분석·벡터·vault를 심고 200 경로를 돌려 DB·파일·**Qdrant**가
  일관되게 지워지는지, 보존 대상이 남는지, 멱등 재실행이 수렴하는지 확인.
  **⛔ Owner 계정(`ifries8611@gmail.com`)으로 절대 실행 금지.**
  D-1: 선독 순서 뮤테이션이 `test.skip`이라 **누가 순서를 바꿔도 CI가 못 잡는다** — 같은 픽스처를 쓰므로
  묶어서 통합 테스트로 재작성 → [[task-024-post-023-backlog]] A-2·D-1

- **A-4 Qdrant 자동 백업 cron 부재** 🟠 (home-m4-api 소관)
  KB 벡터가 백업되지 않고 있다. VoiceVault 관점 완화책은 **재색인** — 원본이 DB·파일에 있어 재생성
  가능하다. **재색인 스크립트 존재 여부를 먼저 확인**하고 없으면 그게 이 항목의 실제 작업
  → [[task-024-post-023-backlog]] A-4

- **B-1 실기기(갤럭시 S26 플러스) 육안 확인** 🟠 — **사용자 협조 필요, 병행**
  라운드 A·B·C·D 전부 코드·빌드 검증만 거쳤다(이력 0회). 08-28에 "코드상 맞지만 실제로는 안 되는"
  사례가 하루 일곱 번 나온 프로젝트다. **정적 분석으로 판단 불가한 항목 7가지**(네이티브 file·select,
  최초 스크롤 점프, ZIP 다운로드 시작, 104MB ↔ nginx `send_timeout` 60초, 전사 ✏️ 터치, 인용 chip 모양,
  배지 정렬) → [[task-024-post-023-backlog]] B-1

- **B-2 라이브 브라우저 E2E 52시나리오** 🟡 — 소유 세션 `voicevault-b6` 조율 필요.
  task-023으로 화면이 크게 바뀌어 시나리오 갱신 선행. **B-1 이후 권장** → [[task-014-live-browser-e2e]]

## Doing

- **task-025 고아 `RUNNING` 정리 (백로그 A-1)** — Analyst 사양 확정([[task-025-cleanup-spec]]),
  Leader 판정 3건 완료, Developer 구현 중 → [[task-025-orphan-running-cleanup]]

## Review

## Done

- **task-023 라운드 D(항목 1 프로필·결제 표기·데이터 내보내기/삭제)** — 사용자가 잘린 요구를
  「서버 저장 유지 + 내보내기 제공」으로 확정. `/profile` 신설, **스키마 변경 0**, 동기 스트리밍
  ZIP(at-rest 산출물 없음 = "URL만 알면 받아지는" 문제 원천 차단). 기존 결함 2건 동시 수정
  (죽은 `BILLING_URL`, 조회가 일으키던 구독상태 lazy 전이). Analyst→Developer→Reviewer 조건부PASS
  →QA(**PASS 기각 후 재작업**)→사용자 배포 승인. 배포 `30ea242` → [[task-023-mobile-ux-round]]

- **task-023 라운드 C(항목 6 분석 진행률·7 전사 진행내역)** — "80% 침묵"(화자분리 18분 동안 설명 없음)이
  실질 대상. `progressPct`·`durationSec` 역산으로 **스키마 변경 0**, 서버 DB 쓰기 증가 0. 무한 폴링 차단 +
  고아 `UPLOADED` 앵커 폴백. Analyst 사양→Developer→Reviewer 완전PASS→QA PASS. 배포 `c838187`,
  jest 97스위트 **1192통과**(순수함수 90케이스, 결합 반증 확인) → [[task-023-mobile-ux-round]]

- **task-023 라운드 B(항목 2 모바일 전면 대응)** — 갤럭시 S26+ 412px 기준. 드로어 네비(포커스 계약 포함)·
  sticky 헤더·44px 터치 대상 147곳·가로 스크롤 격리·`content-visibility`(가상화는 Ask 인용 딥링크 계약
  때문에 기각). Developer→Reviewer(조건부→완전PASS)→QA PASS. 배포 `be9deb0`,
  jest 96스위트 **1102통과**(드로어 회귀 12개 추가) → [[task-023-mobile-ux-round]]

- **task-023 라운드 A(항목 3 가독성·4 카드전체클릭·5 복귀버튼·8 상세배치)** — 시맨틱 색 토큰 9종으로
  전 화면 전환(36파일), stretched-link, BackLink, 상세 재배치. Developer→Reviewer(조건부→완전PASS)
  →QA(FAIL 기각→PASS). 배포 `db4d30c`, 라이브 CSS에서 토큰 라이트/다크 양쪽 값 실측 확인
  → [[task-023-mobile-ux-round]]

- 템플릿 분석 비동기 전환(fire-and-forget+폴링) — 220.9초→응답 1.7초, 중복 409 → [[task-022-async-analysis]]
- LLM 예산 실측 반영 + llmClient node:http 전환(undici 300초 5번째 인스턴스) → [[task-021-llm-timeout-and-silent-failure]]

- LLM 타임아웃을 작업량에서 유도 + 조용한 실패 제거 + REV-017 L-1 — 배포·실측(추천 49.5초, 옛 60초 상한에 임계) → [[task-021-llm-timeout-and-silent-failure]]

- 세그먼트 수정 API 트랜잭션 예산(같은 계열 4번째) — 배포·실측 검증(524세그먼트 수정 2.31초) → [[task-020-segment-edit-tx-budget]]
- 긴 녹음 DB 저장 트랜잭션 타임아웃(P2028) — 작업 축소+예산 유도, 라이브 실측 elapsed=1781ms/budget=75720ms → [[task-019-transaction-timeout]]
- 긴 녹음이 5분에 끊기던 문제(undici headersTimeout) — fetch→node:http 전환 → [[task-018-fetch-headers-timeout]]
- knowledge-vault 계정별 경로 분리(files/voicevault/users/<userId>/) → [[task-017-per-user-vault]]
- 화자분리(pyannote) 활성화 + 업로드 경로 전체 FAILED 결함 해소 → [[task-016-diarization-enable]]

- 화자분리(pyannote) 활성화 — HF_TOKEN 배선·torch2.8 비호환 해결, 실음원 3화자 식별 검증. 업로드 경로 전체 FAILED 결함 동시 해소 → [[task-016-diarization-enable]]

- CRUD 완결성 개선 IMP-001~007 전항목(녹음삭제·템플릿/지식소스/태그/Ask UI·전사수정·로그인딥링크) — Reviewer 2라운드 PASS→QA PASS→배포(0cb14ce) → [[task-015-crud-completeness]]

- Phase 0 스캐폴딩 → [[task-001-scaffolding]]
- Phase 1 업로드+전사+화자분리+부가정보 입력 → [[task-002-phase1-upload-transcribe]]
- Phase 2 템플릿 분석 → [[task-003-phase2-templates]]
- Phase 3 지식저장소 DB → [[task-004-phase3-knowledge-db]]
- Phase 4 Obsidian Vault 동기화 → [[task-005-phase4-obsidian-vault]]
- Phase 5 외부 지식 주입(KnowledgeSource) → [[task-006-phase5-knowledge-source]]
- Phase 6 지식 API 게이트웨이 → [[task-007-phase6-knowledge-api]]
- Phase 7 Ask Q&A → [[task-008-phase7-ask-qa]]
- Phase 8 Mind Map+Export+공유(멀티채널) — QA 위조 정정 경위 포함, 최종 진짜 QA Pass → [[task-009-phase8-mindmap-export-share]]
- Phase 9 결제 구조 설계(실 PG 연동은 보류) — Analyst→Developer→Reviewer(1차PASS→HIGH/MEDIUM 즉시수정→뮤테이션테스트 최종PASS)→QA Pass → [[task-010-phase9-billing-structure]]
- 배포 전 하드닝(numSpeakers상한·초대코드rate-limit 등 HIGH 2건+MEDIUM 5건) — Developer→Reviewer PASS→QA Pass → [[task-011-pre-deploy-hardening]]
- Phase 10 폴리싱(반응형·에러/빈상태, 코드 레벨) — Developer→Reviewer 완전PASS→QA Pass → [[task-012-phase10-polish]]
- [긴급] 로그인 후 랜딩 404+네비게이션 부재 수정 — 실제 첫 라이브 로그인에서 발견, Developer→Reviewer 완전PASS→QA Pass, pm2 라이브 재검증 완료 → [[task-013-nav-and-list-pages]]
