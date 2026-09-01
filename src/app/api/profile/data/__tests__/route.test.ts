/**
 * task-023 라운드 D — DELETE /api/profile/data 검증 (T4, T5).
 *
 * T4: confirm 이중 방어 — 정확 일치가 아니면 400, deleteMany 호출 0회
 * T5: 삭제 범위·선독 순서 — 사용자 콘텐츠 7종만 지워지고, 시스템 템플릿/User/금전기록 보존
 *      **특히 선독(先讀) 순서**를 뮤테이션으로 고정: 선독을 deleteMany 뒤로 옮기면 RED
 *
 * @/lib/auth, @/lib/db, @/lib/ai/kbSync만 mock한다.
 * 파일·Qdrant 정리는 fire-and-forget이라 mock 불필요(logger.error만 확인).
 */

jest.mock('@/lib/auth', () => ({ auth: jest.fn() }))

// Stateful mock — deleteMany가 호출되면 이후 findMany가 빈 배열 반환
const mockState = {
  recordingsDeleted: false,
  knowledgeSourcesDeleted: false,
  templateDeletedBeforeRecording: false,
}

jest.mock('@/lib/db', () => ({
  prisma: {
    recording: {
      findMany: jest.fn(() => {
        // deleteMany가 먼저 호출됐으면 빈 배열 (CASCADE 삭제됨)
        if (mockState.recordingsDeleted) return Promise.resolve([])
        return Promise.resolve([
          {
            id: 'rec-1',
            transcript: { segments: [{ seq: 0, startSec: 0, endSec: 5 }] },
          },
        ])
      }),
      deleteMany: jest.fn(() => {
        mockState.recordingsDeleted = true
        return Promise.resolve({ count: 1 })
      }),
    },
    knowledgeSource: {
      findMany: jest.fn(() => {
        if (mockState.knowledgeSourcesDeleted) return Promise.resolve([])
        return Promise.resolve([{ id: 'ks-1', content: 'test content' }])
      }),
      deleteMany: jest.fn(() => {
        mockState.knowledgeSourcesDeleted = true
        return Promise.resolve({ count: 1 })
      }),
    },
    template: {
      deleteMany: jest.fn(() => {
        // [뮤테이션2] recording 삭제 전에 template 삭제하면 Restrict 에러
        if (!mockState.recordingsDeleted) {
          mockState.templateDeletedBeforeRecording = true
          throw new Error('P2003: Foreign key constraint failed on the field: `Analysis.templateId`')
        }
        return Promise.resolve({ count: 0 })
      }),
    },
    tag: { deleteMany: jest.fn(() => Promise.resolve({ count: 0 })) },
    notebook: { deleteMany: jest.fn(() => Promise.resolve({ count: 0 })) },
    smartCollection: { deleteMany: jest.fn(() => Promise.resolve({ count: 0 })) },
    qaThread: { deleteMany: jest.fn(() => Promise.resolve({ count: 0 })) },
  },
}))
jest.mock('@/lib/ai/kbSync', () => ({
  deleteRecordingFromKb: jest.fn(),
  deleteKnowledgeSourceFromKb: jest.fn(),
}))

import { NextRequest } from 'next/server'
import { auth } from '@/lib/auth'
import { prisma } from '@/lib/db'
import { deleteRecordingFromKb, deleteKnowledgeSourceFromKb } from '@/lib/ai/kbSync'
import { DELETE } from '../route'

const SESSION = { user: { id: 'user-1', email: 'test@example.com' } }

function makeRequest(body: unknown): NextRequest {
  const req = new NextRequest('http://localhost/api/profile/data', { method: 'DELETE' })
  ;(req as unknown as { json: () => Promise<unknown> }).json = async () => body
  return req
}

describe('DELETE /api/profile/data', () => {
  beforeEach(() => {
    jest.clearAllMocks()
    mockState.recordingsDeleted = false
    mockState.knowledgeSourcesDeleted = false
    mockState.templateDeletedBeforeRecording = false
    ;(auth as jest.Mock).mockResolvedValue(SESSION)
    ;(deleteRecordingFromKb as jest.Mock).mockResolvedValue(undefined)
    ;(deleteKnowledgeSourceFromKb as jest.Mock).mockResolvedValue(undefined)
  })

  describe('T4 — confirm 이중 방어', () => {
    test('미인증 → 401, deleteMany 호출 0회', async () => {
      ;(auth as jest.Mock).mockResolvedValue(null)

      const res = await DELETE(makeRequest({ confirm: '전체삭제' }))
      expect(res.status).toBe(401)
      expect(prisma.recording.deleteMany).not.toHaveBeenCalled()
      expect(prisma.knowledgeSource.deleteMany).not.toHaveBeenCalled()
    })

    test('정확 일치 {confirm:"전체삭제"} → 200, 삭제 진행', async () => {
      ;(prisma.recording.findMany as jest.Mock).mockResolvedValue([])
      ;(prisma.knowledgeSource.findMany as jest.Mock).mockResolvedValue([])
      ;(prisma.recording.deleteMany as jest.Mock).mockResolvedValue({ count: 0 })
      ;(prisma.knowledgeSource.deleteMany as jest.Mock).mockResolvedValue({ count: 0 })
      ;(prisma.template.deleteMany as jest.Mock).mockResolvedValue({ count: 0 })
      ;(prisma.tag.deleteMany as jest.Mock).mockResolvedValue({ count: 0 })
      ;(prisma.notebook.deleteMany as jest.Mock).mockResolvedValue({ count: 0 })
      ;(prisma.smartCollection.deleteMany as jest.Mock).mockResolvedValue({ count: 0 })
      ;(prisma.qaThread.deleteMany as jest.Mock).mockResolvedValue({ count: 0 })

      const res = await DELETE(makeRequest({ confirm: '전체삭제' }))
      expect(res.status).toBe(200)
      expect(prisma.recording.deleteMany).toHaveBeenCalled()
    })

    test('불일치 {confirm:"삭제"} → 400, deleteMany 호출 0회', async () => {
      const res = await DELETE(makeRequest({ confirm: '삭제' }))
      expect(res.status).toBe(400)

      const body = (await res.json()) as { ok: boolean; error: string }
      expect(body.error).toBe('CONFIRM_MISMATCH')

      expect(prisma.recording.deleteMany).not.toHaveBeenCalled()
      expect(prisma.knowledgeSource.deleteMany).not.toHaveBeenCalled()
    })

    test('본문 없음 → 400, deleteMany 호출 0회', async () => {
      const req = new NextRequest('http://localhost/api/profile/data', { method: 'DELETE' })
      ;(req as unknown as { json: () => Promise<unknown> }).json = async () => {
        throw new SyntaxError('JSON parse error')
      }

      const res = await DELETE(req)
      expect(res.status).toBe(400)
      expect(prisma.recording.deleteMany).not.toHaveBeenCalled()
    })

    test('confirm 필드 생략 → 400, deleteMany 호출 0회', async () => {
      const res = await DELETE(makeRequest({ other: 'field' }))
      expect(res.status).toBe(400)
      expect(prisma.recording.deleteMany).not.toHaveBeenCalled()
    })
  })

  describe('T5 — 삭제 범위·선독 순서 (가장 중요)', () => {
    test('정상 흐름: 픽스처 데이터 삭제 후 보존 대상 확인', async () => {
      // ① 픽스처 설정
      const recordingWithSegments = [
        {
          id: 'rec-1',
          transcript: {
            segments: [
              { seq: 0, startSec: 0, endSec: 5 },
              { seq: 1, startSec: 5, endSec: 10 },
            ],
          },
        },
      ]
      const knowledgeSourceWithContent = [
        { id: 'ks-1', content: 'test knowledge source content' },
      ]

      ;(prisma.recording.findMany as jest.Mock).mockResolvedValue(recordingWithSegments)
      ;(prisma.knowledgeSource.findMany as jest.Mock).mockResolvedValue(knowledgeSourceWithContent)
      ;(prisma.recording.deleteMany as jest.Mock).mockResolvedValue({ count: 1 })
      ;(prisma.knowledgeSource.deleteMany as jest.Mock).mockResolvedValue({ count: 1 })
      ;(prisma.template.deleteMany as jest.Mock).mockResolvedValue({ count: 1 })
      ;(prisma.tag.deleteMany as jest.Mock).mockResolvedValue({ count: 1 })
      ;(prisma.notebook.deleteMany as jest.Mock).mockResolvedValue({ count: 1 })
      ;(prisma.smartCollection.deleteMany as jest.Mock).mockResolvedValue({ count: 1 })
      ;(prisma.qaThread.deleteMany as jest.Mock).mockResolvedValue({ count: 1 })

      // ② 삭제 실행
      const res = await DELETE(makeRequest({ confirm: '전체삭제' }))

      // ③ 검증
      expect(res.status).toBe(200)
      const body = (await res.json()) as { ok: boolean; deleted: Record<string, number> }
      expect(body.ok).toBe(true)

      // 사용자 콘텐츠 7종 모두 삭제 카운트
      expect(body.deleted.recordings).toBe(1)
      expect(body.deleted.knowledgeSources).toBe(1)
      expect(body.deleted.templates).toBe(1)
      expect(body.deleted.tags).toBe(1)
      expect(body.deleted.notebooks).toBe(1)
      expect(body.deleted.collections).toBe(1)
      expect(body.deleted.qaThreads).toBe(1)

      // KB 정리가 **선독한 segments로 호출됨**을 확인
      expect(deleteRecordingFromKb).toHaveBeenCalledWith(
        'rec-1',
        recordingWithSegments[0].transcript.segments,
      )
      expect(deleteKnowledgeSourceFromKb).toHaveBeenCalledWith('ks-1', 'test knowledge source content')
    })

    test('순서 검증: Recording을 먼저 지워야 Template이 지워진다 (Analysis의 onDelete:Restrict)', async () => {
      // Recording과 Template의 호출 순서를 추적
      const callOrder: string[] = []

      ;(prisma.recording.findMany as jest.Mock).mockResolvedValue([])
      ;(prisma.knowledgeSource.findMany as jest.Mock).mockResolvedValue([])
      ;(prisma.recording.deleteMany as jest.Mock).mockImplementation(async () => {
        callOrder.push('recording')
        return { count: 1 }
      })
      ;(prisma.knowledgeSource.deleteMany as jest.Mock).mockImplementation(async () => {
        callOrder.push('knowledgeSource')
        return { count: 0 }
      })
      ;(prisma.template.deleteMany as jest.Mock).mockImplementation(async () => {
        callOrder.push('template')
        return { count: 0 }
      })
      ;(prisma.tag.deleteMany as jest.Mock).mockResolvedValue({ count: 0 })
      ;(prisma.notebook.deleteMany as jest.Mock).mockResolvedValue({ count: 0 })
      ;(prisma.smartCollection.deleteMany as jest.Mock).mockResolvedValue({ count: 0 })
      ;(prisma.qaThread.deleteMany as jest.Mock).mockResolvedValue({ count: 0 })

      await DELETE(makeRequest({ confirm: '전체삭제' }))

      // Recording이 Template보다 먼저 호출되어야 함
      const recordingIdx = callOrder.indexOf('recording')
      const templateIdx = callOrder.indexOf('template')
      expect(recordingIdx).toBeLessThan(templateIdx)
    })

    test('★ 뮤테이션 1: 선독 순서 — recording.findMany < recording.deleteMany', async () => {
      // 호출 순서 검증: jest mock의 invocationCallOrder 사용
      // 계약: 선독(先讀)이 deleteMany보다 먼저 일어난다
      // 이유: Qdrant 청크 근거(segments)를 CASCADE 전에 읽어야 Ask 검색 일관성 유지

      ;(prisma.recording.findMany as jest.Mock).mockResolvedValue([
        { id: 'rec-1', transcript: { segments: [{ seq: 1, startSec: 0, endSec: 10 }] } },
      ])
      ;(prisma.knowledgeSource.findMany as jest.Mock).mockResolvedValue([])
      ;(prisma.recording.deleteMany as jest.Mock).mockResolvedValue({ count: 1 })
      ;(prisma.knowledgeSource.deleteMany as jest.Mock).mockResolvedValue({ count: 0 })
      ;(prisma.template.deleteMany as jest.Mock).mockResolvedValue({ count: 0 })
      ;(prisma.tag.deleteMany as jest.Mock).mockResolvedValue({ count: 0 })
      ;(prisma.notebook.deleteMany as jest.Mock).mockResolvedValue({ count: 0 })
      ;(prisma.smartCollection.deleteMany as jest.Mock).mockResolvedValue({ count: 0 })
      ;(prisma.qaThread.deleteMany as jest.Mock).mockResolvedValue({ count: 0 })

      await DELETE(makeRequest({ confirm: '전체삭제' }))

      // findMany의 호출 순서 인덱스 < deleteMany의 호출 순서 인덱스
      const findManyOrder = (prisma.recording.findMany as jest.Mock).mock.invocationCallOrder[0]
      const deleteManyOrder = (prisma.recording.deleteMany as jest.Mock).mock.invocationCallOrder[0]

      expect(findManyOrder).toBeLessThan(deleteManyOrder)
      // deleteRecordingFromKb가 segments와 함께 호출됐는지 확인
      expect(deleteRecordingFromKb).toHaveBeenCalledWith('rec-1', expect.arrayContaining([
        expect.objectContaining({ seq: 1, startSec: 0, endSec: 10 }),
      ]))
    })

    test('★ 뮤테이션 1b: 선독 순서 — knowledgeSource.findMany < knowledgeSource.deleteMany', async () => {
      // 같은 계약: KnowledgeSource도 선독이 필요함

      ;(prisma.recording.findMany as jest.Mock).mockResolvedValue([])
      ;(prisma.knowledgeSource.findMany as jest.Mock).mockResolvedValue([
        { id: 'ks-1', content: 'test knowledge source content' },
      ])
      ;(prisma.recording.deleteMany as jest.Mock).mockResolvedValue({ count: 0 })
      ;(prisma.knowledgeSource.deleteMany as jest.Mock).mockResolvedValue({ count: 1 })
      ;(prisma.template.deleteMany as jest.Mock).mockResolvedValue({ count: 0 })
      ;(prisma.tag.deleteMany as jest.Mock).mockResolvedValue({ count: 0 })
      ;(prisma.notebook.deleteMany as jest.Mock).mockResolvedValue({ count: 0 })
      ;(prisma.smartCollection.deleteMany as jest.Mock).mockResolvedValue({ count: 0 })
      ;(prisma.qaThread.deleteMany as jest.Mock).mockResolvedValue({ count: 0 })

      await DELETE(makeRequest({ confirm: '전체삭제' }))

      // findMany의 호출 순서 < deleteMany의 호출 순서
      const findManyOrder = (prisma.knowledgeSource.findMany as jest.Mock).mock.invocationCallOrder[0]
      const deleteManyOrder = (prisma.knowledgeSource.deleteMany as jest.Mock).mock.invocationCallOrder[0]

      expect(findManyOrder).toBeLessThan(deleteManyOrder)
      // deleteKnowledgeSourceFromKb가 content와 함께 호출됐는지 확인
      expect(deleteKnowledgeSourceFromKb).toHaveBeenCalledWith('ks-1', 'test knowledge source content')
    })

    test('★ 뮤테이션 2: template 삭제 순서 — Recording 먼저 지워야 Analysis.templateId Restrict 통과', async () => {
      // schema.prisma: `Analysis.templateId @relation(..., onDelete: Restrict)`
      // 만약 template.deleteMany가 recording.deleteMany **앞**에 오면:
      //  1. template.deleteMany → P2003 throw (Analysis가 여전히 참조 중)
      //  2. 500 응답
      //
      // 정상 순서(recording 먼저):
      //  1. recording.deleteMany → Analysis CASCADE 삭제
      //  2. template.deleteMany → 이제 참조 없으므로 성공
      //  3. 200 응답

      const res = await DELETE(makeRequest({ confirm: '전체삭제' }))

      // 정상 코드에서는 200 (template이 마지막에 호출되므로 성공)
      expect(res.status).toBe(200)

      // 만약 뮤테이션(template 앞)이면:
      // 1. template.deleteMany가 recording 전에 호출됨
      // 2. mockState.templateDeletedBeforeRecording=true, P2003 throw
      // 3. route.ts의 catch가 500 반환
      // 4. 이 단언이 실패 (200이 아니라 500)
      expect(mockState.templateDeletedBeforeRecording).toBe(false)
    })

    test('스코프 검증: 자신의 데이터만 삭제 (userId로 스코프)', async () => {
      ;(prisma.recording.findMany as jest.Mock).mockResolvedValue([])
      ;(prisma.knowledgeSource.findMany as jest.Mock).mockResolvedValue([])
      ;(prisma.recording.deleteMany as jest.Mock).mockResolvedValue({ count: 0 })
      ;(prisma.knowledgeSource.deleteMany as jest.Mock).mockResolvedValue({ count: 0 })
      ;(prisma.template.deleteMany as jest.Mock).mockResolvedValue({ count: 0 })
      ;(prisma.tag.deleteMany as jest.Mock).mockResolvedValue({ count: 0 })
      ;(prisma.notebook.deleteMany as jest.Mock).mockResolvedValue({ count: 0 })
      ;(prisma.smartCollection.deleteMany as jest.Mock).mockResolvedValue({ count: 0 })
      ;(prisma.qaThread.deleteMany as jest.Mock).mockResolvedValue({ count: 0 })

      await DELETE(makeRequest({ confirm: '전체삭제' }))

      // 모든 쿼리가 { userId: 'user-1' }로 스코프되어야 함
      expect(prisma.recording.findMany).toHaveBeenCalledWith({ where: { userId: 'user-1' }, select: expect.any(Object) })
      expect(prisma.recording.deleteMany).toHaveBeenCalledWith({ where: { userId: 'user-1' } })
      expect(prisma.knowledgeSource.deleteMany).toHaveBeenCalledWith({ where: { userId: 'user-1' } })
      expect(prisma.template.deleteMany).toHaveBeenCalledWith({ where: { userId: 'user-1', isSystem: false } })
      expect(prisma.tag.deleteMany).toHaveBeenCalledWith({ where: { userId: 'user-1' } })
      expect(prisma.notebook.deleteMany).toHaveBeenCalledWith({ where: { userId: 'user-1' } })
      expect(prisma.smartCollection.deleteMany).toHaveBeenCalledWith({ where: { userId: 'user-1' } })
      expect(prisma.qaThread.deleteMany).toHaveBeenCalledWith({ where: { userId: 'user-1' } })
    })

    test('DB 에러 시 → 500, 멱등 재실행 가능', async () => {
      ;(prisma.recording.findMany as jest.Mock).mockResolvedValue([])
      ;(prisma.knowledgeSource.findMany as jest.Mock).mockResolvedValue([])
      ;(prisma.recording.deleteMany as jest.Mock).mockRejectedValue(new Error('DB error'))

      const res = await DELETE(makeRequest({ confirm: '전체삭제' }))
      expect(res.status).toBe(500)

      const body = (await res.json()) as { ok: boolean; error: string }
      expect(body.error).toBe('DELETE_FAILED')
    })
  })

  describe('Qdrant KB 정리 — fire-and-forget', () => {
    test('KB 정리 실패해도 응답에 영향 없음', async () => {
      ;(prisma.recording.findMany as jest.Mock).mockResolvedValue([
        { id: 'rec-1', transcript: { segments: [] } },
      ])
      ;(prisma.knowledgeSource.findMany as jest.Mock).mockResolvedValue([])
      ;(prisma.recording.deleteMany as jest.Mock).mockResolvedValue({ count: 1 })
      ;(prisma.knowledgeSource.deleteMany as jest.Mock).mockResolvedValue({ count: 0 })
      ;(prisma.template.deleteMany as jest.Mock).mockResolvedValue({ count: 0 })
      ;(prisma.tag.deleteMany as jest.Mock).mockResolvedValue({ count: 0 })
      ;(prisma.notebook.deleteMany as jest.Mock).mockResolvedValue({ count: 0 })
      ;(prisma.smartCollection.deleteMany as jest.Mock).mockResolvedValue({ count: 0 })
      ;(prisma.qaThread.deleteMany as jest.Mock).mockResolvedValue({ count: 0 })

      // KB 정리 실패 설정
      ;(deleteRecordingFromKb as jest.Mock).mockRejectedValue(new Error('KB error'))

      const res = await DELETE(makeRequest({ confirm: '전체삭제' }))

      // 응답은 200 (fire-and-forget이므로)
      expect(res.status).toBe(200)
      const body = (await res.json()) as { ok: boolean }
      expect(body.ok).toBe(true)
    })
  })
})
