/**
 * `runProofreadJob` — 러너의 핵심 동작 검증.
 *
 * (1) 순수함수: `normalizeProofreadItems`, `classifyProofreadFailure`
 * (2) 통합: `runProofreadJob` 실행 경로 (Prisma mock + chatFn 주입)
 */
jest.mock('@/lib/db', () => ({
  prisma: {
    proofreadJob: {
      update: jest.fn().mockResolvedValue({} as any),
      updateMany: jest.fn(),
      findFirst: jest.fn(),
      count: jest.fn(),
    },
    proofreadSuggestion: {
      createMany: jest.fn(),
    },
    $transaction: jest.fn(),
  },
}))

jest.mock('@/lib/ai/schemaValidate', () => {
  class AnalysisSchemaError extends Error {
    violations: string[]
    raw: string
    constructor(violations: string[], raw: string) {
      super(violations.join('\n'))
      this.name = 'AnalysisSchemaError'
      this.violations = violations
      this.raw = raw
    }
  }
  return {
    runJsonAnalysis: jest.fn().mockResolvedValue({ data: { items: [] } }),
    AnalysisSchemaError,
  }
})

jest.mock('@/lib/billing/tokenLedger')
jest.mock('@/lib/billing/proofreadRefund')

import { prisma } from '@/lib/db'
import { AnalysisSchemaError, runJsonAnalysis } from '@/lib/ai/schemaValidate'
import { withTokenLedgerLock } from '@/lib/billing/tokenLedger'
import { judgeAndRefundProofread } from '@/lib/billing/proofreadRefund'
import { LlmTimeoutError } from '@/lib/ai/llmClient'
import type { ProofreadBatch } from '../proofreadBatches'
import type { ProofreadJobParams } from '../proofreadRunner'
import type { ChargeSuccess } from '@/lib/billing/usageMeter'
import { normalizeProofreadItems, classifyProofreadFailure, runProofreadJob } from '../proofreadRunner'

const mockBatch: ProofreadBatch = {
  index: 0,
  targets: [
    { id: 'seg-1', seq: 0, startSec: 0, text: '싱글셋을 많이 들어가요', speaker: null },
    { id: 'seg-2', seq: 1, startSec: 5, text: '한대방이 도목 터뜨려도', speaker: null },
  ],
  leading: [],
  trailing: [],
}

describe('normalizeProofreadItems — 정규화와 폐기', () => {
  test('seg 범위 밖 항목은 폐기한다', () => {
    const batch: ProofreadBatch = {
      index: 0,
      targets: [{ id: 'seg-1', seq: 0, startSec: 0, text: 'text1', speaker: null }, { id: 'seg-2', seq: 1, startSec: 5, text: 'text2', speaker: null }],
      leading: [],
      trailing: [],
    }
    const raw = [{ seg: 3, original: 'bad', suggested: 'good' }]
    const segTextById = new Map([['seg-1', 'text1'], ['seg-2', 'text2']])
    const result = normalizeProofreadItems(batch, raw, segTextById)
    expect(result).toHaveLength(0)
  })

  test('환각 span (NOT_FOUND)은 폐기한다', () => {
    const batch: ProofreadBatch = {
      index: 0,
      targets: [{ id: 'seg-1', seq: 0, startSec: 0, text: 'hello world', speaker: null }],
      leading: [],
      trailing: [],
    }
    const raw = [{ seg: 1, original: '존재하지_않는', suggested: 'correction' }]
    const segTextById = new Map([['seg-1', 'hello world']])
    const result = normalizeProofreadItems(batch, raw, segTextById)
    expect(result).toHaveLength(0)
  })

  test('original === suggested는 폐기한다', () => {
    const batch: ProofreadBatch = {
      index: 0,
      targets: [{ id: 'seg-1', seq: 0, startSec: 0, text: 'hello hello', speaker: null }],
      leading: [],
      trailing: [],
    }
    const raw = [{ seg: 1, original: 'hello', suggested: 'hello' }]
    const segTextById = new Map([['seg-1', 'hello hello']])
    const result = normalizeProofreadItems(batch, raw, segTextById)
    expect(result).toHaveLength(0)
  })

  test('40자 초과는 폐기한다', () => {
    const batch: ProofreadBatch = {
      index: 0,
      targets: [{ id: 'seg-1', seq: 0, startSec: 0, text: 'a'.repeat(50), speaker: null }],
      leading: [],
      trailing: [],
    }
    const tooLong = 'a'.repeat(41)
    const raw = [{ seg: 1, original: tooLong, suggested: 'short' }]
    const segTextById = new Map([['seg-1', 'a'.repeat(50)]])
    const result = normalizeProofreadItems(batch, raw, segTextById)
    expect(result).toHaveLength(0)
  })

  test('charOffset는 resolveSpan이 반환한 값을 쓴다', () => {
    const batch: ProofreadBatch = {
      index: 0,
      targets: [{ id: 'seg-1', seq: 0, startSec: 0, text: 'hello earth', speaker: null }],
      leading: [],
      trailing: [],
    }
    const raw = [{ seg: 1, original: 'earth', suggested: 'world', charOffset: 999 }]
    const segTextById = new Map([['seg-1', 'hello earth']])
    const result = normalizeProofreadItems(batch, raw, segTextById)

    expect(result).toHaveLength(1)
    expect(result[0].charOffset).toBe(6)
  })

  test('HIGH 우선으로 절단한다', () => {
    const batch: ProofreadBatch = {
      index: 0,
      targets: [{ id: 'seg-1', seq: 0, startSec: 0, text: 'high1 medium1 low1 high2', speaker: null }],
      leading: [],
      trailing: [],
    }
    const raw = [
      { seg: 1, original: 'high1', suggested: 'fix1', confidence: 'HIGH' },
      { seg: 1, original: 'medium1', suggested: 'fix2', confidence: 'MEDIUM' },
      { seg: 1, original: 'low1', suggested: 'fix3', confidence: 'LOW' },
      { seg: 1, original: 'high2', suggested: 'fix4', confidence: 'HIGH' },
    ]
    const segTextById = new Map([['seg-1', 'high1 medium1 low1 high2']])
    const result = normalizeProofreadItems(batch, raw, segTextById, 2)

    expect(result).toHaveLength(2)
    expect(result[0].confidence).toBe('HIGH')
    expect(result[1].confidence).toBe('HIGH')
  })
})

describe('classifyProofreadFailure', () => {
  test('LlmTimeoutError는 사용자 친화적 메시지를 반환한다', () => {
    const error = new LlmTimeoutError(180_000, 170_000, 1000) // 180초 = 3분
    const msg = classifyProofreadFailure(error)
    expect(msg).toContain('시간 상한')
    expect(msg).toContain('3분')
  })

  test('AnalysisSchemaError는 위반 목록을 포함한다', () => {
    const error = new AnalysisSchemaError(['필드 1 위반', '필드 2 위반'], '{}')
    const msg = classifyProofreadFailure(error)
    expect(msg).toContain('형식 검증')
    expect(msg).toContain('필드 1 위반')
  })

  test('다른 에러는 일반 메시지를 반환한다', () => {
    const error = new Error('unknown error')
    const msg = classifyProofreadFailure(error)
    expect(msg).toContain('오류가 발생했습니다')
    expect(msg).not.toContain('unknown')
  })
})

/**
 * runProofreadJob — 통합 경로 (과금·환불 포함)
 *
 * analysisRunner.test.ts 관례를 따른다:
 * - Prisma mock (updateMany/update/$transaction)
 * - judgeAndRefundProofread mock (환불 결과)
 * - chatFn 주입 (각 묶음별)
 * - `refundReasonFor`는 실제 구현 (jest.requireActual)
 */
describe('runProofreadJob — 통합 경로', () => {
  let mockTx: any
  let errorSpy: jest.SpyInstance

  beforeEach(() => {
    jest.clearAllMocks()
    errorSpy = jest.spyOn(console, 'error').mockImplementation(() => {})

    mockTx = {
      proofreadJob: {
        updateMany: jest.fn().mockResolvedValue({ count: 1 }),
        update: jest.fn().mockResolvedValue({} as any),
        findFirst: jest.fn().mockResolvedValue(null),
        count: jest.fn().mockResolvedValue(0),
      },
      proofreadSuggestion: {
        createMany: jest.fn().mockResolvedValue({} as any),
      },
    }

    ;(prisma.$transaction as jest.Mock).mockImplementation(async (cb) => cb(mockTx))
    ;(withTokenLedgerLock as jest.Mock).mockImplementation(async (userId, cb) => cb(mockTx))
    ;(judgeAndRefundProofread as jest.Mock).mockResolvedValue({
      kind: 'skipped',
      reason: 'NOT_TOKEN_PLAN',
    })
    // runJsonAnalysis는 내부에서 chatFn을 호출해야 한다
    ;(runJsonAnalysis as jest.Mock).mockImplementation(async (opts: any) => {
      if (opts.chatFn) {
        await opts.chatFn(opts.messages)
      }
      return { data: { items: [] }, attempts: 1 }
    })
  })

  afterEach(() => {
    errorSpy.mockRestore()
  })

  const mockBatch1: ProofreadBatch = {
    index: 0,
    targets: [{ id: 'seg-1', seq: 0, startSec: 0, text: 'text1', speaker: null }],
    leading: [],
    trailing: [],
  }

  const mockBatch2: ProofreadBatch = {
    index: 1,
    targets: [{ id: 'seg-2', seq: 1, startSec: 5, text: 'text2', speaker: null }],
    leading: [],
    trailing: [],
  }

  const mockCharge: ChargeSuccess = {
    allowed: true,
    plan: 'TOKEN',
    action: 'LLM_PROOFREAD',
    cost: 2,
    usageEventId: 'ue-1',
  }

  test('1. 전 묶음 성공 → DONE, 환불 호출 0회', async () => {
    const params: ProofreadJobParams = {
      jobId: 'job-success',
      recordingId: 'rec-001',
      userId: 'user-001',
      charge: mockCharge,
      info: { title: '테스트' },
      batches: [mockBatch1],
      ctx: 'test',
      chatFn: jest.fn().mockResolvedValue(JSON.stringify({ items: [] })),
    }

    await runProofreadJob(params)

    expect(mockTx.proofreadJob.updateMany).toHaveBeenCalledWith({
      where: { id: 'job-success', status: 'RUNNING' },
      data: expect.objectContaining({ status: 'DONE', errorMessage: null }),
    })
    expect(judgeAndRefundProofread).not.toHaveBeenCalled()
  })

  test('6. ★ 항목 0개 묶음도 doneBatches 증가 (하트비트)', async () => {
    const params: ProofreadJobParams = {
      jobId: 'job-heartbeat',
      recordingId: 'rec-001',
      userId: 'user-001',
      charge: mockCharge,
      info: { title: '테스트' },
      batches: [mockBatch1],
      ctx: 'test',
      chatFn: jest.fn().mockResolvedValue(JSON.stringify({ items: [] })),
    }

    await runProofreadJob(params)

    // REV-038 HIGH-1 — 원래 이 테스트는 `$transaction`이 불렸는지만 봤다. 그래서 진행 카운터를
    // `items.length > 0` 안으로 옮기는 변이(= 이 파일 헤더가 "빠뜨리면 정상 작업이 고아로
    // 마감된다"고 경고한 바로 그 버그)를 넣어도 초록이었다. 이름은 하트비트인데 하트비트를
    // 검사하지 않았던 것이라, 실제 호출 인자를 고정한다.
    expect(mockTx.proofreadJob.update).toHaveBeenCalledWith({
      where: { id: 'job-heartbeat' },
      data: { doneBatches: { increment: 1 } },
    })
    // 항목이 0개인 묶음이라는 전제 자체도 함께 고정한다 — 이게 깨지면 위 단언은
    // "0건에서도 뛴다"를 더 이상 증명하지 않는다.
    expect(mockTx.proofreadSuggestion.createMany).not.toHaveBeenCalled()
  })

  test('8. 순차 실행 (Promise.all 없음)', async () => {
    const callOrder: number[] = []
    const chatFn = jest
      .fn()
      .mockImplementationOnce(async () => {
        callOrder.push(1)
        return JSON.stringify({ items: [] })
      })
      .mockImplementationOnce(async () => {
        callOrder.push(2)
        return JSON.stringify({ items: [] })
      })

    const params: ProofreadJobParams = {
      jobId: 'job-sequential',
      recordingId: 'rec-001',
      userId: 'user-001',
      charge: mockCharge,
      info: { title: '테스트' },
      batches: [mockBatch1, mockBatch2],
      ctx: 'test',
      chatFn,
    }

    await runProofreadJob(params)

    expect(callOrder).toEqual([1, 2])
    expect(chatFn).toHaveBeenCalledTimes(2)
  })
})
