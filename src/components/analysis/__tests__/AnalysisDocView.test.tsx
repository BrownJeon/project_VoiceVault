/** @jest-environment jsdom */
/**
 * `AnalysisDocView` 렌더 테스트 — task-042 §4-7.
 *
 * 고정하려는 불변식은 둘이다:
 *  ① 분석 결과가 JSON 덤프가 아니라 **문서 구조**(heading·목록·라벨)로 그려진다.
 *  ② 값 안의 마크업·마크다운이 **해석되지 않는다**. 분석 결과는 LLM 산출물이고 그 뿌리가
 *    사용자 전사라(`share/htmlSanitize.ts` 헤더의 위험 모델) 값에 `<img onerror=…>`가
 *    실릴 수 있다. 이 컴포넌트에는 HTML 싱크가 없어야 하고, 그 성질을 DOM 으로 직접 본다.
 */
import { render } from '@testing-library/react'
import '@testing-library/jest-dom'
import AnalysisDocView from '../AnalysisDocView'
import {
  FIX_MEETING,
  FIX_LECTURE,
  FIX_EDGE_EMPTY,
  FIX_EDGE_MARKUP,
} from '@/lib/export/__tests__/analysisDocFixtures'

describe('문서 구조 렌더', () => {
  test('회의록: 키는 heading/라벨로, string 배열은 <li> 로 그려진다', () => {
    const { container } = render(<AnalysisDocView value={FIX_MEETING} />)

    const headings = Array.from(container.querySelectorAll('h4')).map((h) => h.textContent)
    expect(headings).toEqual(expect.arrayContaining(['Participants', 'Agenda', 'Action Items']))

    const items = Array.from(container.querySelectorAll('li')).map((li) => li.textContent)
    expect(items).toEqual(expect.arrayContaining(['김팀장', '박대리', '결제 모듈 진행 상황']))

    // 스칼라 필드는 "라벨: 값" 문단이다.
    expect(container.textContent).toContain('Summary')
    expect(container.textContent).toContain('Task')
    expect(container.textContent).toContain('로그인 오류 3건 수정')

    // JSON 덤프의 흔적(중괄호·따옴표 키)이 남아 있으면 안 된다.
    expect(container.querySelector('pre')).toBeNull()
    expect(container.textContent).not.toContain('"summary"')
  })

  test('DocNode 레벨이 h4→h5→h6 로 내려간다(강의노트: 깊이 4)', () => {
    const { container } = render(<AnalysisDocView value={FIX_LECTURE} />)
    expect(container.querySelectorAll('h4').length).toBeGreaterThan(0)
    // h1~h3 는 쓰지 않는다 — 페이지 개요(section h2 → 분석 이력 h3)를 이어받는 자리다.
    expect(container.querySelectorAll('h1,h2,h3').length).toBe(0)
  })

  test('빈 배열·null 은 "(없음)" 으로 그려진다(마크다운 표기 _(없음)_ 가 새지 않는다)', () => {
    const { container } = render(<AnalysisDocView value={FIX_EDGE_EMPTY} />)
    expect(container.textContent).toContain('(없음)')
    expect(container.textContent).not.toContain('_(없음)_')
    expect(container.textContent).toContain('예')
    expect(container.textContent).toContain('아니오')
  })
})

describe('마크업·마크다운이 해석되지 않는다', () => {
  test('값의 <img src=x onerror=…> 는 요소가 아니라 텍스트로 남는다', () => {
    const { container } = render(<AnalysisDocView value={FIX_EDGE_MARKUP} />)
    expect(container.querySelector('img')).toBeNull()
    expect(container.querySelector('script')).toBeNull()
    expect(container.textContent).toContain('<img src=x onerror="alert(1)">')
  })

  test('값의 **굵게**·# 제목·[링크](javascript:…) 는 리터럴로 남는다', () => {
    const { container } = render(<AnalysisDocView value={FIX_EDGE_MARKUP} />)
    expect(container.textContent).toContain('**굵게**')
    expect(container.textContent).toContain('# 제목처럼 보이는 값')
    expect(container.textContent).toContain('[링크](javascript:alert(1))')
    // 값에서 만들어진 링크가 있으면 스킴 검사가 필요해진다 — 애초에 만들지 않는다.
    expect(container.querySelector('a')).toBeNull()
    expect(container.querySelector('strong')).toBeNull()
  })

  test('키 자체가 마크업이어도 텍스트다(사용자 정의 템플릿은 키를 LLM 이 정한다)', () => {
    const { container } = render(<AnalysisDocView value={{ '<b>key</b>': ['<i>v</i>'] }} />)
    expect(container.querySelector('b')).toBeNull()
    expect(container.querySelector('i')).toBeNull()
    expect(container.textContent).toContain('<b>key</b>')
    expect(container.textContent).toContain('<i>v</i>')
  })
})

describe('방어적 입력', () => {
  test('null·빈 객체·최상위 스칼라도 예외 없이 렌더된다', () => {
    expect(render(<AnalysisDocView value={null} />).container.textContent).toContain('(없음)')
    expect(render(<AnalysisDocView value={{}} />).container.textContent).toContain('(없음)')
    expect(render(<AnalysisDocView value={'한 줄'} />).container.textContent).toContain('한 줄')
  })
})
