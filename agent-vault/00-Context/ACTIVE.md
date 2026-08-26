---
project: VoiceVault
updated: 2026-08-26
tags:
  - type/context
---
# 현재 상태

## 🟢 Phase 0~9(결제 구조 설계 범위) 완료 (2026-08-26 21:14)

Phase 8 사건(QA 위조 발견·정정, htmlSanitize.ts HIGH 2건 수정)은 [[task-009-phase8-mindmap-export-share]]에 전체 경위 보존. Phase 9는 사용자가 "결제 구조만 먼저 설계, 실 PG 연동은 보류"를 선택해 그 범위로 완료 — 경위는 [[task-010-phase9-billing-structure]].

**Phase 9 요약**: Analyst가 과금 모델(VVT=서버 busy time 배급권, 원가~1~1.5 KRW/액션) 설계 → Developer 구현 → Reviewer 1차 PASS(High1: 웹훅 이중지급 잠금없음/Medium1: customerId 오가정) → 이 세션 관례대로 즉시 수정 지시 → Developer 수정 → Reviewer가 **뮤테이션 테스트**(잠금 코드를 실제로 끄고 켜서 회귀 테스트가 진짜 그 결함을 잡는지 검증)까지 해서 최종 PASS(Critical/High/Medium 0) → QA가 Reviewer 주장도 자체 재현하며 정직하게 검증 → Pass. Leader가 tsc/jest 직접 재실행으로 재확인.

**갖춰진 것**: 과금 스키마(BillingEvent/PaymentOrder/Subscription 상태전이), OWNER 무제한+MEMBER(SUBSCRIPTION 쿼터/TOKEN 잔액 FOR UPDATE) 402 차단, 웹훅 서명검증+리플레이방어+멱등성(이중지급 방지 포함), PG 미설정 시 graceful 동작. 전부 실제 PG 계약 없이 검증 가능한 범위에서 완결.

**이월된 것 — 실 PG 연동 라운드(사용자가 PG 계약·사업자 등록 완료 후 착수)**:
1. 실제 포트원 SDK 연동·샌드박스 결제 테스트·실 웹훅 수신 확인.
2. `BillingKey.Issued/Deleted`의 사용자 매핑 방식 확정(TODO — 결제창 호출 시 `PaymentOrder.id`를 커스텀데이터로 전달하는 방식이 유력).
3. `Transaction.Paid` 수신 시 포트원 REST로 실 결제금액 대조(웹훅 페이로드 금액 불신 원칙, 현재는 인터페이스 주석만).
4. Subscription 행 자체 잠금 없음(같은 사용자 동시 SUB_INIT/SUB_RENEWAL이라는 좁은 케이스의 상태값 lost-update, 금전손실 아님) — 실연동 전 재검토 권고.
5. 실제 판매가/플랜 확정(analyst 초안 참고용), 선불 포인트 규제 검토, `/api/billing/{status,checkout}` 라우트, 웰컴 그랜트 실연동, 빌링 UI(Phase 10).

## 🟡 다음 단계 — Phase 10(폴리싱·배포) 또는 사용자 결정 대기

Phase 0~9(구조 설계 범위)가 전부 완료되어 계획서상 남은 건 Phase 10(폴리싱·배포)뿐이다. 다만 아래 블로커들이 실제 배포 전 반드시 해소돼야 하므로, 사용자에게 Phase 10 착수 여부 및 우선순위를 다시 확인할 시점이다(예: 블로커 해소를 먼저 할지, 코드 폴리싱을 먼저 할지, 실 PG 연동을 언제 별도로 진행할지).

## 🟡 알려진 블로커 — DB 인증 플러그인 + home-m4-api 자격증명 + PG/OAuth 실 키

- `.env`의 DATABASE_URL이 NAS가 아닌 로컬을 가리켜 Prisma 런타임 쿼리 전부 실패(Phase 0부터). `AI_API_KEY`도 미설정.
- Google OAuth 클라이언트, HF_TOKEN(pyannote 라이선스 동의), 실 포트원 키 — 전부 미설정.
- DB 연결이 정정되면 라이브로 재확인 권고된 항목들: `/shared/[token]` 만료·폐기 실제 HTTP 렌더, 발송빈도 429 실제 HTTP, billing API 3곳의 실제 402 응답.

- 승인된 설계 계획: `/home/brownjeon/.claude/plans/abundant-exploring-eich.md` (v5).
- git+Gitea push: Phase 1~9 커밋(e35224f) 2026-08-26 push 완료.

## 🟢 배포 전 하드닝 완료 (2026-08-26 22:54)

ACTIVE.md가 "배포 전 반드시 해소"로 못박았던 HIGH 2건(numSpeakers 상한, 초대코드 무차별대입 방어)과 관련 MEDIUM 5건(업로드 크기 상한, ffprobe fail-closed, topic/purpose 길이제약, recordings notebookId 소유권, buildSnippet cross-import)을 자격증명 무관한 순수 코드 작업으로 전부 처리 완료(Developer→Reviewer PASS→QA Pass, 경위는 [[task-011-pre-deploy-hardening]]). Reviewer가 코드 밖에서 배포 인프라 이슈 1건(LOW)을 추가 발견 — 아래 "Phase 10 배포 체크리스트"에 반영.

## 남은 이슈(블로킹 아님, 추적) — 상세는 각 task 파일

- **[MEDIUM]** fire-and-forget 고아 레코드(task-002), formatter.ts/schemaValidate.ts ajv 로직 중복(task-009)
- **[LOW 다수]** task-003/005/007/009/010 참조

## 🟢 Phase 10 코드 레벨 폴리싱 완료 (2026-08-26 23:19)

반응형·에러/빈 상태 감사·보강을 완료했다(경위는 [[task-012-phase10-polish]]). 이전 Phase들이 이미 대부분 잘 갖춰놔서 실제 결함은 3건뿐(templates 빈 상태 안내, ShareDialog 모바일 오버플로우, FilterFields 로딩 깜빡임) — 최소 침습으로 수정, 이 프로젝트 최초로 React Testing Library 도입. Reviewer/QA 전부 완전 PASS.

**제품 판단 필요(비차단, Reviewer/QA 공통 의견)**: `/recordings`·`/notebooks` 단독 목록 페이지가 없음 — task-002/004에서 이미 명시적 범위 밖 결정이었지만 "한눈에 훑어볼 화면 부재"가 실사용성 공백일 수 있다는 의견. 사용자가 필요하다고 판단하면 별도 라운드로.

**추가 발견**: `npm audit` 기존 취약점 4건(ajv ReDoS moderate 1, prisma 전이의존 deepmerge-ts stack exhaustion high 3) — 이번 라운드가 만든 문제 아님, 별도 추적 필요.

## 📋 Phase 10 남은 것 — 전부 사용자 자격증명/결정/승인 필요 (진짜 개입 지점)

1. ~~**nginx vhost + ufw 규칙 미적용**~~ — **완료(2026-08-27)**. 최종 도메인은 **`voice.미라클펭귄.com`**(사용자가 `voicevault`가 길다고 축약 요청, 최초 배포 후 즉시 변경). career/thinker와 동일 패턴(자체 OAuth라 Authelia 미포함, PUT/PATCH/DELETE 우회 규칙, read timeout 120s)으로 `HOME-SERVER_CONFIG/servers/linux/nginx/sites-available/voice.미라클펭귄.com.conf`에 작성 → 사용자가 직접 `/etc/nginx/sites-available/`+`sites-enabled/` 배포·reload 완료 → `curl` 검증: 502(백엔드 미기동, 정상 — pm2 앱 아직 미기동). ufw/DNS는 기존 정책상 추가 작업 불필요 확인(앱 포트 직접 오픈 안 함, 와일드카드 DNS가 서브도메인 커버). 참고로 조사 중 저장소-실서버 vhost 드리프트 발견(career/thinker/odinue가 실서버엔 있지만 저장소엔 없었음) — 이번 범위 밖이라 미조치.
2. **실측 기반 튜닝**: DB 블로커 해소 후 실 데이터로만 가능.
3. **pm2+nginx 실제 배포**: 위 1번과 함께.
4. 실 PG(포트원) 연동 라운드 — task-010 최종 요약의 "실연동 라운드 체크리스트" 참고.
5. whisper-service 실제 pip install/모델 기동 검증(HF_TOKEN 준비 후).
6. `npm audit` 기존 취약점 4건 검토(ajv/deepmerge-ts) — 실제 위험도 평가 후 업그레이드 여부 결정.
7. `/recordings`·`/notebooks` 목록 페이지 신설 여부(제품 판단).

## 다음 작업

**여기가 진짜 사용자 개입이 필요한 지점이다** — 자격증명 없이 가능한 코드 작업은 Phase 0~10(코드 레벨 범위) 전부 소진했다. 위 "Phase 10 남은 것" 7개 항목은 전부 사용자의 자격증명 제공, 인프라 변경 승인, 또는 제품 결정이 필요하다.
