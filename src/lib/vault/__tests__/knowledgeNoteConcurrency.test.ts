/**
 * task-006 QA 검증 — Reviewer(REV-006) high_risk_areas #1
 * ("knowledgeNoteBuilder/removeKnowledgeNoteFile — withUserLock 부재로 인한 PATCH/DELETE
 *  동시성 정합성 결함. QA는 가능하면 두 요청을 의도적으로 겹쳐 재현 시도 권장").
 *
 * **경위**: QA가 이 테스트를 처음 작성했을 때(withUserLock 도입 전) `knowledgeNoteBuilder`/
 * `removeKnowledgeNoteFile`에는 실제로 락이 없었다 — Reviewer가 서술한 시나리오(DELETE가
 * 먼저 파일을 지운 뒤, 지연됐던 PATCH의 쓰기가 뒤늦게 도착해 파일을 되살리는 race)를
 * 재현하려 했으나, 작성 도중 Developer가 REV-006 대응으로 `withUserLock('knowledge:'+id, ...)`을
 * `knowledgeNoteBuilder`/`removeKnowledgeNoteFile` 양쪽에 도입했다(task-005 REV-005 [HIGH]
 * 대응과 동일 인프라 재사용). 그 결과 QA가 원래 짠 "PATCH가 대기 중일 때 DELETE가 끼어들어
 * 먼저 끝난다"는 인터리빙 전제의 테스트는 락과 충돌해 타임아웃됐다 — 이는 회귀가 아니라
 * 정반대(락이 정상 작동해 DELETE가 PATCH의 락 해제를 기다리게 됐다는 뜻)라, QA 자신의
 * 테스트를 재구성했다(task-005의 `mocBuilderConcurrency.test.ts` 선례와 동일 방식).
 *
 * 이 테스트는 이제 그 수정이 실제로 동작하는지(1. DELETE는 PATCH의 락이 풀릴 때까지
 * 파일 작업을 시작조차 못 하는지, 2. 그 결과 최종 상태가 "DELETE가 이겼다"로 일관되게
 * 귀결되는지 — vault에 유령 파일이 남지 않는지)를 검증하는 **회귀 테스트**다.
 *
 * `@/lib/db`만 mock하고(`resolveVaultPath`는 격리된 임시 디렉터리로 리다이렉트) 나머지
 * (`cleanupStaleKnowledgeNoteFiles`/`writeFileIfChanged`/`buildKnowledgeSourceNote`/
 * `withUserLock`)는 전부 실제 구현 그대로 사용한다.
 */
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'

jest.mock('@/lib/db', () => ({
  prisma: {
    knowledgeSource: { findUnique: jest.fn() },
    notebook: { findMany: jest.fn() },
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
import { knowledgeNoteBuilder, removeKnowledgeNoteFile } from '../noteBuilder'

/** 이 테스트의 대상 KnowledgeSource 소유자 — task-017 이후 vault 경로 계산에 쓰인다. */
const USER_ID = 'user-1'

function flushMicrotasks(): Promise<void> {
  return new Promise((resolve) => setImmediate(resolve))
}

describe('knowledgeNoteBuilder/removeKnowledgeNoteFile 동시 호출 — withUserLock 직렬화 검증(REV-006 수정 회귀 테스트)', () => {
  let tmpRoot: string
  let knowledgeDir: string

  beforeEach(async () => {
    tmpRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'vv-ks-race-'))
    knowledgeDir = path.join(tmpRoot, USER_ID, '_Knowledge')
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    ;(global as any).__QA_TMP_VAULT_ROOT__ = tmpRoot
    jest.clearAllMocks()
  })

  afterEach(async () => {
    await fs.rm(tmpRoot, { recursive: true, force: true })
  })

  test('DELETE는 PATCH의 락이 풀릴 때까지 파일 작업을 시작하지 못하고, 최종적으로 DELETE가 이겨 vault에 유령 파일이 남지 않는다', async () => {
    // 사전 상태: 이 KnowledgeSource의 노트가 이미 vault에 존재한다(이전 성공적 생성을 대표).
    await fs.mkdir(knowledgeDir, { recursive: true })
    await fs.writeFile(path.join(knowledgeDir, '옛-제목-ks1.md'), '옛 내용', 'utf8')

    let releasePatch: () => void = () => {}
    const patchGate = new Promise<void>((resolve) => {
      releasePatch = resolve
    })

    ;(prisma.knowledgeSource.findUnique as jest.Mock).mockResolvedValue({
      id: 'ks1',
      userId: 'user-1',
      title: '새 제목',
      content: '수정된 내용',
      notebookId: null,
      notebook: null,
      createdAt: new Date('2026-08-26T00:00:00+09:00'),
      sourceType: 'MANUAL',
      originRef: null,
      tags: [],
      user: { id: 'user-1', role: 'OWNER' },
    })
    ;(prisma.notebook.findMany as jest.Mock).mockImplementation(() => patchGate.then(() => []))

    // (a) PATCH가 트리거한 knowledgeNoteBuilder 시작 — 락을 즉시 획득하고 본문 실행 시작,
    //     notebook.findMany 게이트에서 멈춘다(락은 계속 쥔 채로).
    const callPatch = knowledgeNoteBuilder('ks1')
    await flushMicrotasks()
    expect(prisma.knowledgeSource.findUnique).toHaveBeenCalledTimes(1)

    // (b) DELETE 시작 — 같은 락 키(`knowledge:ks1`)라 PATCH가 끝날 때까지 자기 콜백조차
    //     시작 못 해야 한다. removeKnowledgeNoteFile은 DB 조회가 없는 순수 fs 작업이라,
    //     "아직 시작 안 했다"는 증거는 파일 상태 불변으로 확인한다.
    const callDelete = removeKnowledgeNoteFile('ks1', USER_ID)
    await flushMicrotasks()

    const whileBothPending = await fs.readdir(knowledgeDir)
    expect(whileBothPending).toEqual(['옛-제목-ks1.md']) // DELETE가 아직 손대지 않은 원래 상태 그대로

    // (c) PATCH를 재개시켜 완료시킨다 — 옛 파일 정리 + 새 파일 작성.
    releasePatch()
    await callPatch

    const afterPatch = await fs.readdir(knowledgeDir)
    expect(afterPatch).toEqual(['새 제목-ks1.md']) // PATCH 혼자 완료된 상태 — 정상(slugFile은 공백을 하이픈으로 바꾸지 않는다)

    // (d) PATCH가 락을 반환한 뒤에야 DELETE가 비로소 실행된다.
    await callDelete

    const afterDelete = await fs.readdir(knowledgeDir)
    // 기대: DELETE가 PATCH 다음에 실행되므로 최종적으로 파일이 하나도 남지 않는다 —
    // 수정 전이었다면 이 시점에 '새-제목-ks1.md'가 유령처럼 남아있었을 지점.
    expect(afterDelete).toEqual([])
  })
})
