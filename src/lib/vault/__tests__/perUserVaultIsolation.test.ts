/**
 * task-017 — 계정별 vault 분리의 **빌더 레벨** 격리 회귀 테스트.
 *
 * `paths.test.ts`는 `resolveVaultPath`/`getVaultRoot`가 계정 경계를 넘지 못한다는 것을
 * 순수 함수 차원에서 고정한다. 하지만 그것만으로는 **빌더가 실제로 userId를 넘기는지**를
 * 보장하지 못한다 — task-017 요구사항이 특히 지목한 지점이 바로 그 갭이다:
 *
 * > `noteBuilder.ts`의 `walkMarkdownFiles(VAULT_ROOT, NOTE_SKIP_DIRS)`는 **전체 vault를
 * > 순회**하는 코드다. 계정별로 바뀌면 해당 계정의 vault만 순회해야 한다 — 이 지점이
 * > 누락되면 계정 간 데이터가 새는 정확한 지점.
 *
 * 그 누수는 "다른 계정 vault에 같은 id 접미사(`-<recordingId>.md`)를 가진 파일이 있으면
 * 고아 스윕이 그것까지 지운다"는 형태로 나타난다. 아래 테스트는 두 계정의 vault를 실제
 * 파일시스템에 만들어 두고, A 계정의 빌더가 B 계정 파일을 건드리지 않는지 확인한다.
 *
 * **뮤테이션 검증**(이 테스트가 실제로 무언가를 막는지 확인): `cleanupStaleNoteFiles`의
 * `walkMarkdownFiles(getVaultRoot(userId), ...)`를 `walkMarkdownFiles(<전 계정 공용 루트>,
 * ...)`로 되돌리면 B 계정 파일이 함께 삭제되어 이 테스트가 실패한다(개발 중 실측 확인).
 */
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'

jest.mock('@/lib/db', () => ({
  prisma: {
    recording: { findUnique: jest.fn(), findMany: jest.fn() },
    knowledgeSource: { findUnique: jest.fn() },
    notebook: { findMany: jest.fn() },
    user: { findUnique: jest.fn() },
  },
}))

// 다른 vault 테스트와 동일한 mock 전략: 임시 루트 아래 userId 폴더를 한 단계 더 만든다.
// 실제 `paths.ts`의 레이아웃(`<USERS_ROOT>/<userId>/knowledge-vault`)과 계층 수만 다를 뿐,
// "계정마다 스윕 대상 디렉터리가 갈라진다"는 성질은 동일하게 재현된다.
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
import { noteBuilder, knowledgeNoteBuilder, removeKnowledgeNoteFile, removeRecordingNoteFile } from '../noteBuilder'

const USER_A = 'userAAAA0000'
const USER_B = 'userBBBB0000'
const SCHEMA = { type: 'object', properties: { summary: { type: 'string' } } }

describe('계정별 vault 격리 — 한 계정의 빌더가 다른 계정 파일을 건드리지 않는다', () => {
  let tmpRoot: string

  /** B 계정 vault에 A와 **같은 id 접미사**를 가진 노트를 심는다 — 고아 스윕이 id 접미사로
   *  대상을 고르므로, 전역 순회가 남아 있다면 정확히 이 파일이 희생된다. */
  async function seedVictimNote(dir: string, fileName: string): Promise<string> {
    const full = path.join(tmpRoot, USER_B, dir, fileName)
    await fs.mkdir(path.dirname(full), { recursive: true })
    await fs.writeFile(full, 'B 계정의 노트 — 누구도 지워선 안 된다', 'utf8')
    return full
  }

  beforeEach(async () => {
    tmpRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'vv-tenant-'))
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    ;(global as any).__QA_TMP_VAULT_ROOT__ = tmpRoot
    jest.clearAllMocks()
    ;(prisma.user.findUnique as jest.Mock).mockResolvedValue({ role: 'OWNER' })
    ;(prisma.notebook.findMany as jest.Mock).mockResolvedValue([])
    ;(prisma.recording.findMany as jest.Mock).mockResolvedValue([])
  })

  afterEach(async () => {
    await fs.rm(tmpRoot, { recursive: true, force: true })
  })

  test('noteBuilder — A의 노트는 A의 vault에만 쓰이고, B의 동일 id 노트는 살아남는다', async () => {
    const victim = await seedVictimNote('_Inbox', '남의 회의-rec1.md')

    ;(prisma.recording.findUnique as jest.Mock).mockResolvedValue({
      id: 'rec1',
      userId: USER_A,
      title: 'A의 회의',
      createdAt: new Date('2026-08-27T09:00:00+09:00'),
      durationSec: 60,
      topic: null,
      purpose: null,
      issues: null,
      notebookId: null,
      notebook: null,
      user: { id: USER_A, role: 'OWNER' },
      speakers: [],
      transcript: null,
      tags: [],
      analyses: [
        {
          id: 'an-1',
          templateId: 'tpl-1',
          status: 'DONE',
          transcriptVersion: 0,
          createdAt: new Date('2026-08-27T09:00:00+09:00'),
          updatedAt: new Date('2026-08-27T09:00:00+09:00'),
          resultJson: { summary: 'A의 요약' },
          template: { name: '회의록', category: 'meeting', outputSchema: SCHEMA },
        },
      ],
    })

    await noteBuilder('rec1')

    // ① 새 노트는 A의 vault 안에만 생긴다.
    expect(await fs.readdir(path.join(tmpRoot, USER_A, '_Inbox'))).toEqual(['A의 회의-rec1.md'])
    // ② B의 노트는 같은 `-rec1.md` 접미사인데도 그대로 남아 있다(누수 없음).
    await expect(fs.readFile(victim, 'utf8')).resolves.toContain('B 계정의 노트')
  })

  test('removeRecordingNoteFile — A의 삭제 스윕이 B의 동일 id 노트를 지우지 않는다', async () => {
    const victim = await seedVictimNote('_Inbox', '남의 회의-rec1.md')

    const aNote = path.join(tmpRoot, USER_A, '_Inbox', 'A의 회의-rec1.md')
    await fs.mkdir(path.dirname(aNote), { recursive: true })
    await fs.writeFile(aNote, 'A의 노트', 'utf8')

    await removeRecordingNoteFile('rec1', USER_A)

    // A의 노트만 사라지고 B의 노트는 남는다.
    await expect(fs.access(aNote)).rejects.toThrow()
    await expect(fs.readFile(victim, 'utf8')).resolves.toContain('B 계정의 노트')
  })

  test('knowledgeNoteBuilder — A의 _Knowledge 스윕이 B의 동일 id 노트를 지우지 않는다', async () => {
    const victim = await seedVictimNote('_Knowledge', '남의 자료-ks1.md')

    ;(prisma.knowledgeSource.findUnique as jest.Mock).mockResolvedValue({
      id: 'ks1',
      userId: USER_A,
      title: 'A의 자료',
      content: 'A의 내용',
      notebookId: null,
      notebook: null,
      createdAt: new Date('2026-08-27T09:00:00+09:00'),
      sourceType: 'MANUAL',
      originRef: null,
      tags: [],
      user: { id: USER_A, role: 'OWNER' },
    })

    await knowledgeNoteBuilder('ks1')

    expect(await fs.readdir(path.join(tmpRoot, USER_A, '_Knowledge'))).toEqual(['A의 자료-ks1.md'])
    await expect(fs.readFile(victim, 'utf8')).resolves.toContain('B 계정의 노트')
  })

  test('removeKnowledgeNoteFile — 넘겨받은 userId의 vault만 스윕한다', async () => {
    const victim = await seedVictimNote('_Knowledge', '남의 자료-ks1.md')

    const aNote = path.join(tmpRoot, USER_A, '_Knowledge', 'A의 자료-ks1.md')
    await fs.mkdir(path.dirname(aNote), { recursive: true })
    await fs.writeFile(aNote, 'A의 자료', 'utf8')

    await removeKnowledgeNoteFile('ks1', USER_A)

    await expect(fs.access(aNote)).rejects.toThrow()
    await expect(fs.readFile(victim, 'utf8')).resolves.toContain('B 계정의 노트')
  })
})
