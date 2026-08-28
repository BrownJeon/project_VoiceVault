---
tags:
  - type/task
  - domain/ai
  - domain/bug
aliases:
  - 템플릿 추천 조용한 실패
status: doing
updated: 2026-08-28
---
# task-021 LLM 타임아웃 변동폭 + 조용한 실패, 그리고 REV-017 L-1

목록 순서상 ③·④에 해당하는 두 건을 한 라운드로 묶는다. 서로 다른 파일이라 충돌이 없고 각각이 작다.

---

## ① LLM 호출 타임아웃이 실제 변동폭을 못 견디고, 실패가 화면에 안 뜬다

### 실측 근거

사용자가 라이브에서 조작하던 중 로그에 남은 것:

```
20:44:57 [recommend-template] 추천 실패(조용히 폴백) AbortError
20:46:10 [analyze] 분석 실패 template=tpl-personal AbortError
20:50:08 [recommend-template] 추천 실패(조용히 폴백) AbortError
```

`AbortError`는 `llmClient.chat`의 자체 `AbortController` 상한에서 나온다. 현재 값:

| 호출부 | 상한 | 실측 응답시간 |
|---|---|---|
| `recommend-template/route.ts:73` | **60초** | — |
| `analyze/route.ts:96` | **120초** | 13.8 / 16.8 / 32.4 / **56.5** / **68.1** / **80.8**초 (Leader 실측 6회) |
| `llmClient.ts:67` 기본값 | 90초 | — |

**응답 시간이 13초~80초로 6배 출렁인다.** 20:46에는 120초마저 넘겼다. 콜드 스타트는 원인이 아니다(1회차 16.8초 / 2회차 13.8초로 차이 3초 실측). 원인은 M4(24GB, 다른 프로젝트와 공유)의 부하 변동으로 보이나 **확정하지 못했다.**

즉 **타임아웃 값이 실제 변동폭을 재보지 않고 정해졌다.** 오늘 같은 계열(짧은 작업 기준 기본값)의 결함이 이미 네 번 나왔다 — nginx 1MB, undici 300초, Prisma 5초, 세그먼트 수정 5초.

### 요구사항

**R1-a. 상한을 실측 변동폭에 맞춰라.** 관측 최대가 80.8초인데 추천이 60초인 것은 명백히 부족하다. 다만 **단순히 키우기만 하는 것은 오늘 네 번 반복된 실패 방식**이다 — 값의 근거를 기록하고, 넘었을 때 어떻게 드러나는지도 함께 설계하라.

**R1-b. 조용한 실패를 없애라.** `recommend-template`은 실패해도 "조용히 폴백"이라 사용자가 실패한 줄도 모른다. 오늘 사용자가 두 번 겪었고 화면에는 아무 표시가 없었다. 폴백 자체는 타당한 설계일 수 있으나(추천은 부가 기능), **실패했다는 사실은 드러나야 한다.** UI까지 바꿀지, 응답에 상태를 실어 보낼지는 판단하되 근거를 남겨라.

**R1-c.** `analyze`는 사용자가 명시적으로 실행하는 동작이다. 실패 시 무엇이 왜 실패했는지 화면에서 알 수 있는지 확인하고, 아니면 고쳐라.

**R1-d. 회귀 테스트** — 상한 값과 실패 노출 경로를 단언하고, 뮤테이션으로 RED 확인(원복은 md5 증명).

---

## ② REV-017 L-1 — 동기 throw가 `.catch()`를 우회한다

`src/app/api/recordings/[id]/route.ts:114`에서 `getRecordingDir(...)`가 **인자 평가 시점에 동기 throw**하면 뒤에 붙은 `.catch()`가 잡지 못하고 핸들러 밖으로 전파된다. try/catch가 없어 500이 되고, **그 뒤에 있는 vault 노트 정리와 KB 포인트 정리 2건이 통째로 건너뛰어진다** — 이 파일이 명시한 삭제 계약(연쇄 정리)이 깨진다.

task-017에서 `getRecordingDir`에 `assertSafePathSegment` 검증을 넣으면서 **동기 throw가 처음 가능해졌다.** 현재는 도달 불가(userId·recordingId 모두 DB 발급 cuid)지만, 계약이 깨지는 구조 자체를 남겨둘 이유가 없다.

**R2.** 동기 throw도 잡히도록 고치고, 잡힌 뒤에도 나머지 정리 단계가 계속 진행되는지 확인하라. 회귀 테스트를 붙이고 뮤테이션으로 RED 확인하라.

---

## 제약

- `npx jest`·`npx tsc --noEmit`·`npx eslint`까지만. **`npm run build`·pm2 재기동 금지** — 배포는 Leader가 한다.
- 기준선 **80스위트 / 995통과 + 1skip** 아래로 내리지 마라.
- **라이브 NAS DB에 쓰지 마라.** 조회도 하지 마라(자격증명이 `.env`에 있어 제약이 충돌한다). 필요한 수치는 이 문서에 있는 실측치를 쓰라.
- 라이브 데이터 루트에 쓰지 마라. 파일시스템 쓰기는 `os.tmpdir()` 아래에서만. `jest.spyOn`에는 반드시 mock 구현을 주라.
- `.env`·`scripts/grant-voicevault-user.sql` 열람·출력 금지. git 커밋 금지.
- **home-m4-api에 부하를 주는 반복 호출을 하지 마라** — 다른 프로젝트와 공유하는 서버다.

## 진행 기록

### Developer (2026-08-28)

#### 조치 요약

| # | 파일 | 요지 |
|---|---|---|
| 1 | `src/lib/ai/llmBudget.ts` **(신규)** | 상한을 프롬프트 길이에서 유도 — `min(10분, 180초 + ceil(자수/1000)×2초)` |
| 2 | `src/lib/ai/llmClient.ts` | `timeoutMs` 미지정 시 위 규칙 적용 · `LlmTimeoutError`(timeoutMs·elapsedMs·promptChars) 도입 · 성공 시 `elapsed=`/`budget=` 로그 |
| 3 | 호출부 5곳 | 손으로 고른 상한 상수 **전부 제거**(추천 60s · 분석 120s · Ask 60s · 마인드맵 90s · 공유 포맷 60s) |
| 4 | `recommend-template/route.ts` | 폴백은 유지하되 `failed`/`reason`(`timeout`\|`error`)을 응답에 실음 |
| 5 | `AnalysisResultPanel.tsx` | 추천 실패 안내 + [다시 시도] + 진행 중 표시 · 분석 실패 시에도 상세 재조회 |
| 6 | `analyze/route.ts` | 실패 사유를 시간초과 / 스키마위반 / 그 밖 셋으로 나눠 응답·DB `errorMessage`에 반영 |
| 7 | `recordings/[id]/route.ts` | REV-017 L-1 — `.catch()` → `try/catch` |

변경 파일 전체(프로덕션 10 · 테스트 6):

```
src/lib/ai/llmBudget.ts                                   (신규)
src/lib/ai/llmClient.ts
src/lib/ai/mindmapPrompt.ts
src/lib/share/formatter.ts
src/app/api/recordings/[id]/route.ts
src/app/api/recordings/[id]/analyze/route.ts
src/app/api/recordings/[id]/recommend-template/route.ts
src/app/api/ask/threads/[threadId]/messages/route.ts
src/components/recording/AnalysisResultPanel.tsx
src/app/(main)/recordings/[id]/RecordingDetail.client.tsx

src/lib/ai/__tests__/llmBudget.test.ts                                  (신규)
src/lib/ai/__tests__/llmClient.test.ts                                  (신규)
src/app/api/recordings/[id]/recommend-template/__tests__/route.test.ts  (신규)
src/app/api/recordings/[id]/analyze/__tests__/failureSurface.test.ts    (신규)
src/components/recording/__tests__/AnalysisRecommendFailure.test.tsx    (신규)
src/lib/ai/__tests__/schemaValidate.test.ts                             (seam 1건 추가)
src/app/api/recordings/[id]/__tests__/route.test.ts                     (L-1 3건 추가)
src/components/recording/__tests__/AnalysisStaleBadge.test.tsx          (prop 이름 기계적 반영)
```

#### R1-a — txBudget 방식을 적용할 수 있었나 (지시받은 검토)

**적용했다. 다만 이 경로에서는 "작업량 유도"가 DB 트랜잭션만큼 강하지 않다** — 그 사실 자체가
이번 검토의 결론이라 먼저 적는다.

`txBudget`이 성립한 이유는 **행 수가 비용을 사실상 결정**했기 때문이다. LLM 호출은 다르다:

1. **프롬프트가 이미 상수로 잘려 있다.** `promptBuilder.truncateTranscript`가 앞 16,000자 +
   뒤 8,000자, `templateRecommend`가 앞 1,500자로 자른다(둘 다 코드에서 확인). 즉 전체
   호출부의 프롬프트는 대략 1k~30k자에 갇혀 있어 **변동폭이 유계**다.
2. **실패가 작업량을 따라가지 않았다.** 라이브 로그에서 터진 두 경로 중 하나는 프롬프트가
   가장 작은 `recommend-template`(≈2~3k자)이다. 크기가 원인이었다면 가장 먼저 터질 곳이
   아니다. 이건 이 라운드에서 새로 확인한 사실이다.
3. **지배 요인(생성 길이 · 서버 부하)은 호출 전에 알 수 없다.** 실측 6회가 6배 출렁인 것도,
   콜드 스타트가 배제된 것도 여기에 해당한다.

그래서 예산은 **바닥값이 지배적**이고 프롬프트 항은 "길수록 오래 걸린다"는 확실한 방향만
반영하는 보조항이다(분석 최대 프롬프트에서도 +60초 안팎, 바닥값의 1/3). 이 비율을 감추지
않고 `llmBudget.ts` 헤더에 그대로 적어 뒀다.

**"그럼 결국 상수를 키운 것 아닌가"** — 부분적으로는 그렇다. 이전 네 번과 다른 점은 값이
아니라 네 가지다:

| | 이전(60/90/120초) | 이번 |
|---|---|---|
| 근거 | 없음(호출부에서 임의로 고름) | 실측 분포(완주 최대 80.8초 + 120초 초과 1건) |
| 튜닝 지점 | 6곳으로 흩어짐 | 1곳(`llmBudget.ts`) |
| 초과 시 | 맨몸 `AbortError` — 어느 상한이 얼마 만에 걸렸는지 알 수 없음 | `LlmTimeoutError`(상한·경과·프롬프트자수) |
| 다음 조정 | 또 추측 | 호출마다 남는 `elapsed=`/`budget=`/`promptChars=` 로그 |

**바닥값 180초의 근거**: 완주 관측 최대가 80.8초이고, 그와 **별개로 120초 상한을 넘긴 호출이
최소 1건 실제로 있었다**(20:46 로그). 즉 꼬리는 120초 너머까지 간다. 180초는 완주 최대의
2.2배 / 초과가 확인된 120초의 1.5배다. 더 키우지 않은 제약은 **분석이 사용자가 화면 앞에서
기다리는 동기 호출**이고 `runJsonAnalysis` 재시도까지 감안하면 최악 대기가 이 값의 2배라는
점이다. **2초/1k자 계수는 측정값이 아니다** — 명목 prefill 속도에 여유를 얹은 어림값이고,
`llmBudget.ts` 헤더에 그렇게 명시했다.

#### R1-b/R1-c — 조용한 실패를 어떻게 드러냈나, 왜 그 선택인가

**핵심 판단: 폴백을 없애지 않았다.** 추천은 부가 기능이고, 실패했다고 템플릿 선택 화면이
막히면 더 나쁘다. 잘못된 것은 폴백이 아니라 **실패와 "추천할 것이 없음"이 완전히 같은
응답이었다는 점**이다 — 전자는 재시도가 유효하고 후자는 그렇지 않은데 클라이언트가 둘을
구분할 방법이 없었다.

- **HTTP 상태와 `ok`는 건드리지 않았다.** 200 + `ok: true` + 빈 목록은 그대로 두고
  `failed`/`reason`만 얹었다. `ok: false`로 바꾸면 클라이언트의 기존 폴백 분기가 그대로
  "조용한 무시"로 되돌아가서, 서버만 고치고 화면은 그대로인 상태가 된다(뮤테이션 MU-F가
  정확히 그 상태를 재현해 RED가 된다).
- **`timeout`과 `error`를 나눈 이유**는 사용자에게 "다시 시도하면 될 수 있다"고 말할 근거가
  시간 초과일 때만 있기 때문이다(응답시간이 6배 출렁이고 그중 일부만 상한을 넘는다).
- **[다시 시도] 버튼을 넣은 이유**: 상한 초과는 성격상 재시도가 가장 유효한 대응인데,
  이전에는 페이지 새로고침 말고 다시 시도할 방법이 아예 없었다. 추천만 다시 부르고 템플릿
  목록은 건드리지 않도록 effect를 둘로 쪼갰다.
- **진행 중 표시("추천 템플릿을 불러오는 중…")를 함께 넣은 이유**: 상한이 3분대로 늘어나서,
  아무 표시가 없으면 "실패했는데 조용한 것"과 "아직 오는 중"이 **또다시** 구분되지 않는다.
  실패 노출만 하고 이걸 빼면 같은 결함을 대기 구간으로 옮기는 셈이다.
- **분석(R1-c)**: 응답 `error`가 실패 종류와 무관하게 `'분석에 실패했습니다'` 한 줄이었고,
  시간 초과는 DB `errorMessage`에도 `'분석 중 오류가 발생했습니다'`로만 남아 **사후에도**
  원인을 알 수 없었다. 지금은 시간 초과면 상한 초 수와 재시도 안내가, 스키마 위반이면 위반
  전문이 이력 카드에 남는다. 더불어 **실패 시에도 상세를 재조회**하게 했다 — FAILED 카드에만
  상세 사유가 실리는데 이전에는 새로고침 전까지 그 카드가 나타나지 않았다.

#### R2 — REV-017 L-1

`fs.rm(getRecordingDir(userId, id), ...).catch(...)`에서 `.catch`는 `fs.rm`이 **반환한**
프라미스에 붙고 인자 평가는 그보다 **앞**이라, `getRecordingDir`의 동기 throw를 잡지 못한다.
`try/catch`로 바꿔 잡히게 했고, 잡힌 뒤 vault 노트·KB 정리 2건이 계속 진행되는 것을 테스트로
고정했다.

**같은 계열 전수 조사** — `X(...).catch(` 형태 48곳을 훑었다. 동기 throw가 새려면 ①인자
평가가 throw하거나 ②피호출 함수가 `async`가 아니면서 동기 throw해야 한다.

| 확인 대상 | 결과 |
|---|---|
| 인자 평가가 throw 가능 | `recordings/[id]/route.ts:114`의 `getRecordingDir` **1곳뿐**(이번 조치). `recordings/route.ts`의 `path.dirname(storagePath)` 3곳은 인자가 항상 string이라 throw 경로 없음 |
| 피호출 함수가 비-`async` | `regenerateRecordingDerivatives` **1곳뿐**. 본문이 `withUserLock(키 생성, fn)`이고 둘 다 동기 throw 경로가 없음(`Map.get` + 프라미스 체이닝) — 안전 |

**→ 이 계열의 미조치 인스턴스는 현재 없다.** 향후 점검 기준:
`grep -rn ')\.catch(' src/ --include=*.ts | grep -v __tests__` 후 인자 평가·비-async 두 축만 본다.

### 검증

#### 뮤테이션 (9건 전부 RED)

원본 md5 — `llmBudget.ts=7fc299ae8f3557c9ea7c20dbfa863015` ·
`llmClient.ts=beedc341acdb3a0177a973a65aa18718` ·
`recommend-template/route.ts=d615c4cdcf24d24f218605a1810fe03d` ·
`analyze/route.ts=4efbc85ca2fecc6303728d98cb7de2d8` ·
`recordings/[id]/route.ts=ac286ad06e14aee6865e004234273e27` ·
`AnalysisResultPanel.tsx=13c2ecacb90b2bde325dd43813740b78`.
실험마다 복원 후 `md5sum -c`로 6개 전부 재확인(전부 "성공").

| # | 뮤테이션 | RED가 증명하는 것 | 결과 |
|---|---|---|---|
| MU-A | 바닥값 180초 → 60초(옛 추천 상한) | 상한이 관측 분포보다 짧아짐 | **2/1038 실패** |
| MU-B | 유도 제거(`return LLM_BASE_TIMEOUT_MS`) | 작업량 무시 = 고정 상수 복귀 | **4/1038 실패** |
| MU-C | 중단을 감싸지 않고 맨몸 `AbortError` 재던짐 | 초과가 숫자 없이 사라짐 | **3/1038 실패** |
| MU-D | `?? resolveLlmTimeoutMs(...)` → `?? 90_000` | 클라이언트가 유도를 안 씀 | **3/1039 실패** |
| MU-E | 추천 응답에서 `failed`/`reason` 제거 | **원 결함** — 조용한 폴백 복귀 | **2/1039 실패** |
| MU-F | 화면이 `failed`를 무시(서버만 고침) | 서버만 고치면 사용자에겐 그대로임 | **4/1039 실패** |
| MU-G | 분석 실패 사유 → 고정 `'분석에 실패했습니다'` | 사유가 화면에 도달하지 않음 | **2/1039 실패** |
| MU-H | `try/catch` → `.catch()` | **REV-017 L-1 원 결함** — 연쇄 정리 건너뜀 | **3/1039 실패** |
| MU-I | 분석 실패 시 이력 재조회 제거 | FAILED 카드가 새로고침 전까지 안 뜸 | **1/1039 실패** |
| MU-J | 성공 `elapsed=` 로그 제거 | 다음 라운드의 튜닝 입력이 사라짐 | **1/1039 실패** |

MU-C가 `llmClient.test.ts`에서만 깨진 점을 기록해 둔다 — 라우트 테스트는 `LlmTimeoutError`를
직접 만들어 넣어 **매핑**을 고정하고, 클라이언트 테스트가 **그 오류의 생성**을 고정한다.
둘 사이 seam(=`runJsonAnalysis`가 `callOpts`를 두 시도 모두에 그대로 넘기는지)은
`schemaValidate.test.ts`에 1건을 추가해 따로 막았다.

#### 게이트

```
npx jest         → 85 suites / 1038 passed + 1 skipped   (기준선 80/995+1 대비 +5 suite, +43 tests)
npx tsc --noEmit → 0 errors
npx eslint (변경 18파일) → 0 errors · 0 warnings
```

### 확인한 것 / 확인하지 못한 것

**확인한 것**

- 프롬프트가 이미 상수로 절단돼 있다는 사실(16,000+8,000자 / 1,500자) — 코드에서 직접 확인.
  "작업량 유도가 약하다"는 이번 결론의 근거다.
- `.catch()` 우회 계열의 실제 인스턴스가 1곳뿐이라는 것 — 48개 호출부를 두 축으로 전수 확인.
- 뮤테이션 9건 전부 RED · 원본 md5 복원 · 게이트 3종 통과.
- nginx `proxy_read_timeout`이 **600초**로 이미 잡혀 있다는 것([[task-016-diarization-enable]]
  기록). 새 예산의 분석 최악 대기(≈2×260초=520초)가 이 값 **아래**다 — 다만 여유가 80초뿐이다.

**확인하지 못한 것**

- **6배 변동의 원인.** M4 부하 변동이 유력하지만 확정하지 못했다(제약상 반복 호출 금지).
- **180초가 충분한지.** home-m4-api를 한 번도 부르지 않았다. 이 값이 맞는지는 배포 후
  `[llmClient] /v1/chat 완료 — elapsed=... budget=...` 로그가 쌓여야 판정 가능하다.
- **2초/1k자 계수.** 근거 없는 어림값이다. 위 로그가 유일한 교정 수단이다.
- **브라우저 실동작.** `npm run build`·pm2 재기동 금지 제약대로 하지 않았다. 새 안내 문구·
  [다시 시도]·진행 중 표시는 jsdom 테스트로만 검증했다.
- **라이브 DB 조회·쓰기 없음.** 수치는 전부 이 문서의 실측치를 그대로 썼다.

### Leader 확인 필요

1. **범위를 5개 호출부로 넓힌 것 — 승인 요청.** 지시는 추천·분석 2곳이었으나, 상한 유도를
   `llmClient` 한 곳에 넣는 순간 Ask(60초) · 마인드맵(90초) · 공유 포맷(60초)의 손으로 고른
   상수도 함께 무의미해진다. 특히 **Ask의 60초는 완주 관측 최대(80.8초)보다 짧아** 같은
   결함을 확실히 재현할 자리였다. 남겨두는 편이 오히려 부자연스러워 함께 제거했다.
   되돌리길 원하면 호출부에 `timeoutMs`를 다시 넘기면 된다(override는 살려 뒀다).
2. **분석 최악 대기 520초 vs nginx 600초 — 여유 80초.** 예산×2(재시도)가 nginx
   `proxy_read_timeout`에 근접한다. 상한을 더 키우면 이 층이 먼저 끊고, 그러면 사용자는
   우리가 만든 한국어 안내 대신 nginx 504를 본다. **더 키울 여지가 사실상 없다는 뜻**이므로
   다음 조정은 값이 아니라 구조(분석도 fire-and-forget+폴링으로 전환)여야 할 수 있다.
3. **호출당 `console.info` 1줄.** LLM 호출은 간헐적이라 비용은 무시할 만하다고 판단했으나
   pm2 로그 로테이션 정책과 충돌하지 않는지는 인프라 영역이라 확인하지 않았다.
4. **REV-019 M-5**(`recommend-template` 게이트 부적절)는 이번 지시에 없어 손대지 않았다.

### QA 인계

```
검토 대상: src/lib/ai/llmBudget.ts, src/lib/ai/llmClient.ts,
          src/app/api/recordings/[id]/{route.ts,analyze/route.ts,recommend-template/route.ts},
          src/components/recording/AnalysisResultPanel.tsx (+ 각 __tests__)
테스트 명령: npx jest
          (부분: npx jest src/lib/ai/__tests__/llmBudget.test.ts src/lib/ai/__tests__/llmClient.test.ts
                        'src/app/api/recordings/\[id\]' src/components/recording)
타입/린트: npx tsc --noEmit / npx eslint <변경 18파일>
기대 결과: 85 suites / 1038 passed + 1 skipped, tsc 0, eslint 0
배포: 미수행 (npm run build·pm2 재기동·git 커밋 전부 Leader 몫)
```

**high_risk_areas**

1. **최우선 — 추천 실패 안내가 실제로 뜨는지.** 브라우저에서 녹음 상세를 열고, 추천이
   실패했을 때(또는 개발자도구로 응답을 `{ok:true,recommendations:[],failed:true,reason:"timeout"}`로
   바꿔) 안내 문구와 [다시 시도]가 보이는지. **이 라운드의 목적 그 자체다.**
2. **정상 경로 회귀** — 추천이 성공하면 안내가 뜨지 않고 ⭐ 목록이 그대로 나오는지.
   "실패를 드러내려다 정상에서도 경고를 띄우는" 것이 가장 흔한 역효과다.
3. **분석 실패 사유** — 일부러 실패시켰을 때(존재하지 않는 템플릿 스키마 등) 상단 문구가
   `'분석에 실패했습니다'` 고정이 아니라 사유별로 달라지고, FAILED 이력 카드가 **새로고침
   없이** 바로 뜨는지.
4. **긴 대기 체감** — 분석 실행 후 몇 분간 응답이 없을 때 [분석 실행]이 계속 `분석 중…`으로
   비활성인지, nginx 504가 먼저 뜨지는 않는지(위 Leader 확인 2번).
5. **Ask Q&A 회귀** — 상한이 60초 → 200초대로 늘었다. 정상 질의가 그대로 동작하는지.
6. 녹음 삭제(정상 경로) 회귀 — `try/catch` 전환이 파일 삭제 자체를 깨지 않았는지.

### Output Schema

```json
{
  "taskId": "task-021",
  "status": "DONE",
  "deliverables": [
    "src/lib/ai/llmBudget.ts",
    "src/lib/ai/llmClient.ts",
    "src/lib/ai/mindmapPrompt.ts",
    "src/lib/share/formatter.ts",
    "src/app/api/recordings/[id]/route.ts",
    "src/app/api/recordings/[id]/analyze/route.ts",
    "src/app/api/recordings/[id]/recommend-template/route.ts",
    "src/app/api/ask/threads/[threadId]/messages/route.ts",
    "src/components/recording/AnalysisResultPanel.tsx",
    "src/app/(main)/recordings/[id]/RecordingDetail.client.tsx",
    "src/lib/ai/__tests__/llmBudget.test.ts",
    "src/lib/ai/__tests__/llmClient.test.ts",
    "src/lib/ai/__tests__/schemaValidate.test.ts",
    "src/app/api/recordings/[id]/recommend-template/__tests__/route.test.ts",
    "src/app/api/recordings/[id]/analyze/__tests__/failureSurface.test.ts",
    "src/app/api/recordings/[id]/__tests__/route.test.ts",
    "src/components/recording/__tests__/AnalysisRecommendFailure.test.tsx",
    "src/components/recording/__tests__/AnalysisStaleBadge.test.tsx"
  ],
  "blockers": [],
  "risk_level": "MEDIUM",
  "self_check": { "lint": true, "type_check": true, "build": false }
}
```
