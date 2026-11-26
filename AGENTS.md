<!-- Generated from CLAUDE.md by cc-sync-codex/sync-projects.py. Preserve project facts in the source. -->

<!-- APP-VERSION-PROJECT:BEGIN -->
## 버전 관리 (2026-11-24)

워크스페이스 공통 `APP-VERSION-POLICY`를 따른다. 앱·배포 버전은 `메이저.마이너.패치`의 숫자 세 항목(`M.m.p`)을 사용한다.

- 새 사용자 전달용 빌드·배포의 기본은 **패치 증가**다. 예: `1.18.0 → 1.18.1`.
- **마이너 증가**는 사용자가 명시한 때 적용하고 패치를 0으로 초기화한다. 예: `1.18.3 → 1.19.0`. 메이저 증가나 특정 버전 지정도 사용자 지시를 따른다.
- 버전 정본과 마지막 전달·배포 기록을 확인해 릴리스마다 한 번 정한다. 같은 릴리스의 검증·재빌드·재시도에는 동일 버전을 사용한다. Android의 신규 전달·배포는 기존보다 큰 `versionCode`를 사용한다.
- Android AAB를 빌드할 때마다 공통 정책에 따라 같은 버전의 `RELEASE-NOTES.md`를 AAB와 함께 준비한다. 빌드 출력·전달 경로를 기록하고 Play Console에 붙여넣을 본문을 구분한다.
<!-- APP-VERSION-PROJECT:END -->

# VoiceVault

**녹음 전사·템플릿 AI분석·지식저장소 웹앱 — 플라우드노트(Plaud Note) 벤치마킹 (voice.미라클펭귄.com)**

휴대폰으로 녹음한 파일을 업로드하면 WhisperX+화자분리로 전사하고, 사전에 만들어둔 템플릿으로 AI 분석해 Obsidian vault 기반 지식저장소를 구축한다. 다른 프로젝트(bjj-trainning 등)와는 코드/DB를 직접 결합하지 않고, VoiceVault가 제공하는 지식 API로만 느슨하게 연계한다.

## 기술 스택

| 영역 | 기술 |
|------|------|
| 프론트엔드·API | Next.js 16 (App Router) + TypeScript + Tailwind v4 |
| 데이터베이스 | MariaDB (NAS, Prisma 6) |
| 인증 | Google OAuth(`shared/auth-oauth` 코어 재사용) + httpOnly 쿠키 세션 + 초대코드 게이트(env `SIGNUP_INVITE_CODE`) |
| 메인 LLM | home-m4-api `/v1/chat` (Ollama, `AI_API_MODEL` 기본 **`qwen2.5:14b-instruct`**) — Claude CLI 구독 미사용. `glm-4.7-flash`는 추론(thinking) 모델이라 570초 천장 안에 못 끝내 2026-09-04 교체(task-034), `llama3.3`(70.6B/42.5GB)은 M4 24GB RAM 초과로 **사용 불가** |
| STT+화자분리 | WhisperX(faster-whisper)+pyannote.audio 3.x, 상시구동 FastAPI(`whisper-service/`, 127.0.0.1:8090) |
| 지식저장 | MariaDB(운영데이터) + `files/voicevault/knowledge-vault/`(Obsidian 마크다운, 단방향 파생 뷰) |
| Ask Q&A 검색 | home-m4-api `/v1/kb/docs.voicevault/search` (Qdrant, bge-m3) |
| 결제 | 포트원(PortOne)+토스페이먼츠 신모듈 빌링키 |
| 공유 | `ShareChannel` 추상화(1차 EMAIL만 구현, TELEGRAM/KAKAO는 인터페이스만) |

## 디렉토리 구조

```
VoiceVault/
├── .claude/{settings.json, agents/{leader,designer,developer,analyst,reviewer,qa,deployer,judge,codex}.md}
├── deploy.yml               # 배포 매니페스트 (docs/dev-deploy-workflow.md §3)
├── .devmirror               # 로컬 실행 미러 대상 (scripts/sync-local.sh 공용본)
├── agent-vault/{00-Context,10-Flow,20-Log,30-Knowledge}
├── (knowledge-vault는 소스 트리 밖) # → /home/brownjeon/NFS/.../project/files/voicevault/knowledge-vault/
│                              #   원본 음성(files/voicevault/users/)과 같은 데이터 루트. 2026-08-27 이전
├── prisma/{schema.prisma, seed.ts}
├── whisper-service/          # WhisperX+pyannote FastAPI (상시구동)
├── src/
│   ├── app/                  # 페이지 + API Route (api/v1/knowledge/*는 대외 공개 API)
│   ├── components/
│   └── lib/{ai,whisper,vault,knowledge-api,billing,share,mail,auth,tags}/
├── ecosystem.config.js       # Next.js(3008) + whisper-service(127.0.0.1:8090)
└── .env.example
```

## 환경 변수

`.env.example` → `.env` 복사 후 채운다. 주요 그룹: DB_*(NAS MariaDB), SIGNUP_INVITE_CODE, GOOGLE_CLIENT_ID/SECRET, AI_API_BASE/AI_API_KEY(home-m4-api), HF_TOKEN(pyannote 라이선스), SMTP_*(공유 이메일), PORTONE_*(Phase 9). `.env`는 절대 커밋하지 않는다.

## 데이터 모델

전체 Prisma 스키마 설계는 승인된 계획 문서(`/home/brownjeon/.claude/plans/abundant-exploring-eich.md`, v5)의 "데이터 모델" 절 참조. 핵심 엔티티: User(OAuth+role+plan) → Notebook → Recording(+topic/purpose/issues) → Transcript/TranscriptSegment/Speaker → Template → Analysis → MindMap, Tag/RecordingTag, SmartCollection, KnowledgeSource(+Tag), QaThread/QaMessage, Subscription/TokenLedgerEntry/UsageEvent, ExternalApiKey, ShareLink/ShareLog.

## AI 연동 설계

메인 LLM은 항상 `src/lib/ai/llmClient.ts`(home-m4-api `/v1/chat`) 경유. Ask Q&A는 `/v1/chat`의 `kb_collections` 자동주입을 **쓰지 않는다** — home-m4-api의 이 경로가 API 키 `allowed_collections` scope 체크를 우회하는 것으로 확인됐기 때문에(`/v1/kb/{coll}/search` 직접 검색만 scope 체크됨), 항상 `docs.voicevault` 컬렉션을 명시적으로 검색한 뒤 결과를 프롬프트에 수동으로 삽입한다. Ollama 모델은 Claude보다 JSON 이탈 가능성이 높으므로 `extractJson.ts`+ajv 검증+1회 재시도를 모든 구조화 출력 경로에 적용한다.

## 화면 구성 (핵심 메뉴)

녹음 업로드/목록, 템플릿 관리, 노트북(폴더), 스마트 컬렉션, 검색, Ask, 지식(외부 소스 추가), 공유, 빌링. 상세 라우트는 위 디렉토리 구조 참조.

## 에이전트 팀

Workspace의 `CLAUDE_CODE_EXPERIMENTAL_AGENT_TEAMS=1`이 활성화되어 있다. 9인 팀(역할 파일 `.codex/agents/` 9개 — 2026-09-28 기준):

| 역할 | 모델 | 담당 |
|------|------|------|
| leader | **Opus** | 요구사항 분석·작업 분배·Agent Vault 이력 큐레이션·최종 보고 |
| designer | **Opus** | 화면 신규·구조 변경 시 버전별 HTML 데모(`docs/demo/`, 모바일 390px) → 사용자 승인 → 구현 가이드. 실 코드 미작성 (2026-09-28 데모 검토 게이트, ADP-001 D-09) |
| developer | **Opus** | Next.js·Prisma·whisper-service·외부 API 연동 구현 |
| analyst | **Fable** | WhisperX 파이프라인·템플릿·태그·Obsidian·SmartCollection·과금 모델 설계 |
| reviewer | **Sonnet** | 아키텍처·보안(OAuth/scope/결제웹훅/ShareLink 엔트로피) 독립 감사 |
| qa | **Haiku** | 인증게이트·전사·템플릿·지식API·공유 실행 검증 |
| deployer | **Haiku** | `scripts/deploy.sh VoiceVault` 운영 배포(2개 pm2 앱)·결과 판정·롤백 |
| judge | **Haiku** | Jev 판정 도구 실행 — 작업 접수 분류(유형·복잡도·developer 모델)·Codex 개입 판정(C1·C2·C3). 직접 추론·코드 수정 금지 (2026-09-28 팀 프로젝트 확산, ADP-001 D-08) |
| codex | **Haiku** | judge 개입 판정 시에만 Codex CLI 읽기 전용 검토 실행·기록. 실패해도 작업 진행 후 실패 내역 보고 |

자세한 역할은 `.codex/agents/*.md` 참고.

화면을 새로 만들거나 구조를 바꾸는 작업은 **데모 검토 게이트**를 거친다 — judge 가 데모 수준을 판정하고, 사용자가 designer 데모를 승인한 뒤에만 화면 코드를 쓴다(절차 정본: 워크스페이스 [`docs/demo-review-gate.md`](../docs/demo-review-gate.md)).

화면이 바뀌는 변경은 [`../docs/browser-verification.md`](../docs/browser-verification.md) 절차로 **실브라우저에서** 검증한다 — 단위 테스트(jsdom)는 Tailwind 를 적용하지 않아 다크 토큰·가로넘침·터치 대상 크기를 검증하지 못한다. 도구 가용성은 세션마다 다르므로 **매 세션 실측**하고, 없으면 `NOT_VERIFIED` 로 보고한다.

## Phase 로드맵

| Phase | 내용 | 상태 |
|-------|------|------|
| 0 | 스캐폴딩(Next.js/Prisma/OAuth+초대코드/llmClient/에이전트팀/whisper-service 스켈레톤) | ✅ |
| 1 | 업로드+전사(화자분리)+부가정보 입력 | ✅ |
| 2 | 템플릿 분석 | ✅ |
| 3 | 지식저장소 DB(SmartCollection) | ✅ |
| 4 | Obsidian Vault 동기화 | ✅ |
| 5 | 외부 지식 주입(KnowledgeSource) | ✅ |
| 6 | 지식 API 게이트웨이 | ✅ |
| 7 | Ask Q&A | ✅ |
| 8 | Mind Map+Export+공유(멀티채널) | ✅ (도중 QA 위조 발견·정정, htmlSanitize.ts HIGH 2건 수정 후 진짜 QA Pass — task-009 참조) |
| 9 | 멀티테넌시 결제 — 구조 설계 | ✅ (실 PG 연동은 사용자 PG 계약 완료 후 별도 라운드로 보류, task-010 참조) |
| 10 | 폴리싱·배포 | 🚧 (코드 레벨 반응형·에러/빈상태 완료 — task-012. 실측튜닝·pm2+nginx 실배포는 인프라 승인·DB블로커 해소 대기) |

## 범위 밖 (1차)

- 카카오 채널 공유(비즈니스 계정·템플릿 사전승인 필요 — 외부 계약 후 재검토)
- Obsidian vault ↔ DB 양방향 동기화(Dataview/Excalidraw 등 고급 플러그인 연동)
- PG 실 계약·사업자 등록(사용자 별도 진행)

## 금기 사항

- home-m4-api `/v1/chat`의 `kb_collections` 자동주입 사용 금지 (scope 우회 허점, 위 "AI 연동 설계" 참조)
- 외부 API(home-m4-api/WhisperX/SMTP/포트원) 직접 호출 금지 — 전용 클라이언트 모듈 경유
- `ShareLink.token`을 예측 가능한 방식으로 생성 금지
- API 키·SMTP 자격증명·PG 시크릿 하드코딩 금지 (`.env`만)
- `.env` 커밋 금지

## 빌드/실행

**중요**: NFS(`.../project/VoiceVault`)는 noexec 마운트라 `node_modules`를 여기서 직접 설치·실행할 수 없다. 실제 설치·실행은 `~/.node-local/voicevault/`에서 하고, NFS 쪽 `src/`가 유일한 편집 대상(source of truth)이다.

```bash
cp .env.example .env   # 값 입력 후 (NFS 쪽 VoiceVault/ 에 둔다)
npm run dev             # package.json의 dev 스크립트가 scripts/sync-local.sh로 src/·설정을
                         # ~/.node-local/voicevault/ 에 rsync한 뒤 그쪽 cwd에서 next dev 실행
                         # http://localhost:3008
npm run build            # 동일하게 sync 후 ~/.node-local/voicevault 에서 next build
npx prisma generate      # 스키마 변경 후 실행 (NFS 루트에서 직접 실행 가능)
# whisper-service (별도 터미널, 아직 pip install 미검증 — 무거운 의존성)
cd whisper-service && pip install -r requirements.txt && uvicorn main:app --port 8090
```

소스를 고친 뒤에는 반드시 `npm run dev`/`npm run build`를 다시 실행해야 node-local 미러에 반영된다(수동 rsync 불필요, 스크립트가 매번 자동 수행). `@workspace/auth-oauth`처럼 심볼릭 링크로 해결되는 `file:` 의존성은 Turbopack이 `turbopack.root` 밖 심볼릭 링크를 거부하는 문제 때문에 절대경로+`.npmrc`의 `install-links=true`로 우회한다(TheThinker와 동일 해법, 상세는 `agent-vault/10-Flow/tasks/task-001-scaffolding.md` 참조).

## Compact instructions

컴팩트 시에는 변경된 파일 경로, Phase 진행 상태, 미해결 결정 사항(특히 결제 PG 선택·카카오 연동 여부)을 우선 보존한다. 상세 탐색 결과·중간 디버깅 출력은 버린다.

---

**현재 상태·다음 작업은 `agent-vault/00-Context/ACTIVE.md` 참조**

## 배포

배포 절차의 **정본은 [`docs/deploy-order.md`](docs/deploy-order.md)** 다. 배포 전에 그 문서를 먼저 읽는다.

| 항목 | 값 |
|---|---|
| 배포 명령 | `scripts/deploy.sh VoiceVault` |
| 실행 주체 | `.codex/agents/deployer.md` (QA PASS 이후에만 기동) |
| 대상 프로세스 | voicevault + voicevault-whisper |
| 현재 상태 | ✅ **컷오버 완료(2026-09-18).** 이 워크스페이스에서 blue/green 이 실제로 도는 유일한 프로젝트. 롤백 리허설만 남았다 |

- 배포는 **`origin` 의 ref 기준**이다 — push 되지 않은 커밋은 나가지 않는다.
- `--with-migrate`(DB 마이그레이션)는 **사용자 승인 사항**이다. 개발과 운영이 같은 NAS MariaDB 를 보고, 롤백은 코드만 되돌린다.
- 배포 실패로 수정했다면 곧바로 재배포하지 않고 **Reviewer 부터 전체 재순환**한다.

워크스페이스 공통: [배포 메커니즘](../docs/dev-deploy-workflow.md) · [연계 정책](../docs/deployer-integration-procedure.md) · [롤아웃 순서](../docs/deploy-rollout-order.md)

## 에이전트 팀 세션 프로토콜

이 AGENTS.md 로드 및 현재 상태 요약 완료 후, 아래 팀 소집 문구를 자동 출력한다.

```
---
🚀 에이전트 팀 소집
프로젝트: VoiceVault
팀 구성:
  - leader     (Opus)   — 요구사항 분석·작업 분배·최종 보고
  - designer   (Opus)   — 화면 데모(docs/demo/) → 사용자 승인 → 구현 가이드 (데모 검토 게이트)
  - developer  (Opus)   — Next.js·Prisma·whisper-service·외부 API 연동 구현
  - analyst    (Fable)  — WhisperX·템플릿·태그·Obsidian·SmartCollection·과금 모델 설계
  - reviewer   (Sonnet) — 아키텍처·보안 독립 감사
  - qa         (Haiku)  — 인증·전사·템플릿·지식API·공유 실행 검증
  - deployer   (Haiku)  — 운영 배포(voicevault + voicevault-whisper)·결과 판정·롤백
  - judge      (Haiku)  — Jev 판정: 작업 접수 분류·developer 모델·Codex 개입(C1 설계·C2 리뷰 후·C3 재발)
  - codex      (Haiku)  — judge 판정 시에만 Codex 읽기 전용 외부 검토, 실패는 보고 후 진행

워크플로우: Leader(→Judge 접수) → Analyst → [데모 게이트: Designer 데모 → 사용자 승인] → [Judge C1 → Codex?] → Developer → Reviewer → [Judge C2 → Codex? → Reviewer 판정] → QA → Deployer → Leader
작업 지시 방법:
  → leader에게 직접 요청하면 팀이 역할별로 분담해서 처리합니다.
  → 팀 정리 시: "팀 정리해줘" 또는 "Clean up the team"
---
```
