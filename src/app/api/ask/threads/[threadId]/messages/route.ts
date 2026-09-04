/**
 * POST /api/ask/threads/[threadId]/messages — Ask Q&A 질문 접수 → 답변 **시작**.
 *
 * 흐름(task-008 지시)은 그대로다: scope 필터 구성 → `kbClient.kbSearch()`(`/v1/kb/
 * docs.voicevault/search` 직접 호출, `kb_collections` 자동주입 절대 미사용 — `kbClient.ts`/
 * `llmClient.ts` 상단 주석 참고) → 출처 컨텍스트 조립(`askPrompt.buildAskMessages`) →
 * `llmClient.chatMessages`로 답변 생성 → `[출처N]` 파싱 → `QaMessage.citations` 저장.
 * **다만 그 흐름이 요청 안에서 돌지 않는다.**
 *
 * ## 비동기 실행(task-032)
 *
 * 이 핸들러가 요청 안에서 하는 일은 검증 · scope 해석 · 선차감 · 메시지 2행(질문 `DONE` +
 * 답변 `RUNNING`, 내용 빈 문자열) 생성까지고, KB 검색부터는 `runAskJob`을 `await` 없이
 * 시작한 뒤 **202 Accepted**로 즉시 반환한다. 이유·대가는 `lib/ask/askRunner.ts` 상단
 * "실행 모델" 주석에 있다(요약: 동기 실행에서는 탭을 닫는 순간 이미 차감된 답변이 사라졌다).
 *
 * **201이 아니라 202인 이유**: 이 응답이 만들어 놓은 것은 결과가 아니라 *예약*이다. 돌려주는
 * `assistantMessage`는 `content`가 빈 `RUNNING` 행이고, 클라이언트는 **반드시 폴링해야**
 * 답변을 얻는다 — 그 사실을 상태 코드 자체가 말하게 두는 편이 낫다(`analyze/route.ts`가
 * 같은 이유로 202를 쓴다. 그쪽 주석의 201/202 대비 근거가 그대로 적용된다).
 *
 * ## 중복 실행 방지
 *
 * 즉시 반환하면 같은 스레드에 대해 버튼 연타·다중 탭으로 질문이 겹칠 수 있다 — 겹치면
 * 과금이 두 번 되고 두 답변이 서로의 맥락 없이 교차한다. 그래서 "RUNNING 조회 → 선차감 →
 * 메시지 생성"을 `withUserLock('ask:<threadId>')`으로 묶어 한 번에 하나만 통과시키고,
 * **시효(`ASK_STALL_MS`) 안의** RUNNING이면 **409**로 거절한다(거절이므로 과금도 하지
 * 않는다 — 따라서 환불할 것도 없다).
 *
 * **고아 RUNNING은 거절하지 않고 마감한다**: 시효를 넘긴 RUNNING은 고아다(답변의 최악 합법
 * 실행시간이 검색·LLM 상한의 합으로 결정적이다 — `ask/orphanCleanup.ts`의 `ASK_STALL_MS`).
 * 그런 행을 존재만으로 거절하면 재기동 한 번에 **그 스레드가 영원히 잠긴다** — 분석이
 * task-025에서 고친 "409 영구 차단"과 같은 결함이라, 같은 처방을 처음부터 적용한다.
 *
 * **락의 한계**: `withUserLock`은 프로세스 로컬이다. `ecosystem.config.js`가 Next.js를
 * `instances: 1`로 띄우므로 현재 배포 토폴로지에서는 충분하지만, 다중 인스턴스로 가면 이
 * 가드는 DB 유니크 제약이나 분산 락으로 교체해야 한다(`analyze/route.ts`와 같은 조건).
 *
 * ## 장애 격리(task-008 "완료 기준")는 러너로 옮겨갔다
 *
 * KB 검색 실패 시 출처 없음 폴백, LLM 실패 시 환불 — 둘 다 `runAskJob` 안에서 끝난다.
 * 실패는 이제 502 응답이 아니라 그 답변 행의 `status='FAILED'` + `errorMessage`로 전달된다.
 */
import { NextResponse } from 'next/server'
import type { NextRequest } from 'next/server'
import type { QaMessage } from '@prisma/client'
import { auth } from '@/lib/auth'
import { prisma } from '@/lib/db'
import type { LlmMessage } from '@/lib/ai/llmClient'
import { runAskJob } from '@/lib/ask/askRunner'
import { ASK_STALL_MS, finalizeOrphanAskMessage } from '@/lib/ask/orphanCleanup'
import { withUserLock } from '@/lib/vault/userLock'
import { resolveAskScope, scopeToKbFilter } from '../../../_lib/scope'
import { checkAndCharge } from '@/lib/billing/usageMeter'
import type { ChargeDenied, ChargeSuccess } from '@/lib/billing/usageMeter'

export const dynamic = 'force-dynamic'

const MAX_QUESTION_CHARS = 4000 // home-m4-api SearchRequest.query와 동일 상한(app/routes/kb.py)
const HISTORY_TURNS = 3 // 직전 N턴(=메시지 최대 2*N개)만 대화 맥락으로 포함

/** 같은 스레드에 대한 "중복 검사 → 과금 → 메시지 생성" 임계구역 키. `analyze:`·`recording:`·
 *  `moc:`과 다른 키이고, 이 구간 안에서 다른 락을 잡지 않아 교착이 없다. */
export function askLockKey(threadId: string): string {
  return `ask:${threadId}`
}

type StartOutcome =
  | { kind: 'started'; userMessage: QaMessage; assistantMessage: QaMessage; charge: ChargeSuccess }
  | { kind: 'duplicate'; messageId: string }
  | { kind: 'denied'; charge: ChargeDenied }

async function loadOwnedThread(threadId: string, userId: string) {
  const thread = await prisma.qaThread.findUnique({ where: { id: threadId } })
  if (!thread || thread.userId !== userId) return null
  return thread
}

export async function POST(req: NextRequest, { params }: { params: Promise<{ threadId: string }> }) {
  const session = await auth()
  if (!session) return NextResponse.json({ ok: false, error: 'unauthorized' }, { status: 401 })
  if (session.user.role !== 'OWNER') {
    return NextResponse.json({ ok: false, error: 'Ask Q&A는 OWNER 전용 기능입니다' }, { status: 403 })
  }

  const { threadId } = await params
  const thread = await loadOwnedThread(threadId, session.user.id)
  if (!thread) return NextResponse.json({ ok: false, error: 'not found' }, { status: 404 })

  const body = (await req.json().catch(() => ({}))) as { content?: unknown; scope?: unknown }
  const content = typeof body.content === 'string' ? body.content.trim() : ''
  if (!content) return NextResponse.json({ ok: false, error: 'content는 필수입니다' }, { status: 400 })
  if (content.length > MAX_QUESTION_CHARS) {
    return NextResponse.json({ ok: false, error: `질문은 ${MAX_QUESTION_CHARS}자를 초과할 수 없습니다` }, { status: 400 })
  }

  // scope 해석(소유권 재확인 포함)은 **선차감보다 앞이다.** 동기 시절에는 차감 뒤에 있어서
  // 잘못된 scope.id 하나로 400을 받으면 차감만 되고 환불 경로가 없었다(고칠 김에 순서를
  // 바로잡았다 — 라우트의 나머지 검증들과 같은 자리로 옮긴 것뿐이라 정상 경로는 불변).
  const scopeResult = await resolveAskScope(body.scope, session.user.id)
  if (!scopeResult.ok) return NextResponse.json({ ok: false, error: scopeResult.error }, { status: 400 })
  const kbFilter = scopeToKbFilter(scopeResult.scope)

  // 직전 대화 맥락 — 이번 질문 저장 **전** 시점 기준.
  // `status: 'DONE'`으로 좁히는 이유: 실패한 답변은 `content`가 빈 문자열이라(러너가 채우지
  // 못했다) 그대로 넣으면 LLM에게 "빈 답변을 한 적이 있다"는 거짓 맥락을 준다. 기존 행은
  // 스키마 기본값이 `DONE`이라 이 필터에 그대로 걸린다(백필 없음).
  const priorMessages = await prisma.qaMessage.findMany({
    where: { threadId, status: 'DONE' },
    orderBy: { createdAt: 'desc' },
    take: HISTORY_TURNS * 2,
    select: { role: true, content: true },
  })
  const history: LlmMessage[] = [...priorMessages]
    .reverse()
    .map((m) => ({ role: m.role === 'ASSISTANT' ? 'assistant' : 'user', content: m.content }))

  // ── 임계구역 ────────────────────────────────────────────────────────────────
  // 중복 검사와 RUNNING 생성 사이에 다른 요청이 끼어들면 가드가 무의미해진다(둘 다 "없음"을
  // 보고 둘 다 차감·생성). await 경계마다 실제로 벌어질 수 있는 창이라 락으로 닫는다.
  const outcome = await withUserLock<StartOutcome>(askLockKey(threadId), async () => {
    const running = await prisma.qaMessage.findFirst({
      where: { threadId, role: 'ASSISTANT', status: 'RUNNING' },
      select: { id: true, createdAt: true },
      orderBy: { createdAt: 'desc' },
    })
    if (running) {
      // 시효 안이면 살아 있을 가능성이 있으므로 409로 거절한다(거절이라 과금 없음).
      if (Date.now() - running.createdAt.getTime() <= ASK_STALL_MS) {
        return { kind: 'duplicate', messageId: running.id }
      }
      // 시효를 넘긴 RUNNING은 고아다. **409 영구 차단이 가드에서 태어나므로 가드에서 죽인다**
      // — 여기서 마감(+환불)하고 그대로 통과시킨다. 이 자리는 임계구역 **안**이라 마감 →
      // 선차감 → 새 RUNNING 생성이 같은 스레드의 다른 질문과 직렬화된다.
      //
      // 반환값을 보지 않는 이유: `already-finalized`는 sweep이 한발 앞서 정리했다는 뜻이고,
      // 어느 쪽이든 "이제 RUNNING이 아니다"라는 결론은 같다.
      // throw는 일부러 전파한다(라우트 500) — 그 시점 DB가 앓고 있다는 뜻이라, 마감되지 않은
      // 옛 RUNNING 옆에 새 RUNNING을 하나 더 만드는 어중간한 상태를 만들지 않는다.
      await finalizeOrphanAskMessage({ messageId: running.id, userId: session.user.id })
    }

    // 질의 처리 시작 전 선차감(task-010 analyst 산출물4) — 이 시점 이후에야 메시지에 손을
    // 댄다. 거부되면 아무 DB 부수효과 없이 402로 끝난다(사용자 입력조차 저장하지 않음 —
    // "돈이 안 든 시도"이므로 재입력을 요구해도 무리가 없다는 판단).
    const charge = await checkAndCharge(session.user.id, 'ASK')
    if (!charge.allowed) return { kind: 'denied', charge }

    // 질문·답변 두 행과 스레드 갱신을 한 트랜잭션으로 쓴다 — 질문만 남고 답변 행이 없는
    // 중간 상태가 생기면 그 질문은 영원히 답을 기다리는 유령이 된다(폴링 대상도 없다).
    // 스레드 첫 메시지면 제목을 질문 앞부분으로 자동 채운다(task-008 이래의 UX 편의. 별도
    // update였던 것을 같은 트랜잭션 안으로 넣었다 — 쿼리 1개가 줄고 의미는 같다).
    const [userMessage, assistantMessage] = await prisma.$transaction([
      prisma.qaMessage.create({ data: { threadId, role: 'USER', content, status: 'DONE' } }),
      prisma.qaMessage.create({ data: { threadId, role: 'ASSISTANT', content: '', status: 'RUNNING' } }),
      prisma.qaThread.update({
        where: { id: threadId },
        data: { updatedAt: new Date(), ...(thread.title ? {} : { title: content.slice(0, 60) }) },
      }),
    ])
    return { kind: 'started', userMessage, assistantMessage, charge }
  })

  if (outcome.kind === 'duplicate') {
    return NextResponse.json(
      {
        ok: false,
        error: '이 대화의 답변이 아직 생성 중입니다. 완료되면 화면에 표시됩니다.',
        messageId: outcome.messageId,
      },
      { status: 409 },
    )
  }
  if (outcome.kind === 'denied') {
    return NextResponse.json(outcome.charge.body, { status: outcome.charge.status })
  }

  // fire-and-forget — 여기서 `await`하면 이 라운드의 전제가 통째로 무너진다(askRunner.ts
  // 상단 "실행 모델"). `runAskJob`은 자체적으로 실패를 삼켜 환불·FAILED 기록까지 끝내므로
  // 이 `.catch`는 그 실패 처리마저 실패했을 때의 마지막 backstop이다(unhandledRejection 방지).
  void runAskJob({
    assistantMessageId: outcome.assistantMessage.id,
    threadId,
    userId: session.user.id,
    charge: outcome.charge,
    question: content,
    kbFilter,
    history,
    ctx: `api/ask/threads/${threadId}/messages`,
  }).catch((e) => {
    console.error(
      `[api/ask/threads/${threadId}/messages] 답변 백그라운드 실행 실패 message=${outcome.assistantMessage.id}`,
      e,
    )
  })

  return NextResponse.json(
    { ok: true, userMessage: outcome.userMessage, assistantMessage: outcome.assistantMessage },
    { status: 202 },
  )
}
