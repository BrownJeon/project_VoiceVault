/**
 * task-015 IMP-002 — `regenerateRecordingDerivatives`의 직렬화·실패 격리 회귀 테스트(AC-12).
 *
 * **왜 필요한가**: vault 조작은 [[task-005-phase4-obsidian-vault]]에서 동시성 race로 HIGH가
 * 났던 영역이다. IMP-002/002b로 재생성 트리거가 analyze 하나에서 셋(analyze DONE / 세그먼트
 * 수정 / context 저장)으로 늘어나, 같은 녹음에 대해 서로 다른 경로의 재생성이 겹칠 수 있게
 * 됐다. 두 재생성이 겹치면 각자 자기 시점의 DB 스냅샷을 읽으므로 늦게 시작한 쪽이 먼저 끝나
 * **옛 상태가 최종본으로 남을** 수 있다 — 그것을 `recording-sync:${recordingId}` 락이 막는다.
 *
 * `noteBuilder`/`syncRecordingToKb`는 mock하되 `withUserLock`은 **실제 구현 그대로** 쓴다 —
 * 성패가 mock 로직이 아니라 진짜 락 동작으로 결정되게 하기 위함이다.
 */
jest.mock('@/lib/vault/noteBuilder', () => ({ noteBuilder: jest.fn() }))
jest.mock('@/lib/ai/kbSync', () => ({ syncRecordingToKb: jest.fn() }))

import { noteBuilder } from '@/lib/vault/noteBuilder'
import { syncRecordingToKb } from '@/lib/ai/kbSync'
import { regenerateRecordingDerivatives, recordingSyncLockKey } from '../derivatives'

/** 마이크로태스크 큐를 비워 "락을 잡은 쪽이 본문 시작까지는 진행했다"를 결정적으로 보장. */
function flush(): Promise<void> {
  return new Promise((resolve) => setImmediate(resolve))
}

describe('regenerateRecordingDerivatives', () => {
  let order: string[]

  beforeEach(() => {
    jest.clearAllMocks()
    order = []
    ;(noteBuilder as jest.Mock).mockImplementation(async () => {
      order.push('note')
    })
    ;(syncRecordingToKb as jest.Mock).mockImplementation(async () => {
      order.push('kb')
    })
  })

  test('락 키는 녹음별이고 noteBuilder 내부 키(`recording:`)와 겹치지 않는다', () => {
    // 같은 키였다면 `noteBuilder()`가 자기 락을 재진입하려다 교착한다.
    expect(recordingSyncLockKey('rec-1')).toBe('recording-sync:rec-1')
    expect(recordingSyncLockKey('rec-1')).not.toBe('recording:rec-1')
  })

  test('vault 노트 → KB 순서로 둘 다 재생성한다', async () => {
    await regenerateRecordingDerivatives('rec-1', 'test')
    expect(order).toEqual(['note', 'kb'])
    expect(noteBuilder).toHaveBeenCalledWith('rec-1')
    expect(syncRecordingToKb).toHaveBeenCalledWith('rec-1')
  })

  test('AC-12 같은 녹음의 재생성이 겹치면 뒤 호출은 앞 호출이 끝날 때까지 시작조차 못 한다', async () => {
    let release: () => void = () => {}
    const gate = new Promise<void>((resolve) => {
      release = resolve
    })
    ;(noteBuilder as jest.Mock)
      // ① analyze DONE 유래 재생성 — 여기서 멈춘 채 락을 계속 쥔다.
      .mockImplementationOnce(async () => {
        order.push('note#1-start')
        await gate
        order.push('note#1-end')
      })
      .mockImplementation(async () => {
        order.push('note#2')
      })

    const first = regenerateRecordingDerivatives('rec-1', 'analyze')
    await flush()
    expect(order).toEqual(['note#1-start'])

    // ② 세그먼트 수정 유래 재생성 — 같은 녹음이라 줄을 서야 한다.
    const second = regenerateRecordingDerivatives('rec-1', 'segments')
    await flush()
    // 락이 없었다면 이 시점에 이미 'note#2'가 섞여 들어와 두 재생성이 뒤엉켰을 지점.
    expect(order).toEqual(['note#1-start'])

    release()
    await Promise.all([first, second])
    expect(order).toEqual(['note#1-start', 'note#1-end', 'kb', 'note#2', 'kb'])
  })

  test('다른 녹음끼리는 서로 기다리지 않는다(전역 락으로 넓히는 회귀 방지)', async () => {
    let release: () => void = () => {}
    const gate = new Promise<void>((resolve) => {
      release = resolve
    })
    ;(noteBuilder as jest.Mock).mockImplementation(async (recordingId: string) => {
      if (recordingId === 'rec-1') {
        order.push('note:rec-1-start')
        await gate
        return
      }
      order.push('note:rec-2')
    })

    const first = regenerateRecordingDerivatives('rec-1', 'analyze')
    await flush()
    await regenerateRecordingDerivatives('rec-2', 'segments') // 즉시 완주해야 한다

    expect(order).toContain('note:rec-2')

    release()
    await first
  })

  test('vault 재생성이 실패해도 KB 재생성은 계속 진행된다(실패 격리)', async () => {
    const errSpy = jest.spyOn(console, 'error').mockImplementation(() => {})
    ;(noteBuilder as jest.Mock).mockRejectedValue(new Error('디스크 오류'))

    await expect(regenerateRecordingDerivatives('rec-1', 'test')).resolves.toBeUndefined()
    expect(syncRecordingToKb).toHaveBeenCalledWith('rec-1')
    expect(errSpy).toHaveBeenCalled()
    errSpy.mockRestore()
  })

  test('KB 재생성 실패도 호출측으로 던지지 않는다(fire-and-forget 계약)', async () => {
    const errSpy = jest.spyOn(console, 'error').mockImplementation(() => {})
    ;(syncRecordingToKb as jest.Mock).mockRejectedValue(new Error('KB 장애'))

    await expect(regenerateRecordingDerivatives('rec-1', 'test')).resolves.toBeUndefined()
    errSpy.mockRestore()
  })
})
