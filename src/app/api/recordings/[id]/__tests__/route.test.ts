/**
 * task-015 IMP-001 회귀 테스트 — `DELETE /api/recordings/[id]` 핸들러를 직접 호출해 검증한다.
 *
 *  - 소유권(IDOR): 타 사용자 소유·미존재 id 모두 동일한 404, 삭제 쿼리 미실행.
 *    조회·삭제 두 쿼리가 실제로 `{ id, userId }`로 스코프됐는지 인자까지 확인한다
 *    (task-007에서 테넌트 경계 부재로 Critical 2건이 났던 전례에 대한 고정).
 *  - 연쇄 정리: 오디오 파일 디렉터리 실삭제 + vault 노트 제거 + Qdrant 청크 제거 호출.
 *  - TRANSCRIBING 정책: 처리 중이어도 삭제를 허용한다(정책 고정 — 근거는 route.ts 주석).
 *  - 부분 실패: vault/KB 정리가 실패해도 응답은 성공(fire-and-forget 계약).
 */
jest.mock('@/lib/auth', () => ({ auth: jest.fn() }))

jest.mock('@/lib/db', () => ({
  prisma: {
    recording: { findUnique: jest.fn(), findFirst: jest.fn(), deleteMany: jest.fn() },
  },
}))

jest.mock('@/lib/storage', () => ({ getRecordingDir: jest.fn() }))
jest.mock('@/lib/vault/noteBuilder', () => ({ removeRecordingNoteFile: jest.fn() }))
jest.mock('@/lib/ai/kbSync', () => ({ deleteRecordingFromKb: jest.fn() }))
jest.mock('@/lib/recordings/orphanCleanup', () => ({ sweepRecordingOrphans: jest.fn() }))

import os from 'node:os'
import path from 'node:path'
import fs from 'node:fs/promises'
import { NextRequest } from 'next/server'
import { auth } from '@/lib/auth'
import { prisma } from '@/lib/db'
import { getRecordingDir } from '@/lib/storage'
import { removeRecordingNoteFile } from '@/lib/vault/noteBuilder'
import { deleteRecordingFromKb } from '@/lib/ai/kbSync'
import { sweepRecordingOrphans } from '@/lib/recordings/orphanCleanup'
import { DELETE, GET } from '../route'

const SESSION = { user: { id: 'user-1', email: 'owner@example.com', name: null, role: 'OWNER' } }

const SEGMENTS = [
  { seq: 0, startSec: 0, endSec: 3 },
  { seq: 1, startSec: 3, endSec: 7 },
]

let tmpBase: string

function makeRequest(): NextRequest {
  return new NextRequest('http://localhost/api/recordings/rec-1', { method: 'DELETE' })
}

function callDelete(id = 'rec-1') {
  return DELETE(makeRequest(), { params: Promise.resolve({ id }) })
}

/** 실제 파일이 있는 녹음 디렉터리를 만들고 경로를 돌려준다. */
async function seedRecordingDir(userId: string, recordingId: string): Promise<string> {
  const dir = path.join(tmpBase, userId, 'recordings', recordingId)
  await fs.mkdir(dir, { recursive: true })
  await fs.writeFile(path.join(dir, 'original.wav'), 'fake-audio')
  return dir
}

describe('DELETE /api/recordings/[id]', () => {
  beforeEach(async () => {
    jest.clearAllMocks()
    tmpBase = await fs.mkdtemp(path.join(os.tmpdir(), 'vv-recdelete-'))

    ;(auth as jest.Mock).mockResolvedValue(SESSION)
    ;(getRecordingDir as jest.Mock).mockImplementation((userId: string, recordingId: string) =>
      path.join(tmpBase, userId, 'recordings', recordingId),
    )
    ;(prisma.recording.findFirst as jest.Mock).mockResolvedValue({
      id: 'rec-1',
      transcript: { segments: SEGMENTS },
    })
    ;(prisma.recording.deleteMany as jest.Mock).mockResolvedValue({ count: 1 })
    ;(removeRecordingNoteFile as jest.Mock).mockResolvedValue(undefined)
    ;(deleteRecordingFromKb as jest.Mock).mockResolvedValue(undefined)
  })

  afterEach(async () => {
    await fs.rm(tmpBase, { recursive: true, force: true })
  })

  describe('인증·소유권(IDOR 차단)', () => {
    test('세션이 없으면 401이고 DB에 손대지 않는다', async () => {
      ;(auth as jest.Mock).mockResolvedValue(null)

      const res = await callDelete()

      expect(res.status).toBe(401)
      expect(prisma.recording.findFirst).not.toHaveBeenCalled()
      expect(prisma.recording.deleteMany).not.toHaveBeenCalled()
    })

    test('조회 쿼리가 userId로 스코프된다(타 사용자 리소스에 도달 자체를 막는다)', async () => {
      await callDelete('rec-42')

      expect(prisma.recording.findFirst).toHaveBeenCalledWith(
        expect.objectContaining({ where: { id: 'rec-42', userId: 'user-1' } }),
      )
    })

    test('타 사용자 소유(스코프 조회가 null)면 404이고 삭제 쿼리를 실행하지 않는다', async () => {
      ;(prisma.recording.findFirst as jest.Mock).mockResolvedValue(null)

      const res = await callDelete('rec-of-other-user')
      const body = (await res.json()) as { ok: boolean; error: string }

      expect(res.status).toBe(404)
      expect(body).toEqual({ ok: false, error: 'not found' })
      expect(prisma.recording.deleteMany).not.toHaveBeenCalled()
      expect(removeRecordingNoteFile).not.toHaveBeenCalled()
      expect(deleteRecordingFromKb).not.toHaveBeenCalled()
    })

    test('존재하지 않는 id도 타 사용자 소유와 완전히 같은 404 본문을 돌려준다(존재 여부 비노출)', async () => {
      ;(prisma.recording.findFirst as jest.Mock).mockResolvedValue(null)
      const missing = await callDelete('does-not-exist')
      const missingBody = await missing.json()

      ;(prisma.recording.findFirst as jest.Mock).mockResolvedValue(null)
      const foreign = await callDelete('rec-of-other-user')
      const foreignBody = await foreign.json()

      expect(missing.status).toBe(foreign.status)
      expect(missingBody).toEqual(foreignBody)
    })

    test('조회 통과 후 삭제 시점에 소유권이 사라졌으면(count 0) 404 — 삭제 쿼리도 userId로 스코프된다', async () => {
      ;(prisma.recording.deleteMany as jest.Mock).mockResolvedValue({ count: 0 })

      const res = await callDelete()

      expect(res.status).toBe(404)
      expect(prisma.recording.deleteMany).toHaveBeenCalledWith({ where: { id: 'rec-1', userId: 'user-1' } })
      expect(removeRecordingNoteFile).not.toHaveBeenCalled()
      expect(deleteRecordingFromKb).not.toHaveBeenCalled()
    })
  })

  describe('연쇄 정리', () => {
    test('정상 삭제 시 200 + 업로드 디렉터리 실삭제 + vault/KB 정리 호출', async () => {
      const dir = await seedRecordingDir('user-1', 'rec-1')
      await expect(fs.stat(dir)).resolves.toBeDefined()

      const res = await callDelete()
      const body = (await res.json()) as { ok: boolean }

      expect(res.status).toBe(200)
      expect(body.ok).toBe(true)
      await expect(fs.stat(dir)).rejects.toMatchObject({ code: 'ENOENT' })
      expect(removeRecordingNoteFile).toHaveBeenCalledWith('rec-1', 'user-1')
      expect(deleteRecordingFromKb).toHaveBeenCalledWith('rec-1', SEGMENTS)
    })

    test('파일 경로는 storagePath가 아니라 id 기반으로 재구성한다(업로드 실패로 storagePath가 빈 문자열인 레코드 방어)', async () => {
      await callDelete('rec-1')

      expect(getRecordingDir).toHaveBeenCalledWith('user-1', 'rec-1')
      // storagePath는 애초에 select 하지 않는다 — dirname('') === '.' 사고를 구조적으로 차단.
      const selectArg = (prisma.recording.findFirst as jest.Mock).mock.calls[0][0].select
      expect(selectArg).not.toHaveProperty('storagePath')
    })

    test('아직 전사 전(Transcript 없음)이면 KB 정리에 빈 세그먼트 배열을 넘긴다', async () => {
      ;(prisma.recording.findFirst as jest.Mock).mockResolvedValue({ id: 'rec-1', transcript: null })

      const res = await callDelete()

      expect(res.status).toBe(200)
      expect(deleteRecordingFromKb).toHaveBeenCalledWith('rec-1', [])
    })

    test('KB 청크 수 계산에 필요한 세그먼트를 DB 삭제 전에 미리 읽는다(삭제 후엔 CASCADE로 사라져 알 수 없음)', async () => {
      const order: string[] = []
      ;(prisma.recording.findFirst as jest.Mock).mockImplementation(async () => {
        order.push('findFirst')
        return { id: 'rec-1', transcript: { segments: SEGMENTS } }
      })
      ;(prisma.recording.deleteMany as jest.Mock).mockImplementation(async () => {
        order.push('deleteMany')
        return { count: 1 }
      })

      await callDelete()

      expect(order).toEqual(['findFirst', 'deleteMany'])
    })

    test('vault·KB 정리가 실패해도 응답은 성공이다(fire-and-forget 계약)', async () => {
      const errorSpy = jest.spyOn(console, 'error').mockImplementation(() => {})
      ;(removeRecordingNoteFile as jest.Mock).mockRejectedValue(new Error('vault down'))
      ;(deleteRecordingFromKb as jest.Mock).mockRejectedValue(new Error('qdrant down'))

      const res = await callDelete()
      const body = (await res.json()) as { ok: boolean }

      expect(res.status).toBe(200)
      expect(body.ok).toBe(true)
      // 마이크로태스크가 소진되며 .catch 로깅이 실행되도록 한 틱 양보(unhandled rejection 없음 확인).
      await Promise.resolve()
      await Promise.resolve()
      errorSpy.mockRestore()
    })
  })

  describe('REV-017 L-1 — 경로 계산이 동기 throw해도 연쇄 정리가 계속된다', () => {
    // `getRecordingDir`은 task-017에서 `assertSafePathSegment`가 들어가며 **인자 평가 시점에
    // 동기 throw**할 수 있게 됐다. `fs.rm(getRecordingDir(...)).catch(...)` 형태는 그 예외를
    // 잡지 못한다 — `.catch`는 `fs.rm`이 만든 프라미스에 붙고, 인자 평가는 그 전이다. 그러면
    // DB 행은 이미 지워진 채 500이 나가고 vault·KB 정리 2건이 통째로 건너뛰어진다.
    test('동기 throw가 핸들러 밖으로 새지 않고 200으로 끝난다', async () => {
      const errorSpy = jest.spyOn(console, 'error').mockImplementation(() => {})
      ;(getRecordingDir as jest.Mock).mockImplementation(() => {
        throw new Error('recordingId: 허용되지 않는 경로 조각')
      })

      const res = await callDelete()
      const body = (await res.json()) as { ok: boolean }

      expect(res.status).toBe(200)
      expect(body.ok).toBe(true)
      errorSpy.mockRestore()
    })

    test('그 뒤의 vault 노트·KB 정리가 건너뛰어지지 않는다(삭제 계약 유지)', async () => {
      const errorSpy = jest.spyOn(console, 'error').mockImplementation(() => {})
      ;(getRecordingDir as jest.Mock).mockImplementation(() => {
        throw new Error('recordingId: 허용되지 않는 경로 조각')
      })

      await callDelete()

      expect(removeRecordingNoteFile).toHaveBeenCalledWith('rec-1', 'user-1')
      expect(deleteRecordingFromKb).toHaveBeenCalledWith('rec-1', SEGMENTS)
      errorSpy.mockRestore()
    })

    test('실패 사실은 로그로 남는다(조용히 삼키지 않는다)', async () => {
      const errorSpy = jest.spyOn(console, 'error').mockImplementation(() => {})
      ;(getRecordingDir as jest.Mock).mockImplementation(() => {
        throw new Error('recordingId: 허용되지 않는 경로 조각')
      })

      await callDelete()

      expect(errorSpy.mock.calls.map((c) => String(c[0])).join('\n')).toContain('오디오 파일 정리 실패')
      errorSpy.mockRestore()
    })
  })

  describe('TRANSCRIBING(처리 중) 정책', () => {
    test('처리 중인 녹음도 삭제를 차단하지 않는다 — 상태로 분기하지 않으므로 status를 조회조차 하지 않는다', async () => {
      const res = await callDelete()

      expect(res.status).toBe(200)
      const selectArg = (prisma.recording.findFirst as jest.Mock).mock.calls[0][0].select
      expect(selectArg).not.toHaveProperty('status')
    })

    test('전사 진행 중(세그먼트 미생성) 상태에서도 200으로 삭제된다 — 고아 TRANSCRIBING 레코드 정리 수단', async () => {
      ;(prisma.recording.findFirst as jest.Mock).mockResolvedValue({ id: 'rec-1', transcript: { segments: [] } })

      const res = await callDelete()

      expect(res.status).toBe(200)
      expect(prisma.recording.deleteMany).toHaveBeenCalledWith({ where: { id: 'rec-1', userId: 'user-1' } })
    })
  })
})

describe('GET /api/recordings/[id] — §9-D sweep 경로', () => {
  beforeEach(() => {
    jest.clearAllMocks()
    ;(auth as jest.Mock).mockResolvedValue(SESSION)
    ;(sweepRecordingOrphans as jest.Mock).mockResolvedValue(false)
  })

  function makeGetRequest(id = 'rec-1'): NextRequest {
    return new NextRequest(`http://localhost/api/recordings/${id}`, { method: 'GET' })
  }

  function callGet(id = 'rec-1') {
    return GET(makeGetRequest(id), { params: Promise.resolve({ id }) })
  }

  test('§9-D: 정상 경로(시효 안 RUNNING·완료 상태) → sweep 호출 후 추가 쿼리 없음', async () => {
    const now = new Date()
    const recording = {
      id: 'rec-1',
      userId: 'user-1',
      title: 'test',
      status: 'TRANSCRIBED',
      durationSec: 120,
      createdAt: now,
      transcript: { createdAt: now, segments: [] },
      analyses: [{ id: 'a-1', status: 'RUNNING', createdAt: now }], // 5분 전(시효 안)
    }
    ;(prisma.recording.findUnique as jest.Mock).mockResolvedValue(recording)
    ;(sweepRecordingOrphans as jest.Mock).mockResolvedValue(false) // 변화 없음

    const res = await callGet()
    const body = (await res.json()) as { ok: boolean; recording: { status: string } }

    expect(res.status).toBe(200)
    expect(body.ok).toBe(true)
    expect(sweepRecordingOrphans).toHaveBeenCalledTimes(1)
    // sweep이 false를 반환 = 변화 없음 = 재조회 없음
    expect(sweepRecordingOrphans).toHaveBeenCalledWith({
      id: 'rec-1',
      userId: 'user-1',
      status: 'TRANSCRIBED',
      durationSec: 120,
      createdAt: recording.createdAt,
      transcriptCreatedAt: recording.transcript.createdAt,
      analyses: [{ id: 'a-1', status: 'RUNNING', createdAt: now }],
    })
  })

  test('§9-D: 시효 초과 고아 발견 시 sweep이 true 반환 → 재조회 후 응답에 FAILED 반영', async () => {
    const now = new Date()
    const twentyOneMinutesAgo = new Date(now.getTime() - 21 * 60 * 1000)

    // 첫 조회: 고아 RUNNING
    const recordingBefore = {
      id: 'rec-1',
      userId: 'user-1',
      title: 'test',
      status: 'TRANSCRIBED',
      durationSec: 120,
      createdAt: twentyOneMinutesAgo,
      transcript: { createdAt: twentyOneMinutesAgo, segments: [] },
      analyses: [{ id: 'a-orphan', status: 'RUNNING', createdAt: twentyOneMinutesAgo }],
    }

    // 재조회: FAILED로 마감됨
    const recordingAfter = {
      ...recordingBefore,
      analyses: [{ id: 'a-orphan', status: 'FAILED', createdAt: twentyOneMinutesAgo }],
    }

    ;(prisma.recording.findUnique as jest.Mock)
      .mockResolvedValueOnce(recordingBefore) // 첫 조회
      .mockResolvedValueOnce(recordingAfter)   // sweep 후 재조회

    ;(sweepRecordingOrphans as jest.Mock).mockResolvedValue(true) // 변화 있음 = 재조회 필요

    const res = await callGet()
    const body = (await res.json()) as { ok: boolean; recording: { analyses: { status: string }[] } }

    expect(res.status).toBe(200)
    expect(body.ok).toBe(true)
    // 응답에 FAILED가 반영됨
    expect(body.recording.analyses[0].status).toBe('FAILED')
    // findUnique가 2번 호출 = 초기 조회 + 재조회
    expect(prisma.recording.findUnique).toHaveBeenCalledTimes(2)
  })

})
