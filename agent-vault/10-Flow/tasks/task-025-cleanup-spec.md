---
tags:
  - type/spec
  - domain/reliability
  - domain/billing
aliases:
  - 고아 RUNNING 정리 사양
  - A-1 설계 사양
status: doing
updated: 2026-08-30
---
# task-025 고아 RUNNING/TRANSCRIBING 정리 — 설계 사양 (백로그 A-1)

> **Analyst 산출물** (2026-08-30). 상위 작업: [[task-025-orphan-running-cleanup]] ·
> 정체 임계·409 최초 발견: [[task-023-roundC-progress-spec]] §3-3·§3-4 · 비동기 전환: [[task-022-async-analysis]].
> Developer가 추가 질문 없이 구현할 수 있는 수준을 목표로 한다. 모든 수치는 코드·라이브 DB에서
> 재확인했고, 실측이 없는 값은 **"실측 없음"으로 표기**했다.

## 0. 결정 요약

| # | 결정 | 스키마 변경 | 정상 경로 DB 부하 증가 | 신규 엔드포인트/cron |
|---|---|---|---|---|
| 정리 방식 | **혼합**: ⓐ analyze 가드가 시효 지난 RUNNING을 그 자리에서 FAILED 마감 후 통과 + ⓑ 상세 GET에서 lazy sweep(분석·전사 공용) | **없음** | **0** (감지는 이미 조회한 데이터로, 쓰기는 고아 발견 시에만) | **0** |
| 환불 계약 | **지금 구현**: plan·cost 결정적 재구성 + `reason` 문자열에 analysisId/recordingId 상관키 삽입(멱등 근거) + CAS와 같은 트랜잭션에서 원장 기록 | 없음 | 0 | — |
| 전사 고아 | 같은 finalize 패턴. 임계는 AbortController 예산 합산의 **결정적 상한**(§4-2). `TRANSCRIBING`만 환불, `UPLOADED`는 무환불. 상태는 **FAILED**로 마감 | 없음 | 0 | — |
| 사용자 표시 | 분석 정체 카드 문구 갱신(확정 문구 §5-1) + 고아 FAILED `errorMessage` 확정 문구(§5-2). 전사 지연·FAILED·폴링정지 문구는 **유지**(§5-3) | 없음 | 0 | — |

폴링 주기 3초 불변 · 신규 폴링 루프 0 · 색/터치 계약 불변(문구만 변경).

## 1. 전제 — Leader 실측 4건 재확인 + 신규 확인 사실

Leader 실측 ①~④는 전부 코드에서 재확인했다(가드 위치 analyze/route.ts:114-125, 메모리 전용
`p.charge` analysisRunner.ts:110, `ANALYSIS_STALL_MS` 파생식 progressStages.ts:61, 전사 동일 구조
pipeline.ts). 그 위에 이번 설계를 좌우하는 **신규 확인 사실 8건**:

### 1-A. ★ 고아 RUNNING은 "환불 안 됨"과 "이미 환불됨" 두 상태가 공존한다

`analysisRunner.ts`의 실패 경로 **순서**가 `refundCharge → FAILED 기록 트랜잭션`이다(:110→:114).
따라서 RUNNING인 채 남는 경로가 둘이다:

| 경로 | 환불 여부 |
|---|---|
| A. LLM 호출 중 프로세스 사망(pm2 재기동) — 통상 케이스 | **환불 안 됨** |
| B. 프로세스 생존, LLM 실패, 환불 성공, **기록 트랜잭션만 실패**(:125 catch — P2028 등, 이 프로젝트에서 실재한 실패 유형) | **이미 환불됨** |

→ 정리가 무조건 환불하면 경로 B에서 **이중 환불**이다. 이것이 멱등 설계(§3-3)의 근거다.

### 1-B. `refundCharge`가 실제로 쓰는 것은 `plan`과 `cost` 둘뿐이다

`usageMeter.ts:168-171`: `charge.plan !== 'TOKEN' || charge.cost <= 0`이면 no-op, 아니면
`refundTokens(userId, charge.cost, reason)`. `usageEventId`·`action`은 환불에 쓰이지 않는다.
→ `ChargeSuccess` 전체를 복원할 필요가 없고 **plan·cost만 재구성**하면 된다:
- `cost`: `COST_TABLE.LLM_ANALYZE(1) = 2` — analyze 라우트의 quantity는 항상 1(코드 고정)이라 **결정적**.
- `plan`: 정리 시점의 `User.role/plan` 조회로 판정(OWNER→면제, SUBSCRIPTION→원장 무관, 그 외→TOKEN 상당).

### 1-C. 원장에는 상관키가 없지만, `reason`이 자유 문자열이고 화면에 표시되지 않는다

`TokenLedgerEntry { userId, delta, reason: String, balanceAfter }` — analysisId/usageEventId 연결 없음.
`reason` 문자열의 사용처 전수 확인: 코드 3곳(runner·upload route·ask route)과 테스트뿐, **화면 표시·
분기 로직 없음**(profile 페이지는 `getTokenBalance`만 사용). → `reason`에 `:${analysisId}`를 붙이는
것은 스키마 변경 없이 가능하고 아무 표시도 깨지 않는다. 이것이 멱등 키가 된다.

### 1-D. 라이브 DB 실측 (2026-08-30, 읽기 전용 조회)

| 항목 | 값 |
|---|---|
| Analysis RUNNING / PENDING | **0 / 0** |
| Recording UPLOADED/TRANSCRIBING/ANALYZING | **0** |
| TokenLedgerEntry 총 행 수 | **0** (OWNER 무과금이라 원장이 한 번도 쓰인 적 없음) |

→ 기존 포맷(`REFUND_LLM_FAILED` id 없음) 잔존 행이 **0건**이라 reason 포맷 전환에 과거 데이터
부담이 없다. 정리 대상 고아도 현재 0건 — 이 라운드는 "다음 사고"를 위한 것이다.

### 1-E. STT 선차감·환불 구조 (전사 경로 확인)

- 선차감: 업로드 라우트가 `checkAndCharge(userId, 'STT', durationSec/60)` — cost = `max(1, ceil(분))`
  (route.ts:169-170, usageMeter COST_TABLE). **차감은 `durationSec` 저장(:159) 뒤, 파이프라인 시작(:179) 앞.**
- 환불: 파이프라인이 throw하면 라우트의 fire-and-forget `.catch`가 `refundCharge(..., 'REFUND_STT_FAILED')`
  (:181) — **프로세스 안에서만** 일어난다. 분석과 동일 구조.
- 단 파이프라인은 **녹음이 삭제된 경우 throw하지 않는다**(pipeline.ts:305-313, 환불 farming 방지) —
  삭제는 환불 대상이 아니라는 기존 계약을 이 사양도 유지한다(§4-4).
- `UPLOADED` 고아의 과금 여부는 판별 불가: "durationSec 저장→차감"과 "차감→TRANSCRIBING 전환" 사이
  **ms 단위 창 2개** 중 어디서 죽었는지 구분할 근거가 DB에 없다 → UPLOADED는 무환불로 마감(§4-3).

### 1-F. 폴링 재예약은 응답 처리 시에만 결정된다 — lazy sweep의 타이밍 근거

`RecordingDetail.client.tsx:144-156`: 다음 폴링 예약 여부는 **폴링 응답을 처리한 뒤** 판정한다.
정체 임계(20분) 통과는 폴링 사이(3초 간격)에 일어나므로, **임계를 넘긴 뒤 반드시 폴링 GET이 1회
더 서버에 도착한다.** 그 GET에서 sweep이 돌면 응답에 이미 FAILED가 실려, 사용자는 정체 카드를
(3초 이내 깜빡임을 제외하면) 보지 않고 곧장 실패 카드+사유를 본다. 폴링이 완전히 멈춘 뒤에는
[다시 확인]/새로고침의 GET이 같은 역할을 한다.

### 1-G. 기타 구조 확인

- `ecosystem.config.js` **`instances: 1`** 실측 — `withUserLock`(프로세스 로컬 프라미스 큐,
  userLock.ts) 전제가 유효하다. 부팅 시 1회 정리 훅(`instrumentation.ts`)은 **현재 프로젝트에 없다**.
- `Recording`에는 **`errorMessage` 컬럼이 없다**(schema.prisma) — 전사 고아 마감 시 사유 문자열을
  남길 자리가 없고, 이번 라운드는 스키마를 늘리지 않으므로 기존 FAILED UI 문구(§5-3)에 맡긴다.
- `Analysis.createdAt`은 Prisma `@default(now())` — 값을 **앱 프로세스(쿼리 엔진)가 생성**하므로
  정리 시 `Date.now()`와의 비교는 같은 시계다(앱-DB 서버 간 시계 드리프트가 판정에 들어가지 않는다).
- `Analysis.PENDING`은 프로덕션 경로에서 미사용(analyze 라우트가 곧장 RUNNING 생성) — 정리 대상 아님.

## 2. 결정 1 — 정리 방식: 비용·정확도·실패 모드 비교

| | ① lazy 정리 (요청 시점) | ① 부팅 1회 | ① pm2 cron 신설 | ② 가드 시효 제외 단독 | **③ 혼합(가드 정리+lazy)** ★권고 |
|---|---|---|---|---|---|
| 실행 주체 | 상세 GET(폴링 겸용) | `instrumentation.ts`(신설 필요) | 신규 인프라 | analyze POST | 가드 + 상세 GET |
| 정상 경로 비용 | 0 (감지는 조회 완료 데이터) | 부팅당 SELECT 2회 | 상시 프로세스 1개 | 0 | 0 |
| 409 영구 차단 해소 | 간접(정리 후 재실행) | 재기동 직후만 | 주기 의존 | 해소 | **직접 해소(가드가 보증)** |
| 고아 행 종결 | 사용자가 그 화면을 볼 때 | 부팅 시 전량 | 주기마다 전량 | **영원히 안 됨** | 화면 접근 시 |
| 환불 실행 지점 | 있음 | 있음 | 있음 | **없음** | 있음 |
| 실패 모드 | sweep 실패 시 원 요청 보호 필요(§6-3 계약으로 해결), 다음 폴링이 자동 재시도 | dev HMR/재기동 중복 실행 검토 필요, 신규 파일·기동 경로 검증 부담 | cron 자체가 새 장애 지점, 이 프로젝트에 전례 없음 | RUNNING 2개 공존(재실행 후), 시효 필터를 가드·runningTemplateIds·폴링 판정 **3곳에 복제**(드리프트 위험), Recording ANALYZING 영구 잔존, 데이터가 거짓인 채 남음 | ② 의 결함 전부 없음 |

**권고: ③ 혼합.** 근거:

1. **가드 내 정리가 이 결함의 의미론적 해법이다.** 409 영구 차단은 가드에서 태어났으므로 가드에서
   죽인다. `withUserLock(analyzeLockKey)` 임계구역 **안**이라(질문 §1 "혼합" 항 답변) 같은
   recording의 분석 시작 경합과 절대 겹치지 않는다 — finalize→선차감→새 RUNNING 생성이 직렬화된다.
2. **lazy sweep의 요청은 "폴링 GET"이다**(질문 "어느 요청?" 답변). §1-F 덕에 정체 확정을 나르는
   마지막 폴링이 자연스러운 정리 지점이고, 정상 상태에서는 **추가 쿼리 0**(감지는 GET이 이미 조회한
   analyses/status/createdAt으로 수행). 08-28 교훈(폴링 경로에 부하를 얹지 말 것) 충족.
3. **부팅 1회는 이번에 도입하지 않는다.** 유일한 추가 가치는 "아무도 다시 열지 않는 녹음"의 환불
   자동화인데 현재 OWNER 단독(환불 no-op)이라 가치가 0이고, `instrumentation.ts` 신설·dev 중복
   실행 검증이라는 새 표면을 지불한다. finalize가 멱등(CAS)이라 **나중에 훅 하나만 추가하면 되는
   구조**로 남는다 — PG 라운드에서 TOKEN 사용자 발생 시 재검토(§3-5).
4. **pm2 cron 기각**: 작업 큐도 cron도 없는 프로젝트에 상시 프로세스를 늘리는 비용이, 재기동
   빈도(사건 단위)로 발생하는 고아 처리라는 이득을 넘는다.
5. **② 단독 기각**: 표의 실패 모드 열 그대로. 특히 시효 판정이 서버 가드·클라이언트
   `runningTemplateIds`·폴링 판정 3곳으로 복제되는 순간, 이 프로젝트가 08-28~29에 여섯 번 겪은
   "한 곳만 고치고 다른 경로를 놓치는" 드리프트를 구조로 만들어 두는 셈이다.

### 2-1. 두 지점의 역할 분담과 동시성

- **가드(필수)**: 시효 지난 RUNNING 발견 → `finalizeOrphanAnalysis` 호출 후 통과. finalize가
  throw하면 라우트는 500으로 실패시킨다(그 시점 DB가 앓고 있다는 뜻 — 어중간한 이중 RUNNING
  상태를 만들지 않는다. 다음 시도·다음 폴링 sweep이 재시도한다).
- **sweep(권장)**: 상세 GET에서 그 녹음의 시효 지난 RUNNING **전부** + 전사 고아를 마감. **절대
  throw하지 않는 계약**(§6-3) — 정리 실패는 로그만 남기고 원 GET은 정상 응답한다. 폴링이 3초마다
  재시도해 주므로 자연 자가치유다.
- **sweep은 락 밖에서 돈다** — 안전 근거는 락이 아니라 **CAS**(`updateMany where status='RUNNING'`)다.
  가드와 sweep이 동시에 같은 행을 마감하려 해도 한쪽만 count=1을 얻고, 환불은 승자의 트랜잭션
  안에서만 실행된다(§3-3). 20분 시효는 결정적이므로(§1의 진행 중 러너와 겹칠 가능성 0) 락이 필요 없다.

## 3. 결정 2 — 환불 계약

### 3-1. 결론: **이번 라운드에 구현한다** (스키마 변경 없이)

"OWNER 면제이니 환불 없이 가고 나중에" 안도 검토했다. 기각 근거:

- 올바른 환불에 필요한 것은 스키마가 아니라 **① reason 상관키 ② CAS 동일 트랜잭션 멱등** 두
  가지뿐이고, 둘 다 코드 변경만으로 된다(§1-C). 지금이 원장이 0행(§1-D)이라 포맷 전환 비용이
  0인 유일한 시점이다 — TOKEN 사용자가 생긴 뒤 도입하면 상관키 없는 과거 행이 영구 미해결로 남는다.
- 위험이 0인 지금(OWNER no-op) 구현·리뷰·QA를 끝내 두는 것이, PG 라운드 압박 속에서 과금 코드를
  건드리는 것보다 안전하다.

### 3-2. 재구성 규칙 (질문 "원장 기록만으로 ChargeSuccess 재구성 가능한가" 답변)

원장만으로는 **불가**하다 — TOKEN 경로만 `{delta:-cost, reason:action}`을 남기고
SUBSCRIPTION/OWNER는 원장 무기록(UsageEvent만), 어느 쪽에도 analysisId가 없다. 그러나 §1-B대로
필요한 것이 plan·cost뿐이므로 원장 없이 재구성한다:

```
plan  = user.role==='OWNER' ? 'OWNER' : user.plan==='SUBSCRIPTION' ? 'SUBSCRIPTION' : 'TOKEN'
cost  = 분석: COST_TABLE.LLM_ANALYZE(1) = 2 VVT
        전사: COST_TABLE.STT(durationSec/60) = max(1, ceil(durationSec/60)) VVT
환불 실행 = plan이 TOKEN 상당일 때만 (기존 refundCharge와 동일 판정)
```

### 3-3. 멱등성 — 이중 환불 방지 (질문 ★ 답변)

세 겹으로 막는다. 전부 **하나의 `withTokenLedgerLock` 트랜잭션** 안이다:

1. **CAS가 1차 게이트**: `tx.analysis.updateMany({ where: { id, status: 'RUNNING' }, data: { status:'FAILED', ... } })`
   — count 0이면 이미 마감된 것, 환불 없이 종료. 정리가 몇 번 돌아도 CAS 승자는 하나다.
2. **reason 상관키가 2차 게이트** (§1-A 경로 B 방어): 환불 전에
   `tx.tokenLedgerEntry.findFirst({ where: { userId, reason: { in: ['REFUND_LLM_FAILED:<id>', 'REFUND_ORPHAN_ANALYSIS:<id>'] } } })`
   — 러너가 이미 환불한 고아(경로 B)를 식별해 건너뛴다. 이를 위해 **러너의 환불 reason을
   `REFUND_LLM_FAILED:${analysisId}`로, 업로드 라우트를 `REFUND_STT_FAILED:${recordingId}`로 변경**한다
   (ask 라우트는 동기 실행이라 고아가 없으므로 변경하지 않는다).
3. **원자성**: CAS·상관키 확인·원장 기록이 같은 트랜잭션이므로 "환불만 되고 마감 안 됨" /
   "마감만 되고 환불 유실" 중간 상태가 없다. `withTokenLedgerLock`의 User FOR UPDATE가 동시
   차감·환불과의 원장 경합도 기존 계약대로 직렬화한다(tokenLedger.ts 헤더 계약 준수 —
   차감·환불 목적의 원장 쓰기는 반드시 이 락 경유).

락 순서 검토(Reviewer 확인 포인트): 이 트랜잭션은 User(FOR UPDATE) → Analysis → TokenLedgerEntry →
Recording 순으로만 잡는다. User 락을 잡는 다른 경로(checkAndCharge TOKEN 분기·refundTokens)는 락 안에서
Analysis/Recording을 건드리지 않고, Analysis/Recording을 쓰는 다른 경로(러너·파이프라인 트랜잭션)는
User 락을 잡지 않는다 — 순환 없음.

### 3-4. 남는 위험 (명시 — 스탬프 도입 전까지 잔존)

| 위험 | 크기 | 해소 시점 |
|---|---|---|
| plan 변경 창: 차감 시 TOKEN → 정리 시 SUBSCRIPTION이면 환불 누락(역방향이면 과잉) | 현재 **발생 불가**(plan 변경 UI·PG 미존재). PG 도입 후에도 "고아 발생~정리 사이에 plan을 바꾼" 교집합만 | PG 라운드 스탬프(§3-5) |
| 가격 변경 창: 정리 시점 COST_TABLE이 차감 시점과 다르면 차액 오차 | 가격 개정 이력 0회. 개정 시 주의 항목 | 동일 |
| STT ±1 VVT 경계: 차감은 `ceil(원본초/60)`, 재구성은 `ceil(round(원본초)/60)` — 원본이 분 경계 +0.5초 안이면 1 VVT **과소 환불** | 발생 창 ≈ 길이 분포의 0.8%, 방향은 항상 과소(farming 불가) | 동일 |
| UPLOADED 고아 무환불(§1-E) — 과금됐을 수도 있는 ms 창 | ms 단위 창 2개, 현재 OWNER라 실피해 0 | 동일 |
| 정리 전에 사용자가 녹음을 삭제하면 전사 환불 기회 소멸(행이 사라져 sweep 불가) | 기존 DELETE 무환불 계약(§4-4)과 일관. OWNER라 실피해 0 | PG 라운드에서 재검토 |

### 3-5. PG 라운드 선행 조건으로 기록 (이번 라운드 아님)

실 TOKEN 사용자를 받기 **전에**: `Analysis`/`Recording`에 차감 스탬프(`chargedTokens Int?` +
`chargePlan String?`, nullable 추가 — `prisma db push` 무중단, 롤백=컬럼 drop) 도입으로 §3-4 표의
재구성 오차를 전부 제거하고, 그때 "아무도 안 여는 녹음"의 환불을 위해 부팅 sweep 추가를 재검토한다.
[[task-010-phase9-billing-structure]]에 이 선행 조건을 연결할 것.

## 4. 결정 3 — 전사 고아(`TRANSCRIBING`/`UPLOADED`)

### 4-1. 분석 finalize와 같은 패턴, 다른 임계

`Recording.status='ANALYZING'` 고아는 별도 처리가 **불필요**하다 — ANALYZING은 항상 RUNNING
Analysis와 함께 태어나므로(라우트가 RUNNING 생성→ANALYZING 전환 순서; 그 사이 사망 시 상태는
TRANSCRIBED로 남는다) 분석 finalize가 마감하면서 조건부로 복원한다(§6-1).

### 4-2. 시효 — 표시용 잠정 임계가 아니라 **결정적 상한**을 쓴다 (질문 "결정적 상한이 있는지" 답변)

**있다 — 크기가 클 뿐이다.** 파이프라인의 모든 외부 호출에 AbortController/spawn timeout 상한이
걸려 있음을 확인했다(ffmpeg 정규화 20분·분할 10분: pipeline.ts:125,131 / 청크당 `CHUNK_TIMEOUT_MS`
45분·diarize `max(90분, 2×길이)`: whisper/client.ts:67-72 / 저장 트랜잭션: txBudget 유도 예산).
합산:

```
resolveTranscribeOrphanMs(durationSec):
  d = 유한 양수면 durationSec, 아니면 MAX_RECORDING_MIN(기본 60)×60   ← null이면 최악값으로 보수적
  N = ceil(d / TRANSCRIBE_CHUNK_SEC)
  = 20분(정규화) + 10분(분할) + N×45분(청크) + max(90분, 2d)(화자분리) + 15분(여유)
```

여유 15분의 몫: 명시 상한이 없는 단건 DB 쿼리들(진행률 갱신·Speaker upsert)·업로드 파일 쓰기·저장
트랜잭션(예산 상한 ≤10분이나 실측 1.8초) — 이들이 15분을 넘기면 어차피 DB 장애 국면이다. 참고값:
d=2111초→315분, d=3600초→435분(라운드 C의 "7시간대"와 일치), d=30초→180분.

라운드 C의 `TRANSCRIBE_POLL_STOP_*`(잠정 임계)를 데이터 마감에 **쓰지 않는 이유**: 그건 실측
1건 기반 UX 휴리스틱이라 "죽었다"의 증명이 아니다. 표시는 잠정 임계, **데이터 마감은 결정적
상한** — 이 원칙이 라운드 C가 세운 "보여주는 것 전부가 사실" 기조의 연장이다. 대가는 전사 고아가
수 시간 뒤에야 자동 마감된다는 것인데, 사용자 탈출구는 이미 별도로 있다(삭제 후 재업로드 —
DELETE 핸들러의 공식 정책, [id]/route.ts:75-84) — 자동 마감은 정직한 상태·환불을 위한 백스톱이다.

시효 앵커: `Transcript.createdAt ?? Recording.createdAt`(progressStages `resolveTranscriptElapsedMs`와
동일 규칙 — UPLOADED 고아는 Transcript가 없다).

### 4-3. 상태 복원: **FAILED** (질문 답변)

| 후보 | 판정 |
|---|---|
| `FAILED` ★ | 기존 파이프라인 실패 경로와 동일 의미론(pipeline.ts:316). 세그먼트 미발행 상태와 일치하고, FAILED 전용 UI("전사 처리 중 오류… 다시 업로드해 주세요")·삭제 흐름이 이미 있다 |
| `UPLOADED` | 거짓 상태 — "재전사 대기"처럼 보이지만 재전사 트리거 경로가 없다(재업로드=새 Recording). 폴링 판정에도 다시 걸린다 |
| `TRANSCRIBED` | 명백한 거짓 — 세그먼트가 0건인데 완료를 주장, 분석 시작까지 허용하게 된다 |

CAS는 스냅샷 상태를 조건으로 건다: `updateMany({ where: { id, status: <스냅샷의 UPLOADED|TRANSCRIBING> } })`
— 그 사이 상태가 움직였으면(살아 있었다는 뜻) count 0으로 안전하게 물러난다.
환불(§3 규칙 동일 적용)은 **스냅샷이 TRANSCRIBING일 때만**(§1-E — UPLOADED는 과금 여부 판별 불가).
`Recording`에 errorMessage 컬럼이 없으므로 사유는 서버 로그로만 남긴다(§1-G, 스키마 불변 원칙).

### 4-4. 삭제와의 관계

TRANSCRIBING 삭제 허용 + 무환불이라는 기존 계약(pipeline.ts farming 방지 주석, DELETE 핸들러 정책)은
**그대로 둔다**. 시효 전 삭제 시 환불 기회가 소멸하는 것은 §3-4 표에 잔존 위험으로 명시했다 —
결정적 상한(수 시간) 안에는 파이프라인 생존 여부를 증명할 수 없어, 삭제 시점 환불은 러너 환불과의
이중 환불 가능성을 다시 연다. 범위 밖.

## 5. 결정 4 — 사용자에게 보이는 것 (확정 문구)

### 5-1. 분석 정체 카드 (AnalysisResultPanel.tsx:351-355 교체)

정리 도입으로 "빠져나갈 길 없음" 전제가 바뀌므로 갱신한다. §1-F대로 이 카드는 정상 흐름에서
최대 3초 깜빡임 또는 sweep 실패 시에만 보인다 — 문구는 그 두 경우 모두 참이어야 한다:

> 분석이 중단된 것으로 보입니다. 최대 실행 상한(20분)이 지나도 완료되지 않았습니다. [다시 확인]을 누르거나 화면을 새로고침하면 이 분석이 실패로 정리되고, 같은 템플릿으로 다시 분석을 실행할 수 있습니다.

("20분"은 하드코딩하지 말고 `Math.round(ANALYSIS_STALL_MS / 60000)` 파생 표기 — 라운드 C가
상수를 파생식으로 만든 이유와 동일. 코드 주석의 "다시 실행하세요라고 말하지 않는다" 문단(:348-350)은
이 사양 §2 근거로 교체할 것.)

### 5-2. 고아 분석 FAILED의 `errorMessage` (finalize가 저장, 이력 카드·상단 실패 알림에 표시)

기본:

> 분석이 최대 실행 상한(20분)이 지나도 완료되지 않아 실패로 정리했습니다. 서버가 재시작되면 진행 중이던 분석은 복구되지 않습니다. 같은 템플릿으로 다시 분석을 실행할 수 있습니다.

TOKEN 상당 plan에서 환불이 실제 실행된 경우에만 뒤에 덧붙인다:

> 차감된 토큰 2 VVT는 환불되었습니다.

(2는 재구성 cost 값을 그대로 출력. OWNER/SUBSCRIPTION은 덧붙이지 않는다 — 차감이 없거나 원장
무관이라 "환불되었습니다"가 거짓이 된다.)

### 5-3. 유지 판정 (변경하지 않는 문구와 그 근거)

| 문구 | 판정 |
|---|---|
| 전사 지연 안내 "…서버가 재시작된 경우 이 전사는 자동으로 이어지지 않습니다 — 오래 지속되면 이 녹음을 삭제한 뒤 다시 업로드해 주세요." | **유지.** 정리는 전사를 "이어주지" 않고 수 시간 뒤 FAILED로 마감할 뿐이다(§4-2). 삭제 후 재업로드가 여전히 가장 빠른 탈출구라 안내가 계속 참이다 |
| Recording FAILED 문구 "전사 처리 중 오류가 발생했습니다. 다시 업로드해 주세요." | **유지.** 전사 고아 마감 후 상태가 FAILED이므로 이 문구가 그대로 적용되고, 행동 지침도 정확하다 |
| 폴링 정지 안내 "진행 상황 자동 확인을 멈췄습니다. 처리는 서버에서 계속되고 있을 수 있습니다." | **유지.** 전사는 POLL_STOP(잠정 임계)이 결정적 상한보다 훨씬 이르므로 "계속되고 있을 수 있다"가 사실이다. 분석 정체 시에는 [다시 확인] 클릭이 곧 sweep 트리거라 행동 유도로도 옳다 |
| 10분 지연 안내(분석 SLOW_NOTICE) | **유지.** 정리와 무관 |

`runningTemplateIds`(버튼 비활성)는 **클라이언트 로직을 바꾸지 않는다** — sweep이 행을 FAILED로
바꾸면 다음 응답에서 자동으로 버튼이 살아난다. 시효 필터를 클라이언트에 복제하지 않는 것이 §2
권고(판정 지점 최소화)의 일부다.

## 6. 의사코드 — Developer 인계

### 6-1. 신규 `src/lib/recordings/orphanCleanup.ts` (서버 전용 — `whisper/client`를 import하므로 클라이언트 번들에 넣지 말 것. progressStages와 분리하는 이유가 이것이다)

```
import { ANALYSIS_STALL_MS, TRANSCRIBE_CHUNK_SEC } from './progressStages'
import { CHUNK_TIMEOUT_MS, resolveDiarizeTimeoutMs } from '@/lib/whisper/client'
import { FFMPEG_NORMALIZE_TIMEOUT_MS, FFMPEG_SPLIT_TIMEOUT_MS } from '@/lib/whisper/pipeline'
  // ↑ pipeline.ts의 인라인 리터럴(20분·10분)을 export const로 승격해 단일 출처화
  //   (progressStages가 CHUNK_SEC에 했던 것과 동일한 이유)
import { COST_TABLE } from '@/lib/billing/usageMeter'
import { appendLedgerEntry, withTokenLedgerLock } from '@/lib/billing/tokenLedger'

export const TRANSCRIBE_ORPHAN_MARGIN_MS = 15 * 60 * 1000   // §4-2 여유 몫 주석 필수
const MAX_RECORDING_MIN = Number(process.env.MAX_RECORDING_MIN) || 60   // 업로드 라우트와 동일 규칙

export function resolveTranscribeOrphanMs(durationSec: number | null): number
  d = 유한 양수 ? durationSec : MAX_RECORDING_MIN * 60
  N = ceil(d / TRANSCRIBE_CHUNK_SEC)
  return FFMPEG_NORMALIZE_TIMEOUT_MS + FFMPEG_SPLIT_TIMEOUT_MS
       + N * CHUNK_TIMEOUT_MS + resolveDiarizeTimeoutMs(d) + TRANSCRIBE_ORPHAN_MARGIN_MS

async function resolveRefundPlan(tx, userId): 'OWNER'|'SUBSCRIPTION'|'TOKEN'   // §3-2

export async function finalizeOrphanAnalysis(
  { analysisId, recordingId, userId }: {...}
): Promise<'finalized' | 'already-finalized'>
  return withTokenLedgerLock(userId, async (tx) => {
    won = await tx.analysis.updateMany({
      where: { id: analysisId, status: 'RUNNING' },          // ← CAS. 멱등 1차 게이트(§3-3)
      data: { status: 'FAILED', errorMessage: <§5-2 기본 문구> },
    })
    if (won.count === 0) return 'already-finalized'

    plan = await resolveRefundPlan(tx, userId)
    if (plan === 'TOKEN') {
      cost = COST_TABLE.LLM_ANALYZE(1)                       // = 2, 결정적 재구성(§3-2)
      already = await tx.tokenLedgerEntry.findFirst({        // 멱등 2차 게이트(§1-A 경로 B)
        where: { userId, reason: { in: [
          `REFUND_LLM_FAILED:${analysisId}`, `REFUND_ORPHAN_ANALYSIS:${analysisId}` ] } },
      })
      if (!already) {
        await appendLedgerEntry(tx, userId, cost, `REFUND_ORPHAN_ANALYSIS:${analysisId}`)
        errorMessage에 §5-2 환불 문장 덧붙여 재기록(같은 tx의 analysis.update 1회)
      }
    }

    stillRunning = await tx.analysis.count({ where: { recordingId, status: 'RUNNING' } })
    if (stillRunning === 0) {
      await tx.recording.updateMany({                        // 다른 템플릿 분석 진행 중이면 건드리지 않음
        where: { id: recordingId, status: 'ANALYZING' },     // ANALYZING일 때만 — 러너 실패 경로와 동일 복원
        data: { status: 'TRANSCRIBED' },
      })
    }
    console.info(`[orphanCleanup] analysis=${analysisId} 고아 마감 plan=${plan} ...`)
    return 'finalized'
  })

export async function finalizeOrphanTranscription(
  { recordingId, userId, snapshotStatus, durationSec }: {...}   // snapshotStatus: 'UPLOADED'|'TRANSCRIBING'
): Promise<'finalized' | 'already-finalized'>
  return withTokenLedgerLock(userId, async (tx) => {
    won = await tx.recording.updateMany({
      where: { id: recordingId, status: snapshotStatus },    // 스냅샷 조건 CAS(§4-3)
      data: { status: 'FAILED' },
    })
    if (won.count === 0) return 'already-finalized'
    if (snapshotStatus === 'TRANSCRIBING' && durationSec 유한 양수) {   // UPLOADED는 무환불(§1-E)
      plan = await resolveRefundPlan(tx, userId)
      if (plan === 'TOKEN') {
        cost = COST_TABLE.STT(durationSec / 60)
        already = findFirst reason in [`REFUND_STT_FAILED:${recordingId}`, `REFUND_ORPHAN_STT:${recordingId}`]
        if (!already) appendLedgerEntry(tx, userId, cost, `REFUND_ORPHAN_STT:${recordingId}`)
      }
    }
    console.info(...)
    return 'finalized'
  })

/** GET 상세가 이미 조회한 스냅샷으로 판정만 하고, 고아 발견 시에만 finalize를 부른다.
 *  절대 throw하지 않는다 — 개별 finalize를 try/catch로 감싸 로그 후 계속(§2-1). */
export async function sweepRecordingOrphans(snapshot: {
  id, userId, status, durationSec,
  createdAt, transcriptCreatedAt: string | null,
  analyses: { id, status, createdAt }[],
}): Promise<boolean>                                          // true = 뭔가 바꿨거나 이미 바뀌어 있음(재조회 필요)
  now = Date.now(); changed = false
  for (a of snapshot.analyses where status==='RUNNING' && now - Date.parse(a.createdAt) > ANALYSIS_STALL_MS)
    try { await finalizeOrphanAnalysis(...); changed = true } catch (e) { console.error(...) }
  if (snapshot.status === 'UPLOADED' || snapshot.status === 'TRANSCRIBING') {
    anchor = transcriptCreatedAt ?? createdAt                 // progressStages 앵커 규칙과 동일(§4-2)
    if (now - Date.parse(anchor) > resolveTranscribeOrphanMs(durationSec))
      try { await finalizeOrphanTranscription(...); changed = true } catch (e) { console.error(...) }
  }
  return changed
```

트랜잭션 예산: finalize는 단일행 쿼리 ≤7개 고정이라 콜백형 기본 상한(5초·maxWait 2초)을 그대로
쓴다 — 행 수 비례 작업이 없어 txBudget 유도 대상이 아니다(주석으로 이 판정을 남길 것, 08-28 계열
점검 기준: "콜백형 + 행 수 비례" 둘 다일 때만 예산 유도).

### 6-2. `analyze/route.ts` 가드 변경 (임계구역 안, ~10줄)

```
const running = await prisma.analysis.findFirst({
  where: {...}, select: { id: true, createdAt: true },        // createdAt 추가
  orderBy: { createdAt: 'desc' },
})
if (running) {
  if (Date.now() - running.createdAt.getTime() <= ANALYSIS_STALL_MS)
    return { kind: 'duplicate', analysisId: running.id }      // 살아 있을 가능성 → 기존 409
  await finalizeOrphanAnalysis({ analysisId: running.id, recordingId: recording.id, userId: session.user.id })
  // 반환값 불문 통과 — 'already-finalized'는 sweep이 먼저 정리했다는 뜻.
  // throw는 전파(라우트 500) — §2-1 근거. 이후 기존 checkAndCharge → create 흐름 그대로.
}
```

### 6-3. `[id]/route.ts` GET 변경 (~8줄)

404 체크 **뒤에**:

```
const swept = await sweepRecordingOrphans({ ...recording 스냅샷... })   // 계약상 throw 없음
if (swept) {
  refreshed = await prisma.recording.findUnique({ ...동일 include... }).catch(() => null)
  if (refreshed) recording = refreshed        // 재조회 실패 시 원본 그대로 응답 — 다음 폴링이 본다
}
```

### 6-4. reason 상관키 변경 2곳 + 기존 테스트 갱신

- `analysisRunner.ts:110`: `'REFUND_LLM_FAILED'` → `` `REFUND_LLM_FAILED:${p.analysisId}` ``
- `recordings/route.ts:181`: `'REFUND_STT_FAILED'` → `` `REFUND_STT_FAILED:${recording.id}` ``
- ask 라우트는 변경하지 않는다(동기 실행 — 고아 없음. 주석으로 이유 남길 것).
- 깨지는 **기존** 테스트(Developer 갱신 대상, 2026-08-29 규칙): `analyze/__tests__/failureSurface.test.ts:193`,
  `recordings/__tests__/analysisRunner.test.ts:124`. (`usageMeter.test.ts`는 refundCharge를 직접
  호출하므로 영향 없음 — 시그니처 불변.)

### 6-5. 문구 변경

- `AnalysisResultPanel.tsx:351-355` → §5-1 확정 문구(+주석 :348-350 교체).
- 그 외 문구 변경 없음(§5-3).

## 7. 부하·동시성 총점검 (08-28 제약 준수 확인)

- 폴링 주기 3초 불변, 신규 엔드포인트 0, 신규 폴링 루프 0.
- **정상 경로(고아 없음) 추가 DB 쿼리 0** — sweep 감지는 GET이 이미 조회한 데이터, 가드는 기존
  findFirst의 select에 createdAt 1필드 추가뿐.
- 고아 발견 시에만: finalize 트랜잭션(단일행 ≤7문) + GET 재조회 1회. 발생 빈도는 재기동 사건 단위.
- finalize 실패 시 3초 폴링이 재시도하는 것은 의도된 자가치유다 — 로그가 3초마다 쌓이는 것이
  거슬리면 그 자체가 DB 장애 신호라 운영 신호로 수용한다(스로틀 상태 추가는 복잡도 대비 이득 없음).
- 원장 조회(`reason in [...]`)는 인덱스 `[userId, createdAt]`로 사용자 행만 스캔 — MVP 규모에서
  무시 가능. reason 전용 인덱스는 도입하지 않는다(스키마 불변).

## 8. 스키마 변경 — 없음 (마이그레이션·롤백 해당 없음)

이번 라운드는 Prisma 스키마·DB 구조를 건드리지 않는다. 라이브 DB(Recording 4건·원장 0행)에
가해지는 변경은 고아 발견 시의 행 UPDATE·원장 INSERT뿐이다. 미래의 올바른 스탬프 형태는 §3-5에
기록했다.

## 9. 테스트 입력 → 기대 출력 (QA 작성용 — `__tests__` 신규는 QA 소관)

### 9-A. `resolveTranscribeOrphanMs`

| durationSec | 기대 (분) | 산식 확인 |
|---|---|---|
| 2111 | 315 | 30+4×45+90+15 |
| 3600 | 435 | 30+6×45+120+15 |
| 30 | 180 | 30+1×45+90+15 |
| null / NaN / 0 | 435 | 최악값(60분) 폴백 |

### 9-B. `finalizeOrphanAnalysis` 멱등·환불 분기

| 사전 상태 | 기대 |
|---|---|
| RUNNING, user=OWNER | FAILED + errorMessage(§5-2 기본) + 원장 무기록 + 반환 'finalized' |
| RUNNING, plan=TOKEN, 선차감 -2 존재, 환불 이력 없음 | FAILED + 원장 `+2 REFUND_ORPHAN_ANALYSIS:<id>` 1건 + errorMessage에 환불 문장 포함 |
| RUNNING, plan=TOKEN, `REFUND_LLM_FAILED:<id>` 이미 존재(§1-A 경로 B) | FAILED + **원장 추가 기록 없음** |
| 같은 id로 2회 연속 호출 | 2회차 'already-finalized' + 원장 총 1건(이중 환불 없음) |
| FAILED(이미 마감) | 'already-finalized', 아무 쓰기 없음 |
| recording에 다른 RUNNING(타 템플릿) 존재 | Analysis만 FAILED, Recording.status **불변** |
| recording에 다른 RUNNING 없음 + status=ANALYZING | Recording → TRANSCRIBED |

### 9-C. 가드 (analyze POST)

| RUNNING 행 나이 | 기대 |
|---|---|
| 19분 | 409 (기존과 동일 — **음성 대조군**) |
| 21분 | 그 행 FAILED 마감 → 선차감 → 새 RUNNING 생성 → 202 |
| 21분이지만 직전에 sweep이 이미 FAILED로 마감 | 'already-finalized' 무시하고 202 |
| RUNNING 없음 | 202 (기존과 동일) |

### 9-D. sweep (상세 GET)

| 스냅샷 | 기대 |
|---|---|
| RUNNING 21분 1건 | 응답의 해당 analysis가 FAILED + errorMessage 포함(재조회 반영) |
| RUNNING 5분 1건 | 아무 변화 없음(**음성 대조군**), 추가 쿼리 0 |
| TRANSCRIBING, 앵커 경과 > `resolveTranscribeOrphanMs` | Recording FAILED + (TOKEN이면) `REFUND_ORPHAN_STT` 원장 |
| UPLOADED, durationSec=null, 경과 > 435분 | Recording FAILED, **환불 없음** |
| finalize가 throw하도록 mock | GET은 200 정상 응답(원본 데이터), 에러 로그만 |

### 9-E. 라이브 검증 절차 (QA — 전용 테스트 계정/레코드만, Owner 계정 금지)

1. 재기동 전 `SELECT COUNT(*) FROM Analysis WHERE status='RUNNING'` = 0 확인(작업 이력서 제약).
2. 테스트 녹음에 분석 시작 → pm2 재기동 → RUNNING 1건 실측.
3. 실대기 대신 시간 여행: 그 행만 `UPDATE Analysis SET createdAt = NOW() - INTERVAL 21 MINUTE WHERE id=...`.
4. 상세 페이지 열기(또는 [다시 확인]) → FAILED 전환·문구 표시·같은 템플릿 [분석 실행] 활성 → 재실행 202 확인.
5. 대조군: 조작하지 않은 fresh RUNNING이 409를 유지하는지(3번을 건너뛴 별도 시도).
6. TOKEN 환불 분기: `plan='TOKEN'` 테스트 사용자 + 원장 충전/차감 시딩 후 4번 반복 → `REFUND_ORPHAN_ANALYSIS` 1건·잔액 복원·재실행 시 재차감 확인.

## 10. 실측 공백과 측정 방법

| 공백 | 왜 필요한가 | 방법 |
|---|---|---|
| 전사 고아의 실제 발생~마감 간격 | §4-2 여유 15분의 타당성 | finalize `console.info`의 anchor 대비 경과 로깅(코드에 이미 포함) — 실사고 발생 시 자동 축적 |
| 앱-DB 시계 드리프트 | §1-G의 "같은 시계" 전제는 Prisma now()가 엔진 생성이라는 데 의존 — 전제 검증용 | `SELECT NOW(3)` vs `new Date()` 1회 대조 스크립트(운영 점검 시) |
| sweep 발화 빈도 | 부팅 sweep 추가 필요성 판단(§2 근거 3) | `[orphanCleanup]` 로그 관찰 — 추가 코드 불필요 |

## 11. Developer 인계 체크리스트

대상 파일:
- `src/lib/recordings/orphanCleanup.ts` **(신규)** — §6-1 전체
- `src/lib/whisper/pipeline.ts` — ffmpeg 타임아웃 리터럴 2개를 export const로 승격(동작 불변)
- `src/app/api/recordings/[id]/analyze/route.ts` — §6-2 가드(+select에 createdAt)
- `src/app/api/recordings/[id]/route.ts` — §6-3 sweep+재조회
- `src/lib/recordings/analysisRunner.ts` — §6-4 reason 상관키
- `src/app/api/recordings/route.ts` — §6-4 reason 상관키
- `src/components/recording/AnalysisResultPanel.tsx` — §5-1 문구(로직 불변)
- 기존 테스트 2파일 갱신(§6-4 — 깨진 것만)

지킬 것:
- 문구는 §5의 확정 문자열 그대로(창작 금지). "20분"은 `ANALYSIS_STALL_MS` 파생 표기.
- `orphanCleanup.ts`를 클라이언트 컴포넌트에서 import 금지(node:http 의존 전이 — §6-1 주석).
- sweep은 절대 throw하지 않는 계약 — GET 응답을 죽이면 폴링 화면 전체가 에러로 덮인다.
- 클라이언트 폴링·`runningTemplateIds`·시효 판정 로직 변경 금지(§5-3) — 판정 지점은 서버 2곳뿐.
- 배포 전 `RUNNING 0건` 실측(작업 이력서 제약) — 단 이 라운드 이후로는 고아가 생겨도 자동 정리된다.

## 12-R. Leader 판정 (2026-08-30) — 3건 모두 처리

| # | 항목 | 판정 |
|---|---|---|
| 1 | **환불을 이번 라운드에 구현**(§3-1) | **승인.** 결정적 이유는 §1-D의 **원장 0행**이다 — `reason` 포맷을 상관키로 바꾸는 데 과거 데이터 부담이 **전혀 없는 유일한 시점**이고, 그 창은 TOKEN 사용자가 한 명이라도 생기는 순간 닫힌다. "OWNER 면제이니 연기"는 지금 미루면 **나중엔 마이그레이션이 필요해지는** 선택이다. 멱등 설계(CAS + 상관키 + 단일 트랜잭션)도 이번에 함께 굳혀야 §1-A의 "기환불 고아"를 이중 환불하지 않는다. |
| 2 | **부팅 sweep 미도입**(§2 근거 3) | **수용.** 이 프로젝트엔 작업 큐도 cron도 없고, Next.js 부팅 훅은 초기화가 여러 번 일어날 수 있어 신뢰하기 어렵다. §1-F가 보인 대로 **정체 임계를 넘긴 뒤 폴링 GET이 반드시 1회 더 도착**하므로 사용자가 기다리는 건은 전부 덮인다. 남는 건 **"아무도 열지 않는 녹음"의 환불 지연**뿐인데, 그건 아무도 기다리지 않는 건이다. §3-5대로 PG 라운드에서 재검토. |
| 3 | PG 선행 조건 연결(§3-5) | **승인.** 차감 스탬프(`chargedTokens`/`chargePlan`)를 실 TOKEN 사용자 수용 **전** 필수 선행으로 [[task-010-phase9-billing-structure]]·board.md에 연결한다. |

**추가 지시 — `reason` 포맷 변경의 파급을 전수로 확인할 것.**
`REFUND_LLM_FAILED` → `REFUND_LLM_FAILED:${analysisId}` 변경은 **문자열 정확 일치를 단언하는 기존
테스트를 깨뜨린다**(`analysisRunner.test.ts`, `usageMeter.test.ts` 등). 그건 정상이고 계약대로
Developer가 갱신하면 된다. 다만 **`reason`을 읽어 판단·집계·표시하는 코드가 정말 없는지**를
전수로 확인하고 근거를 보고하라 — Analyst는 "자유 문자열·화면 미표시"라고 했으나, 그 주장이
틀리면 이력 화면이나 집계가 조용히 어긋난다.

## 12. Leader 판단 필요 항목 (원본 — 위 12-R에서 처리됨)

1. **환불을 이번 라운드에 구현(§3-1)** — "OWNER 면제이니 연기" 대안 대비 판단 근거를 §3-1에 적었다. 승인 여부.
2. **부팅 sweep 미도입(§2 근거 3)** — "아무도 안 여는 녹음"의 환불이 화면 접근 시까지 지연되는 것을 수용하는지.
3. §3-5의 PG 라운드 선행 조건(스탬프 스키마)을 [[task-010-phase9-billing-structure]] 백로그에 연결.
