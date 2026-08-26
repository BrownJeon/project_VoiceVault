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

## 📋 Phase 10 배포 체크리스트 (착수 시 반드시 확인)

1. **nginx vhost + ufw 규칙 미적용**(task-011 Reviewer 발견, LOW): `ecosystem.config.js`가 Next.js를 `0.0.0.0`에 바인딩하는데 VoiceVault 전용 nginx vhost·ufw 규칙이 아직 없음(다른 9개 형제 프로젝트는 전부 적용됨, X-Real-IP 헤더 설정 포함) — 미적용 상태로는 LAN 직결로 초대코드 rate-limit이 우회될 수 있다. `HOME-SERVER_CONFIG` 워크스페이스 표준 패턴 그대로 적용 필요.
2. 실 PG(포트원) 연동 라운드 — task-010 최종 요약의 "실연동 라운드 체크리스트" 참고.
3. whisper-service 실제 pip install/모델 기동 검증(HF_TOKEN 준비 후).

## 다음 작업

1. **사용자에게 확인**: Phase 10(폴리싱·배포) 착수 여부/우선순위, 또는 아래 블로커 해소를 먼저 할지. (2026-08-26 21:20경 질문했으나 아직 응답 없음 — 그 사이 자격증명 무관한 하드닝 작업을 자체 진행해 완료함)
2. 사용자 액션 대기 중: DB 인증 플러그인 해결, Google OAuth 클라이언트, home-m4-api API 키, HF_TOKEN, 실 포트원 계약, `.base` 파일 실제 Obsidian 확인.
