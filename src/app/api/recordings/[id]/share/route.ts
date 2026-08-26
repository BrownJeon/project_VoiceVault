/**
 * `/api/recordings/[id]/share` — task-009 "공유(멀티채널)" 절.
 *
 * - `GET`: 이 녹음의 `ShareLink` 목록(+`emailEnabled` 판정) — `ShareDialog.tsx`가 기존
 *   링크 관리(폐기 등)에 쓴다.
 * - `POST`: `{ action: 'preview' | 'send', channel, analysisId, recipient?, expiresInDays? }`.
 *   `preview`는 AI 포맷팅 결과만 돌려주고 `ShareLink`/`ShareLog`를 만들지 않지만(부작용
 *   없음), LLM 호출 자체는 발생하므로 `previewRateLimit.ts`(인메모리 느슨한 시간당 상한)로
 *   무한 반복 호출을 막는다(Reviewer 전체 감사 HIGH 지적 대응 — home-m4-api는
 *   `AI_API_KEY`를 프로젝트 전체가 공유해, preview 남용이 마인드맵·템플릿분석·Ask Q&A까지
 *   끌고 내려갈 수 있는 내부 가용성 문제였다). `send`는 `ShareLink` 생성 + 포맷팅 +
 *   `EMAIL` 채널 발송 + `ShareLog` 기록까지 한 번에 수행하고, `rateLimit.ts`(`ShareLog`
 *   기반)로 별도 상한을 적용한다.
 * - `PATCH`: `{ shareLinkId }` — 소유자만 폐기(`revokedAt` 설정, 멱등).
 *
 * `TELEGRAM`/`KAKAO`는 `SHARE_CHANNELS`에는 있지만 `isChannelImplemented`가 false를
 * 반환해 `POST`가 400으로 거부한다(task-009 "실제 발송 로직 없음" — UI가 아니라 서버가
 * 최종 게이트).
 */
import { NextResponse } from 'next/server'
import type { NextRequest } from 'next/server'
import { auth } from '@/lib/auth'
import { prisma } from '@/lib/db'
import { withUserLock } from '@/lib/vault/userLock'
import { generateShareToken } from '@/lib/share/token'
import { checkShareRateLimit } from '@/lib/share/rateLimit'
import { checkAndRecordPreviewAttempt } from '@/lib/share/previewRateLimit'
import { isValidEmailRecipient, previewEmail, sendEmailShare, isMailEnabled } from '@/lib/share/channels/email'
import { notifyFailed } from '@/lib/notify/result'
import { isChannelImplemented, SHARE_CHANNELS, type ShareChannelId, type ShareSourceData } from '@/lib/share/types'

export const dynamic = 'force-dynamic'

const EXPIRES_IN_DAYS_OPTIONS = new Set([1, 7, 30])

/** 공유 URL의 origin. 배포 환경에서는 `OAUTH_CALLBACK_BASE`(OAuth 콜백에도 쓰는 공개
 *  origin 설정, `.env.example` 참고)를 그대로 재사용한다 — 별도 SHARE_BASE_URL을 신설하지
 *  않는다. 값이 없으면(로컬 개발 등) 요청 origin으로 폴백한다. */
function getAppBaseUrl(req: NextRequest): string {
  const configured = process.env.OAUTH_CALLBACK_BASE?.trim()
  return configured ? configured.replace(/\/+$/, '') : req.nextUrl.origin
}

async function loadShareableAnalysis(recordingId: string, analysisId: string) {
  const analysis = await prisma.analysis.findUnique({
    where: { id: analysisId },
    include: { template: { select: { name: true } } },
  })
  if (!analysis || analysis.recordingId !== recordingId) return null
  if (analysis.status !== 'DONE' || analysis.resultJson == null) return null
  return analysis
}

export async function GET(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const session = await auth()
  if (!session) return NextResponse.json({ ok: false, error: 'unauthorized' }, { status: 401 })

  const { id } = await params
  const recording = await prisma.recording.findUnique({ where: { id } })
  if (!recording || recording.userId !== session.user.id) {
    return NextResponse.json({ ok: false, error: 'not found' }, { status: 404 })
  }

  const shareLinks = await prisma.shareLink.findMany({
    where: { recordingId: recording.id },
    orderBy: { createdAt: 'desc' },
  })

  const base = getAppBaseUrl(req)
  return NextResponse.json({
    ok: true,
    emailEnabled: isMailEnabled(),
    shareLinks: shareLinks.map((l) => ({
      id: l.id,
      url: `${base}/shared/${l.token}`,
      expiresAt: l.expiresAt,
      revokedAt: l.revokedAt,
      createdAt: l.createdAt,
    })),
  })
}

export async function PATCH(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const session = await auth()
  if (!session) return NextResponse.json({ ok: false, error: 'unauthorized' }, { status: 401 })

  const { id } = await params
  const body = (await req.json().catch(() => ({}))) as { shareLinkId?: unknown }
  const shareLinkId = typeof body.shareLinkId === 'string' ? body.shareLinkId : ''
  if (!shareLinkId) return NextResponse.json({ ok: false, error: 'shareLinkId가 필요합니다' }, { status: 400 })

  const link = await prisma.shareLink.findUnique({ where: { id: shareLinkId } })
  // recordingId까지 함께 확인해 URL의 [id]와 무관한 ShareLink를 조작할 수 없게 한다.
  if (!link || link.recordingId !== id || link.createdBy !== session.user.id) {
    return NextResponse.json({ ok: false, error: 'not found' }, { status: 404 })
  }

  // 멱등 — 이미 폐기된 링크를 다시 폐기해도 기존 revokedAt을 덮어쓰지 않는다.
  const updated = await prisma.shareLink.update({
    where: { id: shareLinkId },
    data: { revokedAt: link.revokedAt ?? new Date() },
  })

  return NextResponse.json({ ok: true, shareLink: updated })
}

export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const session = await auth()
  if (!session) return NextResponse.json({ ok: false, error: 'unauthorized' }, { status: 401 })

  const { id } = await params
  const body = (await req.json().catch(() => ({}))) as {
    action?: unknown
    channel?: unknown
    analysisId?: unknown
    recipient?: unknown
    expiresInDays?: unknown
  }

  const action = body.action === 'send' ? 'send' : body.action === 'preview' ? 'preview' : ''
  if (!action) return NextResponse.json({ ok: false, error: "action은 'preview' 또는 'send'여야 합니다" }, { status: 400 })

  const channelRaw = typeof body.channel === 'string' ? body.channel : ''
  if (!(SHARE_CHANNELS as readonly string[]).includes(channelRaw)) {
    return NextResponse.json({ ok: false, error: '지원하지 않는 채널입니다' }, { status: 400 })
  }
  const channel = channelRaw as ShareChannelId
  if (!isChannelImplemented(channel)) {
    return NextResponse.json({ ok: false, error: `${channel} 채널은 아직 준비 중입니다` }, { status: 400 })
  }

  const analysisId = typeof body.analysisId === 'string' ? body.analysisId : ''
  if (!analysisId) return NextResponse.json({ ok: false, error: 'analysisId가 필요합니다' }, { status: 400 })

  const recording = await prisma.recording.findUnique({ where: { id } })
  if (!recording || recording.userId !== session.user.id) {
    return NextResponse.json({ ok: false, error: 'not found' }, { status: 404 })
  }

  const analysis = await loadShareableAnalysis(recording.id, analysisId)
  if (!analysis) {
    return NextResponse.json({ ok: false, error: '공유 가능한(완료된) 분석 결과를 찾을 수 없습니다' }, { status: 404 })
  }

  // preview — ShareLink/ShareLog는 만들지 않지만 LLM 호출은 발생한다. 인메모리 느슨한
  // 상한으로 무한 반복 호출을 막는다(Reviewer HIGH 지적 대응, previewRateLimit.ts 참고).
  if (action === 'preview') {
    const previewDecision = checkAndRecordPreviewAttempt(session.user.id)
    if (!previewDecision.allowed) {
      return NextResponse.json({ ok: false, error: '미리보기 요청이 너무 잦습니다. 잠시 후 다시 시도하세요.' }, { status: 429 })
    }

    // 실제 링크는 send 시점에만 생성되므로 아직 발급되지 않았음을 명시하는 자리표시자를
    // shareUrl로 넣는다.
    const source: ShareSourceData = {
      recordingTitle: recording.title,
      recordingCreatedAt: recording.createdAt,
      templateName: analysis.template.name,
      resultJson: analysis.resultJson,
      shareUrl: `${getAppBaseUrl(req)}/shared/(발송 시 발급되는 실제 링크로 대체됩니다)`,
    }
    try {
      const content = await previewEmail(source)
      return NextResponse.json({ ok: true, preview: content })
    } catch (e) {
      console.error(`[api/recordings/${id}/share] 미리보기 포맷팅 실패`, e)
      return NextResponse.json({ ok: false, error: '미리보기 생성에 실패했습니다' }, { status: 502 })
    }
  }

  // send
  const recipient = typeof body.recipient === 'string' ? body.recipient.trim() : ''
  if (!recipient || !isValidEmailRecipient(recipient)) {
    return NextResponse.json({ ok: false, error: '올바른 수신자 이메일 주소가 아닙니다' }, { status: 400 })
  }

  let expiresAt: Date | null = null
  if (body.expiresInDays !== undefined && body.expiresInDays !== null) {
    const n = Number(body.expiresInDays)
    if (!EXPIRES_IN_DAYS_OPTIONS.has(n)) {
      return NextResponse.json({ ok: false, error: 'expiresInDays는 1, 7, 30 중 하나여야 합니다' }, { status: 400 })
    }
    expiresAt = new Date(Date.now() + n * 24 * 60 * 60 * 1000)
  }

  // "빈도 확인 → ShareLink/ShareLog 생성" 구간 전체를 사용자 단위로 직렬화한다 —
  // knowledge-sources POST의 withUserLock과 동일한 이유(TOCTOU로 카운트 우회 방지,
  // rateLimit.ts 파일 헤더 주석 참고).
  const outcome = await withUserLock(`share:${session.user.id}`, async () => {
    const decision = await checkShareRateLimit(session.user.id)
    if (!decision.allowed) {
      return { limited: true as const, blockedBy: decision.blockedBy }
    }

    const shareLink = await prisma.shareLink.create({
      data: {
        token: generateShareToken(),
        recordingId: recording.id,
        createdBy: session.user.id,
        expiresAt,
      },
    })
    const shareUrl = `${getAppBaseUrl(req)}/shared/${shareLink.token}`

    const source: ShareSourceData = {
      recordingTitle: recording.title,
      recordingCreatedAt: recording.createdAt,
      templateName: analysis.template.name,
      resultJson: analysis.resultJson,
      shareUrl,
    }

    // sendEmailShare는 예외를 던지지 않는 게 정상 계약이지만, formatForEmail이 재시도까지
    // 실패하면 AnalysisSchemaError를 던진다 — 그 경우도 ShareLog에 FAILED로 남긴다
    // (throw로 응답이 끊겨 로그가 안 남는 것보다 낫다, T-007 교훈과 같은 취지).
    let result
    try {
      result = await sendEmailShare(recipient, source)
    } catch (e) {
      console.error(`[api/recordings/${id}/share] 발송 중 오류`, e)
      result = notifyFailed('포맷팅 또는 발송 중 오류가 발생했습니다')
    }

    const status = result.ok ? 'SENT' : result.skipped ? 'SKIPPED' : 'FAILED'
    await prisma.shareLog.create({
      data: {
        userId: session.user.id,
        recordingId: recording.id,
        channel,
        recipientRef: recipient,
        shareLinkId: shareLink.id,
        status,
      },
    })

    return { limited: false as const, shareLink, shareUrl, result, status }
  })

  if (outcome.limited) {
    const scopeLabel = outcome.blockedBy === 'HOUR' ? '시간당' : '일당'
    return NextResponse.json({ ok: false, error: `발송 빈도 제한을 초과했습니다(${scopeLabel} 상한)` }, { status: 429 })
  }

  return NextResponse.json({
    ok: outcome.result.ok,
    shareLink: { id: outcome.shareLink.id, url: outcome.shareUrl, expiresAt: outcome.shareLink.expiresAt },
    sendStatus: outcome.status,
    sendError: outcome.result.ok ? undefined : outcome.result.error,
  })
}
