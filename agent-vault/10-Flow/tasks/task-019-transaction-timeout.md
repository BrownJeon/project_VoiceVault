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
