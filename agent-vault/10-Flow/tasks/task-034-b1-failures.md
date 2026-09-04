---
tags:
  - type/task
  - domain/ai
  - domain/ux
aliases:
  - B-1 실패건 분석
  - LLM thinking 토큰 폭주
status: doing
updated: 2026-09-04
---
# task-034 B-1 실패 4건 원인 규명·수정

> [[task-033-b1-device-verification]] 순회 결과: **28항목 중 통과 20 · 실패 4 · 해당없음 4.**
> 점검표 DB: https://claude.ai/code/artifact/209d6908-15d9-4f3a-b872-6213370aa62b

## Leader 1차 규명 (실측 근거 포함)

### 측정 중 저지른 오류와 정정 (그대로 남긴다 — 같은 함정을 반복하지 않기 위해)

처음에 `/v1/chat`을 **system 메시지 없이** 불러 251.9초·1238토큰을 재고 "M4가 느리다 + 다른 프로젝트
프롬프트가 주입된다"고 판단했다. **틀렸다.** `home-m4-api/app/routes/chat.py:194`의
`inject_system_prompt()`는 **선두 system 메시지가 없을 때만** StockInvest 매매 프롬프트를 prepend한다.
VoiceVault는 모든 경로에서 선두 system을 보낸다(`promptBuilder.ts:528`, `askPrompt.ts:139`,
`templateRecommend.ts:144`, `mindmapPrompt.ts:71`, `formatter.ts:123`) → **주입 대상이 아니다.**
`max_tokens`도 이 API의 파라미터가 아니라 `options.num_predict`다.

> **교훈**: 재현 요청은 **앱이 실제로 보내는 형태와 동일하게** 만들어야 한다. 다르게 만든 재현으로
> 얻은 값은 진단이 아니라 잡음이고, 이번엔 하마터면 다른 프로젝트를 고칠 뻔했다.

### 깨끗한 재측정

| 측정 | 값 |
|---|---|
| `/health` | 200, 0.014초 |
| 선두 system + `options.num_predict=32` | **0.94초**, eval_count=32, total_duration_ms=917 (≈35 tok/s) |
| 그런데 | **`content`가 비었고 32토큰이 전부 `thinking`으로 나갔다** |

**`glm-4.7-flash`(29.9B)는 추론(thinking) 모델이다.** 본문 전에 사고 과정을 먼저 생성하는데,
VoiceVault는 토큰 상한을 걸지 않는다(`llmClient.ts:178` — `options`에 `temperature`만 있음).
그래서 thinking이 무제한으로 늘어나 예산을 잡아먹는다.

### 라이브 DB 실측 (최근 24시간)

```
Analysis  FAILED  437s  [강의노트] 20260831_주짓수수업
          errorMessage: 분석이 응답 시간 상한(437초)을 넘겨 중단됐습니다.
QaThread  0건    ← Ask는 스레드조차 저장되지 않았다
Recording 20260902_주짓수수업  TRANSCRIBING  seg=0   ← 진행 중(whisper CPU 495% 실측, 고아 아님)
고아 RUNNING Analysis 0건
```

437초 = `min(570, 90 + ceil(chars/1000)×16.5)` 에서 promptChars ≈ 21,000자. 24k 절단 상한 근처다.

### M4가 제공하는 모델 (실측)

| 모델 | 크기 | 성격 |
|---|---|---|
| `glm-4.7-flash:latest` | 19.0GB / 29.9B | **현재 사용 중 · 추론(thinking) 모델** |
| `qwen2.5:14b-instruct` | 9.0GB / 14.8B | instruct(비추론) |
| `llama3.1:8b` | 4.9GB / 8.0B | M4 `default_chat` |
| `llama3:latest` | 4.7GB / 8.0B | |
| `llama3.3:latest` | 42.5GB / 70.6B | **M4 24GB RAM 초과 — 사실상 불가** |

## 결함 판정

| # | 점검항목 | 판정 | 원인 |
|---|---|---|---|
| **F1** | `prog-analysis` | 🔴 진짜 결함 | thinking 토큰 무제한 → LLM 예산 437초 초과 |
| **F2** | `cite-landing` | 🔴 진짜 결함 2건 | (a) 같은 LLM 지연 (b) **Ask가 동기 경로** — 화면 이탈 시 요청 중단(백로그 C-2가 예고) |
| **F3** | `share-modal` | ⚪ 오탐 | 점검표 안내 결함. 이 항목은 로그인 필요인데 시크릿 탭 지시로 읽혔다 |
| **F4** | `share-dark` | ⚪ 오탐 | 공유 링크를 만들지 못해 대상 자체가 없었다 |

`/shared/deadbeef` → **비로그인 HTTP 200** 실측(`middleware.ts:13-14`의 `PUBLIC_PREFIXES`),
`/recordings` → 307 `/login`. **공유 경로 자체는 정상이다.**

### 해당없음 4건의 성격

| 항목 | 왜 NA인가 | 조치 |
|---|---|---|
| `cite-chip` | Ask가 실패해 인용 chip을 볼 수 없었다 | **F2에 종속** — Ask 수정 후 재검증 |
| `native-select` | select가 있는 화면을 만나지 못했을 가능성 | 실제 select 사용처 확인 후 재안내 |
| `export-timeout` | 데이터가 적어 104MB가 나오지 않는다(녹음 3건) | 데이터가 쌓일 때까지 검증 불가 — 보류 |
| `profile-billing` | 실 결제 없음 | 정상. 표기 존재만 확인됨 |

## 이 라운드의 범위

**F1·F2만.** F3·F4는 점검표를 고쳐 재검증한다(앱 변경 없음).

**F2(b) Ask 비동기화는 백로그 C-2와 겹친다** — C-2는 "mindmap·ask·share 세 경로의 실측이 아예 없다"
였는데, 이번에 **Ask 경로의 실패가 실측으로 확인됐으므로** Ask는 C-2에서 분리해 이 라운드로 올린다.
mindmap·share는 여전히 미실측이므로 C-2에 남긴다.

## 진행 기록

### Analyst (2026-09-04)

> Fable 한도 소진으로 Opus가 이어받아 **처음부터** 수행. 이 절의 모든 숫자는 이 세션에서 직접
> 측정했고, 라이브 DB는 **읽기만** 했다. home-m4-api 호출은 **전부 순차·필요 최소**로 12회.

#### 0. 재현 — 실패한 그 조합을 DB에서 그대로 조립했다

프롬프트를 **재구현하지 않고**, NFS 원본 `src/lib/ai/promptBuilder.ts`의 `buildVars` +
`buildAnalysisMessages`를 그대로 import해 조립했다(Prisma 읽기 전용).

| 항목 | 값 |
|---|---|
| 녹음 | `20260831_주짓수수업`(`cmthre7ks0001w1fc55ejku4s`) · **488 세그먼트** · 화자 2 · topic/purpose/issues 전부 null |
| 템플릿 | `강의노트`(`tpl-lecture`, `promptTemplate` 732자) |
| `vars.transcript` | **18,390자** |
| **promptChars** | **20,433**(system 171 + user 20,262) |
| 유도 예산 | `90,000 + ceil(20433/1000)×16,500` = **436,500ms = 437초** |
| 라이브 실패 | `Analysis FAILED` / `분석이 응답 시간 상한(437초)을 넘겨 중단됐습니다` |

**437초가 정확히 재현된다 — 이 프롬프트가 그 실패의 입력이 맞다.**

여기서 이미 하나가 정해진다: **전사 18,390자는 `TRANSCRIPT_CHAR_BUDGET`(24,000,
`promptBuilder.ts:28`) 아래라 이번 실패에서 24k 절단은 발동조차 하지 않았다.**

#### 1. 실측표

앱과 동일한 형태로 호출했다 — `POST {AI_API_BASE}/v1/chat`, 헤더 `X-API-Key`,
**선두 `system` 메시지 포함**(그래서 `chat.py:194`의 StockInvest 프롬프트 주입 대상이 아니다),
파라미터는 `options`로만.

| # | 후보 | 프롬프트 | 소요 | `total_duration_ms` | `eval_count` | `content` | 스키마 | 한국어 품질 |
|---|---|---|---|---|---|---|---|---|
| A | `glm-4.7-flash` · `num_predict=300` | 250자 | 16.0s | 15,912 | 300 | **빈 문자열** | 판정 불가 | **본문 0** — 300토큰 전부 `thinking`(987자) |
| B | `glm` + **`/nothink`** 지시 | 250자 | 6.9s | 6,829 | 300 | **빈 문자열** | 판정 불가 | `/nothink` **무시됨**(thinking 974자) |
| C | `glm` + **`options.think:false`** | 250자 | 6.4s | 6,428 | 300 | **빈 문자열** | 판정 불가 | 옵션 **무시됨**(thinking 984자) |
| **D** | **`qwen2.5:14b-instruct`** | **20,433자(실패 재현)** | **136.1s** | 136,080 | 687 | **1,312자** | `extractJson` OK / **ajv PASS** | **합격**(아래 상세) |
| **E** | **`glm-4.7-flash`** | **20,433자(실패 재현)** | **900초에도 미완 → 504** | — | — | **없음** | — | **답을 못 받음** |
| F | `llama3.1:8b` | 20,433자(실패 재현) | **53.4s** | 53,414 | 500 | 1,074자 | `extractJson` OK / **ajv PASS** | **미달**(아래 상세) |
| G | `qwen` 문맥창(실제 전사) | 19,119자 | 7.3s | 7,226 | 120 | 196자 | — | **첫 줄·끝 줄 정확 복원** |
| H | `qwen` 문맥창(패딩 18k) | 18,749자 | 94.4s | 94,425 | 80 | 115자 | — | **첫암호·끝암호 둘 다 정확** |
| I | `qwen` 문맥창(패딩 21k) | 21,749자 | 24.3s | 24,235 | 80 | 128자 | — | **질문 자체를 무시**(요약만 반환) |
| J | `qwen` 문맥창(패딩 24k=상한) | 24,731자 | 54.5s | 54,436 | 19 | 18자 | — | 끝암호 ✅ / **첫암호 ❌**(`이렇게`) |
| K | `llama3.1:8b` 소형 | 90자 | 1.3s | 1,301 | 8 | 18자 | JSON OK | — |

`msgKeys` 확인: glm 응답에는 `thinking` 키가 **실재**하고(`['content','role','thinking']`),
qwen·llama 응답에는 **없다**(`['content','role']`). `llmClient.ts:226`은 `message.content`만 읽으므로
**glm이 thinking에 쓴 시간은 전부 버려진다.**

**E(glm 실패)가 이 라운드의 결정타다.** 실패한 바로 그 프롬프트를 **read timeout 900초**로 다시
불렀는데 **끝내 응답이 없었다**(`X-LLM-Read-Timeout: 900` → `errors.py:10`이 `httpx.ReadTimeout`을
**504 upstream_timeout**으로 매핑). 앱의 절대 천장은 `LLM_MAX_TIMEOUT_MS = 570초`다 —
**glm은 이 분석을 어떤 합법 예산 안에서도 끝낼 수 없다.** 예산을 올려서 풀 수 있는 문제가 아니다.

**D의 한국어 품질(사용자가 읽을 강의노트)** — `keyConcepts`가 싱글셋·50도50·앵클락·펜들롱으로
**실제 강의 용어**이고, `outline` 3단락·`examples` 4건·`reviewQuestions` 4건, 없는 참고문헌은
지어내지 않았다(`references: []`). **합격이되 얕다** — 32분 수업을 3주제로만 나눴고 `points`가
"상대방의 다리를 제어하는 방법"처럼 반복적이다.

**F의 한국어 품질 — 미달.** ajv는 통과하지만 `keyConcepts`가 **`엉덩이`·`무릎`**(신체 부위를
"강의에서 정의된 개념"으로 뽑았다)이고 세 `outline` 헤딩의 `points`가 서로 거의 같은 문장이다.
싱글렉·앵클락·펜들롱을 놓쳤다. **속도(53.4s)는 최고지만 강의노트로는 못 쓴다 — 폴백 후보로만 기록.**

#### 1-b. ★ 라이브 로그 실측 — 이 라운드에서 가장 중요한 증거

`~/.node-local/voicevault/logs/pm2-{out,err}.log`(창: **09-04 14:51~16:42 KST**, 1시간 50분).
`llmClient.ts:235`가 성공까지 한 줄씩 남기게 해 둔 덕분에 **분포의 몸통이 남아 있었다.**

| 집계 | 값 |
|---|---|
| `/v1/chat` **성공** | **10건** |
| **`LlmTimeoutError`** | **17건** |
| `empty content from home-m4-api` | **0건** |
| `AnalysisSchemaError` | **0건** |

**이 창에서 LLM 호출의 63%(17/27)가 시간 초과로 죽었다.** 실패는 **전부** 벽시계 초과다 —
스키마 위반도 빈 응답도 하나도 없다.

**시간 초과 17건 분해**

| 건수 | 경로 | budget | promptChars |
|---|---|---|---|
| 8 | `recommend-template` | 139,500ms | **2,381** |
| 4 | `recommend-template` | 106,500ms | **878** |
| 1 | `recommend-template` | 139,500ms | 2,984 |
| 1 | `recommend-template` | 139,500ms | 2,912 |
| **1** | **`analyze`** | 436,500ms | **20,433** ← 점검표 **F1** |
| **1** | **`ask/threads/*/messages`** | 106,500ms | **339** ← 점검표 **F2** |
| **1** | **`ask/threads/*/messages`** | 106,500ms | **337** ← 점검표 **F2** |

**`promptChars=337`짜리가 106.5초를 넘겼다. 878자짜리는 네 번 넘겼다.**
**프롬프트 크기는 원인이 아니다** — 이보다 명확한 반증은 없다. 축 C는 여기서 끝난다.

**성공한 10건도 같은 이야기를 한다**(전부 2,377~3,006자, 사실상 같은 크기):

```
chars=2963 → 26,606ms      chars=2381 → 72,583ms
chars=3006 → 28,608ms      chars=2381 → 80,541ms
chars=2920 → 35,284ms      chars=2381 → 90,885ms
chars=2377 → 40,711ms      chars=2381 → 108,569ms
chars=3003 → 42,840ms
chars=2377 → 60,188ms
```

같은 크기에서 **26.6초 ~ 108.6초, 4.1배**. 여기에 같은 크기로 죽은 13건이 더 있으니 분포는 위가
잘려 있다. **`llmBudget.ts` 헤더 §변동폭이 "6배를 봤지만 원인은 확정 못 했다"고 남긴 그 미해결
항목의 유력한 답이 thinking 길이 편차다.** (단정하지 않는다 — 부하와 섞였을 수 있고 이 창만으로는
분리되지 않는다. §5-6이 검증 절차다.)

**production에서 성공한 가장 큰 프롬프트는 3,006자다.** 그보다 큰 호출은 이 창에서 하나도
완주하지 못했다.

#### 1-c. 부수 발견 — **폭주한 glm 호출 하나가 M4의 chat 경로 전체를 막는다**

E(glm 900초 504) 직후 `llama3.1:8b`로 같은 프롬프트를 부르자 **600초에도 응답이 없어 또 504**가
났다. 그런데 그 직후 `/health/deep`은 `{"ollama":true,...}`로 즉답했고, 같은 `llama3.1:8b`에
**90자짜리**를 보내니 **1.3초**에 돌아왔으며(K), 이어서 같은 20,433자 프롬프트를 다시 보내니
**53.4초**에 끝났다(F).

가장 그럴듯한 설명은 **우리 클라이언트가 포기한 뒤에도 Ollama가 glm 생성을 계속 붙들고 있었고,
그 뒤의 요청이 그 뒤에 줄을 섰다**는 것이다(Ollama는 기본적으로 모델 단위로 요청을 직렬화한다).
**증명은 아니다** — M4의 `OLLAMA_NUM_PARALLEL`을 확인할 수단이 없다(§6-5).

다만 이 정황은 라이브 로그와 맞물린다: 16:22:21~16:29:38에 분석이 도는 동안 16:28:07에 들어온
Ask가 106.5초를 채우고 죽었다. **즉 폭주한 thinking은 자기 요청 하나만 죽이는 게 아니라
그 시간 동안 앱 전체의 LLM 기능을 마비시킨다.** 이것이 사용자가 겪은 "여러 개가 동시에 안 된다"의
구조적 이유다.

#### 2. F1 판정 — **축 A 하나만 바꾼다. B·C는 건드리지 않는다.**

**결정: `AI_API_MODEL`을 `glm-4.7-flash` → `qwen2.5:14b-instruct`로 바꾼다. 그 외 코드·값 변경 없음.**

세 축이 물려 있다는 전제는 맞았고, **묶어서 재보니 묶임이 풀린다** — B는 실행 불가, C는 원인이
아님이 밝혀져 A만 남는다.

**축 B(thinking 억제) — VoiceVault 안에 수단이 없다. 측정으로 확정.**
`options.think:false`(C)도 `/nothink`(B)도 thinking을 못 막았다. 이유는 코드에 있다:
Ollama의 `think`는 `/api/chat`의 **최상위 필드**인데 `home-m4-api/app/ollama_client.py:145-150`이
본문을 `{"model","messages","stream","options"}`로 **하드코딩**한다. `chat.py:218-223`은
`options=req.options`를 그대로 넘길 뿐이라 최상위에 무엇을 얹을 통로가 없고, `options`의 미지 키는
Ollama가 조용히 버린다(C가 그 증거).
Leader의 우려도 **현실적 상한에서 재확인됐다** — `num_predict`를 32가 아니라 300으로 줘도 content는
여전히 **빈 문자열**이었다(A). `num_predict` 상한은 타임아웃을 `llmClient.ts:227`의
`empty content from home-m4-api`로 **옮길 뿐이다. 넣지 마라.**

**축 C(프롬프트 크기) — 원인이 아니다.** §0(24k 절단 미발동) + §1-b(**337자에서도 초과**) +
G(20k 실제 프롬프트에서 문맥창 절단 없음). 프롬프트를 줄이면 분석 품질만 깎이고 원인은 남는다.

**축 A를 고르는 근거**
1. **glm은 어떤 예산으로도 못 끝낸다** — E에서 **900초 미완**. 앱 천장은 570초다. "예산을 올려
   해결"이라는 선택지 자체가 존재하지 않는다.
2. **여유**: qwen 136.1s vs 예산 437s → **3.2배**. 이 136.1s는 **19GB glm 축출 + 9GB qwen 적재를
   포함한 콜드 값**이다.
3. **출력을 곧바로 쓸 수 있다**: `extractJson` 1단계 통과 + ajv PASS → `runJsonAnalysis` 재시도를
   안 탄다. 재시도가 안 도는 것이 `llmBudget.ts` 헤더 §R2가 미해결로 남긴 "누적 600초 초과"를
   실사용에서 만나지 않게 한다.
4. **공유 서버 정합**: `StockInvest/.env`·`TradingInvest/.env` 둘 다 이미
   `AI_API_MODEL=qwen2.5:14b-instruct`다(`StockInvest/src/lib/llm/provider.ts:55` 기본값도 동일).
   **glm 19.0GB + qwen 9.0GB = 28GB > M4 24GB** — 지금은 VoiceVault가 부를 때마다 다른 두
   프로젝트의 상주 모델을 쫓아내고 그 반대도 일어난다. 이 변경은 세 프로젝트를 **하나의 상주
   모델로 정렬**한다. VoiceVault만의 이득이 아니다.
5. **지금 고장난 것이 분석 하나가 아니다**: `recommend-template`이 §1-b 창에서 **14건 중 13건 실패**.
   폴백이 있어 조용할 뿐 사용자는 1시간 50분 동안 AI 추천을 **한 번도 못 받았다**.
6. **되돌리기 비용 0**: `.env` 한 줄 + 재기동.

**바꾸지 않는 것과 그 이유**
- **`llmBudget`의 계수·천장 그대로.** 437초는 상한이지 목표가 아니고, 새 모델 **실측 1점**으로 기존
  회귀를 다시 쓰는 것이야말로 그 파일 헤더가 두 번의 사고로 경고하는 실수다. 상한이 넉넉해서 치르는
  대가는 "실패 안내가 늦게 뜬다"뿐이고, 분석은 이미 fire-and-forget이라 화면을 붙잡지도 않는다.
  **헤더 실측표에 행만 추가**한다(§5).
- **`ANALYSIS_STALL_MS`·`ASK_STALL_MS` 그대로.** 둘 다 `LLM_MAX_TIMEOUT_MS`(nginx 600초 − 30초)에서
  유도되고 그 근거는 모델이 아니라 프록시다.
- **`num_predict`·`think`·`num_ctx`를 `options`에 넣지 마라.** 앞의 둘은 측정으로 기각(A·C).
  `num_ctx`는 §3 참고 — 지금 근거로는 값을 정할 수 없다.

**이 결정이 지는 리스크(QA로 넘길 것)**
- 모델은 전역이라 **LLM 5경로가 한꺼번에 바뀐다** — 분석 · Ask(`askRunner.ts:95`) ·
  템플릿추천(`recommend-template/route.ts:78`) · 마인드맵(`mindmapPrompt.ts:86`) ·
  공유 이메일 포맷(`share/formatter.ts:138`). **실측한 것은 분석 경로 하나뿐이다.**
- glm의 추론력을 포기한다. 실측 품질은 "합격이되 얕다"(D). 비교 대상은 glm의 좋은 답이 아니라
  **아무 답도 못 받는 현재**(E·§1-b)다.

#### 3. C-1(전사 24,000자 절단) 결론 — **현행 유지. 단, 상한 부근은 미검증으로 명시한다.**

C-1은 "24k 절단 ↔ LLM 타임아웃을 **묶어서** 결정하라"였다. **묶어서 재보니 둘은 붙어 있지 않다.**

| 근거 | 값 |
|---|---|
| 실패 건 전사 길이 | 18,390자 — **절단 미발동** |
| 다른 실기기 녹음(`20260902`, 536세그먼트·33분52초) | 18,770자 — **역시 절단 미발동** |
| 타임아웃과 프롬프트 크기의 관계 | **없음** — 337자도 초과(§1-b) |
| 실제 20k 프롬프트의 문맥창 | **절단 없음** — 첫 줄·끝 줄 정확 복원(G) |

**따라서 `TRANSCRIPT_CHAR_BUDGET = 24_000`을 바꾸지 않는다.** 줄일 근거가 없고(타임아웃과 무관),
늘릴 근거도 없다.

**한 가지 경고를 함께 남긴다(단정하지 않는다).** 상한 부근을 패딩 프롬프트로 찔러 보니 앞쪽 회수가
흔들렸다 — 18.7k에서는 첫/끝 암호 둘 다 정확(H), 21.7k에서는 **질문 자체를 무시**(I),
24.7k에서는 끝은 맞고 **앞이 틀렸다**(J). 이것이 문맥창 절단인지, lost-in-the-middle인지, 반복 패딩
텍스트라는 부자연스러운 입력의 부작용인지 **이 세 점으로는 구분할 수 없다.**

중요한 것은 **아직 아무 녹음도 24k에 도달한 적이 없다**는 사실이다. 관측된 밀도(약 550자/분,
33~35분 → 18.4~18.8k자)로 보면 24,000자는 **대략 43분 분량**이다. 그러니:

> **C-1은 "실측 없이는 판단 불가" → "실측했고 지금은 변경 불필요"로 닫는다.**
> **다만 처음으로 절단이 실제 발동하는 녹음(약 43분 이상)이 생기면, 그 분석 결과에 녹음 앞부분이
> 반영됐는지 반드시 눈으로 확인할 것.** 그때가 이 경고를 값으로 바꾸는 시점이다.

#### 4. F2 Ask — **사양을 새로 쓰지 않는다. 이미 [[task-032-ask-background]]이고, 원인 판정을 정정한다.**

지시는 "F2 Ask 비동기 사양을 쓰라"였으나, **같은 요구가 오늘 이미 task-032로 열려 사양·구현이
진행 중**이다(`task-032-ask-background.md` 16:33 작성, `src/lib/ask/askRunner.ts` 16:40 ·
`src/lib/ask/orphanCleanup.ts` 16:46 생성). 지시의 취지("task-022 패턴을 재사용하고 새 패턴을
발명하지 마라")를 그대로 적용하면, 이미 그 패턴으로 쓰인 사양이 있을 때 할 일은 **감사**다.

**F2가 요구한 4항목 대조**

| F2 요구 | task-032/구현의 처리 | 판정 |
|---|---|---|
| **스키마 변경 필요성·불가피성** | `QaMessage`에 `status String @default("DONE")` + `errorMessage String? @db.Text`. **불가피하다** — 답변이 응답 본문에서 행으로 옮겨가는 순간 "이 행이 아직 채워지는 중인가"를 담을 자리가 없으면 폴링이 성립하지 않는다. 라운드 C·D가 스키마 0으로 푼 것은 *새 상태를 만들지 않는* 변경이라 사정이 다르다. 기본값 `DONE`이라 **백필 불필요**(기존 행은 이미 완성된 메시지이므로 그 값이 그대로 참) | ✅ 타당 |
| **고아를 새로 만들지 않는 방법** | `ask/orphanCleanup.ts`가 task-025의 3중 방어를 이식 — CAS(`updateMany where status:'RUNNING'`) → 상관키 중복 확인 → 단일 트랜잭션. 트리거는 **스레드 GET의 lazy sweep**(cron·부팅훅 없음, 정상경로 추가 쿼리 0). 임계 `ASK_STALL_MS = KB_DEFAULT_TIMEOUT_MS(30s) + LLM_MAX_TIMEOUT_MS + 60s`로 **유도**(숫자 발명 없음). 환불 상관키를 `refundReasonFor('LLM_FAILED', assistantMessageId)`로 바꿔 이중환불을 막고, 옛 주석의 틀린 근거를 새 근거로 **교체**했다 | ✅ **task-022가 남긴 순서(비동기 먼저 · 고아정리는 3주 뒤 task-025)를 반복하지 않았다** |
| **무한 폴링 차단** | `AskThread.client.tsx` — 재예약 판정이 **한 곳**뿐이고 `hasRunning(next)`일 때만 `setTimeout(tick, 3000)`. 403·조회실패·파싱실패는 전부 `return`이라 재예약 없음. 끝내 못 마감한 RUNNING은 sweep이 시효 후 FAILED로 바꿔 다음 1회 폴링에서 자연 종료 | ✅ |
| **실패 시 사용자에게 보이는 것** | `classifyAskFailure`가 시간초과와 그 밖을 갈라 `QaMessage.errorMessage`에 저장 → 해당 말풍선에 표시. 고아 마감은 `ORPHAN_ASK_ERROR_MESSAGE`(N분·재기동 사실·재질문 가능), **환불이 실제로 일어난 경우에만** 환불 문장을 덧붙임. 동시 진행은 409 안내 | ✅ |

**★ 다만 F2의 원인 판정을 정정해야 한다 — Ask가 실패한 이유는 동기 경로가 아니다.**

Leader는 F2를 "(a) 같은 LLM 지연 (b) 동기 경로라 화면 이탈 시 요청 중단"으로 나누고
`QaThread 0건`을 (b)의 증거로 삼았다. **라이브 로그와 DB가 다른 이야기를 한다.**

| 증거 | 값 |
|---|---|
| `QaThread` | **0건이 아니라 1건**(`cmtas3sjp0001w1laip92c434`) |
| `QaMessage` | **2건, 둘 다 `role=USER`**(07:20:16Z·07:28:07Z, 각 6자). **ASSISTANT 0건** |
| pm2 로그 | `[api/ask/threads/*/messages] LLM 응답 생성 실패 LlmTimeoutError: 106500ms 상한 초과 — elapsed=106500ms promptChars=337`(16:22:33 KST), 같은 형태로 `promptChars=339`(16:30:24 KST) |

시각이 정확히 맞물린다(07:20:16Z=16:20:16 KST → 16:22:33 실패 / 07:28:07Z → 16:30:24 실패).
**사용자가 화면을 떠나 요청이 끊긴 것이 아니라, 337자짜리 질문이 106.5초 상한을 채우고 서버가
스스로 포기한 것이다.** 질문 행은 저장됐고 답변 행만 없다 — 동기 라우트가 USER를 먼저 쓰고 LLM
뒤에 ASSISTANT를 쓰기 때문이다.

**즉 F2 = F1과 같은 원인이다.** (b) 동기 경로는 **진짜 개선이지만 이 실패의 원인은 아니었다** —
비동기였어도 사용자는 "106초 뒤 실패한 말풍선"을 봤을 뿐이다. F2를 실제로 낫게 하는 것은 §2의
모델 교체이고, task-032는 그 위에 **결과의 수명**을 얹는다. **둘 다 필요하되 순서는 §2가 먼저다.**
그리고 Ask 프롬프트는 337~339자로 **가장 작은데도** 죽었으므로(thinking은 프롬프트 크기와 무관하게
붙는다 — A·B·C 전부 tiny 프롬프트에서 thinking 987/974/984자), **모델 교체 효과가 가장 큰 경로가
바로 Ask다.**

**⚠️ 배포 블로커 — `prisma db push`가 아직 안 돌았다.** 네 층이 어긋나 있다(전부 실조회):

| 층 | `status`·`errorMessage` |
|---|---|
| NFS `prisma/schema.prisma` | **있음**(task-032) |
| 생성된 Prisma Client(`node_modules/.prisma`) | **알고 있음** |
| node-local 미러 `schema.prisma` | **없음**(stale — `npm run build` 미실행) |
| **라이브 DB `QaMessage` 컬럼** | **없음** — `id, threadId, role, content, citations, createdAt` |

실제로 `qaMessage.findMany({select:{status}})`가 **P2022 `The column voicevault.QaMessage.status
does not exist`**로 죽는 것을 확인했다. 이 상태로 task-032 코드가 배포되면 **Ask가 500**이다.
**배포 전 Leader가 `npx prisma db push`를 반드시 실행**해야 한다(task-032 §3이 "실행은 Leader 담당"
으로 못 박아 둔 그 단계가 미실행이라는 사실 기록).

**QA 전제 2가지**
- 이 스레드는 **ASSISTANT 답변이 한 번도 저장된 적이 없다.** 스레드 생성 → 질문 → 새로고침 →
  복원 → 인용 chip까지가 통째로 초행길이다(점검표 `cite-chip` NA가 여기 종속).
- 기준선: `npx jest` **119 suites / 1,478 passed / 1 skipped**, exit 0
  (09-04 기준선 111/1391 대비 **+8 suites·+87 tests** = task-032 몫). 미러 `src/`는 NFS 원본과
  `diff -rq` 무차이. **코드는 초록이고 남은 것은 스키마 반영과 실환경 검증뿐이다.**

#### 5. Developer 인계 블록

**고칠 파일 — 딱 하나**

| 파일 | 현재 | 바꿀 값 |
|---|---|---|
| `VoiceVault/.env`(NFS 쪽) | `AI_API_MODEL=glm-4.7-flash` | `AI_API_MODEL=qwen2.5:14b-instruct` |

> ⚠️ Leader 메모의 "`AI_API_MODEL`은 현재 빈 값이라 기본 `glm-4.7-flash`"는 **사실과 다르다.**
> `.env`에 `AI_API_MODEL=glm-4.7-flash`가 **명시돼 있다**. 줄을 추가하지 말고 **고쳐라.**

**적용 절차**
1. `.env` 수정 → **`pm2 restart voicevault`만 하면 된다. `npm run build` 불필요.**
   근거: node-local의 `.env`는 NFS 원본을 가리키는 **심볼릭 링크**(`scripts/sync-local.sh:44-45`가
   최초 1회 링크만 걸고 복사하지 않는다)이고, `AI_API_MODEL`은 `NEXT_PUBLIC_*`가 아니라 서버
   런타임에 `readDefaultModel()`(`llmClient.ts:107-109`)이 읽는다. 다만 `cachedCaller`
   (`llmClient.ts:251-257`)가 첫 호출 때 모델을 굳히므로 **재기동은 반드시 필요하다.**
   (아래 주석까지 함께 고칠 거면 그때는 `npm run build`가 필요하다.)

**주석만 갱신(값 변경 아님)**
- `src/lib/ai/llmBudget.ts` 헤더 §실측 데이터 표에 행 추가:
  `20,433자 / 136.1초 / qwen2.5:14b-instruct` · `20,433자 / **900초 미완(504)** / glm-4.7-flash` ·
  `20,433자 / 53.4초 / llama3.1:8b`. 그리고 표 제목의 "· glm-4.7-flash ·"가 더 이상 현행 모델이
  아님을 적을 것. **회귀식·계수·천장은 고치지 마라 — 표만 늘린다.**

**하지 말 것**
- `options`에 `num_predict`·`think`·`num_ctx` 추가 금지(§2).
- `LLM_BASE_TIMEOUT_MS` / `LLM_MS_PER_1K_PROMPT_CHARS` / `LLM_MAX_TIMEOUT_MS` / `ANALYSIS_STALL_MS` /
  `ASK_STALL_MS` / `TRANSCRIPT_CHAR_BUDGET` — **하나도 바꾸지 마라.**
- home-m4-api를 고치지 마라(다른 프로젝트, §7).
- 라이브 `Analysis` 행을 손으로 고치지 마라. 실패 건은 사용자가 다시 누르면 새 행이 생긴다.

**검증 방법(순서대로)**
1. **가장 싸고 확실한 회귀 지표 — `recommend-template`.** 지금은 §1-b 창에서 14건 중 13건이
   `추천 실패(폴백, reason=timeout)`로 죽는다. 녹음 상세를 3회 열어 추천을 돌려
   **`추천 실패(폴백…)` 0건**을 확인한다(프롬프트 878~2,381자라 몇 초면 끝나야 한다).
2. **회귀 재현**: `20260831_주짓수수업` × `강의노트` 재분석.
   기대 — `[llmClient] /v1/chat 완료 — model=qwen2.5:14b-instruct promptChars=20433
   elapsed=<약 100,000~200,000>ms budget=436500ms`, `Analysis.status=DONE`, `resultJson` 6필드.
   **`attempts`가 2가 되면(재시도 발생) 보고할 것** — 이번 측정에서는 1차에 통과했다.
3. **나머지 3경로 각 1회**: 마인드맵 · 공유 이메일 포맷 · Ask.
   (**Ask는 task-032 배포 + `db push` 이후**에 볼 것 — §4.)
4. `pm2 logs`에서 `empty content from home-m4-api`가 **0건**인지 확인(나오면 아직 thinking 모델을
   부르고 있다는 뜻 = env가 안 먹었다).
5. **변동폭 재수집**: `[llmClient] /v1/chat 완료` 줄이 새 모델로 20건쯤 쌓이면 `promptChars`/`elapsed`
   쌍을 다시 집계할 것. §1-b의 4.1배 분산이 좁아지는지가 "thinking이 분산의 원인이었다"의 검증이고,
   **그때 비로소** `llmBudget` 계수를 재산출할 근거가 생긴다(**이번엔 하지 마라**).
6. 다른 프로젝트 영향 확인 불필요 — 오히려 모델 정렬로 재적재가 줄어드는 방향이다.

**롤백**: `.env` 한 줄 되돌리고 재기동. 그 외 되돌릴 것 없음.
**폴백**: qwen이 품질에서 탈락하면 `llama3.1:8b`(53.4s, ajv PASS)가 있다. 단 품질이 명백히 낮다(F).

#### 6. home-m4-api에 필요한 변경(다른 프로젝트 — 이번 라운드 범위 밖, 기록만)

이번 결정에 **필요하지 않다.** 아래는 나중에 thinking 모델을 다시 쓰고 싶어질 때를 위한 기록이다.

- `app/routes/chat.py`의 `ChatRequest`에 `think: bool | None = None`을 추가하고,
  `app/ollama_client.py:chat()`이 그 값을 **`/api/chat` 본문의 최상위 필드로** 실어 보내면 된다
  (`options` 안이 아니다 — C가 증명). 기본 `None`이면 현재 동작과 동일해 후방 호환이 유지된다.
- **이것이 실제로 먹히는지는 M4 Ollama 버전에 달려 있고 확인하지 못했다**(§7-5).

#### 7. 확인하지 못한 것(제약 때문에 못 잰 것 — 단정하지 않는다)

1. **qwen의 변동폭.** 후보마다 **1회씩만** 쟀다(공유 서버 순차 제약). glm의 분산은 라이브 로그로
   4.1배(성공분)까지 봤지만, **qwen이 같은 크기에서 얼마나 흔들리는지는 모른다.** 136.1초의 3.2배
   여유가 그 흔들림을 다 덮는다고 단정할 수 없다 — 다만 예산을 **줄이지 않는** 이번 결정이 그
   위험을 키우지는 않는다. §5-5가 수집 절차다.
2. **"분산의 원인이 thinking"은 아직 가설이다.** §1-b의 4.1배에는 thinking과 M4 부하가 섞여 있고
   이 창만으로는 분리되지 않는다.
3. **모델 로드/워밍 분리 실패.** 136.1초 안에 19GB 축출 + 9GB 적재가 얼마인지 못 갈랐다(두 번째
   호출은 Ollama KV 프리픽스 캐시가 끼어 7.3초라 비교 불가). **136.1초는 콜드 상한으로 읽고 워밍
   값은 미측정으로 남긴다.**
4. **나머지 4개 LLM 경로(추천·마인드맵·Ask·공유포맷)의 qwen 실측이 없다.** 분석 경로만 쟀다.
5. **M4 Ollama의 버전·`num_ctx`·`OLLAMA_NUM_PARALLEL`을 모른다.** `/v1/models`·`/health/deep` 어디에도
   노출되지 않고 Ollama는 M4의 `localhost:11434`라 직접 물어볼 수 없다. 그래서 §6의 `think` 처방도,
   §1-c의 "직렬화 때문에 줄을 섰다"도 **가설**이다.
6. **상한 부근 문맥 신뢰도.** H/I/J가 흔들렸지만 절단인지 lost-in-the-middle인지 패딩 부작용인지
   구분하지 못했다(§3). 실제 24k 초과 녹음이 아직 없어 자연 입력으로는 검증 불가.
7. **glm의 진짜 소요 시간을 모른다.** E는 900초 상한에서 잘렸을 뿐 완주 시간이 아니다.
8. **부수 기록**: 측정 준비 중 `.env`를 node-local 미러로 `cp` 했는데 그쪽 `.env`가 NFS 원본을
   가리키는 **심볼릭 링크**여서 원본에 자기 자신을 덮어썼다. **내용 변화 없음**(1,281바이트·42줄
   유지, 링크 정상)이지만 mtime이 바뀌었다는 사실은 남긴다.
