---
project: VoiceVault
updated: 2026-08-27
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
- **자동 복구 등록부**(`HOME-SERVER_CONFIG/servers/linux/autostart/projects.json`)에 VoiceVault 미등록 — 재부팅 시 자동 기동 안 됨(운영 안정화 시 추가 검토).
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

## 다음 작업

**목록 순서대로 진행 중** — ①5분 타임아웃 ✅ / ②Qdrant 컬렉션 ✅ / ③LLM 타임아웃·조용한 실패 ✅ / ④REV-017 L-1 ✅

5. **[다음] 세그먼트 동시 수정 시 fullText lost update 가능성** — task-020 Developer의 신규 관찰, **미검증**. 직렬화 지점(`transcript.update`)을 `findMany` **뒤에** 잡아, 두 요청이 서로 다른 세그먼트를 동시에 고치면 나중 것이 앞의 미커밋 수정을 못 본 채 덮어쓸 수 있어 보인다. `tokenLedger.ts`처럼 맨 앞 `SELECT ... FOR UPDATE`면 해소되는 형태. **이번 변경들과 무관한 선행 결함**이며, 먼저 재현되는지부터 확인할 것.
6. **라이브 브라우저 E2E 52시나리오 → [[task-014-live-browser-e2e]]** — 코드 레벨 결함이 대부분 정리돼 이제 화면 검증의 가치가 가장 크다. Part 2 업로드 시나리오는 실측 완주했으므로 축약 가능. **소유 세션이 `voicevault-b6`이므로 착수 전 조율 필요.**
7. **whisper `max_memory_restart: 8G`의 60분 적정성** — 35분은 통과했으나 피크를 기록하지 않았다. 60분 녹음 시 재확인.
8. **분석 경로의 구조 전환 검토** — task-021에서 확인된 천장: 분석 최악 대기 ≈520초 대 nginx `proxy_read_timeout` 600초로 **여유 80초뿐**이다. 값을 더 키울 여지가 없으므로 다음 조정은 구조여야 한다(분석도 전사처럼 fire-and-forget + 폴링).
9. REV-019 잔여 Medium/Low, `developer.md` 역할 계약 갱신(`__tests__` 금지 조항이 4라운드 연속 지시와 충돌 — 사용자 판단 대기).

## 사용자가 지금 해볼 만한 것

`주짓수수업-3차검증`(524세그먼트)에 **템플릿 분석을 실행**하면 Obsidian 노트 생성까지 처음으로 실제 한국어 콘텐츠로 돌아간다. 추천은 이미 실측했다 — `tpl-lecture`(강의), `tpl-meeting`(회의/진행) 2건을 정확히 짚었다.
