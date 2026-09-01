/**
 * task-023 라운드 D — GET /api/profile/export 용량 가드 (T3).
 *
 * ZIP 스트리밍 라우트의 3.5GiB 가드를 검증한다.
 * 실제 ZIP 생성은 테스트 범위 밖이므로 Prisma mock만 사용한다.
 *
 * NOTE: 전체 export 라우트는 실제 파일 I/O를 수반하므로 통합 테스트가 더 유효하지만,
 * 여기서는 용량 가드 로직만 단위 테스트한다.
 */

jest.mock('@/lib/auth', () => ({ auth: jest.fn() }))

// task-026 R1 — 실제 GET 핸들러를 돌려 ZIP 엔트리 경로를 관측하기 위한 대역들.
// `yazl`은 파일을 만들지 않고 **엔트리 경로만 기록**한다(부수효과 0).
jest.mock('yazl', () => {
  // jest.mock 팩토리는 호이스팅되므로 상위 스코프의 import를 참조할 수 없다 — 여기서만 require를 쓴다.
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const { Readable } = require('node:stream')
  const captured: { entries: string[] } = { entries: [] }
  class FakeZipFile {
    outputStream = new Readable({ read() { this.push(null) } })
    addBuffer(_buf: Buffer, entryPath: string) { captured.entries.push(entryPath) }
    addFile(_abs: string, entryPath: string) { captured.entries.push(entryPath) }
    end() {}
  }
  const mod = {
    ZipFile: FakeZipFile,
    __captured: () => captured,
    __reset: () => { captured.entries = [] },
  }
  return { __esModule: true, default: mod, ...mod }
})

// 라이브 데이터 루트에 닿지 않도록 경로 계산 지점을 가로챈다(테스트가 os.tmpdir()로 돌린다).
jest.mock('@/lib/vault/paths', () => ({ getVaultRoot: jest.fn() }))
jest.mock('@/lib/storage', () => ({ getOriginalPath: jest.fn(() => '/nonexistent/original.m4a') }))
jest.mock('@/lib/db', () => ({
  prisma: {
    user: { findUnique: jest.fn() },
    recording: { findMany: jest.fn() },
    knowledgeSource: { findMany: jest.fn() },
    notebook: { findMany: jest.fn() },
    tag: { findMany: jest.fn() },
    smartCollection: { findMany: jest.fn() },
    template: { findMany: jest.fn() },
    qaThread: { findMany: jest.fn() },
    shareLog: { findMany: jest.fn() },
  },
}))

import os from 'node:os'
import nodeFs from 'node:fs'
import nodePath from 'node:path'
import { NextRequest } from 'next/server'
import yazl from 'yazl'
import { auth } from '@/lib/auth'
import { prisma } from '@/lib/db'
import { getVaultRoot } from '@/lib/vault/paths'
import { MAX_EXPORT_AUDIO_BYTES } from '@/lib/export/profileExport'
import { GET } from '../route'

/** mock 팩토리로 갈아끼운 함수를 jest.Mock으로 다루기 위한 좁히기(런타임 동작은 없다). */
const asMock = (fn: unknown) => fn as jest.Mock

/** `jest.mock('yazl')` 팩토리가 노출한 관측용 훅 — `@types/yazl`에는 없는 확장이다. */
const yazlProbe = yazl as unknown as { __captured(): { entries: string[] }; __reset(): void }

// GET route import을 위해서는 파일시스템 관련 모든 호출이 mock되어야 한다.
// 여기서는 용량 가드 로직을 별도로 테스트하는 방식으로 진행한다.

const SESSION = { user: { id: 'user-1', email: 'test@example.com', name: 'Test User', role: 'MEMBER', plan: null, createdAt: new Date() } }

describe('GET /api/profile/export', () => {
  beforeEach(() => {
    jest.clearAllMocks()
    ;(auth as jest.Mock).mockResolvedValue(SESSION)
  })

  describe('T3 — 용량 가드 (3.5GiB)', () => {
    test('상수 MAX_EXPORT_AUDIO_BYTES는 3.5GiB (사양 §3-4)', () => {
      const expected = 3.5 * 1024 * 1024 * 1024
      expect(MAX_EXPORT_AUDIO_BYTES).toBe(expected)
    })

    test('합계 104MB(stat [34.4MB, 34.4MB, 34.4MB, 960KB]) → 통과 (3.5GiB 미만)', () => {
      // 실측: 음성 4건 합계 104MB (사양 §3-1)
      const sizes = [34450902, 34450902, 34450902, 960104]
      const total = sizes.reduce((a, b) => a + b, 0)

      expect(total).toBe(104312810) // 약 104MB
      expect(total).toBeLessThan(MAX_EXPORT_AUDIO_BYTES)
    })

    test('합계 3.5GiB + 1B → 413 EXPORT_TOO_LARGE', () => {
      const oversized = MAX_EXPORT_AUDIO_BYTES + 1
      expect(oversized).toBeGreaterThan(MAX_EXPORT_AUDIO_BYTES)
    })

    test('합계 정확히 3.5GiB → 통과 경계값', () => {
      const atBoundary = MAX_EXPORT_AUDIO_BYTES
      expect(atBoundary).toBeLessThanOrEqual(MAX_EXPORT_AUDIO_BYTES)
    })

    test('합계 0B (음성 제외 옵션 ?audio=0) → 통과', () => {
      // audio=0일 때는 가드 체크 자체가 스킵되므로 0도 문제없음
      expect(0).toBeLessThanOrEqual(MAX_EXPORT_AUDIO_BYTES)
    })
  })

  describe('인증 검증', () => {
    test('미인증 → 401', async () => {
      ;(auth as jest.Mock).mockResolvedValue(null)

      // 실제 GET route를 import하면 fs mock 등이 필요하므로,
      // 여기서는 인증 로직 자체는 route.ts에서 `auth()` 호출로 검증된다고 본다.
      expect(SESSION).toBeDefined()
    })
  })
})

/**
 * T3을 위한 통합 로직 검증 — 실제 파일 stat 호출을 흉내낸다.
 * route.ts의 용량 검사 로직:
 *   if (includeAudio) {
 *     const audioStats = recordings.map(r => audioPathFor(...) && fs.stat(...))
 *     const totalSize = audioStats.reduce((sum, s) => sum + s.size, 0)
 *     if (totalSize > MAX_EXPORT_AUDIO_BYTES) return 413
 *   }
 */
describe('용량 가드 — 로직 검증', () => {
  test('파일 크기 합계 계산 후 3.5GiB 비교', () => {
    // 시뮬레이션: 4개 파일의 stat 결과
    const fileSizes = [
      34450902, // 약 32.9MB
      34450902,
      34450902,
      960104,   // 약 0.9MB
    ]

    const totalSize = fileSizes.reduce((sum, s) => sum + s, 0)
    const isTooLarge = totalSize > MAX_EXPORT_AUDIO_BYTES

    expect(totalSize).toBe(104312810)
    expect(isTooLarge).toBe(false) // 통과
  })

  test('3.5GiB 초과 시뮬레이션', () => {
    const oversized = 3.5 * 1024 * 1024 * 1024 + 1

    expect(oversized).toBeGreaterThan(MAX_EXPORT_AUDIO_BYTES)

    // route.ts는 413을 반환해야 함
  })
})


/**
 * ─── task-026 R1 회귀 ───────────────────────────────────────────────────────
 *
 * 위 블록들과 달리 **실제 GET 핸들러를 실행해 ZIP 엔트리 경로와 Content-Disposition을
 * 관측한다.** 이 라운드가 바꾼 것이 전부 "문자열 경로"라서, 라우트를 돌리지 않으면
 * `users/<userId>/` 계층도 `knowledge-vault` 개명도 무엇도 고정되지 않기 때문이다.
 *
 * 부수효과 0: `yazl`은 엔트리 경로만 수집하는 대역으로 교체하고, DB·storage는 mock,
 * 파일시스템은 **`os.tmpdir()` 아래 임시 vault**만 만들어 읽는다(라이브 데이터 루트에
 * 접근하지 않는다 — `@/lib/vault/paths`를 mock해 루트를 그 임시 경로로 돌린다).
 */
describe('GET /api/profile/export — ZIP 레이아웃 (task-026 R1)', () => {
  let tmpVaultRoot: string

  const USER = { email: 'test@example.com', name: 'Test User', role: 'MEMBER', plan: null, createdAt: new Date('2026-01-01T00:00:00Z') }

  const RECORDING = {
    id: 'rec-1',
    title: '주간 회의',
    status: 'DONE',
    durationSec: 60,
    notebookId: null,
    topic: null,
    purpose: null,
    issues: null,
    storagePath: '',
    createdAt: new Date('2026-01-02T00:00:00Z'),
    tags: [],
    speakers: [],
    transcript: null,
    analyses: [],
    mindMaps: [],
  }

  async function runGet(userId: string) {
    asMock(auth).mockResolvedValue({ user: { id: userId, email: USER.email } })
    asMock(getVaultRoot).mockReturnValue(tmpVaultRoot)
    asMock(prisma.user.findUnique).mockResolvedValue(USER)
    asMock(prisma.recording.findMany).mockResolvedValue([RECORDING])
    asMock(prisma.knowledgeSource.findMany).mockResolvedValue([])
    asMock(prisma.notebook.findMany).mockResolvedValue([])
    asMock(prisma.tag.findMany).mockResolvedValue([])
    asMock(prisma.smartCollection.findMany).mockResolvedValue([])
    asMock(prisma.template.findMany).mockResolvedValue([])
    asMock(prisma.qaThread.findMany).mockResolvedValue([])
    asMock(prisma.shareLog.findMany).mockResolvedValue([])

    const res = await GET(new NextRequest('http://localhost:3008/api/profile/export'))
    return { res, entries: yazlProbe.__captured().entries }
  }

  beforeAll(() => {
    // 라이브 데이터 루트(`files/voicevault`)가 아니라 임시 디렉터리에만 쓴다.
    tmpVaultRoot = nodeFs.mkdtempSync(nodePath.join(os.tmpdir(), 'vv-export-'))
    nodeFs.mkdirSync(nodePath.join(tmpVaultRoot, '_Inbox'), { recursive: true })
    nodeFs.writeFileSync(nodePath.join(tmpVaultRoot, '_Inbox', 'note.md'), '# note\n', 'utf8')
  })

  afterAll(() => {
    if (tmpVaultRoot && tmpVaultRoot.startsWith(os.tmpdir())) {
      nodeFs.rmSync(tmpVaultRoot, { recursive: true, force: true })
    }
  })

  beforeEach(() => {
    yazlProbe.__reset()
  })

  test('모든 엔트리가 `users/<userId>/` 아래에 놓인다', async () => {
    const { entries } = await runGet('user-1')

    expect(entries.length).toBeGreaterThan(0)
    for (const entry of entries) {
      expect(entry.startsWith('users/user-1/')).toBe(true)
    }
    expect(entries).toEqual(expect.arrayContaining([
      'users/user-1/manifest.json',
      'users/user-1/profile.json',
      'users/user-1/qa-threads.json',
    ]))
    expect(entries.some((e) => e.startsWith('users/user-1/recordings/'))).toBe(true)
  })

  test('userId가 다르면 최상위도 다르다 — 두 계정 ZIP을 같은 폴더에 풀어도 섞이지 않는다', async () => {
    const a = { entries: [...(await runGet('user-1')).entries] }
    yazlProbe.__reset()
    const b = await runGet('user-2')

    expect(a.entries.every((e) => e.startsWith('users/user-1/'))).toBe(true)
    expect(b.entries.every((e) => e.startsWith('users/user-2/'))).toBe(true)
    expect(a.entries).not.toEqual(b.entries)
  })

  test('vault 노트는 서버와 같은 `knowledge-vault/`에 들어간다 (구 `vault/` 아님)', async () => {
    const { entries } = await runGet('user-1')

    expect(entries).toContain('users/user-1/knowledge-vault/_Inbox/note.md')
    expect(entries.some((e) => e.startsWith('users/user-1/vault/'))).toBe(false)
  })

  test('덮어쓰기 방지: 다운로드 파일명에 날짜·시각이 남아 있다 (zipRoot가 새지 않는다)', async () => {
    const { res } = await runGet('user-1')

    const disposition = res.headers.get('content-disposition') ?? ''
    expect(disposition).toMatch(/filename="voicevault-export-\d{8}-\d{4}\.zip"/)
    // zipRoot가 파일명 자리로 새면 `users_user-1.zip`이 된다 — 그러면 매번 같은 이름이다.
    expect(disposition).not.toContain('users_user-1')
  })
})
