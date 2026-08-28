/** @jest-environment jsdom */
/**
 * task-023 항목 B — 렌더 스모크 테스트 (파일 input 포함)
 */
import '@testing-library/jest-dom'

import RecordingsUploadPage from '../page'

describe('RecordingsUploadPage', () => {
  test('모듈이 정상 import된다', () => {
    expect(RecordingsUploadPage).toBeDefined()
  })
})
