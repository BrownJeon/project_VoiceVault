/** @jest-environment jsdom */
/**
 * task-023 항목 B — 렌더 스모크 테스트
 *
 * knowledge/page.tsx는 task-022에서 타입 실수로 JSX가 깨졌는데,
 * 이 페이지에 전용 테스트가 없어 jest에서 못 잡았다.
 * Import 단계에서 JSX 파괴를 방지한다.
 */
import '@testing-library/jest-dom'

import KnowledgePage from '../page'

describe('KnowledgePage', () => {
  test('모듈이 정상 import된다', () => {
    expect(KnowledgePage).toBeDefined()
  })
})
