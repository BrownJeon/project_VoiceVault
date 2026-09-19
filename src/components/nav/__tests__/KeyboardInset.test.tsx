/** @jest-environment jsdom */
/**
 * 소프트 키보드가 입력창을 가리지 않는가 (task-039 실기기 보고).
 *
 * jsdom에는 `visualViewport`도 소프트 키보드도 없으므로 **가짜 뷰포트를 주입해** 키보드가
 * 올라온 상황을 재현한다. 검증 대상은 두 가지다.
 *
 *  ① `--kb-inset`이 키보드가 가린 높이로 채워지는가 — 이 값이 `globals.css`에서 `body`의
 *    `padding-bottom`과 `html`의 `scroll-padding-bottom`이 된다. 0이면 화면이 짧을 때
 *    스크롤할 여백이 없어 입력창이 키보드 위로 올라가지 못한다.
 *  ② 키보드가 **실제로 올라온 뒤에** 포커스된 입력창을 스크롤해 보여주는가 — `focusin`
 *    시점에는 뷰포트가 아직 줄지 않아 그때 스크롤하면 위치가 어긋난다.
 */
import { render, act } from '@testing-library/react'
import KeyboardInset from '../KeyboardInset.client'

const LAYOUT_HEIGHT = 800

type Listener = () => void

/** `window.visualViewport` 대역. `resize`/`scroll`을 우리가 직접 쏜다. */
function installViewport() {
  const listeners: Record<string, Listener[]> = { resize: [], scroll: [] }
  const vv = {
    height: LAYOUT_HEIGHT,
    offsetTop: 0,
    addEventListener: (t: string, fn: Listener) => void listeners[t]?.push(fn),
    removeEventListener: (t: string, fn: Listener) => {
      listeners[t] = (listeners[t] ?? []).filter((f) => f !== fn)
    },
  }
  Object.defineProperty(window, 'visualViewport', { value: vv, configurable: true, writable: true })
  Object.defineProperty(window, 'innerHeight', { value: LAYOUT_HEIGHT, configurable: true, writable: true })

  return {
    /** 키보드가 `px`만큼 올라온 상태로 만든다. */
    showKeyboard(px: number) {
      vv.height = LAYOUT_HEIGHT - px
      act(() => listeners.resize.forEach((f) => f()))
    },
    hideKeyboard() {
      vv.height = LAYOUT_HEIGHT
      act(() => listeners.resize.forEach((f) => f()))
    },
    /** 확대/스크롤로 시각 뷰포트가 밀린 상태 — 키보드는 없다. */
    scrollViewport(offsetTop: number, height: number) {
      vv.offsetTop = offsetTop
      vv.height = height
      act(() => listeners.scroll.forEach((f) => f()))
    },
    listenerCount: () => listeners.resize.length + listeners.scroll.length,
  }
}

function kbInset() {
  return document.documentElement.style.getPropertyValue('--kb-inset')
}

let viewport: ReturnType<typeof installViewport>

beforeEach(() => {
  jest.useFakeTimers()
  document.documentElement.style.removeProperty('--kb-inset')
  viewport = installViewport()
})

afterEach(() => {
  jest.useRealTimers()
})

describe('--kb-inset — 키보드가 가린 높이', () => {
  test('키보드가 올라오면 그 높이가 들어간다', () => {
    render(<KeyboardInset />)
    expect(kbInset()).toBe('0px')

    viewport.showKeyboard(320)

    expect(kbInset()).toBe('320px')
  })

  test('키보드가 내려가면 0으로 돌아간다', () => {
    render(<KeyboardInset />)
    viewport.showKeyboard(320)

    viewport.hideKeyboard()

    expect(kbInset()).toBe('0px')
  })

  test('확대·스크롤로 뷰포트가 밀린 것은 키보드로 치지 않는다', () => {
    render(<KeyboardInset />)

    // offsetTop을 빼지 않으면 여기서 200px이 나와, 키보드가 없는데 화면 아래가 빈다.
    viewport.scrollViewport(200, LAYOUT_HEIGHT - 200)

    expect(kbInset()).toBe('0px')
  })

  test('언마운트하면 값을 지운다 — 남으면 키보드 없는 화면에 빈 공간이 생긴다', () => {
    const { unmount } = render(<KeyboardInset />)
    viewport.showKeyboard(320)
    expect(kbInset()).toBe('320px')

    unmount()

    expect(kbInset()).toBe('')
    expect(viewport.listenerCount()).toBe(0)
  })
})

describe('포커스된 입력창을 화면 안으로 스크롤한다', () => {
  function mountInput() {
    const input = document.createElement('input')
    input.scrollIntoView = jest.fn()
    document.body.appendChild(input)
    return input
  }

  test('키보드가 올라온 뒤 스크롤한다', () => {
    render(<KeyboardInset />)
    const input = mountInput()
    input.focus()

    viewport.showKeyboard(320)
    act(() => void jest.runOnlyPendingTimers())

    expect(input.scrollIntoView).toHaveBeenCalledWith({ block: 'center', behavior: 'smooth' })
  })

  test('뷰포트가 줄기 전(=키보드가 뜨기 전)에는 스크롤하지 않는다', () => {
    render(<KeyboardInset />)
    const input = mountInput()

    // focusin만 발생한 순간. 여기서 스크롤하면 아직 원래 높이라 위치가 어긋난다.
    input.focus()

    expect(input.scrollIntoView).not.toHaveBeenCalled()
  })

  test('키보드가 이미 떠 있을 때 다른 입력창으로 옮기면 그 입력창을 보여준다', () => {
    render(<KeyboardInset />)
    const first = mountInput()
    first.focus()
    viewport.showKeyboard(320)
    act(() => void jest.runOnlyPendingTimers())

    // 이 전환에는 resize가 오지 않는다 — focusin이 유일한 신호다.
    const second = mountInput()
    second.focus()
    act(() => void jest.runOnlyPendingTimers())

    expect(second.scrollIntoView).toHaveBeenCalledWith({ block: 'center', behavior: 'smooth' })
  })

  test('입력창이 아닌 곳에 포커스가 가면 스크롤하지 않는다', () => {
    render(<KeyboardInset />)
    const button = document.createElement('button')
    button.scrollIntoView = jest.fn()
    document.body.appendChild(button)

    button.focus()
    act(() => void jest.runOnlyPendingTimers())

    expect(button.scrollIntoView).not.toHaveBeenCalled()
  })

  test('textarea도 대상이다 — 부가정보·Ask 입력이 여기 해당한다', () => {
    render(<KeyboardInset />)
    const ta = document.createElement('textarea')
    ta.scrollIntoView = jest.fn()
    document.body.appendChild(ta)
    ta.focus()

    viewport.showKeyboard(320)
    act(() => void jest.runOnlyPendingTimers())

    expect(ta.scrollIntoView).toHaveBeenCalled()
  })
})

describe('visualViewport 미지원 환경', () => {
  test('아무것도 하지 않고 깨지지도 않는다', () => {
    Object.defineProperty(window, 'visualViewport', { value: undefined, configurable: true, writable: true })

    expect(() => render(<KeyboardInset />)).not.toThrow()
    expect(kbInset()).toBe('')
  })
})
