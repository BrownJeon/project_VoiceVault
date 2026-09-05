/**
 * 고아 Ask 답변(`QaMessage(ASSISTANT).status='RUNNING'`) 정리 — task-032 §5-C.
 * `recordings/orphanCleanup.ts`(task-025)의 3중 방어를 그대로 이식한 것이고, 그쪽 헤더의
 * 근거가 전부 여기에도 적용된다. 다른 점만 아래에 적는다.
 *
 * ## 이 모듈이 없애는 결함
 *
 * Ask 답변이 fire-and-forget이 되면서(`askRunner.ts` 상단 "실행 모델") 실행 중 pm2가
 * 재기동되면 그 답변 행이 `RUNNING`에 **영원히** 남는다. 잔여물로 끝나지 않는다:
 *  · 차감은 됐는데 아무도 환불해 주지 않는다.
 *  · POST 라우트의 동시성 가드가 RUNNING의 **존재**를 보므로 **그 스레드는 다시는 질문할
 *    수 없다**(409) — 분석에서 겪은 "409 영구 차단"과 정확히 같은 형태다.
 *  · 화면은 그 말풍선을 진행 중으로 그리며 계속 폴링한다.
 *
 * ## 왜 cron도 부팅 훅도 아닌가
 *
 * 정리 지점은 **서버 2곳뿐**이다 — ⓐ POST 가드(시효 지난 RUNNING을 그 자리에서 마감하고
 * 통과) ⓑ 스레드 GET의 lazy sweep(폴링 겸용). 409 영구 차단은 가드에서 태어났으므로
 * 가드에서 죽인다. sweep의 타이밍은 화면 폴링이 보장한다: 재예약 여부가 **응답을 처리한
 * 뒤**에 결정되므로, 임계를 넘긴 뒤 반드시 폴링 GET이 1회 더 도착한다.
 *
 * **정상 경로 추가 DB 쿼리 0** — 감지는 GET이 이미 조회한 메시지 목록만으로 하고, 쓰기는
 * 고아를 실제로 발견했을 때만 일어난다.
 *
 * ## 서버 전용
 *
 * `@/lib/db`·`billing/*`를 의존한다. 반대로 `recordings/orphanCleanup.ts`는 import하지
 * 않는다 — 그쪽은 `whisper/pipeline`(node:child_process)을 전이 의존해서, 공유가 필요한
 * 환불 판정 2종은 `billing/orphanRefund.ts`로 따로 뽑아 두 모듈이 함께 쓴다.
 */
import { KB_DEFAULT_TIMEOUT_MS } from '@/lib/ai/kbClient'
import { LLM_BACKGROUND_MAX_TIMEOUT_MS } from '@/lib/ai/llmBudget'
import { COST_TABLE, orphanRefundReasonsFor, refundReasonFor } from '@/lib/billing/usageMeter'
import { appendLedgerEntry, withTokenLedgerLock } from '@/lib/billing/tokenLedger'
import { alreadyRefunded, resolveRefundPlan } from '@/lib/billing/orphanRefund'

/**
 * ── Ask 답변 정체(고아) 확정 임계 — **결정적**이다 ──────────────────────────
 *
 * `progressStages.ANALYSIS_STALL_MS`가 LLM 천장에서 유도되는 방식을 그대로 따른다(숫자를
 * 손으로 적지 않는다 — 천장이 바뀌면 임계가 따라온다). 다른 점은 **항의 구성**이다:
 *
 *  · 분석 = `2 × LLM_BACKGROUND_MAX_TIMEOUT_MS` — 스키마 위반 시 재시도 1회가 고정이라
 *    호출이 2번.
 *  · Ask  = `KB 검색 1회 + LLM 호출 1회` — `runAskJob`에는 재시도가 없고(스키마 검증
 *    자체가 없다), 대신 분석에 없는 **KB 검색**이 LLM 앞에 붙는다. 그 상한은
 *    `kbClient`의 AbortController 예산(`KB_DEFAULT_TIMEOUT_MS`)이다.
 *
 * **task-035: LLM 항이 `LLM_MAX_TIMEOUT_MS` → `LLM_BACKGROUND_MAX_TIMEOUT_MS`로 올라갔다.**
 * `askRunner`가 이제 큐 대기 1건분을 포함한 예산으로 호출하기 때문이다(`ai/llmBudget.ts`
 * §백그라운드 천장). 이 임계를 함께 올리지 않으면 **아직 큐에서 기다리는 정상 답변을 고아로
 * 오판해 마감·환불**한다 — 게다가 마감은 POST 가드의 동시성 잠금을 풀어 주므로, 사용자가
 * 같은 스레드에 새 질문을 보내 **한 스레드에 러너가 둘** 돌 수 있게 된다(원래 러너는 살아
 * 있다). 그 다음 라이브 사고가 바로 그 형태였다: 앞 작업이 끝나기 2초 전에 Ask가 자기 예산을
 * 다 쓰고 포기했다.
 *
 * **이 결정성이 의존하는 전제 3가지** — 하나라도 바뀌면 이 상수를 같이 재검토할 것:
 *  ① `runAskJob`이 LLM을 **1회만** 호출한다(재시도 없음)
 *  ② `llmClient`가 `node:http` + AbortController 벽시계 예산(task-021 4라운드)이고,
 *     `runAskJob`이 `resolveBackgroundLlmTimeoutMs`로 그 예산을 넘긴다(task-035)
 *  ③ `kbSearch`가 `KB_DEFAULT_TIMEOUT_MS`를 그대로 쓴다(라우트가 `timeoutMs`를 넘기지 않음)
 *
 * 여유 60초는 앞뒤 DB 작업(메시지 2행 생성 트랜잭션·기록 갱신) 몫이고 분석과 같은 값이다.
 */
export const ASK_STALL_MS = KB_DEFAULT_TIMEOUT_MS + LLM_BACKGROUND_MAX_TIMEOUT_MS + 60_000

/** 확정 문구의 "N분"은 하드코딩하지 않고 임계에서 파생시킨다 — 위 상한이 바뀌면 문구가
 *  함께 따라온다(`ORPHAN_ANALYSIS_ERROR_MESSAGE`와 같은 규칙). */
const ASK_STALL_MIN = Math.round(ASK_STALL_MS / 60_000)

/** 환불이 없었을 때 저장되는 최종 문구. */
export const ORPHAN_ASK_ERROR_MESSAGE =
  `답변이 최대 실행 상한(${ASK_STALL_MIN}분)이 지나도 완료되지 않아 실패로 정리했습니다. ` +
  `서버가 재시작되면 진행 중이던 답변은 복구되지 않습니다. 같은 질문을 다시 보낼 수 있습니다.`

/** 환불 문장 — **환불이 실제로 실행된 경우에만** 덧붙인다. OWNER/SUBSCRIPTION에 붙이면
 *  차감이 없었거나 원장 무관인데 "환불되었습니다"라고 말하는 거짓말이 된다. */
export function orphanAskRefundSuffix(cost: number): string {
  return `차감된 토큰 ${cost} VVT는 환불되었습니다.`
}

export type FinalizeOutcome = 'finalized' | 'already-finalized'

export interface FinalizeOrphanAskInput {
  /** 마감할 ASSISTANT 메시지 id. 환불 상관키이기도 하다. */
  messageId: string
  /** 스레드 소유자 — 환불 대상이자 `withTokenLedgerLock`의 키. 호출부가 스레드 소유권을
   *  이미 검증한 뒤 그 값을 넘긴다(이 함수는 권한을 판정하지 않는다). */
  userId: string
}

/**
 * 시효 지난 `RUNNING` 답변 하나를 `FAILED`로 마감하고, 필요하면 선차감분을 환불한다.
 *
 * **멱등성 세 겹**(task-025 사양 §3-3의 이식) — 전부 `withTokenLedgerLock`이 여는
 * **하나의 트랜잭션** 안이다:
 *  1. **CAS**(`updateMany where status:'RUNNING'`) — count 0이면 이미 누가 마감한 것이라
 *     환불 없이 물러난다. 가드와 sweep이 같은 행에 동시에 달려들어도 승자는 하나다.
 *     그래서 이 함수는 **락 밖에서 불러도 안전하다** — 안전 근거가 락이 아니라 CAS다.
 *  2. **상관키** — 러너가 이미 환불한 고아(환불 성공 후 기록만 실패한 경우)를 식별해
 *     건너뛴다. 이 판정이 없으면 그 케이스가 곧 이중 환불이다.
 *  3. **원자성** — CAS·상관키 확인·원장 기록이 한 트랜잭션이라 "환불만 되고 마감 안 됨" /
 *     "마감만 되고 환불 유실" 중간 상태가 없다.
 *
 * **락 순서: User(FOR UPDATE) → QaMessage → TokenLedgerEntry.** 분석 쪽 순서와 자원만
 * 다르고 규칙은 같다 — User를 잠그는 다른 경로(`checkAndCharge` TOKEN 분기 · `refundTokens`)는
 * 그 락 안에서 QaMessage를 건드리지 않고, QaMessage를 쓰는 다른 경로(러너의 기록·POST의
 * 메시지 생성 트랜잭션)는 User를 잠그지 않는다 → 순환 없음(Reviewer 확인 포인트).
 *
 * 트랜잭션 예산: 단일행 쿼리 **최대 6개 고정**이고 행 수에 비례하는 작업이 없다. 콜백형
 * 기본 상한(5초·maxWait 2초)을 그대로 쓴다(`txBudget` 유도 대상 아님).
 */
export async function finalizeOrphanAskMessage({ messageId, userId }: FinalizeOrphanAskInput): Promise<FinalizeOutcome> {
  return withTokenLedgerLock(userId, async (tx) => {
    // ① CAS — 멱등 1차 게이트.
    const won = await tx.qaMessage.updateMany({
      where: { id: messageId, status: 'RUNNING' },
      data: { status: 'FAILED', errorMessage: ORPHAN_ASK_ERROR_MESSAGE },
    })
    if (won.count === 0) return 'already-finalized'

    // ② 환불 — TOKEN 상당 plan에서, 그리고 아직 환불되지 않았을 때만.
    const plan = await resolveRefundPlan(tx, userId)
    let refunded = 0
    if (plan === 'TOKEN') {
      const cost = COST_TABLE.ASK(1) // = 1. ask 라우트의 quantity는 코드상 항상 1이라 결정적.
      const skip = await alreadyRefunded(tx, userId, orphanRefundReasonsFor('ASK', messageId))
      if (!skip && cost > 0) {
        await appendLedgerEntry(tx, userId, cost, refundReasonFor('ORPHAN_ASK', messageId))
        refunded = cost
        // 환불 사실을 사용자가 읽는 유일한 채널이 `errorMessage`다(실패한 말풍선).
        await tx.qaMessage.update({
          where: { id: messageId },
          data: { errorMessage: `${ORPHAN_ASK_ERROR_MESSAGE} ${orphanAskRefundSuffix(cost)}` },
        })
      }
    }

    console.info(`[askOrphanCleanup] 고아 답변 마감 message=${messageId} plan=${plan} refunded=${refunded}`)
    return 'finalized'
  })
}

/** 라우트가 Prisma `Date`를 그대로 넘길 수도, 직렬화된 ISO 문자열을 넘길 수도 있게 둘 다
 *  받는다(둘을 오가며 변환하는 계층을 만들지 않기 위해 — recordings 쪽과 같은 관례). */
type SnapshotInstant = Date | string | null | undefined

function toEpochMs(value: SnapshotInstant): number | null {
  if (value == null) return null
  const ms = value instanceof Date ? value.getTime() : Date.parse(value)
  return Number.isFinite(ms) ? ms : null
}

export interface AskMessageSnapshot {
  id: string
  role: string
  status: string
  createdAt: SnapshotInstant
}

/**
 * 스레드 GET이 **이미 조회한 메시지 목록**으로 판정만 하고, 고아를 발견했을 때만 finalize를
 * 부른다. 그래서 정상 경로(고아 없음)의 추가 DB 쿼리가 **0**이다.
 *
 * **절대 throw하지 않는다.** 정리 실패로 GET 응답을 죽이면 폴링 화면 전체가 에러로 덮인다 —
 * 원 요청은 정리와 무관하게 성공해야 한다. 개별 finalize를 각각 try/catch로 감싸 하나가
 * 실패해도 나머지가 계속되게 한다. 3초 폴링이 자동 재시도해 주므로 이건 자가치유다.
 *
 * @returns 재조회가 필요한가. `already-finalized`도 **true**다 — 다른 경로가 이미 바꿨다는
 *          뜻이라 손에 든 스냅샷이 낡았고, 그대로 응답하면 사용자는 낡은 RUNNING을 본다.
 */
export async function sweepAskThreadOrphans(userId: string, messages: AskMessageSnapshot[]): Promise<boolean> {
  const now = Date.now()
  let changed = false

  for (const message of messages) {
    if (message.role !== 'ASSISTANT' || message.status !== 'RUNNING') continue
    const startedAt = toEpochMs(message.createdAt)
    // 경과 불명은 **활성으로 본다** — 판정 못 하는 상태를 정체로 단정하면 멀쩡히 도는
    // 답변을 마감·환불한다(recordings sweep과 같은 기조).
    if (startedAt == null || now - startedAt <= ASK_STALL_MS) continue
    try {
      await finalizeOrphanAskMessage({ messageId: message.id, userId })
      changed = true
    } catch (e) {
      console.error(`[askOrphanCleanup] 고아 답변 마감 실패 message=${message.id}(다음 폴링이 재시도)`, e)
    }
  }

  return changed
}
