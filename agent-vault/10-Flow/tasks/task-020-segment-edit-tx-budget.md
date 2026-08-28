---
tags:
  - type/task
  - domain/transcription
  - domain/bug
aliases:
  - 세그먼트 수정 트랜잭션 5초 만료
  - 같은 계열 네 번째
status: doing
updated: 2026-08-28
---
# task-020 [BUG] 세그먼트 수정 라우트가 같은 5초 기본 상한에 걸린다 (같은 계열 4번째)

> 발견 경위: [[task-019-transaction-timeout]]의 감사(REV-019 **H-1**)에서 나왔다. task-019
> Developer가 "다른 `$transaction` 호출부는 성격이 다르다"고 판단한 곳 중 **한 곳이 실제로
> 같은 계열 결함**이었다 — 그 판단이 틀렸다는 것이 이 task의 출발점이다.
>
> 계열 선행: [[task-018-fetch-headers-timeout]](undici 300초·소켓 5초),
> [[task-019-transaction-timeout]](Prisma 트랜잭션 5초, 파이프라인).
> 원 설계: [[task-015-crud-completeness]](IMP-002 전사 수정).

## 증상 (아직 관측되지 않음 — 구조로 확정된 결함)

**라이브에서 이 결함이 발생한 로그는 아직 없다.** 그럴 수밖에 없다 —
`PATCH /api/recordings/[id]/segments/[segmentId]`는 `progressPct === 100`일 때만 열리는데,
긴 녹음의 전사가 성공하기 시작한 것이 [[task-019-transaction-timeout]] 배포(`5e6df9d`)
직후이기 때문이다. **task-019가 통과시켜 준 바로 그 녹음에서만 발현되는 결함**이다.

## 원인

`src/app/api/recordings/[id]/segments/[segmentId]/route.ts:155`의
`prisma.$transaction(async (tx) => ...)`가 **옵션 없이** 호출돼 Prisma 콜백형 기본 상한
5000ms가 적용된다. 그 안에 **녹음 길이에 비례하는 작업이 2개** 있다:

| 트랜잭션 안 작업 | 길이 비례 | 규모 (35분 / 60분) |
|---|---|---|
| `transcriptSegment.updateMany` (수정 대상 1건) | ✗ | 1행 |
| `transcriptSegment.findMany` (전 세그먼트) | **○** | 약 1000행 / 2000행 |
| `buildFullText(rows)` (CPU) | ○ | **실측 0.23ms** — 비용 요인 아님 |
| `transcript.update` (LongText 전문 재기록) | **○** | 약 130KB / 260KB |
| `transcriptSegment.findUnique` (1건) | ✗ | 1행 |
| `analysis.count` | ✗ | 인덱스 count |

세그먼트 하나에 오타 하나만 고쳐도 전 세그먼트를 다시 읽고 전문을 다시 쓴다.

### "짧은 작업 기준 기본값" 계열의 네 번째

| # | 기본값 | 발현 조건 | task |
|---|---|---|---|
| 1 | undici `headersTimeout` 300초 | 한 번의 호출이 5분 초과 | [[task-018-fetch-headers-timeout]] |
| 2 | `http.globalAgent` 소켓 5초 | 헤더 지연 5초 초과 | [[task-018-fetch-headers-timeout]] |
| 3 | Prisma 콜백 트랜잭션 5초 (파이프라인) | 세그먼트 약 1000행 | [[task-019-transaction-timeout]] |
| 4 | Prisma 콜백 트랜잭션 5초 (**여기**) | 같은 녹음을 사용자가 수정 | task-020 |

## 조치

### 변경 파일

| 파일 | 요지 |
|---|---|
| `src/lib/txBudget.ts` | **신규** — 행 수 유도 예산 규칙을 두 호출부가 공유 |
| `src/lib/whisper/pipeline.ts` | 예산 계산을 `txBudget`으로 이관(동작 불변) + REV-019 M-3/M-4 주석 정정 |
| `src/app/api/recordings/[id]/segments/[segmentId]/route.ts` | 세그먼트 수 동봉 + 예산 적용 + 실패 컨텍스트 로그 |
| `src/lib/__tests__/txBudget.test.ts` | **신규** — 예산 곡선 8건 |
| `src/app/api/recordings/[id]/segments/[segmentId]/__tests__/route.test.ts` | 예산 회귀 5건 추가 |
| `src/lib/whisper/__tests__/pipeline.test.ts` | REV-019 M-1·M-2 대응 재작성 |

DB 스키마 변경·신규 의존성 없음.

### 먼저 확인한 것 — "5초를 넘는지부터 확인하라"에 대한 답

지시대로 조치 전에 측정을 시도했고, **부분적으로만 답할 수 있었다.**

**측정한 것 (로컬, DB 불필요)** — `buildFullText`는 `segments.map(s => s.text).join('\n')`
한 줄이다. 세그먼트당 40자(UTF-8 120바이트) 기준으로 20회 반복 측정:

```
n=1000  avg=0.164ms  fullText=129,889바이트
n=2000  avg=0.234ms  fullText=260,889바이트
n=5000  avg=0.559ms  fullText=653,889바이트
```

→ **CPU는 이 트랜잭션의 비용 요인이 아니다.** "`buildFullText`를 트랜잭션 밖으로 빼라"는
방향은 0.23ms를 아끼는 무의미한 조치다. 부수적으로 60분 녹음의 `fullText`가 약 260KB임을
확인했다(LongText 쓰기 규모).

**측정하지 못한 것** — 남은 두 작업(`findMany` 1000~2000행, LongText 260KB 쓰기)의 실제
NAS MariaDB 왕복 비용. 이번 라운드 제약이 **라이브 DB 조회 금지**(자격증명이 `.env`에 있어
열람 금지 제약과 충돌)라 측정 경로 자체가 없었다. **그래서 "5초를 넘는다"고 단정하지 않는다.**
확정된 것은 "길이에 비례하는 작업 2개가 5초 고정 예산 안에 있다"는 구조뿐이고,
5초 안에 들어간다는 근거도 마찬가지로 없다.

### R1 — 여기서는 "작업 축소"를 쓸 수 없다 (task-019와 다른 점)

task-019에서는 화자 upsert를 트랜잭션 밖으로 빼는 선택지가 있었다. **여기에는 없다.**

라우트 주석이 명시한 불변식: *"`Transcript` row 갱신이 자연스러운 직렬화 지점이라, 두 탭이
동시에 서로 다른 세그먼트를 고쳐도 fullText는 항상 커밋 시점의 전체 상태에서 다시 계산되어
어긋나지 않는다"*(task-015 analyst §4-1).

- `findMany`를 밖으로 빼면 → fullText가 "수정 **전** 스냅샷"에서 계산돼 자기 수정조차 반영
  안 될 수 있다. 불변식 붕괴.
- `transcript.update`를 밖으로 빼면 → 직렬화 지점 자체가 사라진다. 불변식 붕괴.
- `buildFullText`만 빼면 → 0.23ms. 무의미.

`findUnique`·`analysis.count`는 길이 무관이라 빼도 예산에 영향이 없다(왕복 2회는 줄지만
길이 비례 항이 그대로라 결함 계열이 해소되지 않는다). **그래서 남은 유일한 지렛대가 예산이다.**
불변식은 그대로 두었다 — 뮤테이션 MU-G가 이를 지킨다(아래).

### R1 — 예산: task-019와 같은 규칙을 **공유 모듈로** 뽑았다

`src/lib/txBudget.ts` 신설: `resolveRowScaledTxTimeoutMs(rowCount) = min(10분, 60초 + 행수×30ms)`,
`TX_MAX_WAIT_MS = 30초`. task-019가 `pipeline.ts` 안에 두었던 규칙을 그대로 옮기고
두 호출부가 함께 쓴다.

**왜 공유했나**: 이 결함이 네 번 반복됐다는 사실 자체가 근거다. 규칙이 한 곳에 있어야
(a) 다음 라운드가 실측 `elapsed=` 로그 하나로 양쪽 계수를 동시에 조정할 수 있고,
(b) "행 수 유도 예산"이라는 패턴이 grep 한 번으로 드러난다.
파이프라인의 동작은 바뀌지 않았다(상수·수식 동일, 이름만 이동).

**세그먼트 수는 추가 왕복 없이 얻는다** — 이미 있던 소유권 조회에 `_count`를 얹었다:

```ts
transcript: { select: { id: true, progressPct: true, _count: { select: { segments: true } } } }
```

트랜잭션 **밖**에서 읽은 값이라 근사값이지만, 예산 크기 결정에만 쓰이므로 무해하다.

### R3 — 진단

`.catch`로 감싸되 **원본 에러를 그대로 재던진다**(P2028 원문 보존 — task-019 R3와 같은 원칙).
Prisma가 모르는 값(행 수)만 `console.warn`으로 보탠다:

```
[api/recordings/segments] recording=<id> 전사 수정 트랜잭션 중단 — segments=1000 budget=90000ms elapsed=<n>ms
```

성공 로그는 두지 **않았다** — 파이프라인(녹음 1건당 1회)과 달리 이 라우트는 사용자가
세그먼트를 고칠 때마다 호출되고, 예산 계수의 실측 소스는 파이프라인 쪽 `elapsed=` 로그로
이미 확보된다(같은 계수를 공유하므로). 판단이 갈릴 수 있는 지점이라 명시해 둔다.

## 검증

### 뮤테이션 (전부 RED)

원본 md5 — `txBudget.ts=1b7b469ec217a2c7b04f731b496aebb7` ·
`route.ts=329ebc130e3b5587bc64b809d185d91d` ·
`route.test.ts=a667e9007571d1c21192942c63bfcfaf`. 실험마다 복원 후 동일 md5 재확인.

| # | 뮤테이션 | RED가 증명하는 것 | 결과 |
|---|---|---|---|
| MU-D | `{timeout, maxWait}` 인자 제거 | **H-1 원 결함** — 기본 5000ms 복귀 | **2/38 실패** |
| MU-E | 소유권 조회의 `_count` 제거(→ 예산 고정) | 예산이 행 수를 못 따라감 | **4/38 실패** |
| MU-F | 실패 로그+`.catch` 재던짐 제거 | 행 수 없이 원인 특정 불가 | **1/38 실패** |
| MU-G | `findMany`를 `tx.` → `prisma.`(트랜잭션 밖) | **직렬화 불변식 붕괴** | **10/38 실패** |

MU-G가 10건이나 깨진다는 것은 이 불변식이 이미 촘촘히 보호되고 있다는 뜻이다 —
지시("그 불변식을 깨지 마라")에 대한 자동화된 안전망이 존재함을 확인했다.

### 게이트

```
npx jest         → 80 suites / 995 passed + 1 skipped   (기준선 79/983+1 대비 +1 suite, +12 tests)
npx tsc --noEmit → 0 errors
npx eslint (변경 6파일) → 0 errors · 0 warnings
```

## `$transaction` 호출부 전수 재조사 (REV-019 지적 — 개수·형태 정정)

task-019 이력서의 "다른 6곳"은 **틀렸다.** 프로덕션 코드(테스트·주석 제외) 실측 **11곳**
(파이프라인 포함), 파이프라인 제외 **10곳**이다. 그리고 결정적인 구분은 개수가 아니라
**형태**다 — **5초 기본 상한은 콜백형 `$transaction(async tx => ...)`에만 적용되고,
배열형 `$transaction([...])`에는 적용되지 않는다.**

**배열형 6곳 — 상한 무관, 점검 대상 아님**

| 지점 |
|---|
| `api/recordings/[id]/analyze/route.ts:99` |
| `api/recordings/[id]/analyze/route.ts:130` |
| `api/recordings/[id]/tags/route.ts:75` (`.map()` 배열 — 여러 줄이라 초기 grep이 놓쳤다) |
| `api/knowledge-sources/_lib/tags.ts:45` (`.map()` 배열 — 동일) |
| `api/knowledge-sources/_lib/tags.ts:70` |
| `api/ask/threads/[threadId]/messages/route.ts:82` |

**콜백형 5곳 — 상한 적용, 전수 점검 대상**

| 지점 | 트랜잭션 안 작업 | 판정 |
|---|---|---|
| `lib/whisper/pipeline.ts:215` | 세그먼트 `createMany` 1000~2000행 | **결함** → [[task-019-transaction-timeout]] 조치 완료 |
| `api/recordings/[id]/segments/[segmentId]/route.ts:155` | 전 세그먼트 `findMany` + LongText 재기록 | **결함** → 이 task에서 조치 |
| `api/billing/webhook/route.ts:199` | `billingEvent.create` + `processEvent`(4갈래 switch, 반복문 없음) + `update` | 안전 — 쿼리 수가 입력 크기에 비례하지 않음 |
| `lib/knowledge-api/rateLimit.ts:65` | raw 2개(`INSERT ... ON DUPLICATE` + `LAST_INSERT_ID()`) | 안전 — 고정 2쿼리 |
| `lib/billing/tokenLedger.ts:60` | `SELECT ... FOR UPDATE` + 유계 집계 3~4쿼리 | 안전 — 고정 |

**→ 콜백형 5곳 중 결함 2곳은 모두 조치됐고, 나머지 3곳은 각각 트랜잭션 내부를 직접 읽어
"쿼리 수가 입력 크기에 비례하지 않음"을 확인했다. 이 계열의 미조치 인스턴스는 현재 없다.**

향후 점검 기준: `grep -rn '\$transaction(async' src/ --include=*.ts | grep -v __tests__`

## 확인한 것 / 확인하지 못한 것

**확인함**
- H-1의 코드 구조: 옵션 없는 콜백형 + 길이 비례 작업 2개 + `progressPct === 100` 게이트.
- `buildFullText` CPU 비용 실측(1000행 0.164ms / 2000행 0.234ms / 5000행 0.559ms)과
  그로부터 나온 fullText 크기(60분 ≈ 260KB).
- 불변식을 깨지 않았다 — MU-G(10건 RED)로 자동 검증됨.
- 뮤테이션 4건 전부 RED, 실험 전후 md5 일치.
- `$transaction` 호출부 11곳의 형태별 분류와, 콜백형 3곳의 트랜잭션 내부가 유계라는 것.
- 게이트 3종 통과, 기준선(79/983+1) 미하락.

**확인하지 못함 (추측으로 메우지 않음)**
- **이 트랜잭션이 실제로 5000ms를 넘는지.** 이번 라운드 제약(라이브 DB 조회 금지)상
  측정 경로가 없었다. 조치의 근거는 "구조가 같은 계열이고 5초 안에 들어간다는 근거도
  없다"이지 "넘는 것을 봤다"가 아니다. **QA가 실제로 재현해야 확정된다.**
- **90초/120초 예산이 이 라우트에 충분한지.** 파이프라인과 같은 계수를 쓰지만 작업 성격은
  다르다(대량 INSERT vs 대량 SELECT + 단일 LongText UPDATE). 실측 없음.
- **동시 수정 시 fullText 일관성이 원래 완전한가**는 이번 범위 밖이라 판정하지 않았다.
  나는 기존 불변식을 **약화시키지 않았다**는 것만 확인했다(MU-G). InnoDB REPEATABLE READ
  아래에서 이 구조가 실제로 lost update를 완전히 막는지는 별도 검토가 필요해 보이나,
  근거를 확보하지 못했으므로 결함으로 주장하지 않는다 — 아래 "Leader 확인 필요" 참조.
- `npm run build`·pm2 재기동·git 커밋은 제약대로 하지 않았다.

## Leader 확인 필요

1. **성공 로그 부재** — 이 라우트는 실패 시에만 로그를 남긴다(위 R3 근거). 파이프라인과
   대칭을 원하면 1줄 추가.
2. **동시 수정 시 fullText lost update 가능성(신규 관찰, 미검증)** — 이 트랜잭션은 직렬화
   지점(`transcript.update`)을 **`findMany` 뒤에** 잡는다. InnoDB REPEATABLE READ에서 두
   요청이 서로 다른 세그먼트를 동시에 고치면, 나중 트랜잭션의 `findMany`가 앞 트랜잭션의
   미커밋 수정을 못 보고, 그 뒤 `transcript.update`에서 블로킹됐다가 **앞 수정이 빠진
   fullText로 덮어쓸** 수 있어 보인다. `tokenLedger.ts`처럼 트랜잭션 **맨 앞**에서
   `SELECT ... FOR UPDATE`로 `Transcript` 행을 먼저 잡으면 해소되는 형태다.
   **재현·측정하지 않았고 이번 지시 범위도 아니라 손대지 않았다.** 사실이라면 이번 변경과
   무관한 선행 결함이며, 판단을 Leader에게 넘긴다.
3. **REV-019 M-5**(`recommend-template` 게이트 부적절)는 이번 지시에 없어 손대지 않았다.

## QA 인계

```
검토 대상: src/lib/txBudget.ts, src/app/api/recordings/[id]/segments/[segmentId]/route.ts,
          src/lib/whisper/pipeline.ts (+ 각 __tests__)
테스트 명령: npx jest    (부분: npx jest 'src/app/api/recordings/\[id\]/segments' src/lib/__tests__/txBudget.test.ts)
타입/린트: npx tsc --noEmit / npx eslint <변경 6파일>
기대 결과: 80 suites / 995 passed + 1 skipped, tsc 0, eslint 0
배포: 미수행 (npm run build·pm2 재기동·git 커밋 전부 Leader 몫)
```

**high_risk_areas**
1. **최우선 — H-1 재현.** 35분 녹음 전사가 성공하면 세그먼트 1건을 수정해 볼 것.
   **수정 전 코드에서 P2028이 나는지**가 이 task의 유일한 미확인 전제다. 이미 배포된 뒤라면
   대신 성공하는지를 확인하고, 실패 시 `segments=`/`budget=`/`elapsed=` 세 값을 채증할 것.
2. **60분 근처 녹음의 세그먼트 수정** — 2000행 + 260KB LongText에서 120초가 충분한지.
3. **동시 수정** — 두 탭에서 서로 다른 세그먼트를 동시에 저장했을 때 fullText에 양쪽이 다
   반영되는지(위 "Leader 확인 필요 2"의 관찰을 실측으로 확인/반증할 유일한 경로).
4. `npm run build` 경유 node-local 미러 반영.

## Output Schema

```json
{
  "taskId": "task-020",
  "status": "DONE",
  "deliverables": [
    "src/lib/txBudget.ts",
    "src/lib/whisper/pipeline.ts",
    "src/app/api/recordings/[id]/segments/[segmentId]/route.ts",
    "src/lib/__tests__/txBudget.test.ts",
    "src/lib/whisper/__tests__/pipeline.test.ts",
    "src/app/api/recordings/[id]/segments/[segmentId]/__tests__/route.test.ts"
  ],
  "blockers": [],
  "risk_level": "MEDIUM",
  "self_check": { "lint": true, "type_check": true, "build": false }
}
```
