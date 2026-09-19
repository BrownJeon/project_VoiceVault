package com.miraclepenguin.voicevault;

import android.webkit.CookieManager;

import com.getcapacitor.BridgeActivity;

/**
 * 앱을 껐다 켜도 로그인 상태를 유지한다 (사용자 보고 2026-09-19).
 *
 * ## 증상
 *
 * 로그인해도 앱을 종료했다 다시 켜면 매번 로그인 화면으로 돌아왔다.
 *
 * ## 원인 — 쿠키 만료가 아니라 "디스크에 안 적힌 것"
 *
 * 세션 쿠키는 이미 **30일 만료**다(`src/lib/jwt.ts`의 `JWT_EXPIRES`). 문제는 수명이 아니라
 * 저장 시점이다. Android WebView의 쿠키는 `CookieManager`가 **메모리에 들고 있다가
 * 비정기적으로만 디스크에 내려쓴다.** 그 전에 앱 프로세스가 죽으면 쿠키는 그대로 사라진다.
 * 로그인 직후 앱을 닫는 흔한 흐름이 정확히 그 창에 걸린다.
 *
 * Capacitor가 대신 해주지 않는다는 것도 확인했다 — `CapacitorCookieManager.flush()`는 있지만
 * **JS `CapacitorCookies` 플러그인과 `removeAllCookies`에서만** 불리고, `BridgeActivity`의
 * `onPause`/`onStop`은 쿠키를 건드리지 않는다. 우리 세션 쿠키는 서버가 `Set-Cookie` 헤더로
 * 내려주는 것이라 그 JS 경로를 타지 않는다.
 *
 * ## 조치
 *
 * 화면이 가려지는 시점에 `flush()`로 **즉시 디스크에 기록**한다. `onPause`는 홈 버튼·앱 전환·
 * 종료 어느 경로에서도 먼저 불리므로 여기 한 곳이면 충분하다. 블로킹 I/O지만 쿠키 몇 개라
 * 체감되지 않는다(문서상 "may perform I/O").
 *
 * ## 이 파일을 되돌리면
 *
 * 증상이 그대로 돌아온다. 그리고 **웹 배포로는 고칠 수 없다** — 네이티브 동작이라 APK를
 * 다시 빌드해 설치해야 한다. 같은 이유로 다른 프로젝트를 앱으로 전환할 때도 이 단계가
 * 빠지면 같은 증상이 난다(`docs/app-conversion-guide.md` 참고).
 */
public class MainActivity extends BridgeActivity {

    @Override
    public void onPause() {
        super.onPause();
        // 여기서 내려쓰지 않으면 프로세스가 죽을 때 로그인 쿠키가 함께 사라진다.
        CookieManager.getInstance().flush();
    }
}
