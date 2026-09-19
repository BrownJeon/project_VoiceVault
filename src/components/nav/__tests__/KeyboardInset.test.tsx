/** @jest-environment jsdom */
/**
 * 소프트 키보드가 입력창을 가리지 않는가 (task-039 실기기 보고).
 *
 * ## 이 테스트가 고정하는 것
 *
 * 1차 수정은 `visualViewport`로 **키보드 높이를 재서** 여백·스크롤을 정했는데 실기기에서 전혀
 * 듣지 않았다. Android 15 강제 edge-to-edge WebView는 키보드가 떠도 창이 줄지 않아
 * `visualViewport.height`가 그대로일 수 있고, 그러면 측정값이 0이라 아무 일도 일어나지 않는다.
 *
 * 그래서 이 테스트의 **중심은 "뷰포트가 전혀 변하지 않아도 동작하는가"**다. 그 경로가 깨지면
 * 실기기에서 같은 증상이 그대로 돌아온다.
 */
import { render, act } from '@testing-library/react'
import KeyboardInset from '../KeyboardInset.client'

const HEADER_H = 56
const SCROLL_Y = 100

let scrollTo: jest.Mock

/** 고정 헤더(`sticky top-0`) 대역 — 실제 레이아웃의 `<header>`와 같은 자리. */
function mountHeader() {
  const header = document.createElement('header')
  Object.defineProperty(header, 'offsetHeight', { value: HEADER_H, configurable: true })
  document.body.appendChild(header)
  return header
}

/** `topInViewport`는 화면 기준 위치 — 키보드에 가린 아래쪽일수록 큰 값이다. */
function mountField(tag: 'input' | 'textarea' | 'button' = 'input', topInViewport = 700) {
  const el = document.createElement(tag)
  el.getBoundingClientRect = () => ({ top: topInViewport, bottom: topInViewport + 40 }) as DOMRect
  document.body.appendChild(el)
  return el
}

beforeEach(() => {
  jest.useFakeTimers()
  document.body.innerHTML = ''
  document.body.style.removeProperty('padding-bottom')
  document.documentElement.style.removeProperty('--kb-inset')
  scrollTo = jest.fn()
  Object.defineProperty(window, 'scrollTo', { value: scrollTo, configurable: true, writable: true })
  Object.defineProperty(window, 'scrollY', { value: SCROLL_Y, configurable: true, writable: true })
  Object.defineProperty(window, 'innerHeight', { value: 800, configurable: true, writable: true })
  // 기본은 **미지원 환경** — 실기기(edge-to-edge WebView)가 사실상 이 조건이다.
  Object.defineProperty(window, 'visualViewport', { value: undefined, configurable: true, writable: true })
})

afterEach(() => {
  jest.useRealTimers()
})

describe('뷰포트가 전혀 변하지 않아도 동작한다 (실기기 조건)', () => {
  test('입력창에 포커스하면 헤더 바로 아래로 올린다', () => {
    mountHeader()
    render(<KeyboardInset />)
    const input = mountField('input', 700)

    act(() => void input.focus())
    act(() => void jest.runOnlyPendingTimers())

    // 700(화면 기준) + 100(스크롤) - 56(헤더) - 8(여백) = 736
    expect(scrollTo).toHaveBeenCalledWith({ top: 736, behavior: 'smooth' })
  })

  test('포커스 동안 아래 여백을 준다 — 없으면 스크롤할 공간이 없다', () => {
    render(<KeyboardInset />)
    const input = mountField()

    act(() => void input.focus())

    // 1차 수정은 이 여백을 측정값에 묶어놨고, 그 값이 0이라 스크롤이 제자리였다.
    expect(document.body.style.paddingBottom).toBe('65vh')
  })

  test('여백은 즉시, 스크롤은 키보드가 올라온 뒤', () => {
    render(<KeyboardInset />)
    const input = mountField()

    act(() => void input.focus())
    // 여백은 동기적으로 — 스크롤이 실행될 때는 이미 공간이 있어야 한다.
    expect(document.body.style.paddingBottom).toBe('65vh')
    // 스크롤은 지연된다. 포커스 즉시 스크롤하면 키보드 애니메이션 중이라 위치가 어긋난다.
    expect(scrollTo).not.toHaveBeenCalled()

    act(() => void jest.runOnlyPendingTimers())
    expect(scrollTo).toHaveBeenCalled()
  })

  test('헤더가 없으면 화면 맨 위 기준으로 잡는다', () => {
    render(<KeyboardInset />)
    const input = mountField('input', 700)

    act(() => void input.focus())
    act(() => void jest.runOnlyPendingTimers())

    expect(scrollTo).toHaveBeenCalledWith({ top: 792, behavior: 'smooth' })
  })

  test('문서 맨 위보다 더 올리지는 않는다', () => {
    mountHeader()
    // 이미 맨 위까지 스크롤된 상태에서 화면 최상단의 입력창 → 계산상 -64가 나온다.
    Object.defineProperty(window, 'scrollY', { value: 0, configurable: true, writable: true })
    render(<KeyboardInset />)
    const input = mountField('input', 0)

    act(() => void input.focus())
    act(() => void jest.runOnlyPendingTimers())

    expect(scrollTo).toHaveBeenCalledWith({ top: 0, behavior: 'smooth' })
  })

  test('textarea도 대상이다 — 부가정보·Ask 입력이 여기 해당한다', () => {
    render(<KeyboardInset />)
    const ta = mountField('textarea')

    act(() => void ta.focus())
    act(() => void jest.runOnlyPendingTimers())

    expect(scrollTo).toHaveBeenCalled()
  })

  test('입력창이 아니면 아무것도 하지 않는다', () => {
    render(<KeyboardInset />)
    const button = mountField('button')

    act(() => void button.focus())
    act(() => void jest.runOnlyPendingTimers())

    expect(scrollTo).not.toHaveBeenCalled()
    expect(document.body.style.paddingBottom).toBe('')
  })
})

describe('포커스가 풀리면 원래대로 돌린다', () => {
  test('여백을 걷어낸다 — 남으면 화면 아래가 빈 채로 보인다', () => {
    render(<KeyboardInset />)
    const input = mountField()
    act(() => void input.focus())
    expect(document.body.style.paddingBottom).toBe('65vh')

    act(() => void input.blur())

    expect(document.body.style.paddingBottom).toBe('')
  })

  test('다른 입력창으로 옮겨가는 중에는 여백을 유지한다', () => {
    render(<KeyboardInset />)
    const first = mountField()
    const second = mountField()
    act(() => void first.focus())

    // 포커스 이동: focusout(relatedTarget=second) → focusin(second)
    act(() => {
      first.dispatchEvent(new FocusEvent('focusout', { bubbles: true, relatedTarget: second }))
    })

    // 여기서 걷어내면 화면이 출렁이고, 곧바로 다시 주게 된다.
    expect(document.body.style.paddingBottom).toBe('65vh')
  })

  test('언마운트하면 여백·변수를 모두 지운다', () => {
    const { unmount } = render(<KeyboardInset />)
    const input = mountField()
    act(() => void input.focus())

    unmount()

    expect(document.body.style.paddingBottom).toBe('')
    expect(document.documentElement.style.getPropertyValue('--kb-inset')).toBe('')
  })
})

describe('visualViewport가 동작하는 환경에서는 보조로 쓴다', () => {
  type Listener = () => void

  function installViewport() {
    const listeners: Record<string, Listener[]> = { resize: [], scroll: [] }
    const vv = {
      height: 800,
      offsetTop: 0,
      addEventListener: (t: string, fn: Listener) => void listeners[t]?.push(fn),
      removeEventListener: (t: string, fn: Listener) => {
        listeners[t] = (listeners[t] ?? []).filter((f) => f !== fn)
      },
    }
    Object.defineProperty(window, 'visualViewport', { value: vv, configurable: true, writable: true })
    return {
      showKeyboard(px: number) {
        vv.height = 800 - px
        act(() => listeners.resize.forEach((f) => f()))
      },
      scrollViewport(offsetTop: number, height: number) {
        vv.offsetTop = offsetTop
        vv.height = height
        act(() => listeners.scroll.forEach((f) => f()))
      },
    }
  }

  test('키보드 높이를 알 수 있으면 --kb-inset에 담는다', () => {
    const viewport = installViewport()
    render(<KeyboardInset />)

    viewport.showKeyboard(320)

    expect(document.documentElement.style.getPropertyValue('--kb-inset')).toBe('320px')
  })

  test('확대·스크롤로 뷰포트가 밀린 것은 키보드로 치지 않는다', () => {
    const viewport = installViewport()
    render(<KeyboardInset />)

    viewport.scrollViewport(200, 600)

    expect(document.documentElement.style.getPropertyValue('--kb-inset')).toBe('0px')
  })

  test('뷰포트가 줄면 포커스된 입력창을 한 번 더 맞춘다', () => {
    const viewport = installViewport()
    mountHeader()
    render(<KeyboardInset />)
    const input = mountField('input', 700)
    act(() => void input.focus())
    act(() => void jest.runOnlyPendingTimers())
    scrollTo.mockClear()

    viewport.showKeyboard(320)
    act(() => void jest.runOnlyPendingTimers())

    expect(scrollTo).toHaveBeenCalled()
  })
})
