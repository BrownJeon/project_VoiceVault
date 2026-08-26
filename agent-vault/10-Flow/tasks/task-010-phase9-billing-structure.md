---
task_id: task-010
title: "Phase 9 — 멀티테넌시 결제 구조 설계·구현 (실 PG 연동 보류)"
status: done
roles_involved: [leader, analyst, developer, reviewer, qa]
related_tasks: [task-001-scaffolding, task-009-phase8-mindmap-export-share]
tags:
  - type/task
  - domain/billing
aliases:
  - phase9
  - 결제구조
created: 2026-08-26
updated: 2026-08-26
---

## 목표 (Leader 작성)

Phase 8 완료 후 사용자에게 Phase 9(멀티테넌시 결제) 착수 방식을 물었고, **"결제 구조만 먼저 설계"**를 선택했다. 승인된 계획서(`/home/brownjeon/.claude/plans/abundant-exploring-eich.md`)의 "결제 및 사용량 과금" 절이 이미 "실제 PG 가맹점 계약·사업자 등록 등은 사용자가 별도로 진행"이라고 명시한 지점이므로, 이번 라운드는 **실제 PG(포트원/토스페이먼츠) 계약·샌드박스 키 없이도 완성 가능한 부분까지만** 구현한다.

### 범위 안
1. Prisma 스키마 보강 — `Subscription`/`TokenLedgerEntry`/`UsageEvent`는 Phase 0에서 이미 뼈대가 있음(`prisma/schema.prisma` 269~311행 참고). 웹훅 멱등성 처리(중복 이벤트 방지), 결제 이벤트 로그(감사 추적용) 등 실제 PG 연동 전에도 필요한 모델/필드를 analyst가 판단해 추가.
2. `src/lib/billing/{portone.ts, tokenLedger.ts, subscription.ts, usageMeter.ts}` 구현.
   - `portone.ts`는 **PG사와 무관한 추상 인터페이스**(결제창 호출 URL 생성, 웹훅 서명 검증, 빌링키 발급 콜백 파싱)로 설계하고, 실제 포트원 SDK/API 키가 없는 이 환경에서는 SMTP 미설정 패턴과 동일하게 "PG_NOT_CONFIGURED" 상태로 예외 없이 graceful하게 skip되도록 한다(env `PORTONE_*` 미설정 시).
   - `usageMeter.ts`는 OWNER 무제한 우회 + MEMBER `plan`(SUBSCRIPTION/TOKEN)별 잔액·한도 확인 로직. 기존 Recording 업로드/템플릿 분석/Ask Q&A 호출 지점에 훅을 건다(실제 연동은 Developer가 각 API route에 최소 침습으로 연결).
   - `/api/billing/webhook` 라우트 — 서명 검증 실패 시 401, 멱등성(중복 이벤트 무시), 실제 PG가 없으므로 **테스트용 mock 페이로드**로 단위/통합 테스트.
3. Analyst가 사용량 과금 모델 설계: STT 분당/LLM 호출당 원가 추정 → 토큰 환산 비율, 구독 플랜 가격 초안(참고용, 실제 판매가는 사용자 최종 확정).
4. 잔액 부족/구독 만료 시 액션 차단 UI 훅 지점(컴포넌트까지는 Phase 10에서, 이번엔 API 레벨 차단 로직까지).

### 범위 밖 (이번 라운드에서 하지 않음)
- 실제 포트원 SDK 연동, 샌드박스 결제 테스트, 실 웹훅 수신 테스트(사용자가 PG 계약 완료 후 별도 라운드).
- 실제 판매가 최종 확정(analyst는 초안만 제시, 확정은 사용자 몫).
- 결제 UI(빌링 화면 컴포넌트) — Phase 10 폴리싱에서.

## 완료 기준
- [x] Analyst: 과금 모델 설계 스펙(원가 추정·토큰 환산 비율·플랜 가격 초안·웹훅 멱등성/이벤트로그 스키마 제안)
- [x] Developer: 스키마 마이그레이션 + `src/lib/billing/*` 4개 모듈 + `/api/billing/webhook` + 기존 API route 3곳(recordings 업로드, 템플릿 분석, ask) 사용량 체크 훅 연결 + 단위/통합 테스트(mock 페이로드)
- [x] Reviewer: 독립 감사(특히 웹훅 서명 검증 우회 가능성, 잔액 체크 TOCTOU, OWNER 우회 로직이 MEMBER에 실수로 적용되지 않는지)
- [x] QA: 실행 검증(PG 미설정 시 graceful skip 확인, mock 웹훅 처리, 사용량 차단 로직)
- [x] Leader: 최종 요약 + ACTIVE.md/board.md/CLAUDE.md 갱신

## Analyst 진행 기록

- [19:01] 과금 모델 6개 산출물 스펙 작성 완료. 사전 실측: `prisma/schema.prisma` 269~311행(뼈대 확인), `src/lib/ai/llmClient.ts`(★ `/v1/chat` 응답이 `message.content`만 반환 — usage 토큰 수 미노출 → "추정 토큰당" 과금은 v1 불가, 요청당 고정만 재현 가능), `src/lib/mail/{config.ts,send.ts}`(SMTP 미설정 패턴 준거). 포트원 V2 웹훅 구조는 공식 문서 리서치로 확인(Standard Webhooks 준수 — 산출물 6 참조 링크).

### 산출물 1 — 사용량 과금 모델: 원가 추정 → VVT 환산

**원가 추정 (전기료+감가상각 수준 — 실측 아닌 보수적 추정치임을 명시)**

가정: 전기료 210 KRW/kWh(주택용 누진 상단 가정), 서버 증분 소비전력 50~60W(부하 시), 하드웨어 상각 150만 원/4년·24h 가동 ≈ 43 KRW/busy-hour(전액 귀속 상한 가정).

| 액션 | busy time 추정 | 전기 | 상각 | 원가 합계 |
|---|---|---|---|---|
| STT 오디오 1분 | CPU ~1분(small/int8 ≈1.0x 실시간 가정) | ~0.2 KRW | ~0.7 KRW | **~1 KRW/분** |
| LLM 호출 1회(템플릿 분석) | 60~120초(프롬프트 3~6k tok + 응답 ~1k tok, 10~25 tok/s) | ~0.3 KRW | ~1.2 KRW | **~1.5 KRW/회** |
| Ask 질의 1회 | 30~60초(bge-m3 검색 ~1초 + 짧은 생성) | ~0.2 KRW | ~0.6 KRW | **~1 KRW/회** |

**결론**: 금전 원가는 요청당 1~2 KRW로 미미하다. 실질 제약은 돈이 아니라 **서버 처리용량(단일 M4의 busy time·동시성)** — 따라서 내부 화폐 "VVT(VoiceVault Token)"는 "서버 busy 시간 배급권"으로 설계한다. **기준: 1 VVT ≈ 서버 busy 약 1분 ≈ 원가 ~1 KRW, 판매 단가 ~8~10 KRW**(마진이 아니라 어뷰징 억제가 목적인 가격 — 산출물 2).

**VVT 소비표 (`COST_TABLE` — usageMeter.ts의 유일한 진실원천으로 상수화)**

| 액션 | UsageEvent.type | quantity 단위 | costTokens |
|---|---|---|---|
| 전사(STT) | STT | 오디오 분 | **1 VVT × ceil(durationSec/60)**, 최소 1 |
| 템플릿 분석 | LLM | 요청 1회 | **2 VVT** |
| 마인드맵 생성 | LLM | 요청 1회 | 2 VVT |
| 템플릿 자동추천 | LLM | 요청 1회 | 1 VVT |
| 공유 AI 포맷팅 | LLM | 요청 1회 | 1 VVT |
| Ask Q&A 질의 | ASK | 질의 1회 | **1 VVT** |

- **요청당 고정을 택한 이유**: `llmClient.ts` 실측 — home-m4-api `/v1/chat` 응답에 usage(토큰 수)가 없다. 클라이언트측 문자수 추정은 재현성·분쟁 소지가 있어 v1은 고정가 + STT만 분당 종량. **v2 확장 여지**: home-m4-api가 usage를 노출하게 되면 LLM 액션을 추정 토큰당(예: 2k tok당 1 VVT)으로 전환 가능하도록 `COST_TABLE`을 함수형(quantity→cost)으로 정의해 둔다.
- **어뷰징 관점 검증**: 3시간 녹음 = 180 VVT(≈ 팩 1.8천 원어치)로 장시간 STT가 자연 억제됨. LLM 고정가는 "프롬프트를 시스템(promptBuilder)이 생성한다"는 전제에 의존 — 사용자 자유입력 프롬프트 기능이 생기면 이 표를 재검토해야 한다(스펙 주석으로 남길 것).

### 산출물 2 — 플랜/가격 초안 (⚠️ 참고용 초안 — 실제 판매가는 사용자가 최종 확정)

**TOKEN(선불 충전) 팩**

| 팩 코드 | 가격 | 지급 VVT | 단가 |
|---|---|---|---|
| TOKEN_100 | 1,000 KRW | 100 | 10.0 KRW/VVT |
| TOKEN_500 | 4,500 KRW | 500 | 9.0 |
| TOKEN_1000 | 8,000 KRW | 1,000 | 8.0 |

- 유효기간: v1 무기한. (참고 메모: 유상 선불 포인트는 선불전자지급수단/상품권 규제 검토가 필요할 수 있음 — 실판매 전 사용자 확인 사항)
- 신규 MEMBER 웰컴 그랜트: 가입 시 **30 VVT 1회 지급**(`TokenLedgerEntry` reason=`WELCOME_GRANT`) — plan 미선택 상태에서도 체험 가능(산출물 4의 판정 규칙과 맞물림).

**SUBSCRIPTION(월 정기결제)**

| planCode | 월 가격 | 월 쿼터 | 체감 사용량 예 |
|---|---|---|---|
| SUB_BASIC | 4,900 KRW | 600 VVT/월 | STT ~300분 + 분석 ~100회 + Ask ~100회 |
| SUB_PRO | 9,900 KRW | 1,500 VVT/월 | STT ~800분 + 분석 ~250회 + Ask ~200회 |

- **쿼터 해석 조정**: 계획서는 "정해진 사용량 한도", 이번 지시문은 "기간 한도 내 무제한"으로 표현이 갈린다. 설계는 둘 다 지원 — `PLAN_QUOTAS: Record<planCode, number|null>` 상수에서 **null = 활성 기간 내 무제한, 숫자 = 월 쿼터**. 초안 플랜은 쿼터를 둔다(단일 홈서버 용량 보호). 무제한 플랜 여부는 사용자 최종 결정 사항.
- 쿼터는 이월 없음, 소진 시 402 차단(추가로 TOKEN 충전 병행 사용은 v1 범위 밖 — plan은 배타적).
- **손익 검증**(analyst.md escalation 조건 점검): SUB_BASIC 쿼터 완전 소진 시 원가 ≈ 600 VVT × ~1 KRW = ~600 KRW ≪ 4,900 KRW. PG 수수료(~3.3%+VAT) 감안해도 여유 — 손익분기 위배 없음, 에스컬레이션 불요.

### 산출물 3 — PG-agnostic 웹훅/결제 이벤트 스키마

**추가 Prisma 모델 2종 (스키마 제안 — 구현은 developer)**

```prisma
/// 웹훅 수신 감사로그 겸 멱등성 앵커. 서명 검증을 통과한 이벤트만 기록한다
/// (비인증 요청을 DB에 쌓으면 그 자체가 저장소 DoS 공격면 — 실패는 console 로그만).
model BillingEvent {
  id           String   @id @default(cuid())
  webhookId    String   @unique      // Standard Webhooks `webhook-id` 헤더 — 재전송 시 동일 값 → 멱등성 키
  eventType    String                // Transaction.Paid | Transaction.Failed | BillingKey.Issued | ...
  paymentId    String?               // payload data.paymentId = 우리 PaymentOrder.id
  billingKey   String?               // BillingKey.* 이벤트일 때
  payloadJson  Json                  // 수신 원문 보존(감사 추적)
  status       String                // PROCESSED | DUPLICATE | IGNORED(미지원 타입) | FAILED(처리 오류)
  errorMessage String?  @db.Text
  createdAt    DateTime @default(now())
  @@index([paymentId])
  @@index([eventType, createdAt])
}

/// 결제 주문 원장 — 웹훅의 paymentId를 사용자·상품에 역매핑하는 유일한 근거.
/// id 자체를 포트원 paymentId로 사용한다(결제창 호출 시 전달).
model PaymentOrder {
  id        String   @id @default(cuid())
  userId    String
  kind      String   // TOKEN_PACK | SUB_INIT | SUB_RENEWAL
  code      String   // TOKEN_500 | SUB_BASIC ...
  amountKrw Int
  vvtAmount Int?     // TOKEN_PACK일 때 지급 VVT
  status    String   @default("CREATED")  // CREATED | PAID | FAILED | CANCELLED
  createdAt DateTime @default(now())
  updatedAt DateTime @updatedAt
  user User @relation(fields: [userId], references: [id], onDelete: Cascade)
  @@index([userId, createdAt])
}
```

**Subscription 필드 보강 제안**: `cancelAtPeriodEnd Boolean @default(false)`(해지 신청 — 기간 말까지 이용), `graceUntil DateTime?`(PAST_DUE 유예 종료 시점).

**멱등성 처리 규칙 (4단계, 순서 고정)**
1. 서명 검증 실패(또는 필수 헤더 누락) → **401**, DB 기록 없음, console 로그만.
2. `webhook-timestamp` 헤더가 현재 ±5분 밖 → **401**(리플레이 방어 — Standard Webhooks 권고 오차).
3. `BillingEvent` insert 시 `webhookId` 유니크 충돌 → **200** + `{status:"duplicate"}`, 부수효과 전무. (재전송에는 200을 줘야 PG의 재시도가 멈춘다.)
4. 이벤트 처리(원장 반영·구독 전이)와 `BillingEvent(status=PROCESSED)` 기록은 **한 트랜잭션**. 처리 중 오류 시 전부 롤백 + **5xx** → 멱등키도 함께 롤백되므로 PG 재전송이 자연스러운 재시도가 된다(의도된 동작).
5. (실연동 라운드 예약) `Transaction.Paid` 수신 시 포트원 REST `GET /payments/{paymentId}`로 실 결제금액을 조회해 `PaymentOrder.amountKrw`와 대조 — **웹훅 페이로드의 금액을 신뢰하지 않는다**. 이번 라운드에서는 인터페이스 주석만.

**Subscription.status 상태전이 (전이는 웹훅 처리기 + usageMeter의 lazy 판정 두 곳에서만)**

| 현재 | 트리거 | 다음 | 비고 |
|---|---|---|---|
| NONE / CANCELED | 첫 결제 성공(Paid, kind=SUB_INIT) | ACTIVE | `currentPeriodEnd = +1개월`, planCode/billingKeyRef 확정 |
| ACTIVE | 갱신 성공(Paid, kind=SUB_RENEWAL) | ACTIVE | currentPeriodEnd 연장 |
| ACTIVE | 갱신 실패(Transaction.Failed) | PAST_DUE | `graceUntil = +7일`. **유예 중에는 이용 허용**(구독 통례 — 산출물 4 판정에 반영) |
| PAST_DUE | 재시도 성공(Paid) | ACTIVE | graceUntil=null |
| PAST_DUE | graceUntil 경과 | CANCELED | 배치 없이 usageMeter/상태조회 시 **lazy 전이** |
| ACTIVE | 사용자 해지 신청 | ACTIVE(cancelAtPeriodEnd=true) | currentPeriodEnd 도달 시 lazy로 CANCELED |
| any | BillingKey.Deleted | (상태 유지) billingKeyRef=null | 다음 갱신 시도 시점에 PAST_DUE로 |

불법 전이(예: CANCELED 상태에 SUB_RENEWAL Paid 수신) → 상태 변경 없이 `BillingEvent.status=IGNORED` + errorMessage 기록. CANCELED→ACTIVE 복귀는 반드시 **새 SUB_INIT 결제**로만.

### 산출물 4 — usageMeter.ts 판정 의사코드

```
type MeterAction = 'STT' | 'LLM_ANALYZE' | 'LLM_MINDMAP' | 'LLM_RECOMMEND'
                 | 'LLM_SHARE_FORMAT' | 'ASK'
// COST_TABLE: 산출물 1의 표. quantity → costTokens 함수형으로 정의(v2 토큰당 전환 대비).

async checkAndCharge(userId, action: MeterAction, quantity = 1):
  user = db.user.findUnique(userId)

  // ① OWNER — 무조건 통과. 단 UsageEvent는 costTokens=0으로 기록(운영 통계·용량 계획용).
  if user.role == 'OWNER':
      db.usageEvent.create({ type: typeOf(action), quantity, costTokens: 0 })
      return { allowed: true }

  cost = COST_TABLE[action](quantity)

  // ② SUBSCRIPTION — 기간 활성 + (쿼터 정의 시) 월 사용량 합산 확인. 차감 없음.
  if user.plan == 'SUBSCRIPTION':
      sub = user.subscription
      state = effectiveState(sub, now)
      //   effectiveState: 저장된 status에 lazy 전이 반영 —
      //   ACTIVE인데 now > currentPeriodEnd(+갱신웹훅 미도착) → PAST_DUE 간주(grace 시작),
      //   PAST_DUE인데 now > graceUntil → CANCELED 간주(+DB 반영).
      if state not in ('ACTIVE', 'PAST_DUE'):        // PAST_DUE 유예 중엔 허용(산출물 3)
          return deny(402, 'SUBSCRIPTION_INACTIVE')
      quota = PLAN_QUOTAS[sub.planCode]              // null = 기간 내 무제한
      if quota != null:
          used = db.usageEvent.aggregate(_sum.costTokens,
                   where: { userId, createdAt >= periodStart(sub) })
          if used + cost > quota:
              return deny(402, 'SUBSCRIPTION_QUOTA_EXCEEDED', { quota, used })
      db.usageEvent.create({ ..., costTokens: cost })
      return { allowed: true }
      // ⚠️ 쿼터 합산은 잠금 없이 수행 — 동시 요청이 경계에서 수 VVT 초과 가능(soft limit).
      //    쿼터는 과금이 아니라 보호 장치이므로 v1은 감수(스펙 승인 사항). TOKEN 잔액과 다름!

  // ③ TOKEN 및 plan 미선택(웰컴 VVT 소진형) — 동일 판정. 잔액은 hard limit → 반드시 직렬화.
  return db.$transaction(async tx => {
      tx.$queryRaw`SELECT id FROM User WHERE id=${userId} FOR UPDATE`
      //   ↑ TOCTOU 차단 앵커: 사용자 행 잠금으로 사용자 단위 직렬화(Reviewer 감사 포인트).
      //     원장 last-row 조회~insert 사이의 race를 이 잠금이 막는다.
      last = tx.tokenLedgerEntry.findFirst({ where: {userId},
               orderBy: [{createdAt:'desc'},{id:'desc'}] })   // 동시각 tiebreak
      balance = last?.balanceAfter ?? 0
      if balance < cost:
          return deny(402, 'INSUFFICIENT_TOKENS', { balance, required: cost })
      tx.tokenLedgerEntry.create({ delta: -cost, reason: action,
                                   balanceAfter: balance - cost })
      tx.usageEvent.create({ type: typeOf(action), quantity, costTokens: cost })
      return { allowed: true }
  })
```

**차감 시점 원칙 — 선차감 + 실패 시 자동 환불** (후차감은 잔액 0 사용자의 "마지막 요청 공짜" 어뷰징 허용 + TOCTOU 재발):
- STT: 업로드 시 ffprobe로 durationSec 확정 → **전사 시작 전 선차감**. 파이프라인 FAILED 종결 시 보상 환불 entry(`delta=+cost, reason='REFUND_STT_FAILED'`).
- LLM/ASK: 호출 전 선차감 → llmClient 호출이 예외로 실패하면 환불 entry(`REFUND_LLM_FAILED`). ajv 재시도(1회)는 1요청으로 간주 — 추가 차감 없음.

**402 응답 계약 (모든 차단은 HTTP 402 Payment Required로 통일 — 401/403과 의미 구분)**

```json
{ "error": "INSUFFICIENT_TOKENS",
  "message": "토큰 잔액이 부족합니다. (필요 3 VVT, 잔액 1 VVT)",
  "required": 3, "balance": 1, "billingUrl": "/billing" }
```
error 코드: `INSUFFICIENT_TOKENS` | `SUBSCRIPTION_INACTIVE` | `SUBSCRIPTION_QUOTA_EXCEEDED` (쿼터형은 `quota`/`used` 필드 동봉). 프론트 공통 규칙: 402 수신 시 안내 + `/billing` 유도(컴포넌트는 Phase 10).

**훅 지점 (task 지정 최소 3곳 — 나머지는 동일 헬퍼로 developer 재량)**
1. `src/app/api/recordings/route.ts` POST(업로드→전사 시작) — STT
2. `src/app/api/recordings/[id]/analyze/route.ts` POST — LLM_ANALYZE
3. `src/app/api/ask/threads/[threadId]/messages/route.ts` POST — ASK
- 권장 추가: mindmap / recommend-template / share(AI 포맷팅) 라우트도 같은 `checkAndCharge` 한 줄 호출.

### 산출물 5 — PG 미설정 상태의 안전한 동작 (SMTP 패턴 준거: `mail/config.ts`)

env 4종: `PORTONE_STORE_ID`, `PORTONE_API_SECRET`, `PORTONE_CHANNEL_KEY`, `PORTONE_WEBHOOK_SECRET`. `isPgConfigured()`는 SMTP 패턴과 동일하게 **호출 시점에** env를 읽고, 넷 중 하나라도 비면 false(모듈 top-level 캡처 금지 — pm2 `--update-env` 함정).

| 경로 | PORTONE_* 미설정 시 동작 |
|---|---|
| `GET /api/billing/status` (잔액·구독·플랜 조회) | **200** + `{ pgEnabled: false, balance, subscription, ... }` — 잔액/사용량 조회는 PG와 무관하게 항상 정상 |
| 결제 시작 API(체크아웃 생성·빌링키 발급 개시) | **503** + `{ error: "PG_NOT_CONFIGURED", message: "결제 기능이 아직 설정되지 않았습니다." }` — 예외 던지지 않고 명확한 미설정 응답 |
| `POST /api/billing/webhook` | **503** 즉시 종료(본문 파싱 전). `PORTONE_WEBHOOK_SECRET` 없이는 서명 검증이 불가능하므로 **어떤 이벤트도 처리·기록하지 않는다(fail-closed)**. SMTP의 skipped와 같은 "조용한 무시"가 아니라, 검증 불능 상태에서의 처리 금지가 요점 |
| `usageMeter.checkAndCharge` | PG 설정과 **무관하게 항상 동작** — 과금 판정(OWNER 통과·웰컴 VVT 차감)과 결제수단 연동은 독립 레이어 |

UI 계약: `/billing` 화면은 `pgEnabled`를 status API로 받아 충전/구독 버튼을 비활성("준비 중") — `isMailEnabled()`처럼 화면과 서버가 **같은 판정 함수** 하나를 공유한다(판정이 갈라지면 눌러도 안 되는 버튼이 생긴다).

### 산출물 6 — mock 웹훅 테스트 데이터 (검증용 입력·기대 출력 4세트)

> ⚠️ **mock 명시**: 이 환경에는 실제 포트원 API 키·웹훅 시크릿이 없다. 아래는 포트원 V2 공식 문서(웹훅 페이로드 `{type, timestamp(RFC3339), data:{storeId, paymentId, transactionId,...}}` + Standard Webhooks 서명)를 리서치해 실제 형태에 최대한 맞춘 **개발자 단위테스트 전용 mock**이다. 실 연동 라운드에서 실 페이로드로 반드시 재검증할 것.
>
> 서명 계산(Standard Webhooks — 테스트 헬퍼 `signWebhook(secret, id, ts, rawBody)`로 테스트가 직접 생성):
> - HMAC 키 = `whsec_` 접두사 제거 후 **base64 디코드한 바이트**
> - signed_content = `` `${webhook-id}.${webhook-timestamp}.${rawBody}` `` (rawBody는 파싱 전 원문 그대로)
> - `webhook-signature` = `v1,` + base64(HMAC-SHA256(key, signed_content)) / `webhook-timestamp`는 **unix epoch 초**
> - 테스트 픽스처 시크릿(가짜): `whsec_dGVzdC1zZWNyZXQtZm9yLXZvaWNldmF1bHQ=`

**샘플 A — 정상 결제 완료(토큰팩 500)**
```
POST /api/billing/webhook
webhook-id: whmsg_test_0001
webhook-timestamp: <now epoch초>
webhook-signature: v1,<signWebhook(...)로 계산한 유효 서명>

{ "type": "Transaction.Paid",
  "timestamp": "2026-08-26T10:00:00.000Z",
  "data": { "storeId": "store-test-00000000",
            "paymentId": "<사전 시딩한 PaymentOrder.id (kind=TOKEN_PACK, code=TOKEN_500, vvtAmount=500)>",
            "transactionId": "tx-test-0001" } }
```
기대: HTTP **200** · `BillingEvent(webhookId=whmsg_test_0001, status=PROCESSED)` 1건 · `PaymentOrder.status=PAID` · `TokenLedgerEntry(delta=+500, reason='TOKEN_PURCHASE', balanceAfter=직전잔액+500)` 1건.

**샘플 B — 중복 이벤트(샘플 A 재전송)**: 헤더·본문 완전 동일(재전송은 webhook-id가 같다).
기대: HTTP **200** + `{status:"duplicate"}` · BillingEvent **추가 없음** · 원장 변화 없음(A와 합쳐 +500 정확히 1회 — 멱등성 핵심 검증).

**샘플 C — 서명 위조**: 샘플 A와 동일 본문, `webhook-id: whmsg_test_0003`, `webhook-signature: v1,Zm9yZ2VkLXNpZ25hdHVyZQ==`(무효 값).
기대: HTTP **401** · BillingEvent **기록 없음** · 원장 변화 없음. (변형 케이스: 본문 1바이트 변조+원래 서명 → 동일 401 / `webhook-timestamp`를 10분 전으로 → 401 리플레이 차단.)

**샘플 D — 빌링키 발급(구독 개시 흐름)**
```
webhook-id: whmsg_test_0004 (+유효 서명)
{ "type": "BillingKey.Issued",
  "timestamp": "2026-08-26T10:05:00.000Z",
  "data": { "storeId": "store-test-00000000", "billingKey": "billing-key-test-0001" } }
```
기대: HTTP **200** · `Subscription.billingKeyRef='billing-key-test-0001'` 저장(카드번호 원본 저장 없음) · BillingEvent PROCESSED.

**usageMeter 단위테스트 데이터 (6케이스)**

| # | 입력 | 기대 |
|---|---|---|
| 1 | OWNER, LLM_ANALYZE | allowed, UsageEvent(costTokens=0), 원장 무변화 |
| 2 | MEMBER plan=TOKEN 잔액 10, STT 3분(=3 VVT) | allowed, ledger(delta=-3, balanceAfter=7) |
| 3 | MEMBER plan=TOKEN 잔액 1, LLM_ANALYZE(=2 VVT) | **402 INSUFFICIENT_TOKENS** {required:2, balance:1}, 원장 무변화 |
| 4 | MEMBER plan=SUBSCRIPTION status=CANCELED | **402 SUBSCRIPTION_INACTIVE** |
| 5 | MEMBER SUB_BASIC(쿼터 600), 당월 used=599, LLM_ANALYZE(2) | **402 SUBSCRIPTION_QUOTA_EXCEEDED** {quota:600, used:599} |
| 6 | MEMBER plan=TOKEN 잔액 2, ASK(1 VVT) **동시 3건** | 정확히 2건 allowed·1건 402, 최종 balanceAfter=0 (FOR UPDATE 직렬화 검증 — 음수 잔액 절대 불가) |

**source_refs**: [포트원 V2 웹훅 문서](https://developers.portone.io/opi/ko/integration/webhook/readme-v2?v=v2) · [@portone/server-sdk](https://portone-io.github.io/server-sdk/js/) · [PortOne 웹훅 가이드(gitbook)](https://portone.gitbook.io/docs/result/webhook) · [Standard Webhooks 스펙 준수 확인 — Workaway 전환기](https://velog.io/@chaean/PortOne-%EA%B2%B0%EC%A0%9C-%EC%8B%9C%EC%8A%A4%ED%85%9C%EC%9D%98-Webhook-%EC%A0%84%ED%99%98%EA%B8%B0-Workaway) · 프로젝트 실측: `src/lib/ai/llmClient.ts`(usage 미노출), `src/lib/mail/{config.ts,send.ts}`(미설정 패턴 준거), `prisma/schema.prisma` 269~311행.

## Developer 진행 기록

- [20:09] 구현 완료. 아래 파일 신규/수정.

**신규**
- `src/lib/billing/portone.ts` — PG-agnostic 추상 인터페이스. `isPgConfigured()`(env 4종 호출 시점 판정, `mail/config.ts` 패턴), `verifyWebhookSignature()`(Standard Webhooks HMAC-SHA256, raw body 기준, ±5분 리플레이 방어), `parseWebhookPayload()`, `createCheckoutInit()`(Phase 10 checkout 라우트가 쓸 파라미터 조립 — 라우트 자체는 이번 범위 밖). 실 PG 호출 코드는 어디에도 없음.
- `src/lib/billing/tokenLedger.ts` — `getTokenBalance`, `appendLedgerEntry`, `withTokenLedgerLock`(User 행 `FOR UPDATE` + `$transaction`), `refundTokens`.
- `src/lib/billing/subscription.ts` — `resolveEffectiveState`(lazy 전이, DB 갱신 포함), `applyPaidEvent`/`applyPaymentFailedEvent`/`applyBillingKeyDeleted`/`requestCancelAtPeriodEnd`(웹훅 명시적 전이, 불법 전이는 `{applied:false, reason}`), `PLAN_QUOTAS`/`GRACE_DAYS`/`periodStart`.
- `src/lib/billing/usageMeter.ts` — `checkAndCharge(userId, action, quantity=1)`(OWNER/SUBSCRIPTION/TOKEN 3분기, analyst 산출물4 의사코드 그대로), `COST_TABLE`(유일한 진실원천), `refundCharge`.
- `src/app/api/billing/webhook/route.ts` — 멱등성 4단계(서명검증→timestamp→webhookId UNIQUE→트랜잭션) 그대로 구현. `Transaction.Paid`(TOKEN_PACK/SUB_INIT/SUB_RENEWAL 분기)·`Transaction.Failed`·`BillingKey.Issued`·`BillingKey.Deleted` 디스패치.
- 테스트 4개: `src/lib/billing/__tests__/{usageMeter,portone,subscription}.test.ts`, `src/app/api/billing/webhook/__tests__/webhook.test.ts`.

**수정**
- `prisma/schema.prisma` — `BillingEvent`/`PaymentOrder` 모델 추가(산출물3 그대로), `Subscription`에 `cancelAtPeriodEnd`/`graceUntil` 추가, `User.paymentOrders` 관계 추가. `npx prisma generate` 실행 완료(마이그레이션은 DB 미연결로 미실행 — task 지시대로).
- `src/app/api/recordings/route.ts` — durationSec 확정 직후, 파이프라인 시작 직전 `checkAndCharge(userId,'STT',분)`. 거부 시 업로드 파일·Recording 롤백 후 402. 파이프라인 실패 시 `refundCharge(...,'REFUND_STT_FAILED')`.
- `src/app/api/recordings/[id]/analyze/route.ts` — LLM 호출 직전(Analysis row 생성 전) `checkAndCharge(userId,'LLM_ANALYZE')`. 분석 실패(FAILED) 시 환불.
- `src/app/api/ask/threads/[threadId]/messages/route.ts` — 메시지 저장 전(가장 먼저) `checkAndCharge(userId,'ASK')`. 거부 시 사용자 메시지조차 저장하지 않음(부수효과 없는 거부). LLM 호출 실패 시 환불(사용자 메시지는 이미 저장돼 남아있음 — 기존 "입력을 잃지 않는다" 원칙 유지).

**검증 결과(전부 직접 실행, 최종 상태)**
- `npx tsc --noEmit` — 0 errors
- `npx eslint .`(`npm run lint`) — 0 errors/warnings
- `npm test` — 45 suites / 538 tests (537 passed, 1 pre-existing skip, 이번 변경과 무관) — **usageMeter 6케이스(산출물6) + TOCTOU 동시성(3건 동시 요청, 정확히 2 allowed·1 denied, 최종 balanceAfter=0, 음수 불가) 전부 통과**, webhook mock 4종(A정상/B중복/C서명위조 3변형/D빌링키) 전부 통과
- `npm run build`(next build, Turbopack) — 성공, `/api/billing/webhook` 라우트 정상 포함

**Reviewer가 판단해야 할 지점(직접 결정하지 않고 명시적으로 남김)**

1. **쿼터 soft limit(락 없음)** — `usageMeter.ts` SUBSCRIPTION 분기의 쿼터 합산은 analyst 산출물4 "⚠️ 쿼터 합산은 잠금 없이 수행 — soft limit, v1은 감수(스펙 승인 사항)"를 그대로 따름. TOKEN 분기만 `FOR UPDATE`로 hard limit.
2. **`BillingKey.Issued` customerId 보강** — analyst 산출물6 샘플D 원본 mock(`data:{storeId,billingKey}`)에는 어느 User인지 알 수 없는 필드 누락이 있었음. 실제 포트원 V2가 빌링키 발급 요청 시 넘긴 `customerId`를 웹훅에 되돌려주는 컨벤션에 따라 `data.customerId`를 사용자 역매핑 근거로 추가(portone.ts 주석에 명시). `customerId` 없는 요청은 크래시 대신 안전하게 IGNORED 처리(fail-closed) — 두 케이스 모두 테스트함. 실연동 라운드에서 실제 페이로드로 재검증 필요(analyst 산출물6 상단 경고와 동일 맥락).
3. **`BillingEvent.status` enum 중 `DUPLICATE`/`FAILED`는 이번 구현에서 사실상 도달 불가** — 중복은 `webhookId` UNIQUE 제약(insert 시점 충돌)으로 걸러져 새 row 자체가 안 생기고(HTTP 응답만 `{status:"duplicate"}`), 처리 오류는 analyst 규칙4("처리 중 오류 시 전부 롤백") 그대로 구현해 BillingEvent insert까지 롤백되므로 FAILED row가 남지 않음. 모델 주석의 enum 설명과 실제 도달 가능 상태(`PROCESSED`/`IGNORED`만)가 어긋나는데, 규칙4를 "의도된 동작"이라 명시한 analyst 지시를 우선했음 — Reviewer 확인 요청.
4. **SUBSCRIPTION 실패 시 쿼터 환불 미구현** — `refundCharge()`는 TOKEN plan에서만 실제로 원장을 되돌림. SUBSCRIPTION은 애초에 원장을 안 건드리는 방식이라(쿼터 소진 판정만) 실패한 요청도 그 달 쿼터를 소진한 채 남음. analyst 스펙에 SUBSCRIPTION 환불 메커니즘 언급이 없어 이번 라운드는 손대지 않음(soft limit이라 실질 영향 작다고 판단했으나 최종 판단은 Reviewer/Leader 몫).
5. **웰컴 그랜트(가입 시 30 VVT) 미연동** — analyst 산출물2가 설계했지만 Leader의 이번 "구현 범위" 목록(1~9)엔 signup 플로우 연동이 명시되지 않아 손대지 않음(`src/lib/auth/*`는 편집 가능 범위이지만 임의로 추가하지 않음). 필요 시 별도 작업으로 지시 요청.
6. **`/api/billing/status`, `/api/billing/checkout` 라우트 미생성** — analyst 산출물5가 두 엔드포인트의 기대 응답을 기술했지만 Leader "완료 기준" 체크리스트엔 없어 이번 라운드에 생성하지 않음. `portone.ts`의 `isPgConfigured()`/`createCheckoutInit()`가 이미 그 라우트들이 바로 쓸 수 있는 형태로 준비돼 있어, Phase 10에서 라우트만 얇게 붙이면 됨.

- [20:48] **REV-010 후속 수정 완료(main 지시 — 이번 세션 관례대로 HIGH/MEDIUM 이월하지 않고 즉시 반영)**

1. **[HIGH] PaymentOrder 행 FOR UPDATE 잠금 추가** — `src/app/api/billing/webhook/route.ts`에 `lockPaymentOrderRow(tx, paymentId)` 헬퍼 추가(`tokenLedger.ts` `withTokenLedgerLock`과 동일 원리, `SELECT id FROM PaymentOrder WHERE id=? FOR UPDATE`). `processTransactionPaid`/`processTransactionFailed` 둘 다 `paymentOrder.findUnique` 전에 이 잠금을 먼저 건다. 회귀 테스트 추가(`webhook.test.ts` "REV-010 HIGH 회귀" describe — 서로 다른 webhookId로 같은 paymentId가 `Promise.all`로 동시 도착해도 정확히 1건만 PROCESSED, 원장에 VVT 500 딱 1회만 지급됨을 확인. `$transaction` mock을 usageMeter TOCTOU 테스트와 동일한 RowLock 기법으로 wiring해 "잠금 호출을 빼먹으면 테스트가 통과 못 하는" 유의미한 검증으로 만듦).
2. **[MEDIUM] `BillingKey.*` customerId 가정 제거** — `portone.ts`의 `PortoneWebhookPayload.data.customerId` 필드와 관련 주석 삭제(Reviewer가 포트원 공식문서 재확인 결과 실존하지 않는 필드로 확인). `processBillingKeyIssued`/`processBillingKeyDeleted` 둘 다 무조건 IGNORED(fail-closed, DB 미변경)로 되돌리고 TODO 주석 추가(향후 해법 후보: 빌링키 발급요청 시 `PaymentOrder.id`를 커스텀 데이터로 실어보내고 콜백에서 되돌려받는 방식). `subscription.ts`의 `applyBillingKeyDeleted`는 로직 자체는 유효하므로 남겨두되(테스트도 유지), 현재 웹훅 디스패처가 호출하지 않는다는 점을 주석으로 명시. 웹훅 테스트의 "샘플 D"를 전면 재작성 — customerId 유무와 무관하게 항상 안전한 IGNORED임을 검증(3케이스: 원본 mock/customerId 섞여도 무시/BillingKey.Deleted도 동일).

**재검증 결과(수정 후 4개 명령 전부 재실행)**: `npx tsc --noEmit` 0 errors / `npm run lint` 0 errors·warnings / `npm test` 45 suites, 539 passed(1 pre-existing skip, 무관) / `npm run build` 성공.

reviewer에게 재검증 요청 발송함.

- [20:58] **Reviewer 최종 PASS 확정 수신** — REV-010 재검증 결과 Critical 0 / High 0(FIXED, mutation testing으로 회귀 테스트 유효성까지 실증) / Medium 0(RESOLVED) / Low 1(비차단, 기존 그대로). 조건부 없이 완전 PASS.

Reviewer가 신규로 참고 사항 하나 남김(차단 아님, 별도 이슈 미등록): **PaymentOrder 잠금은 걸었지만 Subscription 행 자체는 여전히 무잠금** — "같은 사용자의 서로 다른 paymentId(SUB_INIT/SUB_RENEWAL)가 동시에 처리"되는 훨씬 좁은 케이스에서 lost-update 여지가 남아있음(금전 손실 아니라 상태값 last-write-wins 수준). Leader 판단으로 실연동 라운드 체크리스트에 참고 항목으로만 남기면 됨 — 이번 라운드 조치 불필요(Reviewer 판단).

Developer 작업 완료. QA 단계로 인계.

## Reviewer 감사 결과

- [17:50] **독립 감사 완료.** 시작 전 `.claude/agents/reviewer.md`, 이 task 파일 전체(목표+Analyst
  6개 산출물+Developer 진행 기록+"Reviewer가 판단해야 할 지점" 6개 항목)를 정독했다. 감사 대상
  전 파일(`src/lib/billing/{portone,tokenLedger,subscription,usageMeter}.ts`,
  `src/app/api/billing/webhook/route.ts`, 4개 테스트 파일, `prisma/schema.prisma`의
  `BillingEvent`/`PaymentOrder`/`Subscription`/`TokenLedgerEntry`/`UsageEvent`/`User` 모델,
  billing 훅이 연결된 API route 3곳)을 코드 레벨로 추적했다. `usageMeter.ts` TOCTOU 동시성
  테스트의 mock 설계(`RowLock`)까지 직접 따라가 "실제로 잠금 시점을 검증하는 테스트인지, 그냥
  해피패스인지"를 구분했다. developer가 요청한 "BillingKey.Issued customerId" 판단은
  PortOne 공식 문서를 실제로 웹조회해 대조했다(아래 상세).

### 중점 감사 항목별 판정

1. **웹훅 처리기(`processTransactionPaid` 등)의 `PaymentOrder`/`Subscription` 행 잠금 부재
   — [🔴 HIGH, 신규 발견].** `src/app/api/billing/webhook/route.ts:51-73`의
   `processTransactionPaid`는 `tx.paymentOrder.findUnique`(잠금 없는 일반 SELECT)로
   `order.status`를 읽고, 나중에 `appendLedgerEntry`(+VVT 지급)와
   `tx.paymentOrder.update({status:'PAID'})`를 수행한다 — `tokenLedger.ts`의
   `withTokenLedgerLock`(`SELECT ... FOR UPDATE`)과 달리 이 경로엔 어떤 행 잠금도 없다.
   `src/lib/db.ts`를 확인해 Prisma 클라이언트에 `isolationLevel` 오버라이드가 없음도
   확인했다(MySQL/MariaDB 기본 REPEATABLE READ). 서로 다른 `webhook-id`로 같은 결제 이벤트가
   두 번 전달되면(PG 자체의 재전송이 항상 같은 id를 보장하지 않는 경우, PG 대시보드의 수동
   "웹훅 재발송" 기능, 또는 실제 PG 버그) `webhookId` UNIQUE 제약(멱등성 규칙 3)은 전혀
   막지 못하고, 두 트랜잭션이 모두 `status='CREATED'`를 읽은 뒤 각각 `vvtAmount`를 원장에
   추가할 수 있다 — **동일 결제 1건에 대해 VVT가 이중 지급되는 실제 금전 손실 경로**다.
   `applyPaidEvent`/`applyPaymentFailedEvent`/`applyBillingKeyDeleted`(`subscription.ts`)도
   동일하게 `findUnique`(비잠금) 뒤 `update`하는 패턴이라 같은 클래스의 레이스가
   구독 상태 전이에도 적용된다(금전 손실까지는 아니지만 상태 불일치 가능).
   싱글 인스턴스(pm2 `instances:1`) 토폴로지는 이 레이스를 막지 못한다 — Node의
   단일 스레드성은 동기 실행만 직렬화할 뿐, `await`로 갈라지는 두 HTTP 요청의 DB
   왕복은 이벤트 루프에서 인터리빙된다. `usageMeter.ts`의 TOKEN 분기가 정확히 이
   문제를 막으려고 `withTokenLedgerLock`을 도입한 것과 대비된다 — 같은 PR 안에
   한쪽엔 있고 다른 쪽엔 없는 비일관성.
   - **재현 조건**: 공격자가 직접 트리거할 수는 없다(서명에 시크릿이 필요해 유효한
     페이로드 위조가 불가능) — PG 쪽 배달 계층의 동작(다른 id로 같은 이벤트 재전송)에
     의존하는 간접 경로다. 이번 라운드엔 실 PG가 연결돼 있지 않아 당장 재현·악용될 수
     없지만, "실연동 라운드"에 그대로 들고 가면 실제 손실로 이어질 수 있는 구조적 결함이다.
   - **권고**: `tokenLedger.ts`의 `withTokenLedgerLock`과 동일한 패턴 —
     `processEvent` 시작 시 `tx.$queryRaw` `SELECT id FROM PaymentOrder WHERE id=${paymentId}
     FOR UPDATE`(또는 `Subscription` 대상 이벤트는 `userId` 기준)로 대상 행을 먼저 잠근
     뒤 상태를 읽고 갱신하도록 고칠 것. 구현 비용이 낮고(이미 같은 파일에 참고할 패턴이
     있음) 실연동 전에 반드시 반영 권고.

2. **`BillingKey.Issued`/`Deleted` 웹훅의 `customerId` 가정 — [🟡 MEDIUM, 신규 발견 —
   developer 요청 검토 결과 "판단이 틀렸다"].** developer가 "포트원 V2가 빌링키 발급 요청 시
   넘긴 customerId를 웹훅에 그대로 되돌려준다"고 판단해 `portone.ts`의
   `PortoneWebhookPayload.data.customerId`를 역매핑 근거로 채택했는데, **PortOne 공식 문서
   (`https://developers.portone.io/opi/ko/integration/webhook/readme-v2?v=v2`, analyst
   source_refs에 이미 인용된 바로 그 페이지)를 이번에 직접 웹조회해 대조한 결과 사실과
   다르다.** 문서에 실제로 열거된 이벤트별 `data` 필드는:
   - `Transaction.*`(Paid/Failed 등): `paymentId`, `transactionId`, `storeId`만 있음.
   - `BillingKey.Issued`/`BillingKey.Deleted`/`BillingKey.Updated`: **`billingKey`,
     `storeId`만 있고 `customerId`는 어느 이벤트 타입에도 존재하지 않는다**(두 번째로
     독립 질의해 재확인 — "No event type includes a customerId field").
   즉 실연동 시 진짜 포트원 웹훅이 오면 `stringField(payload.data, 'customerId')`는 항상
   `null`이 되어 `processBillingKeyIssued`/`processBillingKeyDeleted`가 **항상**
   `IGNORED`로 빠진다 — `Subscription.billingKeyRef`가 실제로는 절대 갱신되지 않는
   기능적 결함이 된다(구독 개시 흐름 전체가 조용히 무력화됨).
   - **다행인 지점(왜 CRITICAL이 아닌가)**: fail-closed로 설계돼 있어(§코드 확인)
     크래시하지 않고, 엉뚱한 User에게 billingKey가 잘못 연결되는 **오귀속(misattribution)
     위험은 없다** — 그냥 아무 일도 안 일어난다. 실 PG가 연결되지 않은 이번 라운드엔 영향이
     전혀 없고, developer 스스로도 "실연동 라운드에서 실제 페이로드로 재검증 필요"라고
     명시해 이 리스크 계열 자체는 이미 인지하고 있었다(방향만 틀렸을 뿐).
   - **권고**: 웹훅 payload만으로는 billingKey→User 역매핑이 불가능하다는 게 문서로
     확인됐으므로, 대안 확보가 필요하다. PortOne REST에 `GET /billing-keys/{billingKey}`
     (`IssuedBillingKeyInfo`/`DeletedBillingKeyInfo` 반환, 문서상 엔드포인트 존재는 확인,
     정확한 응답 필드까지는 이번 조회로 확인 못함 — customerId 포함 여부는 실연동 시
     API 키로 직접 확인 필요) 조회로 발급 시점에 넘긴 고객 식별자를 되찾는 경로가 유력해
     보이거나, 혹은 빌링키 발급 요청(체크아웃 SDK 호출) 시점에 우리 쪽에서 먼저
     "발급 대기" 레코드(`PaymentOrder`와 유사하게 요청 시 생성한 idempotency 키)를 만들어
     두고 웹훅 수신 시 그 레코드로 역매핑하는 방식도 검토할 것. 이번 라운드에서 코드를
     당장 고칠 필요는 없다(실 PG 없이는 검증 불가) — **"실연동 라운드" 착수 시 최우선
     확인 항목으로 인계**할 것을 Leader에게 요청한다.

3. **`checkAndCharge`의 OWNER 우회가 MEMBER에 적용되지 않는지 — [PASS].**
   `usageMeter.ts:97` `if (user.role === 'OWNER')`는 단순 문자열 완전일치이고, `role` 필드
   기본값은 `'MEMBER'`(schema.prisma:26)다. `role: 'OWNER'`를 실제로 대입하는 코드 경로를
   전수 grep했다 — **`prisma/seed.ts`(수동 DB 시딩) 단 한 곳뿐**이고, 로그인/가입/OAuth
   콜백 등 어떤 self-service 경로에도 `role='OWNER'` 대입이 없다. MEMBER가 스스로 role을
   OWNER로 바꿀 방법이 없으므로 developer의 우려는 기우였음을 확인 — 우회 로직은 안전하게
   scope돼 있다. (참고로 발견한 사실: `ask/threads/[threadId]/messages/route.ts:46-48`가
   Ask Q&A 자체를 OWNER 전용으로 이미 막고 있어, MEMBER는 어차피 이 라우트에 도달 못한다 —
   즉 ASK 과금 훅은 현재 실질적으로 OWNER에게만 실행되고 OWNER는 과금을 우회하므로, MEMBER
   대상 ASK 과금은 테스트 밖에서는 아직 한 번도 실행되지 않는 경로다. 결함은 아니고 QA·Leader가
   알아둘 컨텍스트로만 남긴다.)

4. **웹훅 서명 검증(`verifyWebhookSignature`) — [PASS].** raw body 기준 HMAC-SHA256,
   `timingSafeEqual`로 타이밍 공격 방지(길이 비교 선행 후 비교 — `timingSafeEqual`이 길이
   다르면 예외를 던지는 특성을 정확히 가드했다), `webhook-signature`의 공백 구분 다중 토큰(키
   로테이션 대비) 처리, ±5분 리플레이 방어 전부 코드로 확인. `portone.test.ts`의 "본문 1바이트
   변조", "10분 전 timestamp", "무효 서명" 케이스가 실제로 거부됨을 재확인했고, `webhook.test.ts`
   샘플 C의 3개 변형(무효 서명/변조 본문/리플레이) 전부 401 + DB 기록 없음을 통합 레벨로도
   재확인했다. `Buffer.from(sig, 'base64')`가 실패할 수 있는 경로(비-base64 문자)도
   try/catch로 감쌌음을 확인(Node의 base64 디코드는 사실상 예외를 던지지 않지만 방어적으로는
   문제없음).

5. **웹훅 멱등성(`webhookId` UNIQUE + 트랜잭션 롤백) — [PASS, 단 2번 항목과 함께 읽을 것].**
   `webhookId` UNIQUE 제약을 insert 시점 충돌로 검사하는 방식(사전 조회 후 분기가 아니라 DB
   제약 자체에 위임)은 진짜 동시 요청에도 안전한 올바른 패턴이다(사전 SELECT 후 INSERT 방식이었다면
   그 자체가 TOCTOU였을 것). `webhook.test.ts` 샘플 B(동일 webhookId 재전송)가 원장 변화 없음을
   실제로 검증한다. **다만 이 멱등성은 "같은 webhookId의 재전송"만 막는다** — 1번 항목에서 지적한
   "다른 webhookId로 온 논리적으로 같은 이벤트"는 이 방어선을 통과한다는 점을 정확히 구분해야 한다.

6. **`BillingEvent.status` enum 중 `DUPLICATE`/`FAILED` 도달 불가 — [LOW, developer 자체
   지적 인정].** 코드를 추적한 결과 developer의 설명이 정확하다 — `DUPLICATE`는 HTTP 응답
   문구일 뿐 DB에 그 문자열로 저장되는 경로가 없고(중복은 애초에 새 row가 안 생김),
   `FAILED`도 처리 오류 시 트랜잭션 전체 롤백이라 저장되지 않는다. analyst 규칙4를 그대로
   구현한 결과이므로 developer 판단 지지. **추가로 짚을 운영 관점**: 이 설계는 "특정
   webhookId가 매 재시도마다 계속 실패한다"는 상황을 DB에서 전혀 관찰할 수 없게 만든다(
   `console.error`만 남는데, 이 프로젝트에 로그 수집·알림 체계가 있는지는 이번 감사 범위
   밖이라 확인 못함). 지금 당장 조치는 불필요하나, 실연동 이후 웹훅 처리 실패가 반복되는
   상황을 감지할 관측성 확보를 Leader가 백로그로 인지해두길 권고한다(신규 이슈로 등록하지
   않고 이 문단에만 기록).

7. **SUBSCRIPTION 실패 시 쿼터 환불 미구현(developer 항목4) — [LOW, 수용].** analyst
   스펙에 SUBSCRIPTION 환불 메커니즘 언급이 없고, soft-limit 쿼터는 hard-limit 원장과
   성격이 달라(초과해도 즉시 금전 손실로 이어지지 않음) developer의 "이번 라운드는 손대지
   않음" 판단에 동의한다. Leader 최종 확인만 받으면 충분.

8. **쿼터 합산 락 없음(developer 항목1)/웰컴그랜트 미연동(항목5)/`/api/billing/status`·
   `checkout` 미생성(항목6) — [LOW/스코프 판단 타당, 이견 없음].** 항목1은 analyst 스펙이
   명시적으로 승인한 트레이드오프, 항목5·6은 Leader의 "완료 기준" 체크리스트에 없는 항목을
   임의로 확장하지 않은 올바른 스코프 판단이다(특히 6은 `portone.ts`가 이미 Phase 10이 바로
   쓸 수 있는 형태로 준비돼 있어 재작업 비용도 없다). 조치 불필요.

9. **TOCTOU 동시성 테스트(`usageMeter.test.ts` #6)의 실효성 — [PASS, 설계 검토].**
   `RowLock` 클래스가 프로덕션 코드의 `tx.$queryRaw` 호출 시점에만 잠금을 걸도록 wiring돼
   있어(`installConcurrentTransaction`), 만약 `checkAndCharge`가 실수로 `FOR UPDATE`
   호출을 빼먹으면 이 테스트가 통과하지 못하는 구조임을 코드로 확인했다 — 단순 해피패스가
   아니라 "잠금이 실제로 걸리는 지점"을 검증하는 유의미한 테스트다. **한계**: 이 환경엔 실
   DB 연결이 없어(ACTIVE.md 기존 블로커) mock 기반 검증이 최선이며, 실제 MySQL/MariaDB의
   `FOR UPDATE` 트랜잭션 격리 수준·행 잠금 동작 자체를 검증하지는 못한다 — DB 연결이
   복구되면 real-DB 동시성 통합테스트를 한 번은 추가로 돌려볼 것을 권고(비차단, 기존
   환경 제약과 동일선상).

### 독립 재실행 (신뢰하지 않고 직접 실행)

- `npx tsc --noEmit`(`~/.node-local/voicevault`) — 0 errors.
- `npx eslint .`(전체) — 0 errors/warnings.
- `npm test` **3회 연속 재실행**(동시성 테스트 flake 여부 확인) — 3회 모두 동일하게
  **Test Suites: 45 passed, Tests: 537 passed + 1 skipped = 538 total, 0 failed.**
  Developer 보고 수치와 정확히 일치, flake 없음.
- `npm run build`(node-local, Turbopack) — 성공, `/api/billing/webhook` 라우트 정상 등록
  확인.

### 이슈 리포트 (JSON)

```json
{
  "reviewId": "REV-010",
  "status": "PASS",
  "issues": [
    {
      "issue": "웹훅 처리기(processTransactionPaid/Failed, applyPaidEvent 등)가 PaymentOrder/Subscription 행에 대해 FOR UPDATE류 잠금 없이 read-then-write를 수행함 — tokenLedger.ts의 withTokenLedgerLock과 대비되는 비일관성",
      "severity": "HIGH",
      "component": "src/app/api/billing/webhook/route.ts:51-73, src/lib/billing/subscription.ts:105-172",
      "risk": "서로 다른 webhook-id로 동일 결제 이벤트가 중복 전달되면(PG 재전송 정책이 id 재사용을 보장하지 않는 경우, PG 대시보드 수동 재발송 등) webhookId UNIQUE 멱등성을 우회해 TOKEN_PACK VVT 이중지급(직접 금전 손실) 또는 구독 상태 레이스가 가능함. 공격자가 직접 트리거할 수는 없으나(서명 위조 불가) PG 배달 계층 동작에 의존하는 실제 리스크",
      "evidence": "route.ts의 tx.paymentOrder.findUnique/update, subscription.ts의 tx.subscription.findUnique/update/upsert 전부 잠금 없는 일반 쿼리(코드 확인). src/lib/db.ts에 isolationLevel 오버라이드 없음(MySQL 기본 REPEATABLE READ). 동일 파일 세트 내 tokenLedger.ts만 SELECT...FOR UPDATE 패턴을 씀",
      "recommendation": "processEvent 진입 시 대상 행(PaymentOrder.id 또는 Subscription.userId)에 SELECT ... FOR UPDATE를 먼저 걸어 tokenLedger.ts의 withTokenLedgerLock과 동일한 직렬화를 적용할 것. 실 PG 연동('실연동 라운드') 전 반드시 반영 권고 — 이번 라운드 QA 진행은 막지 않음(실 PG 미연결)"
    },
    {
      "issue": "BillingKey.Issued/Deleted 웹훅의 customerId 필드 존재를 전제로 한 developer 설계가 PortOne 공식 문서와 불일치함(문서 확인 결과 해당 이벤트엔 customerId 필드 자체가 없음, storeId/billingKey만 있음)",
      "severity": "MEDIUM",
      "component": "src/lib/billing/portone.ts:143-157, src/app/api/billing/webhook/route.ts:93-116",
      "risk": "fail-closed 설계라 오귀속/크래시 위험은 없으나, 실연동 시 진짜 웹훅이 항상 customerId 없이 도착해 processBillingKeyIssued/Deleted가 매번 IGNORED로 빠짐 — Subscription.billingKeyRef가 실제로는 절대 갱신되지 않는 기능적 결함(구독 개시 흐름 무력화)",
      "evidence": "https://developers.portone.io/opi/ko/integration/webhook/readme-v2?v=v2 를 이번 감사에서 직접 웹조회(2회 독립 질의로 재확인) — BillingKey.Issued/Deleted/Updated의 data 필드는 billingKey·storeId만 문서화돼 있고 customerId는 어느 이벤트 타입에도 없음. developer 자신도 '실연동 라운드에서 실제 페이로드로 재검증 필요'라고 이미 명시(방향만 틀렸음을 이번에 확인)",
      "recommendation": "웹훅 payload만으로는 billingKey→User 역매핑이 불가능함이 문서로 확인됨. PortOne REST GET /billing-keys/{billingKey}(엔드포인트 존재 확인, 응답 필드는 실연동 시 API 키로 재확인 필요) 조회 경로, 또는 발급 요청 시점에 우리 쪽에서 먼저 '발급 대기' 레코드를 만들어 역매핑하는 방식을 검토할 것. 이번 라운드 코드 수정은 불필요(실 PG 없이 검증 불가) — '실연동 라운드' 착수 시 최우선 확인 항목으로 인계 권고"
    },
    {
      "issue": "BillingEvent.status enum(DUPLICATE/FAILED)이 실제로는 도달 불가능해 웹훅 처리 실패가 반복돼도 DB에서 관측할 방법이 없음(console.error만 남음)",
      "severity": "LOW",
      "component": "prisma/schema.prisma:336, src/app/api/billing/webhook/route.ts:165-196",
      "risk": "analyst 규칙4(오류 시 전체 롤백)를 그대로 구현한 의도된 결과라 당장 위험은 아니나, 실연동 이후 특정 웹훅이 계속 실패하는 상황을 로그 수집 체계 없이는 감지 못할 수 있음",
      "evidence": "코드 추적으로 DUPLICATE/FAILED 상태를 실제로 쓰는 경로가 없음을 확인, developer도 진행 기록에서 동일 사실을 자체 지적",
      "recommendation": "지금 조치 불필요 — 실연동 이후 웹훅 처리 실패 관측성(로그 수집/알림) 확보를 Leader 백로그로 인지만 해둘 것"
    }
  ],
  "summary": { "critical": 0, "high": 1, "medium": 1, "low": 1 },
  "high_risk_areas": [
    "PG 미설정(PORTONE_* 없음) 시 /api/billing/webhook이 본문 파싱 전 503을 반환하고 DB에 어떤 흔적도 남기지 않는지(QA 실행 검증)",
    "usageMeter.checkAndCharge의 6개 판정 경로(OWNER/TOKEN 충분·부족/SUBSCRIPTION 활성·쿼터초과·PAST_DUE유예)가 실제 402 바디(error 코드·required/balance 또는 quota/used)까지 정확히 일치하는지",
    "mock 웹훅 샘플 A~D를 실제 HTTP 레벨로 재실행해(코드 추적이 아니라) 서명 검증·멱등성·빌링키 저장이 실제로 동작하는지(단, 이 환경 DB 블로커로 라이브 재현이 어려우면 기존 관례대로 코드 레벨 확인 + mock 통합테스트로 대체 가능)",
    "(실연동 라운드 전달용, 이번 QA 범위 아님) 위 REV-010 HIGH/MEDIUM 두 항목은 실 PG 연결 전 Developer가 반드시 재확인해야 함 — QA는 이번 라운드에서 검증할 필요 없음(재현 불가능한 조건)"
  ]
}
```

### 종합 판정

**PASS** (Critical 0, High 1 ≤ 1). 웹훅 서명 검증·리플레이 방어·같은-webhookId 멱등성·TOCTOU
동시성(TOKEN 원장)·OWNER 우회 scope·PG 미설정 fail-closed 전부 코드 레벨 + 독립 재실행으로
실증 확인했고, developer가 스스로 남긴 6개 판단 지점 중 5개는 지지한다. 유일한 신규 HIGH(웹훅의
`PaymentOrder`/`Subscription` 행 잠금 부재)와 신규 MEDIUM(customerId 문서 불일치, 웹조회로
확인)은 **둘 다 실제 PG가 연결되지 않은 이번 라운드에는 재현·악용 불가능한 조건**이라 QA
진행을 막을 이유가 없다고 판단해 PASS로 확정한다 — 다만 두 항목 모두 "실연동 라운드" 착수
**전** Developer 재확인이 필요하다는 점을 Leader에게 명시적으로 전달한다(이번 Phase 9의
"실제 PG 연동 보류" 범위 설계와 정확히 맞물리는 후속 작업이라, 지금 당장 코드를 고치는 것보다
다음 라운드 착수 시점에 함께 처리하는 편이 합리적이라고 판단했다 — Leader가 다르게 판단하면
Reviewer 재검증 없이도 Developer가 바로 반영 가능할 만큼 권고가 구체적이다).

QA는 위 `high_risk_areas`의 첫 3개 항목을 실행 검증하면 되고, 4번째(REV-010 HIGH/MEDIUM)는
이번 라운드 QA 범위가 아님을 명시해 QA가 불필요하게 실 PG 시나리오를 재현하려 하지 않도록
안내한다.

### 재검증 — REV-010 HIGH/MEDIUM 후속 수정 확인 (main 지시로 이월 없이 즉시 반영)

**배경**: 위 종합 판정에서 "실연동 라운드 착수 전 확인하면 충분"이라고 남긴 두 건을, main
지시로 이번 세션에서 곧바로 반영하기로 해 developer가 [20:48] 진행 기록에 수정을 보고했다.
Developer의 보고를 신뢰하지 않고 코드·테스트를 직접 추적하고, 추가로 **뮤테이션 테스트**
(수정을 일부러 되돌린 뒤 회귀 테스트가 실제로 실패하는지 확인)까지 수행했다.

**1. [HIGH] `PaymentOrder` 행 FOR UPDATE 잠금 — 코드 추적 확인.**
`src/app/api/billing/webhook/route.ts:74-76`에 `lockPaymentOrderRow(tx, paymentId)`
(`SELECT id FROM PaymentOrder WHERE id = ${paymentId} FOR UPDATE`)가 신설됐고,
`processTransactionPaid`(82행)·`processTransactionFailed`(107행) 둘 다 `paymentOrder.
findUnique` **바로 앞**에서 이 잠금을 먼저 건다 — `tokenLedger.ts`의 `withTokenLedgerLock`과
정확히 동일한 원리(대상 행을 먼저 잠그고, 트랜잭션이 끝날 때까지 경쟁 트랜잭션을 대기시킴)임을
확인했다. 두 번째 트랜잭션이 잠금 해제 후 읽는 `paymentOrder.findUnique`는 (locking read
이후의 신선한 읽기라) 첫 번째 트랜잭션이 이미 반영한 `status='PAID'`를 정확히 관찰해
`if (order.status === 'PAID') return IGNORED`로 안전하게 빠진다 — 지적한 레이스가 구조적으로
막혔다.

**2. 회귀 테스트(`webhook.test.ts` "REV-010(Reviewer) HIGH 회귀") 설계 검토 — [PASS].**
`$transaction` mock이 `usageMeter.test.ts`의 `RowLock`과 동일한 프라미스 체이닝 기법으로
`tx.$queryRaw`가 실제로 호출될 때만 잠기도록 wiring돼 있음을 코드로 확인했다(103-154행) —
즉 프로덕션 코드가 `lockPaymentOrderRow`를 빼먹으면 테스트가 통과할 수 없는 구조다. **이
주장을 코드 읽기로만 믿지 않고 직접 뮤테이션 테스트로 검증했다**: `~/.node-local/voicevault`
에서 `route.ts`의 `await lockPaymentOrderRow(tx, paymentId)` 두 호출을 주석으로 임시
제거한 뒤(레포 미수정 — 검증 후 원본과 `diff`로 완전 동일 복원 확인) 이 회귀 테스트만
단독 재실행한 결과, **정확히 지적된 사고 그대로 재현되며 테스트가 실패했다**
(`processed`가 기대값 1이 아니라 2 — 두 이벤트 모두 PROCESSED, 즉 뮤테이션 상태에서는
VVT가 이중 지급됨을 테스트가 정확히 잡아냄). 원본 코드로 복원 후 같은 파일 전체(10개
테스트) 재실행 결과 전부 통과 — 이 회귀 테스트가 "그냥 통과하는 테스트"가 아니라 실제로
버그를 잡아내는 유효한 안전망임을 실증했다.

**3. [MEDIUM] `BillingKey.*` customerId 가정 제거 — 코드 추적 확인.**
`portone.ts`의 `PortoneWebhookPayload.data.customerId` 필드·주석이 완전히 삭제됐고(Index
signature `[key: string]: unknown`만 남아 타입 레벨에서도 더 이상 이 필드에 의존하지
않음), `processBillingKeyIssued`/`processBillingKeyDeleted`(route.ts 122-149행) 둘 다
`tx.subscription`을 전혀 호출하지 않고 무조건 `IGNORED`(TODO 주석 포함)로 반환하도록 바뀌었다
— 어떤 경로로도 `Subscription`이 건드려지지 않는 fail-closed no-op임을 코드로 확인했다.
`subscription.ts`의 `applyBillingKeyDeleted`는 로직·테스트 그대로 남아있지만
`route.ts`의 import 목록(`applyPaidEvent, applyPaymentFailedEvent`만 남음)에서 빠져
있어 지금은 어떤 웹훅 디스패처 경로에서도 호출되지 않음을 확인 — developer 설명과 정확히
일치. 회귀 테스트("샘플 D")도 재작성돼 `customerId`가 페이로드에 섞여 있어도(362-374행)
`Subscription`이 여전히 `null`(미생성)로 남는지 명시적으로 검증한다.

**4. 잔존 관찰(신규 이슈로 등록하지 않음, 정보 제공용) — Subscription 자체는 여전히
비잠금.** 이번 수정은 `PaymentOrder` 행을 잠가 **동일 `paymentId`에 대한 레이스**(가장
심각한 VVT 이중지급 경로)를 정확히 막았다. 다만 `applyPaidEvent`/`applyPaymentFailedEvent`
(`subscription.ts`)가 `Subscription`을 갱신할 때 자체 잠금은 없다 — 이론상 **서로 다른
`paymentId`**(예: 같은 사용자의 `SUB_INIT` 주문과 `SUB_RENEWAL` 주문이 우연히 동시에
처리되는 경우)가 같은 `Subscription` 행을 동시에 건드리면 여전히 레이스 여지가 있다.
그러나 이 경로는 (a) `processTransactionPaid`가 `lockPaymentOrderRow`로 각 결제 건을
먼저 순차화하므로 실제로 두 개의 서로 다른 결제 주문이 정확히 같은 순간에 처리를 시작해야
하는 훨씬 좁은 조건이고, (b) 결과도 금전 손실이 아니라 `currentPeriodEnd`/`status`
갱신값의 "마지막 쓰기 승리"(lost update) 정도로 영향이 제한적이다 — REV-010이 지적한
핵심 리스크(TOKEN_PACK VVT 이중지급)는 이 수정으로 완전히 닫혔으므로, 이 잔존 관찰은
차단 사유가 아닌 참고 사항으로만 남긴다(Leader가 원하면 "실연동 라운드" 체크리스트에
같이 넣을 수 있음).

**독립 재실행(신뢰하지 않고 직접 실행)**:
- `npx tsc --noEmit`(`~/.node-local/voicevault`) — 0 errors.
- `npx eslint .`(전체) — 0 errors/warnings.
- `npm test` **5회 연속 재실행**(신규 동시성 회귀 테스트 flake 여부 확인) — 5회 모두 동일하게
  **Test Suites: 45 passed, Tests: 539 passed + 1 skipped = 540 total, 0 failed.**
  Developer 보고 수치와 정확히 일치, flake 없음.
- `npm run build`(node-local, Turbopack) — 성공, 라우트 목록 변화 없음.
- **뮤테이션 테스트**(위 2번 항목) — 잠금 제거 시 회귀 테스트 실패 재현, 원복 후 전체 통과 +
  NFS 원본과 `diff` 완전 동일 확인(레포에 흔적 없음).

### 최종 판정 (재검증 확정)

**PASS — Critical 0, High 0(재검증으로 FIXED 확정), Medium 0(재검증으로 RESOLVED 확정),
Low 1(그대로 유효: `BillingEvent.status` DUPLICATE/FAILED 도달 불가·관측성 부재, 비차단)
+ 신규 참고사항 1건(위 4번, Subscription 자체 잠금 부재 — 비차단, 실연동 라운드 체크리스트
후보로만 기록).** REV-010에서 지적한 두 건(HIGH: PaymentOrder 이중지급 레이스, MEDIUM:
customerId 문서 불일치) 모두 코드 레벨 추적과 독립 재실행에 더해 **뮤테이션 테스트로 회귀
테스트의 유효성까지 실증**했다 — 이번 Phase 9 라운드는 이제 어떤 조건부 표현 없이 완전히
PASS로 확정한다. QA는 위 `high_risk_areas`의 첫 3개 항목만 실행 검증하면 되고, 원래
4번째로 남겨뒀던 "실연동 라운드 전달용" 항목은 이번 수정으로 이미 해소돼 더 이상 인계할
필요가 없다.

## QA 검증 결과

- [21:01] **실행 검증 시작.** `.claude/agents/qa.md`, 이 task 파일 전체(목표+Analyst 6개
  산출물+Developer 진행 기록 2라운드+Reviewer 최초 감사+REV-010 재검증 최종 PASS)를 정독.
  환경 재확인: `.env`의 `DATABASE_URL="mysql://voicevault:changeme@127.0.0.1:3306/voicevault"`
  (NAS 아닌 로컬 — 기존 블로커 그대로 유효, Prisma 런타임 쿼리 전부 실패), `PORTONE_STORE_ID`/
  `PORTONE_API_SECRET`/`PORTONE_CHANNEL_KEY`/`PORTONE_WEBHOOK_SECRET` 전부 빈 값. 이 세션
  이전에 task-009에서 QA 위조 사건이 있었다는 점을 인지하고, 아래는 전부 이번에 직접 실행한
  명령과 그 실제 출력만 기록한다(미실행 항목은 정직하게 "실행 불가"로 명시).

### 1. PG 미설정 시 graceful 동작 — 프로덕션 모듈 `tsx` 직접 호출

`bash scripts/sync-local.sh` 재실행(21:01:52, NFS `src/` → node-local 미러 최신화 확인) 후,
`~/.node-local/voicevault`에 임시 스크립트(`qa-tmp-portone-check.ts`, 검증 후 즉시 삭제)를
작성해 `node --env-file=.env ./node_modules/.bin/tsx qa-tmp-portone-check.ts`로 **이 환경의
실제 `.env`를 그대로 로드**해 `src/lib/billing/portone.ts`의 프로덕션 함수를 직접 호출했다
(DB 접근 없는 순수 함수라 실 DB 없이도 완전 검증 가능).

실제 출력:
```
--- env snapshot (PORTONE_*, 실제 process.env 값) ---
PORTONE_STORE_ID=""
PORTONE_API_SECRET=""
PORTONE_CHANNEL_KEY=""
PORTONE_WEBHOOK_SECRET=""

--- isPgConfigured() ---
false

--- getPortoneConfig() ---
null

--- createCheckoutInit() (결제 시작류 API가 쓰는 함수) ---
{
  "ok": false,
  "error": { "error": "PG_NOT_CONFIGURED", "message": "결제 기능이 아직 설정되지 않았습니다." }
}

--- verifyWebhookSignature() (PG 미설정 상태에서 웹훅 수신 시) ---
{"ok":false,"reason":"PG_NOT_CONFIGURED"}

--- 결론 ---
OK: 예외 없음, 모두 명시적 미설정 상태 반환
```
`isPgConfigured()`가 false를 반환하고, `createCheckoutInit`(결제 시작류)·
`verifyWebhookSignature`(웹훅) 둘 다 예외를 던지지 않고 명시적인 `PG_NOT_CONFIGURED`
객체/사유를 반환함을 실제 이 환경의 env로 직접 실증. **PASS.**

### 2. 웹훅 멱등성 4단계 + 이중지급 방지 회귀 — jest 재실행 + 뮤테이션 테스트로 직접 재현

`~/.node-local/voicevault`에서 `./node_modules/.bin/jest src/lib/billing/__tests__/portone.test.ts
src/app/api/billing/webhook/__tests__/webhook.test.ts --verbose` 실행 →
**Test Suites: 2 passed, 2 total / Tests: 30 passed, 30 total.** `webhook.test.ts`의
샘플 A(정상)/B(중복 — BillingEvent 추가 없음)/C(서명위조 3변형 — 무효서명·본문변조·리플레이
전부 401)/D(BillingKey.Issued — customerId 유무 무관 항상 안전한 IGNORED, Deleted도 동일)
describe 블록과 `REV-010(Reviewer) HIGH 회귀` describe 블록(서로 다른 webhookId로 같은
paymentId 동시 도착 시 정확히 1건만 PROCESSED) 전부 포함해 통과 확인.

**Reviewer의 "뮤테이션 테스트로 회귀 테스트 유효성을 실증했다"는 주장을 그대로 믿지 않고
독립적으로 직접 재현했다.** `~/.node-local/voicevault/src/app/api/billing/webhook/route.ts`의
`processTransactionPaid` 안 `await lockPaymentOrderRow(tx, paymentId)` 호출 1줄을 주석
처리한 뒤(레포 미수정 — node-local 실행 미러에서만 편집, NFS 원본은 건드리지 않음)
`REV-010` 회귀 테스트만 단독 재실행:
```
Expected length: 1
Received length: 2
Received array: [...whmsg_race_A: PROCESSED..., ...whmsg_race_B: PROCESSED...]
Tests: 1 failed, 6 skipped, 3 passed, 10 total
```
잠금을 빼면 실제로 지적된 사고(동일 `paymentId`가 2번 PROCESSED → VVT 이중지급)가 그대로
재현되며 테스트가 실패함을 이번 QA 세션이 직접 확인했다. 이후 `cp`로 원본 파일 복원 →
`diff /home/.../VoiceVault/.../route.ts /home/.../node-local/.../route.ts` **완전 동일**
확인 → 같은 파일 10개 테스트 전부 재실행해 **10 passed** 재확인. **PASS — 회귀 테스트가
해피패스가 아니라 실제로 버그를 잡아내는 유효한 안전망임을 재검증까지 마침.**

### 3. `usageMeter.checkAndCharge` — OWNER/SUBSCRIPTION/TOKEN 3분기 + TOCTOU

`./node_modules/.bin/jest src/lib/billing/__tests__/usageMeter.test.ts
src/lib/billing/__tests__/subscription.test.ts --verbose` → **2 passed, 2 total / 32 passed,
32 total.** `grep`으로 실제 테스트 케이스명을 코드에서 직접 확인(발췌):
- `checkAndCharge — OWNER`: "OWNER는 무조건 통과하고 UsageEvent는 costTokens=0으로 기록되며
  원장은 건드리지 않는다"
- `checkAndCharge — TOKEN`: #2(잔액10, STT 3분→7 잔존), #3(잔액1, LLM_ANALYZE(2)→402
  INSUFFICIENT_TOKENS), plan 미선택도 TOKEN과 동일 판정
- `checkAndCharge — SUBSCRIPTION`: #4(CANCELED→402 SUBSCRIPTION_INACTIVE), #5(쿼터600,
  used599, +2→402 SUBSCRIPTION_QUOTA_EXCEEDED {quota:600,used:599}), PAST_DUE 유예 중 허용
- `checkAndCharge — TOCTOU 동시성`: #6(잔액2, ASK 동시 3건→정확히 2 allowed·1 402,
  balanceAfter=0, 음수 불가) — analyst 산출물6의 6케이스와 1:1 대응, 전부 실제 통과.

OWNER 무조건 통과 경로와 TOKEN `FOR UPDATE` 직렬화(TOCTOU) 모두 실제 jest 실행으로 재확인.
**PASS.**

### 4. API route 훅 3곳 — 코드 레벨 확인(라이브 402는 DB 블로커로 불가, 정직히 명시)

`grep -n "checkAndCharge"`를 3개 라우트에 직접 실행한 결과:
```
src/app/api/recordings/route.ts:125:  const charge = await checkAndCharge(session.user.id, 'STT', chargeMinutes)
src/app/api/recordings/[id]/analyze/route.ts:76:  const charge = await checkAndCharge(session.user.id, 'LLM_ANALYZE')
src/app/api/ask/threads/[threadId]/messages/route.ts:64:  const charge = await checkAndCharge(session.user.id, 'ASK')
```
3곳 모두 실제 호출부에 연결돼 있음을 확인. **주의(정직한 한계 명시): 이 환경은 DB 연결이
로컬을 가리켜 라이브 HTTP 요청으로 실제 402 응답을 재현하는 것은 불가능하다** — 코드 추적
(각 라우트에서 `charge.allowed===false`일 때 `NextResponse.json(charge.body, {status:
charge.status})`를 반환하는 분기까지 확인)으로 대체했다. jest 통합 레벨에서는 3번 항목의
`usageMeter.test.ts`가 이미 402 바디 형태(error 코드·required/balance·quota/used)를 직접
검증하므로 실질적으로는 커버되나, "라이브 e2e"는 아니라는 점을 구분해 보고한다. **PASS(코드
레벨), 라이브 e2e는 실행 불가 — 사유: DB 블로커.**

### 5. `BillingKey.Issued`/`Deleted` 안전 no-op — 코드 재확인(반복 없이 짧게)

`src/app/api/billing/webhook/route.ts`의 `processBillingKeyIssued`/`processBillingKeyDeleted`
본문을 재확인 — 둘 다 `tx.subscription`을 전혀 호출하지 않고 무조건
`{status:'IGNORED', errorMessage:...}`만 반환한다. 파일 상단 import 목록도
`applyPaidEvent, applyPaymentFailedEvent`만 있고 `applyBillingKeyDeleted`는 import돼 있지
않아, 지금 웹훅 디스패처 경로 어디로도 `Subscription` 테이블에 write가 발생할 수 없음을
코드로 재확인했다. Reviewer가 이미 뮤테이션 테스트급 검증(customerId 섞여도 무시 케이스
포함)을 했으므로 반복 실행하지 않음. **PASS.**

### 6. 전체 회귀 — 4개 명령 직접 실행(Reviewer 수치와 대조)

| 명령 | 실행 시각 | 결과 |
|---|---|---|
| `./node_modules/.bin/tsc --noEmit` | 21:09:10 | exit 0, **0 errors** |
| `./node_modules/.bin/eslint .` | 21:09:13 | exit 0, **0 errors/warnings** |
| `./node_modules/.bin/jest`(전체) | 21:09:22 | **Test Suites: 45 passed, 45 total / Tests: 1 skipped, 539 passed, 540 total** |
| `npm run build`(NFS에서, sync-local.sh 재실행 포함) | 21:09:32~21:09:55 | exit 0, `✓ Compiled successfully`, `/api/billing/webhook` 라우트 정상 등록(`ƒ /api/billing/webhook` 확인) |

**Reviewer 최종 재검증 수치(45 suites / 539 passed + 1 skip = 540 total)와 정확히 일치** —
독립 재실행으로 재확인 완료, flake 없음.

### 실행 불가 항목(정직하게 명시)

- **실 DB e2e**(웹훅 mock 샘플 A~D를 실제 HTTP 서버 기동 후 라이브 요청으로 재현,
  `/api/billing/status` 같은 조회 API의 실제 응답 확인 등): `.env`의 `DATABASE_URL`이 NAS가
  아닌 로컬(`127.0.0.1:3306`)을 가리켜 Prisma 런타임 쿼리가 전부 실패하는 기존 블로커 때문에
  실행 불가. jest 통합테스트(mock Prisma client)로 대체했으며 이는 Developer/Reviewer가 이미
  거친 것과 동일한 대체 경로다.
- **실제 포트원 API 키로 웹훅 서명·빌링키 발급 재현**: API 키 자체가 이 환경에 없어 원천적으로
  불가. `signWebhook()` 테스트 헬퍼로 만든 mock 서명으로 대체(analyst 산출물6이 이미 명시한
  전제).
- **REV-010이 남긴 "Subscription 행 자체 무잠금" 참고사항의 실제 동시성 재현**: 실 PG 연결이
  없어 애초에 재현 불가능한 조건(Reviewer가 "이번 QA 범위 아님"으로 명시한 항목) — 검증
  시도하지 않음.

### 종합 판정

**✅ 검증 통과**
- 실행 결과: 위 6개 검증 항목 전부 실제 명령 실행 + 실제 출력으로 확인(2번은 추가로 뮤테이션
  테스트까지 독립 재현). 전체 회귀(tsc/eslint/jest/build) 4개 명령 모두 실제 실행, Reviewer
  수치와 정확히 일치.
- 도메인 체크리스트: PG 미설정 graceful ✅ / 웹훅 서명·리플레이·멱등성·이중지급방지 ✅ /
  usageMeter 3분기+TOCTOU ✅ / API route 훅 3곳 연결(코드레벨) ✅ / BillingKey no-op ✅ /
  전체 회귀(tsc/eslint/jest/build) ✅
- 발견된 결함: **0건**
- 실행 불가로 남긴 항목: 실 DB e2e·실 PG 키 재현 3건(위 명시, 전부 기존 환경 블로커 —
  이번 라운드 신규 결함 아님)

task-010을 **완료(Pass)** 로 결론짓고 main에게 완료 보고 발송함.

## 최종 요약 (Leader 작성, 전 역할 완료 후)

**2026-08-26 21:14 완료.** Phase 8 완료 직후 사용자에게 Phase 9 진행 방식을 물었고 "결제 구조만 먼저 설계, 실 PG 연동은 보류"를 선택받아 이 task를 열었다.

**경위**: Analyst(Fable)가 원가 추정(STT ~1 KRW/분·LLM ~1.5 KRW/회) → 내부 화폐 VVT(서버 busy time 배급권) 환산, TOKEN/SUBSCRIPTION 플랜 초안(참고용, 판매가 확정은 사용자 몫), `BillingEvent`/`PaymentOrder` 웹훅 스키마, `usageMeter` 의사코드, PG 미설정 시 동작 규칙, mock 웹훅 테스트데이터까지 6종 스펙을 설계 → Developer가 그대로 구현(Prisma 스키마 보강, `src/lib/billing/{portone,tokenLedger,subscription,usageMeter}.ts`, `/api/billing/webhook`, 기존 API 3곳 훅 연결) → Reviewer 1차 감사에서 PASS(Critical 0/High 1/Medium 1/Low 1)를 받았으나, 이 세션의 관례(HIGH를 이월하지 않고 즉시 수정)에 따라 Leader가 즉시 수정을 지시 → Developer가 웹훅 이중지급 방지 잠금(`lockPaymentOrderRow`)과 `BillingKey.Issued`의 잘못된 `customerId` 가정 제거를 반영 → Reviewer가 **뮤테이션 테스트**(잠금 코드를 실제로 껐다 켜서 회귀 테스트가 진짜 그 결함을 잡아내는지 검증)까지 수행해 최종 **PASS(Critical 0/High 0/Medium 0/Low 1 비차단)** 확정 → QA가 정직한 실행검증(PG 미설정 graceful 확인, 웹훅 멱등성+이중지급 방지 재현, usageMeter 6케이스, 전체 회귀)을 완료하며 Reviewer의 뮤테이션 테스트 주장도 그대로 믿지 않고 자체 재현 → **Pass, 결함 0건**.

**Leader 재확인**: `tsc --noEmit`(0 errors)와 `jest`(45 suites/539 passed+1 skip=540)를 직접 재실행해 QA·Reviewer 보고 수치와 일치함을 확인했다.

**이번 라운드에서 실제로 갖춰진 것**: 과금 스키마(BillingEvent/PaymentOrder/Subscription 상태전이), OWNER 무제한 우회 + MEMBER(SUBSCRIPTION 쿼터/TOKEN 잔액) 사용량 차단 로직(402 계약), TOCTOU 안전(User 행+PaymentOrder 행 FOR UPDATE), 웹훅 서명검증·리플레이 방어·멱등성, PG 미설정 시 예외 없는 graceful 동작 — 전부 실제 PG 계약 없이 검증 가능한 범위에서 완결됨.

**남는 것(실 PG 연동 라운드 체크리스트로 이월, 이번 범위 밖)**:
1. 실제 포트원 SDK 연동·샌드박스 결제 테스트·실 웹훅 수신 확인.
2. `BillingKey.Issued/Deleted` 웹훅의 사용자 매핑 방식 확정(TODO로 남김 — 결제창 호출 시 `PaymentOrder.id`를 커스텀 데이터로 실어보내는 방식이 유력 후보).
3. `Transaction.Paid` 수신 시 포트원 REST로 실 결제금액 대조(웹훅 페이로드 금액 불신 원칙) — 인터페이스 주석만 있고 미구현.
4. Reviewer가 남긴 참고사항: Subscription 행 자체는 여전히 무잠금(같은 사용자의 동시 SUB_INIT/SUB_RENEWAL이라는 좁은 케이스의 상태값 lost-update, 금전손실 아님) — 실연동 전 재검토 권고.
5. 실제 판매가/플랜 확정(analyst 초안은 참고용), 선불 포인트 규제 검토(analyst가 남긴 메모), `/api/billing/{status,checkout}` 라우트 생성, 웰컴 그랜트 실제 연동, 빌링 UI(Phase 10).

**남는 비차단 이슈(기존 이월분)**: `formatter.ts`/`schemaValidate.ts` ajv 중복(MEDIUM), 그 외 기존 LOW 다수 — ACTIVE.md 참고.

**Phase 9(구조 설계 범위) = 완료.**
