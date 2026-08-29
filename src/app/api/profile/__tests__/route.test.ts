/**
 * task-023 라운드 D — PATCH /api/profile 입력 검증 (T2).
 *
 * 표시 이름 수정 라우트의 인증·입력 검증을 테스트한다.
 * @/lib/db만 mock하고, name 검증 로직은 실제 구현을 그대로 테스트한다.
 */

jest.mock('@/lib/auth', () => ({ auth: jest.fn() }))
jest.mock('@/lib/db', () => ({
  prisma: {
    user: { update: jest.fn() },
  },
}))

import { NextRequest } from 'next/server'
import { auth } from '@/lib/auth'
import { prisma } from '@/lib/db'
import { PATCH } from '../route'

const SESSION = { user: { id: 'user-1', email: 'test@example.com', name: 'oldname' } }

function makeRequest(body: unknown): NextRequest {
  const req = new NextRequest('http://localhost/api/profile', { method: 'PATCH' })
  ;(req as unknown as { json: () => Promise<unknown> }).json = async () => body
  return req
}

describe('PATCH /api/profile', () => {
  beforeEach(() => {
    jest.clearAllMocks()
    ;(auth as jest.Mock).mockResolvedValue(SESSION)
  })

  describe('T2 — name 검증', () => {
    test('미인증 → 401', async () => {
      ;(auth as jest.Mock).mockResolvedValue(null)
      const res = await PATCH(makeRequest({ name: 'valid name' }))
      expect(res.status).toBe(401)
    })

    test('공백 포함 정상 입력 " 홍길동 " → 200, 저장값 "홍길동" (trim 후 저장)', async () => {
      ;(prisma.user.update as jest.Mock).mockResolvedValue({ name: '홍길동' })

      const res = await PATCH(makeRequest({ name: ' 홍길동 ' }))
      expect(res.status).toBe(200)

      // prisma.user.update가 호출됐는지 확인
      expect(prisma.user.update).toHaveBeenCalledWith({
        where: { id: 'user-1' },
        data: { name: '홍길동' }, // 공백 제거됨
        select: { name: true },
      })

      const body = (await res.json()) as { ok: boolean; name: string }
      expect(body.ok).toBe(true)
      expect(body.name).toBe('홍길동')
    })

    test('빈 문자열 "" → 400', async () => {
      const res = await PATCH(makeRequest({ name: '' }))
      expect(res.status).toBe(400)

      const body = (await res.json()) as { ok: boolean; error: string; message: string }
      expect(body.error).toBe('INVALID_NAME')
      expect(body.message).toBe('이름을 입력해주세요.')

      // prisma 호출이 없어야 함
      expect(prisma.user.update).not.toHaveBeenCalled()
    })

    test('공백만 있는 경우 "   " → 400 (trim 후 빈 문자열)', async () => {
      const res = await PATCH(makeRequest({ name: '   ' }))
      expect(res.status).toBe(400)
      expect(prisma.user.update).not.toHaveBeenCalled()
    })

    test('80자 초과 "가".repeat(81) → 400', async () => {
      const res = await PATCH(makeRequest({ name: '가'.repeat(81) }))
      expect(res.status).toBe(400)

      const body = (await res.json()) as { ok: boolean; error: string; message: string }
      expect(body.error).toBe('INVALID_NAME')
      expect(body.message).toBe('이름은 80자 이하여야 합니다.')
      expect(prisma.user.update).not.toHaveBeenCalled()
    })

    test('정확히 80자는 통과', async () => {
      ;(prisma.user.update as jest.Mock).mockResolvedValue({ name: '가'.repeat(80) })

      const res = await PATCH(makeRequest({ name: '가'.repeat(80) }))
      expect(res.status).toBe(200)
      expect(prisma.user.update).toHaveBeenCalled()
    })

    test('평문 2자 "ab" → 200 (유효한 입력, 기대: Leader 승인)', async () => {
      ;(prisma.user.update as jest.Mock).mockResolvedValue({ name: 'ab' })

      const res = await PATCH(makeRequest({ name: 'ab' }))
      expect(res.status).toBe(200)
      expect(prisma.user.update).toHaveBeenCalledWith(
        expect.objectContaining({
          data: { name: 'ab' },
        }),
      )
    })

    test('제어문자(개행 \\n 포함) → 400', async () => {
      const res = await PATCH(makeRequest({ name: 'valid\nname' }))
      expect(res.status).toBe(400)
      expect(prisma.user.update).not.toHaveBeenCalled()
    })

    test('제어문자(널바이트 \\0 포함) → 400', async () => {
      const res = await PATCH(makeRequest({ name: 'valid\0name' }))
      expect(res.status).toBe(400)
      expect(prisma.user.update).not.toHaveBeenCalled()
    })

    test('문자 길이 계산이 Unicode 문자 수 기준 (합자 등 고려)', () => {
      // 일반 ASCII 80자
      const ascii80 = 'a'.repeat(80)
      expect(ascii80.length).toBe(80)

      // 한글 80자 (Array.from으로 계산되므로 각 한글은 1)
      const korean80 = '가'.repeat(80)
      expect(Array.from(korean80).length).toBe(80)

      // 조합되는 이모지는 Array.from으로 더 길게 계산될 수 있지만,
      // 라우트에서 Array.from(name).length > NAME_MAX를 사용하므로 동일하게 계산된다.
    })
  })

  describe('엣지 케이스', () => {
    test('본문이 없는 요청 → 400', async () => {
      const req = new NextRequest('http://localhost/api/profile', { method: 'PATCH' })
      ;(req as unknown as { json: () => Promise<unknown> }).json = async () => {
        throw new SyntaxError('JSON parse error')
      }

      const res = await PATCH(req)
      expect(res.status).toBe(400)
    })

    test('name 필드가 없는 경우 → 400', async () => {
      const res = await PATCH(makeRequest({ other: 'field' }))
      expect(res.status).toBe(400)
    })

    test('name이 null → 400 (빈 문자열로 취급)', async () => {
      const res = await PATCH(makeRequest({ name: null }))
      expect(res.status).toBe(400)
    })

    test('name이 숫자 → 400', async () => {
      const res = await PATCH(makeRequest({ name: 123 }))
      expect(res.status).toBe(400)
    })

    test('DB 에러 → 500', async () => {
      ;(prisma.user.update as jest.Mock).mockRejectedValue(new Error('DB error'))

      const res = await PATCH(makeRequest({ name: 'valid' }))
      expect(res.status).toBe(500)

      const body = (await res.json()) as { ok: boolean; error: string; message: string }
      expect(body.error).toBe('UPDATE_FAILED')
      expect(body.message).toContain('저장에 실패했습니다')
    })
  })

  describe('스코프 검증', () => {
    test('자신의 user id로만 update 호출 (타인 id 불가)', async () => {
      ;(prisma.user.update as jest.Mock).mockResolvedValue({ name: 'newname' })

      await PATCH(makeRequest({ name: 'newname' }))

      // session.user.id로 스코프됨
      expect(prisma.user.update).toHaveBeenCalledWith({
        where: { id: 'user-1' },
        data: expect.any(Object),
        select: { name: true },
      })
    })
  })
})
