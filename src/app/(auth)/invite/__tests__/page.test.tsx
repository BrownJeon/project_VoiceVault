/** @jest-environment jsdom */
/**
 * task-023 항목 B — 렌더 스모크 테스트
 * 초대코드 검증 페이지 (공개)
 */
import '@testing-library/jest-dom'

import InvitePage from '../page'

describe('InvitePage', () => {
  test('모듈이 정상 import된다', () => {
    expect(InvitePage).toBeDefined()
  })
})
