'use client'

/**
 * 소프트 키보드가 입력창을 가리지 않게 한다 (task-039 실기기 보고).
 *
 * ## 증상
 *
 * 안드로이드 앱(Capacitor WebView)에서 업로드 화면의 「제목」을 누르면 키보드가 올라오며
 * 입력창을 덮어, 무엇을 치는지 보이지 않는다.
 *
 * ## 1차 시도가 왜 부족했나 — 이 파일의 설계 근거
 *
 * 처음에는 `visualViewport`로 **키보드가 가린 높이를 재서** 그만큼 아래 여백을 주고 스크롤했다.
 * 실기기에서 전혀 듣지 않았다. 이 앱은 `adjustMarginsForEdgeToEdge: 'auto'` + targetSdk 35라
 * **Android 15 강제 edge-to-edge** 아래에 있고, 그 환경의 WebView는 키보드가 떠도 창이 줄지
 * 않는다 — 즉 `visualViewport.height`가 **그대로일 수 있다**. 그러면 측정값이 0이라 여백도
 * 스크롤도 일어나지 않는다.
 *
 * 그래서 **키보드 높이를 몰라도 성립하는 방식**으로 바꿨다:
 *
 *  1. 입력창에 포커스가 가면 그 입력창을 **고정 헤더 바로 아래**로 스크롤한다. 키보드는 화면
 *     아래쪽을 차지하므로, 맨 위로 올려두면 높이를 몰라도 가려지지 않는다.
 *  2. 포커스 동안 `body`에 **넉넉한 아래 여백**을 준다. 이게 없으면 화면이 짧을 때 스크롤할
 *     공간 자체가 없어서, 스크롤 명령을 내려도 입력창이 제자리에 남는다(1차 시도가 실패한
 *     두 번째 이유이기도 하다 — 여백을 측정값에 묶어놨는데 그 값이 0이었다).
 *
 * `visualViewport` 측정은 **보조로만** 남긴다. 값이 제대로 오는 환경(모바일 브라우저 등)에서는
 * 정확한 높이만큼만 여백을 주는 편이 낫지만, 와도 그만 안 와도 그만인 자리로 내렸다.
 *
 * ## 왜 네이티브가 아니라 웹에서 고치는가
 *
 * 앱은 껍데기이고 내용은 운영 웹을 그대로 로드한다(`capacitor.config.ts` 상단). 네이티브를
 * 건드리면 **APK 재빌드·사이드로드**가 필요하지만 웹은 배포만으로 반영된다.
 */
import { useEffect } from 'react'

/** 키보드가 올라오는 애니메이션이 끝난 뒤 스크롤해야 위치가 맞는다. */
const SETTLE_MS = 150

/** 입력창과 고정 헤더 사이 여백. */
const GAP_PX = 8

/**
 * 포커스 중 `body`에 주는 아래 여백.
 *
 * 키보드 높이를 알 수 없으므로 **넉넉히** 잡는다 — 화면 절반보다 큰 키보드는 드물다. 부족하면
 * 스크롤이 도중에 멈춰 입력창이 다시 가려지는데, 남는 것은 빈 공간이 잠깐 보일 뿐이라
 * 실패 방향이 한쪽으로만 기울도록 큰 값을 고른다.
 */
const FOCUS_PAD = '65vh'

const FIELD_SELECTOR = 'input, textarea, select, [contenteditable="true"]'

function isField(el: EventTarget | null): el is HTMLElement {
  return el instanceof HTMLElement && el.matches(FIELD_SELECTOR)
}

export default function KeyboardInset() {
  useEffect(() => {
    const root = document.documentElement
    const body = document.body
    let settleTimer: number | undefined

    /** 고정 헤더(`sticky top-0`)에 가리지 않도록 그 높이만큼 내려 잡는다. */
    function headerOffset(): number {
      const header = document.querySelector('header')
      return header instanceof HTMLElement ? header.offsetHeight : 0
    }

    /**
     * 포커스된 입력창을 **헤더 바로 아래**로 올린다.
     *
     * `scrollIntoView`를 쓰지 않는 이유: 그쪽은 "보이면 됐다"고 판단하는데, 키보드에 가린
     * 영역도 브라우저 입장에서는 보이는 영역이다(창이 줄지 않았으므로). 그래서 입력창이
     * 키보드 뒤에 걸친 채로 "완료"가 된다. 목표 위치를 직접 계산하면 그 판단에 기대지 않는다.
     */
    function revealFocusedField() {
      const el = document.activeElement
      if (!isField(el)) return
      const top = el.getBoundingClientRect().top + window.scrollY - headerOffset() - GAP_PX
      window.scrollTo({ top: Math.max(0, top), behavior: 'smooth' })
    }

    function schedule() {
      window.clearTimeout(settleTimer)
      settleTimer = window.setTimeout(revealFocusedField, SETTLE_MS)
    }

    function onFocusIn(e: FocusEvent) {
      if (!isField(e.target)) return
      // 여백을 **먼저** 준다 — 스크롤할 공간이 생긴 뒤에 스크롤해야 목표 위치까지 간다.
      body.style.paddingBottom = FOCUS_PAD
      schedule()
    }

    function onFocusOut(e: FocusEvent) {
      if (!isField(e.target)) return
      // 다른 입력창으로 옮겨가는 중이면 여백을 유지한다(그쪽 focusin이 곧 온다).
      if (isField(e.relatedTarget)) return
      body.style.removeProperty('padding-bottom')
    }

    /** 보조 경로 — 뷰포트가 실제로 줄어드는 환경(모바일 브라우저 등)에서만 값이 들어온다. */
    const vv = window.visualViewport
    function applyInset() {
      if (!vv) return
      const inset = Math.max(0, window.innerHeight - vv.height - vv.offsetTop)
      root.style.setProperty('--kb-inset', inset > 1 ? `${Math.round(inset)}px` : '0px')
    }
    function onViewportChange() {
      applyInset()
      // 뷰포트가 줄었다 = 키보드가 떴다는 확실한 신호. 이때 한 번 더 맞춘다.
      if (isField(document.activeElement)) schedule()
    }

    document.addEventListener('focusin', onFocusIn)
    document.addEventListener('focusout', onFocusOut)
    vv?.addEventListener('resize', onViewportChange)
    vv?.addEventListener('scroll', applyInset)
    applyInset()

    return () => {
      window.clearTimeout(settleTimer)
      document.removeEventListener('focusin', onFocusIn)
      document.removeEventListener('focusout', onFocusOut)
      vv?.removeEventListener('resize', onViewportChange)
      vv?.removeEventListener('scroll', applyInset)
      body.style.removeProperty('padding-bottom')
      root.style.removeProperty('--kb-inset')
    }
  }, [])

  return null
}
