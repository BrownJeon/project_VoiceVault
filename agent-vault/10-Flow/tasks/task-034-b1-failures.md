---
tags:
  - type/task
  - domain/ai
  - domain/ux
aliases:
  - B-1 실패건 분석
  - LLM thinking 토큰 폭주
status: done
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

### Developer (모델 정합성, 2026-09-04)

> Leader가 `.env`를 이미 `qwen2.5:14b-instruct`로 바꾸고 실경로 e2e까지 끝낸 뒤의 **뒷정리**다.
> 라이브는 이미 정상이고, 이 절이 막는 것은 **"`.env`가 유실되거나 새 환경에 배포되면 고장이
> 되살아난다"** 하나다. `.env`는 열지도 고치지도 않았고, home-m4-api·`llmBudget` 상수·프롬프트
> 절단·task-032 파일에는 손대지 않았다. LLM 호출 0회, DB 접근 0회.

#### 고친 것 — 4곳

| # | 파일:줄 | 무엇을 | 무엇으로 |
|---|---|---|---|
| 1 | `src/lib/ai/llmClient.ts:135` | `process.env.AI_API_MODEL?.trim() \|\| 'glm-4.7-flash'` | `… \|\| 'qwen2.5:14b-instruct'` |
| 1b | `src/lib/ai/llmClient.ts:107-134` | (주석 없음) | `readDefaultModel` 위에 **"glm으로 되돌리지 마라"** 근거 주석 신설 |
| 2 | `.env.example:40-42` | `AI_API_MODEL=glm-4.7-flash` | `AI_API_MODEL=qwen2.5:14b-instruct` + 위에 2줄 경고 주석 |
| 3 | `CLAUDE.md:14` | `(Ollama: llama3/llama3.3/glm-4.7-flash)` | `(Ollama, AI_API_MODEL 기본 qwen2.5:14b-instruct)` + glm 교체 사유 + **`llama3.3`(70.6B/42.5GB)은 M4 24GB 초과로 사용 불가** 명시 |
| 4 | `src/lib/ai/llmBudget.ts:22-26` · `104-119` | 헤더 §실측 데이터 표가 glm 데이터임을 명시하지 않음 | 표 제목 아래 **"이 표의 glm은 더 이상 현행 모델이 아니다"** 주석 + 헤더 끝에 **§모델 교체 후 실측**(3행 표) 신설 |

**4번은 주석만이다 — 코드 라인은 한 줄도 바뀌지 않았다.** 증거:
`git diff -U0 src/lib/ai/llmBudget.ts` 에서 `^[+-]`인 줄 중 ` *`(주석)이 아닌 것 **0건**.
`LLM_BASE_TIMEOUT_MS`·`LLM_MS_PER_1K_PROMPT_CHARS`·`LLM_MAX_TIMEOUT_MS`·`resolveLlmTimeoutMs`
전부 그대로다. 새 표에 **"이 3점으로 계수를 다시 쓰지 않는다"**는 문장을 함께 박아,
다음 사람이 실측 1점으로 회귀를 갈아엎지 않게 했다(Analyst §5 지시 그대로).

#### 폴백을 `qwen2.5:14b-instruct`로 정한 근거

폴백은 **`.env`가 없을 때만** 쓰이는 값이다. 그래서 판단 기준은 "가장 좋은 모델"이 아니라
**"설정이 사라졌을 때 앱이 어떤 상태로 서 있어야 하는가"**다. 그 관점에서 네 후보를 봤다.

| 후보 | 20,433자 실측 | 폴백으로서의 판정 |
|---|---|---|
| **`qwen2.5:14b-instruct`** | **136.1초** · ajv PASS · 품질 합격 | **채택** |
| `glm-4.7-flash` | **900초에도 미완(504)** | 앱 천장 570초 안에 **원리적으로 못 끝낸다**. 폴백이 이 값이면 "설정 유실 = 전 기능 마비"다 |
| `llama3.1:8b` | 53.4초 · ajv PASS · **품질 미달**(`엉덩이`·`무릎`을 핵심개념으로) | 빠르지만 **조용히 나쁜 답**을 낸다. 실패보다 나쁠 수 있어 폴백에는 부적합 |
| `llama3.3` | **M4 24GB 초과 — 실행 불가** | 후보 아님 |

채택 이유 4가지:
1. **폴백이 `.env`와 같아야 한다.** 다르면 "환경변수가 안 먹었다"를 로그에서 구분할 수 없다.
   지금은 `model=qwen2.5:14b-instruct`가 찍히는데 값이 안 먹은 건지 먹은 건지 알 수 없는 대신,
   **어느 쪽이든 정상 동작한다**는 더 강한 보장을 택했다.
2. **예산 대비 3.2배 여유**(136.1초 vs 436.5초). 이 136.1초는 19GB 축출 + 9GB 적재를 포함한
   **콜드 값**이라 워밍 상태는 이보다 낫다.
3. **재시도를 안 탄다** — `extractJson` 1단계 통과 + ajv PASS. `runJsonAnalysis` 재시도가 돌면
   `llmBudget` 헤더 §R2가 미해결로 남긴 "누적 600초 초과"를 실사용에서 만난다.
4. **공유 서버 정합** — StockInvest·TradingInvest가 이미 같은 모델이고, glm 19GB + qwen 9GB =
   28GB > M4 24GB라 지금까지 서로 축출하고 있었다. 폴백까지 같은 값이어야 정렬이 완성된다.

#### 전수 확인 방법과 **도구 반증**

"전수 확인했다"를 먼저 반증했다 — 도구가 못 보는 곳이 있는지부터 확인했다.

**① grep 반증**: 알려진 양성(`AI_API_MODEL=glm-4.7-flash llama3.3 qwen2.5:14b-instruct`)을
서로 다른 7개 위치에 심고 본 검색을 돌렸다 —
`src/lib/`, `src/app/api/`, `prisma/`, `scripts/`, `public/`, `whisper-service/`,
그리고 **점(dot) 디렉토리인 `.claude/`**. 확장자도 `.ts`/`.tsx`/`.md`/`.txt`/`.sh`/`.json`으로
갈랐다. → **7/7 검출**. 이후 전부 삭제하고 `find -name '__canary_dev034*'` = **0건** 확인.

본 검색:
```
grep -rniE --exclude-dir=node_modules --exclude-dir=.next --exclude-dir=.git \
     --exclude=package-lock.json "glm|llama|qwen|AI_API_MODEL" .
```
(`.env`는 열람 금지라 결과에서 제외. `agent-vault/`는 **이력**이므로 고치지 않는다 —
과거 기록을 소급 수정하면 왜 바꿨는지가 사라진다.)

**② eslint 반증**: 지시대로 종료 코드를 믿지 않았다. `no-unused-vars`(warning) +
`no-explicit-any`(error)를 심은 임시 파일에 같은 명령을 돌려 **2 problems (1 error, 1 warning)**
가 실제로 출력되는 것을 확인한 뒤, 본 파일에서 **출력이 비어 있음**을 근거로 판정했다.

**③ tsc 반증**: `const x: number = "not a number"`를 심어 `TS2322`가 뜨는 것을 확인한 뒤
본 실행의 무출력을 판정 근거로 삼았다. (두 canary 모두 삭제, `git status`로 확인)

**남은 `glm` 문자열 — 전수 조사 결과와 그 처리**

| 위치 | 처리 | 이유 |
|---|---|---|
| `src/lib/ai/llmClient.ts` 새 주석 · `src/lib/ai/llmBudget.ts:22`,`111` | **의도적으로 남김** | "왜 되돌리면 안 되는가"를 적으려면 모델명이 필요하다 |
| `agent-vault/**` (ACTIVE·board·task-003/015/034·20-Log 다수) | **손대지 않음** | 이력 |
| `src/lib/ai/__tests__/llmClient.test.ts:75`, `:150` | **손대지 않음** | 아래 |
| `.env` | **열람·수정 안 함** | 범위 밖 |

> ⚠️ **테스트 2곳은 일부러 남겼다 — Reviewer/QA 판단 요청.**
> `llmClient.test.ts:75`가 `new HomeM4ApiCaller(origin, 'key-1', 'glm-4.7-flash', 0.3)`으로
> **생성자 인자**를 직접 주고, `:150`이 그 값이 그대로 전송되는지 본다. 즉 **env 폴백을 검증하는
> 테스트가 아니라 "생성자 기본값이 그대로 쓰이는가"를 보는 모델 무관 테스트**라 이번 변경으로
> **깨지지 않는다**(실제로 119/1478 전원 통과). 프로젝트 규칙상 Developer는 *깨진* 기존 테스트만
> 고칠 수 있어 건드리지 않았다. 다만 그 리터럴을 나중에 누가 "기본값"으로 오독할 여지는 있으므로
> 기록해 둔다. `readDefaultModel()`의 env 폴백을 직접 검증하는 테스트는 **현재 하나도 없다**
> (`grep readDefaultModel` → 정의부 1곳뿐) — 신규 테스트는 QA 영역이라 만들지 않았다.

#### 검증 명령 3종 — 실제 출력

```
$ node ./node_modules/jest/bin/jest.js
Test Suites: 119 passed, 119 total
Tests:       1 skipped, 1478 passed, 1479 total
Time:        3.331 s                     ← 기준선 119/1478과 동일. 감소 없음

$ node ./node_modules/typescript/bin/tsc --noEmit
(출력 없음, exit 0)                      ← 반증으로 TS2322 검출됨을 먼저 확인

$ node ./node_modules/eslint/bin/eslint.js src/lib/ai/llmClient.ts src/lib/ai/llmBudget.ts
(출력 없음)                              ← 반증으로 error·warning 둘 다 출력됨을 먼저 확인
                                           exit code가 아니라 이 무출력이 판정 근거
$ git status --porcelain
 M .env.example
 M CLAUDE.md
 M src/lib/ai/llmBudget.ts
 M src/lib/ai/llmClient.ts               ← canary 잔존 0건
```

#### Reviewer 인계

**변경 파일 4개** (전부 NFS 원본. `npm run build`·pm2 재기동·git 커밋은 **하지 않았다** — Leader 영역)

| 파일 | 성격 |
|---|---|
| `src/lib/ai/llmClient.ts` | **유일한 동작 변경** — 폴백 문자열 1개(:135) + 주석(:107-134) |
| `src/lib/ai/llmBudget.ts` | **주석 전용** (:22-26, :104-119) |
| `.env.example` | 설정 예시 |
| `CLAUDE.md` | 문서 |

**중점 확인 요청 3가지**

1. **`llmBudget.ts`가 정말 주석만인지 독립 확인.** 제가 든 근거는
   `git diff -U0 src/lib/ai/llmBudget.ts | grep -E '^[+-]' | grep -v '^[+-] \*'` 가 비었다는 것뿐입니다.
   상수 4개(`LLM_BASE_TIMEOUT_MS` 90_000 · `LLM_MS_PER_1K_PROMPT_CHARS` 16_500 ·
   `NGINX_PROXY_READ_TIMEOUT_MS` 600_000 · `LLM_MAX_TIMEOUT_MS`)와 `resolveLlmTimeoutMs` 본문을
   **눈으로** 대조해 주십시오. 이 파일은 "되돌리면 안 되는 이유"가 헤더에 길게 적힌 파일입니다.
2. **폴백 값이 `.env`와 일치하는지.** 저는 `.env`를 **열 수 없어** 대조하지 못했습니다.
   Leader가 넣은 값이 `qwen2.5:14b-instruct`(콜론·하이픈·`2.5` 포함, 오타 없음)와
   **한 글자도 다르지 않은지** 확인 가능한 분이 봐 주셔야 합니다. 다르면 폴백이 무의미해집니다.
3. **테스트 2곳(위 ⚠️)을 그대로 두는 판단이 맞는지.** "깨진 테스트만 고친다" 규칙을 지킨 결과인데,
   Reviewer가 "리터럴이 오독을 부른다"고 보면 QA에게 넘길 항목입니다.

**배포 시 주의(Leader 확인 사항)** — node-local 미러(`~/.node-local/voicevault/`)의 `src/`는
아직 **옛 폴백(`glm-4.7-flash`)을 담고 있습니다.** 지금은 `.env`에 명시값이 있어 폴백이 안 쓰이므로
라이브 동작에 영향이 없지만, 이 4개 변경이 실제로 반영되려면 `npm run build`가 필요합니다
(Analyst §5가 "`.env`만 바꿀 거면 build 불필요, 주석까지 고칠 거면 build 필요"라고 적어둔 그 갈림길).

### Reviewer (REV-034, 2026-09-04)

> Developer의 3가지 요청(§llmBudget.ts 주석전용 여부 독립확인 · 폴백값 `.env` 일치 여부 ·
> 테스트 2곳 방치 판단) 전부 확인했다. 코드 수정 없음. `npm run build`·pm2 재기동·git 커밋
> 없음. `.env` 열람 없음(Leader 실측 신뢰). home-m4-api 호출 0회, 라이브 DB 접근 0회.

#### 1. `llmBudget.ts` 주석전용 — **독립 방법으로 재확인, 참이다**

Developer의 근거(`git diff -U0 | grep -v '^[+-] \*'` 공집합)는 **정확히 이 파일에서만** 안전하다
는 한계가 있다 — 이 파일의 모든 실제 코드가 파일 최상단 `/** … */` 블록 밖에 있고 블록 안에는
`* `로 시작하지 않는 줄이 없기 때문에 우연히 통과했을 뿐, 예를 들어 `//` 줄 끝 주석이나 블록
주석 시작/끝 줄(`/**`/`*/` 자체) 변경은 이 grep으로 못 잡는다. **그래서 독립적인 방법을 새로
썼다** — block/line 주석을 전부 제거하는 별도 파서(정규식이 아니라 상태기계)를 짜서
`git show HEAD:src/lib/ai/llmBudget.ts`(변경 전)와 워킹트리(변경 후)에 각각 돌리고, 공백만
다른 줄을 걸러낸 뒤 두 결과를 문자열째 비교했다:

```
EQUAL: true   ← 주석을 전부 벗겨낸 코드 본문이 변경 전후 완전히 동일
```

추가로 `git diff -- src/lib/ai/llmBudget.ts`를 직접 눈으로 대조했다. 두 hunk(19번째 줄 부근,
96번째 줄 부근) 전부 `/**`(1번째 줄)로 열려 `*/`(120번째 줄)로 닫히는 **파일 헤더 블록 주석
안**에서만 `+` 되어 있고, `export const`/`export function` 선언부·`resolveLlmTimeoutMs` 본문에는
`+`/`-`가 하나도 없다. `LLM_BASE_TIMEOUT_MS=90_000` · `LLM_MS_PER_1K_PROMPT_CHARS=16_500` ·
`NGINX_PROXY_READ_TIMEOUT_MS=600_000` · `LLM_MAX_TIMEOUT_MS=NGINX_PROXY_READ_TIMEOUT_MS-30_000`
(=570_000) · `resolveLlmTimeoutMs`의 `min(천장, 바닥+ceil(c/1000)×기울기)` 로직 전부 원본과
바이트 단위로 동일. **판정: 참. 상수·공식 무변경 확정.**

#### 2. 폴백 변경의 파급 — 호출 경로 전수

`grep -rn readDefaultModel`(node_modules 제외) 결과 정의부(`llmClient.ts:134`) 외 호출부는
**`llmClient.ts:192` 단 하나**(`HomeM4ApiCaller` 생성자의 `defaultModel` 기본 파라미터).
그 생성자를 인자 없이 부르는 곳은 `getDefaultCaller()`(`:282`, `new HomeM4ApiCaller()`) 뿐이고,
`cachedCaller`로 프로세스 수명 동안 1회만 평가된다. `getDefaultCaller()`를 쓰는 것은
`chatCompletion()`·`chatMessages()` 두 export 뿐이며, 이 두 함수를 호출하는 실제 경로 5개
(분석·Ask·추천·마인드맵·공유포맷)가 전부 `opts?.model`을 넘기지 않는 것도 각 호출부에서
확인했다(넘겼다면 `readDefaultModel()`은 애초에 안 불림).

**즉 폴백은 정확히 "`.env`의 `AI_API_MODEL`이 비어 있을 때"에만 쓰인다** — Developer의 주장과
일치. `.env`에 값이 있는 지금은 어느 경로도 이 폴백 문자열을 실행하지 않는다(로그의
`model=qwen2.5:14b-instruct`는 `.env` 값이 찍힌 것이지 폴백이 찍힌 게 아니다 — 이 둘은
**문자열이 같아서 로그만으로는 구분 불가능**하다는 점이 §4의 위험과 직결된다).

#### 3. 예산 공식이 새 모델에 여전히 타당한가 — **판정: 타당(안전여유), 이번 라운드 변경 불필요**

`resolveLlmTimeoutMs(20433)` = `90,000 + 21×16,500` = 436,500ms. qwen 실측 136.1초 대비
**3.2배 여유**. 이것이 위험인지 안전여유인지는 "예산 초과가 무엇을 대가로 치르는가"로 갈린다 —
`llmBudget.ts` 헤더(§천장 절) 자체가 "시간 초과는 `runJsonAnalysis` 재시도를 안 타고 그대로
전파"라고 명시하므로, 예산이 넉넉해서 생기는 유일한 비용은 **실패 안내가 늦게 뜨는 것**이다.
분석 경로는 fire-and-forget(화면을 붙잡지 않음), 추천/마인드맵/공유포맷은 폴백이 있는 부가
기능이다. 즉 자원을 오래 붙잡는 것은 사실이나(§1-c에서 이미 "폭주한 호출 하나가 M4 chat 경로
전체를 막는다"는 관측이 있었다 — 다만 그건 glm의 무제한 thinking 때문이었고 qwen은 instruct라
같은 방식으로 폭주할 근거가 없다), 사용자 대면 리스크는 "느림"이지 "오답"이나 "먹통"이
아니다. 또한 이 3점은 모델마다 1점씩이라 헤더가 스스로 "이 3점으로 계수를 다시 쓰지 않는다"고
명시한 것도 4라운드에 걸쳐 정립된 절차(§변동폭 20건 수집 후 재산출)를 그대로 따른 것으로 타당
하다. **권고**: 이번 라운드에서 변경하지 말 것(지시대로). 다만 헤더가 이미 약속한 "새 모델
로그 20건 수집 후 재산출" 트리거를 Leader/Analyst가 다음 라운드 착수 조건으로 캘린더링해 둘
것 — 지금처럼 "안전 여유"로 남겨두는 근거 자체가 §변동폭의 미해결 가설(분산의 원인=thinking)
위에 서 있어서, thinking이 아니라 M4 부하가 원인이었다면 qwen도 같은 변동폭을 겪을 수 있다.

#### 4. 문서-실측 일치 — CLAUDE.md / .env.example

`grep -n "메인 LLM" CLAUDE.md` → 14번째 줄, task 인계가 명시한 위치와 일치. 서술
"`glm-4.7-flash`는 추론(thinking) 모델이라 570초 천장 안에 못 끝내 2026-09-04 교체(task-034)"는
`LLM_MAX_TIMEOUT_MS = NGINX_PROXY_READ_TIMEOUT_MS(600_000) - 30_000 = 570_000`(코드 상수,
§1에서 무변경 확인)과 일치. `llama3.3`(70.6B/42.5GB) M4 24GB 초과 서술은 Leader 실측을 그대로
인용 — Reviewer가 재실측할 수단은 없으나(홈서버 비접근) 코드·문서 내적 모순은 없다.

`.env.example:40-42`의 새 주석 "비워두면 llmClient.ts의 기본값(동일)이 쓰인다"는 §2에서 확인한
호출 경로와 정확히 일치하는 서술이다(폴백 문자열이 정말 이 값과 같다 — 아래 §5).

**폴백 문자열 = `.env` 값 일치 여부**: `.env`는 열람 금지 지시를 지켰다. 대신 `.env.example`의
`AI_API_MODEL=qwen2.5:14b-instruct`와 `llmClient.ts:135`의 폴백 리터럴
`'qwen2.5:14b-instruct'`를 직접 문자 단위로 대조했다 — **20자, 완전 일치**(`q-w-e-n-2-.-5-:-1-4
-b-'-'-i-n-s-t-r-u-c-t`, 콜론·마침표·하이픈 위치 전부 동일). Leader가 실측했다는 ".env 값과 코드
폴백 완전 일치(20자)"와 이 대조 결과가 부합한다. **판정: 일치.**

#### 5. 테스트 공백 — **판정: HIGH. QA 신규 테스트 1건 이상 필요**

`llmClient.test.ts` 전체를 읽었다. 모든 테스트가 로컬 헬퍼 `caller()`(:74-76)를 쓰는데, 이
헬퍼는 `new HomeM4ApiCaller(origin, 'key-1', 'glm-4.7-flash', 0.3)`로 **생성자 3번째 인자를
명시적으로 넘긴다** — `readDefaultModel()`을 아예 호출하지 않는 경로다. `:259`의 개별 테스트도
`'m'`을 직접 넘긴다. **`getDefaultCaller()`/`chatCompletion()`/`chatMessages()`를 부르는
테스트가 파일 전체에 0건**이므로, env 폴백 자체를 실행하는 테스트 경로가 없다는 Developer의
자기 신고는 맞다.

**왜 이게 MEDIUM이 아니라 HIGH인가**: 이번 라운드 전체의 발단이 정확히 이 값이었다(F1/F2,
27건 중 17건 시간초과의 근본 원인 = 잘못된 기본 모델 문자열). 지금은 값이 맞고 전 계층 테스트도
녹색이지만, **이 안전장치를 검증하는 테스트가 없다는 것은 "같은 사고가 재발해도 CI가 못
잡는다"는 뜻이다.** 미래에 누군가 리팩터링 중 `readDefaultModel()`의 리터럴을 실수로 되돌리거나
오타를 내도(`qwen2.5:14b-instruct` → `qwen-2.5:14b-instruct` 등), `jest`/`tsc`/`eslint` 셋 다
그린으로 남는다 — 발견 경로는 다시 이번과 같은 라이브 타임아웃 폭주뿐이다. `readDefaultModel`
위에 새로 붙은 "되돌리지 마라" 주석은 **사람이 읽을 때만** 작동하는 방어선이다.

**QA에게 넘길 지침**: `AI_API_MODEL` 환경변수를 비운 상태(`delete process.env.AI_API_MODEL` 또는
빈 문자열)에서 `HomeM4ApiCaller`를 **생성자 인자 없이** 생성(또는 `getDefaultCaller()` 경유)했을
때 실제로 전송되는 `model` 필드가 `'qwen2.5:14b-instruct'`인지 검증하는 단위 테스트를 최소
1건 추가할 것. `cachedCaller` 모듈 캐싱 때문에 `jest.resetModules()` + 동적 `require`/`import()`
패턴이 필요할 가능성이 높다(기존 파일의 다른 캐싱 회피 테스트가 없으므로 새 패턴 도입 시
`llmClient.ts` 자체를 고치지 않는 선에서 처리할 것 — QA는 코드 수정 권한이 없으므로 안 되면
Developer에게 넘길 것).

#### 6. 범위 확인 — **위반 없음**

`git status --porcelain` = 정확히 5개 파일(`.env.example`, `CLAUDE.md`, 이 task 파일,
`llmBudget.ts`, `llmClient.ts`). `git diff --cached --stat` = 공백(별도로 숨겨진 스테이징 없음).
`.env`는 `.gitignore:35`(`.env*`)에 걸려 애초에 git이 추적하지 않고, `git log --all -- .env` =
0건 — 커밋 이력에 존재한 적 없음(직접 열람 없이도 "건드리지 않았다"를 git으로 확인 가능).
`src/lib/ask/askRunner.ts`·`orphanCleanup.ts`는 `git diff --stat -- src/lib/ask/`가 공백 —
파일은 존재하지만(다른 세션 소유, task-032) 이번 diff에 없음. home-m4-api는애초에 이 저장소
밖이라 diff 대상이 될 수 없음(별도 프로젝트). 프롬프트 절단 상수(`TRANSCRIPT_CHAR_BUDGET` 등
`promptBuilder.ts`)도 diff 목록에 없음. **지시 범위를 벗어난 변경 없음.**

#### 7. 검증 명령 — 독립 재실행 결과

```
$ node ./node_modules/jest/bin/jest.js
Test Suites: 119 passed, 119 total
Tests:       1 skipped, 1478 passed, 1479 total   ← 기준선과 동일

$ node ./node_modules/typescript/bin/tsc --noEmit
(출력 없음, exit 0)

$ node ./node_modules/eslint/bin/eslint.js src/lib/ai/llmClient.ts src/lib/ai/llmBudget.ts
(출력 없음)
```

**eslint 반증(Developer와 별개로 독립 수행)**: `src/lib/ai/__eslint_canary_dev034.ts`에
미사용 변수 + `any`를 심어 실제로 `2 problems (1 error, 1 warning)`가 출력되는 것을 직접
확인한 뒤 즉시 삭제(`git status --porcelain`으로 잔존 0건 확인). **"무출력=클린"이 이 실행
환경에서 실제로 성립함을 종료코드가 아니라 출력 내용으로 재확인했다.**

#### 8. 특화 감사 영역(OAuth/scope/결제/ShareLink/이메일) — 해당 없음

`reviewer.md`의 VoiceVault 특화 6개 항목은 이번 diff(모델 폴백 문자열 1개 + 주석 3파일)와
무관하다 — 변경 파일 목록(§6)에 인증·과금·공유·메일 관련 파일이 전혀 없다. 이번 라운드는
그 영역에 대한 감사를 수행하지 않았으며(할 필요가 없었으며), 수행하지 않았다는 사실을 명시적으로
기록한다.

#### 판정

**Critical 0 · High 1 · Medium 0 · Low 2 → PASS** (기준: Critical 0 + High ≤1).

QA로 넘기는 `high_risk_areas`:
1. **`readDefaultModel()` env 폴백 무테스트**(HIGH, §5) — 신규 단위테스트 1건 이상 QA/Developer 협업 필요.
2. **4개 미실측 LLM 경로**(추천/마인드맵/공유포맷/Ask) — 분석 경로만 qwen 실측 완료, 나머지는
   Developer 인계 블록 §검증방법 3번이 이미 지정한 대로 QA가 각 1회 이상 실행 확인할 것.
   **Ask는 task-032의 `prisma db push` 배포 전까지 검증 보류**(F2 절 참조, 지금 시도하면 500).
3. **`llmClient.test.ts:75,259`의 `'glm-4.7-flash'` 리터럴** — 기능상 무해(모델 무관 테스트,
   env 폴백과 별개 경로)하지만 향후 오독 가능성. QA 판단: 주석 보강만으로 충분한지, 아니면
   테스트명에 "constructor override, not default"를 명시할지 결정할 것(코드 수정 필요 시
   Developer 이관).
4. **예산 여유 3.2배**(§3) — 이번 라운드 조치 불필요, 다만 `llmBudget.ts` 헤더가 스스로 예고한
   "새 모델 로그 20건 수집 후 재산출"을 Leader가 다음 라운드 트리거로 기억해 둘 것.

### QA (2026-09-04)

#### 신규 테스트 케이스 — 7건 추가

`src/lib/ai/__tests__/llmClient.test.ts`에 새로운 describe 블록 **`readDefaultModel() — AI_API_MODEL 환경변수 폴백`** 추가. 총 7개 테스트:

| # | 테스트 이름 | 검증 대상 |
|---|-----------|---------|
| 1 | `AI_API_MODEL이 비어 있을 때 qwen2.5:14b-instruct로 폴백한다` | 환경변수 미설정 시 기본값 사용 |
| 2 | `AI_API_MODEL이 설정되어 있으면 그 값이 쓰인다` | 환경변수 설정값 우선 적용 |
| 3 | `AI_API_MODEL이 공백만 있으면 qwen2.5:14b-instruct로 폴백한다` | 공백 문자열(falsy) 처리 |
| 4 | `AI_API_MODEL이 빈 문자열이면 qwen2.5:14b-instruct로 폴백한다` | 빈 문자열(falsy) 처리 |
| 5 | `AI_API_MODEL이 undefined/null이 아닌 경우 trim()한 후 쓰인다` | 선행/후행 공백 제거 |
| 6 | `polyfill: 환경변수 폴백이 실제로 \|\| 연산자로 작동한다 (falsy 체크)` | `?.trim() \|\| 'qwen...'` 논리 검증 |
| 7 | `여러 모델값이 모두 정확하게 이월된다 (llama3.1 폴백 후보)` | 임의 모델명 전달 테스트 |

**핵심 구현 상세**:
- `jest.resetModules()` + 동적 `import()`로 `cachedCaller` 모듈 캐시 우회
- `beforeEach/afterEach`에서 `process.env.AI_API_MODEL` 원본값 저장/복원하여 테스트 격리
- 각 테스트마다 모듈 reload 후 인스턴스 생성해 `readDefaultModel()` 폴백 동작 검증
- 실제 HTTP 요청 본문의 `model` 필드가 기대값과 일치하는지 확인

#### 뮤테이션 검증 결과

**음성 지표 1: 폴백 문자열 변경 (PRIMARY MUTATION)**

폴백 값을 `qwen2.5:14b-instruct` → `glm-4.7-flash`로 의도적으로 변경:

```typescript
// 변경 전 (원본)
return process.env.AI_API_MODEL?.trim() || 'qwen2.5:14b-instruct'

// 변경 후 (뮤테이션)
return process.env.AI_API_MODEL?.trim() || 'glm-4.7-flash'
```

**테스트 결과 — 즉시 RED (4/7 실패)**:
1. ✅ **테스트 1 RED** — `AI_API_MODEL이 비어 있을 때...` | expected `qwen2.5:14b-instruct`, received `glm-4.7-flash`
2. ✅ **테스트 2 PASS** — `AI_API_MODEL이 설정되어 있으면...` (env 설정값 사용, 폴백 무관)
3. ✅ **테스트 3 RED** — `AI_API_MODEL이 공백만 있으면...` | expected `qwen2.5:14b-instruct`, received `glm-4.7-flash`
4. ✅ **테스트 4 RED** — `AI_API_MODEL이 빈 문자열이면...` | expected `qwen2.5:14b-instruct`, received `glm-4.7-flash`
5. ✅ **테스트 5 PASS** — `...undefined/null이 아닌 경우 trim()한...` (env 설정값 사용)
6. ✅ **테스트 6 RED** — `polyfill: 환경변수 폴백이 실제로 || 연산자로...` | expected `qwen2.5:14b-instruct`, received `glm-4.7-flash`
7. ✅ **테스트 7 PASS** — `...여러 모델값이 모두 정확하게...` (env 설정값 사용)

**MD5 증명**:
```
98f4b0099f8dc5456d8b2ee75583f8b5  src/lib/ai/llmClient.ts (원본)
```
뮤테이션 후 의도적으로 변경, 테스트 실패 관찰, 원본으로 복원 후 재확인:
```
98f4b0099f8dc5456d8b2ee75583f8b5  src/lib/ai/llmClient.ts (복원)
```
**MD5 일치 확인됨 — 복원이 정확함.**

**음성 대조군 1: 무관 코드 변경 (NEGATIVE CONTROL)**

온도 기본값을 `0.3` → `0.5`로 변경 (모델 폴백과 무관):

```typescript
// 변경 전
return Number.isFinite(n) ? n : 0.3

// 변경 후 (대조군)
return Number.isFinite(n) ? n : 0.5
```

**테스트 결과 — 전 테스트 PASS (false-positive 없음)**:
- 7/7 전원 통과 ✓
- 테스트가 `model` 필드만 검증하므로 `temperature` 변경은 영향 없음 ✓
- 정상: 대조군 코드는 탐지 대상이 아니므로 테스트가 통과함

#### 검증 명령 3종 — 실제 출력

```bash
$ node ./node_modules/jest/bin/jest.js
Test Suites: 119 passed, 119 total
Tests:       1 skipped, 1485 passed, 1486 total
Time:        3.314 s

$ node ./node_modules/typescript/bin/tsc --noEmit
(출력 없음, exit 0)

$ node ./node_modules/eslint/bin/eslint.js src/lib/ai/__tests__/llmClient.test.ts
(출력 없음)
```

**기준선 대비**:
- 기준선: 119 suites / 1478 tests + 1 skipped = 1479 total
- 현재: 119 suites / 1485 tests + 1 skipped = **+7 tests 증가** (신규 7건)
- 기존 1478건 중 감소 0건 (모두 유지)

#### 커버리지 평가

**고정 항목**:
- ✅ `AI_API_MODEL` 환경변수 미설정 → `qwen2.5:14b-instruct` 폴백
- ✅ `AI_API_MODEL` 설정 시 우선 사용
- ✅ 공백/빈 문자열 등 falsy 값 폴백 동작
- ✅ `?.trim()` 구현이 선행/후행 공백 제거
- ✅ `||` 연산자 동작

**자기 단언의 한계 — 이 테스트가 잡지 못하는 것**:

1. **런타임 오타 — "오타는 빨간 글자로 나온다" 거짓**: 예를 들어
   ```typescript
   return process.env.AI_API_MODEL?.trim() || 'qwen2.5:14-b-instruct'  // 콜론→하이픈 오타
   ```
   이 경우 `jest`/`tsc`/`eslint` 셋 다 통과하고, 테스트도 "모델 이름이 다르다"로 RED가 되지만,
   **테스트 코드 내 같은 문자를 기대값으로 쓰면** 통과한다:
   ```typescript
   expect(sent.model).toBe('qwen2.5:14-b-instruct')  // 오타가 코드와 테스트에 둘다 있으면 통과
   ```
   **대책**: 이건 코드 리뷰 영역이다. 이 테스트는 리터럴이 코드에 있는 것만 검증하고,
   그 리터럴이 정확한지까지는 검증할 수 없다.

2. **모듈 캐싱 우회 미완성**: `jest.resetModules()` + 동적 `import()`는 대부분 캐싱을 푸는데,
   만약 다른 곳에서 모듈-레벨 상태를 가진다면 테스트가 격리 실패할 수 있다. 현재는 
   `src/lib/ai/llmClient.ts` 내 `cachedCaller` 하나만 있어 안전하지만, 향후 다른 
   모듈-레벨 싱글톤이 추가되면 재검토 필요.

3. **home-m4-api 동작**: 테스트는 모델 필드를 **요청에 담는다**는 것만 검증하고, 실제로 
   home-m4-api가 그 필드를 읽는지, 올바르게 해석하는지는 검증하지 않는다. 
   (이건 통합 테스트/e2e 영역)

4. **다른 LLM 경로**: 분석 경로만 뮤테이션 테스트했고, 추천/마인드맵/Ask/공유포맷 경로는
   실측 검증 대상이다(Reviewer HIGH 항목 2번 참조).

#### 판정

**QA 측면의 테스트 신뢰도**: ✅ **PASS**

- 뮤테이션: 폴백 문자열 변경 시 4개 테스트가 정확히 RED
- 대조군: 무관 코드 변경 시 false-positive 없음
- 커버리지: `?.trim() || fallback` 로직의 모든 분기 검증
- 주의: 오타 감지는 코드 리뷰 영역이고, 실행-레벨 테스트는 여기까지

**실행 검증 3종 기준선 충족**:
- ✅ jest: **119/119** suites, **1485/1485** tests (기준선 1478 + 7 신규)
- ✅ tsc: **0 errors** (무출력)
- ✅ eslint: **0 issues** (무출력)

**최종 판정**: **PASS** — `readDefaultModel()` 환경변수 폴백이 제대로 작동하고, 이를 검증하는 
테스트가 변경을 즉시 탐지한다.

---

## 최종 요약 (Leader, 2026-09-04)

**결론: 실기기 검증에서 나온 실패 4건을 전부 규명했고, 진짜 결함 2건은 원인이 하나였다 — LLM 모델.
고쳐서 배포·검증까지 마쳤다.** 배포 후 앱 200, 녹음 4건 무결, jest **119스위트 1485통과**.

### 무엇이 문제였나 — 원인은 하나였다

분석 실패와 Ask 멈춤은 서로 다른 증상이었지만 뿌리가 같았다. `glm-4.7-flash`(29.9B)는 **추론(thinking)
모델**이라 답 본문을 내기 전에 사고 과정을 무제한으로 먼저 생성한다. 실패한 그 분석을 **900초를 줘도
끝내지 못했는데 앱 천장은 570초** — 예산을 어떻게 조정해도 성립하지 않는 조합이었다.

라이브 로그 1시간 50분 창에서 **LLM 호출 27건 중 17건(63%) 시간초과**, `recommend-template`은
**14건 중 13건 실패**. 즉 **사용자는 AI 템플릿 추천을 한 번도 받아본 적이 없었다.**

### 왜 모델 교체 외에 길이 없었나 (Analyst 실측 12회)

| 축 | 판정 | 근거 |
|---|---|---|
| B. thinking 억제 | **실행 불가** | `ollama_client.py:145-150`이 요청 본문을 `{model,messages,stream,options}`로 하드코딩 → Ollama 최상위 `think`를 얹을 통로가 없다. `/nothink`·`options.think:false` 모두 무시됨(실측). `num_predict` 상한은 **300토큰 전부가 thinking으로 나가고 `content`가 빈 문자열** — 타임아웃을 `empty content` 실패로 **옮길 뿐**이다 |
| C. 프롬프트 크기 | **원인 아님** | 24k 절단 미발동(전사 18,390자)이고 **`promptChars=337`짜리 Ask도 106.5초를 초과**했다 |
| A. 모델 | **이것 하나** | qwen2.5:14b-instruct 136.1초·ajv 통과·품질 합격 / glm 900초 미완 / llama3.1:8b 53.4초지만 **품질 미달**(`엉덩이`·`무릎`을 핵심개념으로) / llama3.3 42.5GB로 M4 24GB 초과 |

부수 이득: StockInvest·TradingInvest가 이미 qwen을 쓴다. glm 19GB + qwen 9GB = 28GB > M4 24GB라
**서로 축출하고 있었다.** 교체가 세 프로젝트를 하나의 상주 모델로 정렬한다.

### Leader e2e 검증 — 앱 실제 코드 경로

curl이 아니라 `promptBuilder → llmClient → extractJson → ajv`를 그대로 태웠다(DB 쓰기 0).

```
프롬프트: 20433자   예산: 437초   ← 라이브 실패 기록과 동일
[성공] 134.3초 — 예산의 31%
  스키마 통과. 키 6개: summary, keyConcepts, outline, examples, reviewQuestions, references
```
한국어 품질도 실용 수준 — `싱글셋`·`50도 50`·`앵클락` 등 실제 주짓수 용어를 정확히 추출했다.

### 검증 순환

Analyst(실측 12회) → Leader 적용·e2e 검증 → Developer(정합성) → **Reviewer REV-034 PASS**
(Critical 0 / High 1 / Low 2) → **QA PASS**(테스트 +7, 뮤테이션 4/7 RED + 음성 대조군 7/7 PASS)
→ Leader 재확인·빌드·재기동.

**HIGH 1건은 코드 결함이 아니라 테스트 공백**이었다 — `readDefaultModel()`의 env 폴백을 검증하는
테스트가 0건이었다. **이번 사고의 근본 원인이 정확히 그 리터럴 하나**였는데 CI가 못 잡는 상태였다.
QA가 모듈 캐싱(`cachedCaller`)을 `jest.resetModules()` + 동적 `import()`로 우회해 실제로 검증되게
만들었고, 폴백을 일부러 glm으로 되돌려 4건이 RED가 되는 것과, 무관한 값(온도)을 바꿨을 때
7/7 통과하는 것을 함께 확인했다.

### 오탐 2건 — 앱이 아니라 점검표가 틀렸다

`share-modal`·`share-dark`는 앱 결함이 아니다. `/shared/deadbeef` → **비로그인 200**
(`middleware.ts:13-14`), `/recordings` → 307 `/login`. **Leader 점검표의 결함 2가지**였다:
(1) 구간 8을 "전부 시크릿 탭"으로 읽히게 썼는데 `share-modal`은 로그인이 필요하다,
(2) 공유 버튼 위치를 "녹음 상세"라고 적었으나 실제로는 **분석 결과 안**(`AnalysisResultPanel.tsx`).
게다가 사용자의 분석이 F1으로 실패해 **공유할 대상 자체가 없었다.** 점검표를 고쳐 재발행했다.

### 이 라운드에서 배운 것 (반복하지 않기 위해)

1. **재현은 앱이 실제로 보내는 형태와 동일해야 한다.** Leader가 `/v1/chat`을 **system 메시지 없이**
   불러 251.9초를 재고 "M4가 느리다 + 다른 프로젝트 프롬프트가 주입된다"고 판단했다. 틀렸다 —
   `inject_system_prompt()`는 선두 system이 없을 때만 동작하고 VoiceVault는 항상 보낸다.
   **하마터면 다른 프로젝트를 고칠 뻔했다.**
2. **세션이 둘 이상 동시에 돌면 관찰이 금방 낡는다.** Analyst가 보고한 배포 블로커
   (`QaMessage` 컬럼 부재)는 확인 시점에 이미 해소돼 있었다. **인계받은 블로커는 조치 전에 재실측.**
3. **task 번호도 충돌한다.** 이 세션과 다른 세션이 `task-030`·`031`을 각자 썼다(이 세션 것을
   033·034로 재번호). **새 번호를 잡기 전에 `ls agent-vault/10-Flow/tasks/`로 최대 번호 확인.**
4. **`eslint`는 종료 코드로 판정하면 안 된다** — warning은 exit 0이다. 출력을 봐야 한다.

### 남긴 것

- **2차 실기기 순회 대기**: 분석·Ask·인용 chip·공유 2건·드롭다운 → [[task-033-b1-device-verification]]
- **C-5 예산 재산출**(칸반 C군): 공식이 glm 시절 값이라 지금 3.2배 여유. Reviewer 판정은 **안전 여유**
  (초과의 유일한 대가가 "실패 안내가 늦게 뜨는 것", 분석은 fire-and-forget) →
  **착수 조건은 새 모델 로그 20건 수집**
- **C-1(24k 절단)은 닫았다** — 타임아웃과 무관함이 증명됐다. 다만 **43분 이상 녹음이 생기면**
  앞부분 반영 여부를 눈으로 확인할 것
- **미실측 LLM 경로 4개**(추천·마인드맵·공유포맷·Ask): 교체 후 각 1회 실측이 남았다
- QA 자기 한계 인정: **코드와 테스트에 같은 오타가 있으면 통과한다.** 코드 리뷰로만 막힌다
