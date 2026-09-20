/**
 * `/shared/[token]` — task-009 "`/shared/[token]` 페이지는 로그인 불필요"인 공개 열람
 * 페이지. 이 프로젝트에는 `(main)` 라우트 그룹을 감싸는 인증 레이아웃/미들웨어가 없고
 * (각 API 라우트가 `auth()`로 개별 게이트) 이 경로도 `(main)`/`(auth)` 그룹 밖의 최상위
 * 라우트라 애초에 인증 요구 코드가 닿지 않는다 — 접근 제어는 오직 `ShareLink.token` 자체
 * (추측 불가능) + `revokedAt`/`expiresAt` 검사로만 이루어진다(analyze/route.ts처럼 서버
 * 컴포넌트가 Prisma를 직접 조회하는 관례를 그대로 따른다 — 별도 공개 API 라우트를 두지
 * 않는다).
 */
import { prisma } from '@/lib/db'
import MindMapTreeView, { type MindMapTreeNode } from '@/components/analysis/MindMapTreeView'
import AnalysisDocView from '@/components/analysis/AnalysisDocView'

function pad2(n: number): string {
  return String(n).padStart(2, '0')
}

function formatKst(date: Date): string {
  const kst = new Date(date.getTime() + 9 * 60 * 60 * 1000)
  return `${kst.getUTCFullYear()}-${pad2(kst.getUTCMonth() + 1)}-${pad2(kst.getUTCDate())} ${pad2(kst.getUTCHours())}:${pad2(kst.getUTCMinutes())}`
}

/** `Date.now()` 호출을 컴포넌트 렌더 본문 밖으로 뺀다 — react-hooks purity 규칙("렌더
 *  본문에서 불순 함수 직접 호출 금지")이 서버 컴포넌트 함수 본문 안의 직접 호출도
 *  플래그하므로, 별도 헬퍼로 분리한다(`ShareDialog.tsx`의 `isExpired`와 동일한 이유). */
function isPastExpiry(expiresAt: Date | null): boolean {
  return expiresAt !== null && expiresAt.getTime() <= Date.now()
}

/**
 * task-023 B-5 정책 예외(의도) — 이 컴포넌트를 쓰는 5곳의 막다른 화면(잘못된·존재하지 않는·
 * 폐기된·만료된 링크, 녹음 없음) 전부에 `BackLink`를 두지 않는다.
 * 로그인 없이 열람하는 공개 페이지라 열람자가 VoiceVault 사용자가 아닐 수 있고,
 * 앱 내부 목록으로 보내는 것은 의미가 없다(로그인 벽에 부딪힌다). 링크가 만료·폐기됐다는
 * 사실만 알리고 끝내는 것이 맞다.
 */
function UnavailableMessage({ reason }: { reason: string }) {
  return (
    <main className="mx-auto flex w-full max-w-2xl flex-1 flex-col items-center justify-center gap-2 px-4 py-12 sm:py-20">
      <p className="text-sm text-fg-subtle">{reason}</p>
    </main>
  )
}

export default async function SharedRecordingPage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params
  if (!token) return <UnavailableMessage reason="잘못된 공유 링크입니다." />

  const shareLink = await prisma.shareLink.findUnique({ where: { token } })
  if (!shareLink) return <UnavailableMessage reason="존재하지 않는 공유 링크입니다." />
  // 🔒 revokedAt/expiresAt을 여기서 직접 강제한다 — 이 두 조건이 이 페이지의 유일한
  // 접근 제어 경계다(developer.md 완료 기준 "revokedAt/expiresAt을 실제로 강제하는지").
  if (shareLink.revokedAt) return <UnavailableMessage reason="폐기된 공유 링크입니다." />
  if (isPastExpiry(shareLink.expiresAt)) {
    return <UnavailableMessage reason="만료된 공유 링크입니다." />
  }

  const recording = await prisma.recording.findUnique({
    where: { id: shareLink.recordingId },
    include: {
      analyses: {
        where: { status: 'DONE' },
        include: { template: { select: { name: true, category: true } } },
        orderBy: { createdAt: 'desc' },
      },
      mindMaps: { orderBy: { createdAt: 'desc' } },
    },
  })
  if (!recording) return <UnavailableMessage reason="공유된 녹음을 찾을 수 없습니다." />

  const mindMapByAnalysisId = new Map(recording.mindMaps.filter((m) => m.analysisId).map((m) => [m.analysisId as string, m]))

  return (
    <main className="mx-auto flex w-full max-w-2xl flex-1 flex-col gap-6 px-4 py-6 sm:py-10">
      <div className="rounded-md border border-amber-200 dark:border-amber-800 bg-amber-50 dark:bg-amber-950 px-4 py-2 text-xs text-amber-700 dark:text-amber-300">
        공유 링크로 열람 중인 읽기 전용 페이지입니다. 로그인이 필요하지 않습니다.
      </div>

      <div>
        <h1 className="text-xl font-semibold break-words text-fg">{recording.title}</h1>
        <p className="text-sm text-fg-subtle">{formatKst(recording.createdAt)}</p>
      </div>

      {recording.analyses.length === 0 && (
        <p className="rounded-md border border-border bg-surface px-4 py-3 text-sm text-fg-subtle">
          아직 완료된 분석 결과가 없습니다.
        </p>
      )}

      {recording.analyses.map((a) => {
        const mindMap = mindMapByAnalysisId.get(a.id)
        return (
          <section key={a.id} className="flex flex-col gap-3 rounded-lg border border-border bg-surface p-4 sm:p-5">
            <div>
              <h2 className="text-sm font-semibold text-fg">{a.template.name}</h2>
              <p className="text-xs text-fg-subtle">{formatKst(a.createdAt)}</p>
            </div>

            {/* 원본 JSON `<details>` 는 여기에 두지 않는다(task-042 2차, Leader 판단).
                (a) 공유는 "읽으라고 보낸 것"이라 수신자에게 날 JSON 이 필요한 상황이 자명하지
                않다 (b) 이 페이지는 비로그인 공개 경로라 노출면을 최소로 유지하는 편이 맞다
                (c) 날 JSON 은 템플릿 내부 키 이름·구조를 그대로 드러내는데 그건 수신자에게
                줄 정보가 아니다. 녹음 소유자용 `AnalysisResultPanel` 에는 그대로 있다. */}
            <div>
              <h3 className="mb-2 text-xs font-semibold text-fg-subtle">분석 결과</h3>
              <AnalysisDocView value={a.resultJson} />
            </div>

            {mindMap && (
              <div className="border-t border-border pt-3">
                <h3 className="mb-2 text-xs font-semibold text-fg-subtle">마인드맵</h3>
                <MindMapTreeView node={mindMap.dataJson as unknown as MindMapTreeNode} />
              </div>
            )}
          </section>
        )
      })}
    </main>
  )
}
