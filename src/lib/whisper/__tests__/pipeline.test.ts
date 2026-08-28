/**
 * task-019 회귀 테스트 — 파이프라인 마지막 DB 저장이 Prisma 대화형 트랜잭션 기본 상한
 * 5000ms에 걸려 P2028로 죽던 결함.
 *
 * **1000행을 실제로 넣지 않고 검증하는 방법**: `prisma.$transaction` mock이 Prisma의
 * 상한 의미론을 *구현한다*. 즉 (a) 두 번째 인자의 `timeout`(없으면 Prisma 기본값 5000ms)을
 * 예산으로 삼고, (b) **가상 시계**를 두어 트랜잭션 안의 각 쿼리가 그 시계를 밀며,
 * (c) 쿼리 디스패치 시점에 예산 초과면 실제와 같은 P2028 메시지로 던진다. 실시간 대기가
 * 전혀 없어 스위트는 밀리초 단위로 끝나지만, "이 조합이면 5000ms를 넘는가"라는 질문에는
 * 실제와 같은 답을 준다.
 *
 * 관측 대상은 요청의 생사만이 아니다 — task-018 REV-018 M-2의 교훈(“동작으로 드러나지
 * 않으면 테스트할 수 없다”는 성급한 일반화가 반증된 건)대로 **`$transaction`에 실제로
 * 전달되는 옵션 객체 자체**와 **어느 클라이언트(root vs tx)로 호출됐는지**를 직접 단언한다.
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
import {
  runTranscriptionPipeline,
  resolveSegmentPersistTimeoutMs,
  SEGMENT_PERSIST_MAX_WAIT_MS,
} from '../pipeline'

/** Prisma 대화형 트랜잭션의 기본 상한 — 이 값이 곧 task-019의 원 결함이다. */
const PRISMA_DEFAULT_TX_TIMEOUT_MS = 5_000

interface TxOptions {
  timeout?: number
  maxWait?: number
}

/**
 * 가상 시계 기반 지연 모델. 값은 실측(35분 녹음이 `createMany` 디스패치 시점에 8364ms
 * 경과)을 재현하도록 잡았다 — 화자 upsert 2회(2200ms씩)+`deleteMany`(1700ms)만으로
 * 기본 상한 5000ms를 넘긴다.
 */
const LATENCY = {
  speakerUpsertMs: 2_200,
  deleteManyMs: 1_700,
  createManyMsPerRow: 4,
  updateMs: 300,
}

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

/**
 * `@/lib/db`의 prisma mock을 구성한다. `speakerCount`는 diarize 결과가 만들어 낼 화자 수,
 * `segmentCount`는 저장될 세그먼트 수(가상 지연 계산에 쓰인다).
 */
function setupPrisma(): Harness {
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
      h.clock.now += LATENCY.speakerUpsertMs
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
          dispatch('speaker.upsert', LATENCY.speakerUpsertMs)
          return { id: `sp-${args.create.label}` }
        }),
      },
      transcriptSegment: {
        deleteMany: jest.fn(async () => {
          dispatch('transcriptSegment.deleteMany', LATENCY.deleteManyMs)
          return { count: 0 }
        }),
        createMany: jest.fn(async (args: { data: unknown[] }) => {
          h.createManyRowCount = args.data.length
          dispatch('transcriptSegment.createMany', args.data.length * LATENCY.createManyMsPerRow)
          return { count: args.data.length }
        }),
      },
      transcript: {
        update: jest.fn(async () => {
          dispatch('transcript.update', LATENCY.updateMs)
          return { id: 'tr-1' }
        }),
      },
      recording: {
        update: jest.fn(async () => {
          dispatch('recording.update', LATENCY.updateMs)
          return { id: 'rec-1' }
        }),
      },
    }

    return cb(tx)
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

  // 전체 구간을 화자 수만큼 균등 분할 — 모든 라벨이 실제로 배정되게 한다.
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

describe('resolveSegmentPersistTimeoutMs — 예산을 작업량에서 유도한다', () => {
  test('세그먼트가 없으면 기본 예산(60초)', () => {
    expect(resolveSegmentPersistTimeoutMs(0)).toBe(60_000)
  })

  test('35분 녹음 규모(1000 세그먼트) → 60초 + 1000×30ms = 90초', () => {
    expect(resolveSegmentPersistTimeoutMs(1000)).toBe(90_000)
  })

  test('세그먼트가 늘면 예산도 반드시 늘어난다 — 고정 상수로 되돌아가면 안 된다', () => {
    // 35분(약 1000) < 60분(약 2000) < 그 두 배
    expect(resolveSegmentPersistTimeoutMs(2000)).toBeGreaterThan(resolveSegmentPersistTimeoutMs(1000))
    expect(resolveSegmentPersistTimeoutMs(4000)).toBeGreaterThan(resolveSegmentPersistTimeoutMs(2000))
  })

  test('예산이 무한정 커지지 않는다 — 10분에서 clamp', () => {
    expect(resolveSegmentPersistTimeoutMs(1_000_000)).toBe(10 * 60 * 1000)
  })

  test('NaN·음수는 기본 예산으로 떨어진다 (setTimeout(NaN)류의 "사실상 상한 0" 방지)', () => {
    expect(resolveSegmentPersistTimeoutMs(Number.NaN)).toBe(60_000)
    expect(resolveSegmentPersistTimeoutMs(-1)).toBe(60_000)
    expect(resolveSegmentPersistTimeoutMs(Number.POSITIVE_INFINITY)).toBe(60_000)
  })
})

describe('runTranscriptionPipeline — 세그먼트 영속화 (task-019)', () => {
  test('35분 녹음 규모(1000 세그먼트·화자 2명)가 완주한다 — 기본 상한 5000ms였다면 P2028로 죽는 조합', async () => {
    const h = setupPrisma()
    setupWhisper(1000, 2)

    await expect(runTranscriptionPipeline('rec-1')).resolves.toBeUndefined()

    expect(h.createManyRowCount).toBe(1000)
    expect(h.order).toContain('tx:recording.update')

    // 이 시나리오가 실제로 기본 상한을 넘는다는 것 자체를 단언한다 — 넘지 않는 조합으로
    // 바뀌면 위 통과는 아무것도 증명하지 못한다.
    const inTxCost = LATENCY.deleteManyMs + 1000 * LATENCY.createManyMsPerRow + LATENCY.updateMs
    expect(inTxCost).toBeGreaterThan(PRISMA_DEFAULT_TX_TIMEOUT_MS)
  })

  test('MAX_RECORDING_MIN 상한(60분 ≈ 2000 세그먼트·화자 4명)도 완주한다', async () => {
    const h = setupPrisma()
    setupWhisper(2000, 4)

    await expect(runTranscriptionPipeline('rec-1')).resolves.toBeUndefined()

    expect(h.createManyRowCount).toBe(2000)
    expect(h.txOptions?.timeout).toBe(resolveSegmentPersistTimeoutMs(2000))
  })

  test('$transaction에 timeout·maxWait 옵션이 실제로 전달된다 (옵션 자체를 관측)', async () => {
    const h = setupPrisma()
    setupWhisper(1000, 2)

    await runTranscriptionPipeline('rec-1')

    expect(h.txOptions).toBeDefined()
    expect(h.txOptions?.timeout).toBe(resolveSegmentPersistTimeoutMs(1000))
    expect(h.txOptions?.maxWait).toBe(SEGMENT_PERSIST_MAX_WAIT_MS)
    // 기본값에 기대는 순간 원 결함이 되살아난다.
    expect(h.txOptions?.timeout).toBeGreaterThan(PRISMA_DEFAULT_TX_TIMEOUT_MS)
    expect(h.txOptions?.maxWait).toBeGreaterThan(2_000)
  })

  test('Speaker upsert는 트랜잭션 밖에서, 트랜잭션이 열리기 전에 끝난다', async () => {
    const h = setupPrisma()
    setupWhisper(1000, 2)

    await runTranscriptionPipeline('rec-1')

    const rootUpserts = h.order.filter((o) => o === 'root:speaker.upsert')
    expect(rootUpserts).toHaveLength(2)
    // 트랜잭션 클라이언트로는 단 한 번도 호출되지 않아야 한다.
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

    const txOrder = h.order.filter((o) => o.startsWith('tx:'))
    expect(txOrder).toEqual([
      'tx:transcriptSegment.deleteMany',
      'tx:transcriptSegment.createMany',
      'tx:transcript.update',
      'tx:recording.update',
    ])
  })

  test('세그먼트가 0건이면 createMany를 호출하지 않고도 완주한다', async () => {
    const h = setupPrisma()
    setupWhisper(0, 1)
    ;(diarize as jest.Mock).mockResolvedValue({ turns: [] })

    await expect(runTranscriptionPipeline('rec-1')).resolves.toBeUndefined()

    expect(h.order).not.toContain('tx:transcriptSegment.createMany')
    expect(h.order).toContain('tx:recording.update')
    expect(h.txOptions?.timeout).toBe(resolveSegmentPersistTimeoutMs(0))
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

    // 실패는 FAILED로 남는다(기존 계약).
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

  test('성공 시에도 실측 경과·예산을 남긴다 (다음 라운드가 계수를 추측 대신 데이터로 조정하도록)', async () => {
    setupPrisma()
    setupWhisper(1000, 2)

    await runTranscriptionPipeline('rec-1')

    const line = infoSpy.mock.calls.map((c) => String(c[0])).find((m) => m.includes('세그먼트 저장 완료'))
    expect(line).toBeDefined()
    expect(line).toContain('segments=1000')
    expect(line).toContain('budget=90000ms')
  })
})
