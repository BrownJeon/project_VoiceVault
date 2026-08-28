/**
 * task-019 회귀 테스트 — 파이프라인 마지막 DB 저장이 Prisma 콜백형 트랜잭션 기본 상한
 * 5000ms에 걸려 P2028로 죽던 결함.
 *
 * **1000행을 실제로 넣지 않고 검증하는 방법**: `prisma.$transaction` mock이 Prisma의
 * 상한 의미론을 *구현한다*. 즉 (a) 두 번째 인자의 `timeout`(없으면 Prisma 기본값 5000ms)을
 * 예산으로 삼고, (b) **가상 시계**를 두어 각 쿼리가 그 시계를 밀며, (c) 쿼리 디스패치
 * 시점과 **커밋 시점** 양쪽에서 예산 초과를 검사해 실제와 같은 P2028로 던진다. 실시간
 * 대기가 0이라 스위트는 밀리초 단위로 끝난다.
 *
 * ── REV-019 지적 2건에 대한 대응 ─────────────────────────────────────────────
 * **M-2(커밋 시점 미검사)**: 초판 mock은 디스패치 직전만 검사해서, 마지막 쿼리가 예산 안에서
 * *시작*하기만 하면 총 경과가 예산을 넘어도 "완주"로 통과했다. 실제 Prisma는 타이머로
 * 트랜잭션을 만료시키므로 그 경우 **커밋이 실패한다**. 하필 모델에 없던 비용이 1000~2000행
 * INSERT의 커밋(fsync·왕복)이라, 지금은 `commitMsPerRow`를 모델에 넣고 콜백 반환 후에도
 * 예산을 검사한다.
 *
 * **M-1(예산 크기에 동작 커버리지 없음)**: 초판은 가상 비용(4ms/행)이 예산 계수(30ms/행)보다
 * 작아 유도 예산이 **원리적으로 초과될 수 없었다** — "35분 완주"가 항진명제였다. 지금은
 * 쿼리 실비용을 테스트 파라미터로 노출하고, 계수의 **크기**를 양쪽에서 조이는 브래킷
 * 테스트를 둔다: 실비용 50ms/행이면 통과해야 하고, 100ms/행이면 실패해야 한다. 예산 계수를
 * 낮추면 전자가, 세그먼트 비례항을 없애면 후자 쪽 시나리오가 RED가 된다.
 *
 * 관측 대상은 요청의 생사만이 아니다 — task-018 REV-018 M-2의 교훈대로 **`$transaction`에
 * 실제로 전달되는 옵션 객체**와 **어느 클라이언트(root vs tx)로 호출됐는지**도 직접 단언한다.
 *
 * 파일시스템·네트워크·DB에는 일절 접근하지 않는다(`node:fs/promises`·`node:child_process`·
 * `@/lib/whisper/client`·`@/lib/db` 전부 모듈 mock).
 */
jest.mock('node:child_process', () => ({
  spawn: jest.fn(() => ({
    stdout: { on: jest.fn() },
    stderr: { on: jest.fn() },
    // ffmpeg/ffprobe는 즉시 정상 종료(code 0)한 것으로 흉내낸다.
    on: jest.fn((event: string, cb: (...args: unknown[]) => void): void => {
      if (event === 'close') setImmediate(() => cb(0, null))
    }),
  })),
}))

jest.mock('node:fs/promises', () => ({
  mkdtemp: jest.fn(async (prefix: string) => `${prefix}test`),
  readdir: jest.fn(async () => ['chunk-000.wav', 'chunk-001.wav']),
  rm: jest.fn(async () => undefined),
}))

jest.mock('@/lib/whisper/client', () => ({
  transcribeChunk: jest.fn(),
  diarize: jest.fn(),
}))

jest.mock('@/lib/db', () => ({ prisma: {} }))

import { prisma } from '@/lib/db'
import { transcribeChunk, diarize } from '@/lib/whisper/client'
import { resolveRowScaledTxTimeoutMs, TX_MAX_WAIT_MS } from '@/lib/txBudget'
import { runTranscriptionPipeline } from '../pipeline'

/** Prisma 콜백형 트랜잭션의 기본 상한 — 이 값이 곧 task-019의 원 결함이다. */
const PRISMA_DEFAULT_TX_TIMEOUT_MS = 5_000

interface TxOptions {
  timeout?: number
  maxWait?: number
}

/**
 * 가상 시계 기반 지연 모델. **실측이 아니다** — 유일한 실측치(35분 녹음이 `createMany`
 * 디스패치 시점에 8364ms 경과)와 같은 자릿수가 되도록 고른 값이다. 화자 upsert 2회
 * (2200ms씩) + `deleteMany`(1700ms)만으로 기본 상한 5000ms를 넘긴다.
 *
 * `commitMsPerRow`는 REV-019 M-2 대응 — 실제 INSERT 커밋 비용의 자리다.
 */
const DEFAULT_LATENCY = {
  speakerUpsertMs: 2_200,
  deleteManyMs: 1_700,
  createManyMsPerRow: 4,
  updateMs: 300,
  commitMsPerRow: 1,
}
type Latency = typeof DEFAULT_LATENCY

interface Harness {
  /** 호출 순서 로그 — `root:`/`tx:` 접두사로 어느 클라이언트를 탔는지 구분한다. */
  order: string[]
  txOptions: TxOptions | undefined
  createManyRowCount: number
  clock: { now: number }
}

/** 실제 Prisma가 예산 초과 시 던지는 것과 같은 형태의 에러(P2028). */
function makeExpiredTxError(op: string, budgetMs: number, elapsedMs: number): Error & { code: string } {
  const err = new Error(
    `\nInvalid \`prisma.${op}()\` invocation:\n\n\n` +
      'Transaction already closed: A query cannot be executed on an expired transaction. ' +
      `The timeout for this transaction was ${budgetMs} ms, however ${elapsedMs} ms passed since the start of the transaction.`,
  ) as Error & { code: string }
  err.code = 'P2028'
  return err
}

function setupPrisma(overrides: Partial<Latency> = {}): Harness {
  const L: Latency = { ...DEFAULT_LATENCY, ...overrides }
  const h: Harness = { order: [], txOptions: undefined, createManyRowCount: 0, clock: { now: 0 } }

  const root = prisma as unknown as Record<string, unknown>

  root.recording = {
    findUniqueOrThrow: jest.fn(async () => ({ id: 'rec-1', storagePath: '/does/not/exist.m4a' })),
    findUnique: jest.fn(async () => ({ id: 'rec-1' })),
    update: jest.fn(async () => {
      h.order.push('root:recording.update')
      return { id: 'rec-1' }
    }),
  }
  root.transcript = {
    upsert: jest.fn(async () => ({ id: 'tr-1' })),
    update: jest.fn(async () => ({ id: 'tr-1' })),
  }
  root.speaker = {
    upsert: jest.fn(async (args: { create: { label: string } }) => {
      h.order.push('root:speaker.upsert')
      h.clock.now += L.speakerUpsertMs
      return { id: `sp-${args.create.label}` }
    }),
  }
  root.transcriptSegment = {
    deleteMany: jest.fn(async () => {
      h.order.push('root:transcriptSegment.deleteMany')
      return { count: 0 }
    }),
    createMany: jest.fn(async () => ({ count: 0 })),
  }

  root.$transaction = jest.fn(async (cb: (tx: unknown) => Promise<void>, options?: TxOptions) => {
    h.txOptions = options
    const budget = options?.timeout ?? PRISMA_DEFAULT_TX_TIMEOUT_MS
    const startedAt = h.clock.now
    let rowsWritten = 0

    // Prisma는 **쿼리 디스패치 시점**에 만료를 검사한다 — 그 지점을 그대로 흉내낸다.
    const dispatch = (op: string, costMs: number) => {
      const elapsed = h.clock.now - startedAt
      if (elapsed > budget) throw makeExpiredTxError(op, budget, elapsed)
      h.order.push(`tx:${op}`)
      h.clock.now += costMs
    }

    const tx = {
      speaker: {
        upsert: jest.fn(async (args: { create: { label: string } }) => {
          dispatch('speaker.upsert', L.speakerUpsertMs)
          return { id: `sp-${args.create.label}` }
        }),
      },
      transcriptSegment: {
        deleteMany: jest.fn(async () => {
          dispatch('transcriptSegment.deleteMany', L.deleteManyMs)
          return { count: 0 }
        }),
        createMany: jest.fn(async (args: { data: unknown[] }) => {
          h.createManyRowCount = args.data.length
          rowsWritten += args.data.length
          dispatch('transcriptSegment.createMany', args.data.length * L.createManyMsPerRow)
          return { count: args.data.length }
        }),
      },
      transcript: {
        update: jest.fn(async () => {
          dispatch('transcript.update', L.updateMs)
          return { id: 'tr-1' }
        }),
      },
      recording: {
        update: jest.fn(async () => {
          dispatch('recording.update', L.updateMs)
          return { id: 'rec-1' }
        }),
      },
    }

    const out = await cb(tx)

    // REV-019 M-2 — 커밋에도 비용이 있고, 실제 Prisma는 여기서도 만료된다.
    h.clock.now += rowsWritten * L.commitMsPerRow
    const elapsed = h.clock.now - startedAt
    if (elapsed > budget) throw makeExpiredTxError('$commit', budget, elapsed)
    h.order.push('tx:$commit')
    return out
  })

  return h
}

/** 청크 2개로 `segmentCount`개의 세그먼트를, `speakerCount`명의 화자로 만들어 낸다. */
function setupWhisper(segmentCount: number, speakerCount: number): void {
  const perChunk = Math.ceil(segmentCount / 2)
  let emitted = 0
  ;(transcribeChunk as jest.Mock).mockImplementation(async () => {
    const take = Math.min(perChunk, segmentCount - emitted)
    const segments = Array.from({ length: take }, (_, i) => ({
      startSec: (emitted + i) * 2,
      endSec: (emitted + i) * 2 + 2,
      text: `세그먼트 ${emitted + i}`,
    }))
    emitted += take
    return { durationSec: perChunk * 2, segments, language: 'ko' }
  })

  const totalSec = segmentCount * 2
  const span = totalSec / speakerCount
  ;(diarize as jest.Mock).mockResolvedValue({
    turns: Array.from({ length: speakerCount }, (_, i) => ({
      startSec: i * span,
      endSec: (i + 1) * span,
      label: `SPEAKER_0${i}`,
    })),
  })
}

let warnSpy: jest.SpyInstance
let infoSpy: jest.SpyInstance
let errorSpy: jest.SpyInstance

beforeEach(() => {
  jest.clearAllMocks()
  // mockImplementation을 반드시 준다(구현 없는 spy 금지 — task-017 사고 재발 방지).
  warnSpy = jest.spyOn(console, 'warn').mockImplementation(() => {})
  infoSpy = jest.spyOn(console, 'info').mockImplementation(() => {})
  errorSpy = jest.spyOn(console, 'error').mockImplementation(() => {})
})

afterEach(() => {
  warnSpy.mockRestore()
  infoSpy.mockRestore()
  errorSpy.mockRestore()
})

describe('runTranscriptionPipeline — 배선: 유도 예산이 실제로 Prisma에 도달한다 (task-019)', () => {
  test('35분 규모(1000 세그먼트·화자 2명) 완주 — 옵션이 없으면 기본 5000ms에 걸리는 조합이다', async () => {
    const h = setupPrisma()
    setupWhisper(1000, 2)

    await expect(runTranscriptionPipeline('rec-1')).resolves.toBeUndefined()

    expect(h.createManyRowCount).toBe(1000)
    expect(h.order).toContain('tx:$commit')

    // 이 시나리오가 실제로 기본 상한을 넘는다는 것 자체를 단언한다 — 넘지 않는 조합으로
    // 바뀌면 위 통과는 아무것도 증명하지 못한다.
    const inTxCost =
      DEFAULT_LATENCY.deleteManyMs +
      1000 * DEFAULT_LATENCY.createManyMsPerRow +
      2 * DEFAULT_LATENCY.updateMs +
      1000 * DEFAULT_LATENCY.commitMsPerRow
    expect(inTxCost).toBeGreaterThan(PRISMA_DEFAULT_TX_TIMEOUT_MS)
  })

  test('$transaction에 timeout·maxWait 옵션이 실제로 전달된다 (옵션 자체를 관측)', async () => {
    const h = setupPrisma()
    setupWhisper(1000, 2)

    await runTranscriptionPipeline('rec-1')

    expect(h.txOptions).toBeDefined()
    expect(h.txOptions?.timeout).toBe(resolveRowScaledTxTimeoutMs(1000))
    expect(h.txOptions?.maxWait).toBe(TX_MAX_WAIT_MS)
  })

  test('예산이 세그먼트 수를 따라간다 — 2000 세그먼트에는 더 큰 예산이 전달된다', async () => {
    const h1 = setupPrisma()
    setupWhisper(1000, 2)
    await runTranscriptionPipeline('rec-1')
    const budget1000 = h1.txOptions?.timeout ?? 0

    const h2 = setupPrisma()
    setupWhisper(2000, 4)
    await runTranscriptionPipeline('rec-1')
    const budget2000 = h2.txOptions?.timeout ?? 0

    expect(h2.createManyRowCount).toBe(2000)
    expect(budget2000).toBeGreaterThan(budget1000)
  })
})

/**
 * REV-019 M-1 대응 — 예산 **계수의 크기**에 동작 커버리지를 준다.
 *
 * 실비용을 파라미터로 노출해 계수를 양쪽에서 조인다. 이 두 테스트가 없으면 예산을 12초로
 * 낮춰도(리뷰어가 실제로 해본 뮤테이션) 파이프라인 동작 테스트가 전원 통과한다.
 *
 * 브래킷 값의 성격을 분명히 해 둔다: 50ms/행·100ms/행은 **실측이 아니라 선택한 기준선**이다.
 * 증명하는 것은 "예산이 이 정도 실비용까지는 견디도록 잡혀 있다"이지 "실제 DB가 이 비용을
 * 넘지 않는다"가 아니다. 후자는 라이브 `elapsed=` 로그로만 답할 수 있다.
 */
describe('runTranscriptionPipeline — 예산 계수가 실제로 필요한 크기인가 (REV-019 M-1)', () => {
  test('실비용 50ms/행(예산 계수 30ms/행보다 크다)이어도 1000 세그먼트는 통과한다 — 60초 바닥값이 흡수', async () => {
    const h = setupPrisma({ createManyMsPerRow: 50 })
    setupWhisper(1000, 2)

    await expect(runTranscriptionPipeline('rec-1')).resolves.toBeUndefined()
    expect(h.order).toContain('tx:$commit')
  })

  test('실비용 50ms/행에서 2000 세그먼트(60분 상한)도 통과한다 — 여기서는 비례항이 실제로 일한다', async () => {
    const h = setupPrisma({ createManyMsPerRow: 50 })
    setupWhisper(2000, 4)

    await expect(runTranscriptionPipeline('rec-1')).resolves.toBeUndefined()
    expect(h.order).toContain('tx:$commit')
    // 2000행 비용(100초+)은 바닥값 60초만으로는 못 버틴다 — 비례항이 없으면 실패한다.
    expect(2000 * 50).toBeGreaterThan(60_000)
  })

  test('실비용 100ms/행이면 1000 세그먼트가 P2028로 실패한다 — 모델이 실패할 수 있음을 증명(항진명제 아님)', async () => {
    setupPrisma({ createManyMsPerRow: 100 })
    setupWhisper(1000, 2)

    await expect(runTranscriptionPipeline('rec-1')).rejects.toThrow(/expired transaction/)
  })
})

/** REV-019 M-2 대응 — 디스패치는 전부 예산 안이지만 커밋에서 넘기는 조합. */
describe('runTranscriptionPipeline — 커밋 시점에도 예산이 검사된다 (REV-019 M-2)', () => {
  test('모든 쿼리가 예산 안에서 시작해도 총 경과가 예산을 넘으면 실패한다', async () => {
    // 1000행 예산 90초. 87ms/행 → 마지막 디스패치는 89.3초(통과)지만 커밋 후 90.3초.
    setupPrisma({ createManyMsPerRow: 87, commitMsPerRow: 1 })
    setupWhisper(1000, 2)

    await expect(runTranscriptionPipeline('rec-1')).rejects.toThrow(/\$commit/)
  })
})

describe('runTranscriptionPipeline — 구조 불변식 (task-019)', () => {
  test('Speaker upsert는 트랜잭션 밖에서, 트랜잭션이 열리기 전에 끝난다', async () => {
    const h = setupPrisma()
    setupWhisper(1000, 2)

    await runTranscriptionPipeline('rec-1')

    expect(h.order.filter((o) => o === 'root:speaker.upsert')).toHaveLength(2)
    expect(h.order).not.toContain('tx:speaker.upsert')

    const lastUpsert = h.order.lastIndexOf('root:speaker.upsert')
    const firstTxCall = h.order.findIndex((o) => o.startsWith('tx:'))
    expect(lastUpsert).toBeGreaterThanOrEqual(0)
    expect(firstTxCall).toBeGreaterThan(lastUpsert)
  })

  test('세그먼트 쓰기가 공개 게이트(progressPct 100 / status TRANSCRIBED) 갱신보다 먼저다', async () => {
    const h = setupPrisma()
    setupWhisper(1000, 2)

    await runTranscriptionPipeline('rec-1')

    expect(h.order.filter((o) => o.startsWith('tx:'))).toEqual([
      'tx:transcriptSegment.deleteMany',
      'tx:transcriptSegment.createMany',
      'tx:transcript.update',
      'tx:recording.update',
      'tx:$commit',
    ])
  })

  test('세그먼트가 0건이면 createMany를 호출하지 않고도 완주한다', async () => {
    const h = setupPrisma()
    setupWhisper(0, 1)
    ;(diarize as jest.Mock).mockResolvedValue({ turns: [] })

    await expect(runTranscriptionPipeline('rec-1')).resolves.toBeUndefined()

    expect(h.order).not.toContain('tx:transcriptSegment.createMany')
    expect(h.order).toContain('tx:$commit')
    expect(h.txOptions?.timeout).toBe(resolveRowScaledTxTimeoutMs(0))
  })
})

describe('runTranscriptionPipeline — 실패 진단 정보 (task-019 R3)', () => {
  test('P2028이 나면 원본 에러 객체를 그대로 재던진다 — Prisma 메시지를 감싸지 않는다', async () => {
    const h = setupPrisma()
    setupWhisper(1000, 2)
    const original = makeExpiredTxError('transcriptSegment.createMany', 90_000, 91_000)
    ;(prisma.$transaction as jest.Mock).mockImplementation(async (_cb: unknown, options?: TxOptions) => {
      h.txOptions = options
      throw original
    })

    await expect(runTranscriptionPipeline('rec-1')).rejects.toBe(original)
    expect(original.message).toContain('The timeout for this transaction was 90000 ms')
    expect(original.code).toBe('P2028')

    expect((prisma.recording as unknown as { update: jest.Mock }).update).toHaveBeenCalledWith(
      expect.objectContaining({ data: { status: 'FAILED' } }),
    )
  })

  test('실패 시 Prisma가 담지 못하는 값(세그먼트 수·예산·경과)을 로그로 남긴다', async () => {
    setupPrisma()
    setupWhisper(1000, 2)
    ;(prisma.$transaction as jest.Mock).mockImplementation(async () => {
      throw makeExpiredTxError('transcriptSegment.createMany', 90_000, 91_000)
    })

    await expect(runTranscriptionPipeline('rec-1')).rejects.toThrow()

    const line = warnSpy.mock.calls.map((c) => String(c[0])).find((m) => m.includes('세그먼트 저장 트랜잭션 중단'))
    expect(line).toBeDefined()
    expect(line).toContain('segments=1000')
    expect(line).toContain('speakers=2')
    expect(line).toContain('budget=90000ms')
    expect(line).toMatch(/elapsed=\d+ms/)
  })

  test('성공 시에도 실측 경과·예산을 남긴다 (계수 튜닝의 유일한 데이터 소스)', async () => {
    setupPrisma()
    setupWhisper(1000, 2)

    await runTranscriptionPipeline('rec-1')

    const line = infoSpy.mock.calls.map((c) => String(c[0])).find((m) => m.includes('세그먼트 저장 완료'))
    expect(line).toBeDefined()
    expect(line).toContain('segments=1000')
    expect(line).toContain('budget=90000ms')
  })
})
