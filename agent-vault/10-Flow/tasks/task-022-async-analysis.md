---
tags:
  - type/task
  - domain/ai
  - domain/architecture
aliases:
  - 분석 비동기 전환
status: doing
updated: 2026-08-28
---
# task-022 템플릿 분석 비동기 전환 (fire-and-forget + 폴링)

## 왜 지금인가 — 값으로는 못 푸는 지점에 닿았다

[[task-021-llm-timeout-and-silent-failure]] 4라운드에서 확정된 사실:

| 프롬프트 | 최악 누적(재시도 포함) | nginx 600초 |
|---|---|---|
| 8,000자 | 592.5초 | 안 (경계) |
| 20,896자 | **1,006.5초** | 초과 |
| 27,000자 | **1,105.5초** | 초과 |

**누적이 600초 안에 드는 것은 8,000자까지**이고 실제 사용자 녹음은 한참 위다(35분 강의 = 20,896자). 천장을 낮춰 맞추려면 285초 이하여야 하는데 그건 이미 실패했던 값으로 되돌아가는 것이고 **성공했을 호출까지 죽인다.**

오늘 하루에 같은 계열(짧은 작업 기준 기본값)의 벽을 여섯 번 넘었다 — nginx 1MB, undici 300초(화자분리), Prisma 5초, 같은 5초(세그먼트 수정), undici 300초(LLM), 222초 예산. **여섯 번 모두 값을 조정해 풀었고, 이번이 처음으로 값으로 풀리지 않는 건이다.**

실측 기준점: 35분 강의 분석이 **220.9초**(프롬프트 20,896자). 사용자가 브라우저에서 3분 40초를 기다려야 하고, 그동안 탭을 닫거나 새로고침하면 결과를 잃는다.

## 이미 갖춰진 것 (조사 결과)

이 전환은 새 구조를 만드는 게 아니라 **설계된 대로 되돌리는 것**에 가깝다.

- `Analysis.status`에 `PENDING | RUNNING | DONE | FAILED`가 **이미 정의**돼 있다(`schema.prisma` 주석).
- `analyze/route.ts:89`가 **LLM 호출 전에 이미 `status:'RUNNING'`으로 레코드를 만든다.**
- `route.ts:97`이 `Recording.status = 'ANALYZING'`으로 바꾼다.
- 클라이언트(`RecordingDetail.client.tsx`)는 **전사 진행률 폴링을 이미 하고 있고**, `data.status === 'ANALYZING'`도 이미 읽는다(:201).
- 전사 파이프라인(`runTranscriptionPipeline`)이 **같은 프로젝트 안의 fire-and-forget 선례**다(`pipeline.ts` 상단 "실행 모델" 주석).

즉 요청 안에서 LLM 완료를 기다리는 부분만 떼어내면 된다.

## 요구사항

### R1. 응답을 즉시 반환

`checkAndCharge` → `Analysis` 생성(`RUNNING`) → `Recording.status='ANALYZING'`까지 마치고 **즉시 반환**한다(202 또는 201 — 판단해서 근거를 남겨라). LLM 호출·검증·파생물 재생성은 `await` 없이 이어서 실행한다.

`pipeline.ts` 상단의 "실행 모델" 주석과 **같은 원칙·같은 이유**를 따르되, 그 주석을 복사하지 말고 이 경로의 사정을 적어라.

### R2. 실패가 폴링으로 드러나야 한다

동기 응답이 사라지므로 [[task-021-llm-timeout-and-silent-failure]] 2라운드에서 만든 실패 노출이 **끊기지 않게** 해야 한다. `Analysis.status='FAILED'` + `errorMessage`(시간초과/스키마위반/그 밖 분류 유지)가 폴링으로 화면에 도달하는 경로를 확인하고, 끊긴 곳이 있으면 이어라.

**이것이 이번 라운드에서 가장 조용히 깨지기 쉬운 지점이다** — 오늘 "조용한 실패"를 없앤 작업이 구조 전환으로 되돌아가면 안 된다.

### R3. 과금 정합성

`checkAndCharge`는 반환 전에 이뤄지고, **비동기 경로에서 실패하면 `refundCharge`가 반드시 실행**돼야 한다. 현재 동기 catch 안에 있는 환불이 비동기 전환 후에도 도달하는지 확인하라. 도달하지 않으면 그것이 이번 전환의 가장 큰 위험이다(사용자 잔액이 조용히 깎인다).

### R4. 중복 실행 방지

즉시 반환하면 사용자가 버튼을 여러 번 누르거나 탭을 여러 개 열 수 있다. 같은 recording+template 조합의 분석이 **이미 RUNNING인데 또 시작되는 것**을 막아라. 409로 거절할지, 기존 것을 반환할지는 판단하되 근거를 남겨라.

`withUserLock`(`src/lib/vault/userLock.ts`)이 이미 있으나 **파이프라인은 이 락을 쓰지 않는다**(REV-019에서 확인된 사실). 이 경로에 적합한지 먼저 판단하라.

### R5. 클라이언트 폴링

현재 폴링은 전사(`TRANSCRIBING`) 기준이다. `ANALYZING` 동안에도 폴링하고, 끝나면 결과가 새로고침 없이 뜨게 하라. **진행 중 표시**는 필수다 — 220초 넘게 아무 표시가 없으면 오늘 없앤 "실패인지 진행 중인지 모르는 상태"가 그대로 재발한다.

### R6. 회귀 테스트

- 요청이 LLM 완료를 기다리지 않고 반환하는가(뮤테이션: `await`를 되돌리면 RED)
- 비동기 실패 시 `FAILED` + `errorMessage`가 남는가
- 비동기 실패 시 환불이 실행되는가
- 중복 실행이 막히는가

각각 뮤테이션으로 RED 확인, 원복은 md5 증명.

## 알려진 한계 (이번 범위 밖, 기록만)

전사와 **같은 한계를 공유하게 된다**: 분석 도중 pm2가 재기동되면 그 건은 `RUNNING`에 멈춘 채 복구되지 않는다(작업 큐가 없는 MVP 구조). 전사도 동일하며 사용자에게 이미 보고된 사항이다. 이번 전환이 이 한계를 **분석 경로까지 넓힌다**는 사실을 명시하고, 복구 로직은 별도 라운드로 남긴다.

## 제약

- `npx jest`·`npx tsc --noEmit`·`npx eslint`까지만. **`npm run build`·pm2 재기동 금지** — 배포는 Leader가 한다.
- 기준선 **85스위트 / 1054통과 + 1skip** 아래로 내리지 마라.
- **home-m4-api 호출 금지**(공유 서버). 라이브 NAS DB 조회·쓰기 금지. 라이브 데이터 루트에 쓰지 마라. 파일시스템 쓰기는 `os.tmpdir()` 아래에서만.
- `jest.spyOn`에는 반드시 mock 구현을 주라.
- `.env` 열람·출력 금지. git 커밋 금지.

## 진행 기록

(Developer/Reviewer가 이어서 작성)

### Developer (2026-08-28)

#### 조치 요약

| # | 파일 | 요지 |
|---|---|---|
| 1 | `src/lib/recordings/analysisRunner.ts` **(신규)** | 요청 밖 실행부 — LLM 호출·검증·영속화·파생물 재생성. 실패 분류(`classifyAnalysisFailure`)·환불·`FAILED` 기록이 전부 이 안에서 끝난다 |
| 2 | `src/app/api/recordings/[id]/analyze/route.ts` | 검증·선차감·`Analysis(RUNNING)`·`ANALYZING`까지만 하고 **202** 반환. LLM부터는 `await` 없이 위 함수. 중복 가드(`withUserLock` + `findFirst` → 409) 추가 |
| 3 | `src/components/recording/AnalysisResultPanel.tsx` | 202 처리, 진행 중 표시, "내가 시작한 분석"이 FAILED로 오면 상단 알림. prop `onAnalysisSettled` → `onAnalysisChanged` |
| 4 | `src/app/(main)/recordings/[id]/RecordingDetail.client.tsx` | `analyses`에 `RUNNING`이 있으면(또는 `ANALYZING`이면) 폴링 지속 |
| 5 | `mindmap/route.ts` · `AskThread.client.tsx` · `share/formatter.ts` | 주석 3곳이 "analyze와 동일한 동기 호출/502 관례"라고 적혀 있어 **이번 전환으로 거짓이 됐다** — 참조만 정정(동작 변경 없음) |

변경 파일 전체(프로덕션 7 · 테스트 6):

```
src/lib/recordings/analysisRunner.ts                              (신규)
src/app/api/recordings/[id]/analyze/route.ts
src/components/recording/AnalysisResultPanel.tsx
src/app/(main)/recordings/[id]/RecordingDetail.client.tsx
src/app/api/recordings/[id]/mindmap/route.ts                      (주석만)
src/app/(main)/ask/[threadId]/AskThread.client.tsx                (주석만)
src/lib/share/formatter.ts                                        (주석만)

src/lib/recordings/__tests__/analysisRunner.test.ts               (신규)
src/components/recording/__tests__/AnalysisAsyncSurface.test.tsx  (신규)
src/app/api/recordings/[id]/analyze/__tests__/route.test.ts       (재작성)
src/app/api/recordings/[id]/analyze/__tests__/failureSurface.test.ts (재작성)
src/app/(main)/recordings/[id]/__tests__/RecordingDetail.test.tsx (폴링 3건 추가)
src/components/recording/__tests__/AnalysisRecommendFailure.test.tsx (시나리오 갱신 + prop 이름)
src/components/recording/__tests__/AnalysisStaleBadge.test.tsx    (prop 이름 기계적 반영)
```

#### R1 — 상태 코드를 202로 고른 근거

**202 Accepted.** 이 응답이 만든 것은 결과가 아니라 *예약*이다. 201은 "요청한 리소스가
완성됐다"는 뜻이라 받는 쪽이 본문을 최종 결과로 취급해도 규약상 틀리지 않는데, 여기서
돌려주는 `Analysis`는 `resultJson`이 비어 있는 `RUNNING` 행이고 **폴링해야만** 결과가 나온다.
업로드 라우트가 201인 것과 갈리지만 그쪽은 `Recording`이라는 완성된 리소스를 실제로 만들어
내놓는다 — 여기서 완성되는 리소스는 없다.

부수 효과로 클라이언트 코드가 안 깨진다(`res.ok`는 2xx 전체에 true). 다만 그건 결과이지
근거가 아니라 따로 적는다.

#### R4 — 중복 방지 방식과 근거

`withUserLock('analyze:<recordingId>')`으로 **"RUNNING 조회 → 선차감 → RUNNING 행 생성"**을
묶고, 이미 RUNNING이면 **409로 거절**한다.

- **락을 쓴 이유**: 조회와 생성 사이에 `checkAndCharge`(DB 왕복)가 있어 await 경계가 실재한다.
  락 없이 조회만으로 막으면 두 요청이 둘 다 "없음"을 보고 둘 다 과금·생성한다. 이건 추측이
  아니라 **뮤테이션 M2에서 실제로 재현**했다(아래).
- **`withUserLock`이 이 경로에 적합한가**(지시받은 선행 판단): 적합하다. 이 임계구역은 짧고
  (쿼리 3개) 다른 락을 잡지 않아 `recording-sync:` → `recording:` → `moc:` 순서 규약과 무관하다
  — 새 키 `analyze:`는 그 사슬에 끼지 않으므로 교착 경로가 생기지 않는다. LLM 호출은 락 **밖**
  이라 락이 220초 잡히는 일도 없다. 다만 **프로세스 로컬**이라는 `userLock.ts`의 한계를 그대로
  물려받는다(`instances: 1`이라 현재는 충분, 스케일아웃 시 DB 유니크·분산 락 필요).
- **409 vs 기존 것 반환**: 409를 골랐다. 기존 RUNNING을 200으로 되돌려주면 "지금 시작됐다"는
  잘못된 인상을 준다. 특히 **사용자가 전사를 고친 뒤 다시 누른 경우**가 위험하다 — 돌고 있는
  분석은 수정 **전** 전사를 읽었으므로(`transcriptVersion` 스탬프) 그것을 새 실행인 양 넘기면
  사용자는 수정이 반영된 결과라고 믿는다. task-015가 stale 배지로 막으려던 실패 모드를 API가
  직접 만드는 셈이다. 이 라우트가 이미 "전사가 아직 완료되지 않았습니다"를 409로 거절하고
  있어 관례도 같고, 거절이라 과금도 환불도 없다.
- **가드 범위는 recording+template 조합**(지시받은 사양 그대로). 서로 다른 템플릿은 동시에 돌 수
  있다 — 그 부작용은 아래 "판단이 갈린 지점"에 적었다.

#### R2 — 실패 노출이 끊기지 않음을 **어떻게 확인했는지**

경로를 끝까지 따라가 본 결과 **한 군데가 실제로 끊겨 있었고, 이어 붙였다.**

끊긴 곳: task-021의 실패 분류는 헤드라인(HTTP 응답 `error` 한 줄)과 상세(`errorMessage`) **두
채널로 나뉘어** 있었다. 동기 응답이 사라지면 헤드라인이 통째로 증발한다 — 스키마 위반의 경우
사용자에게 남는 건 `summary: 필수 필드 누락` 같은 위반 목록뿐이고 "형식 검증에 걸렸다"는
사실(=재시도해도 반복된다는 신호) 자체를 잃는다. 그래서 스키마 위반은 헤드라인
(`SCHEMA_FAILURE_HEADLINE`) + 위반 목록을 **한 문자열로 합쳐** `errorMessage`에 저장하도록
바꿨다. 시간 초과·그 밖 분류는 원래 문구 그대로다.

확인 방법(추측 아님):

1. **경로 전수 확인** — `errorMessage`가 `GET /api/recordings/[id]`의 `analyses`에 그대로
   실리고(전체 레코드 include), `AnalysisResultPanel`의 FAILED 카드가 그 값을 렌더한다는 것을
   코드로 확인했다. 여기에 상단 알림(내가 시작한 분석이 FAILED가 되면)을 추가했다.
2. **라우트를 통과하는 통합 테스트** — `failureSurface.test.ts`를 스텁이 아니라
   `jest.requireActual`로 감싼 **실제 `runAnalysisJob`**으로 돌린다. 라우트가 넘긴 인자로 진짜
   실패 처리가 도는지까지 검증된다. "202를 먼저 돌려주고 그 뒤에 FAILED가 기록된다"는 순서는
   LLM 실패 시점을 테스트가 직접 쥐고 트리거해 **타이밍 우연이 아니라 순서로** 고정했다.
3. **화면 테스트** — `AnalysisAsyncSurface.test.tsx`가 "202로 시작 → 폴링에서 FAILED로 내려옴 →
   사유가 화면에 뜸"을 rerender로 재현한다.
4. **뮤테이션 M5**(분류를 고정 문구 하나로 납작하게) → 5건 RED.

#### R3 — 환불이 끊기지 않음을 **어떻게 확인했는지**

`refundCharge`는 동기 catch에서 **`runAnalysisJob`의 catch로 옮겼다**. 응답이 이미 나간 뒤라
**이 지점이 유일한 환불 경로**다(그래서 코드에도 그렇게 적어 뒀다).

확인 방법:

1. `failureSurface.test.ts` — 라우트 POST → 백그라운드 완료까지 기다린 뒤
   `refundCharge('user-1', CHARGE, 'REFUND_LLM_FAILED')` 1회 호출을 단언. 응답 시점에는 아직
   호출되지 않았다는 것도 같은 테스트에서 단언한다(즉 "응답이 환불을 기다리지 않는다"와
   "그래도 환불된다"가 둘 다 고정된다).
2. `analysisRunner.test.ts` — **환불 → FAILED 기록 순서**를 배열로 고정. 환불이 실패해도 FAILED
   기록은 계속된다는 것, 그리고 이 함수가 **어떤 경로로도 reject하지 않는다**는 것(응답 뒤라
   받아줄 호출자가 없다)도 고정.
3. **뮤테이션 M4**(환불 호출 삭제) → 2건 RED.

#### 뮤테이션 결과 (전부 RED, 원복은 md5 대조)

| # | 뮤테이션 | 결과 |
|---|---|---|
| M1 | 라우트에서 `void runAnalysisJob` → `await runAnalysisJob` | RED 2건(5초 타임아웃) |
| M2 | `withUserLock` 제거(임계구역을 즉시실행 함수로) | RED 1건 |
| M3 | 중복 검사 결과 무시 | RED 2건 |
| M4 | `refundCharge` 호출 제거 | RED 2건 |
| M5 | 실패 분류를 고정 문구 하나로 | RED 5건 |
| M6 | 클라이언트 폴링을 전사 전용으로 되돌림 | RED 2건 |
| M7 | 패널의 실패 알림 제거 | RED 1건 |
| M8 | 202 → 200 | RED 4건 |

**M2는 처음에 살아남았다.** 원인은 코드가 아니라 테스트였다 — 목이 전부 즉시 resolve하는
async 함수라 요청 A의 마이크로태스크 체인이 통째로 먼저 끝나 버려 두 요청이 실제로 교차하지
않았다. `findFirst`와 `checkAndCharge`가 각각 매크로태스크 한 틱을 소비하게 만들어 A의
"조회 후 · 생성 전"에 B의 조회가 끼어들도록 고친 뒤 RED가 됐다. **락 없이도 통과하던 테스트가
있었다는 사실 자체**를 테스트 주석에 남겼다.

원복 md5(4개 프로덕션 파일) 전부 일치 확인.

#### 검증

```
npx jest        87 suites / 1081 passed + 1 skipped   (기준선 85 / 1054+1)
npx tsc --noEmit  clean
npx eslint src    clean
```

`npm run build`·pm2 재기동은 지시대로 하지 않았다. home-m4-api 호출·라이브 DB 접근·라이브
데이터 루트 쓰기 없음. `jest.spyOn(console, 'error')`에는 전부 `mockImplementation(() => {})`을 줬다.

#### 판단이 갈린 지점 (Leader 판단 필요)

1. **중복 가드가 조합 단위라 `Recording.status`가 서로 덮인다.** 템플릿 A·B가 동시에 돌면 둘 다
   `ANALYZING`으로 만들고, 먼저 끝난 쪽이 `ANALYZED`/`TRANSCRIBED`로 되돌린다 — 아직 도는 분석이
   있는데 상태만 보면 끝난 것처럼 보인다. **클라이언트 폴링은 이 영향을 받지 않게 했다**
   (`analyses`의 `RUNNING` 유무를 1순위 근거로 삼고 `ANALYZING`은 보조). 남는 것은 목록 화면의
   상태 뱃지가 잠깐 어긋날 수 있다는 것뿐이다. 사양이 "recording+template 조합"이라고 명시해
   범위를 넓히지 않았다 — 넓힐지는 Leader 판단.
2. **분석 도중 녹음이 삭제되면 환불이 나간다(이번 라운드가 만든 것 아님).** `pipeline.ts`는
   "사용자가 스스로 지운 건 STT 실패가 아니다"라며 삭제를 감지해 환불하지 않는다(환불 farming
   차단). analyze 경로에는 그 감지가 **원래부터 없었고**, 동기 시절에도 catch에서 그대로
   환불했다. 창의 길이도 그대로다(LLM 실행 시간). 이번 전환이 넓힌 것이 아니라 판단해 손대지
   않았으나, `pipeline.ts`와 계약이 어긋난 상태인 것은 사실이다.
3. **`mindmap` / `ask` / `share` 3개 경로는 여전히 동기다.** 이번 근거(실측 220.9초 + 재시도
   누적)는 분석 프롬프트에서 나온 것이고 세 경로의 실측치는 **없다**. 마인드맵은
   `Analysis.resultJson`만 입력이라 훨씬 짧을 것으로 보이지만 **재보지 않았다.** 주석에 그 사실을
   적어 뒀고, 같은 벽에 닿으면 같은 전환이 필요하다.
4. **프로세스 재기동 시 `RUNNING` 고아**는 사양대로 이번 범위 밖이다. 추가로 확인한 것: 실패
   기록(`$transaction`)이 실패해도 같은 상태가 된다 — 이 경우 클라이언트가 **무한히 폴링**한다.
   되돌릴 수단이 없어 분석 id를 붙인 로그만 남겼다. 고아 정리 라운드에서 함께 다뤄야 한다.
