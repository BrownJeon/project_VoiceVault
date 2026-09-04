---
project: VoiceVault
updated: 2026-09-04
tags:
  - type/context
---
# 현재 상태

## 🟢 라이브 배포 진행 중 (2026-08-27)

Phase 0~10(코드 레벨 범위)이 전부 완료된 뒤, 사용자가 직접 인프라를 붙이기 시작해 **처음으로 실제 운영 환경이 살아있는 상태**가 됐다.

- **DB**: NAS MariaDB(`192.168.219.154:3306`)에 `voicevault` DB+계정 신규 프로비저닝 완료(`scripts/grant-voicevault-user.sql`, 이 파일은 평문 비밀번호 포함이라 `.gitignore` 처리됨— 커밋 금지). `prisma db push`로 스키마 반영, `npm run db:seed`로 Owner 계정(`ifries8611@gmail.com`)+시스템 템플릿 6종 시딩 완료.
- **Google OAuth**: 사용자가 Cloud Console에서 클라이언트 발급, `.env`에 반영 완료. 실제 로그인 성공 확인됨.
- **nginx**: `voice.미라클펭귄.com`(최초 `voicevault.*`로 만들었다가 사용자 요청으로 축약) vhost 배포 완료, career/thinker와 동일 패턴(자체 OAuth라 Authelia 미포함).
- **pm2**: `voicevault`(Next.js, 포트 3008) 라이브 기동 중. `voicevault-whisper`(127.0.0.1:8090)도 기동 중 — 전사·화자분리 모두 로딩 완료(`pm2 save` 영속화).

## 🚨 라이브 첫 로그인에서 발견·수정한 긴급 결함 ([[task-013-nav-and-list-pages]])

DB/OAuth가 없던 지난 세션들은 로그인 후 흐름을 한 번도 실제로 타보지 못해서, 로그인 직후 랜딩 경로(`/notebooks`)가 **404**이고 앱 전체에 페이지 간 네비게이션이 아예 없다는 결함이 지금까지 발견되지 않고 있었다. 사용자가 실제로 로그인해보다가 이 결함을 발견 → 당일 긴급 라운드로 Developer→Reviewer(완전PASS)→QA(라이브 curl 실측)까지 마치고 Leader가 직접 pm2 재기동·재검증까지 완료했다. 지금은 로그인 후 `/recordings/upload`로 착지하고, 상단 네비게이션(녹음/템플릿/노트북/컬렉션/지식소스/검색/Ask/관리자)으로 전 기능 이동 가능하다.

**다음 라운드 후보(비차단)**: `/login`의 Google 링크가 `callbackUrl`을 전달하지 않아 딥링크 보존이 죽어있음(보안 결함 아님).

## 🟢 AI 연동 정상화 (2026-08-27)

`AI_API_KEY` 설정 후 `/v1/chat`이 전부 500이었는데, M4의 **Redis 유닉스소켓(`/tmp/redis.sock`) 부재**가 원인이었다(home-m4-api `.env`는 소켓을 기대하는데 Redis가 포트로만 떠 있었음 → 인증·rate limit이 필요한 모든 엔드포인트 다운, `/health`만 200이라 겉보기엔 정상). `redis.conf`의 `unixsocket`을 활성화하고 `brew services restart redis`로 해결. glm-4.7-flash 정상 응답 확인(9.9초).

**모델 선택**: `glm-4.7-flash` 유지 확정. GLM-5 적용을 검토했으나 744B(최소 변형도 320B)로 M4(24GB RAM)에서 실행 불가 — 사용자와 함께 확인 후 기각.

**중요 발견 — 이 워크스페이스의 다른 프로젝트도 해당**: home-m4-api `/v1/chat`은 클라이언트가 system 메시지를 첫 번째로 보내지 않으면 **주식분석가 프롬프트(4.8KB, JSON 강제)를 자동 주입**한다. VoiceVault의 5개 LLM 경로(템플릿분석·자동추천·Ask·마인드맵·공유포맷팅)는 전부 자체 system 메시지를 선행 전송해 안전함을 확인했다(system 없는 `call()`은 프로덕션 미사용).

## 🟢 전사(whisper-service) 기동 완료 (2026-08-27)

검증 세션이 "전사 기능이 구현 안 됨"으로 보고했으나 **실제로는 코드 843줄이 전부 완성돼 있었고 실행 환경만 없던 것**이었다(업로드 라우트의 `runTranscriptionPipeline` 연결까지 이미 존재). 조치:

- 전용 venv `~/.node-local/voicevault-whisper/venv`에 `requirements.txt` 설치(**7.4GB** — torch/whisperx/pyannote/faster-whisper). NFS가 noexec은 아니지만 용량·I/O 때문에 node_modules와 같은 관례로 로컬 디스크에 뒀다.
- `ecosystem.config.js`의 `voicevault-whisper`에 **"배포 시 실측 후 채운다"고 비워둔 venv 경로를 확정 기입**, pm2 등록 + `pm2 save`.
- 실측 검증: `/health` → `{"status":"ok","whisperLoaded":true,"diarizationLoaded":false}`, `POST /transcribe-chunk`에 실제 wav 투입 → **HTTP 200 / durationSec 정확 / 2.7초**.

**핵심 발견**: `main.py`가 전사 모델과 화자분리 모델을 **각각 별도 try/except로 로딩**하므로 서비스는 `HF_TOKEN` 없이도 뜨고 `/transcribe-chunk`도 200을 반환한다. 다만 **사용자 업로드 경로는 그것만으로 동작하지 않았다** — 아래 화자분리 절 참고.

## 🟢 화자분리(pyannote) 활성화 완료 (2026-08-27) — [[task-016-diarization-enable]]

사용자가 HF 토큰을 발급·기입하면서 활성화했다. 과정에서 결함 2건을 해소했다.

1. **토큰이 Python 프로세스에 도달하지 않음**: `main.py`는 dotenv를 쓰지 않는데 pm2 whisper 앱에 `env` 블록이 없었다(`pm2 jlist`로 `HF_TOKEN=None` 실측). `ecosystem.config.js`가 `.env`를 직접 파싱해 `HF_TOKEN`/`DIARIZATION_MODEL`만 주입하도록 수정 — 토큰 값은 `.env`에만 남고 커밋 대상 파일에는 들어가지 않는다.
2. **torch 2.8 ↔ pyannote 3.4.0 역직렬화 비호환**: PyTorch 2.6부터 `torch.load`의 `weights_only` 기본값이 `True`로 바뀌어 체크포인트 로딩이 거부됐다. `weights_only=False`는 **외부에서 매번 내려받는 파일에 임의 코드 실행 경로를 여는 것**이라 기각하고, 실제 필요한 4개 클래스(`TorchVersion`/`Specifications`/`Problem`/`Resolution` — 전부 str·dataclass·enum)만 `add_safe_globals`로 명시 허용했다.

검증: `/health` `diarizationLoaded:true`, 실제 대화 30초 음원 → **12구간·화자 3명 자동 식별·겹쳐 말하기 검출**(11.1초). 순음 입력은 VAD가 정상 기각(0건)하는 것까지 확인.

### ⚠️ 이 수정 전에는 모든 업로드가 FAILED로 끝났다

`pipeline.ts:143`의 `await diarize(...)`에 try/catch가 없어 503이 그대로 `:194` catch로 가 `status='FAILED'`(`:215`)로 마감된다. 즉 화자분리가 비활성인 동안에는 전사 청크가 아무리 잘 처리돼도 `TranscriptSegment`가 한 건도 저장되지 않았다.

**검증 공백의 교훈**: 오전에 `POST /transcribe-chunk` 200을 근거로 "전사 동작"을 보고했는데, 그것은 엔드포인트 단위 검증이었을 뿐 사용자가 실제로 쓰는 업로드 경로를 증명하지 못했다. 파이프라인 중간 단계를 개별 호출로 검증했다면 **그 단계가 속한 전체 경로의 성공 여부를 따로 확인**해야 한다.

## 🟡 아직 안 갖춰진 것

- **실 PG(포트원) 연동**: [[task-010-phase9-billing-structure]] 참고, 별도 라운드.
- **npm audit 기존 취약점 4건**(ajv ReDoS moderate 1, prisma 전이의존 deepmerge-ts high 3) — 검토 필요.
- ~~자동 복구 등록부에 VoiceVault 미등록~~ → **2026-08-31 해소**(백로그 A-3). `voicevault`(3008,`/login`)·`voicevault-whisper`(8090,`/health`) 등록, 실제 cron 틱에서 검사 확인. 음성 대조군으로 워치독이 실제로 잡는 것까지 검증. 근거는 autostart README 변경 이력.
- **HOME-SERVER_CONFIG 저장소-실서버 드리프트**: career/thinker/odinue vhost가 실서버엔 있지만 저장소 사본엔 없음(이번 조사 중 발견, VoiceVault 작업 범위 밖이라 미조치).

## 남은 이슈(블로킹 아님, 추적) — 상세는 각 task 파일

- **[MEDIUM]** fire-and-forget 고아 레코드(task-002), formatter.ts/schemaValidate.ts ajv 로직 중복(task-009)
- **[LOW 다수]** task-003/005/007/009/010 참조

## 🟢 35분 한국어 녹음 전 구간 완주 (2026-08-28)

사용자의 실제 주짓수 수업 녹음(2111초, 33MB)이 **업로드→전사→화자분리→DB저장→세그먼트 수정**까지 전 구간을 통과했다. 세그먼트 524개·화자 2명·전문 6913자, 한국어 전사는 실용 수준(수업 지도 내용이 그대로 읽힌다).

여기까지 오는 데 **같은 계열 결함 4건**을 연달아 넘었다 — 전부 "짧은 작업 기준 기본값"이라 30초 샘플로는 원리적으로 발견할 수 없었던 것들이다.

| # | 기본값 | 증상 | 조치 |
|---|---|---|---|
| 1 | nginx `client_max_body_size` 1MB | 업로드가 앱에 도달조차 못함 | 512m + 타임아웃 ([[task-016-diarization-enable]]) |
| 2 | undici `headersTimeout` 300초 | 화자분리에서 죽음(18분 소요) | fetch→node:http ([[task-018-fetch-headers-timeout]]) |
| 3 | Prisma 대화형 트랜잭션 5초 | DB 저장에서 죽음(8364ms) | 작업 축소+예산 유도 ([[task-019-transaction-timeout]]) |
| 4 | 같은 5초, 세그먼트 수정 경로 | **전사 성공 순간 열림** | 예산 공유 모듈 ([[task-020-segment-edit-tx-budget]]) |

4번은 Reviewer가 잡지 않았다면 전사 성공 보고 직후에 터졌을 것이다. `$transaction` 호출부 11곳을 배열형/콜백형으로 전수 분류해 **이 계열의 미조치 인스턴스가 없음**을 확인했다.

**라이브 실측으로 확보한 계수 근거**: 파이프라인 `segments=524 elapsed=1781ms budget=75720ms`(예산의 2.4%), 세그먼트 수정 2.31초(기본 상한 5초에 임계로 근접 — 결함이 실재했음을 확인).

**Qdrant 컬렉션 `docs.voicevault`가 아예 생성된 적이 없어** 모든 분석에서 벡터 저장이 조용히 실패하고 있었다(코드 주석에 "운영자가 사전에 1회 생성" 명시된 수동 단계 누락). M4 운영자 토큰으로 생성 완료, 한국어 질의→영어 전사본 검색 동작 확인(유사도 0.53).

## 📍 인수인계 (2026-08-28 마감 기준)

**다른 세션이 이어받을 때 이 절부터 읽으면 된다.**

### 지금 상태

| 항목 | 값 |
|---|---|
| VoiceVault 커밋 | `b094fe2` · 미커밋 0 · origin 동기화 |
| home-m4-api 커밋 | `26c1e4b` · **배포 완료**(webhook-deploy exit=0, M4 재기동) |
| 테스트 | 87스위트 / 1081통과 + 1skip |
| pm2 | `voicevault` · `voicevault-whisper` 둘 다 online |
| 앱 | https://voice.미라클펭귄.com |

**Recording 4건** — `주짓수수업-3차검증`(2111초·524세그먼트·분석 4건)이 **전 구간 완주한 실사용 데이터**다. FAILED 2건은 수정 이전 시도라 재현 가치가 없다(하나는 사용자 업로드본이라 임의 삭제하지 않았다).

### 오늘 무슨 일이 있었나 — 한 문장

**35분 한국어 녹음 하나를 끝까지 처리하기 위해 같은 성격의 벽 일곱 개를 연달아 넘었다.**

| # | 위치 | 값 | 조치 |
|---|---|---|---|
| 1 | nginx `client_max_body_size` | 1MB | 512m ([[task-016-diarization-enable]]) |
| 2 | undici `headersTimeout` (전사) | 300초 | fetch→node:http ([[task-018-fetch-headers-timeout]]) |
| 3 | Prisma 대화형 트랜잭션 | 5초 | 작업 축소+예산 유도 ([[task-019-transaction-timeout]]) |
| 4 | 같은 5초 (세그먼트 수정) | 5초 | 예산 공유 모듈 ([[task-020-segment-edit-tx-budget]]) |
| 5 | undici `headersTimeout` (LLM) | 300초 | fetch→node:http ([[task-021-llm-timeout-and-silent-failure]]) |
| 6 | LLM 자체 예산 | 222초 | 실측 기반 재유도 (같은 task) |
| 7 | **home-m4-api → Ollama** `read` | 300초 | 연산별 분리 (home-m4-api `task-002`) |

**전부 "짧은 작업 기준으로 정해진 기본값"**이고, 30초 샘플로는 원리적으로 발견할 수 없었다. 여섯 번은 값으로 풀렸고 **일곱 번째에서 처음으로 구조를 바꿨다** — 분석을 fire-and-forget+폴링으로 전환([[task-022-async-analysis]], 220.9초 → 응답 1.7초).

> **이 패턴을 기억할 것**: 2번과 5번이 같은 벽이었는데 다른 경로였다. 한 곳을 고치고 같은 원인의 다른 경로를 놓쳤다. 새 결함을 만나면 **같은 원인이 다른 경로에도 있는지 먼저 확인**하라.

### ⚠️ 다음 세션이 가장 먼저 알아야 할 것

1. **[사용자 지시] 모바일 UX 개선 8건이 대기 중** → [[task-023-mobile-ux-round]]. 사용자가 "내일부터 작업 진행"하겠다고 했다. **1번 항목(프로필)의 요구가 원문에서 잘려 있어 선결 확인이 필요하다** — 추측으로 구현하지 말 것.
2. **Qdrant 자동 백업 cron이 실재하지 않는다.** home-m4-api 문서(§9.6.1)는 `0 4 * * *`로 적고 있으나 M4 crontab에 없고 로그도 없다. **KB 벡터가 백업되지 않고 있다.** home-m4-api 소관.
3. **실제 브라우저·모바일 검증이 아직 0회다.** 오늘 일곱 번 겪은 "코드상 맞지만 실제로는 안 되는" 사례가 화면 계층에도 남아 있을 가능성이 높다.

## 📍 실측 스냅샷 (2026-08-28 13:4x 기준)

기억이 아니라 실측으로 확인한 현재 상태다. 세션 인수인계 시 여기부터 보면 된다.

| 항목 | 값 |
|---|---|
| 배포 | `49e63f5` · 빌드 08-28 13:40 · origin 동기화됨 · 미커밋 0 |
| pm2 | `voicevault` online(13:40) · `voicevault-whisper` online(08-27 21:47) |
| whisper | `whisperLoaded:true, diarizationLoaded:true` |
| Qdrant | `docs.voicevault` **69 points** / green |
| vault 노트 | 1건 (30초 검증본만 — 35분 녹음은 분석 미실행) |

**Recording 4건**

| 상태 | 길이 | 세그먼트 | 화자 | 분석 | 제목 |
|---|---|---|---|---|---|
| ANALYZED | 30초 | 15 | 3 | 4 | 검증-전체경로-2차 (Leader 검증용) |
| **TRANSCRIBED** | **2111초** | **524** | **2** | **0** | **주짓수수업-3차검증** ← 사용자 실녹음, 완주본 |
| FAILED | 2111초 | 0 | 0 | 0 | 20260826_주짓수수업 (사용자 최초 업로드, 수정 전) |
| FAILED | 2111초 | 0 | 0 | 0 | 주짓수수업-타임아웃수정검증 (Leader 2차, P2028로 실패) |

> FAILED 2건은 수정 **이전** 시도라 재현 가치가 없다. 사용자 확인 후 정리 대상(둘 중 하나는 사용자 업로드본이라 임의 삭제하지 않았다).

**Qdrant 69포인트 구성 실측**: 67건이 35분 한국어 강의 전사본(`cmtcbeemn…`), 나머지가 30초 검증본. **분석을 돌리지 않아도 전사만으로 Ask 검색 대상이 된다**는 것이 확인됐다(한국어 질의로 실제 강의 내용이 검색됨).

## 🟢 모바일 UX 개선 8건 **전부 완료·배포** (2026-08-29) — [[task-023-mobile-ux-round]]

사용자 지시("승인이 필요할 때까지 차례대로")에 따라 네 라운드로 나눠 진행했다.

| 라운드 | 항목 | 커밋 | 핵심 |
|---|---|---|---|
| A | 3 가독성 · 4 카드 전체 클릭 · 5 복귀 버튼 · 8 상세 배치 | `db4d30c` | 시맨틱 색 토큰 9종으로 36파일 전환 |
| B | 2 모바일 전면 대응 | `be9deb0` | 드로어 네비·sticky 헤더·44px 터치 대상 147곳 |
| C | 6 분석 진행률 · 7 전사 진행내역 | `c838187` | 스키마 변경 0으로 단계·청크·경과 표시 |
| D | 1 프로필·결제 표기·데이터 내보내기/삭제 | `30ea242` | `/profile` 신설, 동기 스트리밍 ZIP, 기존 결함 2건 동시 수정 |

테스트: 87스위트 1081통과 → **101스위트 1247통과 + 2skip**(+14스위트 / +166케이스).
pm2 `voicevault` 재기동 4회 — 매번 **재기동 전 RUNNING 0건을 실측 확인**해 고아를 만들지 않았다.
배포 후 데이터 무결 확인: Recording 4 · TranscriptSegment 539 · Analysis 8.

### ✅ 라운드 D 미검증 항목 해소 (2026-09-01)

**`/profile`「영구 삭제」 200 경로를 전용 프로브 계정으로 실제 실행했다.** 콘텐츠 7종·CASCADE 6종 전부 0,
보존 대상(User·원장·사용량·시스템템플릿) 잔존, 파일 삭제, 멱등 재실행 수렴, **Owner 데이터 불변**.
**Qdrant e2e 증명: 삭제 전 벡터 2건 → 후 0건** — "Ask 검색에 삭제된 내용이 남는다"는 핵심 위험이
실제로 발생하지 않음을 확인. **사용자에게 안내했던 「삭제는 누르지 않기」 제약은 해제 가능하다.**

그 과정에서 확인된 두 가지:
- **`syncRecordingToKb`는 OWNER 전용**(`role !== 'OWNER'` return). MEMBER 콘텐츠는 애초에 KB에
  들어가지 않으므로 그들에겐 이 위험이 없고, 삭제의 Qdrant 정리도 사실상 OWNER 전용이다.
- **앱-DB 시계 드리프트 없음**(task-025 §10 잔여 실측 해소). raw `NOW(3)`는 KST 문자열을 돌려줘
  UTC로 오독되지만, **Prisma `DateTime`은 앱 시계와 정확히 왕복**한다 → 시효 판정 건전.

D-1(선독 순서)은 `invocationCallOrder` 단언으로 고정됐다(뮤테이션 RED 확인, skip 2→1).

### A. 최우선 — 전체 잔여 작업은 [[task-024-post-023-backlog]]에 정의됨

**권장 착수 순서: A-1 → A-3 → A-2+D-1 → A-4. B-1(실기기)은 사용자 협조 대기라 병행.**

1. **A-1 고아 `RUNNING` × 409** 🔴 — 분석 중 재기동 한 번이면 **그 템플릿은 영구히 재분석 불가**.
   라운드 C가 표시만 하고 빠져나갈 길을 못 만들었다. `TRANSCRIBING` 고아도 같은 구조 — 함께 처리.
2. **A-3 자동복구 등록부 미등록** 🟠 — 실측 확인: `projects.json`에 6개만 있고 VoiceVault가 없다.
   **"pm2 online인데 무응답" 사고(워크스페이스 4회)의 유일한 사각지대.** 값싸고 영향이 크다.
3. **A-2 「영구 삭제」 200 경로 검증 + D-1 선독 뮤테이션 재작성** 🔴 — 같은 픽스처를 쓰므로 묶는다.
   **⛔ Owner 계정으로 절대 실행 금지, 전용 테스트 계정만.**
4. **A-4 Qdrant 백업 부재** 🟠 — 재색인 스크립트 존재 여부부터 확인.
5. **B-1 실기기 육안 확인** 🟠 — 정적 분석으로 판단 불가한 항목 7가지. 사용자 일정에 달려 있으니
   **대기가 되지 않도록 A군을 막지 않는다.**

### B. 검증 공백
- **[[task-014-live-browser-e2e]] 라이브 브라우저 E2E 52시나리오** — 소유 세션이 `voicevault-b6`이므로 착수 전 조율 필요. task-023과 범위가 겹치므로 순서 조정 권장.
- **실제 모바일 기기 검증** — 갤럭시 S26 플러스. 이력 0회.

### C. 기술 부채 (블로킹 아님)
- **세그먼트 동시 수정 시 fullText lost update 가능성** — [[task-020-segment-edit-tx-budget]] Developer의 미검증 관찰. 직렬화 지점(`transcript.update`)을 `findMany` 뒤에 잡아, 두 요청이 서로 다른 세그먼트를 동시에 고치면 나중 것이 앞의 미커밋 수정을 못 본 채 덮어쓸 수 있어 보인다. `tokenLedger.ts`의 맨 앞 `SELECT ... FOR UPDATE` 패턴이면 해소되는 형태. **먼저 재현 여부부터 확인할 것.**
- **고아 `RUNNING` 정리** — 전사·분석 도중 pm2 재기동 시 그 건이 멈춘 채 복구되지 않는다(작업 큐 없는 MVP 구조). [[task-022-async-analysis]]가 이 한계를 분석 경로까지 넓혔다. 실패 기록 트랜잭션마저 실패하면 클라이언트가 무한 폴링한다.
- **전사 24k자 절단** — `promptBuilder.ts:29-30`이 앞 16k+뒤 8k로 자른다. 60분 녹음은 일부만 분석된다. **한도를 키우면 곧바로 LLM 타임아웃과 충돌하므로 두 건을 같은 라운드에서 함께 결정해야 한다**(analyst 영역).
- **`mindmap`·`ask`·`share`는 여전히 동기** — 세 경로의 실측 소요시간이 **없다**. 짧을 것으로 보이나 재본 적 없다.
- **whisper `max_memory_restart: 8G`의 60분 적정성** — 35분은 통과했으나 피크 미기록.
- **분석 실패 시 녹음 삭제 환불 계약 불일치** — `pipeline.ts`는 환불 farming을 막으려 삭제를 감지하는데 `analyze`엔 그 감지가 원래부터 없다.
- REV-019 잔여 Medium/Low.
- ~~`developer.md` 역할 계약(`__tests__` 금지) 사용자 판단 대기~~ → **2026-08-29 사용자 확정, 종결.**
  **신규 테스트 = QA / 자기 변경으로 깨진 기존 테스트만 Developer가 갱신**(검증 의도 유지, 대상
  문자열·선택자만). `.claude/agents/developer.md`에 반영 완료.
  > ⚠️ 이 줄이 "대기"로 남아 있던 탓에 에이전트들이 라운드마다 같은 항목을 재에스컬레이션했다
  > (task-028에서 6번째). **규칙은 이미 정해졌다** — Analyst가 사양을 쓸 때 Developer에게 신규
  > 테스트를 배정하지 않는 것이 남은 실무 과제이고, 그건 사양 작성 규칙이지 미결 사항이 아니다.

### D. 인프라 (home-m4-api 소관)
- **Qdrant 자동 백업 cron 부재** — 위 인수인계 절 참조.
- 학습 데이터 경로 고아화.


## 🟢 백로그 A군 전부 완료 (2026-09-04) — [[task-027-kb-reindex]]

마지막 A군 항목 **A-4(Qdrant 자동 백업 cron 부재)** 의 완화책을 감사·QA·라이브 실행까지 마쳤다.
커밋 `c3f102c`, origin 동기화, jest **111스위트 1397통과**.

### 이 라운드가 드러낸 것 — 라운드가 조용히 유실될 수 있다

task-027은 09-02에 구현·커밋(`aa6d65e`)됐으나 **같은 날 502 장애조치(`65d3e51`)와 사용자 보고
검색 결함(task-028·029)이 끼어들어 Reviewer 인계 직후 중단**됐다. 즉 **감사도 QA도 받지 않은 코드가
이틀간 배포된 채 방치**돼 있었고, **칸반 Doing이 비어 있었던 것이 그 유실을 숨겼다.**

> **예방책(다음 세션도 지킬 것)**: 작업을 다음 역할에게 넘길 때 **칸반 Doing에 남긴다.**
> Doing이 비어 있다는 것과 진행 중인 일이 없다는 것은 다르다.

### 무엇이 증명됐나

**"Qdrant가 날아가도 DB에서 복구된다"** — A-4의 핵심 주장이 라이브에서 실증됐다.
`--apply` 3/3 성공·exit 0, **멱등성 points 131 → 131**, 재색인 후 `"가드 패스 연습"` 검색이
**0.7103**으로 실제 해당 구간을 1위로 돌려준다.

### 이 라운드에서 확보한 사실 (재사용할 것)

| 사실 | 근거 |
|---|---|
| **home-m4-api 인증 헤더는 `X-API-Key`** (Bearer 아님) | `kbClient.ts:106`. Bearer로 부르면 401 `missing X-API-Key header` |
| **`AI_API_KEY`는 설정돼 있고 `docs.voicevault` scope도 있다** | `/stats` 200 (`assert_collection_scope` 통과). task-008의 "미설정" 기록은 옛것 |
| **Qdrant 색인 드리프트 없음** | DB 3건 = 131포인트. 08-28의 69 → 증분 62는 3번째 녹음(488seg) 색인분, `488/524×67≈62.4`로 비례 일치 |
| **`eslint`는 종료 코드로 판정하면 안 된다** | 미사용 변수는 warning만 내고 **exit 0**. 반드시 출력을 볼 것 |
| **현재 `User` role 분포 `OWNER=1`** | MEMBER 부재 → 테넌시 위험 실피해 현재 0 |
| **재색인 대상 조건** | `role==='OWNER' && transcript!=null && segments>0`. **분석 존재 여부는 조건이 아니다** |

### 남은 한계와 그 근본 원인 → 백로그 F-7

재색인은 **덮어쓰기만 하고 지우지 못한다.** 근본 원인은 home-m4-api KB API에 `scroll`·
`delete-by-filter`가 **없다는 것**이다(Reviewer가 `app/kb.py` 전수 확인). 그래서 청크 수가 줄어든
소스의 orphan 포인트가 남고, 그건 **"Ask 검색에 삭제된 내용이 계속 나온다"**는 이 프로젝트 핵심
위험 그 자체다. 현재는 **경고 + "완전 재구축은 컬렉션을 비우고 다시 만든다"는 운영 절차**로 우회 중.
근본 해결은 home-m4-api 소관 → 칸반 F군 **F-7**.

### 다음 작업

**A군이 비었으므로 다음은 B-1(실기기 육안 확인, 사용자 협조 필요)이다.** 실기기 검증 이력이 여전히
**0회**이고, 정적 분석으로 판단 불가한 항목이 7가지 있다. B-1이 대기 중이면 **C-2(mindmap·ask·share
동기 경로 실측 — 실측 자체가 아예 없다)** 를 먼저 돌릴 수 있다.
