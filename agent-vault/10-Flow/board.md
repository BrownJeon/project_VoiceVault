---
tags:
  - type/board
---
# 칸반 보드

## Backlog
- Phase 9 실 PG 연동(사용자의 PG 계약·사업자 등록 완료 후 별도 라운드)
- Phase 10 폴리싱·배포

## Todo

- **★ `/profile`「영구 삭제」 200 경로 미검증** — `DELETE /api/profile/data`의 성공 경로를 아무도
  실행한 적이 없다(라이브 DB에 재생성 불가 실녹음이 있어 실행이 곧 삭제). 사용자에게 "배포하되
  누르지 않기"로 안내된 상태. **전용 테스트 계정**에 녹음·분석·벡터를 심고 돌려 DB·파일·Qdrant
  일관 삭제를 확인할 것. **Owner 계정으로 절대 실행 금지** → [[task-023-mobile-ux-round]]

- **선독 순서 뮤테이션 테스트가 `test.skip` 상태** — mock이 상태를 갖지 않아 순서를 깨뜨려도
  통과했다(Leader 실측). 순서 자체는 소스·Reviewer·Leader가 확인했으나 **앞으로 누가 바꿔도
  CI가 못 잡는다.** 통합 테스트 또는 Prisma 클라이언트 기반으로 재작성 필요
  → `src/app/api/profile/data/__tests__/route.test.ts`

- **실기기(갤럭시 S26 플러스) 육안 확인** — 라운드 A·B·C 전부 코드·빌드 검증만 거쳤다.
  확인 항목 목록은 [[task-023-mobile-ux-round]]의 각 라운드 절 참조

- **고아 RUNNING × 409 가드 상호작용** — 고아 `Analysis.status='RUNNING'`이 같은 템플릿의 재분석을
  **영구히 409로 차단**한다(`analyze/route.ts:116`의 중복 가드가 RUNNING 존재만 봄). 표시 계층으로는
  못 고친다. 고아 정리 라운드에 ①STALL 초과 RUNNING을 FAILED로 마감하는 정리 배치, 또는
  ②가드가 `createdAt < now − ANALYSIS_STALL_MS`인 RUNNING을 차단 근거에서 제외 중 하나가 반드시 포함돼야 함
  (분석 상한이 결정적 20분이라 이중과금 위험 없음) → [[task-023-roundC-progress-spec]] §3-4

- **전사 편집 중 키 입력 1회마다 전 세그먼트 리렌더** — `TranscriptEditor`의 `draftText`가 부모 상태라
  524세그먼트에서 키 입력당 React 재조정이 전부 돈다. **실측(jsdom): n=524 중앙값 17.4ms·최대 57.3ms
  vs n=20 0.8ms — 22배.** 해법은 세그먼트 행을 `React.memo`로 분리(신규 의존성 0). task-023 라운드 B
  Developer가 B-7 측정 중 발견해 에스컬레이션했고, **컴포넌트 구조 변경이라 그 라운드에서 의도적으로
  제외**(표현 계층 감사에 섞으면 리뷰 표면이 흐려짐). 실기기 체감 확인 후 착수 판단
  → [[task-023-mobile-ux-round]]

- 세그먼트 동시 수정 시 fullText lost update 가능성(미검증 관찰, 선행 결함) — 재현 확인 후 판단
- whisper `max_memory_restart: 8G`의 60분 녹음 적정성 재확인
- 분석 경로 구조 전환 검토(≈520초 대 nginx 600초, 여유 80초 — 값 조정의 천장)

- 라이브 브라우저 E2E 전수 검증(52개 시나리오, 11개 파트) → [[task-014-live-browser-e2e]]
  - **task-015 완료 후 진행**(A안 — 개선된 화면까지 한 번에 검증해 재테스트 중복 제거)

## Doing

_(없음)_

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
