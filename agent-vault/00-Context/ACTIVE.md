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

## 다음 작업

0. **[완료] 업로드→전사→화자분리 경로 실측 완주**(2026-08-27, [[task-016-diarization-enable]]) — 첫 실제 업로드가 실패해 nginx 1MB 제한·pm2 메모리 상한 2건을 수정한 뒤 TRANSCRIBED/세그먼트 15개/화자 3명으로 완주. **단 전사까지이고, 템플릿 AI 분석→Obsidian 노트 생성 후속 경로는 아직 미검증**이다.
0-1. **한국어 음원·장시간(30~60분) 녹음 실측** — 검증은 영어 30초로만 했다. 한국어 전사 품질과 장시간 메모리 피크(8G 상한 적정성)는 미확인.
1. **라이브 브라우저 E2E 52시나리오 → [[task-014-live-browser-e2e]]** — task-015(CRUD 완결성) 배포가 끝나 착수 가능. Part 2 업로드 시나리오가 위 0번을 겸한다.
2. 사용자가 라이브 앱(`https://voice.미라클펭귄.com`)에서 기능 검토 중 — 추가 결함 발견 시 즉시 대응.
3. `alignSpeakers.ts` 정렬 품질(겹침 구간 배분)은 실제 녹음으로만 판정 가능 — 0번 수행 후 평가.
