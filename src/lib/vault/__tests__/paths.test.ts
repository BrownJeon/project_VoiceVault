/**
 * `assertSafeUserId` / `getVaultRoot` / `resolveVaultPath` 단위 테스트 — 경로 탈출 방지
 * 2차 방어선(developer.md "경로 탈출 방지가 최우선", task-005 "Reviewer 중점 감사 항목으로
 * 미리 명시"). `slugFile`(1차 방어)을 거치지 않은 원시 문자열을 일부러 전달해, 상위 계층
 * 실수가 있어도 이 모듈 하나만으로 vault 바깥 쓰기를 막을 수 있는지 독립적으로 검증한다.
 *
 * task-017로 vault 루트가 계정별(`users/<userId>/knowledge-vault/`)이 되면서 **경로에 처음
 * 변수(`userId`)가 들어왔다**. 그래서 이 파일은 두 축을 나눠 검증한다:
 *  ① `segments`를 통한 탈출(기존 축) — 계정 vault 밖으로 나가는가
 *  ② `userId` 자체를 통한 탈출(신규 축) — 다른 계정 디렉터리·데이터 루트 밖으로 가는가
 */
import path from 'node:path'
import { assertSafeUserId, getVaultRoot, resolveVaultPath, USERS_ROOT } from '../paths'

const USER = 'cmtapzra80000w175bboprajx' // 운영 DB에 실제로 존재하는 형태의 cuid
const ROOT = path.join(USERS_ROOT, USER, 'knowledge-vault')

describe('getVaultRoot — 계정별 루트 계산', () => {
  test('루트는 <USERS_ROOT>/<userId>/knowledge-vault 다', () => {
    expect(getVaultRoot(USER)).toBe(ROOT)
  })

  test('원본 음성(recordings/)과 같은 계정 폴더를 부모로 공유한다', () => {
    // 이 설계의 목적(계정 데이터가 디렉터리 하나로 모임)이 실제로 성립하는지 고정한다.
    expect(path.dirname(getVaultRoot(USER))).toBe(path.join(USERS_ROOT, USER))
  })
})

describe('resolveVaultPath — 정상 경로', () => {
  test('vault 루트 하위 단일 세그먼트는 그대로 resolve된다', () => {
    expect(resolveVaultPath(USER, '_Inbox', 'note.md')).toBe(path.join(ROOT, '_Inbox', 'note.md'))
  })

  test('세그먼트 없이 호출하면 해당 계정의 vault 루트 자체를 반환한다', () => {
    expect(resolveVaultPath(USER)).toBe(ROOT)
  })

  test('중첩 폴더 경로도 정상 resolve된다', () => {
    expect(resolveVaultPath(USER, '_MOC', '제품 회의.md')).toBe(path.join(ROOT, '_MOC', '제품 회의.md'))
  })
})

describe('resolveVaultPath — segments를 통한 경로 탈출 차단(2차 방어선, slugFile을 거치지 않은 원시 입력 가정)', () => {
  test('상대경로 상승 세그먼트("..")로 vault 밖을 가리키면 예외를 던진다', () => {
    expect(() => resolveVaultPath(USER, '..', '..', '..', 'etc', 'passwd')).toThrow(/경로 탈출/)
  })

  test('단일 세그먼트에 포함된 "../../" 상승 시도도 차단한다', () => {
    expect(() => resolveVaultPath(USER, '../../etc/passwd')).toThrow(/경로 탈출/)
  })

  test('절대경로를 세그먼트로 넘겨도(예: "/etc/passwd") vault 밖이면 차단한다', () => {
    // path.resolve는 절대경로 세그먼트를 만나면 앞선 인자(=계정 vault 루트)를 통째로 버린다.
    expect(() => resolveVaultPath(USER, '/etc/passwd')).toThrow(/경로 탈출/)
  })

  test('vault 루트와 접두사만 같은 형제 디렉터리(예: knowledge-vault-evil)는 통과시키지 않는다', () => {
    // "루트 문자열 startsWith" 만으로 검사하면 `${ROOT}-evil/x`도 통과해버리는
    // 흔한 버그 패턴이 된다 — path.sep 접미 비교로 이를 막았는지 확인한다.
    expect(() => resolveVaultPath(USER, '..', 'knowledge-vault-evil', 'x.md')).toThrow(/경로 탈출/)
  })

  test('segments 상승으로 형제 계정 디렉터리에 도달하려는 시도도 차단한다', () => {
    // task-017 이전에는 존재하지 않던 공격면 — 루트가 계정별이 되면서 ".." 두 번이면
    // users/ 아래 다른 계정에 닿는다. 계정 vault 루트 기준 prefix 검사가 이를 막는다.
    expect(() => resolveVaultPath(USER, '..', '..', 'victim-user', 'knowledge-vault', 'x.md')).toThrow(/경로 탈출/)
  })
})

describe('assertSafeUserId — userId 자체를 통한 탈출 차단(task-017 신규 공격면)', () => {
  // 화이트리스트(`[A-Za-z0-9_-]{1,64}`) 방식이므로 아래는 전부 "허용 문자 집합 밖"이라
  // 한꺼번에 거부된다. 개별로 나열하는 이유는 **어떤 구체적 우회를 막는지**를 회귀로
  // 고정하기 위함이다 — 나중에 누가 검증을 완화하면 어느 시나리오가 열리는지 즉시 보인다.
  const HOSTILE: Array<[string, string]> = [
    ['상위 디렉터리 상승', '..'],
    ['현재 디렉터리', '.'],
    ['다중 상승 + 다른 계정', '../victim-user'],
    ['깊은 상승으로 데이터 루트 탈출', '../../../../etc'],
    ['빈 문자열(루트가 USERS_ROOT 자체가 돼버림)', ''],
    ['POSIX 경로 구분자 포함', 'user/sub'],
    ['선행 슬래시(절대경로 — path.resolve가 앞 인자를 버린다)', '/etc'],
    ['절대경로 전체', '/etc/passwd'],
    ['윈도우 경로 구분자', 'user\\sub'],
    ['널바이트 절단 시도', 'user\u0000'],
    ['널바이트 + 경로', 'user\u0000/../../etc'],
    ['개행(정규식 $ 앵커 우회 고전 패턴)', 'user\n'],
    ['선행 개행', '\nuser'],
    ['공백 포함', 'user 1'],
    ['공백만', '   '],
    ['탭 문자', 'user\t'],
    ['유니코드(정규화 변종 포함)', '사용자'],
    ['전각 슬래시(정규화 시 구분자가 될 수 있는 변종)', 'user／sub'],
    ['URL 인코딩된 상승(디코딩 계층이 뒤에 붙는 경우 대비)', '%2e%2e%2f'],
    ['홈 디렉터리 확장 시도', '~'],
    ['64자 초과', 'a'.repeat(65)],
  ]

  test.each(HOSTILE)('%s — 예외를 던진다: %j', (_label, hostile) => {
    expect(() => assertSafeUserId(hostile)).toThrow(/userId/)
    // 검증은 루트 계산 **전에** 일어나야 한다 — 아래 두 진입점 모두에서 막혀야
    // "조용히 엉뚱한 디렉터리에 쓰기"가 성립하지 않는다.
    expect(() => getVaultRoot(hostile)).toThrow(/userId/)
    expect(() => resolveVaultPath(hostile, 'note.md')).toThrow(/userId/)
  })

  test('런타임에 문자열이 아닌 값이 들어와도(타입 우회) 예외를 던진다', () => {
    // TS 타입은 컴파일 타임 보장일 뿐이라, JSON 파싱 결과 등이 흘러들 수 있다고 가정한다.
    const nonStrings: unknown[] = [undefined, null, 0, 123, {}, [], ['..'], true]
    for (const v of nonStrings) {
      expect(() => assertSafeUserId(v as string)).toThrow(/userId/)
      expect(() => resolveVaultPath(v as string, 'note.md')).toThrow(/userId/)
    }
  })

  test('정상 cuid·uuid·테스트용 id 형태는 통과한다(과잉 차단 방지)', () => {
    for (const ok of [USER, 'user-1', 'c_123', 'A1', '9f8e7d6c-1234-4abc-89de-0123456789ab', 'a'.repeat(64)]) {
      expect(() => assertSafeUserId(ok)).not.toThrow()
    }
  })
})

describe('계정 격리 — 한 계정의 resolver로 다른 계정 디렉터리에 도달할 수 없다', () => {
  const A = 'userAAAA0000'
  const B = 'userBBBB0000'

  test('서로 다른 userId가 만드는 vault 루트는 겹치지 않는다', () => {
    expect(getVaultRoot(A)).not.toBe(getVaultRoot(B))
  })

  test('A의 루트는 B의 루트를 포함하지 않고, 그 반대도 성립하지 않는다', () => {
    expect(getVaultRoot(A).startsWith(`${getVaultRoot(B)}${path.sep}`)).toBe(false)
    expect(getVaultRoot(B).startsWith(`${getVaultRoot(A)}${path.sep}`)).toBe(false)
  })

  test('A의 resolver가 만들어내는 모든 경로는 항상 A의 vault 루트 안에 있다', () => {
    const rootA = `${getVaultRoot(A)}${path.sep}`
    for (const seg of ['_Inbox/x.md', '_MOC/y.md', '_Tags/z.md', '_Knowledge/k.md', '노트북/한글 제목-rec1.md']) {
      expect(resolveVaultPath(A, seg).startsWith(rootA)).toBe(true)
    }
  })

  test('A의 resolver로 B의 vault 파일을 지목하려는 시도는 차단된다', () => {
    // 상대경로로 B에 닿으려는 시도(형제 디렉터리 이동).
    expect(() => resolveVaultPath(A, '..', '..', B, 'knowledge-vault', 'secret.md')).toThrow(/경로 탈출/)
    // B의 절대경로를 그대로 넘기는 시도(path.resolve가 앞 인자를 버리는 특성 악용).
    expect(() => resolveVaultPath(A, path.join(getVaultRoot(B), 'secret.md'))).toThrow(/경로 탈출/)
  })

  test('접두사가 다른 계정의 접두사인 userId(예: userA / userAB)여도 서로의 하위로 해석되지 않는다', () => {
    // `startsWith` 검사를 path.sep 없이 짰다면 `users/userA` 가 `users/userAB` 의 접두사라
    // 형제 계정이 서로의 하위로 오판될 수 있는 지점 — 실제 경로가 형제인지 고정한다.
    const shortId = 'userA'
    const longId = 'userAB'
    expect(getVaultRoot(longId).startsWith(`${path.join(USERS_ROOT, shortId)}${path.sep}`)).toBe(false)
  })
})
