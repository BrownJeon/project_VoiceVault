/**
 * Ask Q&A 답변의 **요청 밖 실행부**(task-032) — KB 검색 → LLM 호출 → 답변·인용 영속화.
 * `POST /api/ask/threads/[threadId]/messages`는 과금·메시지 2행 생성까지만 하고 이 함수를
 * `await` 없이 시작한 뒤 즉시 202를 반환한다.
 *
 * ── 실행 모델: 왜 Ask까지 fire-and-forget이 됐나 ──────────────────────────────
 *
 * 구조는 `recordings/analysisRunner.ts`와 같지만(응답을 보낸 뒤에도 살아 있는 `next start`
 * 프로세스 위에서 남은 Promise가 계속 실행된다), 여기까지 온 사정은 다르다. 분석은
 * "성공하는 호출조차 nginx 600초 안에 안 들어온다"는 **시간 초과**가 이유였고, Ask는
 * 프롬프트가 검색 결과 몇 청크라 그 문제가 없다(그래서 task-022에서 동기로 남겨뒀다).
 *
 * Ask를 옮기는 이유는 **결과의 수명**이다. 동기 실행에서는 답변이 응답 본문으로만 존재해서
 * 탭을 닫거나 새로고침하면 그대로 사라졌다 — 이미 차감까지 끝난 질문인데도. 관측된 LLM
 * 최대 소요가 80.8초(task-021)라 그 창이 실제로 넓다. 이제 답변은 `QaMessage` 행에 남고,
 * 화면은 그 행의 `status`를 폴링한다 — 어느 기기에서 다시 열어도 진행 중 상태가 복원된다.
 *
 * **대가(분석·전사와 동일)**: 작업 큐가 없는 MVP라 실행 중 프로세스가 재기동되면 그 답변은
 * `RUNNING`에 멈춘다. 그래서 이 라운드는 고아 정리(`ask/orphanCleanup.ts`)를 **함께** 넣는다
 * — 분석이 task-022에서 비동기로 옮겨간 뒤 task-025까지 고아를 방치했던 순서를 반복하지
 * 않는다.
 *
 * ── 장애 격리는 그대로 유지한다 ───────────────────────────────────────────────
 *
 * KB 검색 실패(home-m4-api/Qdrant 장애)는 **출처 없음 폴백**이고 LLM 호출은 계속 시도한다
 * (task-008 "완료 기준"). 동기 시절 라우트가 하던 그대로이며, 옮겨온 것은 위치뿐이다.
 * LLM 호출 자체가 실패하면 환불 + `status='FAILED'` + `errorMessage`로 마감한다 —
 * 응답이 이미 나간 뒤라 **`errorMessage`가 실패를 전달하는 유일한 채널**이다.
 */
import { Prisma } from '@prisma/client'
import { prisma } from '@/lib/db'
import { kbSearch, ASK_KB_COLLECTION, type KbSearchHit } from '@/lib/ai/kbClient'
import { chatMessages, LlmTimeoutError, type LlmMessage } from '@/lib/ai/llmClient'
import { countPromptChars, resolveBackgroundLlmTimeoutMs } from '@/lib/ai/llmBudget'
import { hitsToSources, buildAskMessages, parseCitedIndices, buildCitations } from '@/lib/ai/askPrompt'
import { refundCharge, refundReasonFor, type ChargeSuccess } from '@/lib/billing/usageMeter'

/** KB 검색 상위 N건 — 동기 시절 라우트 상수 그대로. */
export const KB_TOP_K = 6

/** 동기 시절 502 본문이 쓰던 문구 그대로. 실패의 표시 위치만 응답 본문 → 말풍선으로 옮겼다. */
export const ASK_GENERIC_FAILURE_MESSAGE = 'AI 응답 생성에 실패했습니다. 잠시 후 다시 시도해 주세요.'

export interface AskJobParams {
  /** 라우트가 `status:'RUNNING'`·`content:''`로 이미 만들어 둔 행 — 이 함수는 갱신만 한다.
   *  환불 상관키도 이 id다(§4). */
  assistantMessageId: string
  threadId: string
  userId: string
  /** 라우트가 LLM 호출 전에 이미 선차감한 결과. 실패 시 이걸로 환불한다. */
  charge: ChargeSuccess
  /** 이번 질문 원문(KB 검색어 겸 프롬프트 입력). */
  question: string
  /** `scopeToKbFilter()` 결과 — 라우트가 소유권까지 검증해 만든 값을 그대로 받는다.
   *  **여기서 scope를 다시 해석하지 않는다**(권한 판정은 요청 컨텍스트가 있는 라우트의 몫). */
  kbFilter: Record<string, unknown> | undefined
  /** 이번 질문 저장 **전** 시점의 대화 맥락(라우트가 조립). */
  history: LlmMessage[]
  /** 로그 접두어에 쓰는 호출 경로 식별자. */
  ctx: string
}

/**
 * 실패를 사용자가 읽을 한국어 한 덩어리로 바꾼다 — `QaMessage.errorMessage`에 그대로
 * 저장되고 실패한 말풍선이 이 문자열만 보여준다(비동기 전환 후 유일한 실패 채널).
 *
 * 시간 초과만 갈라내는 이유는 `classifyAnalysisFailure`와 같다: 사용자가 취할 행동이
 * 다르다(재시도가 유효한 경우와 그렇지 않은 경우). Ask에는 스키마 검증이 없어 분석의
 * 세 번째 분류(형식 위반)에 해당하는 경우가 없다.
 */
export function classifyAskFailure(e: unknown): string {
  if (e instanceof LlmTimeoutError) {
    return `응답 생성이 시간 상한(${e.timeoutLabel})을 넘겨 중단됐습니다. 잠시 후 다시 시도해 주세요.`
  }
  return ASK_GENERIC_FAILURE_MESSAGE
}

/**
 * 절대 reject하지 않는 것을 목표로 한다 — 호출측이 `.catch()`를 붙이긴 하지만, 실패 처리
 * (환불 · `FAILED` 기록)가 이 함수 안에서 끝나야 "응답이 이미 나간 뒤의 실패"가 어디에도
 * 남지 않는 사태를 막을 수 있다(`analysisRunner.runAnalysisJob`과 같은 계약).
 */
export async function runAskJob(p: AskJobParams): Promise<void> {
  try {
    let hits: KbSearchHit[] = []
    try {
      hits = await kbSearch(ASK_KB_COLLECTION, p.question, { topK: KB_TOP_K, filter: p.kbFilter })
    } catch (e) {
      // 출처 없음 폴백 — task-008 "완료 기준" 장애 격리 그대로. LLM 호출은 계속 시도한다.
      console.error(`[${p.ctx}] KB 검색 실패 — 출처 없음으로 폴백 message=${p.assistantMessageId}`, e)
    }

    const sources = hitsToSources(hits)
    const messages = buildAskMessages(p.question, sources, p.history)
    // 상한은 llmBudget이 프롬프트 길이에서 유도한다(task-021). **여기만 백그라운드 예산을
    // 명시로 넘긴다(task-035)** — `chatMessages`의 기본 유도는 동기 경로용(생성 시간만
    // 모델링)이라 큐 대기가 빠져 있고, 라이브에서 Ask를 죽인 것이 바로 그 대기였다
    // (앞 작업이 끝나기 2초 전에 자기 예산을 다 써 포기했다 — llmBudget.ts §백그라운드 천장).
    // 이 경로는 이미 요청 밖이라 nginx 600초에 묶여 있지 않아서 기다릴 수 있다.
    const answer = await chatMessages(messages, {
      temperature: 0.2,
      timeoutMs: resolveBackgroundLlmTimeoutMs(countPromptChars(messages)),
    })

    const citations = buildCitations(sources, parseCitedIndices(answer))

    // **CAS(`where: { status: 'RUNNING' }`)로 쓰는 이유**: 이 행을 마감할 수 있는 주체가
    // 둘이다(이 러너와 고아 정리). 임계를 넘겨 정리가 먼저 마감·환불한 뒤 이 러너가
    // 뒤늦게 성공하면, 평범한 `update`는 그 FAILED를 DONE으로 되살려 **환불받은 질문에
    // 답변까지 주는** 상태를 만든다. 임계 유도상 도달 불가에 가깝지만(ASK_STALL_MS는
    // 검색·LLM 상한의 합이다), 도달 불가를 근거로 남기는 대신 조건을 건다 — 비용이 0이다.
    const won = await prisma.qaMessage.updateMany({
      where: { id: p.assistantMessageId, status: 'RUNNING' },
      data: {
        content: answer,
        citations: citations.length > 0 ? (citations as unknown as Prisma.InputJsonValue) : Prisma.JsonNull,
        status: 'DONE',
        errorMessage: null,
      },
    })
    if (won.count === 0) {
      // 이미 누가 마감했다(사실상 고아 정리뿐이다). 답변을 버리는 쪽이 맞다 — 그 마감은
      // 환불까지 끝냈으므로, 여기서 덮어쓰면 과금 없는 답변이 된다.
      console.warn(
        `[${p.ctx}] 답변 생성은 끝났으나 message=${p.assistantMessageId}가 이미 RUNNING이 아니라 저장을 포기한다`,
      )
    }
  } catch (e) {
    console.error(`[${p.ctx}] 답변 생성 실패 message=${p.assistantMessageId} thread=${p.threadId}`, e)

    // 선차감분 환불(TOKEN plan만 실제로 원장에 되돌아간다 — usageMeter.ts `refundCharge`).
    // **응답이 이미 나간 뒤라 이 줄이 유일한 환불 지점이다.**
    //
    // **`reason`에 assistantMessageId를 붙이는 이유(task-032 §4)**: 이 경로가 동기였을
    // 때는 상관키가 없었고, 그 근거가 "요청 안에서 완결되므로 차감만 되고 아무도 마감해
    // 주지 않는 고아가 생기지 않는다"였다. 백그라운드로 옮긴 이 라운드가 그 전제를
    // 무효화한다 — 이제 이 줄과 아래 기록 사이에서 프로세스가 죽으면 "환불은 됐는데
    // RUNNING인 고아"가 남고, 사후 정리(`ask/orphanCleanup.ts`)가 그걸 못 알아보면
    // **같은 차감을 두 번 환불한다.** `TokenLedgerEntry`에는 QaMessage 연결이 없고
    // `reason`은 자유 문자열이라, 상관키를 여기 실어 스키마를 늘리지 않고 멱등 근거를
    // 만든다. 문자열을 직접 만들지 않고 `refundReasonFor`를 거치는 것이 핵심이다 —
    // 정리 쪽 조회(`orphanRefundReasonsFor('ASK', …)`)가 **같은 함수로** 만들어지므로
    // 포맷이 바뀌어도 양쪽이 함께 따라간다(usageMeter.ts "상관키 단일 출처" 절).
    await refundCharge(p.userId, p.charge, refundReasonFor('LLM_FAILED', p.assistantMessageId)).catch((refundErr) => {
      console.error(`[${p.ctx}] 답변 실패 환불 처리 중 오류 message=${p.assistantMessageId}`, refundErr)
    })

    // 환불 → 기록 **순서**는 분석 러너와 같다. 뒤집으면(기록 먼저) 그 사이 죽었을 때
    // "FAILED인데 환불 안 됨"이 남는데, 사후 정리는 RUNNING만 보므로 그건 아무도 찾지
    // 못하는 조용한 손실이 된다. 이 순서에서 생기는 중간 상태(환불됨+RUNNING)는 위
    // 상관키가 식별해 준다.
    await prisma.qaMessage
      .updateMany({
        where: { id: p.assistantMessageId, status: 'RUNNING' },
        data: { status: 'FAILED', errorMessage: classifyAskFailure(e) },
      })
      // 여기까지 실패하면 그 답변은 `RUNNING`에 갇힌다. 되돌릴 수단이 없으므로(작업 큐
      // 없음) 사후 식별이 가능하도록 id를 붙여 크게 남긴다 — 임계가 지나면 스레드 GET의
      // lazy sweep이 마감한다(이미 환불된 것은 상관키로 걸러진다).
      .catch((persistErr) => {
        console.error(
          `[${p.ctx}] 답변 실패 상태 기록 실패 — message=${p.assistantMessageId}가 RUNNING에 남는다`,
          persistErr,
        )
      })
  }
}
