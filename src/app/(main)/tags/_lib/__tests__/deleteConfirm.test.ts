/**
 * task-015 IMP-005 — 태그 삭제 확인 문구. 공통 검증 요구("삭제는 확인 다이얼로그 필수,
 * 되돌릴 수 없음 명시")와 파급 범위 안내(RecordingTag/KnowledgeSourceTag Cascade)를 고정한다.
 */
import { buildTagDeleteConfirmMessage } from '../deleteConfirm'

describe('buildTagDeleteConfirmMessage', () => {
  test('부착 건수가 있으면 녹음·지식소스 건수와 본체는 남는다는 사실을 알린다', () => {
    const msg = buildTagDeleteConfirmMessage('회의', { recordings: 3, knowledgeSources: 1 })

    expect(msg).toContain('"회의" 태그를 삭제합니다.')
    expect(msg).toContain('녹음 3개·지식소스 1개에서 이 태그가 함께 제거됩니다')
    expect(msg).toContain('녹음·지식소스 자체는 삭제되지 않습니다')
    expect(msg).toContain('되돌릴 수 없습니다')
  })

  test('아무 데도 부착되지 않은 태그는 그 사실을 알린다', () => {
    const msg = buildTagDeleteConfirmMessage('미사용', { recordings: 0, knowledgeSources: 0 })

    expect(msg).toContain('아직 아무 데도 부착되지 않은 태그입니다.')
    expect(msg).not.toContain('녹음 0개')
    expect(msg).toContain('되돌릴 수 없습니다')
  })

  test('스마트 컬렉션 조건이 매칭 0건이 된다는 안내를 항상 포함한다(FK가 아니라 JSON 참조)', () => {
    const msg = buildTagDeleteConfirmMessage('기획', { recordings: 1, knowledgeSources: 0 })

    expect(msg).toContain('스마트 컬렉션')
    expect(msg).toContain('매칭 0건')
  })
})
