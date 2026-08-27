---
tags:
  - type/task
  - domain/transcription
  - domain/bug
aliases:
  - 긴 녹음 전사 실패
status: todo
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
- **task-017 미커밋 변경분이 트리에 있다.** `src/lib/dataPaths.ts`·`vault/*`·`storage.ts`는 **건드리지 마라.**

## 진행 기록

(Developer/Reviewer/QA가 이어서 작성)
