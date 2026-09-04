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
# task-031 B-1 실패 4건 원인 규명·수정

> [[task-030-b1-device-verification]] 순회 결과: **28항목 중 통과 20 · 실패 4 · 해당없음 4.**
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
