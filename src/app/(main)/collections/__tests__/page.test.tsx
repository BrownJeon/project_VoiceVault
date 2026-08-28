/** @jest-environment jsdom */
/**
 * task-023 항목 B — 렌더 스모크 테스트
 *
 * 이번 라운드가 색상 토큰을 38개 파일에 적용했는데, 일부 페이지가
 * jest 커버리지 밖이어서 JSX 파괴를 못 잡았다.
 * 따라서 최소한의 테스트로 import 단계에서 JSX 구조 파괴를 방지한다.
 */
import '@testing-library/jest-dom'

// Import 테스트 — JSX 파괴나 구문 오류가 있으면 import에서 즉시 실패한다
import CollectionsPage from '../page'

describe('CollectionsPage', () => {
  test('모듈이 정상 import된다', () => {
    expect(CollectionsPage).toBeDefined()
  })
})
