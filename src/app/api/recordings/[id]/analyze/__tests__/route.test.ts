/**
 * analyze 라우트의 **접수 단계** 회귀 테스트 — task-022(비동기 전환)와 task-015 IMP-002.
 *
 * 여기서 고정하는 것은 "요청 안에서 무엇까지 하고 언제 반환하는가"다. LLM 실행·실패 처리는
 * `runAnalysisJob`으로 넘어갔고 그쪽 계약은 `analyze/__tests__/failureSurface.test.ts`(라우트를
 * 통과하는 실제 백그라운드 경로)와 `lib/recordings/__tests__/analysisRunner.test.ts`가 맡는다.
 *
 * task-015 IMP-002의 **AC-6(실행 중 race)**도 계속 여기서 고정한다. 분석은 세그먼트를 먼저
 * 읽고 그 뒤 LLM을 최대 유도상한×2로 호출하므로, 그 사이에 전사 수정이 커밋되면 완성된
 * 분석은 "수정 전 전사" 기준이다. 스탬프가 **읽기 시점** 값이어야만 그 사실이 정확히 기록된다.
 * 두 개의 창을 **각각** 고정한다(REV-015-2R M-1): ① 세그먼트 읽기 → 과금(`checkAndCharge`) →
 * `analysis.create` 구간 ② LLM 실행 구간. ②만 있으면 ①의 변종이 CI를 통과해버린다.
 */
jest.mock('@/lib/auth', () => ({ auth: jest.fn() }))
jest.mock('@/lib/db', () => ({
  prisma: {
    recording: { findUnique: jest.fn(), update: jest.fn() },
    template: { findUnique: jest.fn() },
    analysis: { create: jest.fn(), findFirst: jest.fn() },
  },
}))
jest.mock('@/lib/ai/promptBuilder', () => ({ buildAnalysisMessages: jest.fn(() => []), buildVars: jest.fn(() => ({})) }))
// REV-025-1과 **같은 결함**이 이 파일에도 있었다(Reviewer 목록에는 없던 건). task-025로
// 가드가 `finalizeOrphanAnalysis`를 부르게 됐고, 그 모듈은 `COST_TABLE`·`refundReasonFor`·
// `orphanRefundReasonsFor`를 usageMeter에서 가져온다. 이 파일은 orphanCleanup을 mock하지
// 않으므로 실 모듈이 로드되는데, 아래 팩토리가 그 세 심볼을 `undefined`로 가려 놓았다.
// 지금 안 터지는 이유는 RUNNING 픽스처가 전부 **시효 안**이라 finalize가 실행되지 않기
// 때문이다 — 고아 마감 경로 테스트가 추가되는 순간 터진다.
jest.mock('@/lib/billing/usageMeter', () => ({
  ...jest.requireActual('@/lib/billing/usageMeter'),
  checkAndCharge: jest.fn(),
  refundCharge: jest.fn(),
}))
jest.mock('@/lib/recordings/analysisRunner', () => ({ runAnalysisJob: jest.fn() }))
jest.mock('@/lib/recordings/orphanCleanup', () => ({ finalizeOrphanAnalysis: jest.fn() }))

import { NextRequest } from 'next/server'
import { auth } from '@/lib/auth'
import { prisma } from '@/lib/db'
import { checkAndCharge } from '@/lib/billing/usageMeter'
import { runAnalysisJob } from '@/lib/recordings/analysisRunner'
import { finalizeOrphanAnalysis } from '@/lib/recordings/orphanCleanup'
import { ANALYSIS_STALL_MS } from '@/lib/recordings/progressStages'
import { isAnalysisStale } from '@/lib/recordings/staleness'
import { POST } from '../route'

const SESSION = { user: { id: 'user-1', email: 'o@e.com', name: null, role: 'OWNER' } }

/** 라이브 DB를 흉내 내는 가변 상태 — 분석 도중 전사 수정이 끼어드는 시나리오를 만든다. */
let liveContentVersion: number

/** 다음 tick까지 양보한다 — 두 요청이 실제로 서로의 await 사이에 끼어들게 만드는 장치. */
function tick(): Promise<void> {
  return new Promise((r) => setImmediate(r))
}

function call(recordingId = 'rec-1') {
  const req = new NextRequest(`http://localhost/api/recordings/${recordingId}/analyze`, {
    method: 'POST',
    body: JSON.stringify({ templateId: 'tpl-1' }),
    headers: { 'Content-Type': 'application/json' },
  })
  return POST(req, { params: Promise.resolve({ id: recordingId }) })
}

describe('POST /api/recordings/[id]/analyze — 접수(202)와 중복 방지', () => {
  beforeEach(() => {
    jest.clearAllMocks()
    liveContentVersion = 3
    ;(auth as jest.Mock).mockResolvedValue(SESSION)
    ;(prisma.recording.findUnique as jest.Mock).mockImplementation(async () => ({
      id: 'rec-1',
      userId: 'user-1',
      title: '회의',
      createdAt: new Date(),
      status: 'TRANSCRIBED',
      topic: null,
      purpose: null,
      issues: null,
      speakers: [],
      transcript: { id: 'tr-1', contentVersion: liveContentVersion, segments: [] },
    }))
    ;(prisma.template.findUnique as jest.Mock).mockResolvedValue({
      id: 'tpl-1',
      isSystem: true,
      userId: null,
      name: '회의록',
      promptTemplate: 'p',
      outputSchema: { type: 'object' },
    })
    ;(checkAndCharge as jest.Mock).mockResolvedValue({ allowed: true, plan: 'OWNER', action: 'LLM_ANALYZE', cost: 0, usageEventId: 'ue-1' })
    ;(prisma.analysis.findFirst as jest.Mock).mockResolvedValue(null)
    ;(prisma.analysis.create as jest.Mock).mockImplementation(async ({ data }) => ({ id: 'an-1', ...data }))
    ;(prisma.recording.update as jest.Mock).mockResolvedValue({})
    ;(runAnalysisJob as jest.Mock).mockResolvedValue(undefined)
  })

  test('R1 — LLM 완료를 기다리지 않고 202로 즉시 접수한다', async () => {
    // 백그라운드 작업이 **끝나지 않는** 상태로 둔다. 라우트가 이걸 await하도록 되돌아가면
    // 이 테스트는 응답을 영영 못 받고 타임아웃으로 죽는다(= 뮤테이션 RED).
    ;(runAnalysisJob as jest.Mock).mockReturnValue(new Promise<void>(() => {}))

    const res = await call()
    const body = (await res.json()) as { ok: boolean; analysis: { id: string; status: string } }

    expect(res.status).toBe(202)
    expect(body.ok).toBe(true)
    expect(body.analysis).toMatchObject({ id: 'an-1', status: 'RUNNING' })
    expect(runAnalysisJob).toHaveBeenCalledTimes(1)
  })

  test('R1 — 반환 시점에 이미 RUNNING 행과 ANALYZING 상태가 만들어져 있다(폴링이 볼 것이 있다)', async () => {
    ;(runAnalysisJob as jest.Mock).mockReturnValue(new Promise<void>(() => {}))

    await call()

    expect((prisma.analysis.create as jest.Mock).mock.calls[0][0].data.status).toBe('RUNNING')
    expect((prisma.recording.update as jest.Mock).mock.calls[0][0].data.status).toBe('ANALYZING')
  })

  test('R1 — 백그라운드 작업에 분석 id·과금 결과·프롬프트가 그대로 넘어간다(환불·FAILED 기록의 전제)', async () => {
    await call()

    expect((runAnalysisJob as jest.Mock).mock.calls[0][0]).toMatchObject({
      analysisId: 'an-1',
      recordingId: 'rec-1',
      templateId: 'tpl-1',
      userId: 'user-1',
      charge: { allowed: true, plan: 'OWNER' },
    })
  })

  test('R4 — 같은 recording+template 분석이 이미 RUNNING이면 409로 거절하고 과금하지 않는다', async () => {
    // `createdAt`은 task-025의 시효 판정에 쓰인다(가드가 select에 추가했다). **방금 만들어진**
    // RUNNING이어야 이 테스트의 의도("살아 있는 분석이 있으니 409")가 성립한다 — 시효를 넘긴
    // RUNNING은 이제 고아로 마감되고 통과하는 것이 정상이라 별개 케이스다.
    ;(prisma.analysis.findFirst as jest.Mock).mockResolvedValue({ id: 'an-running', createdAt: new Date() })

    const res = await call()
    const body = (await res.json()) as { ok: boolean; error: string; analysisId: string }

    expect(res.status).toBe(409)
    expect(body.ok).toBe(false)
    expect(body.error).toContain('이미 진행 중')
    expect(body.analysisId).toBe('an-running')
    expect(checkAndCharge).not.toHaveBeenCalled()
    expect(prisma.analysis.create).not.toHaveBeenCalled()
    expect(runAnalysisJob).not.toHaveBeenCalled()
  })

  test('R4 — 동시에 두 번 눌러도 하나만 시작된다(중복 검사와 생성 사이의 창이 닫혀 있다)', async () => {
    // 두 요청이 **실제로** 임계구역 안에서 교차하도록 만든다: findFirst와 checkAndCharge가
    // 각각 매크로태스크 한 틱을 소비하면 A의 "조회 후 · 생성 전"에 B의 조회가 끼어든다.
    // (마이크로태스크만으로는 A가 통째로 먼저 끝나 버려 락 없이도 통과한다 — 뮤테이션 M2가
    //  살아남아서 알게 된 사실이다.)
    const rows: { id: string; templateId: string; status: string; createdAt: Date }[] = []
    ;(prisma.analysis.findFirst as jest.Mock).mockImplementation(async () => {
      await tick()
      return rows.find((r) => r.templateId === 'tpl-1' && r.status === 'RUNNING') ?? null
    })
    ;(checkAndCharge as jest.Mock).mockImplementation(async () => {
      await tick()
      return { allowed: true, plan: 'OWNER', action: 'LLM_ANALYZE', cost: 0, usageEventId: 'ue-1' }
    })
    let seq = 0
    ;(prisma.analysis.create as jest.Mock).mockImplementation(async ({ data }) => {
      // `createdAt`은 스키마의 `@default(now())` 몫이라 create 페이로드에 없다 — 실제 DB가
      // 채워 주는 값을 mock도 채운다(task-025 가드가 이 필드로 시효를 잰다). 방금 생성된
      // 행이므로 시효 안이고, 그래야 두 번째 요청이 409를 받는 이 테스트가 성립한다.
      const row = { id: `an-${++seq}`, createdAt: new Date(), ...data }
      rows.push(row)
      return row
    })

    const [first, second] = await Promise.all([call(), call()])
    const statuses = [first.status, second.status].sort()

    expect(statuses).toEqual([202, 409])
    expect(prisma.analysis.create).toHaveBeenCalledTimes(1)
    expect(checkAndCharge).toHaveBeenCalledTimes(1)
    expect(runAnalysisJob).toHaveBeenCalledTimes(1)
  })

  test('잔액 부족(402)이면 RUNNING 행도 백그라운드 작업도 만들지 않는다', async () => {
    ;(checkAndCharge as jest.Mock).mockResolvedValue({
      allowed: false,
      status: 402,
      body: { error: 'INSUFFICIENT_TOKENS', message: '잔액이 부족합니다.', billingUrl: '/billing' },
    })

    const res = await call()

    expect(res.status).toBe(402)
    expect(prisma.analysis.create).not.toHaveBeenCalled()
    expect(runAnalysisJob).not.toHaveBeenCalled()
  })

  test('§9-C: 시효 안(임계 1분 전) RUNNING → 409 (음성 대조군, 기존 동작 회귀)', async () => {
    // task-025 가드: ANALYSIS_STALL_MS 이내면 409 유지. task-035로 임계가 20분 → 39분이
    // 됐으므로 분 수를 박지 않고 임계에서 파생시킨다.
    const now = new Date()
    const justInsideDeadline = new Date(now.getTime() - (ANALYSIS_STALL_MS - 60_000))
    ;(prisma.analysis.findFirst as jest.Mock).mockResolvedValue({
      id: 'an-running',
      createdAt: justInsideDeadline,
    })

    const res = await call()
    const body = (await res.json()) as { ok: boolean; error: string }

    expect(res.status).toBe(409)
    expect(body.ok).toBe(false)
    expect(body.error).toContain('이미 진행 중')
    expect(checkAndCharge).not.toHaveBeenCalled()
    expect(prisma.analysis.create).not.toHaveBeenCalled()
  })

  test('§9-C: 시효 초과(임계 1분 후) RUNNING → finalize 후 통과 (신규: 고아 마감)', async () => {
    // task-025 가드: ANALYSIS_STALL_MS 초과면 finalize로 고아 마감 후 통과
    const now = new Date()
    const pastDeadline = new Date(now.getTime() - (ANALYSIS_STALL_MS + 60_000))

    ;(prisma.analysis.findFirst as jest.Mock).mockResolvedValue({
      id: 'an-orphan',
      createdAt: pastDeadline,
    })
    ;(finalizeOrphanAnalysis as jest.Mock).mockResolvedValue('finalized')
    ;(checkAndCharge as jest.Mock).mockResolvedValue({
      allowed: true,
      plan: 'OWNER',
      action: 'LLM_ANALYZE',
      cost: 0,
      usageEventId: 'ue-2',
    })
    ;(prisma.analysis.create as jest.Mock).mockImplementation(async ({ data }) => ({
      id: 'an-new',
      createdAt: now,
      ...data,
    }))

    const res = await call()
    const body = (await res.json()) as { ok: boolean; analysis: { id: string; status: string } }

    // 시효 초과 RUNNING은 finalize되고 새 RUNNING이 생성되어 통과
    expect(res.status).toBe(202)
    expect(body.ok).toBe(true)
    expect(body.analysis.status).toBe('RUNNING')
    expect(body.analysis.id).toBe('an-new')
    // finalizeOrphanAnalysis가 호출됨 = 가드가 정상 작동
    expect(finalizeOrphanAnalysis).toHaveBeenCalledWith({
      analysisId: 'an-orphan',
      recordingId: 'rec-1',
      userId: 'user-1',
    })
    // 새 분석이 생성됨 = finalize 후 통과의 증거
    expect(prisma.analysis.create).toHaveBeenCalledTimes(1)
    expect(checkAndCharge).toHaveBeenCalledTimes(1)
    expect(runAnalysisJob).toHaveBeenCalledTimes(1)
  })
})

describe('POST /api/recordings/[id]/analyze — transcriptVersion 스탬프', () => {
  beforeEach(() => {
    jest.clearAllMocks()
    liveContentVersion = 3
    ;(auth as jest.Mock).mockResolvedValue(SESSION)
    ;(prisma.recording.findUnique as jest.Mock).mockImplementation(async () => ({
      id: 'rec-1',
      userId: 'user-1',
      title: '회의',
      createdAt: new Date(),
      status: 'TRANSCRIBED',
      topic: null,
      purpose: null,
      issues: null,
      speakers: [],
      transcript: { id: 'tr-1', contentVersion: liveContentVersion, segments: [] },
    }))
    ;(prisma.template.findUnique as jest.Mock).mockResolvedValue({
      id: 'tpl-1',
      isSystem: true,
      userId: null,
      name: '회의록',
      promptTemplate: 'p',
      outputSchema: { type: 'object' },
    })
    ;(checkAndCharge as jest.Mock).mockResolvedValue({ allowed: true, plan: 'OWNER', action: 'LLM_ANALYZE', cost: 0, usageEventId: 'ue-1' })
    ;(prisma.analysis.findFirst as jest.Mock).mockResolvedValue(null)
    ;(prisma.analysis.create as jest.Mock).mockImplementation(async ({ data }) => ({ id: 'an-1', ...data }))
    ;(prisma.recording.update as jest.Mock).mockResolvedValue({})
    ;(runAnalysisJob as jest.Mock).mockResolvedValue(undefined)
  })

  test('세그먼트를 읽은 시점의 contentVersion을 Analysis에 스탬프한다', async () => {
    const res = await call()
    expect(res.status).toBe(202)
    expect((prisma.analysis.create as jest.Mock).mock.calls[0][0].data).toMatchObject({
      recordingId: 'rec-1',
      templateId: 'tpl-1',
      status: 'RUNNING',
      transcriptVersion: 3,
    })
  })

  test('AC-6 LLM 실행 도중 전사가 수정돼도 스탬프는 "읽은 시점" 값이라 완료된 분석이 stale로 판정된다', async () => {
    // LLM이 도는 동안 다른 요청이 세그먼트를 고쳐 contentVersion이 3 → 4가 됐다고 가정.
    // 비동기 전환 후에는 그 실행이 응답 뒤에 일어나지만, 스탬프 시점이 문제라는 사실은 같다.
    ;(runAnalysisJob as jest.Mock).mockImplementation(async () => {
      liveContentVersion = 4
    })

    await call()

    const stamped = (prisma.analysis.create as jest.Mock).mock.calls[0][0].data.transcriptVersion
    expect(stamped).toBe(3) // 완료 시점(4)이 아니라 읽기 시점(3)
    // 그 결과 이 분석은 최신 전사 기준이 아니라고 정확히 판정된다.
    expect(isAnalysisStale({ transcriptVersion: stamped }, liveContentVersion)).toBe(true)
  })

  test('AC-6 세그먼트 읽기 → 과금 호출 사이에 전사가 수정돼도 스탬프는 "읽은 시점" 값이다', async () => {
    // REV-015-2R M-1 — 위 두 테스트만으로는 "완료 시점이 아님"까지만 고정되고 **"읽기 시점임"은
    // 고정되지 않는다**(스탬프를 `analysis.create` 직전 재조회로 바꿔도 통과해버렸다 — Reviewer
    // 뮤테이션 M3a 생존). 실제 라우트는 findUnique → checkAndCharge(과금 DB/네트워크) →
    // analysis.create 순이라 그 구간이 진짜 창(window)이다. 여기서 전사가 커밋되면 재조회
    // 구현은 신 버전(4)을 스탬프해 **구버전 전사 기반 분석을 fresh로 오판**한다(false-fresh) —
    // 배지 없이 어긋난 분석을 사용자가 신뢰하게 되는, 이 정책이 막으려던 바로 그 실패 모드다.
    ;(checkAndCharge as jest.Mock).mockImplementation(async () => {
      liveContentVersion = 4
      return { allowed: true, plan: 'OWNER', action: 'LLM_ANALYZE', cost: 0, usageEventId: 'ue-1' }
    })

    await call()

    const stamped = (prisma.analysis.create as jest.Mock).mock.calls[0][0].data.transcriptVersion
    expect(stamped).toBe(3) // create 시점 재조회(4)가 아니라 읽기 시점(3)
    expect(isAnalysisStale({ transcriptVersion: stamped }, liveContentVersion)).toBe(true)
  })
})
