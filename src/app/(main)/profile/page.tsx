/**
 * /profile — 계정 프로필·결제 표기·데이터 주권. task-023 라운드 D(항목 1) 사양 §1.
 *
 * 다른 목록 페이지와 같은 관례로 **서버 컴포넌트가 prisma를 직접 조회**한다(별도 조회 API를
 * 만들지 않는다). 상단 네비가 상주하는 최상위 화면이라 `BackLink` 대상이 아니다(§1-1).
 *
 * ## 없는 값을 있어 보이게 만들지 않는다 (§2-1)
 *
 * 화면의 숫자는 전부 실데이터 5원천에서만 나온다: VVT 잔액(`tokenLedger`) · 구독
 * (`Subscription`) · 결제 내역(`PaymentOrder`) · 사용량(`UsageEvent`) · 집행 쿼터
 * (`PLAN_QUOTAS`). 가격표·요금제 소개는 만들지 않는다 — `portone.ts`에 확정 가격 상수가
 * 없고(amountKrw는 호출 인자) 실 가격 확정은 사용자 몫이라 task-010이 명시했다.
 * 현재 `Subscription`·`TokenLedgerEntry`가 0건이라 이 화면이 **빈 상태로 보이는 것이
 * 정직한 상태**다.
 *
 * ## 구독 상태는 읽기 전용 판정이다 (§2-3)
 *
 * `resolveEffectiveState`는 lazy 전이 시 **DB를 쓴다**. "상태 전이는 웹훅 처리기 +
 * usageMeter 두 곳에서만"이라는 `subscription.ts`의 계약을 조회 한 번으로 깨뜨리지 않기
 * 위해, 이 페이지는 순수 함수 `computeEffectiveState`만 호출한다.
 */
import fs from 'node:fs/promises'
import path from 'node:path'
import { redirect } from 'next/navigation'
import { auth } from '@/lib/auth'
import { prisma } from '@/lib/db'
import { getOriginalPath } from '@/lib/storage'
import { getTokenBalance } from '@/lib/billing/tokenLedger'
import { PLAN_QUOTAS, computeEffectiveState, periodStart } from '@/lib/billing/subscription'
import { MAX_EXPORT_AUDIO_BYTES, formatBytes, subscriptionStateLabel } from '@/lib/export/profileExport'
import AccountPanel from './AccountPanel.client'
import NameForm from './NameForm.client'
import DataPanel from './DataPanel.client'

export const dynamic = 'force-dynamic'

const THIRTY_DAYS_MS = 30 * 24 * 60 * 60 * 1000

const PAYMENT_KIND_LABEL: Record<string, string> = {
  TOKEN_PACK: '토큰 충전',
  SUB_INIT: '정기권 결제',
  SUB_RENEWAL: '정기권 갱신',
}

const PAYMENT_STATUS_LABEL: Record<string, string> = {
  CREATED: '대기',
  PAID: '완료',
  FAILED: '실패',
  CANCELLED: '취소',
}

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="flex flex-col gap-3 rounded-lg border border-border bg-surface p-5">
      <h2 className="text-sm font-semibold text-fg">{title}</h2>
      {children}
    </section>
  )
}

export default async function ProfilePage() {
  const session = await auth()
  if (!session) redirect('/login')
  const userId = session.user.id

  // `auth()`는 image를 select하지 않으므로(auth.ts:36) 여기서 직접 읽는다 — auth.ts는 건드리지 않는다(§1-2).
  const user = await prisma.user.findUnique({
    where: { id: userId },
    select: { id: true, email: true, name: true, image: true, role: true, plan: true, createdAt: true },
  })
  if (!user) redirect('/login')

  const isOwner = user.role === 'OWNER'
  const now = new Date()

  const subscription = await prisma.subscription.findUnique({ where: { userId } })
  const usageRows = await prisma.usageEvent.groupBy({
    by: ['type'],
    where: { userId, createdAt: { gte: new Date(now.getTime() - THIRTY_DAYS_MS) } },
    _sum: { quantity: true },
    _count: { _all: true },
  })
  const paymentOrders = await prisma.paymentOrder.findMany({
    where: { userId },
    orderBy: { createdAt: 'desc' },
    take: 20,
  })

  const [recordingCount, knowledgeSourceCount, notebookCount, tagCount] = [
    await prisma.recording.count({ where: { userId } }),
    await prisma.knowledgeSource.count({ where: { userId } }),
    await prisma.notebook.count({ where: { userId } }),
    await prisma.tag.count({ where: { userId } }),
  ]

  // "진행 중"의 정의는 폴링 계약(`progressStages.shouldContinuePolling`)과 같은 기준을 쓴다 —
  // 전사는 Recording.status(UPLOADED|TRANSCRIBING), 분석은 Analysis.status(RUNNING).
  const runningTranscribeCount = await prisma.recording.count({
    where: { userId, status: { in: ['UPLOADED', 'TRANSCRIBING'] } },
  })
  const runningAnalysisCount = await prisma.analysis.count({
    where: { status: 'RUNNING', recording: { userId } },
  })

  // 음성 원본 실측 합계 — 「음성 원본 포함 (약 {size})」에 들어갈 값(§7). 추정하지 않고 stat한다.
  const audioRecordings = await prisma.recording.findMany({
    where: { userId },
    select: { id: true, storagePath: true },
  })
  let audioBytes = 0
  for (const rec of audioRecordings) {
    const ext = path.extname(rec.storagePath ?? '')
    if (!/^\.[A-Za-z0-9]{1,8}$/.test(ext)) continue
    const stat = await fs.stat(getOriginalPath(userId, rec.id, ext)).catch(() => null)
    if (stat?.isFile()) audioBytes += stat.size
  }

  const sttMinutes = Math.round(usageRows.find((r) => r.type === 'STT')?._sum.quantity ?? 0)
  const llmCount = usageRows.find((r) => r.type === 'LLM')?._count._all ?? 0
  const askCount = usageRows.find((r) => r.type === 'ASK')?._count._all ?? 0

  // MEMBER 충전형에서만 의미가 있다 — OWNER는 과금 경로 밖이라 잔액 표기가 오히려 거짓이 된다(§2-2).
  const isTokenPlan = !isOwner && user.plan !== 'SUBSCRIPTION'
  const tokenBalance = isTokenPlan ? await getTokenBalance(userId) : null

  const isSubscriptionPlan = !isOwner && user.plan === 'SUBSCRIPTION'
  const effectiveState = computeEffectiveState(subscription, now)
  const quota = subscription?.planCode ? (PLAN_QUOTAS[subscription.planCode] ?? null) : null
  let quotaUsed: number | null = null
  if (isSubscriptionPlan && subscription && quota != null) {
    const agg = await prisma.usageEvent.aggregate({
      _sum: { costTokens: true },
      where: { userId, createdAt: { gte: periodStart(subscription, now) } },
    })
    quotaUsed = agg._sum.costTokens ?? 0
  }

  return (
    <main className="mx-auto flex w-full max-w-2xl flex-1 flex-col gap-6 px-4 py-6 sm:py-10">
      <h1 className="text-xl font-semibold text-fg">내 프로필</h1>

      <AccountPanel email={user.email} name={user.name} image={user.image} />

      <Section title="프로필">
        <NameForm initialName={user.name ?? ''} />
      </Section>

      <Section title="요금제·사용량">
        {isOwner && (
          <div className="flex flex-col gap-2">
            <span className="inline-flex w-fit rounded-full bg-surface-muted px-3 py-1 text-xs font-medium text-fg-muted">
              OWNER — 과금 면제
            </span>
            <p className="text-sm text-fg-muted">소유자 계정은 사용량 제한 없이 모든 기능을 사용할 수 있습니다.</p>
          </div>
        )}

        {isTokenPlan && (
          <div className="flex flex-col gap-1">
            <p className="text-sm font-medium text-fg">충전형(선불 토큰)</p>
            <p className="text-sm text-fg-muted">보유 토큰: {tokenBalance ?? 0} VVT</p>
          </div>
        )}

        {isSubscriptionPlan && (
          <div className="flex flex-col gap-1">
            {subscription?.planCode && <p className="text-sm font-medium text-fg">정기권: {subscription.planCode}</p>}
            <p className="text-sm text-fg-muted">
              {subscriptionStateLabel(effectiveState, subscription?.cancelAtPeriodEnd ?? false)}
            </p>
            {quota != null && quotaUsed != null && (
              <p className="text-sm text-fg-muted">
                이번 주기 사용량: {quotaUsed} / {quota} VVT
              </p>
            )}
          </div>
        )}

        <div className="flex flex-col gap-1 border-t border-border pt-3">
          <p className="text-sm font-medium text-fg">최근 30일 사용량</p>
          <p className="text-sm text-fg-muted">
            전사 {sttMinutes}분 · AI 분석 {llmCount}회 · Ask {askCount}회
          </p>
        </div>
      </Section>

      <Section title="결제 내역">
        {paymentOrders.length === 0 ? (
          <div className="flex flex-col gap-2">
            <p className="text-sm text-fg-muted">아직 결제 이력이 없습니다.</p>
            <p className="text-sm text-fg-subtle">
              결제 수단 연동이 완료되면 이곳에서 정기권 결제와 토큰 충전 내역을 확인할 수 있습니다.
            </p>
            {isOwner && (
              <p className="text-sm text-fg-subtle">
                소유자 계정은 과금이 면제되어 결제 없이 모든 기능을 사용할 수 있습니다.
              </p>
            )}
          </div>
        ) : (
          <ul className="flex flex-col gap-2">
            {paymentOrders.map((order) => (
              <li
                key={order.id}
                className="flex flex-wrap items-center justify-between gap-2 border-b border-border pb-2 last:border-b-0 last:pb-0"
              >
                <span className="text-sm text-fg">{PAYMENT_KIND_LABEL[order.kind] ?? order.kind}</span>
                <span className="text-sm text-fg-muted">{order.amountKrw.toLocaleString()}원</span>
                <span className="text-xs text-fg-muted">{PAYMENT_STATUS_LABEL[order.status] ?? order.status}</span>
                <span className="text-xs text-fg-subtle">
                  {order.createdAt.toLocaleDateString('ko-KR', { timeZone: 'Asia/Seoul' })}
                </span>
              </li>
            ))}
          </ul>
        )}
      </Section>

      <DataPanel
        userId={user.id}
        counts={{
          recordings: recordingCount,
          knowledgeSources: knowledgeSourceCount,
          notebooks: notebookCount,
          tags: tagCount,
        }}
        audioSizeLabel={formatBytes(audioBytes)}
        audioTooLarge={audioBytes > MAX_EXPORT_AUDIO_BYTES}
        runningCount={runningTranscribeCount + runningAnalysisCount}
      />
    </main>
  )
}
