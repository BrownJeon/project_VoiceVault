/**
 * task-015 IMP-001 — `noteBuilder`/`removeRecordingNoteFile`의 `withUserLock` 직렬화 회귀 테스트.
 *
 * **왜 필요한가**: 이 영역은 [[task-005-phase4-obsidian-vault]]에서 동시성 race로 HIGH가 났던
 * 곳이다. IMP-001이 Recording 쪽에도 `withUserLock('recording:${recordingId}')`을 도입해
 * "분석 DONE → 노트 쓰기"(`noteBuilder`)와 "녹음 삭제 → 노트 스윕"(`removeRecordingNoteFile`)을
 * 같은 키로 직렬화했으나, **그 락 동작을 고정하는 테스트가 없었다**(라우트 테스트는
 * `removeRecordingNoteFile`을 mock해 호출 여부만 본다). 락이 조용히 사라져도 아무 테스트도
 * 깨지지 않는 상태였다는 뜻이다.
 *
 * Knowledge 쪽 대응물인 `knowledgeNoteConcurrency.test.ts`(REV-006)와 같은 구조를 따른다:
 * `@/lib/db`만 mock하고 vault 루트를 격리된 임시 디렉터리로 리다이렉트할 뿐,
 * `cleanupStaleNoteFiles`/`writeFileIfChanged`/`buildRecordingNote`/`mocBuilder`/`withUserLock`은
 * 전부 실제 구현 그대로 쓴다 — 성패가 mock 로직이 아니라 진짜 파일시스템 위의 실제 동작으로
 * 결정되게 하기 위함이다.
 *
 * **뮤테이션 검증 완료**: 두 함수에서 `withUserLock` 래핑을 일시적으로 제거하면 첫 번째
 * 테스트가 두 지점(중간 관찰·최종 상태) 모두에서 실패하는 것을 확인한 뒤 원복했다 —
 * 상세는 task-015 "테스트 공백 보강(복구 2차)" 기록 참조.
 *
 * `cleanupStaleNoteFiles`가 `resolveVaultPath`가 아니라 `VAULT_ROOT`를 직접 쓰므로,
 * knowledge 테스트와 달리 `VAULT_ROOT`도 getter로 임시 루트를 돌려줘야 한다.
 */
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'

jest.mock('@/lib/db', () => ({
  prisma: {
    recording: { findUnique: jest.fn(), findMany: jest.fn() },
    notebook: { findMany: jest.fn() },
    user: { findUnique: jest.fn() },
  },
}))

// task-017 — vault 루트가 계정별이 되면서 mock도 임시 루트 아래 userId 폴더를 한 단계 더
// 만든다. 빌더가 userId 전달을 빠뜨리면 `path.join(root, undefined)`가 즉시 터지므로,
// 계정 간 누수가 테스트를 조용히 통과할 수 없다.
jest.mock('../paths', () => {
  const actualPath = jest.requireActual<typeof import('node:path')>('node:path')
  const tmpRoot = (): string =>
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    (global as any).__VV_TMP_VAULT_ROOT__ as string
  return {
    getVaultRoot: (userId: string) => actualPath.join(tmpRoot(), userId),
    resolveVaultPath: (userId: string, ...segments: string[]) => actualPath.join(tmpRoot(), userId, ...segments),
  }
})

import { prisma } from '@/lib/db'
import { noteBuilder, removeRecordingNoteFile } from '../noteBuilder'

/** 마이크로태스크 큐를 비운다 — "락을 잡은 쪽이 본문 시작까지는 진행했다"를 결정적으로 보장. */
function flushMicrotasks(): Promise<void> {
  return new Promise((resolve) => setImmediate(resolve))
}

/**
 * 락이 없다면 삭제(파일 walk + rm, 여러 번의 실제 디스크 I/O)가 **확실히 끝났을** 만큼
 * 기다린다. `flushMicrotasks` 한 번으로는 fs 매크로태스크가 완료된다는 보장이 없어,
 * "아직 시작조차 못 했다"는 관찰이 우연히 참이 될 수 있기 때문이다(뮤테이션 검증 시
 * 이 대기가 없으면 락을 빼도 테스트가 통과해버려 회귀 가치가 사라진다).
 */
function waitForFsSettle(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, 60))
}

const OWNER = { id: 'user-1', role: 'OWNER' }

function recordingRow(overrides: Record<string, unknown> = {}) {
  const now = new Date('2026-08-27T09:00:00+09:00')
  return {
    id: 'rec1',
    userId: 'user-1',
    title: '주간 회의',
    createdAt: now,
    durationSec: 120,
    topic: null,
    purpose: null,
    issues: null,
    notebookId: null,
    notebook: null,
    user: OWNER,
    speakers: [],
    transcript: null,
    tags: [],
    analyses: [
      {
        id: 'an1',
        status: 'DONE',
        createdAt: now,
        updatedAt: now,
        resultJson: { summary: '요약문' },
        template: {
          name: '회의록',
          category: 'meeting',
          outputSchema: { type: 'object', properties: { summary: { type: 'string' } } },
        },
      },
    ],
    ...overrides,
  }
}

describe('noteBuilder/removeRecordingNoteFile 동시 호출 — withUserLock 직렬화 검증(task-015 IMP-001 회귀 테스트)', () => {
  let tmpRoot: string
  let inboxDir: string

  beforeEach(async () => {
    tmpRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'vv-rec-race-'))
    inboxDir = path.join(tmpRoot, OWNER.id, '_Inbox')
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    ;(global as any).__VV_TMP_VAULT_ROOT__ = tmpRoot
    jest.clearAllMocks()
    // mocBuilder(userId)가 noteBuilder 끝과 removeRecordingNoteFile 안에서 각각 호출된다.
    ;(prisma.user.findUnique as jest.Mock).mockResolvedValue({ role: 'OWNER' })
    ;(prisma.recording.findMany as jest.Mock).mockResolvedValue([])
  })

  afterEach(async () => {
    await fs.rm(tmpRoot, { recursive: true, force: true })
  })

  test('삭제는 noteBuilder의 락이 풀릴 때까지 노트 스윕을 시작조차 못 하고, 최종적으로 삭제가 이겨 vault에 유령 노트가 남지 않는다', async () => {
    // 사전 상태: 이 녹음의 노트가 이미 vault에 존재한다(이전 분석 DONE 시점의 산출물).
    await fs.mkdir(inboxDir, { recursive: true })
    await fs.writeFile(path.join(inboxDir, '옛 제목-rec1.md'), '옛 내용', 'utf8')

    let releaseNoteBuilder: () => void = () => {}
    const noteGate = new Promise<void>((resolve) => {
      releaseNoteBuilder = resolve
    })

    ;(prisma.recording.findUnique as jest.Mock).mockResolvedValue(recordingRow())
    ;(prisma.notebook.findMany as jest.Mock)
      // ① noteBuilderUnlocked의 노트북 조회 — 여기서 멈춘다(락은 계속 쥔 채로).
      .mockImplementationOnce(() => noteGate.then(() => []))
      // ② 이후(mocBuilder 등)의 조회는 즉시 응답.
      .mockImplementation(async () => [])

    // (a) 분석 DONE 유래 noteBuilder 시작 — 락을 즉시 획득하고 본문 실행에 들어간다.
    const callNote = noteBuilder('rec1')
    await flushMicrotasks()
    expect(prisma.recording.findUnique).toHaveBeenCalledTimes(1) // 본문이 실제로 시작됐다는 증거

    // (b) 같은 녹음의 DELETE 유래 스윕 시작 — 같은 락 키(`recording:rec1`)라 noteBuilder가
    //     끝날 때까지 자기 콜백조차 시작 못 해야 한다. removeRecordingNoteFile은 DB 조회
    //     없이 곧바로 파일을 지우므로, "아직 시작 안 했다"는 증거는 파일 상태 불변이다.
    const callRemove = removeRecordingNoteFile('rec1', 'user-1')
    await waitForFsSettle()

    const whileBothPending = await fs.readdir(inboxDir)
    // 락이 없다면 이 시점에 이미 스윕이 끝나 [] 였을 지점.
    expect(whileBothPending).toEqual(['옛 제목-rec1.md'])

    // (c) noteBuilder를 재개시켜 완료시킨다 — 옛 노트 정리 + 새 노트 작성.
    releaseNoteBuilder()
    await callNote

    expect(await fs.readdir(inboxDir)).toEqual(['주간 회의-rec1.md']) // noteBuilder 혼자 완료된 정상 상태

    // (d) noteBuilder가 락을 반환한 뒤에야 삭제가 비로소 실행된다.
    await callRemove

    const afterRemove = await fs.readdir(inboxDir)
    // 기대: 삭제가 나중에 실행되므로 노트가 하나도 남지 않는다 — 락이 없었다면 삭제가 먼저
    // 끝나고 noteBuilder의 쓰기가 나중에 도착해 "DB엔 없는데 vault에만 남은" 유령 노트
    // ('주간 회의-rec1.md')가 영구히 남았을 지점(task-005 HIGH와 같은 성격의 race).
    expect(afterRemove).toEqual([])
  })

  test('락 키는 녹음별(`recording:<id>`)이라 다른 녹음의 삭제는 기다리지 않는다', async () => {
    // 락 키를 전역으로 넓히는 회귀(모든 녹음이 서로를 기다리는 성능 결함)를 막는 불변식.
    await fs.mkdir(inboxDir, { recursive: true })
    await fs.writeFile(path.join(inboxDir, '다른 녹음-rec2.md'), '다른 내용', 'utf8')
    await fs.writeFile(path.join(inboxDir, '옛 제목-rec1.md'), '옛 내용', 'utf8')

    let releaseNoteBuilder: () => void = () => {}
    const noteGate = new Promise<void>((resolve) => {
      releaseNoteBuilder = resolve
    })

    ;(prisma.recording.findUnique as jest.Mock).mockResolvedValue(recordingRow())
    ;(prisma.notebook.findMany as jest.Mock)
      .mockImplementationOnce(() => noteGate.then(() => []))
      .mockImplementation(async () => [])

    const callNote = noteBuilder('rec1') // `recording:rec1` 락 점유
    await flushMicrotasks()
    // 전제 고정: noteBuilder가 게이트(노트북 조회)까지 진행해 락을 쥔 상태여야 의미가 있다.
    expect(prisma.notebook.findMany).toHaveBeenCalledTimes(1)

    // 다른 녹음(rec2)의 삭제는 다른 키라 즉시 진행돼야 한다.
    await removeRecordingNoteFile('rec2', 'user-1')

    const afterOther = await fs.readdir(inboxDir)
    expect(afterOther).toEqual(['옛 제목-rec1.md']) // rec2 노트만 사라지고 rec1 노트는 그대로

    releaseNoteBuilder()
    await callNote
    expect(await fs.readdir(inboxDir)).toEqual(['주간 회의-rec1.md'])
  })
})
