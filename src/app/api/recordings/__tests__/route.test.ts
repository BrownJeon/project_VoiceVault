/**
 * task-011 항목1/3/4/6 회귀 테스트 — POST /api/recordings 라우트 핸들러를 직접 호출해
 * 검증한다(코드 읽기가 아니라 실행 증거).
 *
 *  - [HIGH] 항목1: numSpeakers 1~20 상한(초과/미만 400).
 *  - [MEDIUM] 항목3: 업로드 파일 크기 상한(초과 413).
 *  - [MEDIUM] 항목4: ffprobe 실패 시 fail-closed(400, 길이 상한 체크 우회 불가).
 *  - [MEDIUM] 항목6: notebookId 소유권 검증(타 사용자/존재하지 않는 notebookId → 400).
 *
 * `req.formData()`를 직접 override해 실제 multipart 인코딩/디코딩 왕복 없이 File 객체를
 * 그대로 라우트에 전달한다 — 업로드 크기 상한 테스트가 실제로 수백 MB를 메모리에 할당하지
 * 않고도(`Object.defineProperty`로 `.size`만 오버라이드) 재현 가능하게 하기 위함이다(실제
 * multipart 왕복을 거치면 서버가 파싱한 File은 실제 전송된 바이트 수로 size가 재계산되어
 * 오버라이드가 무의미해진다).
 */
jest.mock('@/lib/auth', () => ({ auth: jest.fn() }))

jest.mock('@/lib/db', () => ({
  prisma: {
    recording: { create: jest.fn(), update: jest.fn(), delete: jest.fn() },
    notebook: { findFirst: jest.fn() },
  },
}))

jest.mock('@/lib/storage', () => ({
  ensureRecordingDir: jest.fn(),
  getOriginalPath: jest.fn(),
}))

jest.mock('@/lib/whisper/pipeline', () => ({
  probeDurationSec: jest.fn(),
  runTranscriptionPipeline: jest.fn(),
}))

// 부수효과가 있는 둘만 스텁하고 **나머지는 실제 구현**을 쓴다(REV-025-1). task-025로
// 업로드 라우트가 환불 `reason`을 `refundReasonFor`로 만들게 되면서, 이 팩토리가 그 심볼을
// `undefined`로 가리게 됐다 — 지금 안 터지는 이유는 이 파일이 파이프라인 **성공 경로만**
// 시딩해 `.catch` 환불 경로를 한 번도 실행하지 않기 때문이라, 누군가 실패 경로 테스트를
// 추가하는 순간 원인 불명의 TypeError로 터진다. `@/lib/db`는 위에서 이미 mock이다.
jest.mock('@/lib/billing/usageMeter', () => ({
  ...jest.requireActual('@/lib/billing/usageMeter'),
  checkAndCharge: jest.fn(),
  refundCharge: jest.fn(),
}))

import os from 'node:os'
import path from 'node:path'
import fs from 'node:fs/promises'
import { NextRequest } from 'next/server'
import { auth } from '@/lib/auth'
import { prisma } from '@/lib/db'
import { ensureRecordingDir, getOriginalPath } from '@/lib/storage'
import { probeDurationSec, runTranscriptionPipeline } from '@/lib/whisper/pipeline'
import { checkAndCharge, refundCharge } from '@/lib/billing/usageMeter'
import { POST } from '../route'

const SESSION = { user: { id: 'user-1', email: 'owner@example.com', name: null, role: 'MEMBER' } }

let tmpBase: string
let recordingSeq = 0

function freshRecordingId(): string {
  recordingSeq += 1
  return `rec-${recordingSeq}`
}

interface RequestOpts {
  notebookId?: string
  numSpeakers?: string
  fileName?: string
  fileContent?: string
  /** 지정하면 파싱된 File 객체의 size를 이 값으로 오버라이드한다(실 바이트 할당 없이 대용량 파일 시뮬레이션). */
  fileSizeOverride?: number
  /** file 필드 자체를 생략(=파일 없음) 테스트용. */
  omitFile?: boolean
}

function makeRequest(opts: RequestOpts = {}): NextRequest {
  const req = new NextRequest('http://localhost/api/recordings', { method: 'POST' })
  const form = new FormData()
  if (opts.notebookId !== undefined) form.append('notebookId', opts.notebookId)
  if (opts.numSpeakers !== undefined) form.append('numSpeakers', opts.numSpeakers)

  if (!opts.omitFile) {
    const file = new File([opts.fileContent ?? 'fake-audio-bytes'], opts.fileName ?? 'test.wav', {
      type: 'audio/wav',
    })
    if (opts.fileSizeOverride !== undefined) {
      Object.defineProperty(file, 'size', { value: opts.fileSizeOverride, configurable: true })
    }
    form.append('file', file)
  }

  // 실제 multipart 인코딩/디코딩을 우회 — route.ts는 req.formData()의 반환값만 본다.
  ;(req as unknown as { formData: () => Promise<FormData> }).formData = async () => form
  return req
}

describe('POST /api/recordings', () => {
  beforeEach(async () => {
    jest.clearAllMocks()
    tmpBase = await fs.mkdtemp(path.join(os.tmpdir(), 'vv-recordings-'))

    ;(auth as jest.Mock).mockResolvedValue(SESSION)

    ;(prisma.recording.create as jest.Mock).mockImplementation(async ({ data }: { data: Record<string, unknown> }) => ({
      id: freshRecordingId(),
      ...data,
    }))
    ;(prisma.recording.update as jest.Mock).mockResolvedValue(undefined)
    ;(prisma.recording.delete as jest.Mock).mockResolvedValue(undefined)
    ;(prisma.notebook.findFirst as jest.Mock).mockResolvedValue(null)

    ;(ensureRecordingDir as jest.Mock).mockImplementation(async (userId: string, recordingId: string) => {
      const dir = path.join(tmpBase, userId, 'recordings', recordingId)
      await fs.mkdir(dir, { recursive: true })
      return dir
    })
    ;(getOriginalPath as jest.Mock).mockImplementation((userId: string, recordingId: string, ext: string) =>
      path.join(tmpBase, userId, 'recordings', recordingId, `original${ext}`),
    )

    ;(probeDurationSec as jest.Mock).mockResolvedValue(120) // 2분 — 기본 상한(60분) 이내
    ;(runTranscriptionPipeline as jest.Mock).mockResolvedValue(undefined)
    ;(checkAndCharge as jest.Mock).mockResolvedValue({
      allowed: true,
      plan: 'TOKEN',
      action: 'STT',
      cost: 2,
      usageEventId: 'ue-1',
    })
    ;(refundCharge as jest.Mock).mockResolvedValue(undefined)
  })

  afterEach(async () => {
    await fs.rm(tmpBase, { recursive: true, force: true })
  })

  describe('[HIGH] 항목1 — numSpeakers 1~20 상한', () => {
    test('numSpeakers=0은 400으로 거부되고 Recording이 생성되지 않는다', async () => {
      const res = await POST(makeRequest({ numSpeakers: '0' }))
      expect(res.status).toBe(400)
      expect(prisma.recording.create).not.toHaveBeenCalled()
    })

    test('numSpeakers=21(상한 초과)은 400으로 거부된다', async () => {
      const res = await POST(makeRequest({ numSpeakers: '21' }))
      expect(res.status).toBe(400)
      expect(prisma.recording.create).not.toHaveBeenCalled()
    })

    test('numSpeakers=-1(음수)은 400으로 거부된다', async () => {
      const res = await POST(makeRequest({ numSpeakers: '-1' }))
      expect(res.status).toBe(400)
      expect(prisma.recording.create).not.toHaveBeenCalled()
    })

    test('numSpeakers="abc"(숫자 아님)는 400으로 거부된다', async () => {
      const res = await POST(makeRequest({ numSpeakers: 'abc' }))
      expect(res.status).toBe(400)
      expect(prisma.recording.create).not.toHaveBeenCalled()
    })

    test('numSpeakers=1(경계값 하한)은 통과하고 파이프라인에 그대로 전달된다', async () => {
      const res = await POST(makeRequest({ numSpeakers: '1' }))
      expect(res.status).toBe(201)
      expect(runTranscriptionPipeline).toHaveBeenCalledWith(expect.any(String), { numSpeakers: 1 })
    })

    test('numSpeakers=20(경계값 상한)은 통과한다', async () => {
      const res = await POST(makeRequest({ numSpeakers: '20' }))
      expect(res.status).toBe(201)
      expect(runTranscriptionPipeline).toHaveBeenCalledWith(expect.any(String), { numSpeakers: 20 })
    })

    test('numSpeakers 미지정 시 undefined로 파이프라인에 전달된다(선택 입력)', async () => {
      const res = await POST(makeRequest({}))
      expect(res.status).toBe(201)
      expect(runTranscriptionPipeline).toHaveBeenCalledWith(expect.any(String), { numSpeakers: undefined })
    })
  })

  describe('[MEDIUM] 항목3 — 업로드 파일 크기 상한(기본 500MB)', () => {
    test('상한 초과 파일은 413로 거부되고 Recording이 생성되지 않는다(실제 대용량 할당 없이 size만 오버라이드)', async () => {
      const res = await POST(makeRequest({ fileSizeOverride: 501 * 1024 * 1024 }))
      const body = (await res.json()) as { ok: boolean; error: string }
      expect(res.status).toBe(413)
      expect(body.ok).toBe(false)
      expect(prisma.recording.create).not.toHaveBeenCalled()
    })

    test('상한 이내 파일은 정상 처리된다', async () => {
      const res = await POST(makeRequest({ fileSizeOverride: 10 * 1024 * 1024 }))
      expect(res.status).toBe(201)
      expect(prisma.recording.create).toHaveBeenCalled()
    })
  })

  describe('[MEDIUM] 항목4 — ffprobe 실패 시 fail-closed', () => {
    test('ffprobe가 실패(reject)하면 400으로 거부되고 업로드된 Recording/파일이 정리된다(과거엔 fail-open으로 길이 상한을 우회했음)', async () => {
      ;(probeDurationSec as jest.Mock).mockRejectedValue(new Error('ffprobe: invalid data'))

      const res = await POST(makeRequest({}))
      const body = (await res.json()) as { ok: boolean; error: string }

      expect(res.status).toBe(400)
      expect(body.ok).toBe(false)
      expect(body.error).toContain('길이를 확인할 수 없는')
      // ffprobe 실패로 거부됐으므로 과금 로직까지 도달하면 안 된다.
      expect(checkAndCharge).not.toHaveBeenCalled()
      // 실패 정리 — 생성했던 Recording 행을 삭제한다.
      expect(prisma.recording.delete).toHaveBeenCalled()
    })

    test('ffprobe가 정상 값을 반환하면 그대로 진행된다(대조군)', async () => {
      ;(probeDurationSec as jest.Mock).mockResolvedValue(300)
      const res = await POST(makeRequest({}))
      expect(res.status).toBe(201)
      expect(checkAndCharge).toHaveBeenCalledWith('user-1', 'STT', 5) // 300초 = 5분
    })
  })

  describe('[MEDIUM] 항목6 — notebookId 소유권 검증', () => {
    test('notebookId가 이 사용자 소유가 아니면(findFirst가 null) 400으로 거부되고 Recording이 생성되지 않는다', async () => {
      ;(prisma.notebook.findFirst as jest.Mock).mockResolvedValue(null)

      const res = await POST(makeRequest({ notebookId: 'nb-other-user' }))
      const body = (await res.json()) as { ok: boolean; error: string }

      expect(res.status).toBe(400)
      expect(body.error).toBe('notebookId가 존재하지 않습니다')
      expect(prisma.recording.create).not.toHaveBeenCalled()
      // 소유권 조회 자체는 userId로 스코프됐는지 확인.
      expect(prisma.notebook.findFirst).toHaveBeenCalledWith({ where: { id: 'nb-other-user', userId: 'user-1' } })
    })

    test('notebookId가 이 사용자 소유면 정상 생성된다', async () => {
      ;(prisma.notebook.findFirst as jest.Mock).mockResolvedValue({ id: 'nb-mine', userId: 'user-1' })

      const res = await POST(makeRequest({ notebookId: 'nb-mine' }))
      expect(res.status).toBe(201)
      expect(prisma.recording.create).toHaveBeenCalledWith(
        expect.objectContaining({ data: expect.objectContaining({ notebookId: 'nb-mine' }) }),
      )
    })

    test('notebookId 미지정 시 소유권 조회 자체가 스킵된다', async () => {
      const res = await POST(makeRequest({}))
      expect(res.status).toBe(201)
      expect(prisma.notebook.findFirst).not.toHaveBeenCalled()
    })
  })
})
