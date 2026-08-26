/**
 * `resolveVaultPath` 단위 테스트 — 경로 탈출 방지 2차 방어선(developer.md "경로 탈출
 * 방지가 최우선", task-005 "Reviewer 중점 감사 항목으로 미리 명시"). `slugFile`(1차
 * 방어)을 거치지 않은 원시 문자열을 일부러 전달해, 상위 계층 실수가 있어도 이 함수
 * 하나만으로 vault 바깥 쓰기를 막을 수 있는지 독립적으로 검증한다.
 */
import path from 'node:path'
import { resolveVaultPath, VAULT_ROOT } from '../paths'

describe('resolveVaultPath — 정상 경로', () => {
  test('vault 루트 하위 단일 세그먼트는 그대로 resolve된다', () => {
    expect(resolveVaultPath('_Inbox', 'note.md')).toBe(path.join(VAULT_ROOT, '_Inbox', 'note.md'))
  })

  test('세그먼트 없이 호출하면 vault 루트 자체를 반환한다', () => {
    expect(resolveVaultPath()).toBe(VAULT_ROOT)
  })

  test('중첩 폴더 경로도 정상 resolve된다', () => {
    expect(resolveVaultPath('_MOC', '제품 회의.md')).toBe(path.join(VAULT_ROOT, '_MOC', '제품 회의.md'))
  })
})

describe('resolveVaultPath — 경로 탈출 차단(2차 방어선, slugFile을 거치지 않은 원시 입력 가정)', () => {
  test('상대경로 상승 세그먼트("..")로 vault 밖을 가리키면 예외를 던진다', () => {
    expect(() => resolveVaultPath('..', '..', '..', 'etc', 'passwd')).toThrow(/경로 탈출/)
  })

  test('단일 세그먼트에 포함된 "../../" 상승 시도도 차단한다', () => {
    expect(() => resolveVaultPath('../../etc/passwd')).toThrow(/경로 탈출/)
  })

  test('절대경로를 세그먼트로 넘겨도(예: "/etc/passwd") vault 밖이면 차단한다', () => {
    expect(() => resolveVaultPath('/etc/passwd')).toThrow(/경로 탈출/)
  })

  test('vault 루트와 접두사만 같은 형제 디렉터리(예: knowledge-vault-evil)는 통과시키지 않는다', () => {
    // "루트 문자열 startsWith" 만으로 검사하면 `${VAULT_ROOT}-evil/x`도 통과해버리는
    // 흔한 버그 패턴이 된다 — path.sep 접미 비교로 이를 막았는지 확인한다.
    expect(() => resolveVaultPath('..', `${path.basename(VAULT_ROOT)}-evil`, 'x.md')).toThrow(/경로 탈출/)
  })
})
