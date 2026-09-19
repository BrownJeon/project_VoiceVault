/**
 * 교정 검출의 **요청 밖 실행부**(task-038 P1). `POST /api/recordings/[id]/proofread`는 과금·
 * `ProofreadJob`(RUNNING) 생성까지만 하고 이 함수를 `await` 없이 시작한 뒤 202를 반환한다.
 *
 * 형태는 [analysisRunner.ts](./analysisRunner.ts)를 복제한 것이고, **다른 점은 루프와 환불
 * 조건뿐이다.** 그쪽 상단의 "실행 모델"·"실패는 여기서만 드러난다" 두 절이 이 파일에도 그대로
 * 적용된다(fire-and-forget, `next start` 프로세스가 응답 후에도 살아 있음, 실패 채널이
 * `errorMessage` 하나뿐임, 작업 큐가 없어 재기동 시 고아가 남음).
 *
 * ## `Promise.all` 병렬화 금지 — 예산 모델의 전제다
 *
 * 묶음을 동시에 보내고 싶어지는 코드 형태지만 **절대 하지 않는다.** 백그라운드 예산은
 * `resolveBackgroundLlmTimeoutMs` = 생성 상한 + `LLM_QUEUE_ALLOWANCE_MS`이고, 그 대기 몫은
 * **"내 앞의 한 건만 기다린다"**는 가정에서 유도된 값이다(`ai/llmBudget.ts` §백그라운드 천장 —
 * M4는 `OLLAMA_NUM_PARALLEL` 미설정으로 완전 직렬이고 5개 프로젝트가 공유한다). 8~9개를 한꺼번에
 * 밀어 넣으면 내 앞에 8건이 서므로 그 가정이 깨지고, 그 천장에서 유도된 상수가 **전부 동시에
 * 과소해진다** — `PROOFREAD_STALL_MS`·`ANALYSIS_STALL_MS`·`ASK_STALL_MS`가 모두 살아 있는
 * 작업을 고아로 오판해 마감·환불하기 시작한다. 즉 병렬화는 이 파일 하나의 문제가 아니다.
 *
 * ## 하트비트
 *
 * 묶음 하나가 끝날 때마다 `doneBatches`(또는 `failedBatches`)를 증가시키는데, `@updatedAt`이
 * 함께 갱신되므로 그 쓰기가 곧 **하트비트**다. `PROOFREAD_STALL_MS` 고아 판정이 `createdAt`이
 * 아니라 `updatedAt`에서 재기 때문에, **항목이 0개인 묶음에서도 이 갱신을 반드시 한다** —
 * 빠뜨리면 정상적으로 도는 작업이 고아로 마감된다.
 */
import { prisma } from '@/lib/db'
import { LlmTimeoutError } from '@/lib/ai/llmClient'
import { AnalysisSchemaError, type ChatFn } from '@/lib/ai/schemaValidate'
import { countPromptChars, resolveBackgroundLlmTimeoutMs } from '@/lib/ai/llmBudget'
import { detectProofreadBatch, type ProofreadRecordingInfo, type RawProofreadItem } from '@/lib/ai/proofreadPrompt'
import {
  PROOFREAD_MAX_ITEMS_PER_BATCH,
  PROOFREAD_MAX_ITEMS_PER_JOB,
  type ProofreadBatch,
} from '@/lib/recordings/proofreadBatches'
import { resolveSpan } from '@/lib/recordings/proofreadSpan'
import { withTokenLedgerLock } from '@/lib/billing/tokenLedger'
import {
  judgeAndRefundProofread,
  proofreadRefundSuffix,
  PROOFREAD_REFUND_CAPPED_NOTICE,
} from '@/lib/billing/proofreadRefund'
import type { ChargeSuccess } from '@/lib/billing/usageMeter'

/** `original`/`suggested` 한쪽이라도 이 길이를 넘으면 폐기한다 — 교정은 "잘못된 단어 하나"의
 *  교체이고, 문장째 바꾸라는 제안은 (프롬프트가 금지했음에도 나온다면) 전사를 통째로 오염시킬
 *  위험이 실익보다 크다. Whisper 환각 루프 구간에서 실제로 문장 단위 제안이 나온다. */
export const PROOFREAD_MAX_SPAN_CHARS = 40

export type ProofreadConfidence = 'HIGH' | 'MEDIUM' | 'LOW'

export interface NormalizedProofreadItem {
  segmentId: string
  original: string
  suggested: string
  charOffset: number
  reason: string
  confidence: ProofreadConfidence
}

/** 실패를 사용자가 읽을 한국어 한 덩어리로 바꾼다 — `ProofreadJob.errorMessage`에 저장되고
 *  패널이 이 문자열만 보여준다(비동기라 유일한 실패 채널). */
export function classifyProofreadFailure(e: unknown): string {
  if (e instanceof LlmTimeoutError) {
    return `교정 검사가 응답 시간 상한(${e.timeoutLabel})을 넘겨 중단됐습니다. 잠시 후 다시 시도해 주세요.`
  }
  if (e instanceof AnalysisSchemaError) {
    return ['교정 결과가 형식 검증을 통과하지 못했습니다. 아래 항목이 요청한 형식과 맞지 않습니다.', ...e.violations].join('\n')
  }
  // 원인을 특정할 근거가 없으면 아무것도 단정하지 않는다(task-021 R1-c와 같은 기조).
  return '교정 검사 중 오류가 발생했습니다'
}

const CONFIDENCE_RANK: Record<ProofreadConfidence, number> = { HIGH: 0, MEDIUM: 1, LOW: 2 }

function normalizeConfidence(raw: unknown): ProofreadConfidence {
  if (raw === 'HIGH' || raw === 'MEDIUM' || raw === 'LOW') return raw
  // 스키마 `required`에서 뺀 필드라 없을 수 있다(task-037 관례). 없으면 가장 보수적으로 —
  // 기본 체크(HIGH만)에 자동으로 걸리지 않게 MEDIUM으로 떨어뜨린다.
  return 'MEDIUM'
}

/** 공백·문장부호만으로 이뤄진 조각인지. 이런 제안은 "띄어쓰기 교정"이라 프롬프트가 이미
 *  금지했지만, 통과하면 splice가 의미 없는 변경을 만든다. */
function isPunctuationOnly(s: string): boolean {
  return s.replace(/[\s\p{P}\p{S}]/gu, '').length === 0
}

/**
 * LLM 응답 → 저장 가능한 항목. **오검출의 서버 측 차단선**이다(순수 함수 — 단독 테스트 가능).
 *
 * 폐기 규칙:
 *  · `seg`가 이 묶음의 보고 대상 범위(1..targets.length) 밖 → 폐기. 문맥 줄을 물고 온 경우가
 *    여기 걸린다. `buildOutputFormat`의 예시 스켈레톤이 정수 자리표시자로 `"seg": 0`을 생성하는데,
 *    번호는 1부터이므로 **그 자리표시자를 그대로 베낀 응답도 이 규칙에 자연히 걸린다**(별도 처리 불필요).
 *  · `resolveSpan(text, original, 0)`이 `ok:false` → 폐기(= 환각 span 또는 같은 세그먼트 안
 *    중복 출현). `charOffset`은 여기서 얻은 `start`로 채운다 — **LLM이 준 오프셋은 쓰지 않는다.**
 *  · `original === suggested`, 공백·문장부호만, 어느 쪽이든 40자 초과 → 폐기.
 *  · `(segmentId, charOffset, original, suggested)` 중복 제거.
 *  · `capacity`(묶음 상한과 job 잔여 정원의 최솟값)까지 **HIGH 우선**으로 절단.
 */
export function normalizeProofreadItems(
  batch: ProofreadBatch,
  raw: RawProofreadItem[],
  segmentTextById: Map<string, string>,
  capacity: number = PROOFREAD_MAX_ITEMS_PER_BATCH,
): NormalizedProofreadItem[] {
  const out: NormalizedProofreadItem[] = []
  const seen = new Set<string>()

  for (const item of Array.isArray(raw) ? raw : []) {
    const seg = item?.seg
    if (!Number.isInteger(seg) || (seg as number) < 1 || (seg as number) > batch.targets.length) continue
    const target = batch.targets[(seg as number) - 1]

    if (typeof item.original !== 'string' || typeof item.suggested !== 'string') continue
    const original = item.original.normalize('NFC').trim()
    const suggested = item.suggested.normalize('NFC').trim()
    if (original.length === 0 || suggested.length === 0) continue
    if (original === suggested) continue
    if (original.length > PROOFREAD_MAX_SPAN_CHARS || suggested.length > PROOFREAD_MAX_SPAN_CHARS) continue
    if (isPunctuationOnly(original) || isPunctuationOnly(suggested)) continue

    const text = segmentTextById.get(target.id)
    if (typeof text !== 'string') continue
    const span = resolveSpan(text, original, 0)
    if (!span.ok) continue

    const key = `${target.id}|${span.start}|${original}→${suggested}`
    if (seen.has(key)) continue
    seen.add(key)

    out.push({
      segmentId: target.id,
      original,
      suggested,
      charOffset: span.start,
      reason: typeof item.reason === 'string' ? item.reason.trim().slice(0, 500) : '',
      confidence: normalizeConfidence(item.confidence),
    })
  }

  if (capacity <= 0) return []
  if (out.length <= capacity) return out
  // 안정 정렬(Array.prototype.sort는 ES2019부터 안정) — 같은 confidence 안에서는 응답 순서 유지.
  return [...out].sort((a, b) => CONFIDENCE_RANK[a.confidence] - CONFIDENCE_RANK[b.confidence]).slice(0, capacity)
}

export interface ProofreadJobParams {
  /** 라우트가 `status:'RUNNING'`으로 이미 만들어 둔 행 — 이 함수는 갱신만 한다. */
  jobId: string
  recordingId: string
  userId: string
  /** 라우트가 LLM 호출 전에 **정확히 1회** 선차감한 결과. 실패 시 이걸로 환불한다. */
  charge: ChargeSuccess
  info: ProofreadRecordingInfo
  /** 라우트가 `planProofreadBatches`로 만든 것과 **같은 계획**. 그래야 청구 묶음 수 = 호출 수다. */
  batches: ProofreadBatch[]
  /** 로그 접두어에 쓰는 호출 경로 식별자. */
  ctx: string
  /** 테스트가 LLM 없이 완결 검증할 수 있게 주입 지점을 남긴다(`mindmapPrompt` 관례). */
  chatFn?: ChatFn
  /** 사용자가 설정에서 고른 모델(task-040). null이면 서버 기본. 라우트가 읽어 넘긴다 —
   *  러너가 직접 조회하지 않는 이유는 작업 도중 설정이 바뀌어도 **한 작업은 한 모델로**
   *  끝나야 묶음별 결과가 섞이지 않기 때문이다. */
  model?: string | null
}

/**
 * 절대 reject하지 않는 것을 목표로 한다 — 호출측이 `.catch()`를 붙이긴 하지만, 실패 처리
 * (환불 · 상태 기록)가 이 함수 안에서 끝나야 "응답이 이미 나간 뒤의 실패"가 어디에도 남지
 * 않는 사태를 막을 수 있다(`runAnalysisJob`과 같은 계약).
 */
export async function runProofreadJob(p: ProofreadJobParams): Promise<void> {
  const total = p.batches.length
  let failedBatches = 0
  let insertedItems = 0
  let lastError: unknown = null

  // **순차 루프.** 위 헤더의 "Promise.all 병렬화 금지" 절이 이 for-of의 근거다.
  for (const batch of p.batches) {
    try {
      const raw = await detectProofreadBatch(
        p.info,
        batch,
        // **시도마다** 다시 계산한다 — 재시도 프롬프트가 1차보다 ≈9,000자 크기 때문이다.
        // 1차 값을 재사용하면 더 큰 프롬프트에 더 작은 예산을 주게 된다(task-035).
        (messages) => resolveBackgroundLlmTimeoutMs(countPromptChars(messages)),
        p.chatFn,
        p.model,
      )

      const segmentTextById = new Map(batch.targets.map((s) => [s.id, s.text.normalize('NFC')]))
      const capacity = Math.min(PROOFREAD_MAX_ITEMS_PER_BATCH, PROOFREAD_MAX_ITEMS_PER_JOB - insertedItems)
      const items = normalizeProofreadItems(batch, raw, segmentTextById, capacity)

      // 항목 저장과 진행 카운터를 한 트랜잭션으로 — **항목이 0개여도 카운터 갱신은 반드시 한다**
      // (위 헤더 "하트비트" 절). 단일행·소량 삽입뿐이라 콜백형 기본 예산으로 충분하다.
      await prisma.$transaction(async (tx) => {
        if (items.length > 0) {
          await tx.proofreadSuggestion.createMany({ data: items.map((it) => ({ ...it, jobId: p.jobId })) })
        }
        await tx.proofreadJob.update({ where: { id: p.jobId }, data: { doneBatches: { increment: 1 } } })
      })
      insertedItems += items.length
    } catch (e) {
      // 묶음 하나의 실패로 나머지를 버리지 않는다 — 8~9개 중 1개가 실패해도 나머지 결과는
      // 그대로 쓸 만하고, 사용자는 "N개 구간 검사 실패" 안내와 함께 전액 환불을 받는다.
      failedBatches += 1
      lastError = e
      console.error(`[${p.ctx}] 교정 묶음 실패 job=${p.jobId} batch=${batch.index}/${total}`, e)
      // 실패도 하트비트다 — 전 묶음이 연달아 실패하는 동안 `updatedAt`이 멈추면 아직 도는
      // 작업이 고아로 마감된다.
      await prisma.proofreadJob
        .update({ where: { id: p.jobId }, data: { failedBatches: { increment: 1 } } })
        .catch((persistErr) => {
          console.error(`[${p.ctx}] 교정 묶음 실패 카운터 기록 실패 job=${p.jobId}`, persistErr)
        })
    }
  }

  await finalizeProofreadRun(p, { total, failedBatches, insertedItems, lastError })
}

interface RunOutcome {
  total: number
  failedBatches: number
  insertedItems: number
  lastError: unknown
}

/**
 * 종료 처리 + 환불.
 *
 * ```
 * failedBatches === 0                → DONE, 환불 없음
 * 0 < failedBatches < total          → DONE + "N개 구간 검사 실패", 환불 시도
 * failedBatches === total            → FAILED + classifyProofreadFailure(last), 환불 시도
 * ```
 *
 * **CAS(`updateMany where status:'RUNNING'`)로 시작한다** — 그 사이 고아 정리가 이 job을
 * 마감했을 수 있고, 그때 여기서 상태를 덮으면 "이미 환불하고 FAILED로 마감한 job"이 DONE으로
 * 되살아난다. 그리고 상태 기록·환불 판정·`refundedAt`이 **하나의 `withTokenLedgerLock`
 * 트랜잭션** 안이라 "환불만 되고 마감 안 됨" 같은 중간 상태가 없다.
 *
 * 성공 경로에서도 같은 락을 잡는다(환불이 없어 불필요하지만) — 마감 경로를 한 벌로 두는 편이
 * 낫고, job 1건당 1회뿐이라 비용이 문제되지 않는다.
 */
async function finalizeProofreadRun(p: ProofreadJobParams, r: RunOutcome): Promise<void> {
  const allFailed = r.total > 0 && r.failedBatches === r.total
  const status = allFailed ? 'FAILED' : 'DONE'
  const baseMessage = allFailed
    ? classifyProofreadFailure(r.lastError)
    : r.failedBatches > 0
      ? `${r.failedBatches}개 구간을 검사하지 못했습니다.`
      : null

  try {
    await withTokenLedgerLock(p.userId, async (tx) => {
      const won = await tx.proofreadJob.updateMany({
        where: { id: p.jobId, status: 'RUNNING' },
        data: { status, errorMessage: baseMessage },
      })
      if (won.count === 0) {
        console.info(`[${p.ctx}] 교정 마감 생략(이미 마감됨) job=${p.jobId}`)
        return
      }
      if (r.failedBatches === 0) return

      const outcome = await judgeAndRefundProofread(tx, {
        userId: p.userId,
        recordingId: p.recordingId,
        jobId: p.jobId,
        totalBatches: r.total,
        reasonKind: 'LLM_FAILED',
        charge: p.charge,
      })

      // 환불 결과를 사용자가 읽는 유일한 채널이 `errorMessage`다.
      const suffix =
        outcome.kind === 'refunded'
          ? proofreadRefundSuffix(outcome.cost)
          : outcome.kind === 'capped'
            ? PROOFREAD_REFUND_CAPPED_NOTICE
            : null
      if (suffix) {
        await tx.proofreadJob.update({
          where: { id: p.jobId },
          data: { errorMessage: [baseMessage, suffix].filter(Boolean).join(' ') },
        })
      }
      console.info(
        `[${p.ctx}] 교정 마감 job=${p.jobId} status=${status} total=${r.total} ` +
          `failed=${r.failedBatches} items=${r.insertedItems} refund=${outcome.kind}`,
      )
    })
  } catch (e) {
    // 여기까지 실패하면 그 job은 `RUNNING`에 갇힌다 — 되돌릴 수단이 없으므로(작업 큐 없음)
    // 고아 정리(`finalizeOrphanProofreadJob`)가 시효 뒤에 마감·환불하도록 남기고 크게 로그한다.
    console.error(`[${p.ctx}] 교정 마감 실패 — job=${p.jobId}가 RUNNING에 남는다(고아 정리 대기)`, e)
  }
}
