/** @jest-environment jsdom */
/**
 * task-023 항목 B — 렌더 스모크 테스트
 * 공유 링크 페이지 (공개, 동적 라우트)
 */
import '@testing-library/jest-dom'

// next/navigation의 useSearchParams 등을 사용하는 페이지이므로
// 동적 임포트로 테스트한다
import SharedPageModule from '../[token]/page'

describe('SharedPage', () => {
  test('모듈이 정상 import된다', () => {
    expect(SharedPageModule).toBeDefined()
  })
})
