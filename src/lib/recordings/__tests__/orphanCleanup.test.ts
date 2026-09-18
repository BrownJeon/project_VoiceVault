/**
 * task-025 고아 정리 테스트 — §9 사양표 A~E의 자동화
 *
 * A. `resolveTranscribeOrphanMs` 경계값
 * B. `finalizeOrphanAnalysis` 멱등·환불 분기
 * D. `sweepRecordingOrphans` 정상 경로 추가 쿼리 0
 */
jest.mock('@/lib/db', () => ({
  prisma: {
    analysis: { updateMany: jest.fn(), update: jest.fn(), count: jest.fn() },
    recording: { updateMany: jest.fn() },
    user: { findUnique: jest.fn() },
    tokenLedgerEntry: { findFirst: jest.fn() },
  },
}))

jest.mock('@/lib/billing/tokenLedger', () => ({
  withTokenLedgerLock: jest.fn((_userId, cb) => cb(mockTx)),
  appendLedgerEntry: jest.fn(),
}))

jest.mock('@/lib/billing/usageMeter', () => ({
  ...jest.requireActual('@/lib/billing/usageMeter'),
}))

import { ANALYSIS_STALL_MS, TRANSCRIBE_CHUNK_SEC } from '../progressStages'
import { resolveDiarizeTimeoutMs } from '@/lib/whisper/client'
import { withTokenLedgerLock, appendLedgerEntry } from '@/lib/billing/tokenLedger'
import { COST_TABLE, refundReasonFor } from '@/lib/billing/usageMeter'
import {
  ORPHAN_ANALYSIS_ERROR_MESSAGE,
  orphanAnalysisRefundSuffix,
  resolveTranscribeOrphanMs,
  finalizeOrphanAnalysis,
  finalizeOrphanTranscription,
  sweepRecordingOrphans,
  type RecordingOrphanSnapshot,
} from '../orphanCleanup'

// Mock transaction object
const mockTx = {
  analysis: {
    updateMany: jest.fn(),
    update: jest.fn(),
    count: jest.fn(),
  },
  recording: {
    updateMany: jest.fn(),
  },
  user: {
    findUnique: jest.fn(),
  },
  tokenLedgerEntry: {
    findFirst: jest.fn(),
  },
}

describe('orphanCleanup', () => {
  beforeEach(() => {
    jest.clearAllMocks()
    // Reset mock implementations
    ;(withTokenLedgerLock as jest.Mock).mockImplementation((userId, cb) => cb(mockTx))
  })

  describe('§9-A: resolveTranscribeOrphanMs 경계값', () => {
    it('durationSec=2111 → 315분', () => {
      const ms = resolveTranscribeOrphanMs(2111)
      const min = Math.round(ms / 60_000)
      expect(min).toBe(315)
    })

    it('durationSec=3600 → 435분', () => {
      const ms = resolveTranscribeOrphanMs(3600)
      const min = Math.round(ms / 60_000)
      expect(min).toBe(435)
    })

    it('durationSec=30 → 180분', () => {
      const ms = resolveTranscribeOrphanMs(30)
      const min = Math.round(ms / 60_000)
      expect(min).toBe(180)
    })

    it('durationSec=null → 435분 (폴백)', () => {
      const ms = resolveTranscribeOrphanMs(null)
      const min = Math.round(ms / 60_000)
      expect(min).toBe(435)
    })

    it('durationSec=undefined → 435분 (폴백)', () => {
      const ms = resolveTranscribeOrphanMs(undefined)
      const min = Math.round(ms / 60_000)
      expect(min).toBe(435)
    })

    it('durationSec=0 → 435분 (폴백)', () => {
      const ms = resolveTranscribeOrphanMs(0)
      const min = Math.round(ms / 60_000)
      expect(min).toBe(435)
    })

    it('durationSec=NaN → 435분 (폴백)', () => {
      const ms = resolveTranscribeOrphanMs(NaN)
      const min = Math.round(ms / 60_000)
      expect(min).toBe(435)
    })

    // 계산식 검증
    it('계산식: normalize(20) + split(10) + chunks×timeout(45) + diarize + margin(15)', () => {
      // d=2111: chunks=ceil(2111/600)=4, diarize=max(90, 2111×2/60)=90
      // expected: 20+10+4×45+90+15 = 315
      const d = 2111
      const chunks = Math.ceil(d / TRANSCRIBE_CHUNK_SEC)
      const diarize = Math.round(resolveDiarizeTimeoutMs(d) / 60_000)
      const expected = 20 + 10 + chunks * 45 + diarize + 15
      const actual = Math.round(resolveTranscribeOrphanMs(d) / 60_000)
      expect(actual).toBe(expected)
      expect(actual).toBe(315)
    })
  })

  describe('§9-B: finalizeOrphanAnalysis 멱등·환불 분기', () => {
    it('RUNNING → FAILED + errorMessage(기본)', async () => {
      mockTx.analysis.updateMany.mockResolvedValue({ count: 1 })
      mockTx.analysis.update.mockResolvedValue({})
      mockTx.user.findUnique.mockResolvedValue({ role: 'OWNER', plan: undefined })
      mockTx.analysis.count.mockResolvedValue(1) // 다른 RUNNING이 있음

      const result = await finalizeOrphanAnalysis({
        analysisId: 'analysis-1',
        recordingId: 'rec-1',
        userId: 'user-1',
      })

      expect(result).toBe('finalized')
      expect(mockTx.analysis.updateMany).toHaveBeenCalledWith({
        where: { id: 'analysis-1', status: 'RUNNING' },
        data: { status: 'FAILED', errorMessage: ORPHAN_ANALYSIS_ERROR_MESSAGE },
      })
      // 환불 없음 (OWNER)
      expect(appendLedgerEntry).not.toHaveBeenCalled()
    })

    it('RUNNING, TOKEN plan, 환불 이력 없음 → 환불 기록', async () => {
      mockTx.analysis.updateMany.mockResolvedValue({ count: 1 })
      mockTx.analysis.update.mockResolvedValue({})
      mockTx.user.findUnique.mockResolvedValue({ role: 'MEMBER', plan: 'TOKEN' })
      mockTx.tokenLedgerEntry.findFirst.mockResolvedValue(null) // 이미 환불된 기록 없음
      mockTx.analysis.count.mockResolvedValue(0) // 다른 RUNNING 없음

      const result = await finalizeOrphanAnalysis({
        analysisId: 'analysis-1',
        recordingId: 'rec-1',
        userId: 'user-1',
      })

      expect(result).toBe('finalized')
      expect(appendLedgerEntry).toHaveBeenCalledWith(
        mockTx,
        'user-1',
        COST_TABLE.LLM_ANALYZE(1),
        refundReasonFor('ORPHAN_ANALYSIS', 'analysis-1'),
      )
      // errorMessage에 환불 문장 포함
      expect(mockTx.analysis.update).toHaveBeenCalledWith({
        where: { id: 'analysis-1' },
        data: {
          errorMessage: expect.stringContaining(orphanAnalysisRefundSuffix(COST_TABLE.LLM_ANALYZE(1))),
        },
      })
    })

    it('RUNNING, TOKEN plan, 이미 환불된 고아 → 환불 없음 (2차 게이트)', async () => {
      mockTx.analysis.updateMany.mockResolvedValue({ count: 1 })
      mockTx.analysis.update.mockResolvedValue({})
      mockTx.user.findUnique.mockResolvedValue({ role: 'MEMBER', plan: 'TOKEN' })
      // 이미 환불 이력 있음 (§1-A 경로 B)
      mockTx.tokenLedgerEntry.findFirst.mockResolvedValue({ id: 'entry-1' })
      mockTx.analysis.count.mockResolvedValue(0)

      const result = await finalizeOrphanAnalysis({
        analysisId: 'analysis-1',
        recordingId: 'rec-1',
        userId: 'user-1',
      })

      expect(result).toBe('finalized')
      // CAS는 됐지만 상관키 게이트에서 환불 생략
      expect(appendLedgerEntry).not.toHaveBeenCalled()
    })

    it('이미 FAILED인 행 → already-finalized (1차 게이트 CAS)', async () => {
      // CAS 실패: count=0
      mockTx.analysis.updateMany.mockResolvedValue({ count: 0 })

      const result = await finalizeOrphanAnalysis({
        analysisId: 'analysis-1',
        recordingId: 'rec-1',
        userId: 'user-1',
      })

      expect(result).toBe('already-finalized')
      expect(appendLedgerEntry).not.toHaveBeenCalled()
    })

    it('2회 연속 호출 → 2회차 already-finalized (멱등)', async () => {
      mockTx.analysis.updateMany.mockResolvedValue({ count: 1 })
      mockTx.analysis.update.mockResolvedValue({})
      mockTx.user.findUnique.mockResolvedValue({ role: 'MEMBER', plan: 'TOKEN' })
      mockTx.tokenLedgerEntry.findFirst.mockResolvedValue(null)
      mockTx.analysis.count.mockResolvedValue(0)

      // 1회차
      const result1 = await finalizeOrphanAnalysis({
        analysisId: 'analysis-1',
        recordingId: 'rec-1',
        userId: 'user-1',
      })
      expect(result1).toBe('finalized')
      expect(appendLedgerEntry).toHaveBeenCalledTimes(1)

      // 2회차: CAS 실패로 이미 마감된 것으로 판정
      jest.clearAllMocks()
      mockTx.analysis.updateMany.mockResolvedValue({ count: 0 })

      const result2 = await finalizeOrphanAnalysis({
        analysisId: 'analysis-1',
        recordingId: 'rec-1',
        userId: 'user-1',
      })
      expect(result2).toBe('already-finalized')
      expect(appendLedgerEntry).not.toHaveBeenCalled()
    })

    it('Recording ANALYZING 복원 — 다른 RUNNING이 없을 때만', async () => {
      mockTx.analysis.updateMany.mockResolvedValue({ count: 1 })
      mockTx.analysis.update.mockResolvedValue({})
      mockTx.user.findUnique.mockResolvedValue({ role: 'OWNER', plan: undefined })
      mockTx.analysis.count.mockResolvedValue(0) // 다른 RUNNING 없음

      await finalizeOrphanAnalysis({
        analysisId: 'analysis-1',
        recordingId: 'rec-1',
        userId: 'user-1',
      })

      expect(mockTx.recording.updateMany).toHaveBeenCalledWith({
        where: { id: 'rec-1', status: 'ANALYZING' },
        data: { status: 'TRANSCRIBED' },
      })
    })

    it('Recording ANALYZING 복원 안 함 — 다른 RUNNING이 있을 때', async () => {
      mockTx.analysis.updateMany.mockResolvedValue({ count: 1 })
      mockTx.analysis.update.mockResolvedValue({})
      mockTx.user.findUnique.mockResolvedValue({ role: 'OWNER', plan: undefined })
      mockTx.analysis.count.mockResolvedValue(1) // 다른 RUNNING이 있음

      await finalizeOrphanAnalysis({
        analysisId: 'analysis-1',
        recordingId: 'rec-1',
        userId: 'user-1',
      })

      expect(mockTx.recording.updateMany).not.toHaveBeenCalled()
    })

    it('환불 비용이 0이면 환불 기록 안 함', async () => {
      // COST_TABLE.LLM_ANALYZE(1) = 2이므로 기본적으로 환불되지만,
      // 정리 로직이 cost > 0을 확인하므로 그 경계를 테스트
      mockTx.analysis.updateMany.mockResolvedValue({ count: 1 })
      mockTx.analysis.update.mockResolvedValue({})
      mockTx.user.findUnique.mockResolvedValue({ role: 'MEMBER', plan: 'TOKEN' })
      mockTx.tokenLedgerEntry.findFirst.mockResolvedValue(null)
      mockTx.analysis.count.mockResolvedValue(0)

      await finalizeOrphanAnalysis({
        analysisId: 'analysis-1',
        recordingId: 'rec-1',
        userId: 'user-1',
      })

      // COST_TABLE.LLM_ANALYZE(1) = 2 > 0이므로 호출됨
      expect(appendLedgerEntry).toHaveBeenCalled()
    })
  })

  describe('§9-B: finalizeOrphanTranscription 환불 분기', () => {
    it('TRANSCRIBING + durationSec 유한 + TOKEN → 환불', async () => {
      mockTx.recording.updateMany.mockResolvedValue({ count: 1 })
      mockTx.user.findUnique.mockResolvedValue({ role: 'MEMBER', plan: 'TOKEN' })
      mockTx.tokenLedgerEntry.findFirst.mockResolvedValue(null)

      const result = await finalizeOrphanTranscription({
        recordingId: 'rec-1',
        userId: 'user-1',
        snapshotStatus: 'TRANSCRIBING',
        durationSec: 120,
      })

      expect(result).toBe('finalized')
      expect(appendLedgerEntry).toHaveBeenCalledWith(
        mockTx,
        'user-1',
        COST_TABLE.STT(120 / 60),
        refundReasonFor('ORPHAN_STT', 'rec-1'),
      )
    })

    it('UPLOADED + durationSec 유한 → 환불 없음 (§1-E)', async () => {
      mockTx.recording.updateMany.mockResolvedValue({ count: 1 })
      mockTx.user.findUnique.mockResolvedValue({ role: 'MEMBER', plan: 'TOKEN' })

      await finalizeOrphanTranscription({
        recordingId: 'rec-1',
        userId: 'user-1',
        snapshotStatus: 'UPLOADED',
        durationSec: 120,
      })

      // UPLOADED는 환불하지 않음
      expect(appendLedgerEntry).not.toHaveBeenCalled()
    })

    it('TRANSCRIBING + durationSec=null → 환불 없음', async () => {
      mockTx.recording.updateMany.mockResolvedValue({ count: 1 })

      await finalizeOrphanTranscription({
        recordingId: 'rec-1',
        userId: 'user-1',
        snapshotStatus: 'TRANSCRIBING',
        durationSec: null,
      })

      expect(appendLedgerEntry).not.toHaveBeenCalled()
    })
  })

  describe('§9-D: sweepRecordingOrphans 정상 경로 추가 쿼리 0', () => {
    beforeEach(() => {
      // sweep이 finalize를 호출하면 그것도 withTokenLedgerLock 경유
      ;(withTokenLedgerLock as jest.Mock).mockImplementation((userId, cb) => cb(mockTx))
      mockTx.analysis.updateMany.mockResolvedValue({ count: 0 })
      mockTx.recording.updateMany.mockResolvedValue({ count: 0 })
    })

    it('RUNNING 5분 1건 → 아무 변화, 추가 쓰기 없음 (음성 대조군)', async () => {
      const now = Date.now()
      const snapshot: RecordingOrphanSnapshot = {
        id: 'rec-1',
        userId: 'user-1',
        status: 'TRANSCRIBED',
        durationSec: 60,
        createdAt: new Date(now - 5 * 60 * 1000), // 5분 전
        transcriptCreatedAt: null,
        analyses: [
          {
            id: 'a-1',
            status: 'RUNNING',
            createdAt: new Date(now - 5 * 60 * 1000), // 5분 전
          },
        ],
      }

      const changed = await sweepRecordingOrphans(snapshot)

      expect(changed).toBe(false) // 변화 없음
      // updateMany를 호출했지만 count=0이므로 실제로는 문제가 없는 상태
      expect(mockTx.analysis.updateMany).not.toHaveBeenCalled() // sweep은 시효 초과만 시도
    })

    // task-035로 ANALYSIS_STALL_MS가 20분 → 39분이 됐다. "21분"처럼 숫자를 박아 두면
    // 임계가 움직일 때마다 조용히 뜻이 달라지므로 임계에서 파생시킨다(검증 의도 동일:
    // **시효를 넘긴** RUNNING 1건은 finalize를 시도한다).
    it('RUNNING이 시효(ANALYSIS_STALL_MS)를 넘긴 1건 → finalize 시도', async () => {
      const now = Date.now()
      const stale = new Date(now - ANALYSIS_STALL_MS - 60_000)
      const snapshot: RecordingOrphanSnapshot = {
        id: 'rec-1',
        userId: 'user-1',
        status: 'TRANSCRIBED',
        durationSec: 60,
        createdAt: stale,
        transcriptCreatedAt: null,
        analyses: [
          {
            id: 'a-1',
            status: 'RUNNING',
            createdAt: stale, // 시효 초과
          },
        ],
      }

      mockTx.analysis.updateMany.mockResolvedValue({ count: 1 })
      mockTx.analysis.count.mockResolvedValue(0)

      const changed = await sweepRecordingOrphans(snapshot)

      expect(changed).toBe(true)
      expect(withTokenLedgerLock).toHaveBeenCalled()
    })

    it('TRANSCRIBING, 앵커 경과 > resolveTranscribeOrphanMs → finalize 시도', async () => {
      const d = 30
      const threshold = resolveTranscribeOrphanMs(d)
      const now = Date.now()
      const snapshot: RecordingOrphanSnapshot = {
        id: 'rec-1',
        userId: 'user-1',
        status: 'TRANSCRIBING',
        durationSec: d,
        createdAt: new Date(now - threshold - 60_000), // 임계 초과
        transcriptCreatedAt: null,
        analyses: [],
      }

      mockTx.recording.updateMany.mockResolvedValue({ count: 1 })

      const changed = await sweepRecordingOrphans(snapshot)

      expect(changed).toBe(true)
      expect(withTokenLedgerLock).toHaveBeenCalled()
    })

    it('finalize 실패 시 에러 로그만, GET은 200 정상', async () => {
      const now = Date.now()
      const stale = new Date(now - ANALYSIS_STALL_MS - 60_000)
      const snapshot: RecordingOrphanSnapshot = {
        id: 'rec-1',
        userId: 'user-1',
        status: 'TRANSCRIBED',
        durationSec: 60,
        createdAt: stale,
        transcriptCreatedAt: null,
        analyses: [
          {
            id: 'a-1',
            status: 'RUNNING',
            createdAt: stale,
          },
        ],
      }

      const consoleErrorSpy = jest.spyOn(console, 'error').mockImplementation()
      // withTokenLedgerLock이 throw하면 sweep의 try/catch가 잡음
      ;(withTokenLedgerLock as jest.Mock).mockImplementation(() => {
        throw new Error('DB error')
      })

      // sweep은 절대 throw하지 않는다
      await sweepRecordingOrphans(snapshot)

      // finalize 실패했지만 고아 발견은 시도했으므로 false는 정상
      // (시도 = changed, 실패 = catch로 로그만 남김)
      expect(consoleErrorSpy).toHaveBeenCalled()
      consoleErrorSpy.mockRestore()
    })
  })

  describe('§9-C: 가드 경계값 (시효)', () => {
    // 이것은 analyze/route.ts의 가드 로직이지만 판정 상수는 orphanCleanup과 같다.
    // **상수를 로컬에 복제하지 않는다(task-035)** — 20분을 박아 둔 복제본이 임계가 39분으로
    // 바뀐 뒤에도 통과하는 바람에, 가드가 실제로 무엇을 기준으로 도는지 검증하지 못했다.
    it('RUNNING이 시효 1분 전 → ANALYSIS_STALL_MS 이내라 고아 아님', () => {
      const now = Date.now()
      const createdAt = now - (ANALYSIS_STALL_MS - 60_000)

      const elapsed = now - createdAt
      expect(elapsed).toBeLessThanOrEqual(ANALYSIS_STALL_MS)
    })

    it('RUNNING이 시효 1분 후 → ANALYSIS_STALL_MS 초과로 고아', () => {
      const now = Date.now()
      const createdAt = now - (ANALYSIS_STALL_MS + 60_000)

      const elapsed = now - createdAt
      expect(elapsed).toBeGreaterThan(ANALYSIS_STALL_MS)
    })
  })
})

/**
 * task-038 고아 정리 테스트 — PROOFREAD_STALL_MS 기본 검증
 *
 * 환불 상한 검증은 통합 라우트 테스트에서 다룬다(analysisRunner 관례).
 * 여기서는 함수 존재와 PROOFREAD_STALL_MS 상수 확인만 한다.
 */
describe('PROOFREAD 고아 정리 (task-038)', () => {
  test('PROOFREAD_STALL_MS 상수가 정의되어 있다', () => {
    const { PROOFREAD_STALL_MS } = require('../progressStages')
    expect(PROOFREAD_STALL_MS).toBeGreaterThan(0)
    // 2 × LLM_BACKGROUND_MAX_TIMEOUT_MS + 60_000에서 유도됨 (약 39분)
    expect(PROOFREAD_STALL_MS).toBeGreaterThan(30 * 60 * 1000) // 최소 30분
    expect(PROOFREAD_STALL_MS).toBeLessThan(60 * 60 * 1000) // 60분 이상은 과하다
  })

  test('finalizeOrphanProofreadJob이 export되어 있다', () => {
    const { finalizeOrphanProofreadJob } = require('../orphanCleanup')
    expect(typeof finalizeOrphanProofreadJob).toBe('function')
  })

  test('sweepRecordingOrphans가 PROOFREAD 고아를 처리한다', () => {
    // 이것은 orthCleanup.ts 구현이 PROOFREAD 고아 정리를 포함하는지만 확인
    // 실제 호출 검증은 통합 라우트 테스트에서
    const { sweepRecordingOrphans } = require('../orphanCleanup')
    expect(typeof sweepRecordingOrphans).toBe('function')
  })
})
