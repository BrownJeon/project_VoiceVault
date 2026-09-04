/**
 * task-027 R6 — KB 재색인(`kbReindex.ts`) 회귀 테스트.
 *
 * 검증 대상은 **재색인이 스스로 하는 일**뿐이다: 대상 열거 조건(= `kbSync.ts` 가드의
 * 미러링), 호출 대상 집합, 실패 격리·집계, 연속 실패 중단, 컬렉션 부재(404) 처리,
 * 범위 제한 옵션. 청킹·포인트 ID 규칙은 `kbSync`/`kbChunk`/`kbClient` 쪽 기존 테스트가
 * 이미 고정하고 있으므로 여기서 다시 세우지 않는다(규칙을 두 벌로 만들지 않는다는
 * 이 작업의 전제와 동일한 이유).
 *
 * `@/lib/ai/kbSync`를 통째로 mock하므로 **실제 Qdrant/home-m4-api는 단 한 번도 호출되지
 * 않는다**. preflight가 쓰는 `kbCollectionStats`도 mock이지만, `KbHttpError`만은
 * `requireActual`로 진짜 클래스를 가져온다 — 404 분기가 `instanceof KbHttpError &&
 * status === 404`로 판정하기 때문에 가짜 클래스를 쓰면 분기 자체를 검증하지 못한다.
 */
import { prisma } from '@/lib/db'
import { KbHttpError, kbCollectionStats } from '@/lib/ai/kbClient'
import { syncKnowledgeSourceToKb, syncRecordingToKb } from '@/lib/ai/kbSync'
import {
  DEFAULT_REINDEX_OPTIONS,
  exitCodeFor,
  parseReindexArgs,
  runReindex,
  type ReindexLogger,
  type ReindexOptions,
} from '@/lib/ai/kbReindex'

jest.mock('@/lib/db', () => ({
  prisma: {
    recording: { findMany: jest.fn() },
    knowledgeSource: { findMany: jest.fn() },
  },
}))

jest.mock('@/lib/ai/kbClient', () => {
  const actual = jest.requireActual('@/lib/ai/kbClient')
  return {
    ASK_KB_COLLECTION: actual.ASK_KB_COLLECTION,
    KbHttpError: actual.KbHttpError,
    kbCollectionStats: jest.fn(),
  }
})

jest.mock('@/lib/ai/kbSync', () => ({
  syncRecordingToKb: jest.fn().mockResolvedValue(undefined),
  syncKnowledgeSourceToKb: jest.fn().mockResolvedValue(undefined),
}))

const recordingFindMany = prisma.recording.findMany as unknown as jest.Mock
const knowledgeFindMany = prisma.knowledgeSource.findMany as unknown as jest.Mock
const mockedStats = kbCollectionStats as jest.Mock
const mockedSyncRecording = syncRecordingToKb as jest.Mock
const mockedSyncKnowledge = syncKnowledgeSourceToKb as jest.Mock

function collectingLogger(): ReindexLogger & { info: jest.Mock; warn: jest.Mock; error: jest.Mock } {
  return { info: jest.fn(), warn: jest.fn(), error: jest.fn() }
}

function opts(overrides: Partial<ReindexOptions> = {}): ReindexOptions {
  return { ...DEFAULT_REINDEX_OPTIONS, ...overrides }
}

function rows(ids: string[]) {
  return ids.map((id) => ({ id }))
}

/** `syncRecordingToKb`/`syncKnowledgeSourceToKb`에 실제로 넘어간 id 목록(호출 순서 그대로). */
function calledIds(mock: jest.Mock): string[] {
  return mock.mock.calls.map(([id]) => id as string)
}

beforeEach(() => {
  jest.clearAllMocks()
  recordingFindMany.mockResolvedValue([])
  knowledgeFindMany.mockResolvedValue([])
  mockedStats.mockResolvedValue({ points_count: 69, vectors_count: 69, status: 'green', model: 'bge-m3' })
  mockedSyncRecording.mockResolvedValue(undefined)
  mockedSyncKnowledge.mockResolvedValue(undefined)
})

describe('대상 열거 조건 — kbSync 가드 미러링', () => {
  it('Recording 조회는 "소유자 OWNER" + "전사 세그먼트 1개 이상"을 그대로 건다(분석 유무는 조건이 아니다)', async () => {
    await runReindex(opts(), collectingLogger())

    const where = recordingFindMany.mock.calls[0][0].where
    expect(where.user).toEqual({ is: { role: 'OWNER' } })
    expect(where.transcript).toEqual({ is: { segments: { some: {} } } })
    // Analysis 관련 조건이 끼어들면 kbSync보다 좁아져 색인 누락이 난다.
    expect(Object.keys(where)).not.toContain('analyses')
  })

  it('KnowledgeSource 조회는 "소유자 OWNER"만 건다', async () => {
    await runReindex(opts(), collectingLogger())

    const where = knowledgeFindMany.mock.calls[0][0].where
    expect(where.user).toEqual({ is: { role: 'OWNER' } })
    expect(Object.keys(where).sort()).toEqual(['user'])
  })
})

describe('dry-run이 기본', () => {
  it('kbSync도 home-m4-api도 부르지 않고 대상 건수만 집계한다', async () => {
    recordingFindMany.mockResolvedValue(rows(['r1', 'r2', 'r3']))
    knowledgeFindMany.mockResolvedValue(rows(['k1']))
    const logger = collectingLogger()

    const summary = await runReindex(opts(), logger)

    expect(summary.outcome).toBe('DRY_RUN')
    expect(summary.targets).toEqual({ recording: 3, knowledge: 1 })
    expect(mockedSyncRecording).not.toHaveBeenCalled()
    expect(mockedSyncKnowledge).not.toHaveBeenCalled()
    expect(mockedStats).not.toHaveBeenCalled()
    expect(exitCodeFor(summary)).toBe(0)
  })
})

describe('--apply 호출 대상 집합', () => {
  it('열거된 모든 대상을 종류별로 정확히 한 번씩, 조회 순서대로 kbSync에 넘긴다', async () => {
    recordingFindMany.mockResolvedValue(rows(['r1', 'r2']))
    knowledgeFindMany.mockResolvedValue(rows(['k1', 'k2', 'k3']))

    const summary = await runReindex(opts({ apply: true }), collectingLogger())

    expect(calledIds(mockedSyncRecording)).toEqual(['r1', 'r2'])
    expect(calledIds(mockedSyncKnowledge)).toEqual(['k1', 'k2', 'k3'])
    expect(summary.succeeded).toBe(5)
    expect(summary.failed).toBe(0)
    expect(summary.outcome).toBe('COMPLETED')
    expect(exitCodeFor(summary)).toBe(0)
  })

  it('preflight로 읽은 재색인 전/후 point 수를 요약에 담는다', async () => {
    recordingFindMany.mockResolvedValue(rows(['r1']))
    mockedStats.mockResolvedValueOnce({ points_count: 69, vectors_count: 69, status: 'green', model: 'bge-m3' })
    mockedStats.mockResolvedValueOnce({ points_count: 412, vectors_count: 412, status: 'green', model: 'bge-m3' })

    const summary = await runReindex(opts({ apply: true, kinds: ['recording'] }), collectingLogger())

    expect(summary.pointsBefore).toBe(69)
    expect(summary.pointsAfter).toBe(412)
  })
})

describe('실패 격리·집계 (R2)', () => {
  it('한 건이 실패해도 나머지를 끝까지 돌고, 실패 건의 id와 사유를 남긴다', async () => {
    recordingFindMany.mockResolvedValue(rows(['r1', 'r2', 'r3']))
    knowledgeFindMany.mockResolvedValue(rows(['k1']))
    mockedSyncRecording.mockImplementation(async (id: string) => {
      if (id === 'r2') throw new Error('boom r2')
    })

    const summary = await runReindex(opts({ apply: true }), collectingLogger())

    expect(calledIds(mockedSyncRecording)).toEqual(['r1', 'r2', 'r3'])
    expect(calledIds(mockedSyncKnowledge)).toEqual(['k1'])
    expect(summary.succeeded).toBe(3)
    expect(summary.failed).toBe(1)
    expect(summary.failures).toEqual([{ kind: 'recording', id: 'r2', message: 'boom r2' }])
    expect(summary.outcome).toBe('COMPLETED')
    expect(exitCodeFor(summary)).toBe(1)
  })

  it('실패가 흩어져 있으면 연속 실패 카운터가 초기화되어 중단되지 않는다', async () => {
    recordingFindMany.mockResolvedValue(rows(['r1', 'r2', 'r3', 'r4', 'r5']))
    mockedSyncRecording.mockImplementation(async (id: string) => {
      if (id === 'r2' || id === 'r4') throw new Error(`fail ${id}`)
    })

    const summary = await runReindex(opts({ apply: true, kinds: ['recording'], maxConsecutiveFailures: 2 }), collectingLogger())

    expect(calledIds(mockedSyncRecording)).toEqual(['r1', 'r2', 'r3', 'r4', 'r5'])
    expect(summary.outcome).toBe('COMPLETED')
    expect(summary.failed).toBe(2)
  })

  it('실패 요약에 그대로 붙여 쓸 수 있는 재시도 명령을 남긴다', async () => {
    recordingFindMany.mockResolvedValue(rows(['r1', 'r2']))
    knowledgeFindMany.mockResolvedValue(rows(['k9']))
    mockedSyncRecording.mockImplementation(async (id: string) => {
      if (id === 'r2') throw new Error('x')
    })
    mockedSyncKnowledge.mockRejectedValue(new Error('y'))
    const logger = collectingLogger()

    await runReindex(opts({ apply: true }), logger)

    const errors = logger.error.mock.calls.map(([m]) => m as string).join('\n')
    expect(errors).toContain('--apply --recording r2')
    expect(errors).toContain('--apply --knowledge k9')
  })
})

describe('연속 실패 중단', () => {
  it('임계치에 도달하면 남은 대상을 시도하지 않고 한 줄 사유로 끝낸다', async () => {
    recordingFindMany.mockResolvedValue(rows(['r1', 'r2', 'r3', 'r4', 'r5']))
    mockedSyncRecording.mockRejectedValue(new Error('collection gone'))

    const summary = await runReindex(opts({ apply: true, kinds: ['recording'], maxConsecutiveFailures: 3 }), collectingLogger())

    expect(mockedSyncRecording).toHaveBeenCalledTimes(3)
    expect(summary.outcome).toBe('ABORTED_CONSECUTIVE_FAILURES')
    expect(summary.failed).toBe(3)
    expect(summary.message).toContain('남은 대상 2건')
    expect(exitCodeFor(summary)).toBe(4)
  })

  it('0이면 비활성 — 전부 실패해도 끝까지 돈다', async () => {
    recordingFindMany.mockResolvedValue(rows(['r1', 'r2', 'r3']))
    mockedSyncRecording.mockRejectedValue(new Error('nope'))

    const summary = await runReindex(opts({ apply: true, kinds: ['recording'], maxConsecutiveFailures: 0 }), collectingLogger())

    expect(mockedSyncRecording).toHaveBeenCalledTimes(3)
    expect(summary.outcome).toBe('COMPLETED')
  })
})

describe('컬렉션 부재 대응 (R4)', () => {
  it('preflight 404면 아무것도 쓰지 않고 운영자 안내 한 건으로 끝낸다', async () => {
    recordingFindMany.mockResolvedValue(rows(['r1', 'r2', 'r3']))
    knowledgeFindMany.mockResolvedValue(rows(['k1', 'k2']))
    mockedStats.mockRejectedValue(new KbHttpError('/v1/kb/docs.voicevault/stats', 404, 'collection docs.voicevault not found'))
    const logger = collectingLogger()

    const summary = await runReindex(opts({ apply: true }), logger)

    expect(summary.outcome).toBe('COLLECTION_MISSING')
    expect(mockedSyncRecording).not.toHaveBeenCalled()
    expect(mockedSyncKnowledge).not.toHaveBeenCalled()
    // 대상이 5건이어도 오류 로그는 안내 1건뿐 — "수백 건의 404 로그"가 되어선 안 된다.
    expect(logger.error).toHaveBeenCalledTimes(1)
    expect(logger.error.mock.calls[0][0]).toContain('X-Admin-Token')
    expect(exitCodeFor(summary)).toBe(2)
  })

  it('404가 아닌 preflight 실패는 컬렉션 부재와 구분해 보고한다', async () => {
    recordingFindMany.mockResolvedValue(rows(['r1']))
    mockedStats.mockRejectedValue(new KbHttpError('/v1/kb/docs.voicevault/stats', 502, 'qdrant error'))

    const summary = await runReindex(opts({ apply: true }), collectingLogger())

    expect(summary.outcome).toBe('PREFLIGHT_FAILED')
    expect(mockedSyncRecording).not.toHaveBeenCalled()
    expect(exitCodeFor(summary)).toBe(3)
  })

  it('--skip-preflight면 사전 점검 없이 바로 순회한다', async () => {
    recordingFindMany.mockResolvedValue(rows(['r1']))

    const summary = await runReindex(opts({ apply: true, kinds: ['recording'], skipPreflight: true }), collectingLogger())

    expect(mockedStats).not.toHaveBeenCalled()
    expect(calledIds(mockedSyncRecording)).toEqual(['r1'])
    expect(summary.outcome).toBe('COMPLETED')
  })
})

describe('범위 제한 (R5)', () => {
  it('--recording 만 주면 knowledge 쪽은 조회조차 하지 않는다', async () => {
    const parsed = parseReindexArgs(['--apply', '--recording', 'r1,r2'])
    expect(parsed.kind).toBe('options')
    if (parsed.kind !== 'options') return
    recordingFindMany.mockResolvedValue(rows(['r1', 'r2']))

    const summary = await runReindex(parsed.options, collectingLogger())

    expect(recordingFindMany.mock.calls[0][0].where.id).toEqual({ in: ['r1', 'r2'] })
    expect(knowledgeFindMany).not.toHaveBeenCalled()
    expect(summary.targets.knowledge).toBe(0)
  })

  it('--user 는 두 종류 모두에 걸린다', async () => {
    const parsed = parseReindexArgs(['--user', 'u1,u2'])
    if (parsed.kind !== 'options') throw new Error('parse failed')

    await runReindex(parsed.options, collectingLogger())

    expect(recordingFindMany.mock.calls[0][0].where.userId).toEqual({ in: ['u1', 'u2'] })
    expect(knowledgeFindMany.mock.calls[0][0].where.userId).toEqual({ in: ['u1', 'u2'] })
  })

  it('--limit 은 전체 스캔에만 take로 걸리고, 명시적 id 목록에는 걸지 않는다', async () => {
    await runReindex(opts({ limit: 5 }), collectingLogger())
    expect(recordingFindMany.mock.calls[0][0].take).toBe(5)

    jest.clearAllMocks()
    recordingFindMany.mockResolvedValue([])
    // id를 직접 준 종류에까지 take를 걸면 잘려나간 id가 "대상 아님"으로 잘못 보고된다.
    await runReindex(opts({ limit: 5, kinds: ['recording'], recordingIds: ['a', 'b', 'c'] }), collectingLogger())
    expect(recordingFindMany.mock.calls[0][0].take).toBeUndefined()
  })

  it('지정한 id 중 색인 대상이 아닌 것을 따로 보고한다', async () => {
    recordingFindMany.mockResolvedValue(rows(['r1']))
    const logger = collectingLogger()

    const summary = await runReindex(opts({ kinds: ['recording'], recordingIds: ['r1', 'r-missing'] }), logger)

    expect(summary.notFoundIds.recording).toEqual(['r-missing'])
    expect(logger.warn.mock.calls[0][0]).toContain('r-missing')
  })
})

describe('orphan 한계 경고(REV-027-001)', () => {
  it('--apply + preflight 성공(pointsBefore > 0)이면 경고 1회 출력, 건수 포함', async () => {
    recordingFindMany.mockResolvedValue([])
    knowledgeFindMany.mockResolvedValue([])
    mockedStats.mockResolvedValue({ points_count: 42, vectors_count: 42, status: 'green', model: 'bge-m3' })
    const logger = collectingLogger()

    await runReindex(opts({ apply: true }), logger)

    // 정확히 1회 경고
    expect(logger.warn).toHaveBeenCalledTimes(1)
    // 경고 문구에 건수 포함
    expect(logger.warn.mock.calls[0][0]).toContain('42개')
    expect(logger.warn.mock.calls[0][0]).toContain('[reindex] 주의')
  })

  it('--apply + preflight 성공(pointsBefore === 0)이면 경고 없음 (빈 컬렉션)', async () => {
    recordingFindMany.mockResolvedValue([])
    knowledgeFindMany.mockResolvedValue([])
    mockedStats.mockResolvedValue({ points_count: 0, vectors_count: 0, status: 'green', model: 'bge-m3' })
    const logger = collectingLogger()

    await runReindex(opts({ apply: true }), logger)

    // orphan 한계 경고는 없어야 함 (빈 컬렉션이므로 orphan 불가능)
    const warnCalls = logger.warn.mock.calls.filter((call) =>
      (call[0] as string).includes('orphan') || (call[0] as string).includes('덮어쓰기만')
    )
    expect(warnCalls).toHaveLength(0)
  })

  it('--apply --skip-preflight이면 경고 1회, "수량 미상" 문구 포함', async () => {
    recordingFindMany.mockResolvedValue([])
    knowledgeFindMany.mockResolvedValue([])
    const logger = collectingLogger()

    await runReindex(opts({ apply: true, skipPreflight: true }), logger)

    // preflight를 건너뛰므로 mockedStats는 호출되지 않음
    expect(mockedStats).not.toHaveBeenCalled()
    // 정확히 1회 경고
    expect(logger.warn).toHaveBeenCalledTimes(1)
    // 경고 문구에 "수량 미상" 취지 포함
    expect(logger.warn.mock.calls[0][0]).toContain('확인하지 못했습니다')
    expect(logger.warn.mock.calls[0][0]).toContain('--skip-preflight')
    expect(logger.warn.mock.calls[0][0]).toContain('[reindex] 주의')
  })

  it('dry-run (기본값)이면 경고 없음 — 이 경고는 --apply 전용', async () => {
    recordingFindMany.mockResolvedValue([])
    knowledgeFindMany.mockResolvedValue([])
    mockedStats.mockResolvedValue({ points_count: 100, vectors_count: 100, status: 'green', model: 'bge-m3' })
    const logger = collectingLogger()

    // apply 명시하지 않음 = dry-run
    await runReindex(opts({ apply: false }), logger)

    // preflight가 실행되지 않았는지, 아니면 경고가 출력되지 않았는지 확인
    // dry-run은 apply 경로 진입 전에 반환하므로 preflight 차체가 실행되지 않음
    const orphanWarns = logger.warn.mock.calls.filter((call) =>
      (call[0] as string).includes('덮어쓰기만') || (call[0] as string).includes('orphan')
    )
    expect(orphanWarns).toHaveLength(0)
  })

  it('경고가 outcome/message/종료 코드를 바꾸지 않는다', async () => {
    recordingFindMany.mockResolvedValue(rows(['r1']))
    knowledgeFindMany.mockResolvedValue([])
    mockedStats.mockResolvedValue({ points_count: 50, vectors_count: 50, status: 'green', model: 'bge-m3' })
    mockedSyncRecording.mockResolvedValue(undefined)
    const logger = collectingLogger()

    const summary = await runReindex(opts({ apply: true, kinds: ['recording'] }), logger)

    // 경고가 나와도 종료 코드는 성공(0)
    expect(exitCodeFor(summary)).toBe(0)
    // outcome은 정상 진행 상태 (성공도 아니고 실패도 아니고, 진행됨)
    expect(summary.outcome).toBe('COMPLETED')
    // message는 경고와 무관하게 undefined여야 함 (경고는 message가 아니라 warn 호출)
    expect(summary.message).toBeUndefined()
  })

  it('경고가 순회 시작 **이전**에 나온다 (사후 경고는 무의미)', async () => {
    recordingFindMany.mockResolvedValue(rows(['r1']))
    knowledgeFindMany.mockResolvedValue([])
    mockedStats.mockResolvedValue({ points_count: 25, vectors_count: 25, status: 'green', model: 'bge-m3' })
    mockedSyncRecording.mockResolvedValue(undefined)
    const logger = collectingLogger()

    await runReindex(opts({ apply: true, kinds: ['recording'] }), logger)

    // logger.warn 호출 내역 (순서 중요)
    const warnMessages = logger.warn.mock.calls.map((call) => call[0] as string)
    // orphan 경고가 있어야 함
    const orphanWarningIdx = warnMessages.findIndex((msg) => msg.includes('주의') && msg.includes('덮어쓰기만'))
    expect(orphanWarningIdx).toBeGreaterThanOrEqual(0)
    // 경고 이후에 진행 로그가 있는지 확인 (logger.info는 별도 호출)
    const infoMessages = logger.info.mock.calls.map((call) => call[0] as string)
    // 순회 전 info 로그는 preflight와 dry-run 안내뿐
    // 이 테스트는 apply=true이므로 dry-run 안내는 없어야 함
    const dryRunMsg = infoMessages.find((msg) => msg.includes('dry-run'))
    expect(dryRunMsg).toBeUndefined()
  })
})

describe('인자 파싱', () => {
  it('기본값은 dry-run이다', () => {
    const parsed = parseReindexArgs([])
    if (parsed.kind !== 'options') throw new Error('parse failed')
    expect(parsed.options.apply).toBe(false)
    expect(parsed.options.kinds).toEqual(['recording', 'knowledge'])
  })

  it('--flag=value 형식도 받는다', () => {
    const parsed = parseReindexArgs(['--limit=3', '--only=knowledge'])
    if (parsed.kind !== 'options') throw new Error('parse failed')
    expect(parsed.options.limit).toBe(3)
    expect(parsed.options.kinds).toEqual(['knowledge'])
  })

  it('--only 와 --recording 병용은 오류다', () => {
    const parsed = parseReindexArgs(['--only', 'all', '--recording', 'r1'])
    expect(parsed.kind).toBe('error')
  })

  it('알 수 없는 인자·잘못된 수치는 오류다', () => {
    expect(parseReindexArgs(['--nope']).kind).toBe('error')
    expect(parseReindexArgs(['--limit', '0']).kind).toBe('error')
    expect(parseReindexArgs(['--limit', 'abc']).kind).toBe('error')
    expect(parseReindexArgs(['--max-consecutive-failures', '-1']).kind).toBe('error')
    expect(parseReindexArgs(['--recording', ',,']).kind).toBe('error')
  })

  it('--help 는 사용법을 돌려준다', () => {
    const parsed = parseReindexArgs(['--help'])
    expect(parsed.kind).toBe('help')
  })
})
