---
type: task
id: task-032
title: Ask Q&A 응답을 백그라운드 처리로 전환
status: in-progress
created: 2026-09-04
tags: [type/task, domain/ask, domain/billing]
aliases: [Ask 백그라운드]
---

# task-032 — Ask 응답 백그라운드 처리

## 0. 사용자 요청
"Ask메뉴의 질문에 대해서 응답처리를 백그라운드처리로 변경해줘."

## 1. 현재 (동기)

`POST /api/ask/threads/[threadId]/messages`가 요청 안에서 **kbSearch → LLM → 저장**을
전부 기다린다. 화면은 `loading` 동안 "응답 생성 중…"으로 묶여 있고, **탭을 닫거나
새로고침하면 답변을 잃는다.** LLM 관측 최대 80.8초(task-021)라 체감이 나쁘다.

## 2. 따라야 할 기존 관례 — **분석(Analysis) 경로**

이 앱엔 이미 확립된 백그라운드 관례가 있다. **새로 발명하지 말고 그대로 따른다.**

| 단계 | 분석 경로 | Ask에 대응 |
|---|---|---|
| 진입 | `POST .../analyze` | `POST .../messages` |
| 상태 행 | `Analysis.status='RUNNING'` 생성 | `QaMessage(ASSISTANT).status='RUNNING'` 생성 |
| 즉시 반환 | 생성 직후 응답 | 동일 |
| 실행 | `void runAnalysisJob(...).catch(backstop)` | `void runAskJob(...).catch(backstop)` |
| 실패 처리 | 러너가 스스로 환불 + FAILED 기록 | 동일 |
| 재기동 고아 | `orphanCleanup.ts`(task-025) | **반드시 대응** |

## 3. 스키마 (`prisma/schema.prisma`)

`QaMessage`에 두 필드 추가:
```
/// PENDING | RUNNING | DONE | FAILED. USER 메시지는 항상 DONE.
status       String  @default("DONE")
errorMessage String? @db.Text
```
**기본값을 `DONE`으로 두는 이유**: 기존 행이 백필 없이 그대로 유효해진다
(`Analysis.transcriptVersion Int?`가 쓴 것과 같은 수법). **백필 마이그레이션 금지.**

이 프로젝트는 `prisma/migrations`가 없고 `db push`로 반영한다. 두 필드 모두 가산적이라
데이터 손실이 없다. **`db push` 실행은 Leader가 한다 — Developer는 스키마 파일만 고친다.**

## 4. ★ 반드시 고쳐야 할 것 — 환불 상관키

현재 `messages/route.ts`의 LLM 실패 환불은 **상관키 없는** `refundReasonPlain('LLM_FAILED')`을
쓰고, 주석이 그 근거를 이렇게 적어두고 있다:

> "이 경로는 요청 안에서 **동기 실행**되므로 '차감됐는데 아무도 마감해 주지 않는 고아'가
> 생기지 않는다 — 사후 정리 대상이 아니라 붙일 상관키도 필요 없다"

**이번 변경이 그 전제를 무효화한다.** 백그라운드가 되는 순간 재기동으로 고아가 생기고,
사후 정리와 러너가 **같은 차감을 두 번 환불**할 수 있다. 반드시:
- `refundReasonFor('LLM_FAILED', <assistantMessageId>)` 로 바꿀 것
  (`analysisRunner.ts:119`가 `analysisId`로 하는 것과 동일)
- **위 주석을 지우고 새 근거로 교체할 것.** 틀린 주석을 남기는 것이 더 나쁘다.

## 5. 구현 요구

### A. POST 라우트
1. 기존 검증·`checkAndCharge`·scope 해석은 **그대로**.
2. **동시성 가드**: 이 스레드에 `status='RUNNING'`인 ASSISTANT 메시지가 이미 있으면
   **409**로 거부(분석의 RUNNING 가드와 동일 사상). 없으면 이중 차감·답변 교차가 생긴다.
3. `$transaction`으로 USER 메시지 + **ASSISTANT 메시지(`status:'RUNNING'`, `content:''`)**
   + 스레드 `updatedAt` 갱신을 함께 기록.
4. 두 메시지를 담아 **즉시 반환**(상태코드는 Developer 판단 — 근거를 보고할 것).
5. `void runAskJob({...}).catch(backstop)` — `analyze/route.ts:194-205`의 형태와 주석 사상을
   그대로 따른다.

### B. 러너 `src/lib/ask/askRunner.ts` (신규)
- kbSearch 실패 → **출처 없음 폴백**(기존 장애격리 유지), LLM은 계속 시도
- 성공 → ASSISTANT 메시지를 `content`·`citations`·`status:'DONE'`으로 갱신
- LLM 실패 → §4 상관키로 환불 + `status:'FAILED'` + `errorMessage`
- **러너는 실패를 스스로 삼킨다**(호출부의 `.catch`는 마지막 backstop일 뿐)

### C. 고아 정리
재기동하면 RUNNING이 영원히 남는다(pm2 `instances: 1`, 인메모리 실행).
`src/lib/recordings/orphanCleanup.ts`(task-025)의 **3중 방어를 그대로 이식**:
CAS `updateMany({where:{id, status:'RUNNING'}})` → 상관키 `findFirst` 중복 확인 →
**하나의 트랜잭션**. 정리 트리거는 **스레드 GET에서 lazy sweep**(task-025가 상세 GET에서
한 것과 동일 — cron·부팅훅·새 엔드포인트를 만들지 말 것).
정체 판정 임계값은 **숫자를 발명하지 말고** `progressStages.ts`의 `ANALYSIS_STALL_MS`가
`LLM_MAX_TIMEOUT_MS`에서 유도되는 방식을 그대로 따를 것.

### D. 화면 `AskThread.client.tsx`
- 전송 즉시 입력창을 비우고 **RUNNING인 어시스턴트 말풍선**을 보여준다
  (`globals.css`의 `.vv-indeterminate` 재사용, `prefers-reduced-motion` 이미 처리됨)
- RUNNING이 있는 동안만 폴링, DONE/FAILED면 중단. 폴링 간격은
  `RecordingDetail.client.tsx`의 기존 폴링 방식을 따를 것
- **새로고침·재접속해도 진행 중 상태가 복원되어야 한다** — 이번 변경의 핵심 가치다
- FAILED면 실패 문구를 그 말풍선에 표시. 재시도 버튼은 이번 범위 아님
- 409(이미 진행 중)를 사용자 문구로 안내

## 6. 금지
- cron·부팅 훅·새 엔드포인트 추가 금지(§C).
- 백필 마이그레이션 금지. `db push` 실행 금지(Leader 담당).
- 라이브 DB / Qdrant 쓰기 금지.
- 스트리밍(SSE/WebSocket) 도입 금지 — 이번 요구는 "백그라운드"이지 스트리밍이 아니다.
