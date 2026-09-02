/**
 * `verifyApiKey()` — `/v1/knowledge/*` 유일한 인증 진입점 — 단위 테스트.
 * task 파일이 명시적으로 요구한 건 scope 매칭·rate limit 카운터 테스트뿐이지만, 이 함수가
 * "해시조회 → revokedAt체크 → rate limit" 순서(task-007 지정 순서)를 정확히 지키는지가
 * scope 우회 방지 못지않게 중요한 보안 경계라 함께 mock 기반으로 검증한다.
 */
jest.mock('@/lib/db', () => ({
  prisma: {
    externalApiKey: { findUnique: jest.fn() },
  },
}))

jest.mock('../rateLimit', () => ({
  checkRateLimit: jest.fn(),
}))

import { prisma } from '@/lib/db'
import { checkRateLimit } from '../rateLimit'
import { verifyApiKey, hashApiKey, generateApiKey } from '../apiKey'

describe('generateApiKey / hashApiKey', () => {
  test('generateApiKey — 매번 다른 값을 생성한다(예측 불가능성 최소 확인)', () => {
    const a = generateApiKey()
    const b = generateApiKey()
    expect(a).not.toBe(b)
    expect(a.startsWith('vvk_')).toBe(true)
  })

  test('hashApiKey — 같은 입력은 같은 해시, 다른 입력은 다른 해시(sha256 hex, 64자)', () => {
    const key = generateApiKey()
    const h1 = hashApiKey(key)
    const h2 = hashApiKey(key)
    expect(h1).toBe(h2)
    expect(h1).toMatch(/^[0-9a-f]{64}$/)
    expect(hashApiKey(generateApiKey())).not.toBe(h1)
  })
})

describe('verifyApiKey — 해시조회 → revokedAt체크 → rate limit 순서(task-007 지정)', () => {
  beforeEach(() => {
    jest.clearAllMocks()
  })

  test('헤더가 없으면 401(DB 조회 자체를 하지 않는다)', async () => {
    const result = await verifyApiKey(null)
    expect(result).toEqual({ ok: false, status: 401, error: 'missing X-API-Key header' })
    expect(prisma.externalApiKey.findUnique).not.toHaveBeenCalled()
  })

  test('키가 DB에 없으면 401', async () => {
    ;(prisma.externalApiKey.findUnique as jest.Mock).mockResolvedValue(null)
    const result = await verifyApiKey('vvk_nonexistent')
    expect(result).toEqual({ ok: false, status: 401, error: 'invalid or revoked api key' })
    expect(checkRateLimit).not.toHaveBeenCalled() // 존재하지 않는 키로 rate limit 카운터를 건드리지 않는다
  })

  test('revokedAt이 설정돼 있으면 401(키가 존재해도)', async () => {
    ;(prisma.externalApiKey.findUnique as jest.Mock).mockResolvedValue({
      id: 'key-1',
      projectName: 'bjj',
      allowedNotebookIds: null,
      allowedTags: null,
      rpm: 60,
      rpd: 5000,
      canPublish: false,
      revokedAt: new Date(),
    })
    const result = await verifyApiKey('vvk_revoked')
    expect(result).toEqual({ ok: false, status: 401, error: 'invalid or revoked api key' })
    expect(checkRateLimit).not.toHaveBeenCalled()
  })

  test('유효한 키인데 rate limit 초과면 429 + retryAfterSec 전달', async () => {
    ;(prisma.externalApiKey.findUnique as jest.Mock).mockResolvedValue({
      id: 'key-1',
      projectName: 'bjj',
      allowedNotebookIds: null,
      allowedTags: null,
      rpm: 60,
      rpd: 5000,
      canPublish: false,
      revokedAt: null,
    })
    ;(checkRateLimit as jest.Mock).mockResolvedValue({ allowed: false, retryAfterSec: 12 })
    const result = await verifyApiKey('vvk_valid')
    expect(result).toEqual({ ok: false, status: 429, error: 'rate limit exceeded', retryAfterSec: 12 })
  })

  test('전부 통과하면 ApiKeyContext를 반환하고 rpm/rpd 기본값이 null일 때 DEFAULT로 채워 rate limit을 호출한다', async () => {
    ;(prisma.externalApiKey.findUnique as jest.Mock).mockResolvedValue({
      id: 'key-2',
      projectName: 'bjj',
      issuerUserId: 'owner-1',
      allowedNotebookIds: ['nb-1'],
      allowedTags: ['project.*'],
      rpm: null,
      rpd: null,
      canPublish: true,
      revokedAt: null,
      // task-028 §3-1 — `include: { issuer: { select: { role: true } } }`로 함께 읽는 발급자 role.
      issuer: { role: 'OWNER' },
    })
    ;(checkRateLimit as jest.Mock).mockResolvedValue({ allowed: true, retryAfterSec: 0 })

    const result = await verifyApiKey('vvk_valid2')

    expect(checkRateLimit).toHaveBeenCalledWith('key-2', 60, 5000, expect.any(Date))
    expect(result).toEqual({
      ok: true,
      key: {
        id: 'key-2',
        projectName: 'bjj',
        issuerUserId: 'owner-1',
        issuerRole: 'OWNER',
        allowedNotebookIds: ['nb-1'],
        allowedTags: ['project.*'],
        canPublish: true,
      },
    })
  })

  test('allowedNotebookIds/allowedTags가 빈 배열(JSON [])이면 null(무제한)로 정규화하지만 issuerUserId는 항상 그대로 전달된다(REV-007 CRITICAL-1 대응 — 테넌트 경계는 scope 정규화와 무관하게 유지)', async () => {
    ;(prisma.externalApiKey.findUnique as jest.Mock).mockResolvedValue({
      id: 'key-3',
      projectName: 'bjj',
      issuerUserId: 'owner-2',
      allowedNotebookIds: [],
      allowedTags: [],
      rpm: 10,
      rpd: 10,
      canPublish: false,
      revokedAt: null,
    })
    ;(checkRateLimit as jest.Mock).mockResolvedValue({ allowed: true, retryAfterSec: 0 })

    const result = await verifyApiKey('vvk_valid3')
    expect(result.ok).toBe(true)
    if (result.ok) {
      expect(result.key.issuerUserId).toBe('owner-2')
      expect(result.key.allowedNotebookIds).toBeNull()
      expect(result.key.allowedTags).toBeNull()
    }
  })
})
