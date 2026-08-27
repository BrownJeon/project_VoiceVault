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
- **pm2**: `voicevault`(Next.js, 포트 3008) 라이브 기동 중. `voicevault-whisper`는 미기동(pip install/HF_TOKEN 미준비, 아래 참고).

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

**핵심 발견**: `main.py`가 전사 모델과 화자분리 모델을 **각각 별도 try/except로 로딩**하므로 **`HF_TOKEN` 없이도 전사는 정상 동작**한다. 화자분리(pyannote)만 비활성이며, 토큰을 넣고 재기동하면 켜진다.

## 🟡 아직 안 갖춰진 것

- **화자분리(pyannote)**: `HF_TOKEN` 미설정 — 전사는 되지만 "누가 말했는지" 구분이 안 됨. 사용자가 HuggingFace 가입 → `pyannote/speaker-diarization-3.1` 라이선스 동의 → Access Token 발급 필요.
- **실 PG(포트원) 연동**: [[task-010-phase9-billing-structure]] 참고, 별도 라운드.
- **npm audit 기존 취약점 4건**(ajv ReDoS moderate 1, prisma 전이의존 deepmerge-ts high 3) — 검토 필요.
- **자동 복구 등록부**(`HOME-SERVER_CONFIG/servers/linux/autostart/projects.json`)에 VoiceVault 미등록 — 재부팅 시 자동 기동 안 됨(운영 안정화 시 추가 검토).
- **HOME-SERVER_CONFIG 저장소-실서버 드리프트**: career/thinker/odinue vhost가 실서버엔 있지만 저장소 사본엔 없음(이번 조사 중 발견, VoiceVault 작업 범위 밖이라 미조치).

## 남은 이슈(블로킹 아님, 추적) — 상세는 각 task 파일

- **[MEDIUM]** fire-and-forget 고아 레코드(task-002), formatter.ts/schemaValidate.ts ajv 로직 중복(task-009)
- **[LOW 다수]** task-003/005/007/009/010 참조

## 다음 작업

0. **[최우선·착수대기] CRUD 완결성 개선 → [[task-015-crud-completeness]]** — 사용자 요구("전사데이터·템플릿·지식소스 등 모든 항목 수정·삭제 가능")에 따라 신설. 사전 코드 조사로 **녹음 삭제는 API조차 없고**, 템플릿·지식소스·태그·Ask스레드는 API만 있고 UI가 없음을 확정. HIGH 3건 포함 IMP-001~007. **다른 세션 마무리 종료 후 이 작업부터 착수**하고, 그 다음 [[task-014-live-browser-e2e]](라이브 브라우저 E2E 52시나리오)로 개선분까지 한 번에 검증한다(A안).
1. 사용자가 라이브 앱(`https://voice.미라클펭귄.com`)에서 계속 기능 검토 중 — 추가 결함 발견 시 즉시 대응.
2. AI_API_KEY(home-m4-api) 설정하면 템플릿 분석·Ask Q&A 등 AI 기능도 라이브 테스트 가능해짐.
3. whisper-service 기동(pip install+HF_TOKEN)은 별도 준비 필요 — 우선순위는 사용자 판단.
4. git+Gitea push: 이번 라운드(task-013) 아직 미push — 다음에 정리해서 커밋.
