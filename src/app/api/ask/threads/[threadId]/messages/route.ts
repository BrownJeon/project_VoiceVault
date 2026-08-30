/**
 * POST /api/ask/threads/[threadId]/messages — Ask Q&A 메시지 생성.
 *
 * 흐름(task-008 지시 그대로): scope 필터 구성 → `kbClient.kbSearch()`(`/v1/kb/docs.voicevault/
 * search` 직접 호출, `kb_collections` 자동주입 절대 미사용 — `kbClient.ts`/`llmClient.ts`
 * 상단 주석 참고) → 출처 컨텍스트 조립(`askPrompt.buildAskMessages`) → `llmClient.chatMessages`
 * 로 답변 생성 → 답변에서 `[출처N]` 인용 파싱 → `QaMessage.citations`에 저장.
 *
 * **장애 격리(task-008 "완료 기준")**: KB 검색이 실패해도(home-m4-api/Qdrant 장애) 출처
 * 없음으로 폴백해 LLM 호출은 계속 시도한다. LLM 호출 자체가 실패하면(같은 home-m4-api가
 * 완전히 죽은 경우 등) 사용자 메시지는 그대로 저장한 채 502를 반환한다(analyze route의
 * "Analysis FAILED로 남기고 재시도 가능하게" 패턴과 동일 — 사용자의 입력을 잃지 않는다).
 * 두 경우 모두 Ask Q&A 하나만 저하될 뿐, 다른 기능(업로드·분석·검색 등)은 이 라우트의
 * 실패와 무관하게 계속 정상 동작한다.
 *
 * 질의 처리 시작 전 `checkAndCharge(userId, 'ASK')`(task-010)로 선차감하고, 잔액 부족 시
 * 402로 거부한다(이 경우 사용자 메시지조차 저장하지 않는다). LLM 호출이 실패하면 선차감분을
 * 환불한다.
 */
import { NextResponse } from 'next/server'
import type { NextRequest } from 'next/server'
import { Prisma } from '@prisma/client'
import { auth } from '@/lib/auth'
import { prisma } from '@/lib/db'
import { kbSearch, ASK_KB_COLLECTION, type KbSearchHit } from '@/lib/ai/kbClient'
import { chatMessages, type LlmMessage } from '@/lib/ai/llmClient'
import { hitsToSources, buildAskMessages, parseCitedIndices, buildCitations } from '@/lib/ai/askPrompt'
import { resolveAskScope, scopeToKbFilter } from '../../../_lib/scope'
import { checkAndCharge, refundCharge, refundReasonPlain } from '@/lib/billing/usageMeter'

export const dynamic = 'force-dynamic'

const MAX_QUESTION_CHARS = 4000 // home-m4-api SearchRequest.query와 동일 상한(app/routes/kb.py)
const KB_TOP_K = 6
const HISTORY_TURNS = 3 // 직전 N턴(=메시지 최대 2*N개)만 대화 맥락으로 포함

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

  // 질의 처리 시작 전 선차감(task-010 analyst 산출물4) — 이 시점 이후에야 스레드/메시지에
  // 손을 댄다. 거부되면 아무 DB 부수효과 없이 402로 끝난다(사용자 입력조차 저장하지 않음 —
  // "돈이 안 든 시도"이므로 재입력을 요구해도 무리가 없다는 판단).
  const charge = await checkAndCharge(session.user.id, 'ASK')
  if (!charge.allowed) return NextResponse.json(charge.body, { status: charge.status })

  const scopeResult = await resolveAskScope(body.scope, session.user.id)
  if (!scopeResult.ok) return NextResponse.json({ ok: false, error: scopeResult.error }, { status: 400 })
  const kbFilter = scopeToKbFilter(scopeResult.scope)

  // 직전 대화 맥락(있으면) — 이번 질문 저장 전 시점 기준.
  const priorMessages = await prisma.qaMessage.findMany({
    where: { threadId },
    orderBy: { createdAt: 'desc' },
    take: HISTORY_TURNS * 2,
    select: { role: true, content: true },
  })
  const history: LlmMessage[] = [...priorMessages]
    .reverse()
    .map((m) => ({ role: m.role === 'ASSISTANT' ? 'assistant' : 'user', content: m.content }))

  const [userMessage] = await prisma.$transaction([
    prisma.qaMessage.create({ data: { threadId, role: 'USER', content } }),
    prisma.qaThread.update({ where: { id: threadId }, data: { updatedAt: new Date() } }),
  ])

  // 스레드 첫 메시지면 제목을 질문 앞부분으로 자동 채운다(UX 편의 — task 지시엔 없으나
  // 빈 제목 목록보다 명확하다는 developer 판단).
  if (!thread.title) {
    await prisma.qaThread.update({ where: { id: threadId }, data: { title: content.slice(0, 60) } })
  }

  let hits: KbSearchHit[] = []
  try {
    hits = await kbSearch(ASK_KB_COLLECTION, content, { topK: KB_TOP_K, filter: kbFilter })
  } catch (e) {
    // 출처 없음 폴백 — task-008 "완료 기준" 장애 격리 그대로. LLM 호출은 계속 시도한다.
    console.error(`[api/ask/threads/${threadId}/messages] KB 검색 실패 — 출처 없음으로 폴백`, e)
  }

  const sources = hitsToSources(hits)
  const messages = buildAskMessages(content, sources, history)

  let answer: string
  try {
    // 상한은 llmBudget이 프롬프트 길이에서 유도한다(task-021) — 이 경로의 60초 고정값도
    // 관측 최대(80.8초)보다 짧아서 같은 계열의 헛실패를 낼 수 있는 형태였다.
    answer = await chatMessages(messages, { temperature: 0.2 })
  } catch (e) {
    console.error(`[api/ask/threads/${threadId}/messages] LLM 응답 생성 실패`, e)
    // 선차감분 환불 — 사용자 메시지는 이미 저장됐지만(위 "사용자의 입력을 잃지 않는다"
    // 주석) 답변 생성 자체는 실패했으므로 과금은 되돌린다.
    //
    // **여기만 상관키 없는 `reason`을 쓴다(task-025, 의도된 것)**: 전사·분석과 달리 이
    // 경로는 요청 안에서 동기 실행되므로 "차감됐는데 아무도 마감해 주지 않는 고아"가 생기지
    // 않는다 — 사후 정리 대상이 아니라 붙일 상관키도, 멱등 키가 필요한 이유도 없다.
    // 접미사가 없어 orphanCleanup의 `in` 목록 어느 값과도 정확히 일치하지 않으므로 그쪽
    // 판정에 끼어들지도 않는다. 접두어만은 `refundReasonPlain`으로 같은 출처에서 가져와,
    // 이 프로젝트에 `REFUND_` 리터럴이 usageMeter.ts 밖에 하나도 남지 않게 한다.
    await refundCharge(session.user.id, charge, refundReasonPlain('LLM_FAILED')).catch((refundErr) => {
      console.error(`[api/ask/threads/${threadId}/messages] LLM 실패 환불 처리 중 오류`, refundErr)
    })
    return NextResponse.json(
      { ok: false, error: 'AI 응답 생성에 실패했습니다. 잠시 후 다시 시도해 주세요.', userMessage },
      { status: 502 },
    )
  }

  const citedIndices = parseCitedIndices(answer)
  const citations = buildCitations(sources, citedIndices)

  const assistantMessage = await prisma.qaMessage.create({
    data: {
      threadId,
      role: 'ASSISTANT',
      content: answer,
      citations: citations.length > 0 ? (citations as unknown as Prisma.InputJsonValue) : Prisma.JsonNull,
    },
  })

  return NextResponse.json({ ok: true, userMessage, assistantMessage })
}
