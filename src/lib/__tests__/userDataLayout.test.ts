/**
 * REV-017 M-1·M-2 회귀 테스트 — "한 계정 = 한 디렉터리" 설계와 경로 세그먼트 방어의 대칭성.
 *
 * task-017은 vault를 `users/<userId>/knowledge-vault/`로 옮겨 **녹음 원본과 vault가 같은 계정
 * 폴더를 공유**하게 만들었다. 그 설계 목적은 두 모듈(`storage.ts`·`vault/paths.ts`)이 같은
 * 레이아웃을 따른다는 데 전적으로 의존하는데, Reviewer 감사 시점에는 그것을 강제하는 장치가
 * 아무것도 없었다:
 *
 *  - **M-2**: 데이터 루트가 두 파일에 각각 하드코딩돼 있어, 한쪽만 옮기면 녹음과 vault가
 *    갈라지는데도 **어떤 테스트도 실패하지 않았다**.
 *  - **M-1**: `vault/paths.ts`는 규칙을 벗어난 경로 세그먼트에 fail-closed로 멈추는데
 *    `storage.ts`는 무엇이든 그대로 썼다(fail-open). 같은 부모를 공유하게 된 이상 이 비대칭은
 *    "한쪽으로 들어와 다른 쪽에 닿는" 형태를 허용한다.
 *
 * 이 스위트는 상수를 눈으로 비교하는 대신 **두 모듈의 공개 함수가 실제로 만들어내는 경로**를
 * 비교한다 — 어느 쪽 모듈이 레이아웃을 바꾸든 실패하게 하기 위해서다.
 */
import path from 'node:path'
import fs from 'node:fs/promises'
import { FILES_ROOT, USERS_ROOT, isSafePathSegment, assertSafePathSegment } from '@/lib/dataPaths'
import { getRecordingDir, getOriginalPath, ensureRecordingDir } from '@/lib/storage'
import { getVaultRoot, assertSafeUserId, resolveVaultPath } from '@/lib/vault/paths'
import { assertSafeIdSegment } from '@/lib/vault/slug'

const USER = 'cmtapzra80000w175bboprajx' // 운영 DB에 실제로 존재하는 형태의 cuid
const REC = 'cmtapzra80000w175bboprajy'

describe('M-2 — 녹음 원본과 vault가 같은 계정 디렉터리를 공유한다', () => {
  test('USERS_ROOT는 FILES_ROOT에서 파생된다(루트가 두 벌로 갈라질 수 없음)', () => {
    expect(USERS_ROOT).toBe(path.join(FILES_ROOT, 'users'))
  })

  test('★ 핵심 불변식 — getRecordingDir와 getVaultRoot는 같은 계정 폴더를 부모로 갖는다', () => {
    // 이번 라운드 설계 목적("계정 삭제·이관·용량 산정이 디렉터리 하나로 끝난다")이 성립하려면
    // 두 모듈이 계산한 계정 폴더가 **문자열까지 동일**해야 한다. 어느 한쪽이 루트를 옮기거나
    // 계층 수를 바꾸면 이 단언이 깨진다.
    const accountDirFromStorage = path.dirname(path.dirname(getRecordingDir(USER, REC)))
    const accountDirFromVault = path.dirname(getVaultRoot(USER))

    expect(accountDirFromStorage).toBe(accountDirFromVault)
    expect(accountDirFromStorage).toBe(path.join(USERS_ROOT, USER))
  })

  test('두 경로의 구체적 레이아웃을 고정한다(계층이 조용히 바뀌지 않도록)', () => {
    expect(getRecordingDir(USER, REC)).toBe(path.join(USERS_ROOT, USER, 'recordings', REC))
    expect(getVaultRoot(USER)).toBe(path.join(USERS_ROOT, USER, 'knowledge-vault'))
  })

  test('vault는 recordings의 하위가 아니라 형제다(스윕이 서로를 침범하지 않는 전제)', () => {
    const rec = getRecordingDir(USER, REC)
    const vault = getVaultRoot(USER)
    expect(vault.startsWith(`${rec}${path.sep}`)).toBe(false)
    expect(rec.startsWith(`${vault}${path.sep}`)).toBe(false)
  })

  test('서로 다른 계정의 녹음/vault는 어느 조합으로도 겹치지 않는다', () => {
    const A = 'userAAAA0000'
    const B = 'userBBBB0000'
    for (const a of [getRecordingDir(A, REC), getVaultRoot(A)]) {
      for (const b of [getRecordingDir(B, REC), getVaultRoot(B)]) {
        expect(a).not.toBe(b)
        expect(a.startsWith(`${b}${path.sep}`)).toBe(false)
        expect(b.startsWith(`${a}${path.sep}`)).toBe(false)
      }
    }
  })
})

describe('M-1 — storage.ts도 vault와 동일하게 fail-closed로 검증한다', () => {
  // 화이트리스트 방식이라 아래는 전부 "허용 문자 집합 밖"으로 한꺼번에 거부된다. 개별로
  // 나열하는 이유는 **어떤 구체적 우회를 막는지**를 회귀로 고정하기 위함이다.
  const HOSTILE: Array<[string, string]> = [
    ['상위 디렉터리 상승', '..'],
    ['현재 디렉터리', '.'],
    ['형제 계정으로 횡이동', '../victim-user'],
    ['vault로 침범(task-017로 처음 생긴 형태)', '../knowledge-vault'],
    ['데이터 루트 밖으로 탈출', '../../../../etc'],
    ['빈 문자열', ''],
    ['경로 구분자 포함', 'user/sub'],
    ['절대경로', '/etc/passwd'],
    ['윈도우 경로 구분자', 'user\\sub'],
    ['널바이트 절단 시도', 'user\u0000'],
    ['후행 개행(정규식 $ 앵커 우회 고전 패턴)', 'user\n'],
    ['공백 포함', 'user 1'],
    ['유니코드(정규화 변종 포함)', '사용자'],
    ['64자 초과', 'a'.repeat(65)],
  ]

  test.each(HOSTILE)('getRecordingDir — userId가 %s이면 예외: %j', (_label, hostile) => {
    expect(() => getRecordingDir(hostile, REC)).toThrow(/userId/)
  })

  test.each(HOSTILE)('getRecordingDir — recordingId가 %s이면 예외: %j', (_label, hostile) => {
    // Reviewer M-1이 지목한 정확한 지점 — `api/recordings/[id]/route.ts:114`의
    // `fs.rm(getRecordingDir(userId, id), { recursive: true, force: true })`가
    // 계정 폴더 밖(특히 vault)에 닿는 형태 자체를 성립하지 않게 한다.
    expect(() => getRecordingDir(USER, hostile)).toThrow(/recordingId/)
  })

  test('getOriginalPath도 같은 검증을 거친다(getRecordingDir 경유)', () => {
    expect(() => getOriginalPath('..', REC, '.wav')).toThrow(/userId/)
    expect(() => getOriginalPath(USER, '../knowledge-vault', '.wav')).toThrow(/recordingId/)
    expect(getOriginalPath(USER, REC, 'wav')).toBe(path.join(getRecordingDir(USER, REC), 'original.wav'))
  })

  test('ensureRecordingDir는 mkdir을 시도하기 전에 거부한다(디렉터리를 만들지 않는다)', async () => {
    // ⚠️ mock 구현을 반드시 준다 — 없으면 spyOn이 원본을 그대로 호출한다.
    // 2026-08-27 실제 사고: 검증 로직을 제거한 뮤테이션 상태에서 이 테스트가
    // 라이브 데이터 루트에 `files/voicevault/victim/recordings/...`를 실제로 생성했다.
    // 테스트의 안전성이 "검증 대상 코드가 정상 동작한다"는 전제에 의존하면 안 된다 —
    // 회귀했을 때 경고가 아니라 운영 저장소 쓰기가 일어나기 때문이다(REV-017 2라운드 M-3).
    const mkdirSpy = jest.spyOn(fs, 'mkdir').mockResolvedValue(undefined)
    try {
      await expect(ensureRecordingDir('../victim', REC)).rejects.toThrow(/userId/)
      await expect(ensureRecordingDir(USER, '../knowledge-vault')).rejects.toThrow(/recordingId/)
      // 조용한 폴백이 아니라 fail-closed임을 증명 — 어떤 디렉터리도 생기지 않았다.
      expect(mkdirSpy).not.toHaveBeenCalled()
    } finally {
      mkdirSpy.mockRestore()
    }
  })

  test('정상 id는 통과한다(과잉 차단 방지 — 녹음 저장이 통째로 막히면 안 된다)', () => {
    for (const ok of [USER, 'user-1', 'c_123', 'A1', '9f8e7d6c-1234-4abc-89de-0123456789ab', 'a'.repeat(64)]) {
      expect(() => getRecordingDir(ok, ok)).not.toThrow()
    }
  })
})

describe('M-1 — 경로 세그먼트 판정 규칙이 전 모듈에서 한 벌이다', () => {
  // 규칙이 여러 벌로 갈라지면 한쪽만 완화됐을 때 조용히 약해진다. REV-017 이전에는 같은
  // 정규식이 `vault/paths.ts`·`vault/slug.ts` 두 곳에 복제돼 있었고 `storage.ts`는 아예
  // 검증이 없었다. 지금은 `@/lib/dataPaths`가 단독 소유하지만, 누군가 다시 각자 정규식을
  // 들이는 변경을 하면 여기서 걸린다.
  const SAMPLES = [
    'cmtapzra80000w175bboprajx', 'user-1', 'A1', 'a'.repeat(64),
    '', '.', '..', '../victim', '/etc', 'user/sub', 'user\\sub',
    'user\u0000', 'user\n', 'user 1', '사용자', 'a'.repeat(65),
  ]

  test.each(SAMPLES)('vault(assertSafeUserId)와 storage(assertSafePathSegment)의 판정이 일치한다: %j', (sample) => {
    const vaultAccepts = (() => {
      try { assertSafeUserId(sample); return true } catch { return false }
    })()
    const storageAccepts = (() => {
      try { assertSafePathSegment(sample, 'x'); return true } catch { return false }
    })()
    // slug.ts의 assertSafeIdSegment(노트 파일명에 붙는 recordingId 등)도 같은 규칙이어야 한다.
    const slugAccepts = (() => {
      try { assertSafeIdSegment(sample, 'x'); return true } catch { return false }
    })()

    expect(vaultAccepts).toBe(storageAccepts)
    expect(slugAccepts).toBe(storageAccepts)
    expect(vaultAccepts).toBe(isSafePathSegment(sample))
  })

  test('부적합 userId는 vault·storage 양쪽 진입점 모두에서 막힌다(비대칭 재발 방지)', () => {
    for (const hostile of ['..', '../knowledge-vault', '/etc', '', 'user\u0000']) {
      expect(() => getRecordingDir(hostile, REC)).toThrow()
      expect(() => getVaultRoot(hostile)).toThrow()
      expect(() => resolveVaultPath(hostile, 'note.md')).toThrow()
    }
  })
})
