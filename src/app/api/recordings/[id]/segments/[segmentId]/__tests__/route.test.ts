/**
 * task-015 IMP-002 회귀 테스트 — `PATCH /api/recordings/[id]/segments/[segmentId]`.
 *
 * 고정 대상(analyst §6 수용 기준):
 *  - AC-1  fullText가 **수정과 같은 트랜잭션 안에서** 재계산된다(지연 갱신이면 FAIL).
 *  - AC-7  수정이 LLM 호출·과금을 유발하지 않는다.
 *  - AC-8  text/speakerId 외 필드, 빈 텍스트, 5,000자 초과, 타 녹음 화자를 거부한다.
 *  - AC-9  타 사용자 세그먼트는 404(존재 여부도 흘리지 않음). 갱신 쿼리 자체가 소유권 스코프.
 *  - AC-10 UPLOADED/TRANSCRIBING/progressPct<100은 409, ANALYZING은 **허용**(§4-3).
 *  - AC-13 기존 Qa 이력(QaMessage.citations)을 건드리지 않는다.
 *  - 파생물 재생성(AC-3/AC-4)은 커밋 후 fire-and-forget으로 정확히 1회 트리거된다.
 */
jest.mock('@/lib/auth', () => ({ auth: jest.fn() }))

jest.mock('@/lib/db', () => ({
  prisma: {
    recording: { findFirst: jest.fn() },
    qaMessage: { update: jest.fn(), updateMany: jest.fn(), deleteMany: jest.fn() },
    $transaction: jest.fn(),
  },
}))

jest.mock('@/lib/recordings/derivatives', () => ({ regenerateRecordingDerivatives: jest.fn() }))
// 라우트가 이들을 import하지 않는다는 사실 자체를 고정한다 — 훗날 누군가 "수정했으니 다시
// 분석하자"며 과금 경로를 끼워 넣으면 이 단언들이 먼저 깨진다(AC-7).
jest.mock('@/lib/ai/llmClient', () => ({ chatCompletion: jest.fn() }))
jest.mock('@/lib/billing/usageMeter', () => ({ checkAndCharge: jest.fn(), refundCharge: jest.fn() }))

import { NextRequest } from 'next/server'
import { auth } from '@/lib/auth'
import { prisma } from '@/lib/db'
import { regenerateRecordingDerivatives } from '@/lib/recordings/derivatives'
import { chatCompletion } from '@/lib/ai/llmClient'
import { checkAndCharge } from '@/lib/billing/usageMeter'
import { resolveRowScaledTxTimeoutMs, TX_MAX_WAIT_MS } from '@/lib/txBudget'
import { PATCH } from '../route'

const SESSION = { user: { id: 'user-1', email: 'owner@example.com', name: null, role: 'OWNER' } }

interface TxMock {
  transcriptSegment: { updateMany: jest.Mock; findMany: jest.Mock; findUnique: jest.Mock }
  transcript: { update: jest.Mock }
  analysis: { count: jest.Mock }
}

interface TxOptions {
  timeout?: number
  maxWait?: number
}

let tx: TxMock
/** task-020 — `$transaction`에 실제로 전달된 옵션(전달 여부 자체가 관측 대상이다). */
let txOptions: TxOptions | undefined
/** `$transaction` 콜백이 **실행되는 동안** 관찰된 호출 순서 — AC-1(동기성) 검증용. */
let callsInsideTransaction: string[]

function makeTx(): TxMock {
  return {
    transcriptSegment: {
      updateMany: jest.fn(async () => {
        callsInsideTransaction.push('segment.updateMany')
        return { count: 1 }
      }),
      findMany: jest.fn(async () => {
        callsInsideTransaction.push('segment.findMany')
        return [{ text: '첫 문장' }, { text: '고친 문장' }, { text: '셋째 문장' }]
      }),
      findUnique: jest.fn(async () => ({
        id: 'seg-2',
        seq: 1,
        startSec: 3,
        endSec: 7,
        text: '고친 문장',
        speakerId: 'spk-1',
        editedAt: new Date('2026-08-27T12:00:00Z'),
      })),
    },
    transcript: {
      update: jest.fn(async () => {
        callsInsideTransaction.push('transcript.update')
        return { contentVersion: 4 }
      }),
    },
    analysis: { count: jest.fn(async () => 2) },
  }
}

function recordingRow(overrides: Record<string, unknown> = {}) {
  return {
    id: 'rec-1',
    status: 'ANALYZED',
    transcript: { id: 'tr-1', progressPct: 100, _count: { segments: 1000 } },
    speakers: [{ id: 'spk-1' }, { id: 'spk-2' }],
    ...overrides,
  }
}

function call(body: unknown, id = 'rec-1', segmentId = 'seg-2') {
  const req = new NextRequest(`http://localhost/api/recordings/${id}/segments/${segmentId}`, {
    method: 'PATCH',
    body: JSON.stringify(body),
    headers: { 'Content-Type': 'application/json' },
  })
  return PATCH(req, { params: Promise.resolve({ id, segmentId }) })
}

describe('PATCH /api/recordings/[id]/segments/[segmentId]', () => {
  beforeEach(() => {
    jest.clearAllMocks()
    callsInsideTransaction = []
    txOptions = undefined
    tx = makeTx()
    ;(auth as jest.Mock).mockResolvedValue(SESSION)
    ;(prisma.recording.findFirst as jest.Mock).mockResolvedValue(recordingRow())
    ;(prisma.$transaction as jest.Mock).mockImplementation(
      async (cb: (t: TxMock) => Promise<unknown>, options?: TxOptions) => {
        txOptions = options
        return cb(tx)
      },
    )
    ;(regenerateRecordingDerivatives as jest.Mock).mockResolvedValue(undefined)
  })

  test('인증이 없으면 401', async () => {
    ;(auth as jest.Mock).mockResolvedValue(null)
    const res = await call({ text: '고친 문장' })
    expect(res.status).toBe(401)
    expect(prisma.$transaction).not.toHaveBeenCalled()
  })

  // ── AC-9 소유권 ────────────────────────────────────────────────────────────
  test('AC-9 타 사용자 소유/미존재 녹음은 동일한 404이고 수정 트랜잭션이 아예 시작되지 않는다', async () => {
    ;(prisma.recording.findFirst as jest.Mock).mockResolvedValue(null)
    const res = await call({ text: '고친 문장' })
    expect(res.status).toBe(404)
    expect(await res.json()).toEqual({ ok: false, error: 'not found' })
    expect(prisma.$transaction).not.toHaveBeenCalled()
  })

  test('AC-9 조회 쿼리가 userId로 스코프된다', async () => {
    await call({ text: '고친 문장' })
    expect((prisma.recording.findFirst as jest.Mock).mock.calls[0][0].where).toEqual({ id: 'rec-1', userId: 'user-1' })
  })

  test('AC-9 갱신 쿼리 자체에 소유권 조건이 들어가 조회~수정 사이 TOCTOU가 없다', async () => {
    await call({ text: '고친 문장' })
    expect(tx.transcriptSegment.updateMany.mock.calls[0][0].where).toEqual({
      id: 'seg-2',
      transcript: { recordingId: 'rec-1', recording: { userId: 'user-1' } },
    })
  })

  test('AC-9 갱신 대상이 0건이면(경합으로 사라짐) 404', async () => {
    tx.transcriptSegment.updateMany.mockResolvedValue({ count: 0 })
    const res = await call({ text: '고친 문장' })
    expect(res.status).toBe(404)
    expect(regenerateRecordingDerivatives).not.toHaveBeenCalled()
  })

  // ── AC-10 상태 게이트 ──────────────────────────────────────────────────────
  test.each(['UPLOADED', 'TRANSCRIBING', 'FAILED'])('AC-10 %s 상태는 409', async (status) => {
    ;(prisma.recording.findFirst as jest.Mock).mockResolvedValue(recordingRow({ status }))
    const res = await call({ text: '고친 문장' })
    expect(res.status).toBe(409)
    expect(prisma.$transaction).not.toHaveBeenCalled()
  })

  test('AC-10 progressPct가 100 미만이면 409', async () => {
    ;(prisma.recording.findFirst as jest.Mock).mockResolvedValue(
      recordingRow({ transcript: { id: 'tr-1', progressPct: 40 } }),
    )
    const res = await call({ text: '고친 문장' })
    expect(res.status).toBe(409)
  })

  test('AC-10 전사 자체가 없으면 409', async () => {
    ;(prisma.recording.findFirst as jest.Mock).mockResolvedValue(recordingRow({ transcript: null }))
    expect((await call({ text: '고친 문장' })).status).toBe(409)
  })

  test('AC-10 분석 진행 중(ANALYZING)에는 차단하지 않는다 — 버전 스탬프가 race를 처리한다(§4-3)', async () => {
    ;(prisma.recording.findFirst as jest.Mock).mockResolvedValue(recordingRow({ status: 'ANALYZING' }))
    const res = await call({ text: '고친 문장' })
    expect(res.status).toBe(200)
  })

  // ── AC-8 범위 제한 ────────────────────────────────────────────────────────
  test.each(['seq', 'startSec', 'endSec', 'id', 'transcriptId'])('AC-8 %s 수정 요청은 400', async (field) => {
    const res = await call({ text: '고친 문장', [field]: 1 })
    expect(res.status).toBe(400)
    expect(prisma.$transaction).not.toHaveBeenCalled()
  })

  test('AC-8 수정할 필드가 하나도 없으면 400', async () => {
    expect((await call({})).status).toBe(400)
  })

  test('AC-8 text가 문자열이 아니면 400', async () => {
    expect((await call({ text: 123 })).status).toBe(400)
  })

  test.each([['빈 문자열', ''], ['공백뿐', '   \n  ']])('AC-8 %s은 400(빈 세그먼트 = 사실상 삭제라 v1 불허)', async (_label, text) => {
    const res = await call({ text })
    expect(res.status).toBe(400)
    expect(prisma.$transaction).not.toHaveBeenCalled()
  })

  test('AC-8 5,000자 초과는 400', async () => {
    const res = await call({ text: '가'.repeat(5001) })
    expect(res.status).toBe(400)
  })

  test('AC-8 정확히 5,000자는 허용', async () => {
    expect((await call({ text: '가'.repeat(5000) })).status).toBe(200)
  })

  test('AC-8 타 녹음의 speakerId는 400', async () => {
    const res = await call({ speakerId: 'spk-other' })
    expect(res.status).toBe(400)
    expect(prisma.$transaction).not.toHaveBeenCalled()
  })

  test('AC-8 speakerId가 문자열도 null도 아니면 400', async () => {
    expect((await call({ speakerId: 7 })).status).toBe(400)
  })

  test('AC-8 speakerId=null(화자 미상)은 허용된다', async () => {
    const res = await call({ speakerId: null })
    expect(res.status).toBe(200)
    expect(tx.transcriptSegment.updateMany.mock.calls[0][0].data.speakerId).toBeNull()
  })

  // ── AC-1 fullText 동기 재계산 ─────────────────────────────────────────────
  test('AC-1 fullText는 수정과 같은 트랜잭션 안에서 전 세그먼트 seq순으로 다시 계산된다', async () => {
    const res = await call({ text: '고친 문장' })
    expect(res.status).toBe(200)

    // 트랜잭션 콜백 안에서 (수정 → 전량 재조회 → transcript 갱신) 순서로 실행됐다.
    expect(callsInsideTransaction).toEqual(['segment.updateMany', 'segment.findMany', 'transcript.update'])
    expect(tx.transcriptSegment.findMany.mock.calls[0][0]).toMatchObject({
      where: { transcriptId: 'tr-1' },
      orderBy: { seq: 'asc' },
    })
    expect(tx.transcript.update.mock.calls[0][0]).toEqual({
      where: { id: 'tr-1' },
      data: { fullText: '첫 문장\n고친 문장\n셋째 문장', contentVersion: { increment: 1 } },
      select: { contentVersion: true },
    })
  })

  test('저장 시 NFC 정규화 + 앞뒤 공백 제거 + editedAt 스탬프가 적용된다', async () => {
    // 'ㅇ'+'ㅗ' 조합형(NFD)으로 들어온 "오" — 저장 시점에 완성형(NFC)으로 통일돼야 한다.
    await call({ text: '  오타 수정  '.normalize('NFD') })
    const data = tx.transcriptSegment.updateMany.mock.calls[0][0].data
    expect(data.text).toBe('오타 수정')
    expect(data.text).toBe(data.text.normalize('NFC'))
    expect(data.editedAt).toBeInstanceOf(Date)
  })

  // ── 응답 계약 ─────────────────────────────────────────────────────────────
  test('응답에 새 contentVersion과 stale해진 DONE 분석 개수가 담긴다', async () => {
    const res = await call({ text: '고친 문장' })
    const json = await res.json()
    expect(json).toMatchObject({ ok: true, contentVersion: 4, staleAnalysisCount: 2 })
    expect(json.segment).toMatchObject({ id: 'seg-2', text: '고친 문장' })
  })

  test('stale 집계는 transcriptVersion이 NULL인 레거시 행도 포함한다', async () => {
    await call({ text: '고친 문장' })
    expect(tx.analysis.count.mock.calls[0][0].where).toEqual({
      recordingId: 'rec-1',
      status: 'DONE',
      OR: [{ transcriptVersion: null }, { transcriptVersion: { not: 4 } }],
    })
  })

  // ── AC-3/AC-4 파생물 재생성 트리거 ────────────────────────────────────────
  test('AC-3/AC-4 커밋 후 파생물 재생성을 정확히 1회 트리거한다', async () => {
    await call({ text: '고친 문장' })
    expect(regenerateRecordingDerivatives).toHaveBeenCalledTimes(1)
    expect((regenerateRecordingDerivatives as jest.Mock).mock.calls[0][0]).toBe('rec-1')
  })

  test('파생물 재생성이 실패해도 수정 응답은 성공이다(fire-and-forget 계약)', async () => {
    ;(regenerateRecordingDerivatives as jest.Mock).mockRejectedValue(new Error('vault 디스크 오류'))
    const errSpy = jest.spyOn(console, 'error').mockImplementation(() => {})
    const res = await call({ text: '고친 문장' })
    expect(res.status).toBe(200)
    await new Promise((r) => setImmediate(r))
    errSpy.mockRestore()
  })

  // ── AC-7 / AC-13 ──────────────────────────────────────────────────────────
  test('AC-7 수정은 LLM 호출·과금을 전혀 유발하지 않는다', async () => {
    await call({ text: '고친 문장', speakerId: 'spk-2' })
    expect(chatCompletion).not.toHaveBeenCalled()
    expect(checkAndCharge).not.toHaveBeenCalled()
  })

  test('AC-13 기존 Qa 대화 이력(citations)을 사후 재작성하지 않는다', async () => {
    await call({ text: '고친 문장' })
    expect(prisma.qaMessage.update).not.toHaveBeenCalled()
    expect(prisma.qaMessage.updateMany).not.toHaveBeenCalled()
    expect(prisma.qaMessage.deleteMany).not.toHaveBeenCalled()
  })

  // ── task-020 (REV-019 H-1) 트랜잭션 예산 ──────────────────────────────────
  describe('task-020 — 긴 녹음에서 Prisma 기본 상한 5초에 걸리지 않는다', () => {
    /** Prisma 콜백형 트랜잭션의 기본 상한 — 이 값에 기대는 순간 결함이 되살아난다. */
    const PRISMA_DEFAULT_TX_TIMEOUT_MS = 5_000

    test('$transaction에 timeout·maxWait가 실제로 전달된다 (옵션 자체를 관측)', async () => {
      await call({ text: '고친 문장' })
      expect(txOptions).toBeDefined()
      expect(txOptions?.timeout).toBe(resolveRowScaledTxTimeoutMs(1000))
      expect(txOptions?.maxWait).toBe(TX_MAX_WAIT_MS)
      expect(txOptions?.timeout).toBeGreaterThan(PRISMA_DEFAULT_TX_TIMEOUT_MS)
    })

    test('예산이 세그먼트 수를 따라간다 — 60분(2000행)은 35분(1000행)보다 크다', async () => {
      await call({ text: '고친 문장' })
      const at1000 = txOptions?.timeout

      ;(prisma.recording.findFirst as jest.Mock).mockResolvedValue(
        recordingRow({ transcript: { id: 'tr-1', progressPct: 100, _count: { segments: 2000 } } }),
      )
      await call({ text: '고친 문장' })
      expect(txOptions?.timeout).toBe(resolveRowScaledTxTimeoutMs(2000))
      expect(txOptions?.timeout).toBeGreaterThan(at1000!)
    })

    test('세그먼트 수는 소유권 조회에 동봉된다 — 예산 산정을 위한 추가 왕복이 없다', async () => {
      await call({ text: '고친 문장' })
      const select = (prisma.recording.findFirst as jest.Mock).mock.calls[0][0].select
      expect(select.transcript.select._count).toEqual({ select: { segments: true } })
      // 별도 count 쿼리를 도입하면 이 단언이 먼저 깨진다.
      expect((prisma.recording.findFirst as jest.Mock)).toHaveBeenCalledTimes(1)
    })

    test('P2028이 나면 원본 에러를 감싸지 않고, Prisma가 모르는 값(행 수·예산)만 로그로 보탠다', async () => {
      const warnSpy = jest.spyOn(console, 'warn').mockImplementation(() => {})
      const original = Object.assign(
        new Error(
          'Transaction already closed: A query cannot be executed on an expired transaction. ' +
            'The timeout for this transaction was 90000 ms, however 91000 ms passed since the start of the transaction.',
        ),
        { code: 'P2028' },
      )
      ;(prisma.$transaction as jest.Mock).mockRejectedValue(original)

      await expect(call({ text: '고친 문장' })).rejects.toBe(original)

      const line = warnSpy.mock.calls.map((c) => String(c[0])).find((m) => m.includes('전사 수정 트랜잭션 중단'))
      expect(line).toBeDefined()
      expect(line).toContain('segments=1000')
      expect(line).toContain('budget=90000ms')
      expect(line).toMatch(/elapsed=\d+ms/)
      warnSpy.mockRestore()
    })

    test('fullText 재계산은 여전히 트랜잭션 **안**이다 — 예산을 준다고 밖으로 빼지 않았다', async () => {
      await call({ text: '고친 문장' })
      // AC-1의 재확인: 예산 도입이 직렬화 불변식을 건드리지 않았다.
      expect(callsInsideTransaction).toEqual(['segment.updateMany', 'segment.findMany', 'transcript.update'])
    })
  })
})
