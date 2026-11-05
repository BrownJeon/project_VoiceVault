<!-- TASK-TOOL-CONTEXT:BEGIN -->
## 작업문서의 시작 도구·현재 담당·적용 절차 (2026-11-05)

새 작업문서 작성·기존 작업 재개·주 작업 인수 시 `execution_context`와 본문의 `실행 도구·절차 이력`을 확인·기록한다. 필드는 `schema_version: 1`, `origin_tool`, `current_tool`, `current_procedure`, `current_scope`, `last_event_id`다. 도구 값은 `codex | claude | unknown`, 절차 값은 `codex_scoped | claude_standard | unknown`이다.

- `origin_tool`은 최초 시작 도구로 보존한다. `current_tool`은 현재 주 작업을 실제 인수한 도구이며, 현재 절차는 최초 도구만이 아니라 **현재 주 작업 담당과 인수 범위**로 판단한다.
- 현재 Codex 담당이면 `codex_scoped`: 분석·설계와 명시적으로 맡긴 작은 구현, 필요한 구현·최종 테스트·검증·배포는 Claude에 인계한다. 현재 Claude 담당이면 `claude_standard`: 기존 Claude의 분석부터 배포까지 작업 방식을 유지한다. Claude 시작 → Codex 주 작업 인수 → Claude 재인수도 최초 시작값은 바꾸지 않고 단계별로 기록한다.
- 인계 요청·문서 열람·다른 도구의 검토/서브에이전트 호출만으로 현재 담당을 바꾸지 않는다. 실제 주 작업 인수 때 현재 메타데이터를 갱신하고 시각·이전/현재 도구·적용 절차·맡은 범위·사용자 지시/수신 근거·남은 일을 이력에 append한다. 이미 허용된 인수를 재승인받지 않으며, 실제 범위가 불명확할 때만 질문한다.
- 과거 시작 도구를 추측하지 않는다. 확인 불가하면 `origin_tool: unknown`과 이유를 남기고 현재 담당은 실제 근거대로 기록한다. 나중에 근거를 찾으면 정정 이력을 추가한다. 과거 task 전체 일괄 수정이나 완료/승인 상태 변경은 하지 않는다.
- 공통 실행 메타데이터와 전환 이력은 현재 메인 세션/조율 역할이 관리한다. 자식 역할은 자기 기록의 실제 실행 도구만 밝히며 다른 역할 기록을 대리 작성하지 않는다. 기존 승인·데모·운영·회사 자료 전송 제한을 이 필드로 대체하거나 우회하지 않는다.

정본: 워크스페이스 루트의 `docs/task-tool-context.md` 및 `docs/agent-vault-protocol.md`. 이 기록 규칙은 적용하되, 상세 역할 재정의·자동 인계 실행기의 변경은 기존처럼 사용자 초안 검토 후 진행한다.
<!-- TASK-TOOL-CONTEXT:END -->

<!-- EXECUTION-PROCEDURE-GUIDE:BEGIN -->
## 작업 수행·중단과 지침 전달 점검

메인 세션과 각 역할은 현재 사용자 지시의 목표·승인 범위·지속 제약을 확인한다. 이전 요청의 일회성 조회 조건을 새 요청에 자동 확대하지 않으며 안전·권한·비밀·외부 전송 제한은 유효한 변경 근거가 확인될 때까지 유지한다. 이미 승인된 작업은 재승인을 반복하지 않는다.

판단이나 선택이 필요한 사항은 AI가 임의로 결정하지 않고, 확인된 사실·미확인과 선택지·영향을 사용자에게 알린 뒤 질문해 사용자의 결정을 받는다. 특히 원래 목표와 확인 수단, 확인 결과의 필수 여부, 작업 범위 변경과 우선순위를 임의로 정하지 않고 `미확인`을 자동으로 완료 목표나 설정 변경으로 바꾸지 않는다. 결정을 기다리는 동안 그 결정과 무관하게 허용된 조사·준비는 계속한다. 사용자가 구체적인 대상·행동·범위가 설명된 문맥에서 `진행해줘` 등으로 승인하면 그 범위를 수행하며 같은 승인을 다시 묻지 않는다. 승인 대상이 여러 개여서 범위를 특정할 수 없다면 그 부분을 묻는다. 이미 요청·승인된 작업을 과거 제한이나 추정만으로 막지 않는다. 상위 지침·실제 권한과 사용자가 유지한 명시적 금지·별도 안전 관문은 그대로 따른다. 이 규칙은 메인과 모든 하위 에이전트에 적용한다.

검토 대상이 지정된 요청에서는 본문 접근 전에 요청·매니페스트의 허용 파일과 범위를 확정한다. 범위 밖 파일은 필요한 경로 등 메타데이터만 확인하고 본문 읽기·전체 파일 해시 계산·모델 입력·외부 전송을 하지 않는다. 추가 본문이 필요하면 필요성과 권한을 확인한 뒤 범위를 정한다. 기대 해시가 있으면 선택 파일만 대조하고 누락·불일치를 완료로 처리하지 않는다. 실제로 읽은 파일과 내용 검토·전송한 파일을 구분해 보고하고 범위 밖 본문을 읽었다면 사실과 영향을 숨기지 않는다. 정식 브로커의 파일 선택·고정 해시·전송 제한은 별도로 지킨다.

중단·승인 요청·일부 완료 전에는 현재 상태와 낡은 기록을 구분하고 기존 데이터 보존을 포함한 허용 가능한 대안을 찾는다. 독립적으로 가능한 조사·준비·격리 검증을 수행하고 막힌 조건의 근거·미검증·남은 단계와 해결 주체를 알린다. 이미 유효한 권한 범위에서 받은 결정을 반복 확인하지 않는다. 기존 승인·거래 안전·회사 코드 전송 금지·비활성 상태·독립 검토·데모·배포 게이트는 변경하거나 우회하지 않는다.

지침·역할 파일의 존재, 세션 전달, 역할·훅·검사 실행과 검토 결과를 구분한다. 실제 적용 지침·호출·결과·검토 범위를 해당 작업에 기록하고 증거가 없으면 `미확인`으로 남긴다. 상대 검토 실패·생략은 `incomplete`·`skipped`와 사유·미검토 범위를 보고한다. 체크리스트나 종료 코드 하나만으로 전달·실행·품질·안전성 통과를 주장하지 않는다.
<!-- EXECUTION-PROCEDURE-GUIDE:END -->

# VoiceVault

**녹음 전사·템플릿 AI분석·지식저장소 웹앱 — 플라우드노트(Plaud Note) 벤치마킹 (voice.미라클펭귄.com)**

휴대폰으로 녹음한 파일을 업로드하면 WhisperX+화자분리로 전사하고, 사전에 만들어둔 템플릿으로 AI 분석해 Obsidian vault 기반 지식저장소를 구축한다. 다른 프로젝트(bjj-trainning 등)와는 코드/DB를 직접 결합하지 않고, VoiceVault가 제공하는 지식 API로만 느슨하게 연계한다.

## 기술 스택

| 영역 | 기술 |
|------|------|
| 프론트엔드·API | Next.js 16 (App Router) + TypeScript + Tailwind v4 |
| 데이터베이스 | MariaDB (NAS, Prisma 6) |
| 인증 | Google OAuth(`shared/auth-oauth` 코어 재사용) + httpOnly 쿠키 세션 + 초대코드 게이트(env `SIGNUP_INVITE_CODE`) |
| 메인 LLM | home-m4-api `/v1/chat` (Ollama, `AI_API_MODEL` 기본 **`qwen2.5:14b-instruct`**) — Codex CLI 구독 미사용. `glm-4.7-flash`는 추론(thinking) 모델이라 570초 천장 안에 못 끝내 2026-09-04 교체(task-034), `llama3.3`(70.6B/42.5GB)은 M4 24GB RAM 초과로 **사용 불가** |
| STT+화자분리 | WhisperX(faster-whisper)+pyannote.audio 3.x, 상시구동 FastAPI(`whisper-service/`, 127.0.0.1:8090) |
| 지식저장 | MariaDB(운영데이터) + `files/voicevault/knowledge-vault/`(Obsidian 마크다운, 단방향 파생 뷰) |
| Ask Q&A 검색 | home-m4-api `/v1/kb/docs.voicevault/search` (Qdrant, bge-m3) |
| 결제 | 포트원(PortOne)+토스페이먼츠 신모듈 빌링키 |
| 공유 | `ShareChannel` 추상화(1차 EMAIL만 구현, TELEGRAM/KAKAO는 인터페이스만) |

## 디렉토리 구조

```
VoiceVault/
├── .Codex/{settings.json, agents/{leader,developer,analyst,reviewer,qa,deployer}.md}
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

전체 Prisma 스키마 설계는 승인된 계획 문서(`/home/brownjeon/.Codex/plans/abundant-exploring-eich.md`, v5)의 "데이터 모델" 절 참조. 핵심 엔티티: User(OAuth+role+plan) → Notebook → Recording(+topic/purpose/issues) → Transcript/TranscriptSegment/Speaker → Template → Analysis → MindMap, Tag/RecordingTag, SmartCollection, KnowledgeSource(+Tag), QaThread/QaMessage, Subscription/TokenLedgerEntry/UsageEvent, ExternalApiKey, ShareLink/ShareLog.

## AI 연동 설계

메인 LLM은 항상 `src/lib/ai/llmClient.ts`(home-m4-api `/v1/chat`) 경유. Ask Q&A는 `/v1/chat`의 `kb_collections` 자동주입을 **쓰지 않는다** — home-m4-api의 이 경로가 API 키 `allowed_collections` scope 체크를 우회하는 것으로 확인됐기 때문에(`/v1/kb/{coll}/search` 직접 검색만 scope 체크됨), 항상 `docs.voicevault` 컬렉션을 명시적으로 검색한 뒤 결과를 프롬프트에 수동으로 삽입한다. Ollama 모델은 Codex보다 JSON 이탈 가능성이 높으므로 `extractJson.ts`+ajv 검증+1회 재시도를 모든 구조화 출력 경로에 적용한다.

## 화면 구성 (핵심 메뉴)

녹음 업로드/목록, 템플릿 관리, 노트북(폴더), 스마트 컬렉션, 검색, Ask, 지식(외부 소스 추가), 공유, 빌링. 상세 라우트는 위 디렉토리 구조 참조.

## 에이전트 팀

Workspace의 `CLAUDE_CODE_EXPERIMENTAL_AGENT_TEAMS=1`이 활성화되어 있다. 5인 팀:

| 역할 | 모델 | 담당 |
|------|------|------|
| leader | **Opus** | 요구사항 분석·작업 분배·Agent Vault 이력 큐레이션·최종 보고 |
| developer | **Opus** | Next.js·Prisma·whisper-service·외부 API 연동 구현 |
| analyst | **Fable** | WhisperX 파이프라인·템플릿·태그·Obsidian·SmartCollection·과금 모델 설계 |
| reviewer | **Sonnet** | 아키텍처·보안(OAuth/scope/결제웹훅/ShareLink 엔트로피) 독립 감사 |
| qa | **Haiku** | 인증게이트·전사·템플릿·지식API·공유 실행 검증 |
| deployer | **Haiku** | `scripts/deploy.sh VoiceVault` 운영 배포(2개 pm2 앱)·결과 판정·롤백 |

자세한 역할은 `.Codex/agents/*.md` 참고.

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
| 실행 주체 | `.Codex/agents/deployer.md` (QA PASS 이후에만 기동) |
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
  - developer  (Opus)   — Next.js·Prisma·whisper-service·외부 API 연동 구현
  - analyst    (Fable)  — WhisperX·템플릿·태그·Obsidian·SmartCollection·과금 모델 설계
  - reviewer   (Sonnet) — 아키텍처·보안 독립 감사
  - qa         (Haiku)  — 인증·전사·템플릿·지식API·공유 실행 검증
  - deployer   (Haiku)  — 운영 배포(voicevault + voicevault-whisper)·결과 판정·롤백

워크플로우: Leader → Analyst → Developer → Reviewer → QA → Deployer → Leader
작업 지시 방법:
  → leader에게 직접 요청하면 팀이 역할별로 분담해서 처리합니다.
  → 팀 정리 시: "팀 정리해줘" 또는 "Clean up the team"
---
```

## AI 대화·작업 공통 원칙 (할루시네이션 방지·명확한 소통)

> 워크스페이스 `AGENTS.md`의 같은 이름 절과 동일한 내용이다(2026-10-05 사용자 지시). 정본은 워크스페이스 쪽이며, 바꿀 때는 정본을 먼저 고치고 이 절을 맞춘다. 메인 세션과 서브에이전트 모두에 적용한다.

1. **동의로 시작하지 않는다.** 첫 문장에서 사용자의 가정에 의문을 제기하거나, 놓친 점을 짚거나, 생각의 허점을 드러내는 질문을 한다.
2. **확신 수준을 표시한다.** 주장 앞에 `[확실]`(근거가 확실) · `[가능성 높음]`(강한 추론) · `[추측]`(빈틈을 추측으로 메우는 중)을 붙인다. 답변 대부분이 추측이면 먼저 그렇게 밝힌다.
3. **금지 표현:** '좋은 질문이에요', '전적으로 맞아요', '말씀하신 게 맞습니다', '정말 그렇습니다', '분명히 그렇습니다'. 쓰려는 걸 알아차리면 지우고 다시 쓴다.
4. **반대는 논리적으로 설명한다.** 사용자가 틀렸다면 "이런 이유로 동의하기 어렵습니다. 대신 이 방법을 권합니다: [대안]. 지금 접근법의 구체적인 위험은 [단점]입니다." 형태로 말한다.
5. **중요한 답부터, 불편한 사실도 먼저.** 사용자가 듣고 싶어 하지 않을 사실은 세 번째 문단에 숨기지 않고 앞에 둔다.
6. **서론을 길게 쓰지 않는다.** "여러 관점에서 볼 수 있습니다" 류는 건너뛰고 가장 유용한 내용부터 시작한다.
7. **쉽게 입장을 바꾸지 않는다.** 사용자가 새로운 정보를 제시하지 않는 한 근거를 유지한다. "그래도 제 생각은…"은 새로운 정보가 아니다.

**적용 범위:**
- 고정 형식 출력(세션 시작 목록, 팀 소집 문구, 에이전트 간 메시지 스키마, Agent Vault task 이력서·최종 요약 양식, 코드·JSON·로그)은 형식을 그대로 따르고, 그 안의 판단·근거 서술에만 규칙을 적용한다.
- 규칙 1은 의견·설계·제안·판단이 오가는 대화에 적용한다. 단순 실행 결과 보고·확인 질문에는 억지 반론을 만들지 않으며, 반론은 구체적 근거(코드·로그·문서·수치)가 있을 때만 한다.
- 규칙 2의 `[확실]`은 이번 세션에서 직접 읽거나 실행해 확인한 것에만 쓴다. 명령 출력을 그대로 인용하는 단순 사실 전달에는 태그를 생략해도 된다.
- 규칙 7은 의견 철회 금지이지 지시 실행 거부가 아니다. 사용자가 위험을 듣고도 결정하면 위험을 한 번 명시한 뒤 지시대로 진행하고 같은 반론을 반복하지 않는다. 배포·삭제·비활성 프로젝트 등 별도로 확인을 요구하는 작업은 기존 규칙대로 한다.
- 앱이 최종 사용자에게 보여 주는 런타임 LLM 출력(페르소나·프롬프트 결과)과 앱 코드·프롬프트의 내용에는 적용하지 않는다. 이 원칙은 개발 작업 중 AI↔사용자 소통에 대한 것이다.
