/**
 * task-015 IMP-002b 회귀 테스트 — `POST /api/recordings/[id]/context`.
 *
 * 이 항목의 핵심은 "무엇을 하는가"만큼이나 **"무엇을 하지 않는가"**다:
 *  - AC-B1/B2: 저장 성공 후 vault·KB 재생성을 트리거한다(화자 표시명·부가정보가 두 파생물에
 *    실제로 박히는 값이므로). 트리거 자체를 여기서 고정하고, 그 결과물 내용은
 *    `src/lib/recordings/__tests__/contextPropagation.test.ts`가 실제 렌더로 검증한다.
 *  - **AC-B3**: `Transcript.contentVersion`을 올리지 않는다 — 표시명 오타를 고칠 때마다 기존
 *    분석에 "수정 전 전사 기준" 배지가 뜨고 재분석(과금)을 권하면 사용자 기대 위반이다.
 *    IMP-002의 트리거를 복붙하면서 `contentVersion++`까지 딸려 오는 실수를 이 테스트가 막는다.
 */
jest.mock('@/lib/auth', () => ({ auth: jest.fn() }))
jest.mock('@/lib/db', () => ({
  prisma: {
    recording: { findUnique: jest.fn(), update: jest.fn() },
    speaker: { updateMany: jest.fn() },
    // 이 라우트가 전사 버전을 건드리지 않는다는 것을 "호출 0회"로 고정하기 위해 mock에는 둔다.
    transcript: { update: jest.fn(), updateMany: jest.fn() },
    analysis: { update: jest.fn(), updateMany: jest.fn() },
  },
}))
jest.mock('@/lib/recordings/derivatives', () => ({ regenerateRecordingDerivatives: jest.fn() }))
jest.mock('@/lib/ai/llmClient', () => ({ chatCompletion: jest.fn() }))
jest.mock('@/lib/billing/usageMeter', () => ({ checkAndCharge: jest.fn(), refundCharge: jest.fn() }))

import { NextRequest } from 'next/server'
import { auth } from '@/lib/auth'
import { prisma } from '@/lib/db'
import { regenerateRecordingDerivatives } from '@/lib/recordings/derivatives'
import { chatCompletion } from '@/lib/ai/llmClient'
import { checkAndCharge } from '@/lib/billing/usageMeter'
import { POST } from '../route'

const SESSION = { user: { id: 'user-1', email: 'o@e.com', name: null, role: 'OWNER' } }

function call(body: unknown, id = 'rec-1') {
  const req = new NextRequest(`http://localhost/api/recordings/${id}/context`, {
    method: 'POST',
    body: JSON.stringify(body),
    headers: { 'Content-Type': 'application/json' },
  })
  return POST(req, { params: Promise.resolve({ id }) })
}

describe('POST /api/recordings/[id]/context — IMP-002b 파생물 재생성 트리거', () => {
  beforeEach(() => {
    jest.clearAllMocks()
    ;(auth as jest.Mock).mockResolvedValue(SESSION)
    ;(prisma.recording.findUnique as jest.Mock).mockResolvedValue({ id: 'rec-1', userId: 'user-1' })
    ;(prisma.recording.update as jest.Mock).mockResolvedValue({})
    ;(prisma.speaker.updateMany as jest.Mock).mockResolvedValue({ count: 1 })
    ;(regenerateRecordingDerivatives as jest.Mock).mockResolvedValue(undefined)
  })

  test('AC-B1 화자 표시명 저장 후 파생물 재생성을 트리거한다', async () => {
    const res = await call({ speakers: [{ id: 'spk-1', displayName: '김팀장' }] })
    expect(res.status).toBe(200)
    expect(prisma.speaker.updateMany).toHaveBeenCalledWith({
      where: { id: 'spk-1', recordingId: 'rec-1' },
      data: { displayName: '김팀장' },
    })
    expect(regenerateRecordingDerivatives).toHaveBeenCalledTimes(1)
    expect((regenerateRecordingDerivatives as jest.Mock).mock.calls[0][0]).toBe('rec-1')
  })

  test('AC-B2 topic/purpose/issues 저장 후에도 같은 트리거가 걸린다', async () => {
    await call({ topic: '분기 계획', purpose: '우선순위 확정', issues: '예산 미정' })
    expect((prisma.recording.update as jest.Mock).mock.calls[0][0].data).toEqual({
      topic: '분기 계획',
      purpose: '우선순위 확정',
      issues: '예산 미정',
    })
    expect(regenerateRecordingDerivatives).toHaveBeenCalledTimes(1)
  })

  test('AC-B3 contentVersion을 올리지 않는다 — Transcript를 아예 건드리지 않는다', async () => {
    await call({ speakers: [{ id: 'spk-1', displayName: '김팀장' }], topic: '분기 계획' })
    expect(prisma.transcript.update).not.toHaveBeenCalled()
    expect(prisma.transcript.updateMany).not.toHaveBeenCalled()
    // 기존 분석의 stale 스탬프도 손대지 않는다(배지가 뜨면 안 되므로).
    expect(prisma.analysis.update).not.toHaveBeenCalled()
    expect(prisma.analysis.updateMany).not.toHaveBeenCalled()
  })

  test('AC-B3 LLM 호출·과금을 유발하지 않는다', async () => {
    await call({ topic: '분기 계획' })
    expect(chatCompletion).not.toHaveBeenCalled()
    expect(checkAndCharge).not.toHaveBeenCalled()
  })

  test('타 사용자 녹음은 404이고 저장·트리거 모두 실행되지 않는다', async () => {
    ;(prisma.recording.findUnique as jest.Mock).mockResolvedValue({ id: 'rec-1', userId: 'other' })
    const res = await call({ topic: 'x' })
    expect(res.status).toBe(404)
    expect(prisma.recording.update).not.toHaveBeenCalled()
    expect(regenerateRecordingDerivatives).not.toHaveBeenCalled()
  })

  test('재생성이 실패해도 저장 응답은 성공이다(fire-and-forget 계약)', async () => {
    ;(regenerateRecordingDerivatives as jest.Mock).mockRejectedValue(new Error('KB 장애'))
    const errSpy = jest.spyOn(console, 'error').mockImplementation(() => {})
    expect((await call({ topic: 'x' })).status).toBe(200)
    await new Promise((r) => setImmediate(r))
    errSpy.mockRestore()
  })
})
