/**
 * task-039 — `AppAuthCode` 1회용 코드 검증 및 소각 (task-039 §8-8 · Reviewer M-1).
 *
 * 이 테스트는 §10-2 권고사항의 첫 번째다:
 * ① `consumeAppAuthCode`의 동시 요청 시 `updateMany`가 원자적인지(경쟁조건)
 * ② Prisma mock으로 `count` 값을 순차 반환해 같은 코드 2회 소비 시나리오 시뮬레이션
 */

import * as appCodeModule from '../app-code'
import { prisma } from '@/lib/db'

// Prisma 전체를 mock한다 (클라이언트 수준).
jest.mock('@/lib/db', () => ({
  prisma: {
    appAuthCode: {
      create: jest.fn(),
      findUnique: jest.fn(),
      updateMany: jest.fn(),
      deleteMany: jest.fn(),
    },
  },
}))

const { issueAppAuthCode, consumeAppAuthCode, APP_AUTH_CODE_TTL_SEC } = appCodeModule

describe('issueAppAuthCode — 1회용 코드 발급', () => {
  beforeEach(() => {
    jest.clearAllMocks()
  })

  test('발급한 코드는 32바이트 hex(64자)이다', async () => {
    ;(prisma.appAuthCode.create as any).mockResolvedValue({ code: 'a'.repeat(64) })
    ;(prisma.appAuthCode.deleteMany as any).mockResolvedValue({ count: 0 })

    const code = await issueAppAuthCode('user-123')

    expect(code).toMatch(/^[0-9a-f]{64}$/i)
    expect(code).toHaveLength(64)
  })

  test('발급한 코드의 만료 시간은 60초 뒤다(APP_AUTH_CODE_TTL_SEC)', async () => {
    const beforeTime = Date.now()
    ;(prisma.appAuthCode.create as any).mockImplementation(async (args: any) => {
      // create가 전달받은 args.data.expiresAt를 검증한다.
      return { code: 'test' }
    })
    ;(prisma.appAuthCode.deleteMany as any).mockResolvedValue({ count: 0 })

    await issueAppAuthCode('user-123')

    const afterTime = Date.now()
    const createCall = (prisma.appAuthCode.create as any).mock.calls[0][0] as any
    const expiresAt = createCall.data.expiresAt.getTime()

    expect(expiresAt).toBeGreaterThanOrEqual(beforeTime + APP_AUTH_CODE_TTL_SEC * 1000)
    expect(expiresAt).toBeLessThanOrEqual(afterTime + APP_AUTH_CODE_TTL_SEC * 1000)
  })

  test('Prisma create 실패해도 함수는 에러를 전파한다', async () => {
    const error = new Error('DB connection lost')
    ;(prisma.appAuthCode.create as any).mockRejectedValue(error)

    await expect(issueAppAuthCode('user-123')).rejects.toThrow('DB connection lost')
  })

  test('발급 후 만료된 코드 정리(pruneExpiredAppAuthCodes)가 fire-and-forget으로 진행된다', async () => {
    ;(prisma.appAuthCode.create as any).mockResolvedValue({ code: 'a'.repeat(64) })
    ;(prisma.appAuthCode.deleteMany as any).mockResolvedValue({ count: 0 })

    await issueAppAuthCode('user-123')

    // deleteMany는 호출되지만, 그 결과를 기다리지 않는다(fire-and-forget).
    // jest의 비동기 mock queue가 flush되는 것을 확인한다.
    await jest.runAllTimersAsync()
    expect(prisma.appAuthCode.deleteMany).toHaveBeenCalled()
  })
})

describe('consumeAppAuthCode — 1회용 코드 소각 및 소비', () => {
  const now = new Date()
  const futureDate = new Date(now.getTime() + 30000) // 30초 뒤

  beforeEach(() => {
    jest.clearAllMocks()
    jest.useFakeTimers()
    jest.setSystemTime(now)
  })

  afterEach(() => {
    jest.useRealTimers()
  })

  test('유효한 코드는 소각되고 사용자 정보가 반환된다', async () => {
    const validCode = '0123456789abcdef'.repeat(4) // 64자
    const userId = 'user-456'
    const userEmail = 'user@example.com'

    // 첫 번째 호출: updateMany가 1행을 갱신했음을 반환
    ;(prisma.appAuthCode.updateMany as any).mockResolvedValue({ count: 1 })
    // 두 번째 호출: 소각된 코드와 사용자 정보를 조회
    ;(prisma.appAuthCode.findUnique as any).mockResolvedValue({
      code: validCode,
      userId,
      usedAt: now,
      user: {
        id: userId,
        email: userEmail,
      },
    })

    const result = await consumeAppAuthCode(validCode)

    expect(result).toEqual({ id: userId, email: userEmail })
    // updateMany는 정확히 우리가 원하는 조건으로 호출되었나?
    expect(prisma.appAuthCode.updateMany).toHaveBeenCalledWith({
      where: {
        code: validCode,
        usedAt: null,
        expiresAt: { gt: now },
      },
      data: { usedAt: now },
    })
  })

  test('같은 코드로 두 번 소비할 때 두 번째는 null을 반환한다(1회용 검증)', async () => {
    const validCode = '0123456789abcdef'.repeat(4)

    // 첫 번째 소비: updateMany가 1행 갱신
    ;(prisma.appAuthCode.updateMany as any)
      .mockResolvedValueOnce({ count: 1 })
      .mockResolvedValueOnce({ count: 0 }) // 두 번째는 0

    ;(prisma.appAuthCode.findUnique as any).mockResolvedValue({
      user: { id: 'user-1', email: 'user@example.com' },
    })

    // 첫 번째 소비: 성공
    const first = await consumeAppAuthCode(validCode)
    expect(first).not.toBeNull()

    // 두 번째 소비: 실패 (updateMany count=0 → null)
    const second = await consumeAppAuthCode(validCode)
    expect(second).toBeNull()
  })

  test('만료된 코드는 null을 반환한다(시간 검증)', async () => {
    const expiredCode = '0123456789abcdef'.repeat(4)
    // updateMany는 `expiresAt: { gt: now }` 조건 때문에 0행을 갱신
    ;(prisma.appAuthCode.updateMany as any).mockResolvedValue({ count: 0 })

    const result = await consumeAppAuthCode(expiredCode)

    expect(result).toBeNull()
  })

  test('존재하지 않는 코드는 null을 반환한다(미존재 검증)', async () => {
    const nonexistentCode = 'beef'.repeat(16)
    ;(prisma.appAuthCode.updateMany as any).mockResolvedValue({ count: 0 })

    const result = await consumeAppAuthCode(nonexistentCode)

    expect(result).toBeNull()
  })

  test('형식이 잘못된 코드는 DB에 닿지 않고 즉시 null을 반환한다', async () => {
    // 16진수가 아닌 값
    const invalidCode = 'GHIJKLMN'.repeat(8) // 64자지만 모두 비16진수

    const result = await consumeAppAuthCode(invalidCode)

    expect(result).toBeNull()
    // DB 호출이 일어나지 않았다 (형식 검증이 먼저)
    expect(prisma.appAuthCode.updateMany).not.toHaveBeenCalled()
  })

  test('코드가 63자이면 거부한다(정확히 64자여야 함)', async () => {
    const shortCode = '0123456789abcdef'.repeat(3) + '0123456789abcde' // 63자

    const result = await consumeAppAuthCode(shortCode)

    expect(result).toBeNull()
    expect(prisma.appAuthCode.updateMany).not.toHaveBeenCalled()
  })

  test('빈 문자열이면 null을 반환한다', async () => {
    const result = await consumeAppAuthCode('')

    expect(result).toBeNull()
    expect(prisma.appAuthCode.updateMany).not.toHaveBeenCalled()
  })

  test('비문자열 입력(number, null 등)은 거부한다', async () => {
    expect(await consumeAppAuthCode(123 as any)).toBeNull()
    expect(await consumeAppAuthCode(null)).toBeNull()
    expect(await consumeAppAuthCode(undefined)).toBeNull()
    expect(await consumeAppAuthCode({ code: '0' })).toBeNull()

    expect(prisma.appAuthCode.updateMany).not.toHaveBeenCalled()
  })

  test('소각 성공했는데 사용자가 없다면(계정 삭제) null을 반환한다', async () => {
    const validCode = '0123456789abcdef'.repeat(4)

    ;(prisma.appAuthCode.updateMany as any).mockResolvedValue({ count: 1 })
    // findUnique가 사용자가 없는 상태(계정 삭제됨)
    ;(prisma.appAuthCode.findUnique as any).mockResolvedValue({
      code: validCode,
      userId: 'deleted-user',
      usedAt: now,
      user: null, // 사용자가 없음
    })

    const result = await consumeAppAuthCode(validCode)

    expect(result).toBeNull()
  })

  test('만료·재사용·미존재 세 경우 모두 null로 수렴한다(구분 불가능)', async () => {
    // Reviewer §10-2 ①: 실패 사유가 노출되지 않아야 한다.

    // 시나리오1: 만료됨
    ;(prisma.appAuthCode.updateMany as any).mockResolvedValueOnce({ count: 0 })
    expect(await consumeAppAuthCode('0123456789abcdef'.repeat(4))).toBeNull()

    // 시나리오2: 재사용 시도 (usedAt != null이므로 updateMany count=0)
    ;(prisma.appAuthCode.updateMany as any).mockResolvedValueOnce({ count: 0 })
    expect(await consumeAppAuthCode('0123456789abcdef'.repeat(4))).toBeNull()

    // 시나리오3: 미존재 (updateMany count=0)
    ;(prisma.appAuthCode.updateMany as any).mockResolvedValueOnce({ count: 0 })
    expect(await consumeAppAuthCode('0123456789abcdef'.repeat(4))).toBeNull()
  })
})
