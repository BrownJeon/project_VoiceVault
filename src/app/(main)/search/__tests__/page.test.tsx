/** @jest-environment jsdom */
/**
 * task-023 항목 B — 렌더 스모크 테스트
 */
import '@testing-library/jest-dom'

import SearchPage from '../page'

describe('SearchPage', () => {
  test('모듈이 정상 import된다', () => {
    expect(SearchPage).toBeDefined()
  })
})
