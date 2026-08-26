/**
 * task-008 Developer 담당 단위 테스트 — point ID 결정적 해시(`makeKbPointId`). 네트워크
 * 호출이 필요한 `kbUpsert`/`kbSearch`/`kbDeleteItem`은 이 Phase에서 라이브 검증하지
 * 못하므로(task 파일 "환경 제약" — `AI_API_KEY` 미설정) 순수 함수인 이 부분만 검증한다.
 */
import { createHash } from 'node:crypto'
import { makeKbPointId } from '@/lib/ai/kbClient'

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/

describe('makeKbPointId', () => {
  test('UUID 형식(8-4-4-4-12)으로 반환된다', () => {
    expect(makeKbPointId('recording', 'rec-1', 0)).toMatch(UUID_RE)
  })

  test('동일 입력(sourceType, sourceId, chunkIndex)이면 항상 동일 id — 결정적', () => {
    const a = makeKbPointId('recording', 'rec-1', 3)
    const b = makeKbPointId('recording', 'rec-1', 3)
    expect(a).toBe(b)
  })

  test('chunkIndex가 다르면 id도 달라진다', () => {
    const a = makeKbPointId('recording', 'rec-1', 0)
    const b = makeKbPointId('recording', 'rec-1', 1)
    expect(a).not.toBe(b)
  })

  test('sourceId가 다르면 id도 달라진다', () => {
    const a = makeKbPointId('recording', 'rec-1', 0)
    const b = makeKbPointId('recording', 'rec-2', 0)
    expect(a).not.toBe(b)
  })

  test('sourceType이 다르면(recording vs knowledge) id도 달라진다 — 동일 id·동일 chunkIndex라도 충돌하지 않는다', () => {
    const a = makeKbPointId('recording', 'shared-id', 0)
    const b = makeKbPointId('knowledge', 'shared-id', 0)
    expect(a).not.toBe(b)
  })

  test('home-m4-api make_point_id()와 동일 원리(sha256 앞 32hex → UUID 재배치)로 직접 계산한 값과 일치한다', () => {
    const seed = 'recording:rec-1:0'
    const hex = createHash('sha256').update(seed, 'utf8').digest('hex').slice(0, 32)
    const expected = `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20, 32)}`
    expect(makeKbPointId('recording', 'rec-1', 0)).toBe(expected)
  })
})
