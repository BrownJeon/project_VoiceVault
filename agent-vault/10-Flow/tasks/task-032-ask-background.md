---
type: task
id: task-032
title: Ask Q&A 응답을 백그라운드 처리로 전환
status: done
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

## 7. 결과 (배포 `3064bcf`)

스키마는 Leader가 `prisma db push`로 반영. 사전에 `prisma migrate diff`로 나갈 SQL을
확인했다 — `ALTER TABLE QaMessage ADD COLUMN errorMessage TEXT NULL, ADD COLUMN status
VARCHAR(191) NOT NULL DEFAULT 'DONE'` **가산 2개뿐, 데이터 이동 없음**. 반영 후 기존 2행이
백필 없이 `DONE`으로 들어간 것을 확인했다(설계 의도대로).

### 라이브 실측 (전용 스레드 생성 → 검증 → 삭제)
- `POST` → **HTTP 202, 1.5초** — LLM을 기다리지 않고 즉시 반환 ✅
- 응답의 답변 행 `status=RUNNING`, `content=""` ✅
- 진행 중 재요청 → **409** ✅
- 폴링으로 RUNNING이 유지되는 것 확인 ✅

QA 신규 5스위트 38테스트. **변이 3건 전부 FAIL 확인 후 원복** —
① 환불 상관키 어긋뜨리기(이중 환불 **실제 재현**) ② 동시성 가드 제거(이중 차감 재현)
③ `alreadyRefunded` 무력화. jest **119스위트 1478통과**.

QA가 정직하게 밝힌 것: 변이 ③이 ①과 같은 테스트를 깨뜨렸는데, 이는 커버리지 공백이 아니라
1차 게이트(CAS)와 2차 게이트(상관키)가 서로 다른 시나리오를 담당하기 때문이다 —
2차 게이트는 "환불은 됐는데 FAILED 기록만 실패해 RUNNING에 남은" 비대칭 케이스 전용이고
그것을 검증하는 것이 정확히 S2다.

## 8. ★ 이 라운드에서 드러난 별개 사실 — **Ask는 지금까지 한 번도 답변을 만든 적이 없다**

검증 중 DB를 확인한 결과: `QaMessage(role='ASSISTANT')`가 **DONE 0건 / FAILED 0건**.
남아 있는 메시지 2건은 전부 USER다. **즉 Ask는 배포 이래 답변을 한 번도 완성하지 못했다.**
동기 시절엔 실패해도 502만 반환하고 아무 흔적이 안 남아 **보이지 않았던 것**이다
(백그라운드 전환으로 `status='FAILED'` + `errorMessage`가 생기면서 비로소 관측 가능해졌다).

원인은 이 라운드의 변경이 아니라 **home-m4-api(M4)가 우리 타임아웃 안에 응답하지 못하는 것**:
```
[api/ask/.../messages] KB 검색 실패 — 출처 없음으로 폴백  AbortError
[api/ask/.../messages] 답변 생성 실패  LlmTimeoutError: 106500ms 상한 초과 (promptChars=355)
```
Leader 실측(19:1x): `/health` **200/26ms** · KB검색 **30초 타임아웃** · `/v1/chat` **120초 타임아웃**.
`/health`만 200인 것은 [[project_autostart_registry]]에 기록된 알려진 맹점과 같은 형태다.

M4 실측: `llama-server`가 0.1%↔94.2% CPU를 오간다 — **죽은 게 아니라 느리다.**
동시에 **`WallpaperAerialsExtension`이 CPU 52.1%(누적 37.6시간)**, VideoToolbox 15.7%로
서버에서 배경화면 렌더링이 상시 CPU를 먹고 있다.

→ 후속 **F-11**로 분리. task-032의 완료 판정과는 별개다(요청받은 "백그라운드 전환"은
사양대로 동작함이 실측으로 확인됐다).

## 9. 후속 (task-024 백로그로)

- **F-11**: M4가 우리 타임아웃 안에 응답 못 함 → Ask 답변 0건. 두 갈래를 함께 봐야 한다:
  ① M4 자원 경합(배경화면 렌더링 52% CPU 등) ② `llmBudget`이 promptChars에서 유도하는
  상한(355자에 106.5초)이 이 하드웨어에 맞는가.
- **F-12**: 선차감 성공 직후 메시지 생성 트랜잭션이 실패하면 보상 환불 경로가 없다
  (상관키가 될 행이 아직 없어 사후 정리도 못 찾음). `analyze/route.ts`도 동일 형태라
  **Ask만의 결함이 아니다** — 고치려면 별도 설계가 필요해 이번 범위 밖으로 둔다.
- **F-13**: SUBSCRIPTION plan은 실패해도 쿼터가 복구되지 않는다(`refundCharge`가 TOKEN만
  처리 — task-010부터의 기존 미명세 사항).
