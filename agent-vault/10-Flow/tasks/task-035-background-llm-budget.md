---
type: task
id: task-035
title: 백그라운드 LLM 경로의 예산에 큐 대기 시간을 포함
status: done
created: 2026-09-05
tags: [type/task, domain/ai, domain/ask, domain/billing]
aliases: [백그라운드 예산, 큐 대기 상한]
---

# task-035 — 백그라운드 경로 예산에 큐 대기 반영

## 0. 사용자 보고와 원인 (Leader 실측)

Ask 질문이 `"응답 생성이 시간 상한(123초)을 넘겨 중단됐습니다"`로 실패.
**고장이 아니라 큐 대기였다.** 로그에서 시각을 역산한 결과:

| 시각 | 사건 |
|---|---|
| 14:49:41 | promptChars=20,837 작업 시작 |
| 14:50:23 | Ask 요청 시작 → **그 뒤에서 대기** |
| 14:52:26 | Ask가 123초 상한에 걸려 포기 |
| **14:52:28** | 앞 작업 완료 — **포기 2초 뒤** |

교차 증거: 같은 2,365자 요청이 한산할 때 **14.8초**, 혼잡할 때 **82.4초**(5.5배).

Leader 동시성 실측(3건 동시): 3.5초 / 10.1초 / 14.7초 — **완전 직렬**.
`OLLAMA_NUM_PARALLEL` 미설정. M4는 24GB·12코어 한 대이고 **다른 5개 프로젝트가 공유**한다.

## 1. 무엇이 문제인가

`resolveLlmTimeoutMs`는 **생성 시간만** 모델링한다(`llmBudget.ts` 헤더의 회귀).
**큐 대기 시간이 예산에 없다.** 동기 경로에서는 그게 옳았다 — nginx 600초가 진짜 상한이라
그 안에 못 끝내면 어차피 504다. 하지만 **백그라운드 경로는 nginx 요청을 붙잡고 있지 않다.**

`llmBudget.ts` 헤더가 이미 이 처방을 예고해 두었다:
> "이건 값이 아니라 **구조**의 문제이고 남은 처방은 하나다:
>  **분석을 fire-and-forget + 폴링으로 돌려 nginx 600초에서 떼어내는 것.** 별도 라운드다."

분석은 이미 fire-and-forget이고 Ask도 [[task-032-ask-background]]에서 그렇게 됐다.
**즉 그 "별도 라운드"의 전제가 이미 충족됐고, 남은 것은 천장을 실제로 떼어내는 일이다.**

## 2. 구현 (`src/lib/ai/llmBudget.ts`)

```
/** 백그라운드 요청이 "내 앞의 한 건"을 기다릴 수 있는 최대 시간.
 *  발명값이 아니라 유도값 — 모든 호출자가 자기 예산에서 스스로 중단하고,
 *  어떤 예산도 LLM_MAX_TIMEOUT_MS를 넘지 않는다. */
LLM_QUEUE_ALLOWANCE_MS = LLM_MAX_TIMEOUT_MS

/** 백그라운드 천장. 동기 경로와 달리 nginx 요청을 붙잡지 않아 600초 벽이 적용되지 않는다. */
LLM_BACKGROUND_MAX_TIMEOUT_MS = LLM_MAX_TIMEOUT_MS + LLM_QUEUE_ALLOWANCE_MS

resolveBackgroundLlmTimeoutMs(promptChars) =
  min(LLM_BACKGROUND_MAX_TIMEOUT_MS, resolveLlmTimeoutMs(promptChars) + LLM_QUEUE_ALLOWANCE_MS)
```

적용 대상은 **진짜 백그라운드인 두 경로뿐**:
- `src/lib/ask/askRunner.ts` — `chatMessages(messages, { temperature: 0.2, timeoutMs: ... })`
- `src/lib/recordings/analysisRunner.ts` — `runJsonAnalysis(...)` 경유
  (`runJsonAnalysis`가 per-call 상한을 못 받으면 **받도록 넓히되, 미지정 시 기존 동작 불변**)

## 3. ★ 반드시 함께 고쳐야 하는 결합 상수 — 안 고치면 정상 작업을 죽인다

두 상수가 **`LLM_MAX_TIMEOUT_MS`에서 유도**되고 있다. 예산만 올리면 **아직 살아서 돌고 있는
작업을 고아로 오판해 마감·환불**하고, 그 사이 사용자는 새 질문을 보낼 수 있어 같은 스레드에
작업이 둘 생긴다.

| 상수 | 현재 | 바꿀 값 |
|---|---|---|
| `ASK_STALL_MS` (`lib/ask/orphanCleanup.ts:56`) | `KB_DEFAULT_TIMEOUT_MS + LLM_MAX_TIMEOUT_MS + 60_000` | `LLM_MAX_TIMEOUT_MS` → **`LLM_BACKGROUND_MAX_TIMEOUT_MS`** |
| `ANALYSIS_STALL_MS` (`lib/recordings/progressStages.ts:61`) | `2 × LLM_MAX_TIMEOUT_MS + 60_000` | 같은 자리를 **`LLM_BACKGROUND_MAX_TIMEOUT_MS`** 로 |

`ASK_STALL_MIN` 등 사용자 문구는 이미 상수에서 파생되므로 자동으로 따라온다(확인만 할 것).

**`ANALYSIS_SLOW_NOTICE_MS`는 그대로 둔다.** 이건 죽이는 임계가 아니라 "평소보다 오래
걸린다"는 **알림**이고, 그 판단 기준은 생성 시간이지 큐 대기가 아니다. 올리면 유용한 피드백만
늦어진다. **왜 두 상수가 이제 서로 다른 기준에서 유도되는지 주석으로 남길 것.**

## 4. 손대지 말 것

- **회귀 계수**(`LLM_BASE_TIMEOUT_MS`, `LLM_MS_PER_1K_PROMPT_CHARS`) — 헤더가 두 번의 사고를
  근거로 "실측 몇 점으로 회귀를 갈아엎지 말라"고 명시한다. 이번 변경은 **계수가 아니라
  큐 대기 항을 더하는 것**이다.
- **`LLM_MAX_TIMEOUT_MS` 자체** — 동기 경로가 이 값에 의존한다.
- **동기 경로**(마인드맵·템플릿 추천·공유) — nginx 600초에 올바르게 묶여 있다. 여기서 상한을
  올리면 사용자가 우리 안내 대신 **nginx 504**를 본다.

## 5. 사용자 문구

`LlmTimeoutError`의 `timeoutSec`가 그대로 노출되면 `"상한(693초)"`처럼 읽기 어려워진다.
**120초 이상이면 분 단위로 표기**하도록 다듬을 것(예: `"상한(11분)"`). 문구 형식만 바꾸고
사유·구조는 건드리지 않는다.

## 6. 검증 요구

- **회귀 방지 가드 테스트(QA)**: 앞으로 누가 한쪽만 올려도 깨지도록
  `ASK_STALL_MS > LLM_BACKGROUND_MAX_TIMEOUT_MS`,
  `ANALYSIS_STALL_MS > 2 × LLM_BACKGROUND_MAX_TIMEOUT_MS` 를 **테스트로 고정**한다.
  이번 라운드의 진짜 산출물은 값이 아니라 이 가드다.
- 동기 경로의 예산이 **변하지 않았음**을 테스트로 확인(`resolveLlmTimeoutMs` 불변).
- `npm run build` 필수. 현재 기준 **119스위트 1478통과**.

## 7. 이번 범위 밖 (사용자가 별도 설계 요청)

큐 가시화·대기 순번 안내·우선순위(대화형 > 배치)는 **사용자 요건을 받아 다시 설계**한다.
`OLLAMA_NUM_PARALLEL`은 공유 서버 설정이라 승인 없이 건드리지 않는다 —
그리고 **총 처리량을 늘리지 못한다**(같은 CPU를 쪼개 쓰는 공정성 개선일 뿐).

## 8. 결과 (배포 `d8fb3fb`)

### 값
| 상수 | 이전 | 이후 |
|---|---|---|
| `LLM_BACKGROUND_MAX_TIMEOUT_MS` | — | **1,140초(19분)** |
| Ask 예산(1,569자 기준) | 123초 | **693초(12분)** |
| `ASK_STALL_MS` | 11분 | **20.5분** |
| `ANALYSIS_STALL_MS` | 20분 | **39분** |
| `ANALYSIS_SLOW_NOTICE_MS` | 10분 | **10분(유지)** |
| 동기 경로 예산 | — | **불변**(회귀 계수·`LLM_MAX_TIMEOUT_MS` 미변경) |

사용자 문구는 상수에서 파생되므로 자동 추종(`ASK_STALL_MIN`=21분, `ANALYSIS_STALL_MIN`=39분).

### ★ 라이브 실측 — **Ask가 배포 이래 처음으로 답변을 완성했다**
```
POST → HTTP 202 (1.1초)
17초 후 → DONE
"주짓수 수업에서 교사는 학습자에게 특정 동작을 반복 연습하라고 지시했습니다.[출처1] …"
인용 3건
```
§8(task-032)에 기록한 "ASSISTANT DONE 0건"이 이 라운드로 닫혔다.

### 검증
QA 신규 4스위트 19테스트. **이번 라운드의 산출물은 값이 아니라 결합을 고정하는 가드다.**
변이 2건 FAIL 확인 후 원복:
1. 임계만 옛 유도(`LLM_MAX_TIMEOUT_MS`)로 되돌림 → `Expected: > 2280000 / Received: 1200000`
2. 러너의 예산 배선 제거 → 새 가드 5건 FAIL. **같은 변이에서 기존 `failureSurface` 가드는
   8/8 통과** — Developer가 지적한 사각지대가 실증됐고 새 가드가 그것을 메운다.

jest **123스위트 1504통과**.

### 이 라운드에서 드러난 기존 결함 2건 (Developer/QA가 고침)
- `recordings/__tests__/orphanCleanup.test.ts`가 **임계를 로컬에 복제**(`const ANALYSIS_STALL_MS
  = 20*60*1000`)하고 있어, 실제 임계가 바뀌어도 자기 복제본과만 비교해 **가드 구실을 못 하고
  있었다.** 실제 import로 교체.
- `failureSurface.test.ts`의 `not.toContain('초를 넘겨')`는 원문이 `상한(N초)을 넘겨` 형태라
  **그 부분열이 애초에 등장한 적이 없는 vacuous 단언**이었다. 실제 지문으로 교체.

## 9. 남은 것 — 사용자 요건 대기

큐 가시화·대기 순번 안내·우선순위(대화형 > 배치)는 사용자가 **요건을 정한 뒤 다시 설계**하기로
했다. 이번 변경은 "2초 차이로 실패"를 없앨 뿐 **처리량을 늘리지 않는다** —
M4 한 대에 모델 하나, 요청은 직렬이고 5개 프로젝트가 공유한다는 사실은 그대로다.
