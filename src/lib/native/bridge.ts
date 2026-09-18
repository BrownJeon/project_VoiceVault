/**
 * Capacitor 런타임 브리지 — **네이티브 기능을 만지는 유일한 경로**(task-039 §8-2-3).
 *
 * ── `@capacitor/*`·`@capgo/*`를 import 하지 않는다 ────────────────────────────
 * 패키지는 설치돼 있지만 여기서는 **런타임이 WebView에 주입하는 `window.Capacitor` 전역만**
 * 본다. 이유가 둘이다.
 *   ① 이 앱은 `server.url`로 **운영 웹을 그대로 로드**한다 — 같은 번들이 폰과 PC 브라우저에
 *      함께 나간다. 네이티브 전용 모듈을 import하면 웹 사용자도 그 코드를 받는다.
 *   ② 플러그인이 빠진 APK에서도 화면이 죽지 않아야 한다. 전역을 보면 "없으면 없는 대로"가
 *      자연스럽고, import하면 모듈 최상위에서 터진다.
 *
 * import 없이 동작하는 근거: Capacitor 7 `JSExport.getPluginJS()`가 네이티브에 등록된
 * **모든** 플러그인에 대해 `window.Capacitor.Plugins['<id>']` 객체와 메서드·`addListener`를
 * WebView에 주입한다. 서드파티 플러그인도 예외가 아니다.
 *
 * 그래서 **모든 함수가 "브리지가 없으면 조용히 아무 일도 안 한다"(또는 null)**를 지킨다.
 * 이 파일을 지나는 순간 호출부는 네이티브 존재 여부를 더 신경 쓰지 않아도 된다.
 */

interface BrowserPlugin {
  open?: (options: { url: string }) => Promise<void>
  close?: () => Promise<void>
}

interface AppPlugin {
  /** 앱이 떠 있는 동안 도착한 딥링크. */
  addListener?: (
    event: 'appUrlOpen',
    handler: (data: { url: string }) => void,
  ) => Promise<{ remove: () => Promise<void> }> | { remove: () => void }
  /** **앱이 꺼져 있다가 딥링크로 깨어난 경우** 그 주소. 리스너보다 먼저 일어난다. */
  getLaunchUrl?: () => Promise<{ url: string } | null | undefined>
}

/** `@capgo/capacitor-audio-recorder@7.1.10` — Android 등록명 `CapacitorAudioRecorder`. */
export type RecorderPermission = 'prompt' | 'prompt-with-rationale' | 'granted' | 'denied'
export type RecorderStatus = 'INACTIVE' | 'RECORDING' | 'PAUSED'

export interface RecorderPlugin {
  startRecording?: (options?: { bitRate?: number; sampleRate?: number }) => Promise<void>
  pauseRecording?: () => Promise<void>
  resumeRecording?: () => Promise<void>
  /** Android는 `uri`(file://…m4a)와 `duration`(ms)을 준다. base64는 없다. */
  stopRecording?: () => Promise<{ uri?: string; duration?: number }>
  cancelRecording?: () => Promise<void>
  getRecordingStatus?: () => Promise<{ status?: RecorderStatus }>
  checkPermissions?: () => Promise<{ recordAudio?: RecorderPermission }>
  requestPermissions?: () => Promise<{ recordAudio?: RecorderPermission }>
}

/** `@capacitor-community/keep-awake@7.1.0` — Android 등록명 `KeepAwake`. */
export interface KeepAwakePlugin {
  keepAwake?: () => Promise<void>
  allowSleep?: () => Promise<void>
}

interface CapacitorBridge {
  isNativePlatform?: () => boolean
  /** `file://…` 를 WebView가 읽을 수 있는 동일 출처 `_capacitor_file_` 주소로 바꾼다. */
  convertFileSrc?: (url: string) => string
  Plugins?: {
    Browser?: BrowserPlugin
    App?: AppPlugin
    CapacitorAudioRecorder?: RecorderPlugin
    KeepAwake?: KeepAwakePlugin
  }
}

export function getBridge(): CapacitorBridge | null {
  if (typeof window === 'undefined') return null
  return (window as unknown as { Capacitor?: CapacitorBridge }).Capacitor ?? null
}

/**
 * 네이티브(APK) 안에서 돌고 있는가.
 *
 * ⚠️ 렌더 중에 직접 부르지 말 것 — SSR에는 `window`가 없어 서버/클라이언트 결과가 달라진다
 * (hydration mismatch). `useEffect` 안에서 평가해 상태로 올린다.
 */
export function isNativeApp(): boolean {
  return getBridge()?.isNativePlatform?.() === true
}

/** Custom Tabs로 연다. 플러그인이 없으면 `false` — 호출부가 일반 네비게이션으로 폴백한다. */
export async function openExternal(url: string): Promise<boolean> {
  const open = getBridge()?.Plugins?.Browser?.open
  if (typeof open !== 'function') return false
  try {
    await open({ url })
    return true
  } catch {
    return false
  }
}

/** 로그인이 끝나면 위에 떠 있는 Custom Tab을 닫는다. 실패해도 무시한다(부가 동작). */
export async function closeExternal(): Promise<void> {
  const close = getBridge()?.Plugins?.Browser?.close
  if (typeof close !== 'function') return
  try {
    await close()
  } catch {
    // 이미 닫혔거나 플러그인이 없다 — 사용자가 할 일이 없으므로 조용히 넘어간다.
  }
}

/**
 * 딥링크에서 **로그인 코드**를 꺼낸다. `voicevault://auth/callback?code=<64자 hex>`.
 *
 * `new URL('voicevault://auth/callback')`에서 `auth`는 **host**로 파싱되고 pathname은
 * `/callback`이 된다(커스텀 스킴은 WHATWG 특수 스킴이 아니라서다) — 그래서 둘 다 본다.
 *
 * 형식을 여기서 한 번 거른다: 서버(`consumeAppAuthCode`)가 최종 판정을 하지만, 엉뚱한
 * 주소로 `/api/auth/app-exchange`에 다녀오면 **로그인 화면이 오류 배너와 함께 다시 뜨는**
 * 혼란스러운 왕복이 생긴다. 코드가 아닌 딥링크(앞으로 생길 공유·알림 등)는 그냥 무시한다.
 */
export function authCodeFromDeepLink(rawUrl: string): string | null {
  let url: URL
  try {
    url = new URL(rawUrl)
  } catch {
    return null
  }
  const isAuthCallback = url.host === 'auth' || url.pathname.includes('auth/callback')
  if (!isAuthCallback) return null
  const code = url.searchParams.get('code')
  if (code === null || !/^[0-9a-f]{64}$/i.test(code)) return null
  return code
}

/** 딥링크에 실려 온 오류(사용자가 구글에서 취소한 경우 등). */
export function authErrorFromDeepLink(rawUrl: string): string | null {
  try {
    return new URL(rawUrl).searchParams.get('error')
  } catch {
    return null
  }
}

/**
 * 딥링크 구독 + **콜드 스타트 보정**.
 *
 * ⚠️ 리스너만 달면 놓치는 경우가 있다: 앱이 **꺼져 있을 때** 딥링크로 깨어나면, WebView가
 * 웹을 받아 이 코드가 실행되기 **전에** 이미 `appUrlOpen`이 지나간다. 그래서 `getLaunchUrl()`로
 * "깨운 주소"를 한 번 더 확인한다. 둘 다 같은 주소를 줄 수 있으므로 **호출부가 한 번만
 * 쓰도록** 처리해야 한다 — 코드는 1회용이라 두 번째 교환은 반드시 실패한다.
 *
 * @returns 구독 해제 함수. 브리지가 없으면 아무것도 안 하는 함수.
 */
export function onAuthDeepLink(handler: (url: string) => void): () => void {
  const app = getBridge()?.Plugins?.App
  if (!app) return () => {}

  let disposed = false
  let remove: (() => void) | null = null

  if (typeof app.addListener === 'function') {
    const result = app.addListener('appUrlOpen', (data) => {
      if (!disposed && typeof data?.url === 'string') handler(data.url)
    })
    void Promise.resolve(result).then((h) => {
      if (disposed) void h?.remove()
      else remove = () => void h?.remove()
    })
  }

  if (typeof app.getLaunchUrl === 'function') {
    void Promise.resolve(app.getLaunchUrl())
      .then((launch) => {
        if (!disposed && launch && typeof launch.url === 'string') handler(launch.url)
      })
      .catch(() => {})
  }

  return () => {
    disposed = true
    remove?.()
  }
}

/**
 * 녹음 플러그인. **필요한 메서드가 하나라도 없으면 `null`** — 반쪽짜리 플러그인으로
 * 녹음 UI를 띄우면 "시작은 되는데 정지가 안 되는" 상태가 만들어지고, 그건 사용자가
 * 회복할 방법이 없는 실패다(녹음 중 파일은 stop 때만 moov가 쓰인다 — §8-1-5).
 * 일시정지(`pauseRecording`)는 Android 6(API 23)에서 예외라 여기 판정에 넣지 않는다.
 */
export function getRecorder(): RecorderPlugin | null {
  if (!isNativeApp()) return null
  const p = getBridge()?.Plugins?.CapacitorAudioRecorder
  if (
    typeof p?.startRecording !== 'function' ||
    typeof p?.stopRecording !== 'function' ||
    typeof p?.checkPermissions !== 'function'
  ) {
    return null
  }
  return p
}

/**
 * 화면 꺼짐 방지. **없어도 녹음 자체는 된다**(화면이 꺼지면 마이크가 끊길 뿐)이므로
 * 녹음 가능 판정에는 넣지 않고, 호출부가 옵셔널로 쓴다.
 */
export function getKeepAwake(): KeepAwakePlugin | null {
  if (!isNativeApp()) return null
  const p = getBridge()?.Plugins?.KeepAwake
  if (typeof p?.keepAwake !== 'function' || typeof p?.allowSleep !== 'function') return null
  return p
}

/**
 * 네이티브 파일 URI(`file:///…`)를 WebView가 동일 출처로 읽을 수 있는 주소로 바꾼다.
 *
 * `Bridge.java`가 `server.url`을 `WEBVIEW_SERVER_URL`로 주입하고, `native-bridge.js`가
 * `file://` 접두를 `<그 URL>/_capacitor_file_`로 바꾼다. 요청은 `WebViewLocalServer`가
 * 가로채 파일 바이트를 그대로 스트리밍한다 — 카메라 사진을 `<img src>`로 보여 주는
 * 표준 메커니즘과 같다. 그래서 `capacitor.config.ts`의 `server.url`이 퓨니코드로
 * 정확해야 이 주소가 동일 출처가 된다.
 *
 * 브리지가 없으면 입력을 그대로 돌려준다(호출부가 fetch에서 실패를 보게 된다).
 */
export function toWebFileSrc(fileUri: string): string {
  const convert = getBridge()?.convertFileSrc
  if (typeof convert !== 'function') return fileUri
  try {
    return convert(fileUri)
  } catch {
    return fileUri
  }
}
