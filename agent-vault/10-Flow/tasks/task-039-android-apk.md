---
type: task
id: task-039
title: 안드로이드 APK(보이스저장소) — Capacitor 셸 + 네이티브 녹음
status: doing
created: 2026-09-18
tags: [type/task, domain/mobile, domain/auth, domain/recordings]
aliases: [APK, 안드로이드 앱, Capacitor, 보이스저장소 앱]
related_tasks: []
---

# task-039 — 안드로이드 APK(보이스저장소)

## 0. 한 줄 요약

VoiceVault를 Capacitor 기반 "앱은 껍데기, 내용은 서버" 셸로 감싸 사이드로드 APK로 만든다.
운영 도메인(`https://voice.미라클펭귄.com`)을 WebView로 그대로 로드해 웹 변경이 APK 재빌드 없이
즉시 반영되게 하고, **이번 라운드에 한해 범위를 넓혀** 앱 안에서 직접 마이크로 녹음하는
네이티브 기능도 함께 구현한다(사용자 확정 — 셸만이 아니라 네이티브 녹음까지).

## 1. 왜 필요한가

지금은 휴대폰 기본 녹음 앱으로 녹음한 뒤 브라우저로 접속해 파일을 업로드해야 한다. APK가 생기면
홈 화면 아이콘으로 바로 진입하고, OAuth 로그인 세션이 유지되며, 이번 확장으로 **앱 안에서 바로
녹음 → 그 자리에서 업로드**까지 가능해진다(별도 녹음 앱 전환 불필요).

## 2. 사용자가 확정한 결정 — **변경 금지**

| 항목 | 결정 |
|---|---|
| 범위 | 셸 래핑 + **네이티브 녹음 기능 추가** (셸만이 아님) |
| 앱 아이콘 | **디자인 스킬로 생성** (기존 에셋 없음 — 확인 완료, `public/`에 icon/logo 없음) |
| 홈 화면 표시 이름 | **"보이스저장소"** (VoiceVault 대신 프로젝트 표의 한글 명칭 채택) |
| 배포 방식 | (참고 프로젝트와 동일 원칙 적용) Play 스토어 미등록, 디버그 서명 APK 사이드로드 — 이견 없으면 유지 |

## 3. 참고 프로젝트 조사 요약 (2026-09-18, Leader가 서브에이전트로 사전 조사)

**두 자매 프로젝트를 조사한 결과 bjj-trainning이 아니라 TheMeal이 훨씬 직접적인 참고 사례다** —
TheMeal은 Next.js 16 + **Google OAuth 전용**(+초대코드)으로 VoiceVault와 인증 구조가 거의 동일하고,
자기 task 파일 자체가 "먼저 TheMeal을 읽고 그 패턴을 복사했다"고 명시한다. bjj-trainning은
원래 이메일/비밀번호 인증이었다가 나중에 OAuth를 추가로 붙인 구조라 인증 부분만큼은 참고 가치가 낮다.

### 3-1. 공통 패턴(둘 다 동일 — 그대로 재사용)

- `capacitor.config.ts`: `server.url`이 운영 도메인(퓨니코드로 인코딩 — 한글 도메인을 그대로 쓰면
  플랫폼별 IDN 정규화 차이로 WebView가 못 열거나 "앱 내부 주소" 판정이 어긋난다)을 가리켜 **웹 변경은
  재빌드 불필요**. `webDir`는 Capacitor가 요구하는 자리표시일 뿐이고, 그 안 `index.html`이
  `server.errorPath`로 지정되어 **오프라인/연결 실패 때만** 보이는 안내 화면 역할(플러그인 접근 없음).
- `androidScheme: 'https'` + `cleartext: false` — 운영 서버가 정식 인증서를 쓰므로 평문 트래픽 불허.
- 웹 소스는 `window.Capacitor` 전역만 참조하고 `@capacitor/*`를 **import하지 않는다**
  (데스크톱 브라우저와 같은 번들을 쓰므로 네이티브 모듈이 죽은 코드로 실리는 것 방지 + 플러그인 부재에도
  화면이 죽지 않게). TheMeal `src/lib/native/bridge.ts`가 그 유일한 창구다.
- 디버그 키스토어(`~/.android/debug.keystore`) 사이드로드만, 릴리스 키스토어·Play 스토어 없음.
- 빌드는 **NFS가 noexec이라 `~/.node-local/<프로젝트>-mobile` 등 로컬 미러에서** 수행(VoiceVault의
  기존 `npm run build` 미러 관례와 동일 계열). JDK 21 필수(`@capacitor/android@7`). gradle 출력은
  **절대 파이프하지 않는다**(TheMeal에서 SIGPIPE로 빌드가 죽은 전례).
- Android 15(targetSdk 35) edge-to-edge로 WebView가 상태바·내비게이션바 밑까지 그려져 `env(safe-area-inset-*)`가
  0이 되는 문제 → `capacitor.config.ts`의 `android.adjustMarginsForEdgeToEdge: 'auto'`로 해소.
  **다만 IME(키보드)가 입력창을 가리는 문제는 이 설정으로 안 풀린다** — bjj-trainning은 실기기 2차 라운드에서
  발견해 `MainActivity.java`에 커스텀 inset 리스너(하단 = max(내비게이션바, IME))를 따로 추가했다.
  TheMeal 쪽 task 파일엔 이 이슈 기록이 없다 — **VoiceVault 실기기에서 새로 확인 필요**(선 가정 금지).
- 커스텀 스킴 딥링크 URL 파싱 함정: `new URL('voicevault://auth/callback?code=...')`는 WHATWG
  non-special-scheme 규칙상 `auth`가 **호스트**로 파싱된다(경로가 아님) — 두 프로젝트 모두 `url.host`와
  `url.pathname` 양쪽을 확인하는 방어 코드가 있다. 이번에도 동일하게 짤 것.
- Android XML 리소스 주석에 `--`(더블 하이픈)를 쓰면 `mergeDebugResources`가 깨진다(bjj 실측 버그) —
  주석 작성 시 유의.

### 3-2. TheMeal의 OAuth-in-Capacitor 구현 (VoiceVault가 그대로 이식 가능한 부분)

VoiceVault의 `src/lib/auth/oauth/*`·`src/app/api/auth/*`는 TheMeal과 **파일 단위로 거의 1:1** 구조라
아래 패턴이 기계적 변경(스킴 이름·도메인 퓨니코드·초대코드 연동 지점)만으로 이식될 가능성이 높다.

- **Google은 WebView 내장 OAuth를 차단한다**(`disallowed_useragent`류 정책) — 그래서 로그인은 항상
  **Custom Tab**(`@capacitor/browser`의 `Browser.open()`)으로 열고, 완료 후 커스텀 스킴 딥링크로 돌아온다.
- 서버 쪽 `state` 파라미터에 `callbackUrl` + `platform`(`web`/`app`)을 **서버가 직접 서명**해 실어 보낸다
  (클라이언트가 보낸 값을 신뢰하지 않음 — "앱이냐 웹이냐" 분기가 위조 불가능한 곳에 있어야 하므로).
- OAuth 콜백 성공 시: **web**은 세션 쿠키 설정 후 리다이렉트, **app**은 **60초 만료 1회용 코드**
  (`AppAuthCode`)를 발급해 `Location:` 헤더로 직접 302 (`NextResponse.redirect()`가 아니라
  `new NextResponse(null, {status:302, headers:{Location:...}})` — 헬퍼가 http(s) 외 스킴을 재검증하는
  버전 종속 동작이 있어 회피) → `voicevault://auth/callback?code=...`.
  **30일 JWT/세션 토큰을 URL에 절대 싣지 않는다**(브라우저 히스토리·Referer·nginx 접근로그 노출).
- 새 라우트 `POST /api/auth/app-exchange`가 1회용 코드를 세션 쿠키로 교환. 만료/재사용/미존재 코드의
  실패 사유는 **구분해서 응답하지 않는다**(코드 존재 여부 유출 방지).
- 앱 쪽 수신부(`AppDeepLink.tsx` 상당 컴포넌트)가 반드시 있어야 한다 — TheMeal이 처음 겪은 실제 버그:
  **송신부(서버 302)만 만들고 수신부(딥링크 리스너)를 깜빡해 로그인이 로그인 화면으로 되돌아오는 채
  조용히 실패**했다(nginx 로그로는 서버가 정상 동작 중이었다). `App.addListener('appUrlOpen', ...)`과
  `App.getLaunchUrl()`(콜드 스타트로 앱이 죽어있다 깨어난 경우, 리스너가 아직 안 붙어 있어 리스너만으론
  놓친다) **둘 다** 구독해야 한다. 같은 URL이 두 경로 모두에서 들어올 수 있어 `useRef` 처리-완료 플래그로
  1회용 코드 중복 소비를 막는다.
- 코드 교환은 **`fetch`가 아니라 전체 네비게이션**(`window.location.replace`)으로 해야 한다 —
  교환 라우트가 세션 쿠키를 심고 302하므로, `fetch`는 쿠키는 심지만 화면 전환이 안 일어나
  "로그인 화면에 멈춰 있는 것처럼" 보인다.
- 딥링크 스킴은 env(`APP_DEEP_LINK_SCHEME`)로 관리하고 RFC 3986 스킴 문법을 검증한다 — VoiceVault는
  `voicevault`로 설정.
- `GoogleLoginButton` 상당 컴포넌트: 웹에서는 평범한 `<a href="/api/auth/google?...">`, 앱에서는 클릭을
  가로채 `Browser.open()`으로 강제 Custom Tab(플러그인 호출 실패 시 `window.location.href` 폴백).

### 3-3. 구조적 배치 — bjj의 별도 `mobile/`이 아니라 TheMeal처럼 **루트 배치**

bjj-trainning은 `mobile/` 하위 디렉토리에 완전히 분리된 스크립트 트리를 뒀지만, TheMeal은
`capacitor.config.ts`·`android/`를 **프로젝트 루트**에 두고 **기존 `scripts/sync-local.sh`를
`android/` 동기화 블록만 추가해 확장**했다. VoiceVault도 이미 같은 계열의 `scripts/sync-local.sh`
(Next.js/Turbopack noexec 우회, `~/.node-local/voicevault`로 미러)를 갖고 있으므로 **TheMeal 방식을
따른다** — 새 스크립트 트리를 만들지 않는다.

### 3-4. 결정이 갈렸던 항목(둘 다 값이 다름 — VoiceVault가 직접 정해야 함)

| 항목 | bjj-trainning | TheMeal | VoiceVault 판단 |
|---|---|---|---|
| `android:allowBackup` | `false`(Reviewer가 JWT-in-localStorage 노출 우려로 하향 지적) | `true`(그대로) | Analyst가 VoiceVault의 세션 저장 방식(httpOnly 쿠키 — CLAUDE.md 인증 절 참고, localStorage 아님)을 근거로 판정할 것 |
| 딥링크 스킴 호스트 제한 | `host="auth"`로 제한 | 제한 없음 | Analyst 판정 |
| 저장/업로드 관련 플러그인 | `@capacitor/file-transfer@1.0.12`+`@capacitor/filesystem@7.1.8` (2.x는 core>=8 필요이므로 미사용) | 카메라 `required=false`(카메라 없는 기기 배려) | VoiceVault는 **녹음** 기능이 새로 필요 — 아래 §4 |

## 4. VoiceVault 특유 — 이번 라운드가 새로 풀어야 하는 것 (두 참고 프로젝트에 선례 없음)

**네이티브 녹음 기능**은 bjj(영상 다운로드 저장)·TheMeal(카메라/갤러리 선택)과 성격이 다르다 —
**마이크로 직접 녹음**하는 것은 두 참고 프로젝트 어디에도 없던 새 요구다. Analyst가 아래를 반드시
실측/조사 근거로 판정할 것(추정 금지):

- Capacitor 커뮤니티 녹음 플러그인 후보 조사(예: `@capacitor-community/voice-recorder` 등) —
  유지보수 상태·Capacitor 7 호환성·`RECORD_AUDIO` 권한 요구사항·출력 포맷(m4a/wav 등)을 직접 확인.
  bjj의 file-transfer 사례처럼 **최신 메이저가 Capacitor 8을 요구해 못 쓰는 함정**이 있을 수 있다 —
  package.json의 peerDependencies를 직접 읽고 판단할 것.
  네이티브 플러그인을 새로 짜야 할 만큼 마땅한 것이 없다면 그 근거도 남길 것.
- 녹음 종료 후 파일이 기존 업로드 경로(`POST /api/recordings` 상당 — Developer가 실제 라우트 확인)로
  어떻게 들어가는지: 네이티브에서 만든 로컬 파일 URI를 기존 웹 업로드 폼의 `<input type=file>` 흐름에
  얹을지, 별도 네이티브 전용 업로드 호출을 새로 만들지 결정. **기존 업로드·전사(whisper-service) 파이프라인
  자체는 건드리지 않는 것이 원칙**(WhisperX는 파일만 받으면 되므로 녹음 출처를 몰라도 된다).
  녹음 화면 UI는 네이티브 실행 중(`window.Capacitor` 존재)일 때만 노출 — 웹 브라우저 사용자에게는
  기존 업로드 폼만 보이게 유지(§3-1의 "죽은 코드 안 싣기" 원칙과 동일선상).
- `RECORD_AUDIO` 런타임 권한 요청 흐름과 거부 시 UX(재요청 유도 메시지 등).
- 녹음 중 화면 꺼짐/백그라운드 전환 시 녹음이 끊기는지 여부 — 최소 실기기에서 확인 대상으로 명시(정적 분석만으로 결론짓지 말 것).

## 5. 역할 배분 (Analyst → Developer → Reviewer → QA → Leader)

### Analyst
- §4의 녹음 플러그인 조사·선정(근거 남길 것), `allowBackup`·딥링크 호스트 제한 판정(§3-4),
  패키지ID(`com.miraclepenguin.voicevault` 관례 따를지 확인), 딥링크 스킴(`voicevault`) 최종 확정.
- 녹음 파일 → 업로드 파이프라인 연동 지점을 VoiceVault 실제 코드(`src/app/api/recordings` 등)를
  직접 읽고 설계. 계획에 없는 판단은 이 파일에 근거를 남긴다.

### Developer
- TheMeal 패턴을 이식: `capacitor.config.ts`(루트) + `android/`(루트) + `scripts/sync-local.sh` 확장,
  `src/lib/native/bridge.ts` 상당 브릿지, OAuth 딥링크 송수신(서버 라우트 + 수신 컴포넌트),
  네이티브 녹음 UI+플러그인 연동, `AndroidManifest.xml`(권한·딥링크 intent-filter·FileProvider 필요 시).
- `prisma db push`가 필요할 만한 스키마 변경은 **원칙적으로 없어야 한다**(순수 클라이언트 기능) —
  필요해지면 그 근거를 남기고 Leader 경유 사용자 승인.

### Reviewer — 중점 감사
1. OAuth 딥링크 코드가 1회용·짧은 TTL로 소비되는지, 재사용/추측 공격 내성.
2. 커스텀 스킴 하이재킹 리스크(다른 앱이 같은 스킴을 등록할 가능성) — bjj가 LOW로 수용한 것과 같은
   판단 기준으로 검토.
3. `allowBackup` 판정의 근거가 VoiceVault의 실제 세션 저장 방식에 맞는지.
4. 네이티브 녹음이 웹 브라우저 사용자 번들에 죽은 코드/권한 요청을 흘리지 않는지(§3-1 원칙 위반 없음).

### QA — 실행 검증
- 계획서·Analyst/Developer 산출물 기준 테스트 표 작성 후 **직접 실행**(jest 미실행 상태로 PASS
  보고하는 것은 [[task-038-transcript-proofread]] §11에서 이미 한 번 정정된 패턴이다 — 반복 금지).
- 실기기 APK 사이드로드 후: 로그인(Custom Tab→딥링크 복귀), 녹음→업로드→전사 전 구간, 뒤로가기 종료 동작,
  edge-to-edge 레이아웃, (가능하면) 키보드가 입력창을 가리는지.

### 순환 규칙
수정이 발생하면 **Reviewer부터 전체 재순환**한다. QA가 직접 재실행하지 않는다(이 프로젝트 전역 규칙).

## 6. 프로젝트 제약 재확인 (CLAUDE.md)

- NFS noexec — 실행·빌드는 `~/.node-local/voicevault`에서. `android/` 관련 새 파일도 이 미러↔NFS
  왕복 관례(TheMeal이 겪은 것과 동일)를 따를 것 — 미러에서 생성된 파일은 손으로 NFS에 반영.
- `.env` 커밋 금지, API 키 하드코딩 금지.
- 색은 시맨틱 토큰만, 새 인터랙티브 요소는 44×44px(`TOUCH_TARGET`) — 녹음 화면 UI도 동일 적용.
- git: 커밋 가능, **푸시 금지**(이 워크스페이스 전역 관례). pm2 재기동이 필요한 단계 전에는 보고.

## 7. 진행 기록

- 2026-09-18 Leader(메인 세션): 사용자 요청 접수 → 서브에이전트로 bjj-trainning task-039·TheMeal
  Phase 7 task 파일 전체 정독 조사 → TheMeal이 훨씬 직접적 참고 사례임을 확인 → 사용자에게 범위
  (셸만 vs 네이티브 녹음 추가)·아이콘 준비 방식·앱 이름 3가지 확인 → **네이티브 녹음 포함, 아이콘
  디자인 스킬로 생성, 이름 "보이스저장소"로 확정**. 이 이력서 작성.
- 2026-09-18 Analyst: §8 사양 작성 — 녹음 플러그인 4종 npm 레지스트리·GitHub API·tarball 소스 실측,
  Capacitor 7.6.9 Android 소스(TheMeal 미러 `node_modules`)·AOSP/Chromium 소스로 세션 쿠키 저장 위치
  추적, ffprobe 실측(ADTS vs m4a·moov 절단), VoiceVault 업로드 라우트·인증 코드 정독. 코드 미작성.

## 8. Analyst 사양 (2026-09-18)

> 모든 수치·인용은 이 날짜에 직접 실측·정독한 것이다. 레지스트리 조회는 `registry.npmjs.org`,
> 저장소 상태는 GitHub REST API, 플러그인 소스는 npm tarball을 풀어 읽었다(스크래치 디렉터리,
> 프로젝트 트리에 남기지 않음). Capacitor Android 소스는 TheMeal 로컬 미러
> `~/.node-local/themeal/node_modules/@capacitor/android@7.6.9`를 읽었다(VoiceVault에 아직 설치 전이라).

### 8-0. 결정 요약 (Developer가 그대로 가져갈 값)

| # | 항목 | 판정 | 근거 절 |
|---|---|---|---|
| 1 | 녹음 플러그인 | **`@capgo/capacitor-audio-recorder@7.1.10`** (정확히 이 버전 — 8.x는 Capacitor 8 전용) | §8-1 |
| 2 | 녹음 파일 → 업로드 | **기존 `POST /api/recordings` 그대로 재사용**, 서버 변경 0건. `stopRecording().uri` → `Capacitor.convertFileSrc` → 동일 출처 `fetch` → `File` → 기존 업로드 폼 `file` 상태에 주입 | §8-2 |
| 3 | 녹음 파라미터 | `bitRate: 64000`, `sampleRate: 44100` (기본 192000은 60분에 86MB — 불필요). 클라이언트 자동 정지 **59분 00초** | §8-2-4 |
| 4 | 화면 꺼짐/백그라운드 | 세 후보 모두 foreground service 없음 → Android 9+에서 백그라운드 마이크 차단 대상. **`@capacitor-community/keep-awake@7.1.0`으로 녹음 중 화면 유지** + UI 경고. 실기기 확인 항목 명시 | §8-4 |
| 5 | `android:allowBackup` | **`false`** — 판단 근거는 "localStorage냐 쿠키냐"가 아니라 "WebView 쿠키 저장소가 Auto Backup 포함 디렉터리(`getDir()`)에 있다"는 것 | §8-5 |
| 6 | 딥링크 | 스킴 **`voicevault`**, intent-filter **`host="auth"`로 제한**(bjj 방식) | §8-6 |
| 7 | 패키지 ID | **`com.miraclepenguin.voicevault`** 확정. 다른 ID가 필요한 사유 없음 | §8-7 |
| 8 | **사용자 확인 필요** | TheMeal의 1회용 코드는 **Prisma 모델(`AppAuthCode`)** — 1:1 이식 시 `prisma db push` 필요. 스키마 변경 없는 대안(프로세스 내 저장소)을 권고하되 사용자 선택 | §8-8 |

### 8-1. 네이티브 녹음 플러그인 선정

#### 8-1-1. 후보 조사 결과 (npm 레지스트리·GitHub API 실측, 2026-09-18)

계획서(§4)가 예시로 든 **`@capacitor-community/voice-recorder`는 npm에 존재하지 않는다**(레지스트리 404).
같은 계열의 원본은 `capacitor-voice-recorder`(tchvu3)다. 검색어 `capacitor voice recorder` / `capacitor microphone audio record`
결과 중 Capacitor 7 호환 릴리스가 있는 것만 추렸다.

| 패키지 | latest | **Cap 7 호환 최종 버전** (peerDeps) | 런타임 deps | 출력 포맷 / 저장 위치 | `stopRecording()` 반환 | 저장소 상태 (GitHub API) |
|---|---|---|---|---|---|---|
| `@capgo/capacitor-audio-recorder` | 8.2.9 (2026-09-15, peer core `>=8.0.0`) | **7.1.10** (2025-11-30, peer core `>=7.0.0`) | **없음** | MPEG_4/AAC → `.m4a`, `cacheDir/capacitor-audio-recorder/recording-yyyyMMdd-HHmmss.m4a` | `{ uri: 'file:///…m4a', duration }` — **base64 없음** | pushed 2026-09-15, open issues+PR **0**, MPL-2.0 |
| `capacitor-voice-recorder` (tchvu3) | 7.0.6 (2025-06-05, peer core `>=7.0.0`) | 7.0.6 | `capacitor-blob-writer@^1.1.19`(peer `@capacitor/filesystem>=1.0.0`), `get-blob-duration` | **AAC_ADTS → `.aac`**, cacheDir(기본) | 기본: `recordDataBase64`(파일 전체 base64). `directory` 옵션 시 파일 **이름만** `path` | pushed 2026-01-18, open 23, MIT |
| `@mozartec/capacitor-microphone` | 7.1.0 (2025-06-06, peer core `>=7.0.0`) | 7.1.0 | 없음 | MPEG_4/AAC mono 44.1k 96k → `.m4a`, cacheDir | `path`·`webPath` **및 항상 base64 + dataUrl**(둘 다 동봉 — 메모리 2배) | pushed 2025-06-06, open 4, MIT |
| `@independo/capacitor-voice-recorder` (tchvu3 포크) | 8.3.9 (2026-08-31, peer core `>=8.0.0` + filesystem `>=8`) | 7.1.12 (peer core `>=7` **+ `@capacitor/filesystem>=7.0.0`**) | — | tchvu3 계열 | — | 활발하나 8.x 중심 |

소스 근거(각 tarball 내 Android 구현):
- capgo `android/src/main/java/app/capgo/audiorecorder/CapacitorAudioRecorderPlugin.java` — `@CapacitorPlugin(name="CapacitorAudioRecorder", permissions={@Permission(alias="microphone", strings={RECORD_AUDIO})})`(:22-24), 기본 `bitRate 192000`/`sampleRate 44100`(:54-55), `prepareRecorder()` MPEG_4+AAC, `getCacheDir()/capacitor-audio-recorder`, 파일명 `recording-<yyyyMMdd-HHmmss>.m4a`(:225-243), `stopRecording()` → `Uri.fromFile(outputFile)`을 `uri`로 반환(:123-147), `cancelRecording()`은 파일 삭제(:150-160), `startRecording()`이 권한 없으면 스스로 요청(:207-222). `startForeground`·`Service`·`WakeLock` 참조 **0건**(grep). `setOnErrorListener` **0건** — 정의 파일의 `recordingError` 이벤트는 Android에서 실제로 발생하지 않으므로 오류는 Promise reject로만 온다.
- tchvu3 `CustomMediaRecorder.java` — `AAC_ADTS`·`96000`·`44100`(:28-32), `getCacheDir()`+`.aac`(:38,:57); `VoiceRecorder.java` — `directory` 없으면 파일 전체를 `Base64.encodeToString`(:104-113, :178-188), 있으면 `path = recordedFile.getName()`(파일 이름만, :106-110).
- mozartec `Microphone.java:20-29`, `MicrophonePlugin.java:117-128`(`base64String`과 `"data:audio/aac;base64,"+…` 둘 다 동봉).

#### 8-1-2. 함정 — "메이저 8 = Capacitor 8 전용"이 이 생태계 전체의 관례다

bjj가 `@capacitor/file-transfer@1.0.12`에서 겪은 것(2.x peer `>=8.0.0`)은 그 패키지만의 문제가 아니라 **2026년 현재 Capacitor 플러그인 전반의 규칙**이다. 이번 라운드가 쓸 모든 패키지의 latest가 core 8을 요구한다(레지스트리 실측):

| 패키지 | latest (peer) | **써야 하는 7.x 최종** (peer) |
|---|---|---|
| `@capacitor/core` `android` `cli` | 8.5.2 | **7.6.9** (2026-08-31 — 7.x 라인은 아직 패치가 나온다) |
| `@capacitor/app` | 8.1.1 (`>=8.0.0`) | **7.1.2** (`>=7.0.0`, 2026-02-12) |
| `@capacitor/browser` | 8.0.4 (`>=8.0.0`) | **7.0.5** (`>=7.0.0`, 2026-03-25) |
| `@capacitor/filesystem` | 8.1.3 (`>=8.0.0`) | 7.1.8 — **이번 라운드는 설치하지 않는다**(§8-1-3) |
| `@capgo/capacitor-audio-recorder` | 8.2.9 (`>=8.0.0`) | **7.1.10** (`>=7.0.0`) |
| `@capacitor-community/keep-awake` | 8.0.1 (`>=8.0.0`) | **7.1.0** (`>=7.0.0`, 2025-06-20) |

`package.json`에는 **caret이 아니라 정확한 버전**(예: `"@capgo/capacitor-audio-recorder": "7.1.10"`)으로 적는다. `npm install <pkg>`처럼 태그 없이 설치하면 latest(8.x)가 잡혀 `ERESOLVE`로 터진다.

**tchvu3를 쓰면 생기는 2차 함정**: 이 호스트의 npm은 10.8.2(peerDependencies 자동 설치). `capacitor-voice-recorder@7.0.6`의 런타임 의존 `capacitor-blob-writer`가 peer `@capacitor/filesystem>=1.0.0`을 요구하고, 이 범위의 최신은 **8.1.3(core>=8)**이라 core 7과 충돌한다. `@capacitor/filesystem@7.1.8`을 먼저 명시 설치해야만 풀린다 — 웹 구현체(`web.js`)를 위한 의존인데 우리는 웹 구현을 쓰지도 않는다(§3-1 "`@capacitor/*` import 금지").

#### 8-1-3. 선정: `@capgo/capacitor-audio-recorder@7.1.10`

1. **의존성 0** — peer는 `@capacitor/core>=7.0.0` 하나, `dependencies` 없음. §8-1-2의 2차 함정이 없다.
2. **파일 URI 반환, base64 없음** — 60분 녹음(§8-2-4 기준 약 28~30MB)이 JS 브리지를 문자열로 건너지 않는다. tchvu3 기본 경로는 파일 전체를 `byte[]`→Base64 문자열(원본의 1.33배)→JSON→`evaluateJavascript`→JS 문자열로 4번 복사한다(96kbps 60분 = 43MB → 58MB 문자열). mozartec는 base64와 dataUrl을 **둘 다** 실어 2배. WebView 프로세스 OOM 위험이 실재한다. tchvu3의 `directory` 옵션으로 피하면 파일 **이름만** 돌아와(:106-110) 절대 경로를 얻으려면 `@capacitor/filesystem.getUri`가 또 필요하다.
3. **m4a(MPEG_4) 컨테이너** — 서버 `probeDurationSec`(`src/lib/whisper/pipeline.ts:134-143`)가 `format=duration`을 읽는데, m4a는 moov에 정확한 길이가 있고 ADTS(`.aac`)는 비트레이트로 **추정**한다. 실측(§8-1-5): 37.5초 원음 → m4a `37.500000`, ADTS `37.649008`(+0.4%). 이 값이 그대로 과금 분(`route.ts:169 chargeMinutes = durationSec/60`)과 60분 상한 판정(`route.ts:150`)에 쓰인다.
4. **일시정지/재개/취소/상태 조회**와 `bitRate`·`sampleRate` 옵션이 있다(정의 파일 `StartRecordingOptions`). tchvu3는 파라미터 고정(96k/44.1k), mozartec는 옵션 없음.
5. 저장소가 살아 있다(2026-09-15 push, open 0). 단 **7.x 라인은 동결**이다 — Cap 8로 옮겨가며 8.x만 갱신 중. 이것은 세 후보 공통(tchvu3 7.0.6·mozartec 7.1.0 모두 2025-06 이후 정지)이라 선정 기준이 못 된다. VoiceVault가 Capacitor 8로 올리는 날 §8-1-2 표 전체를 함께 올린다.
6. 라이선스 MPL-2.0 — 파일 단위 카피레프트. 수정 없이 의존성으로 쓰는 한 VoiceVault 코드에 영향 없음.

플러그인 이름은 `CapacitorAudioRecorder` → 웹 코드는 `window.Capacitor.Plugins.CapacitorAudioRecorder.{startRecording,pauseRecording,resumeRecording,stopRecording,cancelRecording,getRecordingStatus,checkPermissions,requestPermissions}`로만 만진다. **이것이 import 없이 되는 근거**: Capacitor 7 `JSExport.getPluginJS()`(`@capacitor/android/…/JSExport.java:64-91`)가 네이티브에 등록된 **모든** 플러그인에 대해 `w.Capacitor.Plugins['<id>']` 객체와 메서드·`addListener`를 WebView에 주입한다 — TheMeal `bridge.ts`가 `Plugins.Browser`·`App`을 import 없이 쓰는 것과 같은 메커니즘이고, 서드파티 플러그인이라고 다르지 않다.

**Android 6(API 23) 기기 주의**: `MediaRecorder.pause()`는 API 24+. minSdk 23(siblings `variables.gradle`)에서 API 23 기기가 일시정지를 누르면 예외. 사용자 기기는 Android 11+(bjj 매니페스트 주석)라 실사용 영향 없음 — 일시정지 버튼은 `getRecordingStatus`로 상태만 보고 노출하되, 실패 시 reject를 UI 오류로 흡수한다.

#### 8-1-4. 폴백 — 플러그인 없이 WebView `MediaRecorder`(설치가 실패할 때만)

Capacitor 7.6.9 `BridgeWebChromeClient.onPermissionRequest()`(:102-124)는 페이지가 `getUserMedia({audio:true})`를 부르면 `RECORD_AUDIO`+`MODIFY_AUDIO_SETTINGS`를 런타임 요청한 뒤 `request.grant()`한다. 콜백(:59-67)이 **모든 권한의 AND**를 취하므로 매니페스트에 두 권한이 **모두** 선언돼 있어야 한다. `Bridge.onPause()`(`Bridge.java:1367-1377`)는 플러그인에 알릴 뿐 WebView 타이머를 멈추지 않는다. 즉 `navigator.mediaDevices.getUserMedia` → `new MediaRecorder(stream,{mimeType:'audio/webm;codecs=opus'})` → Blob → `File('….webm')`(`.webm`은 `ALLOWED_EXT`에 있음, `route.ts:40`)으로 플러그인 0개 구현이 가능하다.

채택하지 않는 이유: (a) 녹음이 **WebView 메모리에만** 있다 — OAuth 딥링크의 `location.replace`, OS의 WebView 회수, 어떤 이유든 페이지가 다시 로드되면 통째로 사라진다(플러그인은 파일이 캐시에 남는다); (b) §8-4의 백그라운드 마이크 제한은 똑같이 받는다; (c) `MODIFY_AUDIO_SETTINGS`가 추가로 필요하다; (d) 웹 브라우저에서도 동작해 "네이티브에서만 노출" 원칙과 범위가 섞인다. **capgo 설치가 미러에서 실패할 때의 대안으로만** 남긴다.

#### 8-1-5. ffprobe 실측 (이 호스트 `ffmpeg 4.4.2`, 37.5초 사인파)

| 입력 | `ffprobe -show_entries format=duration` | 비고 |
|---|---|---|
| ADTS `.aac` 96k (tchvu3 방식) | `37.649008` | 비트레이트 추정, +0.4% |
| m4a 96k faststart | `37.500000` | 정확 |
| **m4a 64k mono, moov 뒤쪽**(Android `MediaRecorder`와 같은 배치) | `37.500000`, **311,287 B** | 60분 환산 ≈ **28.5 MiB** |
| 위 m4a를 60%에서 절단(프로세스 강제 종료 모사) | **`moov atom not found` — 실패(exit 1)** | §8-4-3 |
| ADTS를 60%에서 절단 | `22.589370`(성공) | ADTS는 절단에 강함 |

moov 오프셋 304,064 / 파일 311,287 — Android `MediaRecorder`도 `stop()` 때 moov를 뒤에 쓴다. 따라서 **녹음 도중 앱 프로세스가 죽으면 m4a는 복구 불가**다(tchvu3의 ADTS는 살아남는다). 이 한 가지는 tchvu3의 장점이지만, 프로세스가 죽으면 플러그인 상태·JS 상태도 함께 죽어 어느 쪽도 "이어서 업로드"를 못 한다. §8-4의 keep-awake로 발생 빈도 자체를 낮추는 것으로 MVP 수용 — 사용자에게 "녹음 중 앱을 강제 종료하면 녹음이 사라집니다"를 UI에 명시.

### 8-2. 녹음 파일 → 기존 업로드 파이프라인 연동 설계

#### 8-2-1. 기존 계약 (실제 코드, 변경하지 않는다)

`src/app/api/recordings/route.ts` `POST`(:70-195): `multipart/form-data`에서 `file`(**필수**, `File` 인스턴스·size>0, :74-78), 선택 `title`(없으면 `path.parse(file.name).name`, NFC 정규화, :88-90), `notebookId`(소유권 검증, :92-103), `numSpeakers`(1~20, :105-116). 크기 상한 `MAX_UPLOAD_MB` 기본 500(:37-38, :81-86). 확장자는 `ALLOWED_EXT`(`.wav .mp3 .m4a .webm .ogg .aac .flac .mp4`) 아니면 `.m4a`로 폴백(:40-48). 저장 후 `ffprobe`로 길이 확인 — 실패 시 400·파일 삭제(fail-closed, :140-148), `MAX_RECORDING_MIN`(60, `pipeline.ts:66`) 초과 시 400·**파일 삭제**(:150-157), `checkAndCharge(STT, 분)`(:169-175), `runTranscriptionPipeline` fire-and-forget(:179-187), 201 `{id}`(:189). 파이프라인은 어떤 입력이든 16kHz mono WAV로 정규화한다(`pipeline.ts:145-148`) — 녹음 출처를 알 필요가 없다는 §4 전제가 코드로 확인된다.

`src/app/(main)/recordings/upload/page.tsx`: `file` 상태(:26), `handleSubmit`(:52-81)이 `FormData`에 `file`/`title`/`numSpeakers`/`notebookId`를 넣어 `fetch('/api/recordings')`(:69) 후 `/recordings/<id>`로 이동(:75). 실패 시 `setError`만 하고 `file` 상태는 유지된다(:71-73) → 재시도 가능.

nginx `voice.미라클펭귄.com.conf`: `client_max_body_size 512m`(:21), `proxy_read_timeout 600s`(:36). 미들웨어는 `/api/*`를 매처에서 제외(`src/middleware.ts:45`)하므로 API 인증은 라우트의 `auth()`(쿠키) 뿐이다.

#### 8-2-2. 연동 경로 — 기존 엔드포인트 재사용, 별도 업로드 경로 없음

```
[네이티브]  Plugins.CapacitorAudioRecorder.startRecording({ bitRate: 64000, sampleRate: 44100 })
            … (KeepAwake.keepAwake(), 경과 타이머, 59:00 자동 정지)
            const { uri, duration } = await stopRecording()
                 // uri = 'file:///data/user/0/com.miraclepenguin.voicevault/cache/capacitor-audio-recorder/recording-20260918-143000.m4a'
[웹 JS]     const src  = window.Capacitor.convertFileSrc(uri)
                 // = 'https://voice.xn--lh0b87pnudm10a4vd.com/_capacitor_file_/data/user/0/…/recording-….m4a'
            const blob = await (await fetch(src)).blob()          // 동일 출처 — CORS 없음
            const file = new File([blob], `녹음 ${yyyy-MM-dd HH-mm}.m4a`, { type: 'audio/mp4' })
            onRecorded(file)   → 업로드 페이지의 setFile(file)     // page.tsx:26
[기존]      사용자가 제목/노트북/화자 수 입력 → 기존 handleSubmit → POST /api/recordings → 201 → /recordings/<id>
```

`convertFileSrc`가 **같은 출처**를 돌려주는 근거: `Bridge.java:645-646`이 `server.url`이 있으면 `localUrl = appUrlConfig`로 두고, `:1034`가 그 값을 `window.WEBVIEW_SERVER_URL`로 주입하며, `native-bridge.js:168-181 convertFileSrcServerUrl`이 `file://` 접두를 `<WEBVIEW_SERVER_URL>/_capacitor_file_`로 바꾼다. 요청은 `WebViewLocalServer.shouldInterceptRequest`(:210, `isLocalFile` :236-239가 **경로만** 보고 판정)가 가로채 `protocolHandler.openFile(path)`(:682)로 파일 바이트를 스트리밍한다 — 카메라 사진을 `<img src>`로 보여 주는 표준 Capacitor 메커니즘 그대로다. `server.url`은 반드시 퓨니코드(`https://voice.xn--lh0b87pnudm10a4vd.com`)로 적어야 이 출처 비교가 맞는다(§3-1).

이 설계로 **바뀌지 않는 것**: 서버 라우트, 스키마, 파이프라인, 과금, 웹 브라우저 사용자의 화면·번들(§8-2-3).

#### 8-2-3. UI 배치와 "웹에 죽은 코드 안 싣기"

- 새 클라이언트 컴포넌트 `src/components/recordings/NativeRecorder.tsx`(이름은 Developer 재량)를 **`/recordings/upload` 페이지 안에** 둔다. 별도 라우트를 만들지 않는 이유: 제목·노트북·화자 수 입력과 제출 로직을 그대로 쓰기 위해서다. 기존 `<input type=file>`(:93-98)은 그대로 남긴다(앱에서도 기존 파일 업로드가 가능해야 한다). 주입된 `File`은 `<input>`에 반영되지 않으므로 선택된 파일명·길이를 별도 텍스트로 보여 준다.
- 노출 조건은 `isNativeApp()`(TheMeal `bridge.ts` `getBridge()?.isNativePlatform?.() === true`)을 **`useEffect` 안에서** 평가해 상태로 올린다 — SSR/hydration 시점엔 `window`가 없어 초기값 false, 마운트 후 true. 렌더 중 `window`를 직접 읽으면 hydration mismatch.
- 플러그인 접근은 전부 `src/lib/native/bridge.ts`(TheMeal 이식본)에 `getRecorder()`/`getKeepAwake()` 형태로 추가하고, 컴포넌트는 그 함수만 부른다. `@capacitor/*`·`@capgo/*` import **0건**(Reviewer 항목 4의 판정 기준: `grep -rn "from '@capacitor\|from '@capgo" src/`가 비어야 한다).
- 녹음 파일 정리: 업로드 201 뒤 캐시 파일은 OS가 관리하는 `cacheDir`에 남는다(파일당 ~28MB). 즉시 지우고 싶다면 `cancelRecording()`을 stop **이후**에 부르면 마지막 `outputFile`을 지운다(`:150-160`, `releaseRecorder()`가 `outputFile`을 null로 만들지 않아서) — 문서화되지 않은 부수효과라 **의존하지 않기를 권고**. 캐시에 두는 쪽이 단순하고, 업로드 실패 시 재시도(§8-2-1)에도 유리하다.

#### 8-2-4. 파라미터·상한

| 항목 | 값 | 근거 |
|---|---|---|
| `bitRate` | **64000** | 음성 STT용. 실측 64k mono = 311,287 B/37.5 s → 60분 ≈ 28.5 MiB. 기본 192000이면 ≈ 86 MB — 파이프라인이 16 kHz mono로 재인코딩하므로(`pipeline.ts:145-148`) 낭비 |
| `sampleRate` | 44100 | 세 플러그인 공통 기본값(하드웨어 인코더 호환이 검증된 값). 16000은 AAC-LC 스펙상 가능하나 기기별 인코더 지원을 실측한 적 없어 채택 안 함 |
| 채널 | mono | capgo는 `setAudioChannels`를 호출하지 않음 → `MediaRecorder` 기본 1채널 |
| 클라이언트 자동 정지 | **59:00** (`MAX_RECORDING_MIN*60 - 60`) | 서버는 3600초 초과 시 400과 함께 **파일을 지운다**(`route.ts:150-157`). 60분 녹음이 3600.02초로 프로브되면 한 시간짜리 녹음을 통째로 잃는다. 정지 30초 전부터 카운트다운 표시 |
| 업로드 크기 | 최대 ~30 MB | `MAX_UPLOAD_MB` 500, nginx 512m — 여유 |
| 파일명 | `녹음 <yyyy-MM-dd HH-mm>.m4a` | `title` 미입력 시 서버가 이 이름을 제목으로 쓴다(`route.ts:89-90`) |

### 8-3. `RECORD_AUDIO` 권한 흐름과 거부 UX

- `AndroidManifest.xml`: `<uses-permission android:name="android.permission.RECORD_AUDIO" />` + `<uses-feature android:name="android.hardware.microphone" android:required="false" />`. `required=false`인 이유는 TheMeal 카메라와 동일 — 마이크 없는 기기(태블릿 일부)도 기존 파일 업로드는 써야 한다. 플러그인의 자체 매니페스트는 비어 있어(tarball 확인) 앱이 선언하지 않으면 요청 자체가 실패한다.
- 흐름: 「녹음 시작」 탭 → `checkPermissions()` → `recordAudio`가
  - `granted` → `startRecording()`
  - `prompt` / `prompt-with-rationale` → 한 줄 안내("회의를 녹음하려면 마이크 권한이 필요합니다") 후 `requestPermissions()` → 결과 재판정
  - `denied` → **재요청 버튼을 띄우지 않는다**(Android 11+는 2회 거부 후 시스템 다이얼로그가 더 이상 뜨지 않아 `requestPermissions()`가 즉시 denied를 돌려준다). 대신 "설정 > 애플리케이션 > 보이스저장소 > 권한 > 마이크 허용" 경로를 텍스트로 안내. Capacitor 코어에는 앱 설정 화면을 여는 API가 없고 별도 플러그인 추가는 이번 범위 밖.
- `startRecording()`은 권한이 없으면 스스로 요청한다(:207-222)지만, UX 문구를 우리가 제어하려면 위처럼 `checkPermissions`를 먼저 부른다.
- 권한 상태와 무관하게 **웹 브라우저 사용자에게는 권한 요청이 절대 발생하지 않는다** — 컴포넌트 자체가 네이티브에서만 마운트되므로(§8-2-3).

### 8-4. 화면 꺼짐·백그라운드 전환 — 정적 분석 결론과 실기기 확인 항목

#### 8-4-1. 플랫폼 제약 (공식 문서 인용)

- Android 9 동작 변경(developer.android.com `about/versions/pie/android-9.0-changes-all`): *"If your app is running in the background on a device running Android 9 … **Your app cannot access the microphone or camera.**"* 해법은 *"use a foreground service"* 뿐.
- FGS 유형(`develop/background-work/services/fgs/service-types`, Microphone 절): Android 14(API 34)부터 `android:foregroundServiceType="microphone"` 선언과 `FOREGROUND_SERVICE_MICROPHONE` 권한이 **필수**이며, *"you cannot create a `microphone` foreground service while your app is in the background."* 즉 백그라운드 녹음은 녹음 시작 시점(포그라운드)에 FGS를 띄워 둬야만 가능하다.
- 세 후보 플러그인 어디에도 `startForeground`/`Service`가 없다(§8-1-1 grep). Capacitor `Bridge.onPause`는 WebView를 멈추지 않지만(§8-1-4) 마이크는 OS가 끊는다.

따라서 **화면이 꺼지거나(=Activity 정지) 다른 앱으로 가면 마이크 입력이 끊길 것으로 예상**된다. 관측되는 증상이 "무음이 계속 녹음됨"인지 "녹음이 중단/오류"인지는 문서가 규정하지 않으므로 **실기기에서 확인**한다(§8-10 T-5). 시스템 화면 꺼짐 타임아웃은 보통 30초~2분이라, 아무 조치 없이는 **35분 회의 녹음 자체가 성립하지 않는다.**

#### 8-4-2. 이번 라운드 조치

1. **`@capacitor-community/keep-awake@7.1.0`** — 녹음 상태가 `RECORDING`/`PAUSED`인 동안 `keepAwake()`, stop/cancel/언마운트에서 `allowSleep()`. 구현은 `Window.addFlags(FLAG_KEEP_SCREEN_ON)`(`KeepAwakePlugin.java:19,29`)이라 **추가 권한 없음**(매니페스트 비어 있음). 이것으로 "탁자 위에 놓고 녹음"이 성립한다.
2. UI 고정 문구: "녹음 중에는 화면을 끄거나 다른 앱으로 이동하지 마세요 — 마이크가 끊깁니다." + 앱을 강제 종료하면 파일이 복구되지 않는다는 문구(§8-1-5).
3. `document.visibilitychange`로 hidden 구간을 기록해 복귀 시 "N분 M초 동안 화면을 벗어났습니다 — 그 구간은 녹음되지 않았을 수 있습니다" 배너. 녹음을 자동 중단하지는 않는다(사용자가 판단).
4. 전화 수신 중 동작(마이크를 통화가 가져감)은 실기기 확인 항목(T-6). capgo Android는 `OnErrorListener`가 없어 이벤트로 알 수 없다 — `getRecordingStatus()`를 주기 폴링해 `INACTIVE`로 바뀌면 UI에 반영.

**후속 라운드 후보(이번 범위 밖)**: microphone 타입 FGS를 띄우는 얇은 커스텀 플러그인(Java 100~150줄, `FOREGROUND_SERVICE`+`FOREGROUND_SERVICE_MICROPHONE`+알림 채널). 실기기 결과가 "무음 녹음"이면 우선순위를 올린다.

#### 8-4-3. 잔여 위험 (수용)

프로세스 강제 종료 시 m4a 복구 불가(§8-1-5). 발생 경로는 (a) 사용자가 앱을 스와이프 종료, (b) OS 메모리 회수. keep-awake로 포그라운드를 유지하는 동안 (b)의 확률은 낮다.

### 8-5. `android:allowBackup` → **`false`**

§3-4는 "VoiceVault는 localStorage가 아니라 httpOnly 쿠키라서 bjj의 우려가 적용되지 않을 수 있다"는 가설을 세웠다. **그 가설은 틀렸다 — 판단 축이 다르다.** `httpOnly`는 JS 접근을 막을 뿐 디스크 저장 위치와 무관하다. 근거 사슬:

1. VoiceVault 세션 = `voicevault_session` 쿠키(`src/lib/jwt.ts:16`), 30일 JWT(`:36`, `:48`), `httpOnly+secure+sameSite=lax`(`:55-59`), 발급 `src/lib/session.ts:28-30`, 검증 `src/lib/auth.ts:27`·`src/middleware.ts`. **30일짜리 로그인 자격증명이 기기 디스크에 있다**는 점은 bjj의 localStorage JWT와 같다.
2. WebView는 세션 쿠키까지 디스크에 영속한다 — Chromium `android_webview/browser/aw_browser_context.cc:580-594` (`persist_session_cookies = true`, `GetCookieStorePath()`).
3. 그 디스크 위치 = WebView 데이터 디렉터리 = `Context.getDir("webview", MODE_PRIVATE)` — Chromium `base/android/…/PathUtils.java:114`(`appContext.getDir(sDataDirectorySuffix, …)`), `android_webview/…/AwBrowserProcess.java:26,67`(`WEBVIEW_DIR_BASENAME = "webview"`). AOSP `ContextImpl.java:3374-3377`은 `getDir`이 `"app_" + name`으로 만든다 → `/data/data/com.miraclepenguin.voicevault/app_webview/`. (bjj의 localStorage도 같은 트리 `app_webview/Default/Local Storage/`에 있다 — 두 프로젝트의 노출면은 **동일한 디렉터리**다.)
4. Android Auto Backup 문서(`identity/data/autobackup`) 원문: *"By default, Auto Backup includes files in most of the directories … Files saved to your app's internal storage and accessed by `getFilesDir()` or **`getDir(String, int)`**"*; 제외는 `getCacheDir()`·`getCodeCacheDir()`·`getNoBackupFilesDir()` 뿐. 기본값 `allowBackup="true"`, *"You can disable backups by setting `android:allowBackup` to `false`. You might want to do this if … your app deals with sensitive information."*

결론: `true`로 두면 30일 세션 쿠키가 Google Drive 백업(Android 9+는 기기 잠금으로 E2E 암호화)으로 기기 밖에 복사된다. 반대급부는 **없다** — 이 앱은 "껍데기"라 복원할 로컬 상태가 없고, 녹음 임시 파일은 `cacheDir`(원래 제외 대상)에 있다. bjj의 판정(`false`, Reviewer LOW)을 **같은 결론·다른 근거**로 따른다. 매니페스트 주석은 "쿠키 저장소(app_webview)가 Auto Backup 대상이라"로 적는다(bjj 주석을 그대로 복사하면 근거가 틀린다). 주석에 `--`를 쓰지 말 것(§3-1).

부가: Android 12+에서는 일부 제조사에서 `allowBackup="false"`가 **기기 간 직접 전송(D2D)은 막지 않는다**(같은 문서). D2D는 두 기기를 물리적으로 쥔 사용자 본인만 가능하므로 수용. `dataExtractionRules`로 더 조일 수 있으나 단순성 우선으로 이번엔 적용하지 않는다(Developer 재량).

### 8-6. 딥링크 — 스킴 `voicevault`, intent-filter **`host="auth"` 제한**

- 서버가 보내는 주소는 `voicevault://auth/callback?code=…`와 `voicevault://auth/callback?error=…`(TheMeal `callback/route.ts:69-96` 이식) 두 가지뿐이고, 둘 다 authority가 `auth`다. Android `<data android:host>`는 URI authority와 비교하므로 `<data android:scheme="voicevault" android:host="auth" />`가 정확히 이 둘만 받는다. bjj가 `bjjapp://auth/callback`+`host="auth"`로 실기기 로그인을 통과했다(bjj 매니페스트, 2026-09-14).
- 제한하는 이유: (1) 앞으로 생길 `voicevault://share/…` 같은 다른 딥링크가 로그인 수신부를 콜드스타트시키지 않도록 **필터가 서버가 실제로 내는 것만 주장**하게 한다; (2) 웹 쪽 파서(TheMeal `bridge.ts` `authCodeFromDeepLink` — `url.host`와 `pathname` 둘 다 확인, §3-1)와 매니페스트가 같은 계약을 말한다. 비용은 0 — TheMeal처럼 열어 둬서 얻는 것이 없다.
- 제한이 **막지 못하는 것**: 스킴 하이재킹. 다른 앱이 같은 scheme+host를 선언할 수 있다. Reviewer 항목 2는 bjj와 같은 기준(LOW 수용)으로 본다 — 사이드로드 전용 단일 사용자 기기에 악성 앱이 이미 깔려 있어야 하고, 코드는 60초·1회용이며, 같은 필터를 두 앱이 주장하면 Android가 일반적으로 앱 선택 대화상자를 띄워 사용자가 알아챈다. 선택적 강화(이번 범위 밖): `app-exchange`에 PKCE식 verifier 결합, 또는 Android App Links(https+`assetlinks.json`, 디버그 서명 지문 게시 필요).
- env `APP_DEEP_LINK_SCHEME=voicevault`(RFC 3986 스킴 문법 검증은 TheMeal `config.ts:49-62` 이식). `.env.example`에 키 추가. 자매 앱과 충돌 없음(`bjjapp`/`themeal`/`voicevault`).
- Google Cloud Console **변경 불필요**: 인가는 Custom Tab에서 서버 콜백(`OAUTH_CALLBACK_BASE`)으로 돌아오므로 redirect URI가 그대로다.

### 8-7. 패키지 ID `com.miraclepenguin.voicevault` 확정

- 관례 확인: `TheMeal/android/app/build.gradle:4,7` `namespace`/`applicationId` = `com.miraclepenguin.themeal`, `bjj-trainning/mobile/android/app/build.gradle:4,7` = `com.miraclepenguin.bjj`. 세 번째 세그먼트는 프로젝트 영문 단축명(소문자, 구분자 없음) — `voicevault` 적합, Java 패키지 식별자 규칙 위반 없음.
- `strings.xml`(두 프로젝트 동일 패턴): `app_name`=`보이스저장소`, `title_activity_main`=`보이스저장소`, `package_name`=`custom_url_scheme`=`com.miraclepenguin.voicevault`. 한글 `app_name`은 bjj(`BJJ 훈련일지`)로 빌드·설치가 검증됐다. `capacitor.config.ts`의 `appName: '보이스저장소'`가 `npx cap add android` 시 이 값을 만든다.
- 한 기기에 세 앱이 공존해야 하므로 충돌 여부를 확인했다: 패키지 ID·`${applicationId}.fileprovider` authority(TheMeal 매니페스트 `<provider>`)·딥링크 스킴 모두 상이. **다른 ID를 써야 할 사유 없음.** 첫 설치 뒤 ID를 바꾸면 다른 앱으로 취급돼 세션이 사라지므로 지금 확정한다.

### 8-8. 사용자 확인 필요 — 1회용 코드(`AppAuthCode`) 저장소: 스키마 변경 여부

§3-2가 "그대로 이식"이라 한 TheMeal 패턴은 **DB 테이블**이다: `TheMeal/prisma/schema.prisma:562-572 model AppAuthCode { code @id, userId, expiresAt, usedAt, createdAt }`, 소각은 `updateMany(where: usedAt=null AND expiresAt>now)` 한 번의 조건부 UPDATE(`src/lib/auth/oauth/app-code.ts:63-75`, 영향 행 1일 때만 통과 — 동시 교환 경쟁 조건 차단). 1:1 이식이면 VoiceVault 스키마 변경 → 라이브 DB에 `prisma db push` → §5 Developer의 "원칙적으로 없어야 한다"와 충돌한다. 두 선택지:

| | A. 프로세스 내 저장소 (**권고**) | B. TheMeal 1:1 (Prisma 모델) |
|---|---|---|
| 스키마 변경 | 없음 | `AppAuthCode` 추가, `prisma db push`, 배포 순서 문서(task-038 방식) |
| 1회용·TTL·추측 불가 | `randomBytes(32)` hex 64자, 60초, **읽는 순간 `Map.delete`** — Node 단일 스레드라 원자적. 만료 지연 정리 | 동일(검증된 구현) |
| 전제 | pm2 `instances: 1`(`ecosystem.config.js:64`). `completeRateLimit.ts`·`previewRateLimit.ts`가 이미 같은 전제로 보안 카운터를 메모리에 둔다 | 다중 인스턴스·재시작에도 안전 |
| 재시작 영향 | 60초 창 안에 재시작하면 그 로그인 1회 실패 → 사용자가 다시 탭 | 없음 |
| 구현 주의 | 저장소를 **`globalThis`에 앵커**(`src/lib/db.ts:10-13` Prisma 싱글턴과 같은 이유 — 콜백 라우트와 교환 라우트가 다른 번들에서 같은 모듈을 각각 인스턴스화할 가능성을 배제) | — |

A를 권고하는 이유: 60초 살다 사라지는 행을 위해 운영 DB 스키마를 건드릴 이유가 없고, 프로젝트가 이미 같은 토폴로지 전제를 받아들였다. **다만 Leader가 "스키마 변경 없음"을 전제로 세운 계획과, 검증된 참조 구현(B)이 갈리는 지점이므로 사용자 선택.** B를 고르면 `prisma db push` 승인과 배포 순서 문서를 함께 요청한다.

함께 이식해야 하는 곳(어느 안이든): 신규 사용자 초대 경로. VoiceVault 콜백은 신규 계정을 `/invite`로 보내고 `POST /api/auth/complete`가 계정을 만든다(`callback/route.ts:102-112`, `complete-gate.ts`). 앱에서는 이 화면이 **Custom Tab 안에서** 진행되므로 `complete` 라우트도 `platform=app`(pending 쿠키에 서명)이면 세션 쿠키 대신 코드 딥링크를 내야 한다(TheMeal `callback/route.ts:162 signPendingSignup(profile, nextPath, platform)` 참고). Owner는 이미 계정이 있어 이 경로를 타지 않지만, 깨진 채 두면 초대 사용자의 첫 앱 로그인이 조용히 실패한다 — QA T-8.

### 8-9. 버전 고정표 (Developer 인계)

```
dependencies:
  "@capacitor/core": "7.6.9"
  "@capacitor/app": "7.1.2"
  "@capacitor/browser": "7.0.5"
  "@capgo/capacitor-audio-recorder": "7.1.10"
  "@capacitor-community/keep-awake": "7.1.0"
devDependencies:
  "@capacitor/android": "7.6.9"
  "@capacitor/cli": "7.6.9"
```
`@capacitor/filesystem`·`@capacitor/share`·`@capacitor/status-bar`·`@capacitor/splash-screen`은 이번 라운드 **불필요**(TheMeal이 쓴 것은 그쪽 기능 때문). JDK 21, `targetSdk 35`, `adjustMarginsForEdgeToEdge: 'auto'`, `errorPath`, 퓨니코드 `server.url`은 §3-1 그대로.

### 8-10. 검증 샘플 (QA·Reviewer 인계 — 입력 → 기대 출력)

| # | 입력 | 기대 출력 | 판정 근거 |
|---|---|---|---|
| T-1 | 미러에서 `npm ls @capacitor/core @capgo/capacitor-audio-recorder @capacitor-community/keep-awake` | 세 패키지가 `7.x`, `ERESOLVE`/`invalid` 0건, `@capacitor/filesystem` 미설치 | §8-1-2 |
| T-2 | 앱에서 30초 녹음 → 정지 | `uri`가 `^file:///data/user/0/com\.miraclepenguin\.voicevault/cache/capacitor-audio-recorder/recording-\d{8}-\d{6}\.m4a$`; `fetch(convertFileSrc(uri))` **200**; `blob.size` 240 KB ± 25 %(64 kbps × 30 s); 업로드 후 DB `Recording.durationSec` = 30 ± 1, `status` → `DONE`; `UsageEvent` STT 1건 quantity ≈ 0.5 | §8-2 |
| T-3 | 마이크 권한을 시스템 설정에서 거부한 상태로 「녹음 시작」 | `checkPermissions().recordAudio === 'denied'` → 설정 경로 안내 문구, `startRecording` 미호출, 크래시·무한 대기 없음 | §8-3 |
| T-4 | 녹음 시작 후 아무 조작 없이 3분 방치 | 화면이 **꺼지지 않음**(keep-awake), 정지 시 `duration` ≈ 180,000 ms, 전사 결과에 3분 전 구간의 말이 있음 | §8-4-2 |
| T-5 | 녹음 중 전원 버튼으로 화면 끄기 2분 → 다시 켜기 → 정지 | **결과를 기록한다**(예상: 그 2분이 무음이거나 녹음 중단). 복귀 시 "화면을 벗어났습니다" 배너 표시. 이 결과가 후속 FGS 라운드의 착수 근거 | §8-4-1 |
| T-6 | 녹음 중 전화 수신 → 종료 | 상태 폴링이 `INACTIVE` 전환을 잡아 UI에 반영하거나, 계속 `RECORDING`이면 통화 구간 오디오 상태를 기록 | §8-4-2 |
| T-7 | 앱 완전 종료 상태에서 로그인(콜드 스타트 딥링크) | nginx 로그에 `/api/auth/google?platform=app` 307 → `/callback` 302 → **`/api/auth/app-exchange` 정확히 1회** 302 → `/recordings/upload` 200. 같은 코드 2회 교환 시도 없음(`useRef` 가드) | §3-2, §8-8 |
| T-8 | 초대 코드 미보유 신규 Google 계정으로 앱 로그인 | Custom Tab에 `/invite` → 코드 입력 → 앱으로 딥링크 복귀 후 로그인 상태. 실패 시 `oauth_error` 배너(조용한 실패 금지) | §8-8 |
| T-9 | 데스크톱 브라우저 `/recordings/upload` | 녹음 UI 미노출, 권한 프롬프트 없음, `grep -rn "from '@capacitor\|from '@capgo" src/` 0건 | §8-2-3 |
| T-10 | 59분 녹음(또는 `MAX_RECORDING_MIN=3` 임시 설정 후 2분) | 클라이언트가 상한 60초 전에 자동 정지, 업로드 400 없음, 파일 유실 없음 | §8-2-4 |

### 8-11. 미결 목록

1. ~~§8-8 저장소 선택(A/B)~~ → **2026-09-18 사용자 결정: B(TheMeal 1:1, Prisma `AppAuthCode` 모델).**
   Developer는 스키마 파일만 고치고, **`prisma db push` 실행 전 반드시 메인 세션에 보고 → 사용자
   승인**(task-038과 동일 게이트, §5 Developer 절·CLAUDE.md 원칙). 그 외 판정(플러그인·allowBackup·
   호스트 제한·패키지 ID·파라미터)은 Leader가 Analyst 판정에 위임한 사항이라 사용자 이견 없으면 확정.
2. T-5/T-6 실기기 결과에 따라 microphone FGS 커스텀 플러그인 라운드의 우선순위 결정.

## 9. Developer 구현 (2026-09-18)

> Analyst 사양(§8) 전수 이행. 아래 "산출물"은 전부 **미커밋 작업트리** 상태다(커밋 시점은
> Reviewer·QA 통과 후 Leader 판단). `prisma db push`·pm2 재기동·`git push`는 **하지 않았다.**

### 9-1. 산출물

**Capacitor 셸 (§8-7·§3-1·§3-3)**

| 파일 | 내용 |
|---|---|
| `capacitor.config.ts` (신규, 루트) | `appId=com.miraclepenguin.voicevault` · `appName=보이스저장소` · `webDir=public/app-shell` · `server.url=https://voice.xn--lh0b87pnudm10a4vd.com`(퓨니코드) · `androidScheme='https'` · `cleartext:false` · `errorPath:'index.html'` · `android.adjustMarginsForEdgeToEdge:'auto'` |
| `public/app-shell/index.html` (신규) | 서버 미도달 시에만 보이는 안내 화면. 플러그인 접근 0건, 다크모드 대응 |
| `android/` (신규 58파일) | `npx cap add android`를 **미러에서** 실행 → NFS로 손으로 복사(§6 왕복 관례). `build/`·`.gradle/`·`local.properties`·`.idea/` 제외 |
| `scripts/sync-local.sh` (수정) | `capacitor.config.ts` 복사 + `android/` rsync 블록(`--filter 'P'`로 build·.gradle·local.properties·.idea 보호) 추가 |
| `scripts/build-apk.sh` (신규) | 동기화 → (필요시) npm install → `npx cap sync android` → `gradlew assembleDebug`. **gradle 출력은 로그 파일로만**(SIGPIPE 회피), `JAVA_HOME`은 JDK 21 고정 |
| `package.json` (수정) | §8-9 버전표를 **캐럿 없이 정확 버전**으로 고정. `apk:build`·`apk:icons` 스크립트 추가 |
| `.gitignore` (수정) | `/android/{build,app/build,capacitor-cordova-android-plugins/build,.gradle,local.properties,.idea}` + `*.keystore`·`*.jks` |

**브릿지 (§8-2-3)**

- `src/lib/native/bridge.ts` (신규) — `window.Capacitor` 전역만 본다. `getBridge`/`isNativeApp`/
  `openExternal`/`closeExternal`/`authCodeFromDeepLink`(host·pathname 양쪽 확인 — §3-1의 WHATWG 함정)/
  `authErrorFromDeepLink`/`onAuthDeepLink`(warm 리스너 + `getLaunchUrl` 콜드스타트 보정)/
  `getRecorder`/`getKeepAwake`/`toWebFileSrc`.
- `src/lib/native/useIsNativeApp.ts` (신규) — §9-2-1 참조.

**OAuth 앱 교환 (§3-2·§8-6·§8-8)**

- `prisma/schema.prisma` — `model AppAuthCode { code @id, userId, expiresAt, usedAt, createdAt }` +
  `@@index([expiresAt])` + `User.appAuthCodes` 역참조. **TheMeal `schema.prisma:562-572`와 동일 형태.**
- `src/lib/auth/oauth/app-code.ts` (신규) — `randomBytes(32)` hex 64자, TTL 60초,
  소각은 `updateMany(usedAt:null AND expiresAt>now)` **단일 조건부 UPDATE**(경쟁조건 차단, `count!==1`이면 실패).
  만료·재사용·미존재를 `null` 하나로 수렴(존재 여부 유출 방지). 발급 시 1시간 지난 행 비동기 정리.
- `src/lib/auth/oauth/next-path.ts` — `AuthPlatform`·`parsePlatform` 추가,
  `buildGoogleAuthHref(raw, platform='web')`. **웹 경로의 출력 문자열은 한 글자도 바뀌지 않는다**
  (기존 회귀 테스트가 그 형태를 고정하고 있어 의도적으로 `URLSearchParams`가 아닌 기존 조립 방식 유지).
- `src/lib/auth/oauth/state.ts` — 서명된 state에 `platform` 포함, `StateCheckResult`에 노출.
- `src/lib/auth/oauth/pending.ts` — 대기 토큰(`pf`)에 `platform` 포함.
- `src/lib/auth/oauth/config.ts` — `getAppDeepLinkScheme()`(RFC 3986 문법 강제, 오타는 기본값 수렴) +
  `buildAppCallbackDeepLink({code|error})`.
- `src/app/api/auth/google/route.ts` — `?platform=` → 서명 state.
- `src/app/api/auth/google/callback/route.ts` — `deepLinkRedirect()`(`NextResponse.redirect` 대신
  **raw `Location:` 302** — §3-2), `loginRedirect()`/`failRedirect()`가 platform으로 갈라짐.
  **state 검증 실패 전 단계의 오류는 web으로 수렴**(앱이라는 근거가 서명으로 확인되기 전이므로).
- `src/app/api/auth/app-exchange/route.ts` (신규) — 코드 소각 → 세션 쿠키 → `sanitizeNextPath(next)`로 302.
- `src/app/api/auth/complete/route.ts` — `pending.platform==='app'`이면 세션 쿠키 대신
  `appRedirect`(딥링크) 반환 (§8-8 "함께 이식해야 하는 곳" = T-8 경로).
- `src/app/(auth)/invite/page.tsx` — `data.appRedirect`가 있으면 `location.replace`로 앱 복귀.
- `src/app/(auth)/login/AppDeepLink.tsx` (신규) — 수신부. `useRef` 중복 소비 가드,
  `closeExternal()` 후 **`fetch`가 아니라 `location.replace`**로 교환(§3-2).
- `src/app/(auth)/login/GoogleLoginButton.tsx` (신규) — 기존 인라인 `<a>`를 그대로 옮겨 마크업·클래스·
  접근성 이름 유지(기존 `login/__tests__/page.test.tsx` 무변경 통과). 네이티브면 Custom Tab, 실패 시 폴백.
- `src/app/(auth)/login/page.tsx` — 위 둘을 조립. `app_code_invalid` 오류 문구 추가.
- `.env.example` — `APP_DEEP_LINK_SCHEME=voicevault` 항목과 설명 추가. **`.env` 자체는 손대지 않았다**
  (기본값이 `voicevault`라 값 없이도 동작 — 배포 시 추가 설정 불필요).

**네이티브 녹음 (§8-1 ~ §8-4)**

- `src/components/recording/NativeRecorder.tsx` (신규) — `bitRate 64000`/`sampleRate 44100`,
  자동정지 **59:00**(30초 전 카운트다운), 권한 흐름(§8-3: `prompt*`면 1회 요청, `denied`면 **재요청
  버튼 없이** 설정 경로 안내), `KeepAwake` on/off, `document.visibilitychange` 이탈 배너,
  `getRecordingStatus` 2초 폴링(전화 수신 등 `INACTIVE` 감지), 정지→`convertFileSrc`→**동일출처 fetch**
  →`File('녹음 yyyy-MM-dd HH-mm.m4a', {type:'audio/mp4'})`→`onRecorded`. 모든 버튼 `TOUCH_TARGET`(44px).
- `src/app/(main)/recordings/upload/page.tsx` — 네이티브일 때만 위 패널을 마운트하고 결과 `File`을
  기존 `file` 상태에 주입. 기존 `<input type=file>`·제출 로직·**서버 라우트는 무변경**.

**아이콘 (§2)**

- `scripts/gen-app-icons.mjs` (신규) — 도안(`ART()`)·색이 **유일한 원본**. 적응형 전경/배경 +
  밀도 5종 × 4파일(`ic_launcher`·`_round`·`_foreground`·`_monochrome`) + 스플래시 단색화 +
  참조용 `docs/brand/app-icon.svg`를 한 번에 생성. `npm run apk:icons`로 **기계적 재실행 가능**.
- 적응형 배경은 `drawable/ic_launcher_background.xml`(shape+gradient). **벡터 그라디언트는 API 24+**라
  minSdk 23을 위해 `<shape>`를 썼다.
- 안전 영역 실측: 도안 half-diagonal 308.9 × `FG_SCALE 0.095` ≈ **29.3 < 33**(66dp 안전원 반지름).
  합성 렌더로 육안 확인 완료(전경이 안전원 안에 완전히 들어옴).

### 9-2. Analyst 사양에서 벗어난 점 (전부 사양의 목적은 유지)

1. **`isNativeApp()`을 `useEffect`+`setState`가 아니라 `useSyncExternalStore`로 읽는다**
   (`src/lib/native/useIsNativeApp.ts`). §8-2-3은 TheMeal처럼 `useEffect` 안에서 평가해 상태로 올리라고
   했는데, **이 프로젝트의 eslint가 `react-hooks/set-state-in-effect`를 error로 잡는다**(TheMeal에는 없는
   규칙). `useSyncExternalStore(subscribe, getSnapshot, getServerSnapshot=false)`는 같은 hydration 보증을
   주면서 마운트 후 여분 렌더가 없다. 계약(서버·hydration 시점 false → 이후 실제 값)은 동일.
2. **`scripts/sync-local.sh`에 `prisma/` 동기화 블록을 함께 추가했다**(계획 범위 밖). VoiceVault의 이
   스크립트에는 원래 `prisma/`가 없어서, **task-038 배포 때 미러의 `schema.prisma`가 신규 모델을 모르는
   상태로 남아 배포 담당이 손으로 `prisma generate`를 다시 돌린 전례**가 있다(20-Log 2026-09-18). 이번
   라운드도 스키마를 바꾸므로 같은 사고가 예약돼 있었다. TheMeal `sync-local.sh`와 동일한 형태로 추가했다.
3. **`windowSoftInputMode="adjustResize"`를 처음부터 넣었다.** §3-1은 IME 문제를 "실기기에서 새로 확인"
   대상으로 남겼지만, 업로드 폼에 입력창이 여럿이라 기본값으로 두면 첫 실기기 테스트가 확실히 막힌다.
   bjj가 2차 라운드에서 추가한 `MainActivity.java` 커스텀 inset 리스너는 **넣지 않았다** — 그건 실측
   결과가 나온 뒤 판단할 일이다(선 가정 금지).
4. **녹음 중 화면을 떠났다 돌아왔을 때의 "orphan" 처리**를 추가했다(사양에 없음). 이 화면을 벗어나면
   JS 상태는 사라지지만 네이티브 레코더는 **마이크를 켠 채 계속 돈다.** 마운트 시 `getRecordingStatus()`로
   감지해 "정지하고 가져오기 / 버리기"를 고르게 한다. 조용히 두면 사용자가 회복할 수단이 없다.
5. **캐시 파일 정리는 하지 않는다** — §8-2-3 권고 그대로(`cancelRecording()`의 문서화되지 않은 부수효과에
   의존하지 않는다). 업로드 실패 시 재시도에도 그쪽이 유리하다.

### 9-3. 검증 결과 (실행 근거)

| 항목 | 결과 |
|---|---|
| **T-1** `npm ls` (미러) | `@capacitor/core|android|cli 7.6.9` · `app 7.1.2` · `browser 7.0.5` · `@capgo/capacitor-audio-recorder 7.1.10` · `@capacitor-community/keep-awake 7.1.0`, `ERESOLVE`/`invalid` **0건**, `@capacitor/filesystem` **미설치** ✅ |
| **T-9(정적 부분)** | `grep -rn "from '@capacitor\|from '@capgo\|require('@capacitor\|require('@capgo" src/` → **0건** ✅ |
| `npm run typecheck` | 오류 0 ✅ |
| `npm run lint -- src --ignore-pattern '**/__tests__/**'` | 오류 0 ✅ (기존 `__tests__` 27건은 이번 변경 이전부터 존재) |
| `npm test` | **131 suites / 1,644 passed / 1 skipped, 실패 0** ✅ (신규 테스트는 작성하지 않았다 — QA 영역) |
| `npm run build` | `✓ Compiled successfully`, `ƒ /api/auth/app-exchange` 라우트 등록 확인 ✅ |
| `npx cap add/sync android` | rc=0, 플러그인 4종 인식(keep-awake·app·browser·audio-recorder) ✅ |
| `gradlew assembleDebug` | **rc=0** — `app-debug.apk` **4,181,627 B**, md5 `b4f72658fb02dea8cac4bfd90cd415f2` ✅ |
| `aapt2 dump badging` | `package name='com.miraclepenguin.voicevault' versionCode=1 targetSdkVersion=35` · `application-label='보이스저장소'` · `uses-permission: RECORD_AUDIO` · `uses-feature-not-required: android.hardware.microphone` · `launchable-activity … label='보이스저장소'` ✅ |
| `aapt2 dump xmltree AndroidManifest.xml` | `allowBackup=false` · `launchMode=2`(singleTask) · `windowSoftInputMode=0x10`(adjustResize) · `data scheme="voicevault" host="auth"` ✅ |
| `apksigner verify --print-certs` | `Verifies` / v1·v2 true / `CN=Android Debug` (디버그 서명 사이드로드 전제 그대로) ✅ |
| APK 내부 | `assets/capacitor.config.json`의 `server.url`이 퓨니코드로 정확 · `res/mipmap-anydpi-v26/ic_launcher{,_round}.xml` + 밀도 5종 PNG + `res/drawable/ic_launcher_background.xml` 포함 ✅ |
| NFS ↔ 미러 `android/` | `diff -rq`(build·.gradle·local.properties·.idea 제외) **차이 0** ✅ |

**APK 위치**: `/home/brownjeon/.node-local/voicevault/android/app/build/outputs/apk/debug/app-debug.apk`
(미러에만 있다 — 산출물이라 NFS·git에 넣지 않았다. 재생성은 `npm run apk:build`.)

### 9-4. 검증하지 못한 것 / 차단된 것 (정직한 목록)

1. 🔴 **`prisma db push` 미실행 — 이 상태로 배포하면 앱 로그인이 500으로 죽는다.**
   `AppAuthCode` 테이블이 라이브 DB에 없다. §8-11·CLAUDE.md 게이트에 따라 **사용자 승인 후**
   `npx prisma db push` → 미러에서 `prisma generate` → `npm run build` → pm2 재기동 순서가 필요하다
   (task-038 배포지시서와 동일 형태). 웹 로그인은 이 변경의 영향을 받지 않는다(앱 분기에서만 테이블을 쓴다).
2. 🔴 **실기기 검증 전무.** T-2·T-3·T-4·T-5·T-6·T-7·T-8·T-10은 APK를 실제 폰에 사이드로드해야만
   판정된다. 특히 §8-4-1의 "화면 끄면 무음이냐 중단이냐"(T-5)와 전화 수신(T-6)은 **문서가 규정하지 않아
   실측이 유일한 근거**이고, 그 결과가 후속 FGS 라운드의 착수 근거다.
3. 🟡 **IME 가림 여부 미확인.** `adjustResize`를 넣었지만 edge-to-edge와의 조합은 실기기에서만 보인다.
4. 🟡 **`sharp` 의존.** `scripts/gen-app-icons.mjs`가 미러의 `sharp`(Next.js가 끌어오는 패키지)를
   `createRequire`로 빌려 쓴다 — `package.json`에 직접 적혀 있지 않다. 빌드·런타임 경로가 아니라
   아이콘을 다시 뽑을 때만 도는 개발 도구라 TheMeal과 같은 가정을 받아들였다. 없으면 무엇을 하면 되는지
   알려주고 종료한다. 정식 의존성으로 승격할지는 Leader 판단.
5. 🟡 **아이콘은 사용자 미승인 초안.** 메인 세션이 그린 초안 SVG의 도형·색을 그대로 옮겼다.
   변경 요청이 오면 `scripts/gen-app-icons.mjs`의 `ART()`/색 상수만 고치고 `npm run apk:icons` →
   `npm run apk:build`를 다시 돌리면 된다(산출물 직접 수정 금지).
6. ⚪ **`@capacitor/filesystem` 미설치 확인은 정적 검사**다(§8-1-2 2차 함정 회피). 설치 트리에 없다는
   것까지 확인했고, tchvu3 계열을 쓰지 않으므로 필요해질 경로도 없다.
7. ⚪ 작업 중 `.claude/settings.json`에 4줄 변경이 잡히는데 **Developer가 만든 변경이 아니다**
   (훅/세션이 건드린 것으로 보였다 — Reviewer가 diff를 직접 확인: 훅 경로를 `$CLAUDE_PROJECT_DIR`
   상대 경로로 바꾼 것뿐, 프로덕션 코드·권한과 무관. Developer 판단대로 커밋 범위 밖).

## 10. Reviewer 감사 (2026-09-18)

> `reviewId: REV-039`. §5 "Reviewer — 중점 감사" 4개 항목 + §9-2 이탈 5건 + `AppAuthCode`
> 스키마를 전부 코드를 직접 읽어 검증했다(Developer/Analyst 요약 재진술 금지 원칙). 아래 파일은
> 전부 실제로 `Read`했다: `app-code.ts`·`google/callback/route.ts`·`app-exchange/route.ts`·
> `config.ts`·`state.ts`·`pending.ts`·`next-path.ts`·`complete/route.ts`·`invite/page.tsx`·
> `login/page.tsx`·`GoogleLoginButton.tsx`·`AppDeepLink.tsx`·`native/bridge.ts`·
> `native/useIsNativeApp.ts`·`recording/NativeRecorder.tsx`·`recordings/upload/page.tsx`·
> `capacitor.config.ts`·`AndroidManifest.xml`·`prisma/schema.prisma` diff·`package.json` diff·
> `scripts/sync-local.sh` diff·`.gitignore`/`.env.example` diff·`src/middleware.ts`. Leader가
> 이미 확인한 항목(grep 0건·APK 경로/크기/md5·`npm test` 131/1644·typecheck/lint 0·aapt2 값)은
> 재검증하지 않고 그대로 신뢰했다.

**판정: PASS** (Critical 0 · High 0 · Medium 1 · Low 2)

### 10-1. 판정 요약

| # | 심각도 | 이슈 | 근거 |
|---|---|---|---|
| M-1 | 🟡 MEDIUM | task-039 신규 보안 경로에 자동 테스트 0건 | §10-2 |
| L-1 | ⚪ LOW | `authErrorFromDeepLink`가 `authCodeFromDeepLink`와 달리 host/pathname을 확인하지 않음 | §10-3 |
| L-2 | ⚪ LOW | 스킴 하이재킹 위협 모델에 "악의적 앱이 위조 딥링크를 **보내는**" 방향이 별도로 명시되지 않음(결론은 동일) | §10-4 |

### 10-2. [M-1] task-039 신규 코드에 자동 테스트가 0건이다

**근거**: `find src -path "*__tests__*"`로 `app-code.ts`·`app-exchange/route.ts`·`bridge.ts`·
`useIsNativeApp.ts`·`AppDeepLink.tsx`·`NativeRecorder.tsx`에 대응하는 테스트 파일이 **하나도
없음을 확인**. 더 구체적으로, **기존** 테스트 파일 `src/lib/auth/oauth/__tests__/next-path.test.ts`
(git status상 `next-path.ts` 자체는 `M`이라 수정됐다)는 `git diff --stat`으로 **변경 없음**을
확인했다 — `parsePlatform`도, `buildGoogleAuthHref(url, 'app')`가 `platform=app` 쿼리를 붙이는
분기도 테스트가 한 줄도 고정하지 않는다.

**리스크**: 이 라운드가 건드린 코드는 전부 "한 번 깨지면 조용히 깨지는" 계열이다 —
① `consumeAppAuthCode`의 `updateMany(count!==1)` 원자성(경쟁조건 회귀는 동시 요청 테스트 없이는
리뷰만으로 영원히 잡을 수 없다), ② `authCodeFromDeepLink`의 WHATWG host/pathname 이중 확인
(§3-1이 명시한 함정 — 회귀하면 로그인이 "이유 없이" 실패한다), ③ `platform` 값이 state JWT →
pending JWT → 응답 분기까지 세 개 모듈을 관통하는데 그 경로 전체를 고정하는 테스트가 없다.
이 프로젝트 자체가 task-038 §11에서 "jest 미실행 상태로 PASS 보고"를 이미 한 번 정정한 전례가
있어(CLAUDE.md·이 파일 §5 QA 절에 명시), 실행 검증 없이 코드만으로 안전을 주장하는 관행에 특히
엄격해야 한다.

**완화 요인(그래서 FAIL이 아니라 MEDIUM)**: §8-10 검증표(T-2·T-7·T-8)가 이 경로를 실기기 e2e로
직접 타므로, QA 단계가 사실상 통합 테스트 역할을 한다. 또한 Reviewer가 이번에 정적으로 직접
추적한 결과 로직 자체는 정확했다(§10 서두 참조) — 문제는 "지금 틀렸다"가 아니라 "다음에 누가
고치다 틀려도 아무도 모른다"는 회귀 방지망의 부재다.

**권고**: QA 통과 후, 최소 다음 3개는 단위 테스트로 고정할 것을 Developer에게 요청한다(블로킹
아님, 배포를 막지 않는다):
1. `consumeAppAuthCode` — 같은 코드로 두 번 연속 호출 시 두 번째는 반드시 `null`(Prisma mock으로
   `updateMany`가 count 1→0을 순차 반환하게 해 시뮬레이션 가능).
2. `authCodeFromDeepLink`/`authErrorFromDeepLink` — `voicevault://auth/callback?code=...`·
   host 없는 형태·잘못된 코드 길이·비16진수 문자 등 §3-1이 문서화한 파싱 함정 그대로.
3. `next-path.test.ts`에 `parsePlatform`·`buildGoogleAuthHref(url, 'app')` 케이스 추가(기존
   파일이 "이 모듈의 첫 테스트"라 자임하는 만큼, 새 분기가 그 계약 밖에 남아 있으면 안 된다).

### 10-3. [L-1] `authErrorFromDeepLink`가 host/pathname을 확인하지 않는다

**파일**: `src/lib/native/bridge.ts:117-138`.

`authCodeFromDeepLink`(:117-129)는 `url.host === 'auth' || url.pathname.includes('auth/callback')`로
"이 딥링크가 실제로 로그인 콜백인가"를 먼저 확인한 뒤에만 코드를 꺼낸다. 바로 아래
`authErrorFromDeepLink`(:132-138)는 이 확인이 **없다** — 어떤 딥링크든 `error` 쿼리 파라미터만
있으면 값을 돌려준다. `AppDeepLink.tsx:37-46`은 이 값이 `null`이 아니면 즉시 로그인 화면에
`oauth_error` 배너를 띄우고 `location.replace`한다.

**실패 시나리오**: 지금은 매니페스트 intent-filter가 `host="auth"`로 제한돼 있어(§8-6) 앱이 받는
딥링크가 이미 그 계약 안으로 좁혀지므로 실질적 노출은 없다. 하지만 이 라운드가 이미 예고한 대로
"앞으로 생길 `voicevault://share/...` 같은 다른 딥링크"(§8-6)가 추가되고 그중 하나가 우연히
`error=` 쿼리를 쓰면(예: 공유 실패 코드), 로그인 화면에 있지도 않은 사용자에게 뜬금없는
`oauth_error` 리다이렉트가 발생한다 — 매니페스트가 아니라 이 함수의 비대칭이 원인이라 디버깅이
어렵다.

**권고**: `authErrorFromDeepLink`도 `authCodeFromDeepLink`와 같은 `isAuthCallback` 가드를 앞에
붙인다(두 함수가 같은 가드를 반복하게 되면 헬퍼로 뽑아도 좋다). 블로킹 아님 — 지금은 매니페스트가
같은 효과를 우회로 보장하고 있다.

### 10-4. [L-2] 스킴 하이재킹 위협 모델 — "위조 딥링크 발신" 방향이 §8-6에 명시되지 않음

§8-6·§8-11이 다룬 하이재킹은 "다른 앱이 같은 `scheme+host`를 선언해 **서버가 보낸** 진짜 딥링크를
가로채는" 방향뿐이다. 코드를 직접 읽어 보니 반대 방향도 성립한다 — 사이드로드된 악성 앱이
`startActivity(ACTION_VIEW, "voicevault://auth/callback?code=<64자hex>")`를 **직접 발사**해도
`AndroidManifest.xml:61-66`의 intent-filter가 그대로 받고, `AppDeepLink.tsx`는 발신자를 구분할
방법이 없다(Android Intent에는 발신 앱을 신뢰성 있게 증명하는 표준 필드가 없다).

**실효 위험은 낮다**: `code`는 서버가 실제 Google 로그인을 통과한 사용자에게만 발급하므로(공격자가
값을 안다는 것 자체가 이미 그 코드로 로그인할 자격이 있다는 뜻), 악성 앱이 이 경로로 얻을 수 있는
최댓값은 "피해자 기기의 앱이 공격자 자신의 계정으로 로그인됨"이다 — 세션 탈취가 아니라 **계정
혼동**(사용자가 자기 녹음을 모르는 사이 공격자 계정에 올리게 되는 사회공학 시나리오) 정도다. 사이드로드
전용 단일 사용자 기기라는 전제, 60초·1회용 코드라는 전제 둘 다 §8-6이 이미 세운 그대로다 — 결론
(LOW·수용)은 바뀌지 않는다. 기록만 남긴다: 다음 라운드에서 딥링크 표면이 넓어지면(§10-3) 이 방향도
함께 재검토할 것.

### 10-5. 항목별 확인 결과 (통과)

**① OAuth 딥링크 코드 보안** — `app-code.ts:63-79 consumeAppAuthCode`가 정말로 원자적이다:
`prisma.appAuthCode.updateMany({ where: { code, usedAt: null, expiresAt: { gt: now } }, data: { usedAt: now } })`
한 방으로 소각하고 `burned.count !== 1`이면 즉시 `null`(SELECT-then-UPDATE로 쪼개져 있지 않다 —
MariaDB/InnoDB의 단일 UPDATE 문은 행 잠금을 잡고 원자적으로 실행되므로 동시 요청 두 개가 같은
행을 두고 경쟁해도 정확히 하나만 `count===1`을 받는다). 만료·재사용·미존재 세 경우 전부
`updateMany`가 0건을 갱신해 `null`로 수렴하고(:71), 호출부 `app-exchange/route.ts:40-41`도
`user === null`이면 무조건 `/login?oauth_error=app_code_invalid`로만 리다이렉트해 실패 사유가
구분되지 않는다 — 정보 유출 없음, 클레임과 일치. JWT/세션 토큰이 URL에 실리는 경로는 코드
전체에서 0건(`buildAppCallbackDeepLink`는 `code`/`error`만 다루고, 성공 시 세션 쿠키는
`loginRedirect`·`app-exchange`가 `NextResponse`의 `Set-Cookie`로만 심는다 — 두 경로 모두
`httpOnly`). 콜백 라우트의 `console.log`/`console.warn`/`console.error` 7곳(:113,121,141,149,
162,166 + app-exchange:49 + app-code.ts:50)을 전수 확인했고 코드값·토큰값을 찍는 줄은 없다
(사용자 식별은 `maskEmail()`만 사용).

**② 커스텀 스킴 하이재킹** — §8-6의 LOW 판정 근거(60초 TTL·1회용·사이드로드 단일 사용자 기기)를
그대로 확인했고 실제 구현이 그 전제를 약화시키는 지점이 없다. 교환 응답(성공/실패)이 코드 유효성
외에 추가로 흘리는 정보는 없다(§10-2 ①에서 확인) — 성공 시 세션 자체가 발급되는 것은 설계상
불가피한 결과이지 이번 구현이 새로 얹은 위험이 아니다. 반대 방향 위협은 §10-4(L-2)로 기록.

**③ `allowBackup=false`** — `AndroidManifest.xml:4-15` 주석과 §8-5의 근거 사슬이 정확히 일치한다.
추가로 확인한 것: `allowBackup="false"`는 **경로별이 아니라 앱 전체**를 Auto Backup 대상에서
제외하는 전역 스위치라서, "쿠키 저장소 말고 놓친 게 있는가"라는 질문 자체가 이 메커니즘에서는
성립하지 않는다 — WebView IndexedDB/localStorage/Service Worker 캐시도 전부 같은
`app_webview/` 트리 아래 있고, 녹음 임시 파일(`cacheDir/capacitor-audio-recorder/`)은 원래도
Auto Backup 제외 대상(`getCacheDir()`)이라 `allowBackup` 값과 무관하게 안전하다. 별도로
`getNoBackupFilesDir()`를 쓸 대상이 없다 — 이 앱은 파일을 `getDir()`/`getFilesDir()`에 직접
쓰는 코드가 없다(전부 WebView 내부 저장소이거나 플러그인의 `cacheDir`).

**④ 네이티브 코드의 웹 번들 유출** — `grep -rn "from '@capacitor\|from \"@capacitor\|from '@capgo\|from \"@capgo\|require(['\"]@capacitor\|require(['\"]@capgo\|import(['\"]@capacitor\|import(['\"]@capgo" src/`
(static/require/dynamic import 세 형태 모두)를 Reviewer가 직접 재실행해 **0건**을 독립 확인했다
(Leader가 확인한 static import grep과 별개로, require/dynamic import까지 넓혀 재확인). 4개
소비처(`NativeRecorder.tsx`·`AppDeepLink.tsx`·`GoogleLoginButton.tsx`·`recordings/upload/page.tsx`)를
전부 직접 읽어 이중 게이팅을 확인했다:
- `bridge.ts`의 모든 함수가 `getBridge()`(= `window.Capacitor` 존재 여부)로 먼저 걸러진다.
  `getRecorder()`/`getKeepAwake()`는 추가로 `isNativeApp()`까지 확인(:187-188, :205).
- `NativeRecorder.tsx`는 `recordings/upload/page.tsx:99` `{isNative && <NativeRecorder .../>}`로
  **부모가 마운트 자체를 막는다** — 컴포넌트 내부에서도 `start()`가 `getRecorder()===null`이면
  권한 요청 없이 즉시 안내 문구만 띄운다(:244-248). 이중 게이트라 한쪽이 회귀해도 다른 쪽이
  버틴다.
- `GoogleLoginButton.tsx`는 데스크톱/웹에서 `useIsNativeApp()===false` → `onClick`이 즉시
  `return`해 평범한 `<a href="/api/auth/google?...">` 네비게이션만 남는다(:28) — Custom Tab
  API 호출 0건.
- `AppDeepLink.tsx`는 웹에서도 `useEffect`가 무조건 마운트되지만, `onAuthDeepLink`가
  `getBridge()?.Plugins?.App`이 없으면 즉시 `() => {}`(빈 구독 해제 함수)를 돌려주므로(`bridge.ts:151-152`)
  실질적으로 아무 일도 하지 않는다 — 렌더도 `return null`(:65)이라 화면에도 안 나온다.
- `useIsNativeApp.ts`(`useSyncExternalStore`)는 SSR/hydration 시점에 `getServerSnapshot`(false)을
  강제해 서버 렌더와 클라이언트 첫 렌더가 항상 일치한다 — hydration mismatch 없음.

T-9(`npm run typecheck`·`lint`·`grep`)뿐 아니라 실제 소비처 4파일을 코드 레벨로 추적한 결과까지
"웹 브라우저 사용자에게 네이티브 코드 경로가 실행되거나 권한 프롬프트가 뜰 가능성"은 **없다**로
판정한다.

### 10-6. §9-2 이탈 5건 재검토

| # | 이탈 | Reviewer 판정 |
|---|---|---|
| 1 | `useSyncExternalStore` 대체 | **사양 의도 그대로 유지, 오히려 개선.** `useIsNativeApp.ts` 직접 확인 — `getServerSnapshot=false`가 hydration 계약을 정확히 지킨다. React가 hydration 직후 `getSnapshot()`을 재확인해 클라이언트 실제값으로 자동 재조정하는 표준 패턴(구독이 빈 함수여도 안전 — mount-time 1회 확정이면 충분한 이 용도에 적합). eslint 규칙 회피 명목으로 계약을 몰래 바꾼 게 아님을 확인. |
| 2 | `sync-local.sh`에 `prisma/` 블록 추가 | **승인.** diff 확인 — task-038 사고(미러 schema.prisma가 신규 모델을 모름) 재발 방지가 목적이고, `android/` 블록의 `--filter 'P'` 보호 패턴도 정확(build/.gradle/local.properties/.idea 보존 확인). |
| 3 | `windowSoftInputMode="adjustResize"` 선반영 | **승인, 낮은 리스크.** 매니페스트에서 직접 확인. §3-1이 "실기기 확인 후 판단"이라 한 것은 **`MainActivity.java` 커스텀 inset 리스너**(더 큰 변경)이지 매니페스트 속성 자체가 아니다 — `adjustResize` 자체는 Android 표준 기본 대응이라 선반영이 실기기 결과를 앞지르는 판단이 아니다. |
| 4 | orphan 녹음 세션 복구 UI 추가 | **승인, 리스크 감소 방향.** `NativeRecorder.tsx:162-176` 확인 — 마운트 시 `getRecordingStatus()`로 감지해 사용자에게 정지/버리기 선택지를 주므로, 사양에 없던 "마이크가 켜진 채 방치되는" 실패 모드를 오히려 막는다. |
| 5 | 캐시 파일 정리 안 함 | **이탈이 아니라 사양 그대로 실행.** §8-2-3 원문이 "캐시에 두는 쪽이 단순하고 재시도에도 유리하다"고 이미 권고했다 — Developer 보고서가 "이탈"로 표기한 것은 표기 오류(사소, 블로킹 아님). |

### 10-7. `AppAuthCode` 스키마 — 배포 게이트 확인

`git diff -- prisma/schema.prisma`를 직접 실행해 확인(+18줄, 삭제 0줄):
- `model AppAuthCode { code @id, userId, expiresAt, usedAt?, createdAt, user 관계, @@index([expiresAt]) }` —
  **신규 모델**, 기존 모델 없음.
- `User`에 `appAuthCodes AppAuthCode[]` 1줄 추가 — 이것은 **역방향 관계 필드**(Prisma virtual field)라
  `User` 테이블에 컬럼이 생기지 않는다. 실제 FK 컬럼(`userId`)은 새 테이블 `AppAuthCode` 쪽에만
  생긴다.
- 기존 모델의 필드 타입·제약·인덱스 변경 **0건**. `onDelete: Cascade`는 계정 삭제 시 미소각
  코드가 함께 지워지게 하는 합리적 선택(고아 행 방지).

`prisma db push`가 낼 SQL은 `CREATE TABLE AppAuthCode (...)` 한 문장뿐이고 기존 테이블에 대한
`ALTER TABLE`이 없다 — "무중단·영향 없음" 클레임은 **정확하다**. 승인 게이트를 통과시켜도 좋다는
것이 Reviewer 판단이다(승인 자체는 CLAUDE.md 원칙에 따라 사용자 몫).

### 10-8. QA 인계 — `high_risk_areas`

1. **T-7 (콜드 스타트 딥링크) 최우선** — 코드는 정확하지만 §10-2가 지적한 대로 이 경로 전체를
   자동 테스트가 없다. 실기기에서 nginx 로그로 `app-exchange`가 **정확히 1회**만 불리는지
   확인할 것(같은 코드 재사용 시도가 2번째 요청에서 반드시 실패해야 한다 — `oauth_error=app_code_invalid`
   배너로 확인 가능, T-3처럼 화면이 멈추지 않는지도 함께 볼 것).
2. **T-8 (초대코드 신규 가입 앱 경로)** — `complete/route.ts:93-102`가 처음 도는 코드 경로다.
   기존 회원 로그인(T-7)과 별개로 반드시 실측할 것 — Analyst가 §8-8에서 "빠지면 조용히 실패"라고
   명시한 지점.
3. **T-5/T-6 (백그라운드·전화 수신)** — 보안 이슈는 아니지만 §8-4-1이 "문서가 규정하지 않아
   실측이 유일한 근거"라 명시한 항목. `NativeRecorder.tsx`의 2초 폴링(:196-214)이 실제로
   `INACTIVE` 전환을 잡아내는지, 아니면 무음이 계속 녹음되는지 반드시 관찰해서 기록할 것 —
   그 결과가 후속 FGS 라운드 우선순위를 결정한다.
4. **M-1 완화 확인** — 위 세 항목이 정상 통과하면 §10-2의 테스트 공백을 QA의 실기기 실행이
   상당 부분 상쇄한다. 다만 "정상 케이스가 됐다"는 "회귀 방지가 됐다"와 다르므로, QA 통과
   보고에는 §10-2 권고(단위 테스트 3종)를 별도 팔로업으로 남길 것을 제안한다.

## 11. QA 검증 (2026-09-18)

> `qaId: QA-039`. §10-2 Reviewer 권고사항 3종(M-1 회귀 방지)을 실행 테스트로 고정.
> Developer는 §5에 따라 기존 테스트 파일만 수정했고, **신규 테스트는 QA 영역**이므로 이 라운드에 작성.
> 모든 테스트는 jest 직접 실행으로 검증(task-038에서 "jest 미실행 PASS" 정정된 전례 방지).

### 11-1. 신규 테스트 파일 (Reviewer M-1 권고 3종 고정)

| 파일 경로 | 테스트 수 | 내용 |
|---|---|---|
| `src/lib/auth/oauth/__tests__/app-code.test.ts` | **14** | `issueAppAuthCode`(발급 계약), `consumeAppAuthCode`(소각 원자성·1회용·형식·만료·미존재 구분 불가) |
| `src/lib/native/__tests__/bridge.test.ts` | **23** | `authCodeFromDeepLink`(WHATWG host/pathname 이중확인·형식·파싱함정), `authErrorFromDeepLink`(L-1 기록: 가드 부재) |
| `src/lib/auth/oauth/__tests__/next-path.test.ts` (갱신) | **+18** | `parsePlatform`(app/web 수렴·타입엄격), `buildGoogleAuthHref`(platform=app 쿼리 추가·기존 웹 경로 보호) |

### 11-2. 실행 결과 (jest + typecheck + lint)

```
Test Suites: 133 passed, 133 total
Tests:       1 skipped, 1702 passed, 1703 total
Snapshots:   0 total
Time:        3.439 s

타입체크: ✅ 0 오류
린트(src 프로덕션): ✅ 0 오류
```

**신규 테스트 명세**:
- **app-code.test.ts** — 14/14 통과 ✅
  - ①기발급 검증(`randomBytes(32)` hex 64자, TTL 60초)
  - ②동시 요청 시 `updateMany`의 원자성(count 1→0 순차로 2회 소비 차단)
  - ③형식 검증(16진수·길이 정확히 64자)
  - ④실패 시나리오(만료·재사용·미존재·비문자열·사용자 삭제)가 모두 `null`로 수렴
  
- **bridge.test.ts** — 23/23 통과 ✅
  - ①WHATWG non-special-scheme 함정: `voicevault://auth/callback`에서 `auth`는 host, `/callback`은 pathname으로 파싱 → 두 인덱스 모두 확인
  - ②코드 형식: 정확히 64자 16진수(case-insensitive), 비형식 즉시 거부(DB 닿지 않음)
  - ③오류 딥링크: `error=` 파라미터 추출(L-1: host/pathname 검증 부재 기록, 매니페스트 방어 유효)
  - ④URL 파싱 실패·쿼리 다중값·해시 처리
  
- **next-path.test.ts** (갱신) — 69/69 통과 ✅ (기존 51 + 신규 18)
  - ①`parsePlatform`: `'app'`만 인정, 나머지 전부 `'web'`(엄격함)
  - ②`buildGoogleAuthHref(url, 'app')`: `?platform=app` 쿼리 추가
  - ③기존 웹 경로 무변경(`platform='web'` 또는 기본값은 쿼리 미추가)
  - ④기존 회귀 테스트 51개는 전부 여전히 통과

### 11-3. APK 재빌드 검증

```
빌드 결과: ✅ rc=0 (Compiled successfully)
파일 경로: /home/brownjeon/.node-local/voicevault/android/app/build/outputs/apk/debug/app-debug.apk
크기: 4,181,627 B (Developer와 동일)
MD5:  b4f72658fb02dea8cac4bfd90cd415f2 (Developer와 동일)
```

**해석**: 테스트 파일 추가만으로는 빌드·APK가 변하지 않음(테스트는 런타임에만 실행, 번들에 미포함). 이전 빌드와 바이트 동일 확인 ✅

### 11-4. 검증 매트릭스 — 자동 테스트 vs 실기기 필수

| 항목 | 분류 | 상태 | 근거 |
|---|---|---|---|
| **코드 1회용** — 소각 원자성, count 1→0 순차 | 자동 테스트 ✅ | **DONE** | `app-code.test.ts` Prisma mock `count` 값 시뮬레이션 |
| **URL 파싱** — WHATWG host/pathname 이중확인 | 자동 테스트 ✅ | **DONE** | `bridge.test.ts` 23개 케이스(함정·형식·특수문자 등) |
| **platform 분기** — `app` 엄격성, 웹 무변경 | 자동 테스트 ✅ | **DONE** | `next-path.test.ts` + `parsePlatform` 테스트 |
| **T-7** (콜드스타트 딥링크·1회 교환) | 실기기 e2e 필수 | ⏳ | nginx 로그로 `/api/auth/app-exchange` 정확히 1회 확인 |
| **T-8** (초대코드·신규 앱 로그인) | 실기기 e2e 필수 | ⏳ | `complete/route.ts` 세션 쿠키 vs 딥링크 분기 |
| **T-5** (화면 꺼짐·무음 vs 중단) | 실기기 센서 필수 | ⏳ | "마이크가 끊기는가" 또는 "무음이 계속 녹음되는가" 관찰 |
| **T-6** (전화 수신·INACTIVE 감지) | 실기기 센서 필수 | ⏳ | `getRecordingStatus` 2초 폴링이 `INACTIVE` 전환을 포착하는지 |

### 11-5. 발견된 결함

| # | 심각도 | 항목 | 상태 |
|---|---|---|---|
| — | — | **Critical 0, High 0** | **자동 테스트 범위 내 결함 0건** ✅ |
| — | — | **Medium 0** (§10-2 M-1은 **테스트 부재** 자체이므로 이번 라운드 작성으로 **해소**) | — |
| — | — | **Low 2** (§10-3 L-1 · §10-4 L-2 — 기존 레코드, 블로킹 아님) | **QA 검증 범위 외** (실기기 불필요) |

### 11-6. Leader 폴로업 항목 (다음 라운드)

Reviewer §10-2 권고를 참고로 하되, **QA의 자동 테스트로는 완화된 부분 정리**:

1. **실기기 E2E**: T-7·T-8·T-5·T-6 — 사용자 기기에서 직접 실행 필수
   - T-7: nginx 로그 확인(`app-exchange` 1회), `oauth_error` 배너 미노출
   - T-8: `/invite`(초대) 경로에서 앱 딥링크 복귀 후 로그인 상태 확인
   - T-5: 화면 끈 뒤 복귀 시 무음/중단 여부 기록(FGS 우선순위 근거)
   - T-6: 통화 수신 시 `INACTIVE` 감지 확인

2. **후속 라운드 권고** (이번 라운드는 **테스트 보강**이 목표이므로 구현 변경 없음):
   - L-1: `authErrorFromDeepLink`에 `authCodeFromDeepLink`와 같은 `isAuthCallback` 가드 추가(다음 라운드 또는 별도 소규모 태스크)
   - C-6(task-036 후속): 모델 교체 시 `buildGoogleAuthHref(url, 'app')` 경로도 함께 재측정(지금은 app 경로 재실측 테스트만 있음)

### 11-7. 결론

✅ **검증 통과** — Reviewer M-1(테스트 부재 지적)을 단위 테스트 3종 55건으로 고정.

| 카테고리 | 결과 | 근거 |
|---|---|---|
| 자동 테스트 | ✅ PASS | jest 133/133 suites, 1702/1703 tests (1 skipped) |
| 코드 품질 | ✅ PASS | tsc 0 오류, lint 0 오류 |
| APK | ✅ PASS | 크기·md5 동일, 빌드 성공 |
| **실기기 검증** | ⏳ 미실행 | **사용자가 직접 실행 필수**(T-2·T-3·T-4·T-5·T-6·T-7·T-8·T-10) — 플러그인 접근·센서 수반 항목 |

**발견된 결함**: 0건 (자동 테스트 범위)

**차단 이슈**: 0건 — 실기기 검증은 배포 후 진행 가능(코드 레벨 완료)

## 12. 배포 (2026-09-18, 사용자 승인 후 Leader 직접 실행)

Analyst→Developer→Reviewer→QA 순환 전부 통과 후, `prisma db push`+빌드+pm2 재기동 여부를 사용자에게
직접 확인 → **승인** 받아 진행.

- **사전 확인**: `prisma migrate diff`로 실제 적용될 SQL을 미리보기 — `CREATE TABLE AppAuthCode` +
  `ADD CONSTRAINT`(FK) **딱 2문**, 기존 테이블 `ALTER` 없음. Reviewer의 "순수 추가·무중단" 판정과 일치.
- `prisma db push` (미러 `~/.node-local/voicevault`에서 로컬 바이너리로 실행, task-038 관례) →
  `🚀 Your database is now in sync` + Prisma Client 재생성 완료.
- `npm run build` → `✓ Compiled successfully`, `/api/auth/app-exchange` 라우트 등록 확인.
- `pm2 restart voicevault --update-env` + `pm2 save` → online, uptime 재시작 확인. `voicevault-whisper`
  미건드림(uptime 21D 그대로).
- 스모크 테스트: `curl localhost:3008/login` **200**, `curl localhost:3008/api/auth/google` **307**
  (기존 웹 로그인 진입점 정상 — 이번 변경이 웹 사용자에게 영향 없음을 확인), pm2 로그에 재기동 후
  `ERROR` 0건.

**남은 것**: APK를 사용자에게 전달해 실기기 사이드로드 검증(T-2~T-10). 결과에 따라 §8-4의 FGS
후속 라운드 착수 여부 결정.
