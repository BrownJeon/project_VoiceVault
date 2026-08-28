/** @jest-environment jsdom */
/**
 * task-023 항목 B — 렌더 스모크 테스트
 */
import '@testing-library/jest-dom'

import AdminKeysPage from '../page'

describe('AdminKeysPage', () => {
  test('모듈이 정상 import된다', () => {
    expect(AdminKeysPage).toBeDefined()
  })
})
