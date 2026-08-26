/**
 * task-005 QA 검증 — Reviewer(REV-005) high_risk_areas #1 / [HIGH] 이슈 실행 검증
 * ("mocBuilder/baseBuilder의 전량 재생성+고아 스윕이 동시 호출에 대해 원자적이지 않아
 *  정상 파일이 삭제될 수 있는 race condition").
 *
 * **경위**: QA가 이 테스트를 처음 작성했을 때(withUserLock 도입 전) 코드는 실제로
 * race condition을 가지고 있었다 — 노트북 X가 있는 상태에서 호출 A가 DB 조회를 시작(X만
 * 보이는 스냅샷) → 그 사이 노트북 Y가 생기고 호출 B가 A보다 먼저 끝남(X.md+Y.md 둘 다
 * 정상 기록) → A가 뒤늦게 stale 스냅샷({X.md}) 기준으로 `_MOC/`를 스윕하며 B가 방금 쓴
 * Y.md를 고아로 오판해 삭제 — 를 결정론적으로 재현해 FAIL했다(재현 성공).
 *
 * Developer가 QA 검증과 동시에(Reviewer REV-005 [HIGH] 대응으로) `src/lib/vault/userLock.ts`의
 * `withUserLock`을 `mocBuilder`/`baseBuilder` 전체를 감싸도록 추가해 같은 userId에 대한
 * 호출을 프로세스 내에서 직렬화했다. 이 테스트는 이제 그 수정이 실제로 동작하는지(1. 락이
 * 걸려있는 동안 뒤에 온 호출은 자기 차례가 올 때까지 DB 조회조차 시작하지 않는지, 2. 그
 * 결과 정상 파일이 더 이상 유실되지 않는지)를 검증하는 **회귀 테스트**로 전환됐다.
 *
 * `@/lib/db`(prisma)만 mock하고 `resolveVaultPath`는 격리된 임시 디렉터리로 리다이렉트할
 * 뿐, `writeFileIfChanged`/`listDirFiles`/`resolveSlugCollisions`/`buildMocContent`/
 * `withUserLock`은 전부 실제 구현 그대로 사용한다 — 이 테스트의 성패는 mock 로직이 아니라
 * 실제 파일시스템 위에서 동작하는 `mocBuilder`의 진짜 동작으로 결정된다.
 */
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'

jest.mock('@/lib/db', () => ({
  prisma: {
    user: { findUnique: jest.fn() },
    notebook: { findMany: jest.fn() },
    recording: { findMany: jest.fn() },
  },
}))

jest.mock('../paths', () => ({
  resolveVaultPath: (...segments: string[]) => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const root = (global as any).__QA_TMP_VAULT_ROOT__ as string
    return jest.requireActual<typeof import('node:path')>('node:path').join(root, ...segments)
  },
  VAULT_ROOT: '',
}))

import { prisma } from '@/lib/db'
import { mocBuilder } from '../mocBuilder'

/** 마이크로태스크 큐를 완전히 비운다(모든 `.then` 콜백이 처리된 뒤 매크로태스크 경계로
 *  넘어감) — 특정 시점까지 비동기 체인이 "반드시 여기까지는 진행했다"를 결정론적으로
 *  보장하기 위해 사용한다. */
function flushMicrotasks(): Promise<void> {
  return new Promise((resolve) => setImmediate(resolve))
}

describe('mocBuilder 동시 호출 — withUserLock 직렬화 검증(REV-005 HIGH 수정 회귀 테스트)', () => {
  let tmpRoot: string

  beforeEach(async () => {
    tmpRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'vv-moc-race-'))
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    ;(global as any).__QA_TMP_VAULT_ROOT__ = tmpRoot
    jest.clearAllMocks()
    ;(prisma.user.findUnique as jest.Mock).mockResolvedValue({ role: 'OWNER' })
    ;(prisma.recording.findMany as jest.Mock).mockResolvedValue([])
  })

  afterEach(async () => {
    await fs.rm(tmpRoot, { recursive: true, force: true })
  })

  test('호출 B는 호출 A가 끝날 때까지 DB 조회조차 시작하지 않고(직렬화), 최종적으로 두 노트북의 MOC가 모두 보존된다', async () => {
    const notebookX = { id: 'nbX000001', name: 'X' }
    const notebookY = { id: 'nbY000001', name: 'Y' }

    let releaseA: () => void = () => {}
    const aGate = new Promise<void>((resolve) => {
      releaseA = resolve
    })

    ;(prisma.notebook.findMany as jest.Mock)
      // 호출 A(먼저 시작) — 이 시점 DB에는 X만 존재. 응답 자체는 releaseA() 전까지 지연.
      .mockImplementationOnce(() => aGate.then(() => [notebookX]))
      // 호출 B(A 완료 후에야 실행될 것으로 기대) — 그 사이 Y가 생겨 X, Y 둘 다 존재.
      .mockImplementationOnce(async () => [notebookX, notebookY])

    // 호출 A 시작 — withUserLock이 즉시 락을 획득하고 본문 실행을 시작한다.
    const callA = mocBuilder('user-1')
    await flushMicrotasks() // A가 user.findUnique를 통과해 notebook.findMany(#1, aGate 대기)까지 진행

    // 호출 B 시작 — 직렬화가 정상이라면 A의 락이 풀리기 전까지 B의 본문(findUnique조차)은
    // 시작되지 않아야 한다.
    const callB = mocBuilder('user-1')
    await flushMicrotasks()

    expect(prisma.user.findUnique).toHaveBeenCalledTimes(1) // B는 아직 findUnique도 호출 못 함
    expect(prisma.notebook.findMany).toHaveBeenCalledTimes(1) // B는 아직 notebook 조회도 못 함(직렬화 증거)

    // A를 재개시켜 완료시킨다 — 이 시점 A는 X만 안다.
    releaseA()
    await callA

    const afterA = await fs.readdir(path.join(tmpRoot, '_MOC'))
    expect(afterA).toEqual(['X.md']) // A 혼자 완료된 상태 — 정상

    // A가 락을 반환한 뒤에야 B가 비로소 실행된다.
    await callB

    expect(prisma.notebook.findMany).toHaveBeenCalledTimes(2) // B가 이제 자기 차례에 조회함

    const afterB = (await fs.readdir(path.join(tmpRoot, '_MOC'))).sort()
    // 수정 전이었다면 여기서 Y.md가 사라졌어야 한다(재현했던 버그) — 이제는 두 파일 모두 보존된다.
    expect(afterB).toEqual(['X.md', 'Y.md'])
  })

  // QA 참고(별도 결함 아님, 정보성 관찰): 위 테스트로 "같은 userId 동시 호출" race는 해소를
  // 확인했지만, `withUserLock` 키가 `moc:${userId}`라서 **서로 다른** userId(가상의 복수
  // OWNER 시나리오)라면 잠금 자체는 병행 진행되고, 그 상태에서 각자 계산한 expectedFiles가
  // 서로의 파일을 모르는 채로 같은 전역 `_MOC/` 디렉터리를 스윕하므로 이론상 서로의 파일을
  // 지울 수 있다. 다만 analyst 산출물("OWNER 데이터만 vault 동기화" 전제, v1 범위 결정 1)이
  // 애초에 "단일 vault ↔ 사실상 단일 OWNER"를 전제로 설계됐고(멀티테넌시 확장 시
  // `knowledge-vault/u-<userId>/` 서브루트로 갈 것을 이미 명시), 복수 OWNER 동시 존재는
  // 이번 task-005 지시서·Reviewer REV-005 어디에도 검증 대상으로 언급되지 않아 별도 결함으로
  // 기록하지 않는다(QA 검증 결과 섹션에 참고용으로만 남김).
})
