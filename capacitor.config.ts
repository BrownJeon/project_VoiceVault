/**
 * Capacitor 설정 — 보이스저장소 Android 앱 (task-039).
 *
 * ── 앱은 껍데기고 내용물은 서버에 있다 ──────────────────────────────────────
 * `server.url`이 운영 도메인을 가리키므로 WebView가 **항상 최신 웹**을 로드한다. 화면·기능
 * 수정은 웹 배포(CLAUDE.md "빌드/실행" 절)만으로 반영되고 APK 재설치가 필요 없다. APK를
 * 다시 만들어야 하는 것은 아이콘·권한·플러그인·이 설정 파일을 바꿀 때뿐이다.
 * `webDir`(`public/app-shell`)는 Capacitor가 요구하는 자리표시이고, 그 안의 `index.html`을
 * `server.errorPath`로 지정해 **운영 웹을 불러오지 못했을 때만** 안내 화면으로 쓴다
 * (Capacitor 7 `BridgeWebViewClient.onReceivedError/onReceivedHttpError`가 메인 프레임 오류 시
 *  APK 안 assets에서 그 파일을 로드한다 — 플러그인 접근은 없다).
 *
 * ── 퓨니코드로 적는 이유 ─────────────────────────────────────────────────────
 * 한글 도메인(`voice.미라클펭귄.com`)을 그대로 적으면 플랫폼마다 IDN 정규화가 달라 WebView가
 * 못 열거나, Capacitor가 "앱 내부 주소"로 판정하는 호스트 비교가 어긋나 같은 도메인 링크가
 * 외부 브라우저로 튕길 수 있다(bjj-trainning·TheMeal 모두 같은 이유로 퓨니코드 사용).
 * 이 값은 네이티브 녹음에도 직접 걸린다 — `Capacitor.convertFileSrc()`가 돌려주는
 * `_capacitor_file_` 주소의 출처가 곧 이 URL이라, 여기가 틀리면 녹음 파일을 읽는 fetch가
 * 교차 출처가 되어 실패한다(task-039 §8-2-2).
 *
 * ── `androidScheme: 'https'` · `cleartext: false` ──────────────────────────
 * 세션은 httpOnly + **Secure** 쿠키(`src/lib/jwt.ts`)다. 기본값(`http`)이면 WebView 출처가
 * `http://localhost`가 되어 Secure 속성과 어긋나 로그인 상태가 유지되지 않는다. 운영 서버는
 * 정식 인증서를 쓰므로 평문 트래픽을 허용할 이유도 없다.
 *
 * ── 서명 ────────────────────────────────────────────────────────────────────
 * Play 스토어에 올리지 않고 디버그 서명 APK(`~/.android/debug.keystore`)를 사이드로드한다.
 * 릴리스 키스토어는 만들지 않는다.
 */
import type { CapacitorConfig } from '@capacitor/cli'

const config: CapacitorConfig = {
  appId: 'com.miraclepenguin.voicevault',
  appName: '보이스저장소',
  webDir: 'public/app-shell',
  server: {
    url: 'https://voice.xn--lh0b87pnudm10a4vd.com',
    androidScheme: 'https',
    cleartext: false,
    errorPath: 'index.html',
  },
  android: {
    // Android 15(targetSdk 35) edge-to-edge 강제로 WebView가 상태바·내비게이션바 밑까지
    // 그려지는데, 이 WebView는 CSS `env(safe-area-inset-*)`를 0으로 준다 → 상·하단 UI가
    // 시스템 바와 겹친다(bjj-trainning 2026-09-14 실기기). 'auto'는 API 35+에서 WebView에
    // 시스템 바·컷아웃 크기만큼 **네이티브 margin**을 줘 웹이 바를 아예 피하게 한다
    // (Capacitor 7 `CapacitorWebView.edgeToEdgeHandler`).
    adjustMarginsForEdgeToEdge: 'auto',
  },
}

export default config
