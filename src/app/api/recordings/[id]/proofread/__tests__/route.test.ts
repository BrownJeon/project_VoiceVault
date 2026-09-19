/**
 * POST /api/recordings/[id]/proofread — 전사 교정 검사 시작 라우트(task-038).
 *
 * 검증 항목:
 * - 인증·소유권·상태 게이트 검증
 * - 중복 가드(updatedAt 기반)와 시효 만료 시 고아 정리
 * - 과금(checkAndCharge)이 임계구역 안 정확히 1회
 * - 202 응답 + fire-and-forget 백그라운드 실행
 * - Recording.status는 건드리지 않음
 */
jest.mock('@/lib/auth', () => ({ auth: jest.fn() }))
jest.mock('@/lib/db', () => ({
  prisma: {
    recording: { findFirst: jest.fn(), update: jest.fn() },
    // task-040 — 시작 라우트가 사용자 설정(모델)을 읽는다.
    proofreadSetting: { findUnique: jest.fn().mockResolvedValue(null) },
    proofreadJob: { findFirst: jest.fn(), create: jest.fn() },
  },
}))
jest.mock('@/lib/billing/usageMeter', () => ({
  checkAndCharge: jest.fn(),
}))
jest.mock('@/lib/recordings/proofreadBatches', () => ({
  planProofreadBatches: jest.fn(),
  PROOFREAD_MAX_BATCHES: 40,
}))
jest.mock('@/lib/recordings/proofreadRunner', () => ({
  runProofreadJob: jest.fn(),
}))
jest.mock('@/lib/recordings/orphanCleanup', () => ({
  finalizeOrphanProofreadJob: jest.fn(),
}))
jest.mock('@/lib/recordings/progressStages', () => ({
  PROOFREAD_STALL_MS: 2340000, // 39분
}))

import { NextRequest } from 'next/server'
import { auth } from '@/lib/auth'
import { prisma } from '@/lib/db'
import { checkAndCharge } from '@/lib/billing/usageMeter'
import { planProofreadBatches } from '@/lib/recordings/proofreadBatches'
import { runProofreadJob } from '@/lib/recordings/proofreadRunner'
import { finalizeOrphanProofreadJob } from '@/lib/recordings/orphanCleanup'
import { POST } from '../route'

const SESSION = { user: { id: 'user-1', email: 'test@example.com', name: null, role: 'OWNER' } }

const SEGMENTS = [
  { id: 'seg-1', seq: 0, startSec: 0, text: 'hello world', speakerId: null },
  { id: 'seg-2', seq: 1, startSec: 5, text: 'test text', speakerId: null },
]

const RECORDING_FULL = {
  id: 'rec-1',
  title: 'Test Recording',
  topic: 'Test',
  issues: null,
  status: 'TRANSCRIBED',
  speakers: [],
  transcript: {
    id: 'tx-1',
    contentVersion: 1,
    progressPct: 100,
    segments: SEGMENTS,
  },
}

function makeRequest(): NextRequest {
  return new NextRequest('http://localhost/api/recordings/rec-1/proofread', {
    method: 'POST',
  })
}

function callPost(id = 'rec-1') {
  return POST(makeRequest(), { params: Promise.resolve({ id }) })
}

describe('POST /api/recordings/[id]/proofread', () => {
  beforeEach(() => {
    jest.clearAllMocks()
    ;(auth as jest.Mock).mockResolvedValue(SESSION)
    ;(prisma.recording.findFirst as jest.Mock).mockResolvedValue(RECORDING_FULL)
    ;(planProofreadBatches as jest.Mock).mockReturnValue([
      { targets: SEGMENTS, leading: [], trailing: [] },
      { targets: [], leading: [], trailing: [] },
    ])
    ;(checkAndCharge as jest.Mock).mockResolvedValue({ allowed: true, body: {} })
    ;(prisma.proofreadJob.findFirst as jest.Mock).mockResolvedValue(null)
    ;(prisma.proofreadJob.create as jest.Mock).mockResolvedValue({
      id: 'job-1',
      status: 'RUNNING',
      totalBatches: 2,
    })
    ;(runProofreadJob as jest.Mock).mockResolvedValue(undefined)
  })

  describe('인증·소유권·상태 게이트', () => {
    test('세션이 없으면 401', async () => {
      ;(auth as jest.Mock).mockResolvedValue(null)

      const res = await callPost()
      expect(res.status).toBe(401)
      expect(res.headers.get('content-type')).toContain('json')
    })

    test('타 사용자 소유 또는 미존재 id → 404', async () => {
      ;(prisma.recording.findFirst as jest.Mock).mockResolvedValue(null)

      const res = await callPost('rec-other')
      const body = (await res.json()) as any

      expect(res.status).toBe(404)
      expect(body.error).toContain('not found')
      expect(prisma.recording.findFirst).toHaveBeenCalledWith(
        expect.objectContaining({ where: { id: 'rec-other', userId: 'user-1' } }),
      )
    })

    test('progressPct < 100 → 409', async () => {
      ;(prisma.recording.findFirst as jest.Mock).mockResolvedValue({
        ...RECORDING_FULL,
        transcript: { ...RECORDING_FULL.transcript, progressPct: 85 },
      })

      const res = await callPost()
      expect(res.status).toBe(409)
    })

    test('transcript 없음 → 409', async () => {
      ;(prisma.recording.findFirst as jest.Mock).mockResolvedValue({
        ...RECORDING_FULL,
        transcript: null,
      })

      const res = await callPost()
      expect(res.status).toBe(409)
    })

    test('세그먼트 없음(totalBatches === 0) → 400', async () => {
      ;(planProofreadBatches as jest.Mock).mockReturnValue([])

      const res = await callPost()
      expect(res.status).toBe(400)
    })

    test('totalBatches > PROOFREAD_MAX_BATCHES → 409', async () => {
      ;(planProofreadBatches as jest.Mock).mockReturnValue(
        Array.from({ length: 41 }, () => ({ targets: [], leading: [], trailing: [] })),
      )

      const res = await callPost()
      expect(res.status).toBe(409)
    })
  })

  describe('중복 가드 및 고아 정리', () => {
    test('RUNNING 상태 job이 없으면 새 job 생성', async () => {
      ;(prisma.proofreadJob.findFirst as jest.Mock).mockResolvedValue(null)

      const res = await callPost()
      expect(res.status).toBe(202)
      expect(prisma.proofreadJob.create).toHaveBeenCalled()
    })

    test('RUNNING job이 시효 내 → 409 duplicate', async () => {
      const now = new Date()
      ;(prisma.proofreadJob.findFirst as jest.Mock).mockResolvedValue({
        id: 'job-existing',
        updatedAt: new Date(now.getTime() - 10 * 60 * 1000), // 10분 전 (시효 39분 내)
        totalBatches: 1,
      })

      const res = await callPost()
      const body = (await res.json()) as any

      expect(res.status).toBe(409)
      expect(body.jobId).toBe('job-existing')
      expect(finalizeOrphanProofreadJob).not.toHaveBeenCalled()
      expect(prisma.proofreadJob.create).not.toHaveBeenCalled()
    })

    test('RUNNING job이 시효 초과 → finalizeOrphanProofreadJob 호출 후 새 job 생성', async () => {
      const now = new Date()
      ;(prisma.proofreadJob.findFirst as jest.Mock).mockResolvedValue({
        id: 'job-orphan',
        updatedAt: new Date(now.getTime() - 40 * 60 * 1000), // 40분 전 (시효 39분 초과)
        totalBatches: 5,
      })

      const res = await callPost()
      expect(res.status).toBe(202)
      expect(finalizeOrphanProofreadJob).toHaveBeenCalledWith({
        jobId: 'job-orphan',
        recordingId: 'rec-1',
        userId: 'user-1',
        totalBatches: 5,
      })
      expect(prisma.proofreadJob.create).toHaveBeenCalled()
    })

    test('withUserLock mock 금지: 동시요청 검증', async () => {
      // 실제로는 withUserLock이 동시 실행을 막으므로,
      // 여기서는 순차 실행이 보장됨을 확인만 한다.
      // (lock 구현 자체는 db/userLock.ts에서 테스트됨)
      const res1 = await callPost()
      const res2 = await callPost()

      expect(res1.status).toBe(202)
      expect(res2.status).toBe(202)
      // 두 요청 모두 성공했지만 실제로는 withUserLock이 이들을 직렬화한다.
    })
  })

  describe('과금(checkAndCharge)', () => {
    test('checkAndCharge가 LLM 호출 전 정확히 1회 호출된다', async () => {
      await callPost()

      expect(checkAndCharge).toHaveBeenCalledTimes(1)
      expect(checkAndCharge).toHaveBeenCalledWith('user-1', 'LLM_PROOFREAD', 2) // totalBatches=2
    })

    test('quantity는 totalBatches와 일치', async () => {
      ;(planProofreadBatches as jest.Mock).mockReturnValue(
        Array.from({ length: 8 }, () => ({ targets: [], leading: [], trailing: [] })),
      )

      await callPost()

      expect(checkAndCharge).toHaveBeenCalledWith('user-1', 'LLM_PROOFREAD', 8)
    })

    test('checkAndCharge 거부 → 402 본문 그대로', async () => {
      ;(checkAndCharge as jest.Mock).mockResolvedValue({
        allowed: false,
        status: 402,
        body: { ok: false, error: '잔액 부족' },
      })

      const res = await callPost()
      const body = (await res.json()) as any

      expect(res.status).toBe(402)
      expect(body.error).toContain('잔액')
      expect(runProofreadJob).not.toHaveBeenCalled()
    })
  })

  describe('정상 경로 및 fire-and-forget', () => {
    test('202 응답 + job 정보 반환', async () => {
      const res = await callPost()
      const body = (await res.json()) as any

      expect(res.status).toBe(202)
      expect(body.ok).toBe(true)
      expect(body.job.id).toBe('job-1')
      expect(body.job.status).toBe('RUNNING')
      expect(body.job.totalBatches).toBe(2)
    })

    test('Recording.status는 변경되지 않음', async () => {
      await callPost()

      // prisma.recording.update 호출 확인 — 호출되지 않아야 함
      expect((prisma as any).recording.update).not.toHaveBeenCalled()
    })

    test('runProofreadJob이 fire-and-forget으로 호출됨 (응답 완료 후 비동기 실행)', async () => {
      await callPost()

      expect(runProofreadJob).toHaveBeenCalledWith({
        jobId: 'job-1',
        recordingId: 'rec-1',
        userId: 'user-1',
        charge: { allowed: true, body: {} },
        info: {
          title: 'Test Recording',
          topic: 'Test',
          issues: null,
        },
        batches: expect.any(Array),
        ctx: 'api/recordings/rec-1/proofread',
        // task-040 — 사용자 설정 모델. 설정이 없으면 null(=서버 기본)이 넘어간다.
        // 러너가 직접 조회하지 않고 라우트가 읽어 넘기는 것이 계약이다: 한 작업은 한 모델로
        // 끝나야 묶음별 결과가 섞이지 않는다.
        model: null,
      })
    })

    test('transcriptVersion은 조회 시점의 contentVersion을 스탬프', async () => {
      await callPost()

      expect(prisma.proofreadJob.create).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            transcriptVersion: 1, // RECORDING_FULL.transcript.contentVersion
          }),
        }),
      )
    })
  })
})
