---
tags:
  - type/task
  - domain/transcription
  - domain/bug
aliases:
  - 긴 녹음 전사 실패
status: doing
updated: 2026-08-27
---
# task-018 [BUG] 긴 녹음의 whisper-service 호출이 5분에 끊긴다

## 증상

사용자가 올린 **35분 녹음(2111초)**이 전사 80%까지 진행된 뒤 `FAILED`로 끝났다. 세그먼트 0건.

```
2026-08-27 20:53:14 [whisper/pipeline] recording=cmtbgboq90001w1w7o6y8eedn 파이프라인 실패
  TypeError: fetch failed
  [cause]: Error [HeadersTimeoutError]: Headers Timeout Error
    code: 'UND_ERR_HEADERS_TIMEOUT'
```

**앱이 포기한 시점에도 whisper-service는 화자분리를 계속 수행하고 있었다**(20:53:34 이후로도 로그 지속, CPU 96%). 즉 서버는 정상이었고 클라이언트가 먼저 끊었다.

## 원인

`src/lib/whisper/client.ts:57` `postMultipart`가 `AbortController`로만 타임아웃을 건다.

```ts
const timer = setTimeout(() => ctrl.abort(), timeoutMs)   // 90분(diarize) / 45분(chunk)
... fetch(url, { signal: ctrl.signal, ... })
```

그러나 Node의 `fetch`(undici)에는 **`headersTimeout`이 따로 있고 기본값이 300초(5분)**다. 이 값은 `AbortSignal`과 **무관하게** 동작한다. 응답 헤더는 whisper-service가 처리를 끝내야 비로소 나오므로, **한 번의 호출이 5분을 넘기는 순간 `AbortSignal`이 아무리 길어도 무조건 끊긴다.**

- `/diarize`: 35분 오디오의 화자분리는 5분을 훨씬 넘는다 → **항상 실패**
- `/transcribe-chunk`: 청크 하나가 5분 넘게 걸리면 동일하게 실패. 이번 2차 시도는 청크당 1~2분이라 통과했지만, CPU 부하가 높거나 음성 밀도가 높으면 넘긴다 → **간헐 실패**

### 왜 지금까지 안 드러났나

지금까지의 검증은 **30초 음원**으로만 했다(task-016). 전 구간이 몇 초 만에 끝나 5분 벽에 닿을 일이 없었다. **길이에 비례해서만 발현되는 결함**이라 짧은 검증으로는 원리적으로 발견할 수 없었다.

## 요구사항

### R1. 두 엔드포인트 모두 헤더/바디 타임아웃 해소

`/diarize`와 `/transcribe-chunk` **양쪽 다** 대상이다. 하나만 고치면 나머지가 같은 방식으로 실패한다.

기존 `AbortController` 기반 상한(`DIARIZE_MIN_TIMEOUT_MS` 90분, `CHUNK_TIMEOUT_MS` 45분)은 **유지**한다 — 진짜 무한 대기를 막는 안전장치다. 없애지 말고, undici의 별도 타임아웃이 그보다 먼저 끊지 않게 만드는 것이 목표다.

**구현 방식은 Developer가 판단하되 근거를 기록하라.** 검토 시 확인된 사실:
- `require.resolve('undici')`는 성공하지만 실제 해석 경로가 **`/home/brownjeon/node_modules/undici`(프로젝트 밖, 사용자 홈)**다. 프로젝트 의존성이 아니라 우연히 잡히는 것이므로 **그대로 의존하면 안 된다.** 쓸 거라면 `package.json`에 명시적으로 추가하라.
- `node:http`로 직접 요청하는 방법도 있다(대상이 127.0.0.1 평문 HTTP라 TLS 고려 불요). 다만 multipart 본문을 직접 만들어야 하므로 그 위험을 평가하라.

### R2. 회귀 테스트

"5분을 넘겨도 끊기지 않는다"를 **실제로 5분 기다리지 않고** 검증할 방법을 설계하라(설정값 단언, 느린 응답 서버 모킹 등). 어떤 결함을 막는지 명시하고, **뮤테이션으로 실제로 잡히는지 확인**하라.

### R3. 앱이 포기해도 whisper-service가 계속 계산하는 문제 — 이번 범위 밖

앱이 끊은 뒤에도 서버는 CPU 96%로 아무도 읽지 않을 결과를 계속 만들고 있었다. 근본 해결은 `/diarize`를 **비동기 작업(잡 ID + 폴링)**으로 바꾸는 것이지만 이번 라운드 범위가 아니다. 구조 개선 후보로만 기록한다.

## 제약

- 라이브 NAS DB는 운영 데이터다. 파괴적 작업 금지.
- **경로 탈출 등 공격을 시연할 때 실제 파일시스템에 쓰지 마라** — task-017 2라운드에서 `files/voicevault/victim/`이 실제로 생성된 사고가 있었다. 경로 문자열 계산까지만 하거나 `os.tmpdir()` 아래에서만 하라.
- `.env`·`scripts/grant-voicevault-user.sql` 열람·출력 금지.
- task-017은 커밋·배포 완료(`e536bfa`)되어 트리가 깨끗하다. `src/lib/dataPaths.ts`·`vault/*`·`storage.ts`는 이번 범위가 아니므로 건드리지 마라.
- **전사 중인 녹음이 없으므로 빌드 제약은 풀렸다.** 다만 배포는 Leader가 검증 후 수행하므로 Developer는 `npx jest`·`npx tsc --noEmit`까지만 하라.
- 테스트 기준선: **77스위트 / 951통과 + 1skip**. 이보다 줄이지 마라.
- git 커밋 금지 — Leader가 검증 후 일괄 처리한다.

## 진행 기록

### Developer (2026-08-28)

#### 변경 파일

| 파일 | 요지 |
|---|---|
| `src/lib/whisper/client.ts` | HTTP 경로를 전역 `fetch`(undici) → `node:http`/`node:https`로 교체. multipart 본문 직접 구성. `timeout: 0` 전용 Agent 사용. 상한 상수·`resolveDiarizeTimeoutMs()`·`postMultipart()` export |
| `src/lib/whisper/__tests__/client.test.ts` | 신규 회귀 테스트 9건 |

`package.json`은 **건드리지 않았다**(신규 의존성 없음). `pipeline.ts`가 쓰는
`transcribeChunk`/`diarize` 시그니처는 그대로라 호출부 변경도 없다.

`/transcribe-chunk`·`/diarize`는 둘 다 같은 `postMultipart()` 한 곳을 지나므로 R1의
"양쪽 다"는 구조적으로 충족된다(한쪽만 고쳐지는 게 불가능한 형태).

#### 구현 방식 선택 — `node:http` (undici 의존성 추가 안 함)

**실측으로 확인한 것**

1. `~/node_modules/undici`는 **7.24.5**, 이 환경의 Node는 **20.20.2**(내부 undici는 6.x 계열).
2. 그 v7 `Agent`를 Node 20 전역 `fetch`에 `dispatcher`로 주입하면 **실제로 먹힌다**
   (`headersTimeout: 500` 서버 지연 2초 → `UND_ERR_HEADERS_TIMEOUT`). 즉 undici 경로도
   "동작은 한다".
3. 그런데도 안 고른 이유는 **설치 경로 구조**다. 실행은 `~/.node-local/voicevault`에서
   일어나고 `node_modules`도 거기 있다. 여기서 `require('undici')`는 상위로 올라가
   `/home/brownjeon/node_modules/undici`를 잡는다 — `package.json`에 넣고 node-local에서
   `npm install`을 빼먹어도 **에러 없이 그냥 돌아간다**. 즉 "빠뜨리면 시끄럽게 실패"가
   아니라 "프로젝트 밖 사본에 조용히 의존"이 되는 배치다. 게다가 v7 dispatcher ↔ Node
   내부 v6 fetch 핸들러 조합은 문서화된 조합이 아니고, 깨지는 방식이 **300초 기본값으로의
   무성 회귀**라 이번 사고와 똑같은 증상이 된다.
4. `node:http`에는 그런 암묵 타임아웃이 없다. 다만 **`http.globalAgent.options.timeout`이
   5000ms**(Node 19+ 기본값)라는 걸 실측으로 확인했다. 성격을 따로 확인했다:
   - `globalAgent` + `'timeout'` 리스너 있음 → 5006ms에 `'timeout'` 이벤트 발생
   - `globalAgent` + 리스너 없음 → **8초 지연도 정상 완료**(소켓을 죽이지 않음. Agent는
     free 리스트에 있는 소켓만 destroy 한다)
   - `new Agent({ keepAlive: false, timeout: 0 })` → 타이머 자체를 안 검, 8초 정상 완료

   "리스너가 없어서 안 죽는다"에 기대는 건 위험해서 전용 Agent(`timeout: 0`)를 만들어 쓴다.

**hand-rolled multipart의 위험 평가**

- 파트 헤더에 들어가는 값(`name`/`filename`/`Content-Type`)은 전부 모듈 내 상수 —
  외부 입력이 헤더 라인에 닿지 않는다.
- 필드 *값*(`language`, `num_speakers` 등)은 헤더가 아니라 빈 줄 뒤 본문에 놓이므로 CRLF가
  섞여도 헤더를 만들 수 없다. 파트를 조기 종료시키려면 **요청마다 새로 뽑는 128비트 난수
  boundary**를 맞혀야 한다. 그래서 값 이스케이프는 하지 않았고, 그 판단 근거를 코드 주석에
  남겼다.
- `Content-Length`가 어긋나면 요청이 성립하지 않는데, 이건 테스트가 실제로 잡는다(아래 M4).
- 메모리: `Buffer.concat`으로 합치지 않고 조각 배열을 `Readable.from(...).pipe(req)`로
  흘린다. 기존 `new Uint8Array(buf)` + `Blob` 경로가 만들던 사본이 하나 줄었다(35분 녹음의
  정규화 wav가 60MB대라 무시할 수치가 아니다).

**부수 결정 2건** (사양에 없어서 직접 판단함 — 문제 있으면 되돌리기 쉬움)

- `WHISPER_SERVICE_URL`이 `https:`인 경우를 위해 `node:https` 분기를 넣었다. 현재 설정은
  평문 127.0.0.1이라 실제로는 타지 않는 경로다. 넣지 않으면 `node:http`가
  "Protocol https: not supported"로 죽는데, 그건 시끄러운 실패라 안 넣어도 됐다. 6줄이라
  넣는 쪽을 골랐다.
- `postMultipart`를 export 했다. 테스트가 짧은 상한(250ms)으로 AbortController 안전장치를
  직접 검증하려면 필요했다. 공개 API(`transcribeChunk`/`diarize`)는 그대로다.

#### 회귀 테스트 (R2)

"5분을 실제로 기다린다"는 불가능하므로, **원 결함과 동치인 성질**을 대신 단언했다.

- `headersTimeout`은 per-call로 undici `Dispatcher`를 주입하지 않으면 끌 방법이 없다.
  이 프로젝트는 undici를 안 쓰므로 **"전역 `fetch`를 안 탄다" = "300초 벽이 없다"** 가 된다.
- 그래서 스위트 전체가 `globalThis.fetch`를 **호출되면 즉시 던지는 스텁**으로 갈아끼운 채
  돈다(`jest.spyOn(...).mockImplementation(...)` — mock 구현 없는 spy 금지 제약 준수).
  구현이 `fetch`로 되돌아가는 순간 동작 테스트 전부가 실패한다.
- 여기에 실제 로컬 HTTP 서버(헤더 지연)로 왕복·multipart 계약·오류 처리·중단 동작을 검증한다.

테스트 9건: 헤더 400ms 지연 통과 + fetch 미호출 / base URL 뒤 슬래시 / 파일 바이트 무손상 +
`language` 조건부 + boundary 매회 재생성 + `Content-Length` 일치 / `num_speakers` vs
`min,max` 분기 / non-2xx 메시지 / JSON 파싱 실패 메시지 / `WHISPER_SERVICE_URL` 누락 /
짧은 상한(250ms)에서 실제 중단 / 상한 상수값(45분·90분·max 규칙).

**뮤테이션 결과** (원본 md5 `61e05f7fe2b700906e91cfa18077ff33` — 각 실험 후 복원해 동일 md5 재확인)

| # | 뮤테이션 | 결과 |
|---|---|---|
| M1 | `sendRequest`를 전역 `fetch`로 되돌림 (= 원 결함 재도입) | **9건 중 6건 실패** (0.1초) |
| M2 | `CHUNK_TIMEOUT_MS` 45분 → 4분 | **1건 실패** (`Expected 2700000 / Received 240000`) |
| M3 | 종료 boundary 앞 `\r\n` 누락 | **1건 실패** (종료 boundary 미발견) |
| M4 | `Content-Length`를 +1 보고 | **6건 실패** (30초 — 서버가 남은 1바이트를 기다려 각 테스트가 5초 타임아웃) |

M4 1차 실행 때 테스트 서버가 정리되지 않아 jest가 종료되지 않았다. 서버 정리를
`afterEach`로 옮겨 고쳤고(테스트 타임아웃으로 본문이 중단돼도 정리됨), 재실행에서 30초에
정상 종료·실패 보고되는 것을 확인했다.

**추가 실측**: 실제 모듈(`transcribeChunk`)로 **헤더 8초 지연**(= globalAgent 소켓 타임아웃
5초를 넘김) 요청을 태워 `elapsed=8008ms`로 정상 완료되는 것을 확인했다(`npx tsx` 일회성
스크립트, 임시 디렉터리만 사용, 프로젝트에 파일 안 남김).

#### 확인하지 못한 것 (추측으로 메우지 않음)

- **실제 5분 초과 호출이 성공한다는 직접 증거는 없다.** 확인한 최장 지연은 8초다. 그 이상은
  "fetch를 안 타고 node:http에는 해당 타임아웃이 없다"는 구조적 근거 + 8초 실측의 조합으로만
  뒷받침된다. 최종 확증은 Leader/QA의 실 녹음(35분) 재시도에서만 나온다.
- ~~**`timeout: 0` 전용 Agent를 쓴다는 사실 자체는 자동 테스트가 못 잡는다.**~~
  **[2026-08-28 정정 — REV-018 M-2]** 결론(갭 존재)은 맞았지만 **원인 분석이 틀렸다.**
  "못 잡는다"가 아니라 "잡을 수 있는데 안 잡고 있었다"가 맞다. `@swc/jest`가 `node:http`
  import를 CJS로 낮추므로 `jest.spyOn(http, 'request')`로 실제 요청 옵션을 관측할 수 있다.
  2라운드에서 테스트를 추가해 메웠다 — 아래 「M-1/M-2/M-3 수정 (2라운드)」 참조.
- ~~whisper-service(FastAPI/python-multipart)가 직접 만든 본문을 실제로 파싱하는지는
  Node 쪽 테스트 서버로만 확인했다.~~ **[2026-08-28 해소]** Reviewer가 `python-multipart 0.0.20`
  으로 원본 바이트를 직접 파싱해 9/9 케이스 확인했고, Leader가 **구동 중인 whisper-service에
  실호출**(`/transcribe-chunk` 11.3초·15세그먼트, `/diarize` 10.6초·화자 3명)로 확인했다.
- 빌드(`npm run build`)·pm2 재기동은 제약에 따라 하지 않았다. `npx tsc --noEmit` 통과까지만.

#### 판단이 갈린 지점 / Leader 확인 필요

1. **역할 계약 충돌**: `developer.md`의 Forbidden Actions에 "`tests/*`(또는 `__tests__/*`)
   작성 (qa 영역)"이 있는데, 이번 지시는 R2 회귀 테스트 설계·뮤테이션 검증을 Developer에게
   명시적으로 맡겼다. 지시가 더 구체적·후행이라 판단해 테스트를 작성했다. QA 영역과 겹치면
   조정 필요.
2. **R3(비동기 잡 전환)은 범위 밖 그대로 둠.** 앱이 중단해도 whisper-service는 계속 계산하는
   문제는 이번 변경으로 달라지지 않았다. 다만 이제 앱이 5분에 먼저 포기하지 않으므로 그
   불일치가 발생할 빈도 자체는 크게 줄어든다.

#### 검증 결과

```
npx tsc --noEmit   → 0 errors
npx jest           → 78 suites / 960 passed + 1 skipped (기준선 77/951+1 대비 +1 suite, +9 tests)
npx eslint (변경 2파일) → 0 errors
```

라이브 데이터 루트(`files/voicevault`)에는 아무것도 쓰지 않았다 — 테스트 픽스처·일회성
스크립트 모두 `os.tmpdir()` 아래에서만 생성·삭제했다. git 커밋도 하지 않았다.


---

## REV-018

**판정: PASS** (Critical 0 · High 0 · Medium 3 · Low 3)

역할 계약의 판정 기준(PASS = Critical 0 + High ≤1)에 따른 PASS다. **원 결함은 실제로
제거됐고 R1·R2는 충족됐다.** 다만 아래 Medium 3건은 배포 전후로 정리할 것을 권고한다
(QA 진행을 막지는 않는다).

검토 환경: Node v20.20.2, `~/.node-local/voicevault`. 모든 실험은 `os.tmpdir()` 아래에서만
수행했고 라이브 데이터 루트(`files/voicevault`)·NAS DB·`.env`에는 접근하지 않았다.
`npm run build`·pm2 재기동·git 커밋도 하지 않았다. 뮤테이션 실험 전후로 매번
`md5sum`을 확인해 `61e05f7fe2b700906e91cfa18077ff33`로 원복된 것을 증명했다(최종 상태 동일).

### 0. 기준선 재확인 (직접 실행)

```
npx jest                → 78 suites / 960 passed + 1 skipped   (Developer 보고와 일치)
npx tsc --noEmit        → 0 errors
npx eslint (변경 2파일) → 0 errors
git status              → client.ts(M) / client.test.ts(??) / 이 task 파일(M) 뿐. 잔여물 없음
```

### 1. 직접 만든 multipart의 정확성 — **실측으로 검증함**

Leader가 지목한 항목을 코드 검토만이 아니라 **whisper-service가 실제로 쓰는 파서**
(`python-multipart 0.0.20`, 시스템에 설치돼 있음)로 직접 파싱해 확인했다. 방법: 로컬
Node 서버가 `postMultipart`가 보낸 원본 바이트를 그대로 캡처 → 그 바이트를
`multipart.multipart.MultipartParser`(Starlette가 쓰는 콜백 API)로 파싱.

| 케이스 | Content-Length | python-multipart 파싱 결과 |
|---|---|---|
| 한글 파일명 `회의녹음-2026.wav` | 363 = 실제 363 | `filename='회의녹음-2026.wav'` **정상**, 파일 바이트 무손상 |
| 멀티바이트 필드값(한글 13자) | 384 = 실제 384 | 39바이트(=13×3) **정상** |
| 빈 필드값 `language=''` | 345 = 실제 345 | 0바이트 파트 **정상** |
| 빈 파일 + 필드 0개 | 218 = 실제 218 | 1파트 **정상** |
| 파일 내용에 `\r\n------VoiceVaultFormBoundary` 포함 | 272 = 실제 272 | 1파트, 내용 무손상 **정상** |
| 필드값에 CRLF + 가짜 boundary `--BOGUS` | 408 = 실제 408 | 2파트. 가짜 boundary는 **본문에 그대로 남고 파트를 만들지 못함** |

**→ `Content-Length` 계산은 9/9 케이스에서 바이트 단위로 정확하다.** `Buffer.from(s,'utf8').length`
+ `parts.reduce(p.length)` 조합이라 멀티바이트에서도 문자 수가 아닌 바이트 수를 센다.
**→ 한글 파일명 걱정은 두 겹으로 해소된다**: (a) 애초에 도달 불가 — `client.ts:225·245`가
`filename`을 `'chunk.wav'`/`'full.wav'` **상수로 하드코딩**하고, `pipeline.ts:73-89`가 넘기는
경로도 `mkdtemp` 작업 디렉터리의 `norm.wav`/`chunk-%03d.wav`라 사용자 파일명이 multipart에
닿는 경로가 없다. (b) 설령 닿아도 raw UTF-8 파일명을 python-multipart가 정상 디코드한다.
**→ Developer의 "필드 값 CRLF는 안전하다"는 주장은 재현으로 확인됨(CONFIRMED).**

**다만 헤더 자리는 다르다 — 아래 M-1 참조.**

### 2. 타임아웃 방어가 실제로 성립하는가 — **성립함 (정적 + 실측 이중 확인)**

- **정적**: `sendRequest`의 호출 지점은 `client.ts:187` **단 하나**이고, `agent:`가 설정되는
  곳도 `client.ts:192` 같은 자리 하나뿐이다. `transcribeChunk`/`diarize`는 둘 다
  `postMultipart` 하나만 지난다. 즉 전용 Agent의 적용 범위는 이 모듈 HTTP 경로의 **100%**다.
- **실측 1**: jest에서 `jest.spyOn(http,'request')`로 실제로 넘어가는 옵션을 관측 →
  `agent !== http.globalAgent`, `agent.options = {"keepAlive":false,"timeout":0,...}`. 코드 주석이
  아니라 런타임 값으로 확인됐다.
- **실측 2**: `http.globalAgent.options.timeout`이 이 환경에서 **5000ms**인 것을 직접 확인
  (Developer 주장 재현). 실제 `transcribeChunk`로 **헤더 6.5초 지연** 요청을 태워
  `6510ms`에 정상 완료 — 5초 소켓 타임아웃을 넘겨도 안 죽는다.
- **부가**: 나가는 요청 헤더는 `content-type / content-length / accept / host / connection: close`
  뿐이다. undici 경로를 완전히 벗어났으므로 `headersTimeout`·`bodyTimeout` 개념 자체가
  존재하지 않는다. Next.js가 패치하는 전역 `fetch`(캐시 시맨틱)도 더 이상 타지 않는다 —
  구현부가 `cache:'no-store'`에 의존하지 않아도 되는 부수 이득이다.

### 3. 기존 AbortController 상한이 살아있는가 — **살아있음 (재현 완료)**

| 시나리오 | 상한 | 결과 |
|---|---|---|
| 서버가 **영원히 응답 안 함** | 700ms | `703ms`에 `AbortError` 거부. 서버쪽 소켓 `destroyed=true`(클라이언트가 끊음) |
| **80MB 업로드가 백프레셔로 정체** 중 abort | 500ms | `503ms`에 `AbortError` 거부 |
| 응답 본문 **조기 절단**(content-length 50 선언 후 커넥션 끊김) | 5000ms | `REJECTED aborted` — 잘린 JSON이 조용히 통과하지 않음 |

`M2`(45분→4분)·상수 단언 테스트도 재현됐다. 상한은 명목상이 아니라 실효적이다.

### 4. 리소스 누수 — **없음 (기존 fetch 구현과 동등)**

서버를 **별도 프로세스**로 띄워 클라이언트 프로세스의 핸들만 세는 방식으로 측정했다
(같은 프로세스에서 재면 서버쪽 소켓이 섞여 오판한다 — 1차 측정에서 실제로 그렇게 보였다).

```
80MB 업로드 중 abort ×5회
  [node:http 구현] 클라이언트 TCP 핸들: 0 → 0,0,0,0,0
  [기존 fetch 구현] 클라이언트 TCP 핸들: 0 → 0,0,0,0,0     ← 동등, 회귀 아님
메모리: rss 172→173MB 로 평탄, arrayBuffers 80MB 고정 (5회 반복에도 누적 없음)
정상 왕복 10회: 커넥션 10개 생성·전부 종료, 활성 핸들 3 → 1
```

`keepAlive:false`의 함의: 요청마다 새 TCP 연결이 생긴다. 대상이 127.0.0.1이고 호출 빈도가
청크당 1회(수십 초~수 분 간격)라 handshake 비용은 무시할 수준이고, 오히려 수십 분짜리
요청 뒤 free 리스트에 남는 좀비 소켓을 원천 제거하는 쪽이 이득이다. **판단 타당.**
`source.pipe(req)`가 abort 시 `Readable`을 destroy 하지 않는 점(`pipeline()`이 아닌 `pipe()`의
알려진 성질)은 확인했으나, 대상이 fd 없는 메모리 스트림이라 실측상 누수로 이어지지 않는다.

### 5. 뮤테이션 4건 — **전부 직접 재현함 (숫자까지 일치)**

| # | 뮤테이션 | Developer 주장 | 리뷰어 재현 결과 |
|---|---|---|---|
| M1 | `sendRequest`를 전역 `fetch`로 되돌림 | 6/9 실패 | **6 failed / 3 passed (0.137s)** ✅ 일치 |
| M2 | `CHUNK_TIMEOUT_MS` 45분→4분 | 1건 실패 | **1 failed / 8 passed** ✅ 일치 |
| M3 | 종료 boundary 앞 `\r\n` 누락 | 1건 실패 | **1 failed / 8 passed** ✅ 일치 |
| M4 | `Content-Length` +1 | 6건 실패, 30초 | **6 failed / 3 passed (30.395s)** ✅ 일치 |
| **M5** | (리뷰어 추가) 전용 Agent → `agent: undefined`(=globalAgent) | "테스트가 못 잡음" | **9/9 통과** ✅ 갭 존재 확인 |

각 실험 직후 `md5sum`으로 `61e05f7fe2b700906e91cfa18077ff33` 원복을 확인했다.

### 6. 부수 결정 2건 평가

- **`https:` 분기**: `.env.example`이 `WHISPER_SERVICE_URL=http://127.0.0.1:8090`이므로
  **확정적으로 죽은 코드**다(L-1). 해롭지는 않다 — 방어적이고 6줄이며 라이브 경로 동작을
  바꾸지 않는다. **유지해도 무방**하되 "미실행·미테스트 분기"라는 사실은 기록돼야 한다.
- **`postMultipart` export**: AbortController 상한을 짧은 예산으로 검증하려면 이 seam이
  실제로 필요했다(다른 방법은 프로덕션 시그니처를 오염시킨다). **정당하다.** 단
  **조건부**다 — 모듈 주석이 안전성 근거로 내세운 "헤더에 들어가는 값은 전부 이 모듈 안의
  상수"라는 불변식이, 그 함수를 공개하는 순간 **호출자의 규율에 의존하는 약속**으로
  격하된다. 아래 M-1의 1줄 가드를 함께 넣어야 export가 온전히 정당해진다.

---

### 발견 이슈

#### M-1 (MEDIUM) — 파트 헤더 값(`filename`/필드명)에 CRLF 가드가 없다. 현재 도달 불가하나 export로 표면이 열렸다

- **component**: `src/lib/whisper/client.ts:104-126` (`encodeMultipart`), `:174` (`postMultipart` export)
- **evidence**: python-multipart 0.0.20으로 실제 파싱한 결과 —
  `filename='a.wav"\r\nX-Injected: yes\r\n\r\nEVIL...'` 를 주면 파서가
  `[Content-Disposition=..., filename="a.wav"], [X-Injected='yes']` 로 **진짜 파트 헤더를 하나
  더 인식**하고, `Content-Type: audio/wav`와 wav 바이트 전체가 파트 *본문*으로 밀려 들어간다
  (`data=b'EVIL\r\n--x--\r\n"\r\nContent-Type: audio/wav\r\n\r\nRIFF...'`). 필드 *이름*에 CRLF를
  넣은 경우도 동일(`X-Bad='1"'` 주입 확인).
- **risk**: 오늘은 **재현 불가**다 — `filename`은 `'chunk.wav'`/`'full.wav'` 상수, `fieldName`은
  `'file'` 상수, 필드 이름도 전부 상수라 사용자 입력이 헤더 자리에 닿지 않는다(코드로 확인).
  문제는 이번 변경이 `postMultipart`를 **export 하면서** 그 불변식의 보증 주체를 모듈
  내부에서 미래의 호출자로 옮겼다는 점이다. 실제 녹음 파일명은 사용자가 정하므로,
  나중에 누가 "원본 파일명을 whisper-service에 넘기자"고 판단하는 순간 조용히 성립한다.
- **recommendation**: `encodeMultipart` 진입부에 1줄. 실패를 조용히 만들지 말고 시끄럽게.
  ```ts
  const bad = /[\r\n"]/
  if (bad.test(file.filename) || bad.test(file.fieldName)) throw new Error('multipart 헤더 값에 CRLF/따옴표 금지')
  for (const name of Object.keys(fields)) if (bad.test(name)) throw new Error(...)
  ```
  값(`fields`의 value)은 **가드 불필요** — Developer 근거가 실측으로 확인됐다.

#### M-2 (MEDIUM) — "전용 Agent는 자동 테스트가 못 잡는다"는 기록이 사실과 다르다. 잡을 수 있고, 지금은 안 잡힌다

- **component**: `src/lib/whisper/__tests__/client.test.ts` 전체 / task 파일 "확인하지 못한 것" 절
- **evidence**: 갭은 실재한다 — `agent:` 를 `undefined`(globalAgent)로 되돌려도 **9/9 통과**(M5).
  그러나 "못 잡는다"는 결론은 틀렸다. `@swc/jest`가 `node:http` import를 CJS `require`로
  낮추므로 `jest.spyOn(http,'request')`가 실제로 가로챈다. 별도 jest 설정으로 검증했고,
  관측값은 `agent !== http.globalAgent`, `agent.options={"keepAlive":false,"timeout":0,"noDelay":true,"path":null}` 였다.
- **risk**: 지금 방어 논리가 **코드 주석에만** 있다. 누가 Agent를 되돌리고 `req.on('timeout')`
  핸들러를 추가하는 두 변경이 겹치면 5초 절단이 부활하는데, 전 스위트가 초록이다. 이번
  사고와 같은 계열의 **무성 회귀**다.
- **recommendation**: 아래 취지의 테스트 1건 추가(약 10줄). 그리고 task 파일의
  "**`timeout: 0` 전용 Agent를 쓴다는 사실 자체는 자동 테스트가 못 잡는다**" 문장을 정정할 것 —
  Agent Vault는 영속 기록이라 틀린 근거가 남으면 다음 라운드가 그 위에 쌓인다.
  ```ts
  const spy = jest.spyOn(http, 'request')   // mockImplementation 필수(실호출 금지 제약)
  await transcribeChunk(wavPath)
  const agent = spy.mock.calls[0][1].agent
  expect(agent).not.toBe(http.globalAgent)
  expect(agent.options.timeout).toBe(0)
  expect(agent.options.keepAlive).toBe(false)
  ```

#### M-3 (MEDIUM) — 상한 초과 시 에러에 엔드포인트·예산 정보가 전혀 없다 (이번 사고 진단 경로의 퇴행)

- **component**: `src/lib/whisper/client.ts:183-213` (`postMultipart`) → `pipeline.ts:214`
- **evidence**: 무응답 서버 + 짧은 상한으로 실제 발생시킨 에러 —
  ```
  AbortError: The operation was aborted
      at ... (node:internal/abort_controller:392:5)
      at Timeout._onTimeout (.../src/lib/whisper/client.ts:184:39)
  ```
  `/diarize`인지 `/transcribe-chunk`인지, 상한이 45분인지 90분인지 아무 정보가 없다.
  HTTP 오류·JSON 파싱 실패에는 `whisper-service ${path}` 접두사가 붙는데 **네트워크·중단
  계열만 맨몸으로 나간다**. `pipeline.ts:214`는 이걸 그대로 `console.error`에 흘린다.
- **risk**: 이번 결함이 진단된 근거가 정확히 `UND_ERR_HEADERS_TIMEOUT`이라는 **말해주는
  에러 코드**였다는 점을 감안하면 뼈아프다. 게다가 아래 L-3(NaN)과 겹치면 **1ms 즉시 중단**과
  **90분 정상 만료**가 로그에서 바이트 단위로 구별 불가능해진다.
- **recommendation**: `postMultipart`에서 3줄로 감싼다.
  ```ts
  catch (e) {
    if (ctrl.signal.aborted) throw new Error(`whisper-service ${path} ${timeoutMs}ms 상한 초과로 중단`, { cause: e })
    throw new Error(`whisper-service ${path} 요청 실패: ${(e as Error).message}`, { cause: e })
  }
  ```

#### L-1 (LOW) — `https:` 분기·`httpsAgent`는 미실행·미테스트 코드

`.env.example`이 평문 `http://127.0.0.1:8090`이라 `client.ts:154`·`:192`의 https 쪽은 절대
실행되지 않고 테스트도 없다. 유지 자체는 문제없으나(방어적·저비용), "동작 검증된 적 없는
분기"임을 알고 있어야 한다. 제거하면 `node:http`가 `Protocol https: not supported`로 **시끄럽게**
죽는데 그게 더 나은 실패라는 Developer 서술도 타당하다. **판단: 그대로 둬도 무방.**

#### L-2 (LOW) — `Accept-Encoding` 미전송 / 응답 압축 미해제

`node:http`는 `fetch`와 달리 `Accept-Encoding`을 보내지 않고 자동 해제도 하지 않는다
(실측 헤더에 없음 확인). whisper-service에 압축 미들웨어가 없고(`grep` 확인) 준수하는
서버는 클라이언트가 요청하지 않은 압축을 하지 않으므로 **현재 영향 없음**. 다만 나중에
whisper-service 앞단에 nginx를 두거나 `GZipMiddleware`를 붙이면서 `gzip_proxied always`류
설정을 쓰면 `JSON.parse` 실패로 나타난다. 기록만 남긴다.

#### L-3 (LOW) — `resolveDiarizeTimeoutMs(NaN)` → `setTimeout(NaN)` = 1~2ms 즉시 중단 (기존 결함, 이번에 표면화)

- **evidence**: 실측 `resolveDiarizeTimeoutMs(NaN) → NaN`, `resolveDiarizeTimeoutMs(undefined) → NaN`,
  `setTimeout(NaN)`은 **2ms에 발화**. 즉 상한이 90분이 아니라 사실상 즉시 abort가 된다.
- **회귀 아님**: 변경 전 `Math.max(DIARIZE_MIN_TIMEOUT_MS, opts.durationSec*2*1000)`과 산술이
  동일하다. **이번 변경이 만든 결함이 아니다.**
- **다만 이번에 관련성이 생겼다**: (a) 이제 export된 순수 함수라 테스트가 붙었는데 NaN 케이스가
  없고, (b) `durationSec`은 `pipeline.ts:141`에서 whisper-service JSON 응답의 `durationSec` 합인데
  `JSON.parse(body) as T`로 **런타임 검증 없이 캐스팅**만 된다. whisper-service가 필드를
  빠뜨리면 즉시 abort → M-3 때문에 로그상 진짜 타임아웃과 구별 불가.
- **recommendation**: `return Number.isFinite(durationSec) ? Math.max(...) : DIARIZE_MIN_TIMEOUT_MS` (1줄) + 테스트 1줄.

---

### Developer 주장 중 재현한 것 / 재현하지 못한 것

**직접 재현했다 (CONFIRMED)**

- 뮤테이션 M1(6/9)·M2(1건)·M3(1건)·M4(6건·30초) — 실패 건수·소요시간까지 일치
- 원본 md5 `61e05f7fe2b700906e91cfa18077ff33` (실험 전후 매번 확인)
- `http.globalAgent.options.timeout === 5000` (Node 20.20.2)
- 전용 Agent가 실제 요청에 적용됨 (`{keepAlive:false, timeout:0}`, `!== globalAgent`)
- 5초 소켓 타임아웃을 넘는 지연(6.5초)에도 실제 `transcribeChunk`가 정상 완료
- AbortController 상한이 무응답·업로드 정체 양쪽에서 실효적으로 중단시킴
- 필드 *값*의 CRLF는 파트를 만들지 못한다는 안전성 논증
- `Content-Length` 바이트 정확성(멀티바이트·빈 파일·빈 필드 포함 9/9)
- 소켓·메모리 누수 없음, 기존 fetch 구현과 동등
- 기준선 78 suites / 960 passed + 1 skipped, tsc 0, eslint 0

**재현하지 못했다 / 반증했다**

- **반증**: "`timeout: 0` 전용 Agent를 쓴다는 사실 자체는 자동 테스트가 못 잡는다" → **틀렸다.**
  `jest.spyOn(http,'request')`로 잡을 수 있음을 실증했다(M-2). 갭이 존재한다는 것은 맞고
  (M5로 확인), 원인 분석이 틀린 것이다.
- **여전히 미확인(리뷰어도 확인 못 함)**: **실제 5분을 넘기는 단일 호출의 성공**. 리뷰어가
  확인한 최장 지연은 6.5초다. 5분 벽이 없다는 근거는 여전히 "undici 경로를 완전히 벗어났고
  `node:http`에는 해당 타임아웃이 없다"는 **구조적 논증 + 단시간 실측**의 조합이다. Leader가
  실측한 `/diarize` 10.56초·`/transcribe-chunk` 11.3초도 5분에 못 미친다.
  **최종 확증은 QA의 실제 35분 녹음 재시도에서만 나온다.** 이 점은 Developer 기록이 정확하다.
- **범위 밖 확인**: R3(앱 중단 후에도 whisper-service가 계속 계산) — 이번 변경으로 달라지지
  않았다는 Developer 서술은 코드상 맞다.

### QA 전달 — high_risk_areas

1. **실제 35분(2111초) 녹음 전사 1회 완주** — 이번 라운드에서 유일하게 남은 미확인 항목이다.
   `/transcribe-chunk` 청크별 소요와 `/diarize` 총 소요를 기록할 것. 5분을 넘기는 단일 호출이
   한 번이라도 성공하면 결함 제거가 실증된다.
2. **whisper-service가 hand-rolled 본문을 실제로 파싱** — Leader 실측(2건)과 리뷰어의
   python-multipart 파싱으로 이중 확인됐으나, 실 녹음 1회로 최종 확인할 것.
3. **전사 중 취소/삭제 경로** — `pipeline.ts:210`의 "처리 중 삭제됨" 분기가 새 abort 경로와
   맞물릴 때 소켓·워크디렉터리 정리가 정상인지.
4. **실패 시 로그 가독성** — 실패가 나면 로그 문자열을 그대로 채증할 것(M-3 근거 보강용).
   `AbortError: The operation was aborted`만 찍히면 원인 특정이 불가능하다.
5. **`npm run build` 후 node-local 미러 반영** — Leader 배포 단계. `src/`만 고쳤으므로
   `scripts/sync-local.sh`가 자동 처리하지만, 빌드 없이 pm2만 재기동하면 반영되지 않는다.

### Output Schema

```json
{
  "reviewId": "REV-018",
  "status": "PASS",
  "issues": [
    { "issue": "파트 헤더 값(filename/필드명) CRLF 가드 부재 — postMultipart export로 표면 확대", "severity": "MEDIUM", "component": "src/lib/whisper/client.ts:104-126,174", "risk": "현재 도달 불가(파일명 상수). 향후 원본 파일명 전달 시 파트 헤더 주입·업로드 손상", "evidence": "python-multipart 0.0.20 파싱 결과 X-Injected 헤더 주입 + Content-Type/wav 바이트가 파트 본문으로 밀려남", "recommendation": "encodeMultipart 진입부에 /[\\r\\n\"]/ 검사 후 throw (값은 불필요)" },
    { "issue": "전용 Agent 사용이 회귀 테스트로 전혀 보호되지 않음 + '못 잡는다'는 기록이 사실과 다름", "severity": "MEDIUM", "component": "src/lib/whisper/__tests__/client.test.ts", "risk": "Agent 회귀 시 무성 통과 → 5초 절단 부활 가능. 틀린 근거가 영속 기록에 남음", "evidence": "M5(agent:undefined) → 9/9 통과. 반면 jest.spyOn(http,'request')로 agent.options={keepAlive:false,timeout:0} 관측 성공", "recommendation": "spyOn 기반 테스트 1건 추가 + task 파일의 해당 문장 정정" },
    { "issue": "중단·네트워크 오류에 엔드포인트/상한 정보 없음", "severity": "MEDIUM", "component": "src/lib/whisper/client.ts:183-213 → pipeline.ts:214", "risk": "이번 사고 계열 재발 시 로그만으로 원인 특정 불가. L-3와 겹치면 1ms 중단과 90분 만료가 구별 불가", "evidence": "실측 스택: 'AbortError: The operation was aborted' + client.ts:184 Timeout._onTimeout 뿐", "recommendation": "postMultipart에서 signal.aborted 여부에 따라 path·timeoutMs를 담아 재throw" },
    { "issue": "https: 분기·httpsAgent 미실행·미테스트 죽은 코드", "severity": "LOW", "component": "src/lib/whisper/client.ts:154,192", "risk": "동작 검증되지 않은 분기가 상시 존재", "evidence": ".env.example: WHISPER_SERVICE_URL=http://127.0.0.1:8090", "recommendation": "유지 무방. 미검증 분기임을 기록" },
    { "issue": "Accept-Encoding 미전송·압축 응답 미해제", "severity": "LOW", "component": "src/lib/whisper/client.ts:193-197", "risk": "향후 nginx/GZipMiddleware 도입 시 JSON 파싱 실패", "evidence": "실측 요청 헤더에 accept-encoding 없음. whisper-service에 압축 미들웨어 없음", "recommendation": "현시점 조치 불필요. 프록시 도입 시 재검토" },
    { "issue": "resolveDiarizeTimeoutMs(NaN) → setTimeout(NaN) = 1~2ms 즉시 중단", "severity": "LOW", "component": "src/lib/whisper/client.ts:71-73 (기존 결함, 회귀 아님)", "risk": "whisper-service 응답에 durationSec 누락 시 diarize가 즉시 실패하며 진짜 타임아웃과 구별 불가", "evidence": "실측 resolveDiarizeTimeoutMs(NaN)=NaN, setTimeout(NaN) 발화 2ms", "recommendation": "Number.isFinite 가드 1줄 + 테스트 1줄" }
  ],
  "summary": { "critical": 0, "high": 0, "medium": 3, "low": 3 },
  "high_risk_areas": [
    "실제 35분 녹음 전사 완주 (5분 초과 단일 호출 실증 — 유일한 미확인 항목)",
    "whisper-service의 hand-rolled multipart 실파싱 최종 확인",
    "전사 중 취소·삭제 경로와 새 abort 경로의 상호작용",
    "실패 시 로그 문자열 채증 (원인 특정 가능 여부)",
    "배포 시 npm run build 경유 node-local 미러 반영"
  ]
}
```

### M-1/M-2/M-3 수정 (2라운드) — Developer (2026-08-28)

REV-018 PASS 판정 후 Medium 3건을 수정했다. 변경 파일은 1라운드와 동일한 2개다
(`src/lib/whisper/client.ts`, `src/lib/whisper/__tests__/client.test.ts`).

#### M-1 — 파트 헤더 자리 fail-closed 가드

`encodeMultipart` 진입부에서 **파트 헤더 라인에 들어가는 값만** 검사해 거부한다.
대상은 `fieldName`·`filename`·`contentType`·**필드 이름(키)** 4가지, 금지 문자는
`/[\r\n"\x00-\x1f\x7f]/`(CRLF·따옴표·제어문자 전체)다. 조용히 이스케이프하지 않고 던진다 —
요청이 나가기 전 인코딩 단계에서 막힌다.

Reviewer 권고는 `[\r\n"]`였는데 **제어문자 전체로 넓혔다.** 헤더 라인에 NUL·탭류가 올 이유가
없고, 파서마다 취급이 달라 넓게 막는 쪽이 fail-closed에 맞는다고 판단했다.

**필드 *값*은 의도적으로 가드하지 않았다.** Reviewer가 실파싱으로 "값 자리의 CRLF·가짜
boundary는 구조를 바꾸지 못한다"를 확인해줬고(REV-018 §1), 값을 막으면 정상적인 다국어·
개행 포함 값까지 죽는다. 이 비대칭이 나중에 실수로 보이지 않도록 (a) 모듈 주석에 자리별
근거를 나눠 적고 (b) **"값의 CRLF·가짜 boundary는 그대로 통과한다"는 테스트를 명시적으로
넣었다** — 누가 "값도 막아야 하는 것 아닌가" 하고 되돌리면 그 테스트가 RED로 이유를 알려준다.

#### M-2 — 전용 Agent 단언 추가 + 내 잘못된 기록 정정

**틀렸던 지점**: 1라운드에 "전용 Agent를 쓴다는 사실은 자동 테스트가 못 잡는다"고 썼다.
갭이 있다는 결론은 맞았지만(Reviewer M5 뮤테이션에서 9/9 통과로 입증) **원인 분석이 틀렸다.**
나는 "Agent를 되돌려도 요청이 안 죽으니 관측할 방법이 없다"고 봤는데, **요청의 생사 대신
요청 옵션 자체를 관측하면 된다.** `@swc/jest`가 `node:http` import를 CJS `require`로 낮추므로
`jest.spyOn(http, 'request')`가 가로챈다. "동작으로 드러나지 않으면 테스트할 수 없다"고
성급히 일반화한 것이 오류였다. 1라운드 기록의 해당 문장에 정정 표시를 달았다.

추가한 테스트는 원본으로 위임하는 **명시적 `mockImplementation`**을 써서(구현 없는 spy 금지
제약 준수) 실제 왕복은 그대로 일어나게 하고, 넘어간 옵션의 `agent`가 `http.globalAgent`가
아니며 `options.timeout === 0`·`options.keepAlive === false`임을 단언한다.

#### M-3 — 중단·네트워크 오류에 엔드포인트·예산 부착

`sendRequest` 호출만 좁게 감쌌다(HTTP 상태·JSON 파싱 오류 메시지가 이중 접두사되지 않도록).
`cause`로 원본 에러를 보존한다.

```
whisper-service /diarize 2700000ms 상한 초과로 중단: The operation was aborted
whisper-service /transcribe-chunk 요청 실패(상한 5000ms): connect ECONNREFUSED 127.0.0.1:1
```

`${timeoutMs}`를 찍는 덕에 L-3(NaN 상한)이 발생해도 로그에 `NaNms`로 드러나 **1ms 즉시 중단과
90분 정상 만료가 구별된다.** L-3 자체(입력 검증)는 이번 지시 범위가 아니라 손대지 않았다.

#### 뮤테이션 결과 (2라운드)

원본 md5: `client.ts=213f24b1ee2806cdb5d910f620959da3` /
`client.test.ts=37c5cc88b7fee88d643cc6a27fc58b58`. 실험마다 복원 후 동일 md5 재확인.

| # | 뮤테이션 | 결과 |
|---|---|---|
| MU-A | `encodeMultipart`의 `assertSafeHeaderValue` 4줄 제거 | **6/18 실패** |
| MU-B1 | `agent:` 옵션 자체를 제거(= globalAgent) | **1/18 실패** (`Received: undefined`) |
| MU-B2 | 전용 Agent를 `http.globalAgent`로 교체 | **1/18 실패** (`options.timeout: 5000` 관측) |
| MU-C | M-3 에러 래핑 제거(원본 그대로 재던짐) | **2/18 실패** (맨몸 `The operation was aborted` / `ECONNREFUSED`) |
| M1(재확인) | `sendRequest`를 전역 `fetch`로 되돌림 | **9/18 실패** (1라운드 6/9 → 커버리지 확대) |

MU-B1/B2는 REV-018 M5(리뷰어가 "9/9 통과"로 갭을 입증한 바로 그 뮤테이션)와 같은 실험이다.
같은 뮤테이션이 이제 RED가 되는 것으로 갭이 메워진 것을 확인했다.

#### 확인한 것 / 확인하지 못한 것

**확인함**
- 위 5개 뮤테이션 전부 RED. 실험마다 원복 md5 일치.
- `npx tsc --noEmit` 0 errors / `npx eslint`(변경 2파일) 0 errors·0 warnings.
- `npx jest` → **78 suites / 969 passed + 1 skipped** (2라운드 기준선 78/960+1 대비 +9 tests, 스위트 수 동일).
- 파일시스템 쓰기는 `os.tmpdir()` 아래뿐. 라이브 데이터 루트·NAS DB·`.env` 미접근.
  git 커밋 없음. `npm run build`·pm2 재기동 하지 않음.

**확인 못 함**
- M-1 가드가 막는 헤더 주입을 **python-multipart로 다시 태워보지는 않았다.** 주입이 성립한다는
  사실은 Reviewer 실측(REV-018 M-1 evidence)을 근거로 삼았고, 내 검증 범위는 "그 입력이
  네트워크로 나가기 전에 거부된다"까지다(테스트에서 서버 캡처 0건으로 확인).
- **5분 초과 실호출의 직접 증거는 여전히 내 손에 없다.** 내가 확인한 최장은 8초 지연이고,
  Leader 실호출(11.3초·10.6초)·Reviewer 실측(6.5초 지연 통과)이 더해진 상태다.
  35분 녹음 재시도는 QA/Leader 몫이다.
- L-1(https 분기 미실행)·L-2(Accept-Encoding)·L-3(NaN 상한)은 이번 지시 범위 밖이라 손대지 않았다.

