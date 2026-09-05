/**
 * 템플릿 분석의 **요청 밖 실행부**(task-022 R1) — LLM 호출 → 스키마 검증 → 결과 영속화 →
 * 파생물 재생성. `POST /api/recordings/[id]/analyze`는 과금·`Analysis` 생성까지만 하고 이
 * 함수를 `await` 없이 시작한 뒤 즉시 202를 반환한다.
 *
 * ── 실행 모델: 왜 이 경로까지 fire-and-forget이 됐나 ─────────────────────────────
 *
 * 결론은 `whisper/pipeline.ts` 상단 "실행 모델"과 같지만(응답을 보낸 뒤에도 살아 있는
 * `next start` 프로세스 위에서 남은 Promise가 계속 실행된다), **여기까지 온 사정은 다르다.**
 * 분석은 원래 "진행률 개념이 없는 단발 호출"이라 동기로 두는 편이 단순하다고 판단했었다.
 * 그 전제를 깬 것은 값이 아니라 실측이다:
 *
 *  · 35분 강의 1건 분석 실측 **220.9초**(프롬프트 20,896자).
 *  · `llmBudget`이 프롬프트 길이에서 유도하는 상한 × 스키마 재시도 1회 = **최악 누적**이
 *    8,000자에서 592.5초, 20,896자에서 1,006.5초(task-021 4라운드 산출).
 *  · 그 앞단 nginx `proxy_read_timeout`은 600초다.
 *
 * 즉 **정상적으로 성공할 호출조차 요청 하나의 수명에 담기지 않는다.** 상한을 600초 안에
 * 들도록 낮추는 것은 성공했을 호출을 죽이는 선택이라, 이 건은 값 조정으로 풀리지 않는다.
 *
 * 부수 효과가 오히려 본론에 가깝다 — 220초 동안 브라우저 탭이 결과를 붙잡고 있을 필요가
 * 없어진다. 결과는 `Analysis` 행에 남으므로 탭을 닫았다 다시 열어도 이어서 볼 수 있다.
 *
 * **대가(전사와 동일)**: 작업 큐가 없는 MVP라 실행 중 프로세스가 재기동되면 그 분석은
 * `RUNNING`에 멈춘 채 복구되지 않는다. 전사가 이미 갖고 있던 한계를 분석 경로까지 넓힌
 * 것이고, 고아 `RUNNING` 정리는 별도 라운드로 남겼다(task-022 "알려진 한계").
 *
 * ── 실패는 여기서만 드러난다 ──────────────────────────────────────────────────
 *
 * 동기 응답이 사라졌으므로 task-021 R1-c가 만든 실패 분류(시간초과 / 스키마위반 / 그 밖)를
 * **`Analysis.errorMessage` 한 채널로 전부 실어야** 한다. 이전에는 분류의 헤드라인이 HTTP
 * 응답(`error` 한 줄)에, 상세가 `errorMessage`에 나뉘어 있었다 — 응답이 없어진 지금 헤드라인만
 * 버리면 사용자는 "형식 검증에 걸렸다"는 사실 자체를 잃는다(시간 초과는 재시도가 유효하고
 * 스키마 위반은 그렇지 않아서, 사용자가 취할 행동이 정반대다). 그래서 스키마 위반은
 * 헤드라인 + 위반 목록을 한 문자열로 합쳐 저장한다(`classifyAnalysisFailure`).
 */
import type { Prisma } from '@prisma/client'
import { prisma } from '@/lib/db'
import { LlmTimeoutError, type LlmMessage } from '@/lib/ai/llmClient'
import { runJsonAnalysis, AnalysisSchemaError } from '@/lib/ai/schemaValidate'
import { countPromptChars, resolveBackgroundLlmTimeoutMs } from '@/lib/ai/llmBudget'
import { regenerateRecordingDerivatives } from '@/lib/recordings/derivatives'
import { refundCharge, refundReasonFor, type ChargeSuccess } from '@/lib/billing/usageMeter'

/** 스키마 위반 저장문의 첫 줄. 위반 목록만으로는 "무엇이 잘못된 상황인지"가 전달되지 않는다. */
export const SCHEMA_FAILURE_HEADLINE =
  '분석 결과가 형식 검증을 통과하지 못했습니다. 아래 항목이 요청한 형식과 맞지 않습니다.'

export interface AnalysisJobParams {
  /** 라우트가 `status:'RUNNING'`으로 이미 만들어 둔 행 — 이 함수는 갱신만 한다. */
  analysisId: string
  recordingId: string
  templateId: string
  userId: string
  /** 라우트가 LLM 호출 전에 이미 선차감한 결과. 실패 시 이걸로 환불한다. */
  charge: ChargeSuccess
  messages: LlmMessage[]
  schema: object
  /** 로그 접두어에 쓰는 호출 경로 식별자. */
  ctx: string
}

/**
 * 실패를 사용자가 읽을 한국어 한 덩어리로 바꾼다 — `Analysis.errorMessage`에 그대로 저장되고
 * 분석 이력 카드가 이 문자열만 보여준다(비동기 전환 후 유일한 실패 채널).
 */
export function classifyAnalysisFailure(e: unknown): string {
  if (e instanceof LlmTimeoutError) {
    return `분석이 응답 시간 상한(${e.timeoutLabel})을 넘겨 중단됐습니다. 잠시 후 다시 시도해 주세요.`
  }
  if (e instanceof AnalysisSchemaError) {
    return [SCHEMA_FAILURE_HEADLINE, ...e.violations].join('\n')
  }
  // 원인을 특정할 근거가 없으면 아무것도 단정하지 않는다(task-021 R1-c).
  return '분석 중 오류가 발생했습니다'
}

/**
 * 절대 reject하지 않는 것을 목표로 한다 — 호출측이 `.catch()`를 붙이긴 하지만, 실패 처리
 * (환불 · `FAILED` 기록)가 이 함수 안에서 끝나야 "응답이 이미 나간 뒤의 실패"가 어디에도
 * 남지 않는 사태를 막을 수 있다.
 */
export async function runAnalysisJob(p: AnalysisJobParams): Promise<void> {
  try {
    const result = await runJsonAnalysis({
      messages: p.messages,
      schema: p.schema,
      callOpts: { temperature: 0.2 }, // 상한은 llmBudget이 프롬프트 길이에서 유도(task-021)
      // **백그라운드 예산(task-035)** — 기본 유도(`chatMessages`)는 생성 시간만 모델링해
      // 큐 대기가 빠져 있다. 이 경로는 이미 요청 밖이라 nginx 600초에 묶여 있지 않으므로
      // 앞선 한 건을 기다릴 수 있다(llmBudget.ts §백그라운드 천장).
      // **시도마다** 다시 계산하는 이유는 재시도 프롬프트가 1차보다 ≈9,000자 크기 때문이다 —
      // 1차 값을 재사용하면 더 큰 프롬프트에 더 작은 예산을 주게 된다.
      resolveTimeoutMs: (messages) => resolveBackgroundLlmTimeoutMs(countPromptChars(messages)),
    })

    await prisma.$transaction([
      prisma.analysis.update({
        where: { id: p.analysisId },
        data: { status: 'DONE', resultJson: result.data as Prisma.InputJsonValue, errorMessage: null },
      }),
      prisma.recording.update({ where: { id: p.recordingId }, data: { status: 'ANALYZED' } }),
    ])

    // vault 노트·KB 색인은 부가 기능이라 실패해도 Analysis는 DONE으로 남는다(task-005/008).
    // 동기 시절과 달리 여기서 `await`한다 — 이미 요청 밖이라 응답을 막지 않고, 이 함수가
    // 끝났다는 것이 "이 분석에 딸린 일이 전부 끝났다"와 같은 뜻이 된다.
    await regenerateRecordingDerivatives(p.recordingId, p.ctx).catch((e) => {
      console.error(`[${p.ctx}] 파생물 재생성 실패 recording=${p.recordingId}`, e)
    })
  } catch (e) {
    console.error(`[${p.ctx}] 분석 실패 analysis=${p.analysisId} template=${p.templateId}`, e)

    // 선차감분 환불(TOKEN plan만 실제로 원장에 되돌아간다 — usageMeter.ts `refundCharge` 참고).
    // **응답이 이미 나간 뒤라 이 줄이 유일한 환불 지점이다** — 여기서 빠지면 사용자 잔액이
    // 조용히 깎인 채 끝난다(task-022 R3).
    //
    // **`reason`에 analysisId를 붙이는 이유(task-025)**: 이 줄과 아래 기록 트랜잭션의
    // **순서** 때문에 고아 RUNNING에는 두 상태가 공존한다 — 여기서 죽으면 "환불 안 됨",
    // 여기는 성공하고 아래 트랜잭션만 실패하면 "이미 환불됨". 사후 정리(orphanCleanup)가
    // 그 둘을 구분하지 못하면 후자를 이중 환불한다. `TokenLedgerEntry`에는 analysisId
    // 연결이 없고 `reason`은 자유 문자열이라, 상관키를 여기 실어 스키마를 늘리지 않고
    // 멱등 근거를 만든다. 문자열을 직접 만들지 않고 `refundReasonFor`를 거치는 것이
    // 핵심이다 — 정리 쪽 조회(`orphanRefundReasonsFor`)가 **같은 함수로** 만들어지므로
    // 포맷이 바뀌어도 양쪽이 함께 따라간다(usageMeter.ts "상관키 단일 출처" 절).
    await refundCharge(p.userId, p.charge, refundReasonFor('LLM_FAILED', p.analysisId)).catch((refundErr) => {
      console.error(`[${p.ctx}] 분석 실패 환불 처리 중 오류 analysis=${p.analysisId}`, refundErr)
    })

    await prisma
      .$transaction([
        prisma.analysis.update({
          where: { id: p.analysisId },
          data: { status: 'FAILED', errorMessage: classifyAnalysisFailure(e) },
        }),
        // 재시도가 바로 가능하도록 TRANSCRIBED로 되돌린다(ANALYZING에 갇히지 않게).
        prisma.recording.update({ where: { id: p.recordingId }, data: { status: 'TRANSCRIBED' } }),
      ])
      // 여기까지 실패하면 그 분석은 `RUNNING`에 갇혀 클라이언트가 영원히 폴링한다. 되돌릴
      // 수단이 없으므로(작업 큐 없음) 사후 식별이 가능하도록 분석 id를 붙여 크게 남긴다.
      .catch((persistErr) => {
        console.error(
          `[${p.ctx}] 분석 실패 상태 기록 실패 — analysis=${p.analysisId}가 RUNNING에 남는다`,
          persistErr,
        )
      })
  }
}
