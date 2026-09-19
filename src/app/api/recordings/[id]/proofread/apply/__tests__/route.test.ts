/**
 * POST /api/recordings/[id]/proofread/apply — 선택한 교정 항목 일괄 적용(task-038).
 *
 * 핵심 검증:
 * - 소유권·입력 검증
 * - contentVersion 정확히 +1
 * - regenerateRecordingDerivatives 정확히 1회
 * - PATCH 헤더 불변식(seq/startSec/endSec 변경 안 함)
 */
jest.mock('@/lib/auth', () => ({ auth: jest.fn() }))
jest.mock('@/lib/db', () => ({
  prisma: {
    recording: { findFirst: jest.fn() },
    proofreadJob: { findFirst: jest.fn() },
    proofreadSuggestion: { findMany: jest.fn(), updateMany: jest.fn() },
    transcriptSegment: { findMany: jest.fn(), updateMany: jest.fn() },
    transcript: { findUnique: jest.fn(), update: jest.fn() },
    analysis: { count: jest.fn() },
    $transaction: jest.fn(),
  },
}))
jest.mock('@/lib/recordings/derivatives', () => ({
  regenerateRecordingDerivatives: jest.fn(),
}))

import { NextRequest } from 'next/server'
import { auth } from '@/lib/auth'
import { prisma } from '@/lib/db'
import { regenerateRecordingDerivatives } from '@/lib/recordings/derivatives'
import { POST } from '../route'

const SESSION = { user: { id: 'user-1', email: 'test@example.com', name: null, role: 'OWNER' } }

function makeRequest(body: any): NextRequest {
  return new NextRequest('http://localhost/api/recordings/rec-1/proofread/apply', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  })
}

function callPost(id = 'rec-1', body: any = {}) {
  return POST(makeRequest(body), { params: Promise.resolve({ id }) })
}

describe('POST /api/recordings/[id]/proofread/apply', () => {
  beforeEach(() => {
    jest.clearAllMocks()
    ;(auth as jest.Mock).mockResolvedValue(SESSION)
    ;(regenerateRecordingDerivatives as jest.Mock).mockResolvedValue(undefined)
  })

  describe('인증 및 입력 검증', () => {
    test('세션 없으면 401', async () => {
      ;(auth as jest.Mock).mockResolvedValue(null)

      const res = await callPost('rec-1', { jobId: 'j-1', itemIds: ['i-1'] })
      expect(res.status).toBe(401)
    })

    test('jobId 없음 → 400', async () => {
      const res = await callPost('rec-1', { itemIds: ['i-1'] })
      expect(res.status).toBe(400)
    })

    test('itemIds 미배열 → 400', async () => {
      const res = await callPost('rec-1', { jobId: 'j-1', itemIds: 'i-1' })
      expect(res.status).toBe(400)
    })

    test('itemIds 빈 배열 → 400', async () => {
      const res = await callPost('rec-1', { jobId: 'j-1', itemIds: [] })
      expect(res.status).toBe(400)
    })
  })

  describe('소유권 검증', () => {
    test('타 사용자 녹음 → 404', async () => {
      ;(prisma.recording.findFirst as jest.Mock).mockResolvedValue(null)

      const res = await callPost('rec-other', { jobId: 'j-1', itemIds: ['i-1'] })
      expect(res.status).toBe(404)
      expect(prisma.recording.findFirst).toHaveBeenCalledWith(
        expect.objectContaining({ where: { id: 'rec-other', userId: 'user-1' } }),
      )
    })

    test('타 사용자 job → 404', async () => {
      ;(prisma.recording.findFirst as jest.Mock).mockResolvedValue({
        id: 'rec-1',
        status: 'TRANSCRIBED',
        transcript: { id: 'tx-1', progressPct: 100, _count: { segments: 10 } },
      })
      ;(prisma.proofreadJob.findFirst as jest.Mock).mockResolvedValue(null)

      const res = await callPost('rec-1', { jobId: 'j-other', itemIds: ['i-1'] })
      expect(res.status).toBe(404)
    })
  })

  describe('상태 게이트', () => {
    test('progressPct < 100 → 409', async () => {
      ;(prisma.recording.findFirst as jest.Mock).mockResolvedValue({
        id: 'rec-1',
        status: 'TRANSCRIBED',
        transcript: { id: 'tx-1', progressPct: 85, _count: { segments: 10 } },
      })

      const res = await callPost('rec-1', { jobId: 'j-1', itemIds: ['i-1'] })
      expect(res.status).toBe(409)
    })

    test('transcript 없음 → 409', async () => {
      ;(prisma.recording.findFirst as jest.Mock).mockResolvedValue({
        id: 'rec-1',
        status: 'TRANSCRIBED',
        transcript: null,
      })

      const res = await callPost('rec-1', { jobId: 'j-1', itemIds: ['i-1'] })
      expect(res.status).toBe(409)
    })
  })

  describe('이미 적용된 항목(CAS)', () => {
    test('appliedAt != null 항목은 ALREADY_APPLIED로 건너뜀', async () => {
      ;(prisma.recording.findFirst as jest.Mock).mockResolvedValue({
        id: 'rec-1',
        status: 'TRANSCRIBED',
        transcript: { id: 'tx-1', progressPct: 100, _count: { segments: 1 } },
      })
      ;(prisma.proofreadJob.findFirst as jest.Mock).mockResolvedValue({ id: 'j-1' })
      ;(prisma.proofreadSuggestion.findMany as jest.Mock).mockResolvedValue([
        {
          id: 'i-applied',
          segmentId: 'seg-1',
          original: 'old',
          suggested: 'new',
          charOffset: 0,
          appliedAt: '2026-09-18T10:00:00Z',
        },
      ])

      const res = await callPost('rec-1', { jobId: 'j-1', itemIds: ['i-applied'] })
      const body = (await res.json()) as any

      expect(res.status).toBe(200)
      expect(body.applied.length).toBe(0)
      expect(body.skipped.some((s: any) => s.reason === 'ALREADY_APPLIED')).toBe(true)
    })
  })

  describe('stale 항목 (전사 변경)', () => {
    test('세그먼트 텍스트 변경으로 원문 미발견 → STALE', async () => {
      ;(prisma.recording.findFirst as jest.Mock).mockResolvedValue({
        id: 'rec-1',
        status: 'TRANSCRIBED',
        transcript: { id: 'tx-1', progressPct: 100, _count: { segments: 1 } },
      })
      ;(prisma.proofreadJob.findFirst as jest.Mock).mockResolvedValue({ id: 'j-1' })
      ;(prisma.proofreadSuggestion.findMany as jest.Mock).mockResolvedValue([
        {
          id: 'i-stale',
          segmentId: 'seg-1',
          original: 'wrong',
          suggested: 'right',
          charOffset: 0,
          appliedAt: null,
        },
      ])
      // 세그먼트 텍스트가 다름
      ;(prisma.transcriptSegment.findMany as jest.Mock).mockResolvedValue([
        { id: 'seg-1', text: 'different text' },
      ])

      const res = await callPost('rec-1', { jobId: 'j-1', itemIds: ['i-stale'] })
      const body = (await res.json()) as any

      expect(res.status).toBe(200)
      expect(body.skipped.some((s: any) => s.reason === 'STALE')).toBe(true)
    })
  })

  describe('contentVersion 증가 검증', () => {
    test('contentVersion 정확히 +1 (N건 적용해도)', async () => {
      ;(prisma.recording.findFirst as jest.Mock).mockResolvedValue({
        id: 'rec-1',
        status: 'TRANSCRIBED',
        transcript: { id: 'tx-1', progressPct: 100, _count: { segments: 1 } },
      })
      ;(prisma.proofreadJob.findFirst as jest.Mock).mockResolvedValue({ id: 'j-1' })
      ;(prisma.proofreadSuggestion.findMany as jest.Mock).mockResolvedValue([
        {
          id: 'i-1',
          segmentId: 'seg-1',
          original: 'a',
          suggested: 'b',
          charOffset: 0,
          appliedAt: null,
        },
        {
          id: 'i-2',
          segmentId: 'seg-1',
          original: 'c',
          suggested: 'd',
          charOffset: 2,
          appliedAt: null,
        },
      ])
      ;(prisma.transcriptSegment.findMany as jest.Mock).mockResolvedValue([
        { id: 'seg-1', text: 'abc' },
      ])

      let updateData: any = null
      ;(prisma.$transaction as jest.Mock).mockImplementation(async (fn) => {
        const tx = {
          transcriptSegment: {
            updateMany: jest.fn().mockResolvedValue({ count: 1 }),
            findMany: jest.fn().mockResolvedValue([{ text: 'bbd', seq: 0 }]),
          },
          proofreadSuggestion: { updateMany: jest.fn().mockResolvedValue({ count: 2 }) },
          transcript: {
            update: jest.fn().mockImplementation((args) => {
              updateData = args.data.contentVersion
              return Promise.resolve({ contentVersion: 2 })
            }),
          },
          analysis: { count: jest.fn().mockResolvedValue(0) },
        }
        return fn(tx)
      })

      await callPost('rec-1', { jobId: 'j-1', itemIds: ['i-1', 'i-2'] })

      // increment: 1을 검증
      expect(updateData).toEqual({ increment: 1 })
    })
  })

  describe('파생물 재생성', () => {
    test('regenerateRecordingDerivatives 정확히 1회', async () => {
      ;(prisma.recording.findFirst as jest.Mock).mockResolvedValue({
        id: 'rec-1',
        status: 'TRANSCRIBED',
        transcript: { id: 'tx-1', progressPct: 100, _count: { segments: 1 } },
      })
      ;(prisma.proofreadJob.findFirst as jest.Mock).mockResolvedValue({ id: 'j-1' })
      ;(prisma.proofreadSuggestion.findMany as jest.Mock).mockResolvedValue([
        {
          id: 'i-1',
          segmentId: 'seg-1',
          original: 'wrong',
          suggested: 'right',
          charOffset: 0,
          appliedAt: null,
        },
      ])
      ;(prisma.transcriptSegment.findMany as jest.Mock).mockResolvedValue([
        { id: 'seg-1', text: 'wrong' },
      ])
      ;(prisma.$transaction as jest.Mock).mockImplementation(async (fn) => {
        const tx = {
          transcriptSegment: {
            updateMany: jest.fn().mockResolvedValue({ count: 1 }),
            findMany: jest.fn().mockResolvedValue([{ text: 'right', seq: 0 }]),
          },
          proofreadSuggestion: { updateMany: jest.fn().mockResolvedValue({ count: 1 }) },
          transcript: { update: jest.fn().mockResolvedValue({ contentVersion: 2 }) },
          analysis: { count: jest.fn().mockResolvedValue(0) },
        }
        return fn(tx)
      })

      await callPost('rec-1', { jobId: 'j-1', itemIds: ['i-1'] })

      expect(regenerateRecordingDerivatives).toHaveBeenCalledTimes(1)
      expect(regenerateRecordingDerivatives).toHaveBeenCalledWith('rec-1', expect.any(String))
    })

    test('적용 항목 0건이면 regenerate 호출 안 함', async () => {
      ;(prisma.recording.findFirst as jest.Mock).mockResolvedValue({
        id: 'rec-1',
        status: 'TRANSCRIBED',
        transcript: { id: 'tx-1', progressPct: 100, _count: { segments: 1 } },
      })
      ;(prisma.proofreadJob.findFirst as jest.Mock).mockResolvedValue({ id: 'j-1' })
      ;(prisma.proofreadSuggestion.findMany as jest.Mock).mockResolvedValue([
        {
          id: 'i-applied',
          segmentId: 'seg-1',
          original: 'old',
          suggested: 'new',
          charOffset: 0,
          appliedAt: '2026-09-18T10:00:00Z',
        },
      ])

      const res = await callPost('rec-1', { jobId: 'j-1', itemIds: ['i-applied'] })
      expect(res.status).toBe(200)
      expect(regenerateRecordingDerivatives).not.toHaveBeenCalled()
    })
  })

  describe('입력 제약', () => {
    test('5,000자 초과 → TOO_LONG', async () => {
      const longText = 'x'.repeat(5001)
      ;(prisma.recording.findFirst as jest.Mock).mockResolvedValue({
        id: 'rec-1',
        status: 'TRANSCRIBED',
        transcript: { id: 'tx-1', progressPct: 100, _count: { segments: 1 } },
      })
      ;(prisma.proofreadJob.findFirst as jest.Mock).mockResolvedValue({ id: 'j-1' })
      ;(prisma.proofreadSuggestion.findMany as jest.Mock).mockResolvedValue([
        {
          id: 'i-long',
          segmentId: 'seg-1',
          original: 'x',
          suggested: longText,
          charOffset: 0,
          appliedAt: null,
        },
      ])
      ;(prisma.transcriptSegment.findMany as jest.Mock).mockResolvedValue([
        { id: 'seg-1', text: 'x' },
      ])

      const res = await callPost('rec-1', { jobId: 'j-1', itemIds: ['i-long'] })
      const body = (await res.json()) as any

      expect(res.status).toBe(200)
      expect(body.skipped.some((s: any) => s.reason === 'TOO_LONG')).toBe(true)
    })

    test('빈 문자열 → EMPTY', async () => {
      ;(prisma.recording.findFirst as jest.Mock).mockResolvedValue({
        id: 'rec-1',
        status: 'TRANSCRIBED',
        transcript: { id: 'tx-1', progressPct: 100, _count: { segments: 1 } },
      })
      ;(prisma.proofreadJob.findFirst as jest.Mock).mockResolvedValue({ id: 'j-1' })
      ;(prisma.proofreadSuggestion.findMany as jest.Mock).mockResolvedValue([
        {
          id: 'i-empty',
          segmentId: 'seg-1',
          original: 'text',
          suggested: '',
          charOffset: 0,
          appliedAt: null,
        },
      ])
      ;(prisma.transcriptSegment.findMany as jest.Mock).mockResolvedValue([
        { id: 'seg-1', text: 'text' },
      ])

      const res = await callPost('rec-1', { jobId: 'j-1', itemIds: ['i-empty'] })
      const body = (await res.json()) as any

      expect(res.status).toBe(200)
      expect(body.skipped.some((s: any) => s.reason === 'EMPTY')).toBe(true)
    })
  })

  /**
   * REV-038 HIGH-2 · HIGH-3 — Reviewer가 변이로 찾아낸 검증 공백을 메운다.
   *
   * 감사 실측: 쓰기 쿼리의 소유권 조건을 통째로 지워도, `data`에 `seq: 999`를 끼워 넣어도
   * 기존 15건이 전부 초록이었다. mock이 `where`/`data`의 **형태를 검사하지 않기** 때문이다.
   * 두 계약 모두 이 라우트 헤더가 근거로 내세운 것이라, 회귀를 잡는 단언이 없으면 주석만
   * 남고 보호막은 없는 상태가 된다.
   */
  describe('REV-038 쓰기 계약 — 소유권 스코프와 불변식', () => {
    /** 트랜잭션 내 `transcriptSegment.updateMany` 호출 인자를 그대로 포착한다. */
    async function captureSegmentWrites() {
      ;(prisma.recording.findFirst as jest.Mock).mockResolvedValue({
        id: 'rec-1',
        status: 'TRANSCRIBED',
        transcript: { id: 'tx-1', progressPct: 100, _count: { segments: 10 } },
      })
      ;(prisma.proofreadJob.findFirst as jest.Mock).mockResolvedValue({ id: 'j-1', recordingId: 'rec-1' })
      ;(prisma.proofreadSuggestion.findMany as jest.Mock).mockResolvedValue([
        { id: 'i-1', segmentId: 'seg-1', original: 'a', suggested: 'b', charOffset: 0, appliedAt: null },
      ])
      ;(prisma.transcriptSegment.findMany as jest.Mock).mockResolvedValue([{ id: 'seg-1', text: 'abc' }])

      const segUpdateMany = jest.fn().mockResolvedValue({ count: 1 })
      ;(prisma.$transaction as jest.Mock).mockImplementation(async (fn) =>
        fn({
          transcriptSegment: {
            updateMany: segUpdateMany,
            findMany: jest.fn().mockResolvedValue([{ text: 'bbc', seq: 0 }]),
          },
          proofreadSuggestion: { updateMany: jest.fn().mockResolvedValue({ count: 1 }) },
          transcript: { update: jest.fn().mockResolvedValue({ contentVersion: 2 }) },
          analysis: { count: jest.fn().mockResolvedValue(0) },
        }),
      )

      await callPost('rec-1', { jobId: 'j-1', itemIds: ['i-1'] })
      expect(segUpdateMany).toHaveBeenCalled()
      return segUpdateMany.mock.calls[0][0]
    }

    test('HIGH-2 — 세그먼트 쓰기 where에 소유권 조건이 들어간다(TOCTOU)', async () => {
      const args = await captureSegmentWrites()

      // id만으로 쓰면 다른 사용자의 세그먼트를 고칠 수 있다. 조회 시점 확인만으로는 부족하다.
      expect(args.where).toEqual({
        id: 'seg-1',
        transcript: { recordingId: 'rec-1', recording: { userId: 'user-1' } },
      })
    })

    test('HIGH-3 — data는 text/editedAt 두 키뿐이다(seq·시각 불변)', async () => {
      const args = await captureSegmentWrites()

      // seq/startSec/endSec가 바뀌면 KB 청크 경계·point ID·`#t-<startSec>` 앵커가 전부 깨지고
      // "삭제 없는 순수 재업서트" 전제가 무너진다(PATCH 라우트 헤더의 불변식).
      expect(Object.keys(args.data).sort()).toEqual(['editedAt', 'text'])
      expect(args.data.text).toBe('bbc')
      expect(args.data.editedAt).toBeInstanceOf(Date)
    })
  })

  /**
   * task-040 — 사용자가 제안을 직접 고쳐 적용한다.
   *
   * AI 제안이 늘 맞지는 않으므로 "받거나 버리거나" 두 갈래만 두지 않는다. 검증은 제안과 같은
   * 기준을 써야 한다 — 여기만 느슨하면 러너가 폐기하는 형태가 사용자 입력으로 우회해 들어온다.
   */
  describe('edits — 고쳐 쓴 단어로 적용', () => {
    function setupOne(original = 'a', suggested = 'b', text = 'abc') {
      ;(prisma.recording.findFirst as jest.Mock).mockResolvedValue({
        id: 'rec-1',
        status: 'TRANSCRIBED',
        transcript: { id: 'tx-1', progressPct: 100, _count: { segments: 10 } },
      })
      ;(prisma.proofreadJob.findFirst as jest.Mock).mockResolvedValue({ id: 'j-1', recordingId: 'rec-1' })
      ;(prisma.proofreadSuggestion.findMany as jest.Mock).mockResolvedValue([
        { id: 'i-1', segmentId: 'seg-1', original, suggested, charOffset: 0, appliedAt: null },
      ])
      ;(prisma.transcriptSegment.findMany as jest.Mock).mockResolvedValue([{ id: 'seg-1', text }])

      const segUpdateMany = jest.fn().mockResolvedValue({ count: 1 })
      ;(prisma.$transaction as jest.Mock).mockImplementation(async (fn) =>
        fn({
          transcriptSegment: {
            updateMany: segUpdateMany,
            findMany: jest.fn().mockResolvedValue([{ text: 'x', seq: 0 }]),
          },
          proofreadSuggestion: { updateMany: jest.fn().mockResolvedValue({ count: 1 }) },
          transcript: { update: jest.fn().mockResolvedValue({ contentVersion: 2 }) },
          analysis: { count: jest.fn().mockResolvedValue(0) },
        }),
      )
      return segUpdateMany
    }

    test('고쳐 쓴 값이 AI 제안을 이긴다', async () => {
      const segUpdateMany = setupOne('싱글렉', '싱글셋', '싱글렉을 한다')

      await callPost('rec-1', { jobId: 'j-1', itemIds: ['i-1'], edits: { 'i-1': '싱글레그' } })

      expect(segUpdateMany.mock.calls[0][0].data.text).toBe('싱글레그을 한다')
    })

    test('edits가 없으면 저장된 제안을 그대로 쓴다', async () => {
      const segUpdateMany = setupOne('싱글렉', '싱글셋', '싱글렉을 한다')

      await callPost('rec-1', { jobId: 'j-1', itemIds: ['i-1'] })

      expect(segUpdateMany.mock.calls[0][0].data.text).toBe('싱글셋을 한다')
    })

    test('빈 값은 거절한다 — 단어가 통째로 사라지는 적용을 막는다', async () => {
      setupOne()

      const res = await callPost('rec-1', { jobId: 'j-1', itemIds: ['i-1'], edits: { 'i-1': '   ' } })

      expect(res.status).toBe(400)
    })

    test('40자를 넘으면 거절한다 — 러너의 폐기 기준과 같은 값', async () => {
      setupOne()

      const res = await callPost('rec-1', {
        jobId: 'j-1',
        itemIds: ['i-1'],
        edits: { 'i-1': 'ㄱ'.repeat(41) },
      })

      expect(res.status).toBe(400)
    })

    test('문자열이 아닌 값은 거절한다', async () => {
      setupOne()

      const res = await callPost('rec-1', { jobId: 'j-1', itemIds: ['i-1'], edits: { 'i-1': 123 } })

      expect(res.status).toBe(400)
    })

    test('배열로 오면 거절한다', async () => {
      setupOne()

      const res = await callPost('rec-1', { jobId: 'j-1', itemIds: ['i-1'], edits: ['x'] })

      expect(res.status).toBe(400)
    })
  })
})
