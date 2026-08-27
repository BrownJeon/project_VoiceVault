/**
 * task-015 IMP-002 회귀 테스트 — analyze 라우트의 `transcriptVersion` 스탬프.
 *
 * 고정 대상: **AC-6(실행 중 race)**. 분석은 세그먼트를 먼저 읽고 그 뒤 LLM을 최대 120s×2
 * 호출하므로, 그 사이에 전사 수정이 커밋되면 완성된 분석은 "수정 전 전사" 기준이다. 스탬프가
 * **읽기 시점** 값이어야만 그 사실이 정확히 기록된다 — create 시점이나 완료 시점 값을 다시
 * 조회하는 구현으로 바뀌면 이 테스트가 깨진다.
 *
 * 두 개의 창을 **각각** 고정한다(REV-015-2R M-1): ① 세그먼트 읽기 → 과금(`checkAndCharge`) →
 * `analysis.create` 구간(= create 시점 재조회 변종을 잡는다) ② LLM 실행 구간(= 완료 시점
 * 재조회 변종을 잡는다). ②만 있으면 ①의 변종이 CI를 통과해버린다.
 *
 * (분석 자체의 성공/실패 흐름은 task-003 범위라 여기서 다시 검증하지 않는다.)
 */
jest.mock('@/lib/auth', () => ({ auth: jest.fn() }))
jest.mock('@/lib/db', () => ({
  prisma: {
    recording: { findUnique: jest.fn(), update: jest.fn() },
    template: { findUnique: jest.fn() },
    analysis: { create: jest.fn(), update: jest.fn() },
    $transaction: jest.fn(),
  },
}))
jest.mock('@/lib/ai/promptBuilder', () => ({ buildAnalysisMessages: jest.fn(() => []), buildVars: jest.fn(() => ({})) }))
jest.mock('@/lib/ai/schemaValidate', () => ({
  runJsonAnalysis: jest.fn(),
  AnalysisSchemaError: class extends Error {
    violations: string[] = []
  },
}))
jest.mock('@/lib/recordings/derivatives', () => ({ regenerateRecordingDerivatives: jest.fn() }))
jest.mock('@/lib/billing/usageMeter', () => ({ checkAndCharge: jest.fn(), refundCharge: jest.fn() }))

import { NextRequest } from 'next/server'
import { auth } from '@/lib/auth'
import { prisma } from '@/lib/db'
import { runJsonAnalysis } from '@/lib/ai/schemaValidate'
import { regenerateRecordingDerivatives } from '@/lib/recordings/derivatives'
import { checkAndCharge } from '@/lib/billing/usageMeter'
import { isAnalysisStale } from '@/lib/recordings/staleness'
import { POST } from '../route'

const SESSION = { user: { id: 'user-1', email: 'o@e.com', name: null, role: 'OWNER' } }

/** 라이브 DB를 흉내 내는 가변 상태 — 분석 도중 전사 수정이 끼어드는 시나리오를 만든다. */
let liveContentVersion: number

function call() {
  const req = new NextRequest('http://localhost/api/recordings/rec-1/analyze', {
    method: 'POST',
    body: JSON.stringify({ templateId: 'tpl-1' }),
    headers: { 'Content-Type': 'application/json' },
  })
  return POST(req, { params: Promise.resolve({ id: 'rec-1' }) })
}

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
    ;(checkAndCharge as jest.Mock).mockResolvedValue({ allowed: true })
    ;(prisma.analysis.create as jest.Mock).mockImplementation(async ({ data }) => ({ id: 'an-1', ...data }))
    ;(prisma.recording.update as jest.Mock).mockResolvedValue({})
    ;(prisma.$transaction as jest.Mock).mockResolvedValue([{ id: 'an-1', status: 'DONE' }])
    ;(regenerateRecordingDerivatives as jest.Mock).mockResolvedValue(undefined)
    ;(runJsonAnalysis as jest.Mock).mockResolvedValue({ data: { summary: 's' }, attempts: 1 })
  })

  test('세그먼트를 읽은 시점의 contentVersion을 Analysis에 스탬프한다', async () => {
    const res = await call()
    expect(res.status).toBe(200)
    expect((prisma.analysis.create as jest.Mock).mock.calls[0][0].data).toMatchObject({
      recordingId: 'rec-1',
      templateId: 'tpl-1',
      status: 'RUNNING',
      transcriptVersion: 3,
    })
  })

  test('AC-6 LLM 실행 도중 전사가 수정돼도 스탬프는 "읽은 시점" 값이라 완료된 분석이 stale로 판정된다', async () => {
    // LLM이 도는 동안 다른 요청이 세그먼트를 고쳐 contentVersion이 3 → 4가 됐다고 가정.
    ;(runJsonAnalysis as jest.Mock).mockImplementation(async () => {
      liveContentVersion = 4
      return { data: { summary: 's' }, attempts: 1 }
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
      return { allowed: true }
    })

    await call()

    const stamped = (prisma.analysis.create as jest.Mock).mock.calls[0][0].data.transcriptVersion
    expect(stamped).toBe(3) // create 시점 재조회(4)가 아니라 읽기 시점(3)
    expect(isAnalysisStale({ transcriptVersion: stamped }, liveContentVersion)).toBe(true)
  })

  test('분석 DONE 후 파생물 재생성을 직렬화 헬퍼 한 번으로 트리거한다(vault·KB 각각 직접 호출 아님)', async () => {
    await call()
    expect(regenerateRecordingDerivatives).toHaveBeenCalledTimes(1)
    expect((regenerateRecordingDerivatives as jest.Mock).mock.calls[0][0]).toBe('rec-1')
  })
})
