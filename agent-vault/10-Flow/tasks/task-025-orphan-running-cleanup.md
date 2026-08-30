---
tags:
  - type/task
  - domain/reliability
  - domain/billing
aliases:
  - 고아 RUNNING 정리
  - A-1
status: doing
updated: 2026-08-30
---
# task-025 고아 `RUNNING` 정리 — 재분석 영구 차단 해소 (백로그 A-1)

> [[task-024-post-023-backlog]] A-1. 사용자 지시(2026-08-30): "a-1부터 작업 진행해줘".

## 문제

분석 도중 pm2가 재기동되면 `Analysis`가 `RUNNING`인 채 영원히 남는다.
`analyze/route.ts`의 중복 가드는 **RUNNING 행의 존재만** 보므로 그 템플릿으로는 **다시는 분석할 수 없다**(409).
사용자에겐 「분석 실행」 버튼이 그냥 비활성으로 보이고, 원인을 알 방법이 없다.

라운드 C([[task-023-roundC-progress-spec]] §3-4)는 이 상태를 **화면에 표시하는 데까지만** 했다.
표시 계층은 이걸 고칠 수 없어서, 정체 문구에서 **"다시 실행하세요"라고 안내조차 하지 않는다**
— 안내하면 사용자는 409만 만나기 때문이다. 즉 지금은 "멈춘 걸 보여주기만 하고 빠져나갈 길이 없는" 상태다.

## Leader 실측 (2026-08-30) — 사양을 쓰기 전에 확인한 것

### ① 가드가 보는 것
`analyze/route.ts`의 임계구역(`withUserLock(analyzeLockKey(recordingId))`) 안:
```ts
const running = await prisma.analysis.findFirst({
  where: { recordingId, templateId, status: 'RUNNING' },
  select: { id: true }, orderBy: { createdAt: 'desc' },
})
if (running) return { kind: 'duplicate', analysisId: running.id }   // → 409
const charge = await checkAndCharge(userId, 'LLM_ANALYZE')          // 선차감은 그 다음
```
**중복 판정이 선차감보다 앞이다.** 즉 409로 거절될 때는 과금이 없다(그래서 환불할 것도 없다).

### ② ★ 환불이 프로세스 안에서만 일어난다 — 이 라운드의 핵심 논점
`analysisRunner.ts`의 실패 경로:
```ts
await refundCharge(p.userId, p.charge, 'REFUND_LLM_FAILED').catch(...)
await prisma.$transaction([ analysis.update({status:'FAILED', errorMessage}), recording.update({status:'TRANSCRIBED'}) ])
```
**`p.charge`는 메모리에만 있는 `ChargeSuccess` 객체다.** 프로세스가 죽으면:
- `RUNNING` 행이 남고
- **선차감된 토큰이 환불되지 않는다**
- 코드 주석도 이 한계를 이미 인정하고 있다 — *"여기까지 실패하면 그 분석은 `RUNNING`에 갇혀
  클라이언트가 영원히 폴링한다. 되돌릴 수단이 없으므로(작업 큐 없음) 사후 식별이 가능하도록
  분석 id를 붙여 크게 남긴다."*

**따라서 고아 `RUNNING` = 차감됐고 · 결과 없고 · 환불도 안 된 상태다.**
정리 작업이 단순히 `FAILED`로 마감만 하면 **사용자 잔액이 조용히 깎인 채 끝난다.**

> 현재 사용자는 OWNER 한 명뿐이고 OWNER는 과금 면제라 **실제 금전 피해는 지금 없다**
> (`refundCharge`는 OWNER/SUBSCRIPTION에 no-op). 하지만 설계는 옳아야 한다.

### ③ 재사용 가능한 상수 (이미 있음)
`src/lib/recordings/progressStages.ts`:
- `ANALYSIS_STALL_MS = 2 * LLM_MAX_TIMEOUT_MS + 60_000` (= 20분, **결정적 유도값**)
- `ANALYSIS_SLOW_NOTICE_MS = LLM_MAX_TIMEOUT_MS + 30_000`
- `TRANSCRIBE_POLL_STOP_FLOOR_MS = 90분`, `TRANSCRIBE_POLL_STOP_DURATION_FACTOR = 3`

분석 상한이 **결정적 20분**이라는 것이 "시효 지난 RUNNING은 확실히 고아"라고 말할 수 있는 근거다.

### ④ 전사 경로도 같은 구조다
`Recording.status`가 `TRANSCRIBING`(또는 `ANALYZING`)인 채 남는 고아도 동일하다(작업 큐 없는 MVP).
`pipeline.ts`의 실패 경로 역시 프로세스 안에서만 `FAILED`를 쓴다.
**같은 원인의 다른 경로를 함께 처리한다** — 이 프로젝트가 08-28에 두 번 놓친 패턴이다.

## 워크플로우

`Leader(이 문서) → Analyst(정리 시점·경계·환불 계약 설계) → Developer → Reviewer → QA → Leader`

## 착수 정보

| 영역 | 파일 |
|---|---|
| 중복 가드 | `src/app/api/recordings/[id]/analyze/route.ts` |
| 분석 실행·실패 처리 | `src/lib/recordings/analysisRunner.ts` |
| 전사 파이프라인 | `src/lib/whisper/pipeline.ts` |
| 임계 상수 | `src/lib/recordings/progressStages.ts` (재사용) |
| 과금·환불 | `src/lib/billing/{usageMeter,tokenLedger}.ts` |
| 진행 표시(참고) | `src/components/recording/AnalysisResultPanel.tsx`, `RecordingDetail.client.tsx` |

## 지켜야 할 제약

- **폴링 주기 3초 불변**, 신규 엔드포인트는 꼭 필요할 때만(라운드 C가 세운 §4 제약 정신).
- 색은 시맨틱 토큰만, 새 인터랙티브 요소는 44×44px — 라운드 A·B 계약.
- `__tests__` 신규 작성은 QA, 깨진 기존 테스트만 Developer 갱신(2026-08-29 사용자 확정).
- **pm2 재기동 전 RUNNING 0건 실측** — 이 라운드가 다루는 결함을 스스로 만들지 않도록.
- **"전수 확인했다"를 말하기 전에 도구를 먼저 반증**하고 **음성 대조군도** 넣을 것.

## Analyst 진행 기록

- [설계 완료] 사양 산출: [[task-025-cleanup-spec]] (2026-08-30). Leader 실측 4건 전부 코드로 재확인.
- 핵심 신규 발견: ① 러너 실패 경로가 "환불→FAILED 기록" 순서라 고아 RUNNING에 **미환불/기환불 두
  상태가 공존** — 무조건 환불하면 이중 환불(사양 §1-A). ② `refundCharge` 실사용 필드는 plan·cost
  둘뿐이라 원장 없이 결정적 재구성 가능(§1-B). ③ `reason`은 자유 문자열·화면 미표시 →
  **스키마 변경 없이 상관키 삽입 가능**(§1-C). ④ 라이브 DB 실측: RUNNING 0·진행 중 Recording 0·
  **원장 0행**(§1-D) — reason 포맷 전환에 과거 데이터 부담 없음. ⑤ 폴링 재예약이 응답 처리 시에만
  결정되므로 정체 확정을 나르는 마지막 폴링 GET이 자연스러운 lazy 정리 지점(§1-F).
- 권고: **혼합**(가드 내 정리+상세 GET lazy sweep, cron·부팅 훅·스키마 변경 없음) + 환불은
  reason 상관키·CAS 동일 트랜잭션 멱등으로 **이번에 구현**(OWNER no-op이라 위험 0인 지금이 적기).
  전사 고아는 AbortController 예산 합산의 결정적 상한으로 마감(TRANSCRIBING만 환불, FAILED로 복원).
