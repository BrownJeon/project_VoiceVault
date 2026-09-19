'use client'

/**
 * 소프트 키보드가 입력창을 가리지 않게 한다 (task-039 실기기 보고).
 *
 * ## 증상
 *
 * 안드로이드 앱(Capacitor WebView)에서 업로드 화면의 「제목」을 누르면 키보드가 올라오면서
 * 입력창을 덮어, 무엇을 치고 있는지 보이지 않는다.
 *
 * ## 왜 네이티브 설정만으로는 안 되는가
 *
 * `AndroidManifest.xml`에는 이미 `windowSoftInputMode="adjustResize"`가 있다. 그런데 이 앱은
 * `capacitor.config.ts`에서 `adjustMarginsForEdgeToEdge: 'auto'`를 쓰고 targetSdk가 35라
 * **Android 15의 강제 edge-to-edge** 아래에 있다. 그 환경에서 `adjustResize`는 창을 줄여주지
 * 않는다(시스템이 IME를 inset으로만 알려준다) — 그래서 WebView는 키보드가 떠도 **자기 높이가
 * 그대로라고 믿고**, 브라우저가 알아서 해주는 "포커스된 입력창 보이게 스크롤"도 일어나지 않는다.
 *
 * ## 웹에서 고치는 이유
 *
 * 이 앱은 껍데기이고 내용은 운영 웹을 그대로 로드한다(`capacitor.config.ts` 상단). 네이티브를
 * 건드리면 **APK를 다시 만들어 사이드로드**해야 하지만, 웹에서 고치면 배포만으로 즉시 반영된다.
 * 그리고 `visualViewport`는 브라우저 표준이라 모바일 웹으로 접속한 사용자에게도 똑같이 듣는다.
 *
 * ## 무엇을 하는가
 *
 * 1. `visualViewport`로 **키보드가 가린 높이**를 재서 `--kb-inset`에 넣는다.
 *    `globals.css`가 이 값을 `body`의 `padding-bottom`과 `scroll-padding-bottom`으로 쓴다.
 *    패딩이 필요한 이유는 — 화면이 짧으면 스크롤할 여백 자체가 없어서, 스크롤 명령을 내려도
 *    입력창이 키보드 위로 올라오지 못하기 때문이다.
 * 2. 키보드가 실제로 올라온 뒤(= 뷰포트가 줄어든 뒤) 포커스된 입력창을 화면 안으로 스크롤한다.
 *    `focusin` 시점에는 아직 뷰포트가 그대로라 그때 스크롤하면 위치가 어긋난다 — 그래서
 *    `resize`를 신호로 삼는다.
 */
import { useEffect } from 'react'

/** 키보드 애니메이션이 끝나고 뷰포트 값이 안정된 뒤 스크롤하기 위한 대기. 너무 짧으면 중간
 *  높이를 기준으로 스크롤해 어긋나고, 너무 길면 사용자가 빈 화면을 보는 시간이 늘어난다. */
const SETTLE_MS = 120

const FIELD_SELECTOR = 'input, textarea, select, [contenteditable="true"]'

export default function KeyboardInset() {
  useEffect(() => {
    const vv = window.visualViewport
    // 데스크톱 사파리 구버전 등 미지원 환경 — 키보드가 없으므로 아무것도 하지 않는다.
    if (!vv) return

    const root = document.documentElement
    let settleTimer: number | undefined

    /**
     * 키보드가 가린 높이.
     *
     * `innerHeight`(레이아웃 뷰포트)에서 시각 뷰포트의 높이와 그 상단 오프셋을 뺀다.
     * `offsetTop`을 함께 빼지 않으면 사용자가 페이지를 확대·스크롤했을 때 키보드가 없는데도
     * 양수가 나와 화면 아래가 빈 채로 남는다.
     */
    function applyInset() {
      const inset = Math.max(0, window.innerHeight - vv!.height - vv!.offsetTop)
      // 1px 미만은 반올림 오차라 0으로 본다 — 안 그러면 키보드가 없는데 패딩이 깜빡인다.
      root.style.setProperty('--kb-inset', inset > 1 ? `${Math.round(inset)}px` : '0px')
    }

    function scrollFocusedIntoView() {
      const el = document.activeElement
      if (!(el instanceof HTMLElement) || !el.matches(FIELD_SELECTOR)) return
      // `block: 'center'`가 `'nearest'`보다 안전하다 — 키보드 높이를 조금 잘못 재도 입력창이
      // 화면 가운데라 가려지지 않는다.
      el.scrollIntoView({ block: 'center', behavior: 'smooth' })
    }

    function onViewportChange() {
      applyInset()
      window.clearTimeout(settleTimer)
      settleTimer = window.setTimeout(scrollFocusedIntoView, SETTLE_MS)
    }

    /** 이미 키보드가 떠 있는 상태에서 다른 입력창으로 옮겨가면 `resize`가 오지 않는다. */
    function onFocusIn(e: FocusEvent) {
      const target = e.target
      if (!(target instanceof HTMLElement) || !target.matches(FIELD_SELECTOR)) return
      window.clearTimeout(settleTimer)
      settleTimer = window.setTimeout(scrollFocusedIntoView, SETTLE_MS)
    }

    vv.addEventListener('resize', onViewportChange)
    vv.addEventListener('scroll', applyInset)
    document.addEventListener('focusin', onFocusIn)
    applyInset()

    return () => {
      window.clearTimeout(settleTimer)
      vv.removeEventListener('resize', onViewportChange)
      vv.removeEventListener('scroll', applyInset)
      document.removeEventListener('focusin', onFocusIn)
      // 언마운트 후에도 남으면 키보드 없는 화면에 빈 공간이 생긴다.
      root.style.removeProperty('--kb-inset')
    }
  }, [])

  return null
}
