---
tags:
  - type/task
  - domain/transcription
  - domain/bug
aliases:
  - 세그먼트 저장 트랜잭션 5초 만료
  - P2028
status: doing
updated: 2026-08-28
---
# task-019 [BUG] 긴 녹음의 세그먼트 저장이 Prisma 트랜잭션 기본 상한 5초에 걸린다

> 선행: [[task-018-fetch-headers-timeout]] — 그 수정을 배포하고 같은 35분 녹음을 재업로드해
> 검증하다가 **바로 다음 단계에서** 드러난 결함이다. 즉 이 결함은 task-018이 5분 벽을
> 실제로 없앴다는 증거이기도 하다(화자분리가 18분 걸려 진행률 90%에 도달했다 = `diarize`가
> 5분을 넘기고도 반환됐다).
>
> 후속: [[task-020-segment-edit-tx-budget]] — REV-019 H-1(같은 계열 4번째, 세그먼트 수정 라우트).
>
> 관련: [[task-016-diarization-enable]](화자분리 활성화 — 30초 음원으로만 검증했던 라운드),
> [[task-002-phase1-upload-transcribe]](이 파이프라인의 원 설계)

## 증상

```
2026-08-28 10:55:51 [whisper/pipeline] recording=cmtc9xi700001w1w0098lzlfg 파이프라인 실패
PrismaClientKnownRequestError (P2028):
  Invalid `prisma.transcriptSegment.createMany()` invocation:
  Transaction already closed: A query cannot be executed on an expired transaction.
  The timeout for this transaction was 5000 ms, however 8364 ms passed since the start
  of the transaction.
```

전사·화자분리는 **성공**했고 마지막 DB 저장에서만 죽었다. 사용자 눈에는 `FAILED` + 세그먼트 0건.

## 원인

`src/lib/whisper/pipeline.ts:157`의 `prisma.$transaction(async (tx) => {...})`이 옵션 없이
호출돼 Prisma 대화형 트랜잭션 **기본 상한 5000ms**(그리고 커넥션 대기 `maxWait` 기본
2000ms)가 적용됐다. 트랜잭션 안의 작업은 `speaker.upsert` N회(순차 왕복) →
`transcriptSegment.deleteMany` → `createMany`(35분 기준 약 1000행) → `transcript.update` →
`recording.update`이고, DB는 NAS의 MariaDB(네트워크 경유)다.

**실패한 쿼리가 `createMany`였다는 사실에서 확정되는 것**: 그 8364ms는 전부 앞선
`speaker.upsert` N회 + `deleteMany` 1회에서 나왔다. 둘의 비중은 로그로 알 수 없다(실측 못 함).

30초 음원(15세그먼트)으로만 검증한 [[task-016-diarization-enable]] 시점에는 닿을 수 없었던,
**길이에 비례해서만 발현되는 결함**이다. 오늘 같은 계열(짧은 작업 기준의 라이브러리 기본값이
긴 작업에 조용히 적용됨)의 세 번째다 — undici `headersTimeout` 300초, `http.globalAgent`
소켓 5초(둘 다 [[task-018-fetch-headers-timeout]]), 그리고 이번 Prisma 트랜잭션 5초.

## 조치

### 변경 파일

| 파일 | 요지 |
|---|---|
| `src/lib/whisper/pipeline.ts` | `Speaker` upsert를 트랜잭션 밖으로 이동 · `resolveSegmentPersistTimeoutMs()` 신설 · `$transaction`에 `timeout`/`maxWait` 명시 · 실패/성공 컨텍스트 로그 |
| `src/lib/whisper/__tests__/pipeline.test.ts` | 신규 회귀 테스트 14건 (신규 파일) |

신규 의존성·DB 스키마 변경 없음. 공개 시그니처(`runTranscriptionPipeline`) 불변이라 호출부
(`src/app/api/recordings/route.ts:179`) 변경도 없다.

### R1 — "상한을 올린다" vs "트랜잭션 안의 작업을 줄인다": **둘 다** 했다

한쪽만으로는 부족하다고 판단했다. 근거를 나눠 적는다.

**(a) 트랜잭션 안의 작업을 줄였다 — `Speaker` upsert N회를 밖으로**

8364ms를 만든 것이 정확히 이 구간(+`deleteMany`)이다. 남은 트랜잭션은 쿼리 **4개 고정**
(`deleteMany`+`createMany`+`transcript.update`+`recording.update`)이고, 길이에 비례해 커지는
것은 `createMany` **하나**뿐이다. 화자 수가 늘어도 트랜잭션은 더 길어지지 않는다.

**원자성을 포기해도 되는 근거를 코드에서 먼저 확인했다** (지시대로 "깨지면 안 되는 이유가
코드에 있는지" 확인 후 판단):

| 읽는 쪽 | 게이트 | 확인 결과 |
|---|---|---|
| `RecordingDetail.client.tsx:146,190` | `isTranscribed = status ∉ {UPLOADED, TRANSCRIBING, FAILED}` | 세그먼트·화자 UI 전체가 이 안에서만 렌더링 |
| `api/recordings/[id]/analyze/route.ts:47` | `status ∈ {UPLOADED, TRANSCRIBING}` → 409 | 전사 미완 시 분석 자체가 막힘 |
| `api/recordings/[id]/segments/[segmentId]/route.ts:97` | `progressPct !== 100` → 409 | 전사 수정도 막힘 |

즉 **공개 게이트는 `Recording.status`/`Transcript.progressPct`이고, `Speaker` 행은 그 자체로
공개 상태가 아니다.** 그래서 지켜야 할 불변식은 "다중 문장 ACID"가 아니라
**"완성되지 않은 세그먼트 집합이 게이트보다 먼저 열리지 않는다"(write-then-publish)**이고,
그 불변식에 필요한 4개 쿼리는 **트랜잭션 안에 그대로 남겼다**.

밖으로 뺀 대가(명시적 평가):
- 트랜잭션이 실패하면 **세그먼트 없는 `Speaker` 행이 남는다.** 완화 근거 세 가지 — (1)
  `@@unique([recordingId, label])`이라 재실행 시 같은 행으로 upsert되어 중복이 안 생기고,
  (2) 녹음 삭제 시 FK `onDelete: Cascade`로 함께 사라지며, (3) 그 녹음은 `status=FAILED`라
  화면에 전사 패널 자체가 안 뜬다.
- 참조 무결성은 **오히려 강해진다** — `TranscriptSegment.speakerId`가 가리킬 `Speaker` 행이
  `createMany` 시점에 이미 커밋돼 있다(같은 트랜잭션 안에서 만들던 이전과 달리).
- 폴링용 `GET /api/recordings/[id]`는 세그먼트를 무조건 include 하는데, 그 라우트 주석의
  "TRANSCRIBING 단계엔 segments가 아직 없어 폴링 페이로드가 가볍다"는 전제는 **여전히
  유효하다**(세그먼트는 계속 트랜잭션 안에서만 생성). 화자 행만 조금 일찍 생긴다.

**(b) 남은 상한을 작업량에서 유도했다**

고정 상수를 키우는 것만으로는 "기본값이 짧아서 깨졌다"를 "내가 고른 상수가 짧아서 깨졌다"로
바꾸는 데 지나지 않는다(오늘 세 번 반복된 패턴). 그래서 이미 이 프로젝트에 있는 전례
(`client.ts`의 `resolveDiarizeTimeoutMs(durationSec)` = max(90분, 길이×2))와 **같은 방식**으로
세그먼트 수에서 상한을 계산한다.

```ts
resolveSegmentPersistTimeoutMs(n) = min(10분, 60초 + n × 30ms)   // n이 유한한 양수가 아니면 60초
```

- 35분(약 1000 세그먼트) → **90초**, 60분(약 2000) → **120초**. `MAX_RECORDING_MIN` 상한에서도
  여유가 남고, 그보다 길어져도 예산이 함께 자란다.
- 상한의 상한(10분)을 둔 이유: 예산이 무한정 커져 "사실상 상한 없음"이 되는 것을 막는다.
- `Number.isFinite` 가드는 [[task-018-fetch-headers-timeout]] REV-018 **L-3**(`setTimeout(NaN)`
  → 2ms 즉시 중단)과 같은 계열의 함정을 미리 막은 것이다. 그 지적을 이번 신규 함수에 반영했다.

**`maxWait`도 명시했다 (30초).** 기본 2000ms는 "사용자 요청 안에서 커넥션을 얻는다"를 전제로 한
값이다. 이건 이미 수십 분을 쓴 백그라운드 작업이고, 실패 시점의 서버는 whisper-service가
CPU를 거의 다 쓰고 있는 상태였다. 커넥션을 30초 더 기다리는 편이 파이프라인 전체를 버리는
것보다 낫다. (다만 `maxWait` 초과가 이번 실패의 원인이었다는 증거는 **없다** — 예방 조치다.)

**하지 않은 것: `createMany` 배치 분할.** 지시에서 지적한 그대로 트랜잭션 전체 길이는 그대로인데
왕복만 늘어 **오히려 길어진다**. 단일 INSERT 크기도 60분·약 2000행에서 수백 KB 규모로
MariaDB `max_allowed_packet` 기본값 16MB에 한참 못 미친다(단, 라이브 서버의 실제 설정값을
조회해 확인하지는 않았다 — 운영 DB 접근을 피했다).

### R3 — 진단 정보를 가리지 않는다

이번 원인이 즉시 특정된 건 Prisma가 "설정 상한 5000ms / 경과 8364ms / 실패한 쿼리 이름"을
전부 말해줬기 때문이다. 그래서:

- **에러를 감싸지 않는다.** `catch`에서 `throw e`로 **원본 객체를 그대로** 재던진다. 바깥
  `catch`(pipeline.ts, `console.error`)가 P2028 원문을 그대로 찍는다.
- **Prisma가 담지 못하는 값만 보탠다.** 실패 직전 `console.warn`으로
  `segments=N speakers=M budget=Xms elapsed=Yms`를 남긴다 — P2028은 세그먼트 수를 모른다.
  이제 상한이 동적이므로 "어떤 입력에 어떤 예산이 적용됐나"가 로그로 복원된다.
- **성공 시에도 `console.info`로 실측 경과를 남긴다.** 예산 계수(60초+30ms/세그먼트)는 실측
  데이터 없이 정한 값이다. 이 줄이 그 데이터를 만든다 — 다음 라운드가 추측 대신 로그로
  계수를 조정할 수 있다(녹음 1건당 1줄이라 볼륨은 무시할 수준).

## 검증 (R2)

### 설계 — 1000행을 실제로 넣지 않고 검증하는 법

`prisma.$transaction` mock이 **Prisma의 상한 의미론을 구현한다**: (a) 두 번째 인자의
`timeout`(없으면 Prisma 기본값 5000ms)을 예산으로 삼고, (b) **가상 시계**를 두어 트랜잭션 안의
각 쿼리가 그 시계를 밀며, (c) 쿼리 **디스패치 시점**에 예산 초과면 실제와 같은 P2028
메시지로 던진다. 실시간 대기가 0이라 스위트는 0.2초에 끝나지만, "이 조합이 5000ms를
넘는가"에는 실제와 같은 답을 준다.

가상 지연값(화자 upsert 2200ms/회, `deleteMany` 1700ms, `createMany` 4ms/행, update 300ms)은
**실측이 아니다** — 유일한 실측치(createMany 디스패치 시점 8364ms)와 같은 자릿수가 되도록
고른 값이다. 이 모델이 재현하는 것은 "결함의 계열"이지 프로덕션의 정확한 소요가 아니다.

[[task-018-fetch-headers-timeout]] REV-018 **M-2**의 교훈("동작으로 드러나지 않으면 테스트할
수 없다"는 성급한 일반화가 반증된 건)에 따라, **요청/호출의 생사만이 아니라 전달되는 옵션
객체 자체**와 **어느 클라이언트(root vs tx)로 호출됐는지**를 직접 단언한다.

파일시스템·네트워크·DB에는 일절 접근하지 않는다(`node:fs/promises`·`node:child_process`·
`@/lib/whisper/client`·`@/lib/db` 전부 모듈 mock). `jest.spyOn`은 `console`에만 썼고 전부
`mockImplementation`을 줬다(task-017 사고 재발 방지 제약 준수).

테스트 14건: 예산 곡선 5건(0/1000/단조증가/clamp/NaN·음수) + 파이프라인 6건(35분 완주·60분
완주·옵션 관측·화자 upsert 위치·write-then-publish 순서·세그먼트 0건) + 진단 3건(원본 에러
동일성·실패 로그·성공 로그).

### 뮤테이션 (전부 RED 확인)

원본 md5 — `pipeline.ts = 19c796d24196028194d553992a4814c1`,
`pipeline.test.ts = de01c768fbee1be9cec650e0c185357f`. 실험마다 복원 후 동일 md5 재확인.

| # | 뮤테이션 | 막는 결함 | 결과 |
|---|---|---|---|
| MU-1 | `$transaction`의 `{timeout, maxWait}` 인자 제거 | **원 결함 그 자체**(기본 5000ms 복귀) | **7/14 실패** |
| MU-2 | 화자 upsert를 트랜잭션 안으로 되돌림 | 트랜잭션이 화자 수에 비례해 다시 길어짐 | **2/14 실패** |
| MU-3 | `MS_PER_SEGMENT` 30 → 0 (고정 상수화) | 더 긴 녹음에서 같은 방식으로 재발 | **5/14 실패** |
| MU-4 | `maxWait` 제거 | 커넥션 대기 2초 기본값 복귀 | **1/14 실패** |
| MU-5 | `recording.update`를 `createMany`보다 앞으로 | write-then-publish 위반(미완성 상태 공개) | **1/14 실패** |
| MU-6 | 원본 에러를 `new Error(...)`로 감싸 재던짐 | **R3 퇴행** — P2028 원문 은폐 | **1/14 실패** |
| MU-7 | `Number.isFinite` 가드 제거 | 상한이 사실상 0이 되는 REV-018 L-3 계열 | **1/14 실패** |
| MU-8 | 실패 컨텍스트 `console.warn` 제거 | 세그먼트 수 없이 원인 특정 불가 | **1/14 실패** |

MU-1·MU-2는 테스트 파일 최종본 기준으로 한 번 더 재확인했다(7/14, 2/14 동일).

### 게이트

```
npx jest        → 79 suites / 983 passed + 1 skipped   (기준선 78/969+1 대비 +1 suite, +14 tests)
npx tsc --noEmit → 0 errors
npx eslint (변경 2파일) → 0 errors · 0 warnings
```

`npx tsc --noEmit` 통과 자체가 "Prisma 6의 `$transaction`이 `{timeout, maxWait}` 옵션을 실제로
받는다"의 타입 수준 증거다.

## 확인한 것 / 확인하지 못한 것

**확인함**
- 원인 특정: P2028 원문이 실패 쿼리(`createMany`)·설정 상한(5000ms)·경과(8364ms)를 모두 명시.
- 원자성을 줄여도 되는 근거를 **읽는 쪽 코드 3곳**에서 직접 확인(위 표). 추론이 아니라 코드다.
- `runTranscriptionPipeline`의 유일한 호출부가 `POST /api/recordings`(업로드) 하나뿐임 —
  **재전사 API가 없다.** 즉 `deleteMany`가 기존 세그먼트를 지우는 상황은 라이브에 존재하지
  않고(항상 0행), 트랜잭션이 보호하던 "재시도 중 기존 전사 유실"은 현재 이론적 경로다.
- 뮤테이션 8건 전부 RED, 실험 전후 md5 일치.
- 게이트 3종 통과, 기준선(78/969+1) 미하락.

**확인하지 못함 (추측으로 메우지 않음)**
- **실제 35분·60분 녹음이 이 수정으로 통과한다는 직접 증거는 없다.** 라이브 NAS DB에
  Recording/Transcript 행을 만들지 않는다는 제약을 지켰으므로, 검증은 전부 가상 시계
  모델이다. 최종 확증은 Leader/QA의 실 녹음 재시도에서만 나온다.
- **8364ms 안에서 화자 upsert와 `deleteMany`의 비중.** 로그에 없다. "upsert가 대부분일
  것"은 합리적 추론이지만 측정하지 않았다 — 그래서 조치를 그 추론에만 걸지 않고
  (a)작업 축소와 (b)예산 유도를 **함께** 넣었다.
- **예산 계수(60초 + 30ms/세그먼트)의 적정성.** 실측 근거가 없는 값이다. 과하게 잡은
  쪽이고(35분 = 90초 예산인데 원래 트랜잭션 전체가 8.4초 지점에서 죽었다), 성공 시 남기는
  `elapsed=` 로그가 다음 라운드의 조정 근거가 된다.
- **`maxWait` 2000ms 초과가 실제로 발생했는지.** 발생했다는 증거는 없다. 예방 조치다.
- **MariaDB `max_allowed_packet` 라이브 설정값.** 기본값(16MB) 가정만 했고 조회하지 않았다.
- `npm run build`·pm2 재기동·git 커밋은 제약대로 하지 않았다.

## 판단이 갈린 지점 / Leader 확인 필요

1. **역할 계약 충돌(재발)** — `developer.md` Forbidden Actions에 "`__tests__/*` 작성(qa 영역)"이
   있는데 이번 지시도 R2 회귀 테스트·뮤테이션 검증을 Developer에게 명시적으로 맡겼다.
   [[task-018-fetch-headers-timeout]]과 같은 판단(구체적·후행 지시 우선)으로 작성했다.
   두 라운드 연속 충돌했으므로 역할 계약을 갱신할지 판단 필요.
2. **`console.info` 1줄 추가** — 사양에 없는 부수 결정이다. 성공 경로에 로그를 남기는
   전례가 이 프로젝트에 거의 없다(대부분 `console.error`/`warn`). 녹음 1건당 1줄이고
   계수 튜닝의 유일한 데이터 소스라 넣는 쪽을 골랐다. 불필요하면 제거는 1줄이다.
3. **잔여 위험(범위 밖)** — 같은 계열의 기본값이 이 코드베이스에 더 있는지는 이번에
   전수 조사하지 않았다. `src/` 안의 다른 `$transaction` 호출부 6곳은 전부 사용자 요청
   범위의 짧은 쓰기라 이번 결함과 같은 성격은 아니라고 판단했지만, "짧은 작업 기준
   기본값" 전수 점검은 별도 라운드가 필요하다.

## Reviewer 인계

```
검토 대상: src/lib/whisper/pipeline.ts, src/lib/whisper/__tests__/pipeline.test.ts
테스트 명령: npx jest src/lib/whisper/__tests__/pipeline.test.ts   (전체: npx jest)
타입/린트: npx tsc --noEmit / npx eslint src/lib/whisper/pipeline.ts src/lib/whisper/__tests__/pipeline.test.ts
기대 결과: 79 suites / 983 passed + 1 skipped, tsc 0, eslint 0
배포: 미수행 (npm run build·pm2 재기동·git 커밋 전부 Leader 몫)
```

**high_risk_areas (QA/Leader용)**
1. **실제 35분(2111초) 녹음 완주** — 이번 라운드에서 유일하게 남은 미확인 항목. 성공 시
   `[whisper/pipeline] ... 세그먼트 저장 완료 — segments=N ... elapsed=Xms budget=Yms` 로그를
   반드시 채증할 것(예산 계수 튜닝의 유일한 실측 데이터).
2. **60분(`MAX_RECORDING_MIN`) 근처 녹음** — 세그먼트 약 2000행에서 예산 120초가 충분한지.
3. **실패 시 로그** — P2028이 다시 나면 `budget=`/`elapsed=`/`segments=` 세 값을 함께 채증할 것.
   상한이 동적이 됐으므로 이 값 없이는 원인 특정이 어렵다.
4. **전사 실패 후 남는 `Speaker` 행** — 의도된 대가다. 재업로드 시 중복이 생기지 않는지,
   삭제 시 CASCADE로 정리되는지 확인.
5. **`npm run build` 경유 node-local 미러 반영** — 빌드 없이 pm2만 재기동하면 반영되지 않는다.

## Output Schema

```json
{
  "taskId": "task-019",
  "status": "DONE",
  "deliverables": [
    "src/lib/whisper/pipeline.ts",
    "src/lib/whisper/__tests__/pipeline.test.ts"
  ],
  "blockers": [],
  "risk_level": "MEDIUM",
  "self_check": { "lint": true, "type_check": true, "build": false }
}
```

> `build: false` — 제약상 `npm run build`를 수행하지 않았다(Leader 배포 단계).

---

## REV-019

**판정: CONDITIONAL_PASS** (Critical 0 · High 1 · Medium 5 · Low 4)

> 판정의 의미를 먼저 분명히 한다. **배포된 코드 변경(`5e6df9d`) 자체는 타당하고, 되돌릴
> 이유가 없다.** 원자성을 포기한 판단은 결론적으로 안전하고(아래 §1 전수조사), 예산을
> 작업량에서 유도한 방향도 옳다. CONDITIONAL은 두 가지 때문이다 — (a) 이력서가 주장하는
> **검증의 강도가 실제 테스트가 뒷받침하는 것보다 세다**(M-1·M-2, 둘 다 직접 재현),
> (b) Developer가 "성격이 다르다"고 판단한 다른 `$transaction` 호출부 중 **1곳이 실제로
> 같은 계열 결함**이다(H-1). 둘 다 이번 커밋의 회귀가 아니라 후속 라운드 항목이다.

감사 환경: `npx jest` / `npx tsc --noEmit` / `npx eslint` / `git show` / 읽기 전용 SELECT만
사용했다. `npm run build`·pm2 재기동·git 커밋·라이브 쓰기는 하지 않았다. 뮤테이션 실험
전후로 `pipeline.ts = 19c796d24196028194d553992a4814c1`,
`pipeline.test.ts = de01c768fbee1be9cec650e0c185357f`를 매번 재확인했고 최종 `git status`는
clean이다.

---

### 1. 원자성 포기가 안전한가 — `Speaker` 읽는 쪽 전수 조사

**결론: 안전하다. 단 Developer의 "읽는 쪽 3곳" 열거는 불완전하고, 안전한 이유도 제시된 근거와 다르다.**

`prisma.speaker` / `speakers: {` / `speaker: true`로 `src/` 전수 조사한 결과 파이프라인 자신의
upsert를 빼면 **DB 레벨 접근이 8곳**이다(Developer가 든 3곳 중 `RecordingDetail.client.tsx:146`은
DB 읽기가 아니라 클라이언트 렌더 게이트다 — 즉 서버측 읽기 지점은 2곳만 열거된 셈).

| # | 지점 | 게이트 | 창(window) 안에서 안전한가 |
|---|---|---|---|
| 1 | `api/recordings/[id]/route.ts:29` (GET 상세·폴링) | **게이트 없음** | 안전(무해) — 응답에 Speaker가 일찍 실리지만 클라이언트가 `isTranscribed`로 렌더 차단 |
| 2 | `api/recordings/[id]/analyze/route.ts:40` | status ∈ {UPLOADED,TRANSCRIBING} → 409 | 안전 ✔ Developer 근거 그대로 |
| 3 | `api/recordings/[id]/context/route.ts:74` (화자명 수정, **쓰기**) | **게이트 없음** | 안전 — upsert의 `update:`가 `colorHex`만 건드려 동시 rename이 덮이지 않음 |
| 4 | `api/recordings/[id]/recommend-template/route.ts:27` | `!recording.transcript`만 | **게이트 부적절**(M-5, 선행 결함) |
| 5 | `api/.../segments/[segmentId]/route.ts:90` | progressPct !== 100 → 409 | 안전 ✔ Developer 근거 그대로 |
| 6 | `api/collections/_lib/filter.ts:120` | 게이트 없음 | 안전 — 신규 행은 `displayName=null`이라 완전일치 필터에 안 걸림 |
| 7 | `lib/ai/kbSync.ts:132` | **자기 자신의** `segments.length === 0` 조기 반환 | 안전하나 **근거가 다름**(M-3) |
| 8 | `lib/vault/noteBuilder.ts:826` | **자기 자신의** `analyses.length === 0` 조기 반환 | 안전하나 **근거가 다름**(M-3) |

즉 "세그먼트 없는 Speaker를 다른 요청이 보고 **해를 끼치는** 경로"는 **없다**. 목록 API·vault
노트 생성·화자명 수정 API 전부 확인했고, 특히 위험해 보였던 vault/KB 경로(7·8)는 파생물을
만들지 않고 조용히 반환한다. Developer의 결론은 유지된다.

**`withUserLock`은 이 경로를 직렬화하지 않는다(M-4).** `runTranscriptionPipeline`은 어떤 락도
잡지 않는다(`grep withUserLock`에 파이프라인 없음). `recording:${id}`·`recording-sync:${id}`
락은 파생물 재생성 경로끼리만 줄 세운다. 따라서 write-then-publish 불변식은 **오로지 트랜잭션
커밋 순서**에만 의존하며 상호배제 백스톱이 없다. Developer가 락을 근거로 든 적은 없으므로
모순은 아니지만, 지시가 확인을 요구한 항목이라 명시해 둔다.

### 2. 부분 실패 시 남는 상태 — 재실행 시나리오

**Developer 주장 전부 확인됨.** 코드 추적 + 라이브 SELECT 양쪽으로 검증했다.

- `runTranscriptionPipeline`의 프로덕션 호출부는 `POST /api/recordings:179` **하나뿐**이다.
  같은 `recordingId`로 두 번 도는 경로가 없으므로, 한 녹음 안에서 화자 라벨 집합이 달라지는
  재실행 자체가 성립하지 않는다.
- **`numSpeakers`를 바꿔 재업로드하면 새 `Recording` 행이 생긴다** → `Speaker`는
  `recordingId` 스코프라 과거 행이 새 녹음의 고아가 되지 않는다. 지시가 지목한 고아 시나리오는
  **발생하지 않는다.**
- `@@unique([recordingId, label])`·`Speaker.recording onDelete: Cascade` 스키마로 확인.
  (참고: `TranscriptSegment.speaker`는 `onDelete: SetNull`이다 — Cascade는 Recording→Speaker 쪽.)
- **라이브 SELECT 결과: 세그먼트가 0건인 `Speaker` 행은 현재 DB에 하나도 없다.** 원 사고
  녹음(`cmtc9xi70…`)의 Speaker도 0행이다 — 그때는 upsert가 아직 트랜잭션 **안**이라 함께
  롤백됐기 때문이고, 이는 이번 변경이 만드는 대가가 아직 실현된 적 없음을 뜻한다.

남는 위험은 "이제부터 실패하면 고아 행이 생기고, 재전사 API가 없어 영구히 남는다" 하나인데,
`status=FAILED`라 UI에 안 뜨고 삭제 시 Cascade로 정리된다. **LOW로 판정한다.**

### 3. 예산 계수의 타당성 — 근거가 있는가

**H-1을 제외하면 이번 감사에서 가장 약한 지점이다.**

- **60분 ≈ 2000 세그먼트 추정은 실데이터와 대체로 맞다.** 라이브 SELECT로 얻은 유일한 완주
  녹음이 30초/15세그먼트 = **30 세그먼트/분**이고, 선형 외삽하면 35분≈1050, 60분≈1800이다.
  Developer의 1000/2000 추정은 이 한 점과 정합적이다(표본 n=1, 30초 클립이라 근거는 약하다).
- **그러나 120초가 충분한지에 대한 근거는 테스트에도 로그에도 없다**(M-1 참조). 현재 유일한
  실측치는 "구조 변경 **전** 트랜잭션이 8.4초 지점에서 죽었다"뿐이고, 구조 변경 후 남은 4개
  쿼리가 얼마나 걸리는지는 아무도 모른다.
- **초과 시 드러나는 방식(진단 가능성)은 좋다.** 실패 시 `console.warn`이
  `segments=·speakers=·budget=·elapsed=`를, 성공 시 `console.info`가 `elapsed=·budget=`를
  남기고, 원본 P2028을 감싸지 않고 그대로 재던진다. 상한이 동적이 된 이상 이 로그가 없으면
  원인 특정이 불가능하므로 **적절한 설계다**(MU-6·MU-8이 이를 지킨다). §2의 `console.info`
  1줄 추가는 유지를 권고한다 — 계수 튜닝의 유일한 데이터 소스다.
- **`maxWait` 30초의 근거는 없다(L-2).** Developer 스스로 "예방 조치, 초과 증거 없음"이라고
  적었고, 테스트에도 동작 커버리지가 없다(전달된 값만 단언 — MU-4의 RED 1건이 그 단언이다).
  방향은 타당하나(백그라운드 작업에 사용자 요청용 2초 기본값은 부적절), 부작용은 커넥션 풀
  고갈 사고가 2초 대신 30초 만에 드러난다는 것이다. 수용 가능.
- 참고: `MAX_RECORDING_MIN`은 env로 덮어쓸 수 있고(`route.ts:26`), 10분 clamp가 무는 지점은
  약 18000 세그먼트(≈10시간)라 현실적으로 clamp가 예산을 깎을 일은 없다. 문제 없음.

### 4. 가상 시계 mock의 충실도 — **틀리게 흉내내는 조합을 2건 직접 재현했다**

#### M-1 (Medium) — 예산의 **크기**에는 동작 커버리지가 전혀 없다

`SEGMENT_PERSIST_BASE_TIMEOUT_MS`를 60초→**11초**, `MS_PER_SEGMENT`를 30→**1**로 낮춰
(1000세그먼트 예산 90초→**12초**, 2000세그먼트 120초→**13초**) 실행한 결과:

```
Tests: 5 failed, 9 passed, 14 total
실패: 형식값을 리터럴로 박은 3건(0→60_000, 1000→90_000, NaN→60_000)
      + 로그 문자열 'budget=90000ms'를 단언하는 진단 2건
통과: 파이프라인 동작 테스트 6건 전부 (35분 완주·60분 완주·옵션 관측·upsert 위치·
      publish 순서·세그먼트 0건)
```

**파이프라인 동작 테스트는 예산이 12초여도 단 한 건도 깨지지 않는다.** 실패한 5건은 전부
"함수가 이 숫자를 뱉는가"라는 리터럴 단언이지, "이 예산이 필요한가"를 보인 것이 아니다.

원인은 모델 자체에 있다. 가상 비용은 세그먼트당 `createManyMsPerRow: 4`ms로 자라는데
예산은 세그먼트당 30ms로 자란다. 고정분도 예산 60초 vs 비용 2300ms다. 즉
**예산 − 비용 = 57700 + 26n**으로 n에 대해 단조증가하므로, 이 모델 안에서 유도된 예산은
어떤 세그먼트 수에서도 **원리적으로 초과될 수 없다.** "35분 완주"·"60분 완주"는 모델상
항진명제이며, 90초/120초의 적정성에 대해 아무것도 증명하지 않는다. 이력서의
"MAX_RECORDING_MIN 상한(60분)도 완주한다"는 서술은 이 한계를 드러내지 않아 과대 진술이다.

(부수 확인: MU-3 `MS_PER_SEGMENT 30→0`의 RED 5건도 같은 이유로 **전부 형식값 단언**이다 —
예산 60초 고정이어도 모델 비용 10.3초를 넘지 않아 파이프라인 테스트는 통과한다.
"더 긴 녹음에서 같은 방식으로 재발"을 막는다는 이력서의 설명은 그 5건이 보인 것이 아니다.)

#### M-2 (Medium) — mock은 **커밋 시점 예산을 검사하지 않는다** (거짓 통과 재현)

mock의 `dispatch()`는 쿼리 **디스패치 직전** `elapsed > budget`만 본다. 마지막 쿼리가 예산
안에서 시작하기만 하면, 그 쿼리 비용으로 총 경과가 예산을 넘겨도 `$transaction`은 그대로
성공을 반환한다. 실제 Prisma는 타이머로 트랜잭션을 만료시키므로 **커밋이 실패한다.**

재현 — `BASE=100`, `PER=6`으로 1000세그먼트 예산을 **6100ms**로 만들면 모델상 디스패치 시각은
0 / 1700 / 5700 / 6000 (전부 ≤ 6100)이고 **총 경과는 6300ms > 6100ms**다:

```
$ npx jest src/lib/whisper/__tests__/pipeline.test.ts -t "였다면"
Test Suites: 1 passed  ·  Tests: 1 passed   ← 예산을 200ms 초과한 트랜잭션이 "완주"로 통과
```

**이것이 "틀리게 흉내내서 통과하지만 실제로는 깨지는" 조합이다.** 프로덕션에서 이 계열이
실제로 중요한 이유는, 남은 4개 쿼리 중 마지막 비용이자 **모델에 아예 없는 비용**이 바로
1000~2000행 INSERT의 **커밋(fsync·네트워크 왕복)**이기 때문이다. 지금 예산이 커서 실무상
드러날 확률은 낮지만, 모델은 "예산을 얼마나 빠듯하게 잡아도 되는가"라는 다음 라운드의 질문에
**체계적으로 낙관적인 답**을 준다.

#### L-1 (Low) — 실패 지점이 프로덕션과 다르다

MU-1(옵션 제거) 재현 시 mock이 던지는 에러는 `Invalid prisma.transcript.update()`인데,
프로덕션 P2028은 `prisma.transcriptSegment.createMany()`에서 났다. 가상 지연 분포가 실제와
달라서다(실제로는 upsert N회가 지배적, 모델에서는 deleteMany 1700+createMany 4000이 지배적).
"5000ms를 넘는다"는 계열은 맞게 재현하지만 **관측된 그 실패를 재현하지는 않는다.**

#### L-2 (Low) — `maxWait`는 동작이 아니라 전달값만 검증된다

mock은 `options.maxWait`를 읽어 보관만 하고 커넥션 대기를 모사하지 않는다. 회귀 방어로는
충분하나(값이 사라지면 RED) "30초가 맞는 값인가"에는 무력하다.

### 5. 뮤테이션 재현 — 지시된 3건 전부 재현, 수치 일치

| # | 뮤테이션 | 이력서 | **재현 결과** | 비고 |
|---|---|---|---|---|
| MU-1 | `{timeout, maxWait}` 인자 제거 | 7/14 | **7 failed / 7 passed** ✔ | 실패 쿼리는 `transcript.update`(L-1) |
| MU-2 | upsert를 tx 안으로 되돌림 | 2/14 | **2 failed / 12 passed** ✔ | 아래 주의 |
| MU-5 | `recording.update`를 `createMany` 앞으로 | 1/14 | **1 failed / 13 passed** ✔ | publish 순서 단언 1건 |

실험 전후 `pipeline.ts` md5 = `19c796d24196028194d553992a4814c1` 재확인, `git status` clean.

**MU-2에 대한 주의(M-1의 연장)**: RED 2건은 `Speaker upsert는 트랜잭션 밖에서…`와
`세그먼트 쓰기가 공개 게이트…보다 먼저다`로 **둘 다 순서·위치 단언이다.** 유도된 예산(90초)이
남아 있는 한 upsert를 안으로 되돌려도 모델 비용은 10.9초라 **타임아웃은 발생하지 않는다.**
즉 이 뮤테이션이 증명하는 것은 "구조가 고정됐다"이지 이력서가 적은 "트랜잭션이 화자 수에
비례해 다시 길어짐"이 아니다. 구조를 고정하는 것이 곧 이번 수정의 핵심이므로 테스트의 가치는
유효하지만, 표의 "막는 결함" 문구는 실제 RED 근거와 어긋난다.

### 6. Leader 확인 요청 3건에 대한 평가

**(1) 역할 계약 충돌 — 재발 확인. Leader 판단 필요에 동의한다.**
`developer.md`의 Forbidden Actions("`__tests__/*` 작성은 qa 영역")와 후행 지시가 두 라운드
연속 충돌했다. 구체적·후행 지시를 우선한 Developer의 처리는 합리적이다. 다만 이번 라운드가
보여준 것은 **구현자가 자기 수정의 검증 모델까지 설계하면 M-1·M-2처럼 모델이 수정에 유리한
쪽으로 기울 수 있다**는 점이다. 계약 갱신 시 이 점을 반영할 것을 권고한다(예: 검증 모델의
충실도 검토를 Reviewer 필수 항목으로 명문화).

**(2) `console.info` 1줄 — 유지 권고.** 동적 상한을 도입한 이상 이 줄이 계수 조정의 유일한
실측 소스다(§3). 녹음 1건당 1줄로 볼륨도 무시할 수준이다.

**(3) "다른 `$transaction` 6곳은 성격이 다르다" — 직접 확인했고, 부분적으로 틀렸다.**

먼저 개수부터 다르다. `src/`의 `$transaction` 호출부는 pipeline 제외 **10곳**이며(6곳 아님),
결정적인 구분은 개수가 아니라 **형태**다 — 5초 기본 상한은 **콜백형(대화형)에만** 적용되고
배열형 `$transaction([...])`에는 적용되지 않는다. 이 구분이 이력서에 없다.

| 형태 | 지점 | 판정 |
|---|---|---|
| 배열형(상한 무관) | `analyze:99`, `analyze:130`, `tags/route:75`, `ks/_lib/tags:45`, `ks/_lib/tags:70`, `ask/…/messages:82` | Developer 판단 **맞음** |
| 콜백형 | `billing/webhook:199` | 고정 쿼리 수, 짧음 — **맞음** |
| 콜백형 | `knowledge-api/rateLimit:65` | raw 2개 — **맞음** |
| 콜백형 | `billing/tokenLedger:60` | `FOR UPDATE`+집계 3~4쿼리, 유계 — **맞음** |
| 콜백형 | **`api/recordings/[id]/segments/[segmentId]/route.ts:134`** | **틀림 — H-1** |

#### H-1 (High) — 세그먼트 수정 라우트가 task-019와 **같은 계열 결함**이다

`PATCH /api/recordings/[id]/segments/[segmentId]`의 `prisma.$transaction(async (tx) => …)`는
**옵션 없이 호출된다(기본 5000ms)**. 그런데 그 안에 길이에 비례하는 작업이 **3개** 있다:

```
tx.transcriptSegment.findMany({ where: { transcriptId }, orderBy: { seq:'asc' }, select:{text:true} })
   → 그 녹음의 전 세그먼트 조회 (35분 ≈ 1000행 / 60분 ≈ 1800~2000행)
buildFullText(rows)                       → 전 세그먼트 CPU 결합
tx.transcript.update({ data: { fullText } })  → LongText 전문 재기록 (수십~수백 KB)
```

- **정확히 오늘 세 번 반복된 패턴이다** — "짧은 작업 기준 라이브러리 기본값이 긴 작업에
  조용히 적용됨"(nginx 1MB, undici 300초, prisma 5초). 이번이 **네 번째 인스턴스**다.
- **하필 task-019가 풀어주려는 바로 그 녹음에서만 발현된다.** 이 라우트는 `progressPct === 100`
  일 때만 열리므로(같은 파일 :97), 전사가 성공한 긴 녹음에서 사용자가 세그먼트 하나만 고쳐도
  이 트랜잭션이 돈다. 35분 녹음 전사가 이제 성공하기 시작하면 곧바로 노출된다.
- **미측정임을 분명히 한다.** task-019의 8364ms는 순차 왕복 N회가 지배한 값이고, 여기 `findMany`는
  1회 왕복이라 단순 비교는 불가하다. 5000ms를 실제로 넘는지는 **측정하지 않았다.** 그러나
  NAS MariaDB에서 이 규모 작업이 5초 예산 안에 들어간다는 근거도 **없다.**
- 실패 모드는 데이터 손상이 아니라 롤백 → 저장 실패 500이다. 그래서 Critical이 아니라 High다.
- 권고: 이번 커밋 범위 밖이므로 **task-019를 되돌릴 이유는 아니다.** 별도 라운드에서
  `resolveSegmentPersistTimeoutMs`와 같은 방식(행 수 유도 예산)을 적용하거나, `findMany`+
  `buildFullText`를 트랜잭션 밖으로 빼는 것을 검토할 것. Developer가 스스로 남긴 "전수 점검은
  별도 라운드가 필요하다"는 판단이 옳았고, 다만 "같은 성격은 아니다"라는 결론이 성급했다.

#### M-5 (Medium, 선행 결함) — `recommend-template`의 게이트가 부적절

`POST /api/recordings/[id]/recommend-template`은 `!recording.transcript`만 검사한다. `Transcript`
행은 파이프라인 **시작 시점**에 만들어지므로(schema 주석), TRANSCRIBING 중에도 이 라우트가
열려 **빈 전사로 LLM을 호출하고 토큰을 쓴다.** 이번 커밋이 만든 결함은 아니다(세그먼트는 전에도
비어 있었다). 이번 변경으로 달라진 것은 프롬프트의 `speakerList`가 "(화자 정보 없음)" 대신
채워진다는 것뿐이라 **악화 정도는 미미하다.** 게이트를 `status`/`progressPct` 기준으로 맞출 것을
권고한다.

#### M-3 (Medium) — 불변식 서술이 실제 안전 근거를 덮지 못한다

§1의 7·8(`kbSync`·`noteBuilder`)이 안전한 이유는 이력서가 내세운 "공개 게이트는
`status`/`progressPct`"가 **아니라** 각자의 조기 반환(`segments.length===0`,
`analyses.length===0`)이다. 지금은 결과가 같지만, 나중에 누군가 "status 게이트가 지켜주니까"라고
믿고 그 조기 반환을 걷어내면 **미완성 상태로 vault 노트·KB 청크가 발행된다.** 코드 주석의
불변식 서술에 이 두 지점을 명시할 것을 권고한다.

---

### 판정 근거 요약

```json
{
  "reviewId": "REV-019",
  "status": "CONDITIONAL_PASS",
  "issues": [
    { "issue": "세그먼트 수정 라우트의 $transaction이 옵션 없이(기본 5초) 전 세그먼트 조회+fullText 전문 재기록을 감싼다 — task-019와 같은 계열, 같은 긴 녹음에서 발현", "severity": "HIGH", "component": "src/app/api/recordings/[id]/segments/[segmentId]/route.ts:134", "risk": "긴 녹음 전사 성공 후 세그먼트 1건만 수정해도 P2028 롤백 → 저장 실패", "evidence": "콜백형 $transaction에 timeout 미지정 + findMany(전 세그먼트)+buildFullText+LongText update 3개가 길이 비례. 5초 초과 여부는 미측정", "recommendation": "행 수 유도 예산 적용 또는 findMany/buildFullText를 트랜잭션 밖으로. 별도 라운드" },
    { "issue": "예산의 크기에 동작 커버리지가 없다 — 가상 비용 4ms/행 < 예산 30ms/세그먼트라 유도 예산은 모델상 초과 불가", "severity": "MEDIUM", "component": "src/lib/whisper/__tests__/pipeline.test.ts (LATENCY)", "risk": "90초/120초의 적정성이 검증되지 않았는데 '완주' 테스트가 검증된 것처럼 읽힌다", "evidence": "예산을 12초/13초로 낮춰도 파이프라인 동작 6건 전원 통과(5 failed는 전부 리터럴 단언) — 직접 재현", "recommendation": "모델 비용이 예산을 넘는 경계 케이스를 1건 추가하거나, 이력서에서 '완주' 테스트의 증명 범위를 축소 서술" },
    { "issue": "mock이 커밋 시점 예산을 검사하지 않아, 총 경과가 예산을 넘어도 통과한다", "severity": "MEDIUM", "component": "src/lib/whisper/__tests__/pipeline.test.ts (dispatch)", "risk": "1000~2000행 INSERT의 커밋 비용이 모델에 없어, 예산을 빠듯하게 잡아도 안전하다는 낙관적 답을 준다", "evidence": "예산 6100ms vs 모델 총 경과 6300ms에서 35분 테스트 통과 — 직접 재현", "recommendation": "콜백 반환 후 최종 elapsed 검사 추가(실제 Prisma의 커밋 만료에 대응)" },
    { "issue": "안전 근거 서술이 실제 근거와 다르다 — kbSync/noteBuilder는 status 게이트가 아니라 자체 조기 반환으로 안전하다", "severity": "MEDIUM", "component": "src/lib/whisper/pipeline.ts:39-95 (주석), lib/ai/kbSync.ts:138, lib/vault/noteBuilder.ts:833", "risk": "조기 반환을 걷어내면 미완성 상태로 vault 노트·KB 청크가 발행된다", "evidence": "전수 조사 8곳 중 2곳의 안전 근거가 제시된 불변식과 무관", "recommendation": "불변식 주석에 두 지점을 명시" },
    { "issue": "withUserLock은 파이프라인을 직렬화하지 않는다 — write-then-publish에 상호배제 백스톱이 없다", "severity": "MEDIUM", "component": "src/lib/whisper/pipeline.ts / src/lib/vault/userLock.ts", "risk": "불변식이 전적으로 커밋 순서에만 의존", "evidence": "runTranscriptionPipeline에 withUserLock 호출 없음(grep). recording:/recording-sync: 락은 파생물 경로 전용", "recommendation": "현 설계로 충분하나 사실관계를 문서화" },
    { "issue": "recommend-template이 !transcript만 검사해 TRANSCRIBING 중에도 빈 전사로 LLM을 호출한다(선행 결함)", "severity": "MEDIUM", "component": "src/app/api/recordings/[id]/recommend-template/route.ts:27-36", "risk": "무의미한 추천 + 토큰 소모", "evidence": "Transcript 행은 파이프라인 시작 시점 생성(schema 주석). 이번 커밋이 만든 결함 아님", "recommendation": "status/progressPct 게이트로 교체" },
    { "issue": "MU-1 재현 시 mock의 실패 쿼리가 transcript.update로, 프로덕션의 createMany와 다르다", "severity": "LOW", "component": "src/lib/whisper/__tests__/pipeline.test.ts (LATENCY 분포)", "risk": "관측된 실패 자체는 재현되지 않는다(계열만 재현)", "evidence": "MU-1 실행 시 'Invalid prisma.transcript.update()' — 직접 재현", "recommendation": "수용 가능. 지연 분포가 실측이 아님을 이력서가 이미 밝힘" },
    { "issue": "maxWait 30초에 동작 커버리지·실측 근거가 없다", "severity": "LOW", "component": "src/lib/whisper/pipeline.ts:88", "risk": "풀 고갈 사고가 2초 대신 30초 만에 드러난다", "evidence": "mock이 커넥션 대기를 모사하지 않음. MU-4의 RED 1건은 전달값 단언", "recommendation": "방향 타당, 유지. 실측 후 재조정" },
    { "issue": "다른 $transaction 호출부를 6곳으로 셌으나 실제 10곳이며, 5초 상한을 좌우하는 배열형/콜백형 구분이 없다", "severity": "LOW", "component": "agent-vault/10-Flow/tasks/task-019-transaction-timeout.md §판단이 갈린 지점 3", "risk": "전수 점검의 기준이 잘못 서면 H-1 같은 건을 계속 놓친다", "evidence": "grep 결과 배열형 6 + 콜백형 4(pipeline 제외)", "recommendation": "후속 전수 점검은 콜백형만 대상으로" },
    { "issue": "전사 실패 시 남는 고아 Speaker 행 — 현재 0건이나 재전사 API가 없어 발생 시 영구 잔존", "severity": "LOW", "component": "src/lib/whisper/pipeline.ts:219-228", "risk": "미미(FAILED 녹음은 UI 미표시, 삭제 시 Cascade)", "evidence": "라이브 SELECT — 세그먼트 0건 Speaker 행 현재 없음. 호출부 1곳 확인", "recommendation": "수용. 의도된 대가로 기록됨" }
  ],
  "summary": { "critical": 0, "high": 1, "medium": 5, "low": 4 },
  "high_risk_areas": [
    "segments/[segmentId] 라우트의 5초 기본 상한 (H-1) — 긴 녹음 전사 성공 직후 노출",
    "실 35분 녹음의 elapsed= 로그 채증 — 예산 계수의 유일한 실측 근거가 될 값",
    "M-1/M-2로 인해 '가상 시계 통과'는 실 녹음 통과의 대체 증거가 아니다"
  ]
}
```

### 직접 재현한 것 / 재현하지 못한 것

**직접 재현함**
- MU-1(7/14)·MU-2(2/14)·MU-5(1/14) 전부 이력서 수치와 일치. 전후 md5 동일, `git status` clean.
- 게이트 3종: `npx jest` **79 suites / 983 passed + 1 skipped**, `tsc --noEmit` **0**,
  `eslint`(변경 2파일) **0** — 이력서 수치 그대로 재현.
- M-1: 예산을 12초/13초로 낮춰도 파이프라인 동작 테스트 6건 전원 통과.
- M-2: 예산 6100ms < 모델 총 경과 6300ms인 트랜잭션이 "완주"로 통과.
- L-1: MU-1의 실패 쿼리가 `transcript.update`(프로덕션은 `createMany`).
- `Speaker` DB 접근 8곳 전수 조사(§1 표) 및 각 게이트의 소재.
- `runTranscriptionPipeline` 프로덕션 호출부가 1곳뿐이라는 사실(재전사 API 부재).
- `withUserLock`이 파이프라인을 직렬화하지 않는다는 사실.
- H-1의 코드 구조(옵션 없는 콜백형 $transaction + 길이 비례 작업 3개).
- 라이브 SELECT: 고아 Speaker 0건, 원 사고 녹음 Speaker 0행, 30초→15세그먼트(30 seg/분).

**재현하지 못함 (추측으로 메우지 않는다)**
- **H-1이 실제로 5000ms를 넘는지.** 코드 구조상 같은 계열임은 확정했으나 실측하지 않았다.
  라이브 DB 쓰기 금지 제약상 이번 라운드에서는 측정 불가.
- **실 35분/60분 녹음이 이 수정으로 통과하는지.** Developer와 동일하게 확증하지 못했다.
  진행 중인 `cmtcbeemn0001w1gr5xdsji5e`의 결과가 유일한 확증 경로다(조회 시점 status=
  TRANSCRIBING, 세그먼트 0건).
- **8364ms 안에서 upsert와 deleteMany의 비중.** 로그에 없다.
- **90초/120초 예산의 적정성.** M-1 때문에 테스트로는 판단 불가. 성공 시 `elapsed=` 로그가
  나와야 판단할 수 있다.
- **MariaDB `max_allowed_packet` 라이브 값.** 조회하지 않았다(Developer와 동일).
- `npm run build`·pm2 재기동은 제약대로 하지 않았다 — H-1은 코드 변경을 수반하지 않는
  **보고 항목**이므로 이번 라운드에 배포 영향이 없다.

### QA 인계

1. **최우선 — 진행 중인 35분 녹음의 결과.** 성공 시
   `[whisper/pipeline] … 세그먼트 저장 완료 — segments=N speakers=M elapsed=Xms budget=Yms`를
   **반드시 채증**할 것. M-1 때문에 이 한 줄이 예산 계수에 대한 **유일한 실증**이다.
2. **H-1 재현 시도** — 그 35분 녹음이 성공하면, 세그먼트 1건을 수정해 보고
   `PATCH /api/recordings/[id]/segments/[segmentId]`가 P2028을 내는지 확인할 것.
   이번 감사에서 가장 중요한 미검증 항목이다.
3. 실패 시 `segments=`/`budget=`/`elapsed=` 세 값을 함께 채증(상한이 동적이라 이 값 없이는
   원인 특정 불가).
4. 전사 실패 후 남는 `Speaker` 행 — 재업로드 시 중복 없는지, 삭제 시 CASCADE 정리되는지.
   (현재 DB에는 고아 0건이므로 새로 생기는지가 관찰 대상.)
5. `npm run build` 경유 node-local 미러 반영 확인.

---

### H-1/M-1/M-2 수정 (2라운드) — Developer (2026-08-28)

REV-019 CONDITIONAL_PASS 판정 후 High 1건·Medium 2건을 수정하고, 지적된 이력서 오류 3건을
정정했다. **배포된 `5e6df9d`의 프로덕션 동작은 이 라운드에서 바뀌지 않았다** — 예산 계산이
`@/lib/txBudget`으로 이동했을 뿐 상수·수식·호출 지점이 동일하다.

#### H-1 → [[task-020-segment-edit-tx-budget]]로 분리

`segments/[segmentId]/route.ts:155`는 **다른 라우트·다른 불변식(동시 수정 fullText 일관성)·
다른 QA 시나리오(수정 재현)**를 갖고, 이력서 하나에 묶으면 QA 인계가 뒤섞인다. 별도 task로
분리했다. 조치 요지만 여기 남긴다:

- **"5초를 넘는지부터 확인하라"** — 부분적으로만 답했다. `buildFullText`는 **실측 0.23ms
  (2000행)**로 비용 요인이 아님을 확인했고(로컬, DB 불필요), 60분 fullText가 약 260KB임도
  얻었다. 그러나 남은 두 작업(`findMany` 1000~2000행, LongText 쓰기)의 DB 왕복 비용은
  **라이브 DB 조회 금지 제약상 측정 경로가 없었다.** 그래서 "넘는다"고 단정하지 않는다.
- **"작업 축소"는 여기서 쓸 수 없다.** `findMany`와 `transcript.update`는 **둘 다 직렬화
  불변식의 구성요소**라 밖으로 빼면 불변식이 깨진다. 불변식은 그대로 두었고, 뮤테이션
  MU-G(`findMany`를 `tx.`→`prisma.`)가 **10건 RED**로 이를 지킨다.
- 예산 규칙은 `src/lib/txBudget.ts`로 뽑아 파이프라인과 **공유**한다 — 같은 결함이 네 번
  반복된 이상 튜닝 지점이 하나여야 한다.

#### M-1 — 예산 **크기**에 동작 커버리지를 만들었다

**리뷰어 지적이 맞았다.** 가상 비용 4ms/행 < 예산 계수 30ms/행이라 `예산 − 비용`이 n에 대해
단조증가했고, 유도 예산은 **모델 안에서 원리적으로 초과될 수 없었다.** "35분/60분 완주"는
항진명제였다.

조치: 쿼리 실비용을 테스트 파라미터(`setupPrisma({ createManyMsPerRow })`)로 노출하고 계수를
양쪽에서 조이는 **브래킷 테스트**를 넣었다.

| 시나리오 | 기대 | 무엇을 고정하나 |
|---|---|---|
| 실비용 50ms/행 · 1000 세그먼트 | 통과 | 예산이 이 실비용까지는 견디게 잡혀 있다 |
| 실비용 50ms/행 · 2000 세그먼트 | 통과 | **비례항이 실제로 일한다**(2000×50=100초 > 바닥값 60초) |
| 실비용 100ms/행 · 1000 세그먼트 | **P2028 실패** | 모델이 실패할 수 있다 = 항진명제가 아니다 |

**리뷰어가 실제로 해본 뮤테이션(BASE 60000→11000, PER 30→1)을 그대로 재현**했다:

```
[초판] 파이프라인 동작 6건 전원 통과 (RED 5건은 전부 리터럴 단언)
[현재] 8 failed / 13 passed  ← 브래킷 2건 + 커밋 1건이 **동작으로** RED
```

`TX_MS_PER_ROW 30→0`(초판 MU-3)도 마찬가지로 동작 RED가 됐다(9 failed — 2000행 브래킷 포함).

**정직하게 남길 한계**: 50ms/행·100ms/행은 **실측이 아니라 선택한 기준선**이다. 이 테스트가
증명하는 것은 "예산이 이 정도 실비용까지 견디도록 잡혀 있다"이지 **"실제 DB가 그 비용을 넘지
않는다"가 아니다.** 후자는 라이브 `elapsed=` 로그로만 답할 수 있다.

#### M-2 — mock이 커밋 시점에도 예산을 검사한다

**리뷰어 지적이 맞았다.** 초판 `dispatch()`는 쿼리 시작 시점만 검사해서, 예산 6100ms인데 총
경과 6300ms인 트랜잭션이 "완주"로 통과했다.

조치: (a) 모델에 없던 **커밋 비용**(`commitMsPerRow`, INSERT 행 수 비례)을 넣고,
(b) 콜백 반환 후 최종 경과를 다시 검사해 초과 시 `$commit`으로 P2028을 던진다.
전용 테스트("모든 쿼리가 예산 안에서 시작해도 총 경과가 예산을 넘으면 실패한다" — 87ms/행이면
마지막 디스패치 89.3초 < 90초지만 커밋 후 90.3초)를 두었고, **검사를 제거하면 RED**(MU-C).

#### 이력서 정정 3건 (REV-019 지적)

**(1) 원자성 안전 근거가 부정확했다 — 정정함.** `kbSync`/`noteBuilder`가 안전한 진짜 이유는
내가 쓴 status 게이트가 **아니라** 각자의 조기 반환(`segments.length === 0`,
`analyses.length === 0`)이다. 지금은 결과가 같지만 그 조기 반환을 걷어내면 미완성 상태로
vault 노트·KB 청크가 발행된다. `pipeline.ts` 주석에 **두 지점을 이름으로 명시**하고
"걷어내기 전에 이 문단을 볼 것"을 남겼다.

**(2) `withUserLock`은 파이프라인을 직렬화하지 않는다 — 명시함.** `runTranscriptionPipeline`은
어떤 락도 잡지 않는다. write-then-publish 불변식은 **전적으로 이 트랜잭션의 커밋 순서**에만
의존하며 **상호배제 백스톱이 없다.** 주석에 그대로 적었다.

**(3) 뮤테이션 표의 "막는 결함" 문구가 실제 RED 근거와 어긋났다 — 정정함.**

| # | 초판 서술 | **실제 RED 근거** |
|---|---|---|
| MU-1 | "원 결함 그 자체" | 맞다. 단 **모델의 실패 쿼리는 `transcript.update`**이고 프로덕션 P2028은 `createMany`였다 — 계열은 재현하지만 관측된 그 실패 지점은 재현하지 않는다(REV-019 L-1) |
| MU-2 | "트랜잭션이 화자 수에 비례해 다시 길어짐" | **틀렸다.** RED 2건은 `Speaker upsert 위치`·`publish 순서` **구조 단언**이다. 유도 예산이 남아 있으면 upsert를 안으로 되돌려도 모델상 타임아웃은 나지 않는다. 증명하는 것은 "구조가 고정됐다"이다 |
| MU-3 | "더 긴 녹음에서 재발 방지" | 초판에서는 **전부 리터럴 단언**이었다. 2라운드에서 2000행 브래킷 테스트가 생겨 **이제는 동작으로도 RED**다 |

**(4) `$transaction` 호출부는 6곳이 아니라 11곳(파이프라인 제외 10곳)이고, 결정적 구분은
배열형/콜백형이다 — 전수 재조사 결과를 [[task-020-segment-edit-tx-budget]]에 표로 정리했다.**
요지: **배열형 6곳은 5초 상한 무관**(점검 대상 아님), **콜백형 5곳**만 대상이며 그중 결함
2곳(pipeline·segments)은 모두 조치됐고 나머지 3곳(`billing/webhook`·`knowledge-api/rateLimit`·
`billing/tokenLedger`)은 트랜잭션 내부를 직접 읽어 **쿼리 수가 입력 크기에 비례하지 않음**을
확인했다. 향후 점검 기준은
`grep -rn '\$transaction(async' src/ --include=*.ts | grep -v __tests__`.

#### 2라운드 뮤테이션 (전부 RED)

원본 md5 — `txBudget.ts=1b7b469ec217a2c7b04f731b496aebb7` ·
`pipeline.ts=ad8d3643bcdd15204914be5c5e3a1b68` ·
`pipeline.test.ts=7874da42db3b6c10966d3c63ed129481` ·
`seg route.ts=329ebc130e3b5587bc64b809d185d91d` ·
`seg route.test.ts=a667e9007571d1c21192942c63bfcfaf`. 실험마다 복원 후 재확인.

| # | 뮤테이션 | 결과 |
|---|---|---|
| MU-A | **리뷰어의 M-1 뮤테이션 재현** (BASE 60000→11000, PER 30→1) | **8/21 실패** (초판: 동작 6건 전원 통과) |
| MU-B | `TX_MS_PER_ROW` 30→0 | **9/21 실패** (초판 MU-3: 전부 리터럴 단언) |
| MU-C | 커밋 시점 예산 검사 제거 (M-2 재도입) | **1/21 실패** |
| MU-D | 세그먼트 라우트의 `{timeout, maxWait}` 제거 (H-1 원 결함) | **2/38 실패** |
| MU-E | 소유권 조회의 `_count` 제거 | **4/38 실패** |
| MU-F | 세그먼트 라우트 실패 로그+재던짐 제거 | **1/38 실패** |
| MU-G | `findMany`를 트랜잭션 밖으로 (직렬화 불변식 붕괴) | **10/38 실패** |
| MU-1 (재확인) | 파이프라인 `$transaction` 옵션 제거 | **10/13 실패** (초판 7/14) |
| MU-2 (재확인) | 화자 upsert를 트랜잭션 안으로 | **3/13 실패** (초판 2/14) |

#### 게이트

```
npx jest         → 80 suites / 995 passed + 1 skipped   (2라운드 기준선 79/983+1 대비 +1 suite, +12 tests)
npx tsc --noEmit → 0 errors
npx eslint (변경 6파일) → 0 errors · 0 warnings
```

#### 2라운드에서 확인한 것 / 확인하지 못한 것

**확인함**
- `buildFullText` CPU 비용 실측(2000행 0.23ms) — H-1 조치 방향을 가른 유일한 신규 실측치.
- 리뷰어의 M-1·M-2 뮤테이션이 이제 **동작 테스트**를 깨뜨린다(초판에는 안 깨졌다).
- `$transaction` 호출부 11곳의 형태별 분류, 콜백형 3곳 내부가 유계라는 것.
- 뮤테이션 9건 전부 RED, 실험 전후 md5 일치. 게이트 3종 통과, 기준선 미하락.
- 파일시스템 쓰기는 `os.tmpdir()` 아래뿐(`buildFullText` 측정 스크립트). 라이브 데이터
  루트·NAS DB·`.env` 미접근. `npm run build`·pm2 재기동·git 커밋 없음.

**확인하지 못함**
- **H-1이 실제로 5000ms를 넘는지.** 라이브 DB 조회 금지 제약상 측정 경로가 없었다.
  조치 근거는 구조이지 관측이 아니다.
- **예산 계수(60초 + 30ms/행)의 적정성.** M-1 조치는 "계수가 어떤 실비용까지 견디는가"를
  **명시적으로 만든** 것이지 "실제 비용이 그 안에 든다"를 증명한 것이 아니다. 여전히 라이브
  `elapsed=` 로그가 유일한 답이다.
- **실 35분/60분 녹음의 완주.** 1라운드와 동일하게 미확인.
- **세그먼트 동시 수정 시 fullText lost update 가능성** — 2라운드에 새로 눈에 띈 관찰이지만
  재현·측정하지 않았다. [[task-020-segment-edit-tx-budget]] "Leader 확인 필요 2"에 기록만 했다.
