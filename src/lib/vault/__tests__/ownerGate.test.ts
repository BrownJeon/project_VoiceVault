/**
 * task-005 QA 검증 — Reviewer(REV-005) high_risk_areas #2
 * ("MEMBER 계정으로 녹음 분석을 완료해도 knowledge-vault/ 아래 어떤 파일도 생기지 않는지
 *  실행 검증") + [LOW] 이슈("OWNER-only 가드에 대한 자동 회귀 테스트 없음") 해소.
 *
 * DB 인증 플러그인 문제로 실제 로그인 세션(OWNER/MEMBER)을 발급할 수 없어(task-002~005
 * 공통 환경 제약, Reviewer도 동일하게 명시) `@/lib/db`를 mock해 `noteBuilder`/`mocBuilder`/
 * `baseBuilder` 세 진입점 모두에서 MEMBER role일 때 실제 `node:fs/promises` 쓰기 함수가
 * 단 한 번도 호출되지 않음을 spy로 직접 확인한다. `resolveVaultPath`도 임시 디렉터리로
 * 리다이렉트해 어떤 경우에도 실제 `knowledge-vault/`를 건드리지 않는다.
 */
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'

jest.mock('@/lib/db', () => ({
  prisma: {
    user: { findUnique: jest.fn() },
    notebook: { findMany: jest.fn() },
    recording: { findUnique: jest.fn(), findMany: jest.fn() },
    smartCollection: { findMany: jest.fn() },
    tag: { findMany: jest.fn() },
  },
}))

// task-017 — vault 루트가 계정별(`users/<userId>/knowledge-vault/`)이 되면서 `paths` mock도
// **임시 루트 아래 다시 userId 폴더를 만든다**. 이렇게 해야 빌더가 userId 전달을 빠뜨리면
// `path.join(root, undefined)`가 즉시 TypeError로 터져 테스트가 조용히 통과하지 않는다
// (userId를 무시하는 mock이었다면 계정 간 누수가 테스트를 그대로 통과했을 것이다).
jest.mock('../paths', () => {
  const actualPath = jest.requireActual<typeof import('node:path')>('node:path')
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const tmpRoot = (): string => (global as any).__QA_TMP_VAULT_ROOT__ as string
  return {
    getVaultRoot: (userId: string) => actualPath.join(tmpRoot(), userId),
    resolveVaultPath: (userId: string, ...segments: string[]) => actualPath.join(tmpRoot(), userId, ...segments),
  }
})

import { prisma } from '@/lib/db'
import { noteBuilder } from '../noteBuilder'
import { mocBuilder } from '../mocBuilder'
import { baseBuilder } from '../baseBuilder'

describe('OWNER-only 가드 — MEMBER 계정은 vault에 어떤 흔적도 남기지 않는다(REV-005 실행 검증)', () => {
  let tmpRoot: string
  let writeFileSpy: jest.SpyInstance
  let mkdirSpy: jest.SpyInstance
  let renameSpy: jest.SpyInstance

  beforeEach(async () => {
    tmpRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'vv-owner-gate-'))
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    ;(global as any).__QA_TMP_VAULT_ROOT__ = tmpRoot
    jest.clearAllMocks()
    writeFileSpy = jest.spyOn(fs, 'writeFile')
    mkdirSpy = jest.spyOn(fs, 'mkdir')
    renameSpy = jest.spyOn(fs, 'rename')
  })

  afterEach(async () => {
    writeFileSpy.mockRestore()
    mkdirSpy.mockRestore()
    renameSpy.mockRestore()
    await fs.rm(tmpRoot, { recursive: true, force: true })
  })

  test('noteBuilder — MEMBER 소유 recording은 no-op(fs 쓰기 0회, mkdir/rename 0회)', async () => {
    ;(prisma.recording.findUnique as jest.Mock).mockResolvedValue({
      id: 'rec-member-1',
      userId: 'member-user-1',
      user: { id: 'member-user-1', role: 'MEMBER' },
    })

    await noteBuilder('rec-member-1')

    expect(prisma.recording.findUnique).toHaveBeenCalledTimes(1)
    expect(writeFileSpy).not.toHaveBeenCalled()
    expect(mkdirSpy).not.toHaveBeenCalled()
    expect(renameSpy).not.toHaveBeenCalled()
    // 파일 자체도 실제로 생기지 않았는지 최종 확인.
    await expect(fs.readdir(tmpRoot)).resolves.toEqual([])
  })

  test('noteBuilder — recording이 존재하지 않으면(잘못된/삭제된 id) 마찬가지로 no-op', async () => {
    ;(prisma.recording.findUnique as jest.Mock).mockResolvedValue(null)
    await noteBuilder('nonexistent-id')
    expect(writeFileSpy).not.toHaveBeenCalled()
  })

  test('mocBuilder — MEMBER 사용자는 notebook 조회 자체를 하지 않고 즉시 반환', async () => {
    ;(prisma.user.findUnique as jest.Mock).mockResolvedValue({ role: 'MEMBER' })

    await mocBuilder('member-user-1')

    expect(prisma.notebook.findMany).not.toHaveBeenCalled()
    expect(writeFileSpy).not.toHaveBeenCalled()
  })

  test('baseBuilder — MEMBER 사용자는 smartCollection 조회 자체를 하지 않고 즉시 반환', async () => {
    ;(prisma.user.findUnique as jest.Mock).mockResolvedValue({ role: 'MEMBER' })

    await baseBuilder('member-user-1')

    expect(prisma.smartCollection.findMany).not.toHaveBeenCalled()
    expect(writeFileSpy).not.toHaveBeenCalled()
  })

  test('mocBuilder — 사용자 자체가 없으면(존재하지 않는 userId)도 no-op', async () => {
    ;(prisma.user.findUnique as jest.Mock).mockResolvedValue(null)
    await mocBuilder('nonexistent-user')
    expect(prisma.notebook.findMany).not.toHaveBeenCalled()
  })

  test('대조군 — role 분기가 실제 스위치로 동작함을 확인(OWNER면 조회가 실제로 진행됨)', async () => {
    // 위 no-op 결과들이 "항상 no-op"인 별개의 버그가 아니라 role 분기 자체가 실제로
    // 작동하고 있음을 증명하기 위한 대조군 — OWNER일 때는 다음 단계(notebook 조회)까지
    // 실제로 진행되는지 확인한다.
    ;(prisma.user.findUnique as jest.Mock).mockResolvedValue({ role: 'OWNER' })
    ;(prisma.notebook.findMany as jest.Mock).mockResolvedValue([])

    await mocBuilder('owner-user-1')

    expect(prisma.notebook.findMany).toHaveBeenCalledWith({
      where: { userId: 'owner-user-1' },
      select: { id: true, name: true },
    })
  })
})
