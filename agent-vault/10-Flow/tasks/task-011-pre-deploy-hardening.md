---
task_id: task-011
title: "배포 전 하드닝 — HIGH 2건 + 관련 MEDIUM (자격증명 무관, 코드 레벨)"
status: done
roles_involved: [leader, developer, reviewer, qa]
related_tasks: [task-001-scaffolding, task-002-phase1-upload-transcribe, task-006-phase5-knowledge-source, task-007-phase6-knowledge-api]
tags:
  - type/task
  - domain/hardening
aliases:
  - phase10-prep
  - 배포전하드닝
created: 2026-08-26
updated: 2026-08-26
---

## 목표 (Leader 작성)

Phase 0~9가 전부 완료됐고, Phase 10(폴리싱·배포) 착수 여부는 사용자 확인 대기 중이다("Phase 10 착수 여부"를 물었으나 아직 응답 없음). 하지만 ACTIVE.md가 "배포 전 반드시 해소" HIGH로 못박아둔 항목 2건과 관련 MEDIUM 몇 건은 **DB/OAuth/PG 등 사용자만 줄 수 있는 자격증명과 무관한 순수 코드 작업**이라 사용자 응답을 기다릴 필요가 없다. 이번 라운드는 이것만 처리한다.

### 범위 안

1. **[HIGH] numSpeakers 상한 검증 부재** (task-002 Reviewer 발견, `src/app/api/recordings/route.ts:72-78` + `whisper-service/main.py:214-231`) — whisper-service가 `asyncio.Lock` 하나로 전체 추론을 직렬화하는 단일 프로세스라, 비정상적으로 큰 `numSpeakers`(오타 포함)가 들어오면 다른 모든 사용자의 요청이 전부 블로킹된다. Next.js route와 whisper-service 양쪽에서 방어적으로 상한(1~20)을 검증·거부(400/422)하도록 수정. 클라이언트를 신뢰하지 않는 원칙 — 서버 양쪽 다.
2. **[HIGH] 초대코드 무차별대입 방어 없음** (task-001 Reviewer 발견) — `POST /api/auth/complete`가 초대코드를 검증하는 유일한 경로인데 시도 횟수 제한이 전혀 없다. 이 프로젝트에 이미 있는 rate-limit 패턴(`src/lib/share/rateLimit.ts` 또는 `previewRateLimit.ts`의 인메모리 슬라이딩 윈도우 방식)을 참고해 IP 또는 pending-토큰(세션) 기준으로 시도 횟수를 제한(예: 5회/시간). 초과 시 429.
3. **[MEDIUM] 업로드 파일 크기 상한 부재** (task-002, `route.ts:96-97`) — `Buffer.from(await file.arrayBuffer())` 전체를 메모리에 올리기 전에 크기 검증. 합리적 상한(예: 500MB, env로 override 가능하게) 초과 시 413.
4. **[MEDIUM] ffprobe 실패 시 길이 상한 체크가 fail-open** (task-002, `route.ts:99-104`) — `durationSec=null`이면 `MAX_RECORDING_MIN` 체크가 자동 통과된다. fail-closed로 전환(ffprobe 실패 시 400 거부).
5. **[MEDIUM] topic/purpose 길이 제약 없음** (task-002, `prisma/schema.prisma`) — `String`(VARCHAR 191)인데 `context/route.ts`가 길이 검증 없이 그대로 저장 시도해 strict MySQL에서 500 유발 가능. 스키마를 `@db.Text`로 바꾸거나(선호) API 레벨에서 길이 제한 검증 추가.
6. **[MEDIUM] recordings POST가 notebookId 소유권을 검증하지 않음** (task-006) — 다른 사용자의 notebookId를 넣어도 막지 않는지 확인 후, 있다면 소유권 검증 추가.
7. **[MEDIUM] buildSnippet cross-route import 정리** (task-007) — 상세는 task-007 파일 참고, 정리 가능하면 정리.

### 범위 밖
- DB/OAuth/HF_TOKEN/PG 등 자격증명이 필요한 모든 것(라이브 재현 포함).
- Phase 10 폴리싱(반응형 UI, 에러/빈 상태) — 사용자 확인 후 별도 라운드.

## 완료 기준
- [ ] Developer: 위 7개 항목 수정 + 관련 단위/통합 테스트 + tsc/eslint/jest/build 전부 통과
- [x] Reviewer: 독립 감사(특히 rate-limit 우회 가능성, numSpeakers 상한이 route.ts/main.py 양쪽에 실제로 걸리는지)
- [x] QA: 실행 검증(가능한 범위에서 — DB 필요 시나리오는 정직하게 코드 레벨로 대체)
- [x] Leader: 최종 요약 + ACTIVE.md/board.md 갱신

## Developer 진행 기록

- [사전 확인] `developer.md`, 이 task 파일 "## 목표" 7개 항목 전체, `src/app/api/recordings/route.ts`, `whisper-service/main.py`, `src/lib/share/{rateLimit.ts,previewRateLimit.ts}`(인메모리 슬라이딩 윈도우 패턴 확인), `src/app/api/auth/complete/route.ts` + `src/lib/auth/oauth/{complete-gate.ts,pending.ts}` + `src/lib/auth/signup-gate.ts`, `prisma/schema.prisma`(Recording/Notebook 모델), `src/app/api/recordings/[id]/context/route.ts`, `src/app/api/search/{route.ts,_lib/query.ts}` + `src/app/api/v1/knowledge/search/route.ts`, task-007 전체(특히 buildSnippet cross-import 경위 — Reviewer/Leader가 두 라운드 연속 "MEDIUM, 차단 아님, Phase 7 착수 전 정리 권고"로 보류시켰던 이력)를 확인. 이 라운드는 DB/OAuth/PG 자격증명이 전혀 필요 없는 순수 코드 하드닝이라는 leader 전제를 그대로 따랐다. 이식 대상 프로젝트(StockInvest) `src/lib/auth/signup-request.ts`의 `clientIpKey()`(IP 헤더 추출 컨벤션 — x-real-ip 우선, 없으면 x-forwarded-for **마지막** 항목, XFF 첫 항목을 쓰면 공격자가 헤더 조작으로 무제한 우회 가능하다는 연혁 주석 포함)도 함께 확인해 항목2에 그대로 이식했다.

- **[HIGH] 항목1 — numSpeakers 상한(`src/app/api/recordings/route.ts`, `whisper-service/main.py`)**: route.ts에 `MIN_NUM_SPEAKERS=1`/`MAX_NUM_SPEAKERS`(env `MAX_NUM_SPEAKERS`, 기본 20) 상수를 추가하고, 기존 "`> 0`이면 통과, 아니면 undefined로 조용히 무시" 로직을 "범위 밖이면 즉시 400 거부"로 바꿨다(Recording 행을 만들기 전에 검증해 잘못된 요청으로 인한 garbage row가 생기지 않게 순서를 잡음). whisper-service `main.py`에도 `MIN_SPEAKERS_BOUND=1`/`MAX_SPEAKERS_BOUND=20` 상수 + `_check_speaker_bound()` 헬퍼를 추가해 `/diarize`의 `num_speakers`/`min_speakers`/`max_speakers` 세 파라미터 전부를 파일 업로드(`_save_upload`) 전에 검증하고 범위 밖이면 422로 거부하게 했다 — Next.js를 신뢰하지 않고 이 서비스 자신도 방어한다는 task 지시 그대로. asyncio.Lock 하나로 추론을 직렬화하는 단일 프로세스라 이 검증이 없으면 오타 하나가 다른 모든 사용자의 요청을 블로킹할 수 있다는 게 원 리스크였다.

- **[HIGH] 항목2 — 초대코드 무차별대입 방어(`src/lib/auth/completeRateLimit.ts` 신규, `src/app/api/auth/complete/route.ts`)**: `previewRateLimit.ts`와 동일한 인메모리 슬라이딩 윈도우 패턴(모듈 스코프 `Map<key, timestamp[]>`, 순수 판정 함수 `decideCompleteRateLimit` + 부수효과 함수 `checkAndRecordCompleteAttempt` 분리)을 그대로 재사용해 새 모듈을 만들었다. 세션이 없는 상태(초대코드 검증 전)라 userId를 쓸 수 없어, StockInvest `clientIpKey()`를 이식한 `clientIpKey(headers)`로 IP 기준 키를 만든다(x-real-ip 우선 → x-forwarded-for 마지막 항목 → 없으면 단일 `unknown` 버킷). route.ts는 body를 파싱하기도 전, `evaluateOAuthCompletion` 게이트보다 먼저 rate limit을 체크해 초과 시 429를 즉시 반환한다(무차별대입이 게이트 로직 자체에 도달하지 못하게 막는 게 목적 — 성공/실패 결과와 무관하게 이 라우트에 도달한 모든 시도를 센다). 상한은 env `AUTH_COMPLETE_HOURLY_LIMIT`(기본 5/시간, task 지시값).

- **[MEDIUM] 항목3 — 업로드 파일 크기 상한(`src/app/api/recordings/route.ts`)**: `MAX_UPLOAD_MB`(env, 기본 500) 상수를 추가하고, `file.arrayBuffer()`로 전체를 메모리에 올리기 전 — 파일 존재 검증 직후 — `file.size`(File 메타데이터, 실제로 바이트를 읽지 않고 알 수 있는 값)로 먼저 거부(413)하도록 했다. Recording 행 생성보다도 앞에 둬서 상한 초과 업로드는 DB에 흔적조차 남기지 않는다.

- **[MEDIUM] 항목4 — ffprobe 실패 fail-open→fail-closed(`src/app/api/recordings/route.ts`)**: `probeDurationSec(storagePath).catch(() => null)`로 실패를 흡수해 길이 상한 체크를 자동 통과시키던 기존 로직을 제거하고, `try/catch`로 감싸 ffprobe가 reject하면 즉시 400("길이를 확인할 수 없는 파일입니다")으로 거부 + 업로드 파일/Recording 행을 롤백하도록 바꿨다. 이에 따라 `durationSec`이 이 지점 이후로는 항상 유효한 `number`가 되므로, 뒤따르던 "durationSec를 못 구하면 최소 과금(1분)으로 취급" 보정 분기(`chargeMinutes = durationSec != null ? durationSec/60 : 1`)도 함께 제거해 `chargeMinutes = durationSec / 60`으로 단순화했다(그 보정 분기 자체가 fail-open 시절의 잔재였음).

- **[MEDIUM] 항목5 — topic/purpose 길이 제약(`prisma/schema.prisma`)**: `Recording.topic`/`Recording.purpose`를 `String?`(VARCHAR 191)에서 `String? @db.Text`로 변경 — task 지시 "선호 방향"(자유 텍스트 의도이므로 길이 상한 자체를 없앰) 그대로, 이미 동일하게 `@db.Text`인 `issues` 필드와 컨벤션을 맞췄다. `@@fulltext([title, topic, purpose, issues])`는 이미 TEXT 컬럼(issues)과 VARCHAR 컬럼이 섞여 있던 인덱스라 이번 변경으로 새로운 위험이 생기지 않는다. `npx prisma validate`(통과) + `npx prisma generate` 실행 완료 — 라이브 DB 미검증(기존 블로커, task-004 이후 계속 이어지는 것과 동일)이라 `db push`는 사용자/leader가 DB 인증 이슈 해결 후 실행해야 한다.

- **[MEDIUM] 항목6 — recordings notebookId 소유권 검증(`src/app/api/recordings/route.ts`)**: 기존 코드는 `form.get('notebookId')` 값을 검증 없이 그대로 `prisma.recording.create`에 넘기고 있었다(재현 확인). `notebookId`가 주어지면 `prisma.notebook.findFirst({ where: { id: notebookId, userId: session.user.id } })`로 소유권을 확인하고, 없으면 400을 반환하도록 추가했다 — task-007 `/v1/knowledge/publish`가 이미 채택한 컨벤션(존재하지 않음/타인 소유를 같은 메시지 "notebookId가 존재하지 않습니다"로 응답해 타인 notebookId의 존재 여부 자체를 흘리지 않음)을 그대로 따랐다. Recording 생성보다 앞에 배치해 무효 요청이 garbage row를 남기지 않게 했다.

- **[MEDIUM] 항목7 — buildSnippet cross-import 정리(`src/lib/search/snippet.ts` 신규)**: task-007에서 두 라운드 연속 "MEDIUM, 차단 아님"으로 보류됐던 항목이지만, 실제로 옮겨보니 DB 접근 없는 순수 함수 하나(+테스트)만 이동하면 되는 작업이라 예상보다 간단해 이번 라운드에서 정리했다(task-011 지시 "간단하지 않으면 스킵" 기준에 해당하지 않는다고 판단). `buildSnippet`을 `src/app/api/search/_lib/query.ts`(라우트 전용 `_lib/`)에서 `src/lib/search/snippet.ts`(공유 위치)로 옮기고, `src/app/api/search/route.ts`와 `src/app/api/v1/knowledge/search/route.ts` 양쪽의 import를 새 경로로 갱신했다. 테스트도 `_lib/__tests__/query.test.ts`에서 `src/lib/search/__tests__/snippet.test.ts`로 함께 옮겼다(내용은 동일, 이동 흔적만 주석으로 남김). `query.ts`에는 여전히 `preprocessQuery`/`hasShortToken`/`escapeLikePattern`만 남아 있고 이들은 실제로 `/api/search` 전용이라 `_lib/` 컨벤션에 그대로 부합한다.

- **검증**: `npx prisma validate`(통과, "The schema at prisma/schema.prisma is valid") → `npx prisma generate`(통과) → `~/.node-local/voicevault`에서(NFS noexec 우회, CLAUDE.md "빌드/실행" 절 컨벤션) `bash scripts/sync-local.sh` 후 `node ./node_modules/typescript/bin/tsc --noEmit`(에러 0) → `node ./node_modules/eslint/bin/eslint.js`(에러 0) → `node ./node_modules/jest/bin/jest.js`(**49 suites 전부 통과 / 566 passed + 1 skipped(기존 known skip) = 567 total** — 신규 4개 스위트(`completeRateLimit.test.ts`, `recordings/__tests__/route.test.ts`, `auth/complete/__tests__/rateLimit.test.ts`, `lib/search/__tests__/snippet.test.ts`) 추가, 기존 스위트 회귀 없음) → `npm run build`(sync-local 경유, Turbopack 컴파일 성공, `/api/recordings`·`/api/auth/complete`·`/api/search`·`/api/v1/knowledge/search`·`/api/v1/knowledge/publish` 등 전체 라우트 정상 등록 확인).

  **whisper-service(Python) 테스트 — 못한 부분 정직하게 기록**: 이 프로젝트에는 Python 테스트 러너(pytest 등)가 처음부터 설치돼 있지 않고, `pip install`/모델 다운로드 자체가 이번 세션 범위 밖(CLAUDE.md "빌드/실행" 절, whisper-service 상단 docstring "pip install/실제 모델 다운로드·기동 검증은 이번 세션 범위 밖" — task-002 때부터 이어지는 기존 제약, 이번 라운드가 새로 만든 문제가 아님). pytest+httpx TestClient를 새로 들이는 것은 developer.md "신규 의존성은 Leader 사전 보고" 범위라 이번 라운드에서 임의로 추가하지 않았다. 대신 `python3 -m py_compile main.py`로 문법 오류가 없음을 확인했고, `_check_speaker_bound()` 로직은 코드 리뷰 수준으로만 검증됐다 — **Reviewer가 이 부분을 특히 주의 깊게 봐주기 바라며, 실행 기반 검증(pytest 도입 여부 포함)이 필요하다고 판단되면 Leader에게 별도 라운드로 에스컬레이션 요청드립니다.**

- **테스트 커버리지 요약**: `src/lib/auth/__tests__/completeRateLimit.test.ts`(신규, 순수 함수 + clientIpKey 헤더 우선순위 + 슬라이딩 윈도우), `src/app/api/auth/complete/__tests__/rateLimit.test.ts`(신규, 라우트 핸들러 직접 호출 — rate limit이 게이트보다 먼저 적용되는지, IP별 독립성), `src/app/api/recordings/__tests__/route.test.ts`(신규, 라우트 핸들러 직접 호출 — numSpeakers 경계값 전부, 업로드 크기 상한 초과/이내, ffprobe 실패 fail-closed, notebookId 소유권 검증 — `req.formData()`를 직접 override해 실제 multipart 왕복 없이 File 객체를 전달하는 방식을 새로 도입, 대용량 파일 테스트는 `Object.defineProperty`로 `.size`만 오버라이드해 실제 500MB+ 메모리 할당 없이 재현), `src/lib/search/__tests__/snippet.test.ts`(이전, 내용 동일).

## Reviewer 감사 결과

- [22:20] **독립 감사 완료.** 시작 전 `.claude/agents/reviewer.md`, 이 task 파일 전체("## 목표"
  7개 항목 + Developer 진행 기록)를 정독했다. 감사 대상 전 파일(`src/app/api/recordings/route.ts`,
  `whisper-service/main.py`, `src/lib/auth/completeRateLimit.ts`, `src/app/api/auth/complete/
  route.ts`, `prisma/schema.prisma`의 Recording 모델, `src/lib/search/snippet.ts`+두 검색
  라우트의 import, 신규 테스트 4개)을 코드 레벨로 추적했고, developer가 특히 봐달라고 요청한
  4개 항목은 코드 추적을 넘어 워크스페이스 전체(HOME-SERVER_CONFIG의 nginx/ufw 설정, 다른
  형제 프로젝트의 기존 검증 이력)까지 대조해 검증했다.

### 중점 감사 항목별 판정 (developer 요청 4개 + 전체 점검)

**1. rate-limit 우회 가능성 — [PASS, 단 배포 체크리스트용 LOW 1건 발견].**
`clientIpKey()`의 `x-real-ip` 우선 → `x-forwarded-for` **마지막** 항목 순서는 코드로 정확히
확인했고(`completeRateLimit.ts:34-47`), StockInvest 원본의 "첫 항목을 쓰면 헤더 조작으로
무제한 우회 가능" 연혁과 일치하는 올바른 선택이다. `x-forwarded-for` 값을 콤마로 split한 뒤
공백 trim + 빈 문자열 필터링까지 확인했다(공격자가 `,,,실제IP`처럼 빈 세그먼트를 섞어
`parts[parts.length-1]`을 오염시키려 해도 필터링 후 마지막 유효 값을 취하므로 안전).

developer가 물은 "nginx 미경유(LAN 직결) 시 unknown 버킷이 이 배포 토폴로지에서 실제로
안전한가"는 **코드 밖(워크스페이스 인프라 설정)까지 확인해야 답할 수 있는 질문**이라 직접
확인했다:
- `HOME-SERVER_CONFIG`의 모든 기존 nginx vhost(`bjj`/`climb`/`stock`/`admin`/`app`/`auth`/
  `git`/`api`/`compute` 등 9개 전부)가 예외 없이 `proxy_set_header X-Real-IP $remote_addr;`
  + `X-Forwarded-For $proxy_add_x_forwarded_for;`를 설정한다 — VoiceVault도 Phase 10에서
  이 워크스페이스 표준 템플릿을 그대로 따르면(다른 형제 프로젝트와 동일하게) `unknown`
  버킷은 정상 경로에서 거의 발생하지 않는다.
  - **그런데 `ecosystem.config.js:14`가 `next start -H 0.0.0.0 -p 3008`로 모든 인터페이스에
    바인딩한다** — nginx가 붙기 전에도, 붙은 후에도 이론적으로 LAN의 다른 호스트가 포트
    3008에 **직접** 접속하면 nginx를 거치지 않아 `x-real-ip`/`x-forwarded-for` 헤더 자체가
    없다(Next.js가 자동으로 채워주지 않음) → 그 경로로 온 모든 요청이 `unknown` 버킷 하나로
    뭉쳐 무차별대입 시도 횟수 제한이 사실상 무력화된다(같은 버킷을 공유하는 것뿐 아니라,
    직접 접속 자체가 rate-limit이 전제하는 "IP별 격리"를 깨는 우회로가 된다는 게 핵심).
  - 이게 실제 위협인지는 **방화벽 규칙에 달려 있다** — `HOME-SERVER_CONFIG/phases/
    phase-01-network.md`(전 워크스페이스 공통 ufw 정책)를 확인한 결과 `ufw default deny
    incoming` + `22(SSH)/80(HTTP)/443(HTTPS)/8443(Admin Panel)`만 명시적으로 allow돼
    있고, **3008(이나 다른 어떤 Node 앱 포트도) 이 allowlist에 없다** — 즉 표준 ufw
    정책이 그대로 적용되면 외부(LAN 포함)에서 3008 직접 접속 자체가 막힌다. 다만
    `HOME-SERVER_CONFIG` 전체를 검색해도 **VoiceVault/3008에 대한 전용 nginx vhost나 ufw
    규칙은 아직 어디에도 없다**(Phase 10 배포가 아직 착수 전이므로 당연한 결과) — 코드
    자체는 형제 프로젝트(StockInvest)의 검증된 패턴을 정확히 이식했으나, **그 안전성은
    "Phase 10 배포 시 워크스페이스 표준 ufw/nginx 컨벤션을 실제로 적용한다"는 전제에
    의존**하며, 지금 시점엔 그 전제가 아직 충족되지 않은 상태(배포 자체가 안 됐으므로)다.
  - **판정**: 이번 라운드 코드는 옳다(developer가 재현·수정할 문제가 아님) — 지적할 곳은
    "Phase 10 배포 체크리스트"이지 이 diff가 아니다. LOW로 기록하고 Leader에게 **Phase 10
    착수 시 VoiceVault 전용 ufw allow 규칙(80/443만, 3008 제외)과 nginx vhost(X-Real-IP/
    X-Forwarded-For 설정 포함)를 다른 9개 형제 프로젝트와 동일하게 반드시 적용할 것**을
    배포 체크리스트 항목으로 명시 전달한다(차단 사유 아님 — 지금 코드를 고칠 방법이
    없는 항목이라 Developer에게 돌려보내지 않는다).

**2. numSpeakers 상한이 route.ts/main.py 양쪽에 실제로 걸리는지 — [PASS, TS는 실행 검증,
Python은 코드 검증으로 충분하다고 판단].**
- **route.ts(TS) 쪽**: `src/app/api/recordings/__tests__/route.test.ts`의 경계값 테스트
  (0/21/-1/'abc'/1/20/미지정 7케이스)를 실제로 재실행해(아래 "독립 재실행" 참고) 코드
  주장이 아니라 실행 결과로 확인했다. 범위 체크가 `Math.round()` **이전**의 원시 float
  값(`parsed`)에 대해 이뤄지는 것도 확인해(`route.ts:108-115`) "20.4처럼 반올림하면
  경계 안에 들어오는 값으로 상한을 우회"하는 경로가 없음을 검증했다.
- **whisper-service(Python) 쪽**: `_check_speaker_bound()`가 `_save_upload()`(파일을 디스크에
  쓰는 지점, `asyncio.Lock` 획득보다 앞선 단계) **이전**에 호출됨을 라인 단위로 확인했다
  (`main.py:243-247` vs `247` — 검증 3줄이 파일 저장 호출보다 먼저 옴). `num_speakers`/
  `min_speakers`/`max_speakers`가 `Optional[int]` + `Form(None)`으로 선언돼 있어, 정수로
  파싱 불가능한 값(예: `"5.5"`)은 FastAPI/Pydantic이 핸들러 진입 **전에** 자동으로 422를
  반환한다(프레임워크 표준 동작이라 이 프로젝트가 별도로 검증할 필요 없음) — 즉 `_check_
  speaker_bound`에 도달하는 값은 항상 `None` 아니면 유효한 `int`다.
  - **developer의 실행 기반 검증 필요 여부 질문에 대한 판단**: 직접 실행 검증을 시도했다.
    이 워크스페이스 루트에 다른 프로젝트용 공유 `.venv`(`project/.venv`, fastapi 0.x+
    pydantic 2.13.3 설치돼 있음)가 있어 이를 재사용해보려 했으나, `import fastapi` 시점에
    `pydantic_core`의 컴파일된 `.so` 로딩이 `failed to map segment from shared object`로
    실패했다 — **NFS `noexec` 마운트가 컴파일된 공유 라이브러리의 실행 가능 매핑까지
    막는다는 걸 직접 재현으로 확인**(이 프로젝트 CLAUDE.md가 이미 명시한 "NFS noexec라
    node_modules를 여기서 실행 불가" 제약이 Python 컴파일 확장에도 동일하게 적용됨).
    새 pip 패키지 설치는 developer.md의 "신규 의존성은 Leader 사전보고" 범위이자 이
    라운드의 명시적 범위 밖(task 지시 "DB/OAuth/HF_TOKEN/PG 등 자격증명이 필요한 모든 것"
    수준으로 무거운 작업)이라 임의로 진행하지 않았다.
  - **결론**: `python3 -m py_compile`(문법 무결성) + 3줄짜리 순수 비교 로직에 대한 코드
    레벨 검증(`value < MIN or value > MAX` — off-by-one 없음, `None`이면 통과 — 필수
    아님이 의도임을 주석과 함께 확인) + 위 순서 검증(락 이전에 실행됨)이면 이 정도
    복잡도의 변경에는 충분하다고 판단한다. **pytest 인프라 도입은 이번 라운드 범위 밖으로
    남겨도 무방하며, Leader 에스컬레이션은 불필요하다고 판단한다** — 실 모델 로딩·
    `/diarize` 엔드투엔드 검증 자체가 애초에 이 세션 범위 밖(task-002부터의 기존 제약)이라
    이 특정 방어 로직만 별도로 pytest화하는 비용 대비 실익이 낮다.

**3. notebookId 소유권 체크의 정보 유출 방지 — [PASS, 완전 일치 확인].**
`src/app/api/v1/knowledge/publish/route.ts:115`를 직접 열어 대조한 결과, 메시지
(`'notebookId가 존재하지 않습니다'`)와 상태 코드(400) 둘 다 **바이트 단위로 동일**함을
확인했다. `recordings/route.ts`의 소유권 조회도 `findFirst({where:{id, userId}})`로
"존재하지 않음"과 "타인 소유"를 같은 코드 경로로 묶어(둘 다 `null` 반환) 응답을 분기하지
않는 것까지 확인 — 두 경우를 구분해 응답했다면 그 자체로 타인 notebookId의 존재를 흘리는
사이드채널이 됐을 것이다. `route.test.ts`의 "타 사용자 소유 → 400 + 정확히 이 메시지"
테스트도 재실행해 실제로 이 메시지가 나오는지 실행 증거로 재확인했다.

**4. buildSnippet 이전의 동작 불변성 — [PASS].** `git`이 아니라 파일을 직접 열어
diff처럼 대조했다 — `src/lib/search/snippet.ts`의 `buildSnippet` 본문(정규식·slice 로직)이
기존 `_lib/query.ts`에 있던 것과 완전히 동일(로직 변경 없이 파일만 이동)함을 확인했다.
`src/app/api/search/route.ts`·`src/app/api/v1/knowledge/search/route.ts` 양쪽의 import
문이 새 경로(`@/lib/search/snippet`)로 정확히 갱신됐고, 옛 `_lib/__tests__/query.test.ts`에
`buildSnippet` 관련 테스트가 하나도 남아있지 않으면서(이관 주석만 남김) 새 `src/lib/search/
__tests__/snippet.test.ts`가 그 자리를 그대로 대체했음을 확인 — 중복도 누락도 없다.
DB 접근이 없는 순수 함수 이동이라는 developer의 리스크 평가에 동의한다.

**5. 그 외 7개 항목 전반 훑어보기 — [PASS].** 업로드 크기 상한(413, `file.size` 메타데이터만
확인해 `arrayBuffer()` 이전에 조기 반환 — 실제로 대용량 버퍼를 할당하지 않는 순서임을
`route.ts:81` 위치로 확인), ffprobe fail-closed 전환(구 fail-open 보정 분기 `durationSec !=
null ? ... : 1`가 완전히 제거되고 `try/catch`로 명확히 400 처리), `topic`/`purpose`
`@db.Text` 전환(`issues`와 컨벤션 일치, `@@fulltext` 인덱스에 VARCHAR/TEXT 혼재가 이미
있었으므로 새 위험 없음) 전부 코드로 확인했다.

### 독립 재실행 (신뢰하지 않고 직접 실행)

- `npx prisma validate`(NFS 루트) — "The schema at prisma/schema.prisma is valid" 통과.
- `npx tsc --noEmit`(`~/.node-local/voicevault`) — 0 errors.
- `npx eslint .`(전체) — 0 errors/warnings.
- `npm test` **3회 연속 재실행** — 3회 모두 동일하게 **Test Suites: 49 passed, Tests: 566
  passed + 1 skipped = 567 total, 0 failed.** Developer 보고 수치와 정확히 일치, flake 없음.
- `npm run build`(node-local, Turbopack) — 성공, `/api/recordings`·`/api/auth/complete`·
  `/api/search`·`/api/v1/knowledge/search` 등 전체 라우트 정상 등록 확인.
- `python3 -m py_compile whisper-service/main.py` — 통과(구문 오류 없음, 독립 재실행).

### 이슈 리포트 (JSON)

```json
{
  "reviewId": "REV-011",
  "status": "PASS",
  "issues": [
    {
      "issue": "ecosystem.config.js가 Next.js를 0.0.0.0(모든 인터페이스)에 바인딩해, nginx를 거치지 않고 포트 3008에 직접 접속하면 x-real-ip/x-forwarded-for 헤더가 없어 completeRateLimit의 unknown 버킷 하나로 뭉쳐 IP별 격리가 깨짐. 워크스페이스 표준 ufw 정책(80/443/22/8443만 allow)이 VoiceVault에도 동일 적용되면 막히지만, 아직 VoiceVault 전용 ufw 규칙·nginx vhost가 어디에도 없음(Phase 10 미착수)",
      "severity": "LOW",
      "component": "ecosystem.config.js:14, src/lib/auth/completeRateLimit.ts:34-47",
      "risk": "Phase 10 배포 시 ufw/nginx 설정이 누락되면 포트 3008 직접 접속으로 초대코드 무차별대입 rate-limit이 사실상 무력화될 수 있음 — 코드 결함이 아니라 배포 절차 누락 리스크",
      "evidence": "HOME-SERVER_CONFIG의 기존 9개 vhost 전부 X-Real-IP/X-Forwarded-For 설정 확인, phase-01-network.md의 ufw allowlist에 3008 없음(표준정책상 안전), 그러나 VoiceVault 전용 vhost/ufw 규칙은 HOME-SERVER_CONFIG 어디에도 아직 없음(grep 확인)",
      "recommendation": "Leader가 Phase 10 착수 시 배포 체크리스트에 'VoiceVault 전용 ufw 규칙(3008 제외, 80/443만) + nginx vhost(X-Real-IP/X-Forwarded-For 설정)를 형제 프로젝트와 동일하게 적용' 항목을 명시할 것 — 지금 코드를 고칠 수 있는 문제가 아니므로 Developer 반려 대상 아님"
    }
  ],
  "summary": { "critical": 0, "high": 0, "medium": 0, "low": 1 },
  "high_risk_areas": [
    "numSpeakers 경계값(0/1/20/21/-1/'abc'/미지정)이 실제 POST /api/recordings에서 정확한 400/201로 응답하는지",
    "업로드 크기 상한 초과 시 413 + Recording 미생성, DB/파일 흔적 없음",
    "ffprobe 실패 시 400 + Recording/파일 롤백, checkAndCharge 미호출(과금 안 됨)",
    "notebookId가 타 사용자 소유이거나 존재하지 않을 때 동일한 400 메시지(정보 유출 없음)",
    "같은 IP로 AUTH_COMPLETE_HOURLY_LIMIT(기본 5)회 초과 시 429 + evaluateOAuthCompletion 미호출",
    "(코드 레벨 검증만 가능, 라이브 재현 불가 — 모델 미로딩) whisper-service /diarize의 num_speakers/min_speakers/max_speakers 1~20 상한 422 — QA는 코드 레벨 확인으로 충분, 실제 모델 로딩 후 재검증은 별도 라운드"
  ]
}
```

### 종합 판정

**PASS (Critical 0, High 0, Medium 0, Low 1).** developer가 요청한 4개 중점 항목 전부
코드 레벨 검증을 넘어 실행 증거(테스트 재실행)와 워크스페이스 인프라 대조(HOME-SERVER_CONFIG
nginx/ufw 컨벤션)까지 확인했다. 유일한 LOW는 이번 diff의 결함이 아니라 **Phase 10 배포
체크리스트에 반드시 반영해야 할 인프라 항목**이라 Developer에게 돌려보내지 않고 Leader에게
직접 전달한다. whisper-service(Python)의 실행 기반 검증 불가 여부에 대한 developer의 질문에는
"pytest 도입 없이 코드 레벨 검증으로 이번 라운드는 충분하다"로 답하며, 그 근거(NFS noexec가
컴파일된 Python 확장 로딩까지 막는다는 것을 공유 `.venv`로 직접 재현해 확인)도 함께 남긴다.

QA는 위 `high_risk_areas`를 실행 검증하되, 마지막 항목(whisper-service `/diarize` 422)은
모델이 로딩되지 않은 이 환경에서 라이브 재현이 불가능함을 미리 인지하고 코드 레벨 확인으로
대체할 것 — 이는 task-002부터 이어지는 기존 환경 제약이지 이번 라운드가 새로 만든 gap이
아니다.

## QA 검증 결과

- [실행 시각] 2026-08-26. 시작 전 `.claude/agents/qa.md`, 이 task 파일 전체("## 목표" 7개
  항목, "## Developer 진행 기록", "## Reviewer 감사 결과" REV-011)를 정독했다. 아래는 전부
  **실제로 실행한 명령과 실제 출력**만 기록한다(task-009 QA 위조 사건 재발 방지 원칙).

### 1. numSpeakers 상한

- **route.ts(TS)**: `~/.node-local/voicevault`에서 `node ./node_modules/jest/bin/jest.js
  src/app/api/recordings/__tests__/route.test.ts --verbose` 재실행 → **14 tests 전부
  통과**(0/21/-1/'abc'/1/20/미지정 등 경계값 케이스 포함). `route.ts:32-33`(`MIN_NUM_SPEAKERS
  =1`, `MAX_NUM_SPEAKERS=20`)과 `:105-116`(범위 밖이면 400, `Math.round()` 이전 원시 값에
  대해 검증)을 직접 읽어 확인 — Recording.create(:121)보다 앞에 위치.
- **whisper-service main.py(Python)**: `python3 -m py_compile whisper-service/main.py` →
  **exit 0, 에러 없음**. `main.py:213-222`(`_check_speaker_bound` — `value is None`이면
  통과, `value < MIN_SPEAKERS_BOUND or value > MAX_SPEAKERS_BOUND`면 422)와 `:243-247`(세
  파라미터 검증이 `_save_upload`(파일을 디스크에 씀, :247) **이전**, `state.lock` 획득(:257)
  보다 한참 전에 실행됨)을 직접 읽어 확인. **정직하게 명시**: 실제 FastAPI 프로세스 기동 후
  `/diarize` 엔드투엔드 호출은 이 환경에서 실행 불가 — pytest 미설치, pip install 자체가
  세션 범위 밖(whisper-service 상단 docstring/기존 제약), Reviewer가 공유 `.venv` 재사용
  시도 시 NFS noexec가 `pydantic_core`의 컴파일된 `.so` 로딩을 막는 것까지 재현 확인한
  바 있음. `py_compile`(문법) + 코드 레벨 추적(경계 로직, 실행 순서)까지만 검증했다.

### 2. 초대코드 rate-limit

- `node ./node_modules/jest/bin/jest.js src/lib/auth/__tests__/completeRateLimit.test.ts
  src/app/api/auth/complete/__tests__/rateLimit.test.ts --verbose` 재실행 → **2 suites, 13
  tests 전부 통과**.
- **프로덕션 모듈 직접 호출(tsx)**: `~/.node-local/voicevault`에서 `./node_modules/.bin/tsx`로
  `src/lib/auth/completeRateLimit.ts`의 `checkAndRecordCompleteAttempt`/`clientIpKey`를
  실제로 import해 별도 스크립트로 호출했다(스크립트: 스크래치패드
  `rl_probe.ts`, mock 없이 프로덕션 소스를 그대로 실행). 결과:
  - 동일 키로 7회 연속 호출 → `[true,true,true,true,true,false,false]` (처음 5회 allowed,
    6번째부터 차단 — `COMPLETE_HOURLY_LIMIT=5`와 정확히 일치, 6번째가 route.ts에서 429로
    응답되는 지점).
  - 다른 IP 키는 독립적으로 카운트됨(한 IP가 5회 소진해도 다른 IP는 영향 없음) 확인.
  - 슬라이딩 윈도우 만료: `WINDOW_MS`(1시간) 경과 후 재호출 시 `allowed=true`로 복귀(오래된
    시도가 자연히 밀려남) 확인.
  - `clientIpKey()` 헤더 우선순위: `x-real-ip` 우선, 없으면 `x-forwarded-for` 마지막
    유효 항목(빈 세그먼트 `,,,`가 섞여도 필터링 후 정확한 마지막 값), 둘 다 없으면
    `unknown` — 4개 케이스 전부 기대값과 일치.
  - 실행 결과 원문: `COMPLETE_HOURLY_LIMIT = 5` 및 10개 assertion 전부 `OK:` 출력, exit
    code 0.
- `src/app/api/auth/complete/route.ts:33-39`를 직접 읽어, rate limit 체크가 `req.json()`
  파싱(line 41)과 `evaluateOAuthCompletion` 게이트(line 44)보다 **먼저** 실행되고 차단 시
  429 + `{ ok:false, error:'시도 횟수가 많습니다...' }`를 즉시 반환함을 확인.

### 3. 업로드 크기 상한 / ffprobe fail-closed / notebookId 소유권

- (1의 jest 재실행과 동일 스위트) `route.test.ts` 14 tests 전부 통과 — 업로드 크기 초과/
  이내, ffprobe 실패 fail-closed, notebookId 소유권 위반 케이스 포함.
- `route.ts` 코드 추적으로 실행 순서 확인:
  - 업로드 크기(:81) — `file.size`(메타데이터)로 `file.arrayBuffer()`(:134, 실제 버퍼 할당)
    **이전**에 413 반환.
  - notebookId 소유권(:98-103) — `findFirst({id, userId})`로 조회, 없으면(타인 소유/존재
    안 함 구분 없이 동일) 400 `'notebookId가 존재하지 않습니다'`, Recording.create(:121)
    **이전**에 체크.
  - ffprobe fail-closed(:140-148) — `try/catch`로 감싸 실패 시 파일/Recording 롤백 후 400.
    `chargeMinutes = durationSec / 60`(:169)로 단순화된 것도 확인(구 `?? 1` 보정 분기 없음).

### 4. topic/purpose 스키마 변경

- `cd VoiceVault && npx prisma validate` 재실행 → **"The schema at prisma/schema.prisma is
  valid 🚀"**.
- `prisma/schema.prisma:85-87`을 직접 읽어 `topic`/`purpose`/`issues` 셋 다
  `String? @db.Text`로 일치함을 확인.
- **정직하게 명시**: 라이브 DB 적용(`db push`) 여부는 확인 불가 — DATABASE_URL이 로컬을
  가리켜 실제 MySQL/MariaDB 연결이 되지 않는 기존 블로커(task-004 이후 계속) 그대로. 스키마
  파일 유효성만 검증했다.

### 5. buildSnippet 이전

- `node ./node_modules/jest/bin/jest.js src/lib/search/__tests__/snippet.test.ts --verbose`
  재실행 → **3 tests 전부 통과**.
- `grep`으로 import 확인:
  - `src/app/api/search/route.ts:12` → `import { buildSnippet } from '@/lib/search/snippet'`
  - `src/app/api/v1/knowledge/search/route.ts:35` → 동일 경로에서 import
  - `src/app/api/search/_lib/query.ts`에는 `buildSnippet` 정의가 더 이상 없음(이관 주석만
    존재)
  - `src/lib/search/snippet.ts` 파일 존재 확인(+ `__tests__/` 디렉토리)
  - 옛 `_lib/__tests__/query.test.ts`에도 `buildSnippet` 관련 assertion 없음(이관 주석만)
  - `v1/knowledge/search/route.ts`에 `_lib` 상대/절대 경로 참조 남아있지 않음(grep 결과 0건)

### 6. 전체 회귀

`~/.node-local/voicevault`(sync-local.sh로 최신화 후):
- `node ./node_modules/typescript/bin/tsc --noEmit` → **exit 0, 에러 0건**.
- `node ./node_modules/eslint/bin/eslint.js .` → **exit 0, 에러/경고 0건**.
- `node ./node_modules/jest/bin/jest.js` → **exit 0, Test Suites: 49 passed / 49 total,
  Tests: 566 passed + 1 skipped = 567 total, 0 failed**. Reviewer 수치(REV-011 "3회 연속
  49/566+1skip/567")와 정확히 일치, 이번 실행에서도 재현.
- `node ./node_modules/next/dist/bin/next build`(Turbopack) → **exit 0**, `/api/recordings`·
  `/api/auth/complete`·`/api/search`·`/api/v1/knowledge/search`·`/api/v1/knowledge/publish`
  등 전체 라우트 정상 등록 확인(빌드 로그에 전부 `ƒ`(Dynamic)로 나열됨).

### 실행 불가 항목 (정직하게 명시)

- whisper-service `/diarize` 엔드투엔드 라이브 호출 — pytest 미설치 + pip install 세션
  범위 밖(기존 제약) + NFS noexec가 컴파일된 Python 확장 로딩을 막음(Reviewer가 재현
  확인). `py_compile` + 코드 레벨 검증으로 대체.
- `prisma db push`(라이브 DB 반영) — DATABASE_URL이 로컬을 가리켜 연결 불가(기존 블로커,
  task-004 이후 공통). `prisma validate`(스키마 유효성)로 대체.
- Reviewer LOW 1건(`ecosystem.config.js` 0.0.0.0 바인딩 + 배포 시 ufw/nginx 미적용 시
  rate-limit 우회 가능성)은 코드 결함이 아니라 Phase 10 배포 절차 항목이라 QA 실행 검증
  범위에 포함하지 않음(Leader가 배포 체크리스트로 처리할 사안).

### 도메인 체크리스트 (범위 안 항목만)

- numSpeakers 상한(TS 실행검증 + Python 코드검증): ✅
- 초대코드 rate-limit(슬라이딩 윈도우 프로덕션 모듈 직접 호출 실측): ✅
- 업로드 크기 상한 413: ✅
- ffprobe fail-closed 400: ✅
- notebookId 소유권 검증(정보 유출 없는 동일 메시지): ✅
- topic/purpose 스키마(`prisma validate`): ✅
- buildSnippet 이전(테스트 + import 경로): ✅
- 전체 회귀(tsc/eslint/jest/build): ✅

### 종합 판정

**PASS.** 실행 가능한 범위(TS 전 영역: jest 4개 신규 스위트 + 전체 567 tests, tsc, eslint,
build, prisma validate, tsx로 프로덕션 rate-limit 모듈 직접 호출 실측)는 전부 재실행해
Reviewer 수치와 일치함을 직접 확인했다. 실행 불가 항목(whisper-service 엔드투엔드, 라이브
DB 반영)은 기존에 알려진 환경 제약이며 developer/Reviewer가 이미 동일하게 명시한 것과
일치— 이번 라운드가 새로 만든 gap이 아니다. 발견된 결함 0건.

## 최종 요약 (Leader 작성, 전 역할 완료 후)

**2026-08-26 22:54 완료.** Phase 9 완료 후 사용자에게 Phase 10 착수 여부를 물었으나 응답 대기 중, 그 사이 자격증명과 무관한 순수 코드 하드닝(ACTIVE.md가 "배포 전 반드시 해소"로 명시한 HIGH 2건 + 관련 MEDIUM 5건)을 이 task로 처리했다.

**경위**: Developer가 7개 항목 전부 구현(numSpeakers 1~20 상한을 route.ts+whisper-service main.py 양쪽에, 초대코드 rate-limit을 IP 기준 슬라이딩 윈도우로 신규 구현, 업로드 크기 상한 413, ffprobe fail-closed 전환, topic/purpose를 `@db.Text`로, notebookId 소유권 검증, task-007에서 두 라운드 보류됐던 buildSnippet cross-import까지 이번엔 간단히 정리) → Reviewer가 4개 중점 항목 전부 코드 확인+독립 재실행으로 **PASS**(Critical 0/High 0/Medium 0/Low 1) 확정 → QA가 Reviewer 주장을 그대로 믿지 않고 `tsx`로 rate-limit 모듈을 직접 호출해 5회/시간 상한 실측(7회 연속 호출 → `[true×5,false,false]`)까지 재현하며 **Pass, 결함 0건**.

**Leader 재확인**: `tsc --noEmit`(0 errors)와 `jest`(49 suites/566 passed+1 skip=567)를 직접 재실행해 QA·Reviewer 수치와 일치 확인.

**Reviewer가 발견한 코드 밖 이슈(LOW, Phase 10 배포 체크리스트로 이관)**: `ecosystem.config.js`가 Next.js를 `0.0.0.0`에 바인딩하는데 VoiceVault 전용 nginx vhost·ufw 규칙이 아직 없다(다른 9개 형제 프로젝트는 전부 적용됨, X-Real-IP 헤더 설정 포함) — 배포되기 전까지는 LAN 직결로 초대코드 rate-limit이 우회될 수 있음. Phase 10 착수 시 반드시 다른 프로젝트와 동일한 패턴 적용 필요.

**결과**: ACTIVE.md의 "배포 전 반드시" HIGH 2건(numSpeakers, 초대코드 무차별대입)이 전부 해소됐다. 남은 MEDIUM/LOW는 이번에 5건 추가로 해소(업로드크기·ffprobe·topic길이·notebookId소유권·buildSnippet), 신규 LOW 1건(nginx/ufw, 배포체크리스트)만 이월.

**Phase 10 착수 전 남은 것은 전부 사용자 자격증명/결정 의존**(DB 인증플러그인, Google OAuth, HF_TOKEN, home-m4-api 키, 실 포트원 계약, Phase 10 착수 여부 자체) — 이 지점부터는 진짜 사용자 개입이 필요한 지점이다.
