/**
 * "지금 안드로이드 앱(Capacitor WebView) 안인가?"를 **hydration 안전하게** 읽는 훅 (task-039).
 *
 * `window.Capacitor`는 서버에 존재하지 않는 외부 값이다. 렌더 중에 그냥 읽으면 서버 렌더
 * 결과와 어긋나고(hydration mismatch), `useEffect`에서 `setState`로 올리면 마운트 직후
 * 연쇄 렌더가 한 번 더 도는 패턴이라 `react-hooks/set-state-in-effect`가 막는다.
 *
 * `useSyncExternalStore`가 정확히 이 상황을 위한 API다 — 서버·hydration 시점에는
 * `getServerSnapshot`(false)을, hydration이 끝난 뒤에는 클라이언트 스냅샷을 쓴다.
 * 구독은 비워 둔다: 앱이 실행 중에 웹이 되거나 그 반대가 되는 일은 없다.
 */
import { useSyncExternalStore } from 'react'
import { isNativeApp } from '@/lib/native/bridge'

const subscribe = () => () => {}
const getSnapshot = () => isNativeApp()
const getServerSnapshot = () => false

export function useIsNativeApp(): boolean {
  return useSyncExternalStore(subscribe, getSnapshot, getServerSnapshot)
}
