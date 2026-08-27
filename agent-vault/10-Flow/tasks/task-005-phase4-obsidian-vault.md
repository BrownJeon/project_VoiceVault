---
task_id: task-005
title: "Phase 4 — Obsidian Vault 동기화 (noteBuilder/mocBuilder/baseBuilder)"
status: done
roles_involved: [leader, analyst, developer, reviewer, qa]
related_tasks: [task-002-phase1-upload-transcribe, task-003-phase2-templates, task-004-phase3-knowledge-db]
tags:
  - type/task
  - domain/obsidian
  - domain/knowledge-vault
aliases:
  - phase4
  - obsidian동기화
created: 2026-08-26
updated: 2026-08-26
---

## 목표 (Leader 작성)

승인된 설계 계획(`/home/brownjeon/.claude/plans/abundant-exploring-eich.md`, v5)의 Phase 4를 구현한다. [[task-004-phase3-knowledge-db]](Phase 3)까지 노트북/태그/SmartCollection이 완료돼 있다.

Phase 4 범위: Analysis 확정 시 `knowledge-vault/`(Obsidian이 여는 vault 루트)에 자동으로 마크다운 노트를 생성하는 **단방향 파생 뷰**(DB→vault, vault→DB 역반영 없음). 계획서 "지식저장소 — DB + Obsidian Vault" 절 그대로:

- **원자 노트**: Recording/KnowledgeSource 1건 = 노트 1개. 전사 원문은 접이식 섹션으로 하단, 본문 상단은 outputSchema 필드를 마크다운 섹션으로 렌더링.
- **프론트매터**: `title, recordingId, recordedAt(→실제로는 createdAt, Phase3 analyst가 이미 확인한 스키마 불일치 참고), topic, purpose, tags:[type/recording, template/<category>, notebook/<name>, ...사용자태그], speakers, aliases`.
- **위키링크**: 관련 Tag·다른 Recording을 `[[...]]`로 연결.
- **MOC**: 노트북마다 `_MOC/<notebookName>.md` 자동 생성/갱신, 소속 Recording 노트를 위키링크로 나열.
- **Smart Collection → Bases**: `knowledge-vault/_Collections/<name>.base`(Agent Vault의 `10-Flow/tasks.base`와 동일한 Obsidian Bases 문법).

**환경 제약(참고, 블로킹 아님)**: DB 인증 플러그인 문제로 실제 Recording 데이터를 기반으로 한 라이브 생성은 검증 불가 — mock 데이터로 노트 생성 함수를 단위 테스트하는 것까지가 이번 범위.

### 1. Analyst 담당 (먼저 진행)

`.claude/agents/analyst.md` §4(Obsidian 노트/MOC/Bases 구조 설계)를 따라:

1. 프론트매터 YAML 필드 확정(정확한 키·타입), 태그 네임스페이스 규칙(`type/*`,`template/*`,`notebook/*`) — 다른 값에 공백/특수문자 있을 때 slugify 규칙도 포함.
2. 마크다운 본문 템플릿 — outputSchema 필드를 섹션(`## 결정사항` 등)으로 렌더링하는 규칙(Phase 2의 `Template.outputSchema` 실제 구조 참고), 전사 원문 접이식 섹션 문법(Obsidian `> [!note]-` 콜아웃 또는 `<details>` 중 무엇을 쓸지 결정).
3. 위키링크 생성 규칙 — 어떤 언급을 `[[...]]`로 바꿀지(예: RecordingTag로 연결된 태그, 같은 노트북의 다른 Recording은 링크 안 함(과다연결 방지) 등 구체적 기준).
4. 파일명 규칙: `<notebookName>/<title>-<recordingId>.md` — title에 파일시스템 금지문자(`/`,`\`,`:` 등) 포함 시 처리, 중복 방지.
5. MOC 갱신 전략: 매번 전체 재생성 vs 증분 갱신(멱등성 보장 방법).
6. `.base` 파일 문법 — Phase 3의 `SmartCollection.filterJson` 구조를 Obsidian Bases 문법으로 변환하는 구체적 매핑(예: `filters: tags contains "..."` 등, Agent Vault의 기존 `.base` 파일들을 참고해 실제 동작하는 문법으로).
7. 테스트 데이터셋: mock Recording+Analysis+Speaker+Tag 조합 최소 3종 + 기대 생성 노트 내용(frontmatter+본문 전체를 문자열로).

### 2. Developer 담당 (Analyst 스펙 수신 후)

- `src/lib/vault/{noteBuilder.ts, mocBuilder.ts, baseBuilder.ts}`: analyst 스펙 그대로 구현. 파일시스템 쓰기는 `knowledge-vault/` 하위로 한정(경로 탈출 방지 — `notebookName`/`title`을 파일 경로에 쓸 때 반드시 sanitize).
- Analysis 완료(`status: DONE`) 시점에 노트 생성이 트리거되도록 `analyze` 라우트(Phase 2, `src/app/api/recordings/[id]/analyze/route.ts`)와 연결(fire-and-forget, Phase 1의 파이프라인과 동일한 실행 모델 — 실패해도 Analysis 자체는 정상 완료로 남게).
- SmartCollection 생성/수정 시(Phase 3, `src/app/api/collections/**`) `.base` 파일도 함께 갱신.
- 노트북 생성/이름변경 시 `_MOC/` 경로도 동기화(이름변경 시 기존 MOC 파일 처리 방침을 analyst 스펙에 없다면 developer가 합리적으로 정하고 기록).
- **단위 테스트**: `noteBuilder.ts`/`mocBuilder.ts`/`baseBuilder.ts`를 analyst의 mock 데이터셋으로 검증(실제 파일시스템 쓰기 대신 반환 문자열을 스냅샷 비교하거나, 테스트 전용 임시 디렉토리 사용).

### 완료 기준
- `npx tsc --noEmit`, `npm run build` 통과
- `noteBuilder`/`mocBuilder`/`baseBuilder` 단위 테스트 통과
- 경로 탈출(path traversal) 방지 확인 — Reviewer 중점 감사 항목으로 미리 명시
- Reviewer PASS(Critical 0 + High ≤1) → QA Pass

## Analyst 진행 기록

<!-- - [HH:MM] 형식으로 append -->

- [03:36] 설계 착수 — 실측 확인: ① `Recording`에 recordedAt/category 없음(재확인) → 노트 날짜는 **`Recording.createdAt`**, 카테고리는 `Analysis(DONE)→Template.category` 경유(task-004 산출물2와 동일 의미론). ② `Template.outputSchema`는 JSON Schema(시드 6종 전 필드 `required`, MariaDB JSON=LONGTEXT라 키 순서 보존). ③ Phase 3 `filterJson.tags`는 **Tag.id 배열**(name 아님) → `.base` 생성 시 id→Tag 행→Obsidian 태그 문자열 변환 필요. ④ 로컬 실동작 Bases 문법(`agent-vault/10-Flow/tasks.base`): 최상위 `filters: and:` + `file.hasTag("...")` + `'note.x == "y"'` 문자열식 + `views[].{type,name,order,groupBy,filters}`.

- [03:37] **전제·범위 결정 4건** (개별 산출물이 모두 이 위에 선다):
  1. **OWNER 데이터만 vault 동기화** — `knowledge-vault/`는 서버에서 Obsidian 앱으로 여는 단일 vault인데 앱은 멀티유저다. MEMBER 데이터가 섞이면 프라이버시 문제(analyst.md Priority 2)이므로 v1은 `recording.user.role === 'OWNER'`인 건만 노트 생성(아닌 경우 noteBuilder가 조용히 no-op). 멀티테넌트가 필요해지면 `knowledge-vault/u-<userId>/` 서브루트 방식으로 확장(구조 변경 없이 루트만 한 단계 추가되도록 아래 모든 경로는 vault 루트 기준 상대경로로 정의).
  2. **노트 1개 = Recording 1건, DONE Analysis 전부 렌더** — 한 녹음을 여러 템플릿으로 분석할 수 있으므로(스키마상 `Analysis[]`), 최신 1건만 남기면 정보 유실. DONE 분석을 `createdAt asc, id asc`로 모두 렌더하되 각 분석을 `## <Template.name>` 섹션으로 감싸고 필드는 `###`(1건일 때도 동일 구조 — 렌더러 단일화·스냅샷 테스트 단순화).
     > ⚠️ **개정(2026-08-27, Leader 채택 — [[task-015-crud-completeness]] Analyst §2)**: "DONE 전부 렌더"는 **templateId당 최신 DONE 1건만 렌더**로 개정됨. 당시 결정은 "전사 수정 경로가 없다"는 전제 위에 있었는데, task-015 IMP-002(전사 텍스트 수정)로 재분석이 일상 흐름이 되면서 같은 템플릿의 수정 전/후 섹션이 vault 노트에 공존하는 문제가 생겼기 때문. **DB의 Analysis rows는 전부 보존**(비파괴 — 이력·감사 원본은 DB), vault는 단방향 파생 뷰로서 "지금 유효한 상태"만 보여준다. "최신" 판정 기준·근거는 task-015 Analyst §2 참조.
  3. **삭제 동기화는 범위 밖** — 트리거가 "Analysis DONE 시점"뿐이므로 Recording 삭제 시 노트 잔존. MOC/.base는 전량 스윕이라 자동 정리되지만 원자 노트는 아님 — 알려진 한계로 명시(필요 시 후속 Phase에서 orphan sweep 재사용).
  4. **LLM 생성 본문 안에는 자동 위키링크 삽입 금지** — 분석 텍스트에 엔티티 매칭으로 `[[...]]`를 끼워 넣으면 인용문 훼손·오링크 위험. 링크는 전용 `## 연결` 섹션에만(산출물 3).

- [03:39] **산출물 1 — 프론트매터 YAML + 태그 네임스페이스 + slugify**

  **Recording 노트 프론트매터** (키 순서 고정 — 바이트 안정성/스냅샷 테스트 전제. null/빈 값 키는 **생략**):

  | 키 | 타입 | 소스 | 비고 |
  |---|---|---|---|
  | `title` | string(항상 `"` 인용) | `Recording.title` | 내부 `"`는 `\"` 이스케이프 |
  | `recordingId` | string(비인용) | `Recording.id` | cuid — 파일 재탐색 키 |
  | `notebookId` | string(비인용) | `Recording.notebookId` | null이면 생략. `.base`의 `note.notebookId ==` 대상 |
  | `created` | datetime `YYYY-MM-DDTHH:mm` | `Recording.createdAt` **KST 변환** | Obsidian Date&Time 형식(타임존 접미사 없음). `.base` 기간 필터 대상 |
  | `updated` | datetime 동일 형식 | DONE `Analysis.updatedAt` 최댓값 KST | |
  | `durationSec` | int | `Recording.durationSec` | null 생략 |
  | `topic` / `purpose` | string(인용) | `Recording.topic/purpose` | null 생략. **`issues`는 장문(Text)이라 프론트매터 제외** — 본문 info 콜아웃에만 |
  | `templates` | string 리스트 | DONE 분석들의 `Template.category` (렌더 순서, 중복 제거) | `.base` 표시 컬럼용 |
  | `speakers` | string 리스트(각 인용) | `Speaker.displayName ?? label`, **label asc** 정렬 | `.base` `contains` 대상 |
  | `tags` | 리스트(비인용 — slug 보장) | 아래 규칙 | |
  | `aliases` | string 리스트(인용) | 파일명 slug ≠ 원제목일 때만 원제목 1개 | 그 외 생략 |

  **태그 네임스페이스 규칙** (`tags` 항목 순서도 이 순서로 고정):
  1. `type/recording` (항상. KnowledgeSource 노트는 `type/knowledge`, MOC는 `type/moc`, 태그 허브는 `type/tag-hub`)
  2. `template/<category>` — DONE 분석마다 1개(시드 category는 소문자 고정, 사용자 정의 category는 `slugTag` 적용)
  3. `notebook/<slugTag(Notebook.name)>` — 노트북 있을 때만
  4. 사용자 태그(RecordingTag, `Tag.name asc` 정렬): `Tag.namespace` 있으면 `slugTag(namespace)/slugTag(name)`, 없으면 `slugTag(name)` 단독

  **`slugTag(s)` — Obsidian 태그 안전화** (태그 허용 문자: 유니코드 문자·숫자·`_`·`-`·`/`(중첩), 공백 불가, 전부 숫자면 불가):
  ```
  NFC 정규화 → trim → 내부 공백 연속을 '-' 1개로 → [\p{L}\p{N}_-] 외 문자 제거
  → '-' 연속 축약 → 양끝 '-' 제거 → ASCII 대문자만 소문자화(한글 무관)
  → 결과가 빈 문자열이면 해당 태그 생략, 전부 숫자면 't-' 접두
  ```
  예: `"제품 회의"` → `제품-회의`, `"C++ 스터디"` → `c-스터디`, `"2026"` → `t-2026`.

  **YAML 직렬화 규칙**: 사용자 유래 문자열(제목·주제·목적·화자명·별칭)은 **항상 쌍따옴표 인용**(`\"` 이스케이프), 리스트는 블록 형식(`- 항목`), 생성기 직접 문자열 조립(라이브러리 무관 — 결정적 출력).

- [03:41] **산출물 2 — 마크다운 본문 템플릿 (outputSchema → 섹션 렌더링)**

  **본문 전체 골격** (순서 고정):
  ```
  <frontmatter>
  (빈 줄)
  > [!info] {템플릿명들 ', ' 조인} · {YYYY-MM-DD HH:mm} · {재생시간} · 화자 {N}명 ({화자명 ', ' 조인})
  > 주제: {topic} · 목적: {purpose} · 이슈: {issues}     ← 셋 다 없으면 이 줄 생략, 있는 항목만 ' · ' 조인
  (빈 줄)
  ## {Template.name}          ← DONE 분석마다 (createdAt asc, id asc)
  ### {필드 레이블} ...        ← outputSchema.required 배열 순서(전 시드가 전 필드 required — 실측),
                                required에 없는 키는 properties 키 순서로 뒤에
  ## 연결                     ← 항목 1개 이상일 때만 (산출물 3)
  ## 전사 원문                 ← Transcript 있을 때만
  ```
  재생시간 표기: `durationSec < 3600`이면 `MM:SS`(0채움), 이상이면 `H:MM:SS`. info 줄 날짜는 사람용 `YYYY-MM-DD HH:mm`(프론트매터는 `T` 구분자 — 구분 유지).

  **접이식 전사 섹션 — `> [!quote]-` 콜아웃으로 결정** (`<details>` 기각 사유: Live Preview 편집 모드에서 접힘 미동작, 아웃라인·검색 미리보기에서 불리, HTML 블록 내부 마크다운 렌더 제약. 콜아웃은 Obsidian 네이티브·`-` 접미로 기본 접힘·테마 일관):
  ```
  ## 전사 원문

  > [!quote]- 전체 전사 ({N}개 세그먼트)
  > **{화자명}** [{mm:ss}-{mm:ss}] {text}
  ```
  세그먼트는 `TranscriptSegment.seq asc`, 화자명은 `displayName ?? label`, speakerId null이면 `(화자 미상)`. 시각은 초 내림 `mm:ss`(1시간 이상은 `h:mm:ss`). **콜아웃 연속성 보전**: 세그먼트 text 내 개행은 공백 1개로 치환. 방어적 상한: 세그먼트 누적 200,000자 초과 시 이후 생략하고 마지막 줄에 `> …(이하 {M}개 세그먼트 생략 — 웹앱에서 전체 확인)`.

  **값 타입별 렌더링 규칙** (스키마 형태 기준 — 사용자 정의 템플릿에도 그대로 적용):
  | resultJson 값 형태 | 렌더 | 비고 |
  |---|---|---|
  | `null` / 빈 배열 | **섹션 자체 생략** | 예: mood null, openQuestions [] |
  | string / number / boolean | 문단 그대로 | 개행 보존 |
  | string[] | `- 항목` 불릿 | |
  | object[] — 키가 `actionItems` | `- [ ] {task}` + `assignee` 있으면 ` — 담당: {assignee}` + `dueDate` 있으면 ` · 기한: {dueDate}` | 체크박스 태스크 목록(Obsidian 태스크 활용) |
  | object[] — 키가 `todos` | `- [ ] {task} (우선순위: {priority})` | |
  | object[] — 항목 속성에 배열 포함(예: lecture `outline.points`) | 부모-자식 불릿: `- **{첫 string 속성값}**` + 자식 `  - {배열 원소}` / 스칼라 잔여 속성은 `  - {레이블}: {값}` | 표는 배열 셀 불가 |
  | 그 외 object[] | 마크다운 표 — 헤더는 item 스키마 `required` 순서의 속성 레이블, null 셀 `—`, 셀 내 `\|`→`\\|`·개행→`<br>` | |

  **필드 레이블 사전** (`KNOWN_FIELD_LABELS` — 미등재 키는 키 원문 그대로 헤딩):
  섹션: summary=요약, participants=참석자, agenda=안건, decisions=결정사항, actionItems=액션아이템, keyPoints=핵심 논의, openIssues=미해결 이슈, keyConcepts=핵심 개념, outline=강의 개요, examples=예시, reviewQuestions=복습 질문, references=참고 자료, interviewee=인터뷰 대상, qaPairs=질문과 답변, keyQuotes=주요 인용, insights=핵심 통찰, followUps=후속 확인, counterpart=통화 상대, callPurpose=통화 목적, requests=요청 사항, commitments=약속, importantInfo=중요 정보, nextSteps=다음 할 일, thoughts=생각, todos=할 일, ideas=아이디어, mood=기분, themes=공통 주제, topPicks=유망 아이디어, openQuestions=검증 필요 질문, nextActions=다음 액션
  표 헤더(하위 속성): task=할 일, assignee=담당, dueDate=기한, term=용어, definition=정의, heading=주제, points=세부, question=질문, answer=답변, quote=인용, speaker=화자, who=누가, what=내용, when=시점, idea=아이디어, detail=부연, proposedBy=제안자, reason=근거, priority=우선순위

  분석 텍스트 자체는 이스케이프하지 않고 원문 렌더(표 셀·콜아웃 내부만 위 표의 예외) — LLM 출력 훼손 최소화.

  **KnowledgeSource 노트** (Phase 5에서 활성화 — noteBuilder 시그니처만 이번에 커버): 경로 `_Knowledge/<slugFile(title)>-<id>.md`, 프론트매터 `title, knowledgeSourceId, notebookId?, created, sourceType, originRef?, tags(type/knowledge + notebook/* + 사용자 태그), aliases?`, 본문 = `content` 원문 + `## 연결`.

- [03:42] **산출물 3 — 위키링크 생성 규칙**

  링크는 **`## 연결` 섹션에만** 생성(본문 자동 삽입 금지 — 상단 전제 4). 항목 순서·형식 고정, 세 항목 모두 비면 섹션 생략:
  ```
  ## 연결

  - 노트북: [[{MOC 파일 basename}|📁 {Notebook.name}]]
  - 태그: [[tag-{허브 basename 뒷부분}|#{풀 태그}]] · …      ← 사용자 태그만(type/·template/·notebook/ 관례 태그는 허브 안 만듦)
  - 관련 녹음:
    - [[{노트 basename}|{Recording.title}]]
  ```
  - **관련 녹음 선정 기준(구체)**: 같은 사용자 + **사용자 태그(RecordingTag) 1개 이상 공유** + 자기 자신 제외. 정렬: 공유 태그 수 desc → `createdAt` desc → id asc. **상한 5건**. 같은 노트북 소속만으로는 링크하지 않음(→ MOC가 전건 나열하므로 중복·과다연결. task 지시 예시 그대로 채택).
  - **태그 허브 노트**: 사용자 태그마다 `_Tags/tag-<풀태그의 '/'를 '-'로>.md` (예: `domain/제품` → `_Tags/tag-domain-제품.md`). 위키링크 그래프에 태그를 노드로 세우기 위한 링크 대상. **파일이 없을 때만 생성, 이후 절대 덮어쓰지 않음**(내용이 정적이라 갱신 전략 자체가 불필요 — 멱등):
    ```
    ---
    title: "domain/제품"
    tags:
      - type/tag-hub
    ---

    # 태그: domain/제품

    이 태그가 달린 노트는 이 파일의 백링크 패널에서 확인한다.
    ```
    basename에 `tag-` 접두를 두는 이유: 노트북 MOC(예: `개발.md`)와 태그 허브(`개발`)의 basename 충돌 방지.
  - MOC 링크의 basename은 산출물 5의 MOC 파일명, 노트 링크의 basename은 산출물 4의 파일명(확장자 제외) — recordingId 접미 덕에 vault 전역 유일이라 경로 없는 `[[basename|표시명]]` 형태로 충분.

- [03:43] **산출물 4 — 파일명 규칙**

  **경로**: `knowledge-vault/<notebook 폴더>/<slugFile(title)>-<recordingId>.md`, 노트북 없으면 `_Inbox/`. 노트북 폴더명 = `slugFile(Notebook.name)`.

  **`slugFile(s)` — 파일/폴더명 안전화**:
  ```
  NFC 정규화 → 금지문자를 공백으로 치환: / \ : * ? " < > | 및 # ^ [ ]  (뒤 4종은 Obsidian 링크 파괴 문자)
  및 제어문자(U+0000–U+001F) → 공백 연속을 1개로 축약 → trim → 양끝 '.' 제거(숨김/Windows 호환)
  → 60자(코드포인트) 초과 시 절단 후 재trim → 빈 문자열이면 'untitled'
  ```
  예: `"주간 제품 회의: 8월 4주차"` → `주간 제품 회의 8월 4주차`, `"아이디어 메모 #3 (출근길)"` → `아이디어 메모 3 (출근길)`.

  **중복 방지·멱등성**: 파일명의 `-<recordingId>` 접미(cuid)가 유일성 보장 — 제목이 같아도 충돌 없음. **재생성 시**: vault 전체에서 `*-<recordingId>.md` 글롭으로 기존 파일을 찾아, 경로가 다르면(제목/노트북 변경) 기존 파일 삭제 후 새 경로에 쓰기 → recordingId 기준 항상 1파일. 내용 동일하면 쓰기 생략(write-if-changed — mtime 안정, Obsidian 리로드 소음 방지). 쓰기는 tmp+rename 원자적으로.

  **노트북 폴더 slug 충돌**: 같은 사용자의 서로 다른 노트북이 같은 slug가 되면(예: `"회의"`와 `"회의?"`) 충돌 노트북 전부 `<slug>-<notebookId 앞 6자>`로 결정적 개명(전체 노트북 slug 집합을 계산해 판정 — 입력이 같으면 결과 동일).

  **경로 탈출 방지(Reviewer 중점 항목 선반영)**: 경로 세그먼트는 반드시 `slugFile` 산출물만 사용 — `/`·`\`는 공백 치환, 양끝 `.` 제거로 `..` 세그먼트는 생성 불가(`".."` → 빈 → `untitled`). 최종 경로는 `path.resolve` 후 vault 루트 prefix 검증을 이중 안전장치로.

- [03:44] **산출물 5 — MOC 갱신 전략: 전량 재생성 + 고아 스윕 (멱등)**

  증분 갱신 기각 사유: 마커 파싱·기존 파일 상태 의존은 드리프트·파싱 실패 모드를 만든다. 노트북당 노트 수백 건 수준에서 전량 재생성 비용은 무시 가능하고, **출력이 DB 상태의 순수 함수**가 되어 같은 DB면 바이트 동일(스냅샷 테스트 가능) — 멱등성이 구조적으로 보장된다.

  - **파일**: `_MOC/<slugFile(Notebook.name)>.md` (폴더 충돌 규칙 공유). `updated` 같은 휘발성 타임스탬프는 넣지 않음(바이트 안정성).
  - **내용**:
    ```
    ---
    title: "{Notebook.name}"
    notebookId: {id}
    tags:
      - type/moc
      - notebook/{slugTag(name)}
    ---

    # {Notebook.name}

    ## 녹음

    - [[{basename}|{title}]] — {YYYY-MM-DD} · {Template.name 최신 DONE 분석}
    ```
    정렬 `createdAt desc, id asc`. 노트(=vault 동기화된 OWNER 건)가 0건이면 목록 대신 `_아직 노트가 없습니다._`. `## 지식` 섹션은 Phase 5에서 KnowledgeSource 나열로 추가.
  - **mocBuilder(userId) 호출 계약**: 해당 사용자의 **모든** 노트북 MOC를 재생성한 뒤, 기대 파일명 집합에 없는 `_MOC/*.md`를 삭제(고아 스윕) — 노트북 개명 시 옛 slug 파일이 자동 정리되므로 developer 별도 방침 불필요(task의 "이름변경 시 기존 MOC 처리" 항목 해소). `_Inbox`는 MOC 없음(v1).

- [03:46] **산출물 6 — `SmartCollection.filterJson` → `.base` 매핑**

  **파일**: `_Collections/<slugFile(name)>.base` (이름 충돌 시 `<slug>-<collectionId 앞 6자>`). **baseBuilder(userId)도 MOC와 동일하게 전량 재생성+고아 스윕**(SmartCollection 생성/수정/삭제 시 호출. Tag 개명·Notebook 변경 훅에서도 호출 권장 — `.base`는 태그 문자열 스냅샷이라 재생성 안 하면 stale).

  **매핑 표** (filterJson v1 flat 키 — task-004 산출물 2의 의미론과 1:1, KST·경계 규칙 동일):
  | filterJson | `.base` filter 항 | 근거·주의 |
  |---|---|---|
  | (항상 선두) | `file.hasTag("type/recording")` | 컬렉션 대상은 Recording 노트만(Phase 3 API와 동일 범위) |
  | `tags` + `tagsMode:"ANY"` | 2개 이상이면 `or:` 블록에 `file.hasTag("<태그문자열>")` 나열, 1개면 단독 항 | **Tag.id → DB 조회 → 산출물 1 규칙으로 태그 문자열 변환**. 삭제된 tagId는 항 생략, 전부 삭제면 절 전체 생략(빈 `or:` 금지) |
  | `tags` + `"ALL"` | 각 `file.hasTag(...)`를 `and:` 목록에 개별 push | |
  | `category` | `file.hasTag("template/<category>")` | 노트 태그가 "DONE 분석의 category"만 담으므로 task-004의 category 의미론(DONE 1건 이상)과 자동 일치 |
  | `notebookId` | `'note.notebookId == "<id>"'` | 프론트매터에 notebookId를 넣은 이유 — 노트북 개명에도 필터 불변 |
  | `dateFrom` | `'note.created >= date("<dateFrom>")'` | `created`=KST 로컬 datetime — 해석 일치 |
  | `dateTo` | `'note.created < date("<dateTo+1일>")'` | inclusive 구현을 Phase 3 Prisma 의사코드(`lt dateTo+1일`)와 동일하게 |
  | `speakerName` | `'note.speakers.contains("<값>")'` | `speakers`가 displayName ?? label이므로 displayName 매칭 의미론 유지 |

  값 이스케이프: 문자열식은 YAML 단따옴표로 감싸므로 내부 `'`는 `''`로, 식 안 쌍따옴표 값의 `"`는 `\"`로. 태그 문자열·cuid는 slug/cuid 특성상 안전.

  **검증 상태 플래그(정직성)**: `file.hasTag`/`'note.x == "y"'`/최상위 `filters:`/`views[].order`는 로컬 `tasks.base`로 실증됨. **`or:` 중첩, `date()`, `.contains()`는 Obsidian Bases 공식 문법이지만 이 워크스페이스에서 미실증** — developer가 Obsidian 실앱에서 1회 확인 후 사용하고, 미동작 시 해당 항을 생략하고 `.base` 상단에 YAML `#` 주석으로 "미반영 조건: …"을 남기는 폴백을 채택할 것.

  **완전 예시** — filterJson `{"tags":["<'제품' Tag.id>"],"tagsMode":"ANY","notebookId":"nbmock0001","dateFrom":"2026-08-01","dateTo":"2026-08-31"}`, 컬렉션명 `8월 제품 관련` (기대 파일 `_Collections/8월 제품 관련.base`):
  ```yaml
  filters:
    and:
      - file.hasTag("type/recording")
      - file.hasTag("domain/제품")
      - 'note.notebookId == "nbmock0001"'
      - 'note.created >= date("2026-08-01")'
      - 'note.created < date("2026-09-01")'
  properties:
    note.created:
      displayName: 생성일
    note.templates:
      displayName: 템플릿
    note.speakers:
      displayName: 화자
  views:
    - type: table
      name: "8월 제품 관련"
      order:
        - file.name
        - note.created
        - note.templates
        - note.speakers
  ```
  (정렬 고정이 필요하면 Bases 공식 `views[].sort` 키가 있으나 미실증 — 확인 후 추가. 표 헤더 클릭 수동 정렬은 기본 제공.)

- [03:49] **산출물 7 — 테스트 데이터셋 3종 + 기대 산출 전문** (아래 펜스 블록은 들여쓰기 없이 **기대 문자열 원문 그대로** — 스냅샷 테스트에 바이트 단위로 사용. 각 파일은 끝 개행 1개로 종료)

  공통 mock: Notebook `nbmock0001`="제품 회의" / Tag `tagmockdev01`={name:"개발", namespace:null}, `tagmockprd01`={name:"제품", namespace:"domain"} / 사용자 role=OWNER. 세 케이스가 각각 검증하는 것 — ①모든 기능 총동원(표·태스크목록·null셀·별칭·상호 관련링크), ②최소 조합(노트북·태그·부가정보 없음, 금지문자 제목, null 필드 섹션 생략, 연결 섹션 통째 생략), ③object[] 표·빈 배열 생략·부분 부가정보·mock1과 태그 공유.

**mock 1 — meeting, 풀옵션**: Recording{id:`cmock1meeting0001`, title:`주간 제품 회의: 8월 4주차`, notebookId:`nbmock0001`, createdAt:`2026-08-24T10:00+09:00`, durationSec:1845, topic:`V2 출시 일정`, purpose:`출시일 확정`, issues:`QA 인력 부족, 배포 리스크`}, Speakers[{label:SPEAKER_00, displayName:김부장},{label:SPEAKER_01, displayName:이대리}], tags[개발, domain/제품], Analysis{tpl-meeting, DONE, updatedAt:`2026-08-24T10:05+09:00`}, resultJson:

```json
{
  "summary": "V2 출시 일정을 확정하기 위해 QA 진행 상황과 배포 준비를 점검했다. QA 인력 부족으로 일정 지연 우려가 제기됐으나 회귀 범위를 축소해 대응하기로 했다. 출시일은 9월 12일로 확정됐다.",
  "participants": ["김부장", "이대리"],
  "agenda": ["QA 진행 상황 점검", "출시일 확정"],
  "decisions": ["출시일을 9월 12일로 확정", "회귀 테스트 범위를 핵심 시나리오로 축소"],
  "actionItems": [
    { "task": "QA 일정 재산정", "assignee": "이대리", "dueDate": "금요일까지" },
    { "task": "배포 리허설 일정 공지", "assignee": null, "dueDate": null }
  ],
  "keyPoints": ["QA 인력 충원은 다음 분기에 재논의"],
  "openIssues": ["배포 리스크 점검 체크리스트 미완성"]
}
```

전사 4세그먼트: (0.0–14.2, SPEAKER_00) `그럼 주간 제품 회의 시작하겠습니다. 오늘 안건은 QA 진행 상황하고 출시일 확정입니다.` / (14.2–41.8, SPEAKER_01) `QA는 현재 60% 진행됐는데 인력이 부족해서 일정이 빠듯합니다.` / (41.8–70.5, SPEAKER_00) `그러면 회귀 범위를 핵심 시나리오로 줄이고, 출시일은 9월 12일로 확정하죠.` / (70.5–92.0, SPEAKER_01) `네, 제가 금요일까지 QA 일정 다시 산정해서 공유드리겠습니다.`

기대 파일 `제품 회의/주간 제품 회의 8월 4주차-cmock1meeting0001.md`:

```markdown
---
title: "주간 제품 회의: 8월 4주차"
recordingId: cmock1meeting0001
notebookId: nbmock0001
created: 2026-08-24T10:00
updated: 2026-08-24T10:05
durationSec: 1845
topic: "V2 출시 일정"
purpose: "출시일 확정"
templates:
  - meeting
speakers:
  - "김부장"
  - "이대리"
tags:
  - type/recording
  - template/meeting
  - notebook/제품-회의
  - 개발
  - domain/제품
aliases:
  - "주간 제품 회의: 8월 4주차"
---

> [!info] 회의록 · 2026-08-24 10:00 · 30:45 · 화자 2명 (김부장, 이대리)
> 주제: V2 출시 일정 · 목적: 출시일 확정 · 이슈: QA 인력 부족, 배포 리스크

## 회의록

### 요약

V2 출시 일정을 확정하기 위해 QA 진행 상황과 배포 준비를 점검했다. QA 인력 부족으로 일정 지연 우려가 제기됐으나 회귀 범위를 축소해 대응하기로 했다. 출시일은 9월 12일로 확정됐다.

### 참석자

- 김부장
- 이대리

### 안건

- QA 진행 상황 점검
- 출시일 확정

### 결정사항

- 출시일을 9월 12일로 확정
- 회귀 테스트 범위를 핵심 시나리오로 축소

### 액션아이템

- [ ] QA 일정 재산정 — 담당: 이대리 · 기한: 금요일까지
- [ ] 배포 리허설 일정 공지

### 핵심 논의

- QA 인력 충원은 다음 분기에 재논의

### 미해결 이슈

- 배포 리스크 점검 체크리스트 미완성

## 연결

- 노트북: [[제품 회의|📁 제품 회의]]
- 태그: [[tag-개발|#개발]] · [[tag-domain-제품|#domain/제품]]
- 관련 녹음:
  - [[신규 기능 브레인스토밍-cmock3brainstorm1|신규 기능 브레인스토밍]]

## 전사 원문

> [!quote]- 전체 전사 (4개 세그먼트)
> **김부장** [00:00-00:14] 그럼 주간 제품 회의 시작하겠습니다. 오늘 안건은 QA 진행 상황하고 출시일 확정입니다.
> **이대리** [00:14-00:41] QA는 현재 60% 진행됐는데 인력이 부족해서 일정이 빠듯합니다.
> **김부장** [00:41-01:10] 그러면 회귀 범위를 핵심 시나리오로 줄이고, 출시일은 9월 12일로 확정하죠.
> **이대리** [01:10-01:32] 네, 제가 금요일까지 QA 일정 다시 산정해서 공유드리겠습니다.
```

**mock 2 — personal, 최소 조합**: Recording{id:`cmock2personal001`, title:`아이디어 메모 #3 (출근길)`, notebookId:null, createdAt:`2026-08-25T08:12+09:00`, durationSec:312, topic/purpose/issues:null}, Speakers[{label:SPEAKER_00, displayName:null}], tags 없음, Analysis{tpl-personal, DONE, updatedAt:`2026-08-25T08:20+09:00`}, resultJson:

```json
{
  "summary": "출근길에 떠올린 녹음 검색 개선 아이디어와 이번 주 할 일을 정리했다.",
  "thoughts": ["녹음이 쌓일수록 검색이 안 되면 쓸모가 없어진다", "태그를 손으로 다는 건 오래 못 간다"],
  "todos": [{ "task": "검색 개선 관련 자료 조사하기", "priority": "MEDIUM" }],
  "ideas": ["전사 키워드로 태그 후보를 자동 추천"],
  "mood": null
}
```

전사 1세그먼트: (0.0–35.0, SPEAKER_00) `메모. 녹음이 쌓일수록 검색이 안 되면 쓸모가 없어지니까, 태그 자동 추천을 알아보자.`

기대 파일 `_Inbox/아이디어 메모 3 (출근길)-cmock2personal001.md` (검증 포인트: `#` 금지문자 처리, notebookId/topic/purpose/durationSec 외 생략 규칙, mood null 섹션 생략, **연결 섹션 통째 생략**):

```markdown
---
title: "아이디어 메모 #3 (출근길)"
recordingId: cmock2personal001
created: 2026-08-25T08:12
updated: 2026-08-25T08:20
durationSec: 312
templates:
  - personal
speakers:
  - "SPEAKER_00"
tags:
  - type/recording
  - template/personal
aliases:
  - "아이디어 메모 #3 (출근길)"
---

> [!info] 개인메모 · 2026-08-25 08:12 · 05:12 · 화자 1명 (SPEAKER_00)

## 개인메모

### 요약

출근길에 떠올린 녹음 검색 개선 아이디어와 이번 주 할 일을 정리했다.

### 생각

- 녹음이 쌓일수록 검색이 안 되면 쓸모가 없어진다
- 태그를 손으로 다는 건 오래 못 간다

### 할 일

- [ ] 검색 개선 관련 자료 조사하기 (우선순위: MEDIUM)

### 아이디어

- 전사 키워드로 태그 후보를 자동 추천

## 전사 원문

> [!quote]- 전체 전사 (1개 세그먼트)
> **SPEAKER_00** [00:00-00:35] 메모. 녹음이 쌓일수록 검색이 안 되면 쓸모가 없어지니까, 태그 자동 추천을 알아보자.
```

**mock 3 — brainstorm, object[] 표·빈 배열**: Recording{id:`cmock3brainstorm1`, title:`신규 기능 브레인스토밍`, notebookId:`nbmock0001`, createdAt:`2026-08-25T16:40+09:00`, durationSec:905, topic:`신규 기능 후보`, purpose/issues:null}, Speakers[{label:SPEAKER_00, displayName:박팀장}], tags[domain/제품], Analysis{tpl-brainstorm, DONE, updatedAt:`2026-08-25T16:47+09:00`}, resultJson:

```json
{
  "summary": "V2 이후 신규 기능 후보를 발산했다. 검색 강화와 공유 기능이 반응이 좋았고, 위젯은 근거 부족으로 보류 성격이다.",
  "ideas": [
    { "idea": "전사 본문 검색 강화", "detail": "화자·기간 필터 결합", "proposedBy": null },
    { "idea": "분석 결과 이메일 공유", "detail": null, "proposedBy": null },
    { "idea": "모바일 위젯", "detail": "주제 밖 — 녹음 바로가기 용도", "proposedBy": null }
  ],
  "themes": ["기존 녹음 자산의 재활용", "결과물 유통"],
  "topPicks": [
    { "idea": "전사 본문 검색 강화", "reason": "세션 내 언급 빈도가 가장 높고 구체적 필터 요구까지 나옴" },
    { "idea": "분석 결과 이메일 공유", "reason": "바로 쓰겠다는 반응이 있었음" }
  ],
  "openQuestions": [],
  "nextActions": ["검색 강화 요구사항 1장 정리"]
}
```

전사 2세그먼트: (0.0–120.0) `오늘은 V2 다음에 뭘 할지 자유롭게 던져보겠습니다. 우선 검색이 약하다는 얘기가 많았죠.` / (120.0–300.0) `분석 결과를 이메일로 바로 공유하는 것도 후보고, 모바일 위젯은 일단 적어만 둡니다.`

기대 파일 `제품 회의/신규 기능 브레인스토밍-cmock3brainstorm1.md` (검증 포인트: object[] 표 렌더·null 셀 `—`, openQuestions [] 생략, slug==title이라 aliases 생략, info 2행에 topic만, mock1과 관련링크 상호성):

```markdown
---
title: "신규 기능 브레인스토밍"
recordingId: cmock3brainstorm1
notebookId: nbmock0001
created: 2026-08-25T16:40
updated: 2026-08-25T16:47
durationSec: 905
topic: "신규 기능 후보"
templates:
  - brainstorm
speakers:
  - "박팀장"
tags:
  - type/recording
  - template/brainstorm
  - notebook/제품-회의
  - domain/제품
---

> [!info] 브레인스토밍 · 2026-08-25 16:40 · 15:05 · 화자 1명 (박팀장)
> 주제: 신규 기능 후보

## 브레인스토밍

### 요약

V2 이후 신규 기능 후보를 발산했다. 검색 강화와 공유 기능이 반응이 좋았고, 위젯은 근거 부족으로 보류 성격이다.

### 아이디어

| 아이디어 | 부연 | 제안자 |
| --- | --- | --- |
| 전사 본문 검색 강화 | 화자·기간 필터 결합 | — |
| 분석 결과 이메일 공유 | — | — |
| 모바일 위젯 | 주제 밖 — 녹음 바로가기 용도 | — |

### 공통 주제

- 기존 녹음 자산의 재활용
- 결과물 유통

### 유망 아이디어

| 아이디어 | 근거 |
| --- | --- |
| 전사 본문 검색 강화 | 세션 내 언급 빈도가 가장 높고 구체적 필터 요구까지 나옴 |
| 분석 결과 이메일 공유 | 바로 쓰겠다는 반응이 있었음 |

### 다음 액션

- 검색 강화 요구사항 1장 정리

## 연결

- 노트북: [[제품 회의|📁 제품 회의]]
- 태그: [[tag-domain-제품|#domain/제품]]
- 관련 녹음:
  - [[주간 제품 회의 8월 4주차-cmock1meeting0001|주간 제품 회의: 8월 4주차]]

## 전사 원문

> [!quote]- 전체 전사 (2개 세그먼트)
> **박팀장** [00:00-02:00] 오늘은 V2 다음에 뭘 할지 자유롭게 던져보겠습니다. 우선 검색이 약하다는 얘기가 많았죠.
> **박팀장** [02:00-05:00] 분석 결과를 이메일로 바로 공유하는 것도 후보고, 모바일 위젯은 일단 적어만 둡니다.
```

  **mocBuilder 기대 산출** — 기대 파일 `_MOC/제품 회의.md` (mock1+mock3, createdAt desc):

```markdown
---
title: "제품 회의"
notebookId: nbmock0001
tags:
  - type/moc
  - notebook/제품-회의
---

# 제품 회의

## 녹음

- [[신규 기능 브레인스토밍-cmock3brainstorm1|신규 기능 브레인스토밍]] — 2026-08-25 · 브레인스토밍
- [[주간 제품 회의 8월 4주차-cmock1meeting0001|주간 제품 회의: 8월 4주차]] — 2026-08-24 · 회의록
```

  **baseBuilder 기대 산출**: 산출물 6의 "완전 예시" 그대로(mock 태그 `tagmockprd01` 사용 시 `domain/제품`으로 해석되는 것까지가 검증 대상). **태그 허브 기대 산출**: mock1/3 처리 후 `_Tags/tag-개발.md`·`_Tags/tag-domain-제품.md`가 산출물 3의 템플릿 내용으로 존재(재실행 시 미변경).

- [03:52] **설계 완료 — Developer 인계 요점**: ① 빌더 계약: `noteBuilder(recordingId)`(OWNER 아니면 no-op, 노트+누락 태그 허브 생성, recordingId 글롭으로 구파일 정리), `mocBuilder(userId)`/`baseBuilder(userId)`(전량 재생성+고아 스윕 — 부분 갱신 금지). 공용 유틸 `slugTag`/`slugFile`은 단일 모듈로(노트·MOC·base·연결 링크가 전부 공유 — 불일치 시 링크 끊김). ② 단위 테스트는 위 3 mock의 기대 문자열 스냅샷 비교(파일 끝 개행 포함). ③ `.base`의 `or:`/`date()`/`.contains()`는 Obsidian 실앱 1회 확인 후 사용(미동작 시 항 생략+`#` 주석 폴백 — 산출물 6). ④ 경로 탈출 방지는 slugFile+resolve 이중 검증(산출물 4). 에스컬레이션 사항 없음.

## Developer 진행 기록

<!-- - [HH:MM] 형식으로 append -->

- [05:20] **구현 완료 — 신규 파일**
  - `src/lib/vault/slug.ts` — `slugTag`/`slugFile`(analyst 산출물1/4 알고리즘 그대로) +
    `resolveSlugCollisions`(노트북 폴더·`.base` 파일명 충돌 처리 공용화, 산출물4 "노트북
    폴더 slug 충돌"을 `mocBuilder`/`baseBuilder`가 함께 재사용하도록 일반화).
  - `src/lib/vault/paths.ts` — `VAULT_ROOT`(하드코딩 절대경로, `storage.ts` `FILES_ROOT`와
    동일 근거) + `resolveVaultPath`(경로 탈출 2차 방어선).
  - `src/lib/vault/fsUtil.ts` — `writeFileIfChanged`(tmp+rename 원자적 쓰기, 내용 동일하면
    생략)·`writeFileIfAbsent`(태그 허브용, `wx` 플래그)·`walkMarkdownFiles`·`listDirFiles`.
  - `src/lib/vault/kstDate.ts` — KST 날짜 포맷 공용 헬퍼. `noteBuilder.ts`가 `mocBuilder.ts`를
    호출하므로 날짜 포맷을 `noteBuilder.ts`에 두면 순환 참조가 생겨 별도 leaf 모듈로 분리.
  - `src/lib/vault/noteBuilder.ts` — 순수 렌더러(`buildRecordingNote`, `selectRelatedRecordings`,
    `buildKnowledgeSourceNote`)+ DB 연동 래퍼 `noteBuilder(recordingId)`(analyst 산출물7
    "빌더 계약" 명명 그대로).
  - `src/lib/vault/mocBuilder.ts` — 순수 렌더러 `buildMocContent` + 래퍼 `mocBuilder(userId)`
    (전량 재생성+고아 스윕).
  - `src/lib/vault/baseBuilder.ts` — 순수 렌더러 `buildBaseContent` + 래퍼 `baseBuilder(userId)`
    (전량 재생성+고아 스윕). `SmartCollectionFilter`는 `src/app/api/collections/_lib/filter.ts`를
    import하지 않고 동일 shape을 로컬로 재선언(`src/lib/vault`가 `src/app/api/**`에 의존하지
    않는 레이어 분리 유지).
  - 단위 테스트 5개 파일(`src/lib/vault/__tests__/{slug,paths,noteBuilder,mocBuilder,baseBuilder}.test.ts`)
    — 총 45개 테스트, analyst mock 3종(meeting/personal/brainstorm) 스냅샷 + `.base` "완전
    예시" + MOC 기대 산출 + 경로 탈출 방지 케이스 포함.
  - `.gitignore`에 `/knowledge-vault/` 추가(자동 생성 파생 뷰, 소스 오브 트루스는 DB).

- [05:20] **변경 파일(기존 라우트에 훅만 추가, 기존 로직 무변경)**
  - `src/app/api/recordings/[id]/analyze/route.ts` — Analysis DONE 트랜잭션 커밋 직후
    `noteBuilder(recording.id)` fire-and-forget 호출 1줄 + import 1줄만 추가.
  - `src/app/api/collections/route.ts`(POST), `src/app/api/collections/[id]/route.ts`
    (PATCH/DELETE) — 각각 `baseBuilder(session.user.id)` fire-and-forget 호출 추가.
  - `src/app/api/notebooks/route.ts`(POST), `src/app/api/notebooks/[id]/route.ts`
    (PATCH/DELETE) — 각각 `mocBuilder(session.user.id)` fire-and-forget 호출 추가.
  - 5개 라우트 모두 기존 `auth()` 체크·응답 스키마·상태 코드는 손대지 않았음(각 파일
    전체를 다시 읽어 재확인) — 추가된 코드는 성공 응답 직전에 fire-and-forget 호출과
    `.catch()` 로깅뿐.

- [05:20] **경로 탈출 방지 구현 방식(이중 안전장치, developer.md 최우선 지시)**
  1. **1차 방어 — `slugFile`**: `/ \ : * ? " < > |`(파일시스템 금지문자) + `# ^ [ ]`
     (Obsidian 링크 파괴 문자) + 제어문자를 전부 공백으로 치환한 뒤 양끝 `.`을 제거한다.
     경로 구분자가 결과 문자열에 아예 남을 수 없고, 순수 `..`/`.` 세그먼트는 제거 후
     빈 문자열이 되어 `untitled`로 폴백한다(`slug.test.ts`에 `".."`, `"../../etc/passwd"`,
     역슬래시 변형까지 케이스 추가).
  2. **2차 방어 — `resolveVaultPath`**: 최종 절대경로를 `path.resolve(VAULT_ROOT, ...segments)`로
     계산한 뒤 `${VAULT_ROOT}${path.sep}` 접두사 검사로 vault 바깥이면 예외를 던진다.
     naive `startsWith(VAULT_ROOT)`이 아니라 `path.sep` 접미를 붙여 비교하므로
     `knowledge-vault-evil/`처럼 루트 이름을 접두어로만 공유하는 형제 디렉터리도 통과하지
     못한다(`paths.test.ts`에 해당 케이스 포함).
  3. `noteBuilder(recordingId)`는 파일을 실제로 쓰기 직전 `resolveVaultPath(relPath)`를
     반드시 거치므로, `notebookFolderName`이 이미 `resolveSlugCollisions`(slugFile 기반)를
     거친 값이라는 전제가 어떤 이유로 깨지더라도 2차 방어선에서 최종적으로 막힌다 —
     `noteBuilder.test.ts`의 "이중 안전장치가 실제로 이중으로 동작하는지" 테스트가 이
     시나리오를 직접 검증한다(전제를 일부러 위반해 `resolveVaultPath`가 예외를 던지는지 확인).

- [05:20] **검증 결과**
  - `npx tsc --noEmit`(node-local 경유) — 통과, 에러 0건.
  - `npm run build`(node-local 경유) — 통과, 전 라우트 정상 컴파일.
  - `eslint`(`src/lib/vault` + 변경된 5개 라우트) — 경고 0건, 에러 0건(초기 `slugFile`
    미사용 import 경고 1건 발견 즉시 제거).
  - `jest` 전체 — **162/162 통과**(기존 117개 + 신규 45개). 신규 45개 세부: slug 15,
    paths 7, noteBuilder 15(스냅샷 3 + 관련녹음선정 4 + 경로탈출 2 + 기타), mocBuilder 3,
    baseBuilder 7.
  - 최초 스냅샷 실행 시 mock2 세그먼트 화자 표기(`SPEAKER_00` vs `(화자 미상)`)가 1건
    실패 — analyst mock 데이터를 잘못 옮긴 테스트 데이터 버그였음(Speaker 행이 존재하고
    label만 있는 경우와 speakerId 자체가 null인 경우를 혼동). 코드가 아니라 테스트
    fixture를 수정해 해결.

- [05:20] **analyst 스펙에 없어 developer가 정한 사항(기록)**
  1. **MOC를 `noteBuilder(recordingId)` 안에서도 재생성**: task 지시는 "노트북 생성/
     이름변경 시 MOC 동기화"만 명시했지만, 그것만으로는 Analysis DONE으로 새 노트가
     생길 때마다 MOC가 갱신되지 않아 대부분의 시간에 stale 상태가 된다. `mocBuilder`가
     전량 재생성+고아 스윕이라 멱등하므로 `noteBuilder()` 끝에서도 호출하도록 추가했다.
  2. **노트북 삭제 시에도 `mocBuilder` 호출**: task는 생성/이름변경만 언급했지만, 삭제된
     노트북의 MOC 파일을 즉시 정리하는 편이 자연스러워 DELETE 핸들러에도 추가했다(다음
     번 다른 트리거로도 결국 고아 스윕되긴 하지만, 즉시 정리가 더 안전).
  3. **노트북 이름변경 시 기존 원자 노트 파일은 즉시 이동시키지 않음**: `mocBuilder`만
     재생성하고 실제 `.md` 파일 위치는 다음 Analysis DONE 시점에 `noteBuilder()`가
     재실행되며 자연스럽게 새 폴더로 옮겨지도록 두었다(지연 이동). 위키링크는 파일 경로가
     아니라 basename 기반(`[[basename|표시명]]`)이라 그 사이에도 링크는 깨지지 않는다 —
     `notebooks/[id]/route.ts` PATCH 핸들러에 이 판단 근거를 주석으로 남겨뒀다.
  4. **`buildBaseContent`에 analyst가 언급한 "미검증 문법 주석 폴백"을 넣지 않음**:
     analyst 산출물6의 "완전 예시" 기대 출력 자체에 `#` 주석이 없어(dateFrom/dateTo를
     쓰는 예시인데도), 그 예시와 바이트 단위로 일치시키는 것을 우선했다. 대신 파일 상단
     docstring에 "미검증 문법(`or:` 중첩·`date()`·`.contains()`) — Obsidian 실앱 확인
     필요"를 명시했다(아래 남은 이슈 참고).

- [05:20] **남은 이슈 / Reviewer·QA·사용자 확인 필요 항목**
  1. **`.base`의 `or:` 중첩·`date()`·`.contains()` 문법이 실제 Obsidian에서 미검증** —
     이 개발 환경에는 Obsidian 클라이언트가 없어 analyst가 요청한 "실앱 1회 확인"을
     수행하지 못했다. 로컬 `agent-vault/10-Flow/tasks.base`로 실증된 것은
     `file.hasTag(...)`·`'note.x == "y"'`·최상위 `filters:`·`views[].order`뿐이다.
     사용자가 실제 Obsidian에서 `dateFrom`/`dateTo`/`speakerName`/다중 태그(ANY 2개
     이상) 조건의 `.base`가 기대대로 필터링되는지 확인 필요 — 안 되면 `baseBuilder.ts`의
     해당 절을 생략하고 `#` 주석 폴백으로 전환.
  2. **KnowledgeSource 노트(`buildKnowledgeSourceNote`)는 시그니처만 구현, 어떤 라우트도
     호출하지 않음** — Phase 5에서 KnowledgeSource CRUD 라우트가 생기면 연결 필요(task
     지시 그대로, 이번 범위 아님).
  3. **삭제 동기화는 범위 밖**(analyst 전제 3 그대로) — Recording 삭제 시 원자 노트
     파일이 vault에 남는다. MOC/`.base`는 전량 스윕이라 자동 정리되지만 원자 노트는
     아니다. 후속 Phase에서 orphan sweep 재사용 검토 필요(analyst가 이미 명시한 한계,
     이번에 추가 조치 안 함).
  4. **`knowledge-vault/` 아래 실제 파일 생성은 라이브 검증 불가**(task 목표 절 "환경
     제약" 그대로 — DB 인증 플러그인 문제로 실 Recording 데이터 기반 라이브 생성은
     확인 못 함). 단위 테스트가 순수 렌더러를 반환 문자열 스냅샷으로 검증하는 것까지가
     이번 범위.

## Reviewer 감사 결과

- [06:10] **독립 재검증(주장 그대로 믿지 않고 직접 실행)**: `~/.node-local/voicevault`에서 `npx jest`(vault만: 45/45, 전체: 162/162 통과), `npx tsc --noEmit`(에러 0), `eslint src/lib/vault`+변경된 5개 라우트(경고·에러 0) 전부 재실행해 developer 주장과 일치함을 확인. `.base`의 `or:` 중첩 YAML은 Python `yaml.safe_load`로 별도 파싱해 문법상 유효함을 확인(`{"and":["...", {"or":[...]}]}` 구조로 정상 파싱).

- [06:10] **경로 탈출 방어 — 코드 추적 결과 정상 작동 확인 (Strict Mode 적용)**:
  - `slugFile`(`slug.ts`): NFC 정규화 → 금지문자·제어문자 공백치환 → trim → 양끝 `.` 제거 → 60 codepoint 절단 → **절단 후 재-trim+재-dot-strip**까지 코드를 직접 추적. 직접 구성한 공격 케이스로 검증:
    - `"a" + "."*100 + "b"`(102자)를 60자로 절단하면 절단 지점이 내부 점(dot) 연속 한가운데라 절단 직후 문자열이 `"a" + "."*59`로 끝나는데, 절단 후 재적용되는 `/\.+$/` 제거가 이를 정확히 걷어내 최종 `"a"`가 됨(`".."` 잔존 불가) — 코드 재현으로 확인.
    - 절대경로 주입(`/etc/passwd`), 유니코드 전각 슬래시(`／`)는 FORBIDDEN_SET에 없어 문자 그대로 파일명에 남지만 OS 경로 구분자로 해석되지 않아 탈출 불가(Linux `path.posix`는 `0x2F`만 구분자로 인식) — 위험 없음.
    - `resolveVaultPath`(`paths.ts`)의 `${VAULT_ROOT}${path.sep}` 접두 비교는 `knowledge-vault-evil/` 같은 형제 디렉터리 우회(naive `startsWith` 흔한 버그)를 정확히 차단 — `path.resolve`가 절대경로 세그먼트를 만나면 앞선 인자를 무시하는 특성까지 이용한 주입(`resolveVaultPath('/etc/passwd')`)도 최종 prefix 검사에서 걸림을 코드로 확인.
  - **테스트도 직접 검증**: `slug.test.ts`/`paths.test.ts`/`noteBuilder.test.ts`의 경로 탈출 케이스가 실제로 위 시나리오들(`".."`, `"../../etc/passwd"`, 역슬래시, 절대경로, 형제 디렉터리, "이중 안전장치가 실제로 이중으로 동작하는지")을 커버함을 확인 — developer 주장이 사실과 일치.

- [06:10] **[MEDIUM] ID(`recordingId`/`knowledgeSourceId`)는 slugFile을 거치지 않고 파일명에 직접 붙는다 — "이중 방어" 주장이 ID 구성요소에는 실제로 1중만 적용됨**
  - `noteBuilder.ts:390-392` `buildRecordingNoteBasename(title, recordingId)` = `` `${slugFile(title)}-${recordingId}` ``, `noteBuilder.ts:560-561`의 `buildKnowledgeSourceNote`, `mocBuilder.ts:62`의 `basename` 계산 전부 동일 패턴 — `recordingId`/`knowledgeSourceId` 자체는 어떤 sanitize도 거치지 않는다.
  - **현재는 공격 불가 확인**: `prisma/schema.prisma` 확인 결과 `Recording.id`/`Notebook.id`/`SmartCollection.id`/`KnowledgeSource.id` 전부 `@id @default(cuid())` — 서버가 생성하는 값만 존재하고 클라이언트가 직접 지정할 수 있는 경로가 없다(라우트 코드 확인: `analyze/route.ts`는 `recording.id`를 Prisma 조회 결과에서 그대로 사용, URL의 `params.id`를 파일 경로에 직접 쓰지 않음). 따라서 **현재 콜 그래프 기준으로는 실제 취약점 아님**.
  - **그럼에도 구조적 결함으로 기록하는 이유**: (1) `buildRecordingNote`/`buildKnowledgeSourceNote`/`buildMocContent`는 export된 순수 함수라 이 불변식("id는 항상 cuid")이 향후 다른 호출부에서 깨질 수 있다. (2) 실제 최종 방어선인 `resolveVaultPath`는 DB 연동 래퍼(`noteBuilder()`/`mocBuilder()`/`baseBuilder()`) 안에서만 호출되고, 순수 렌더러 자체에는 내장돼 있지 않다 — 즉 누군가 순수 렌더러를 새 컨텍스트에서 재사용하며 `resolveVaultPath`를 빼먹으면 방어가 0중이 된다. (3) Phase 5에서 `KnowledgeSource`가 외부 시스템 연동으로 확장될 때 `knowledgeSourceId`가 외부 제공 값이 될 가능성을 배제할 수 없다.
  - **권고**: ID도 `slugFile` 또는 최소한 cuid 포맷 정규식(`/^[a-z0-9]+$/`) 검증을 거치게 하거나, `resolveVaultPath` 호출을 순수 렌더러의 경로 계산 지점(예: `buildRecordingNoteRelPath` 내부)으로 옮겨 구조적으로 우회 불가능하게 만들 것.

- [06:10] **[HIGH] `mocBuilder`/`baseBuilder`의 "전량 재생성+고아 스윕"이 동시 호출에 대해 원자적이지 않다 — 정상 파일이 삭제될 수 있는 race condition**
  - `mocBuilder.ts:76-140`, `baseBuilder.ts:125-173` 공통 패턴: (조회 DB 스냅샷) → (기대 파일 집합 계산) → (전량 쓰기) → (디렉터리 실제 목록과 비교해 `expectedFiles`에 없는 파일 삭제). 이 네 단계 전체를 감싸는 락(뮤텍스/큐)이 어디에도 없다. `writeFileIfChanged`의 tmp+rename은 **단일 파일 쓰기 단위**로만 원자적이며, "조회→스윕" 전체 시퀀스의 원자성은 보장하지 않는다.
  - **재현 가능한 구체 시나리오**: 사용자가 노트북 X를 만든 직후(요청 A, 응답 후 `mocBuilder` fire-and-forget 시작) 곧바로 노트북 Y를 만들면(요청 B) — A의 `mocBuilder`가 노트북을 조회하는 시점(Y 커밋 이전)에는 X만 보이는데, 이후 B의 `mocBuilder`가 더 빨리 끝나 `_MOC/Y.md`를 써놓은 뒤, A의 `mocBuilder`가 뒤늦게 자신의 stale `expectedFiles = {X.md}` 기준으로 `_MOC/` 디렉터리를 스윕하면서 **B가 방금 쓴 `_MOC/Y.md`를 고아로 오판해 삭제**한다.
  - **노출 범위가 developer의 자체 판단으로 오히려 넓어짐**: developer가 "analyst 스펙에 없어 developer가 정한 사항 ①"에서 `noteBuilder(recordingId)` 끝에도 `mocBuilder(userId)`를 호출하도록 추가했다(합리적 판단 자체는 타당하나, 결과적으로 사용자가 짧은 시간에 여러 녹음을 연속 분석 완료시킬 때마다 동시 `mocBuilder` 호출 빈도가 크게 늘어 race window가 넓어졌다). `baseBuilder`도 `/api/collections`의 POST/PATCH/DELETE 세 경로 모두에서 동일 패턴으로 트리거된다.
  - **테스트 커버리지 없음**: 5개 테스트 파일 전부 순수 렌더러(`buildMocContent`/`buildBaseContent`)만 검증하고, DB 연동 래퍼(`mocBuilder`/`baseBuilder`)의 동시 호출 시나리오는 어디에도 테스트되지 않았다. 이 취약점 클래스 자체가 순수 함수 스냅샷 테스트로는 원천적으로 잡히지 않는 종류라 구조적으로 더 위험하다.
  - **권고**: (a) 사용자별 in-memory async mutex/큐(예: `Map<userId, Promise>`)로 같은 userId에 대한 `mocBuilder`/`baseBuilder` 호출을 직렬화하거나, (b) 스윕 직전에 자신이 조회를 시작한 시각 이후 mtime이 변경된 파일은 삭제 대상에서 제외하는 "generation guard"를 추가할 것. 프로세스 재시작 시나리오(pm2 등 다중 인스턴스)까지 고려하면 (a)만으로는 불충분할 수 있어 장기적으로는 파일 락(`proper-lockfile` 등) 검토 권고.

- [06:10] **[MEDIUM] `fsUtil.ts`(파일 I/O 1차 프리미티브) 단위 테스트 전무**
  - `__tests__/` 디렉터리 확인 결과 `slug.test.ts`/`paths.test.ts`/`noteBuilder.test.ts`/`mocBuilder.test.ts`/`baseBuilder.test.ts` 5개뿐, `fsUtil.test.ts`가 없다. `writeFileIfChanged`의 "동일 내용이면 쓰기 생략"·"tmp+rename 원자적 교체", `writeFileIfAbsent`의 `EEXIST` 처리, `walkMarkdownFiles`의 `skipDirNames` 제외 로직 — 전부 코드 추적으로는 논리상 맞아 보이지만 실제 파일시스템 위에서 검증한 자동화 테스트가 하나도 없다. 공교롭게도 바로 이 계층이 위 HIGH 이슈(동시성 버그)의 실제 증상이 나타나는 지점이기도 하다.
  - **권고**: `fsUtil.test.ts` 추가 — 최소 (1) 동일 내용 재쓰기 시 mtime 불변 확인, (2) 변경된 내용은 새 파일로 교체되는지, (3) `writeFileIfAbsent`가 기존 파일을 덮어쓰지 않는지, (4) 가능하면 두 개의 동시 `writeFileIfChanged` 호출이 서로의 tmp 파일과 충돌하지 않는지(현재 `crypto.randomBytes(6)` 난수 접미사로 충돌 가능성은 낮지만 미검증).

- [06:10] **[LOW] 심볼릭 링크 우회 — 이론상 가능하나 현재 도달 불가능한 공격 경로**
  - `resolveVaultPath`(`paths.ts:19-26`)는 `path.resolve`로 순수 어휘적(lexical) 경로 계산만 하고 실제 파일시스템 상태(심볼릭 링크 여부)를 전혀 확인하지 않는다. 만약 `knowledge-vault/` 하위 어떤 디렉터리(예: `_Inbox`)가 심볼릭 링크로 교체돼 vault 바깥을 가리킨다면, 어휘적 prefix 검사는 통과하지만 실제 `fs.writeFile`/`fs.mkdir`는 OS 레벨에서 심볼릭 링크를 따라가 vault 밖에 쓴다.
  - **현재는 도달 경로 없음**: vault 하위 디렉터리명은 전부 서버가 `slugFile`로 생성하거나 고정 리터럴(`_MOC`/`_Tags`/`_Collections`/`_Knowledge`/`_Inbox`)이고, 사용자가 vault 트리에 임의 파일·심볼릭 링크를 만들 수 있는 업로드/쓰기 기능이 앱에 없다(녹음 파일은 별도 `FILES_ROOT`에 저장 — `storage.ts` 참고). 따라서 CRITICAL/HIGH로 올리지 않음.
  - **권고**: 당장 조치 불필요. 다만 향후 vault 디렉터리에 대한 어떤 형태의 사용자 쓰기 권한(예: 첨부파일 업로드)이 추가되면 이 가정이 깨지므로, 그 시점에는 `fs.realpath`로 최종 경로의 실제 경로가 VAULT_ROOT 하위인지 재검증하는 로직을 추가해야 한다는 점을 기록으로 남긴다.

- [06:10] **OWNER 데이터만 동기화 원칙 — 코드로 확인, 3곳 모두 일관** `noteBuilder()`(`noteBuilder.ts:639`) `if (recording.user.role !== 'OWNER') return`, `mocBuilder()`(`mocBuilder.ts:78`) `if (!user || user.role !== 'OWNER') return`, `baseBuilder()`(`baseBuilder.ts:127`) 동일 — 세 진입점 전부 MEMBER에 대해 조용히 no-op함을 코드로 직접 확인. MEMBER가 노트북/컬렉션을 만들어도 fire-and-forget 훅 자체는 호출되지만 내부에서 즉시 반환돼 vault에 어떤 흔적도 남지 않는다(role 필드가 `String @default("MEMBER")`로 DB enum 제약이 없어 대소문자 불일치 등 데이터 정합성 리스크는 이론상 있으나 Phase 4 도입 사안이 아니라 별도 기록하지 않음). 다만 이 role 체크의 자동 회귀 테스트는 없음(DB 인증 플러그인 환경 제약으로 developer가 이미 명시한 한계) — [LOW] 사용자 프라이버시 최후 방어선이므로 환경 문제 해결 시 최우선으로 테스트 추가 권고.

- [06:10] **fire-and-forget 훅이 기존 `auth()`/소유권 로직을 건드리지 않았는지 — 5개 라우트 전체를 직접 읽어 확인**
  - `analyze/route.ts`, `collections/route.ts`(POST), `collections/[id]/route.ts`(PATCH/DELETE), `notebooks/route.ts`(POST), `notebooks/[id]/route.ts`(PATCH/DELETE) 전부 원문 그대로 읽어 확인 — `auth()` 체크가 각 핸들러 최상단에 그대로 있고, `session.user.id` 기준 소유권 검사(`existing.userId !== session.user.id` 등)도 원래 위치·로직 그대로다. 추가된 코드는 정확히 "DB 쓰기 성공 후, 응답 반환 직전"에 삽입된 `noteBuilder(...)`/`mocBuilder(...)`/`baseBuilder(...)` 호출 1줄 + `.catch()` 로깅뿐 — 응답 상태 코드·스키마 변경 없음. (참고: 이 5개 파일은 git으로 커밋된 이력이 없어(Phase 0 이후 전부 untracked) `git diff`로 비교할 수는 없었고, 전체 파일 내용을 직접 읽어 확인함 — Phase 4 범위와 무관한 기존 프로젝트 상태이므로 별도 이슈로 기록하지 않음.)

- [06:10] **판정**

```json
{
  "reviewId": "REV-005",
  "status": "CONDITIONAL_PASS",
  "issues": [
    {
      "issue": "mocBuilder/baseBuilder의 전량 재생성+고아 스윕이 동시 호출에 대해 원자적이지 않아, 늦게 끝난 호출이 stale 스냅샷 기준으로 다른 호출이 방금 쓴 정상 파일을 고아로 오판해 삭제할 수 있음",
      "severity": "HIGH",
      "component": "src/lib/vault/mocBuilder.ts:76-140, src/lib/vault/baseBuilder.ts:125-173",
      "risk": "노트북/컬렉션을 짧은 시간에 여러 번 생성·수정하거나 Analysis DONE이 연속 발생하면(각각 mocBuilder를 재호출) MOC/.base 파일이 예고 없이 유실됨 — 사용자 데이터 손실",
      "evidence": "조회(prisma.notebook.findMany)→전량쓰기→디렉터리 스윕 네 단계 전체를 감싸는 락이 코드 어디에도 없음. writeFileIfChanged의 tmp+rename은 단일 파일 쓰기 단위 원자성만 보장. noteBuilder()가 자체 판단으로 mocBuilder를 추가 호출하도록 확장해 동시 호출 빈도가 설계보다 늘어남",
      "recommendation": "사용자별 async mutex/큐로 mocBuilder/baseBuilder 호출 직렬화, 또는 스윕 시점에 조회 시작 이후 변경된 파일을 삭제 대상에서 제외하는 generation guard 추가"
    },
    {
      "issue": "recordingId/knowledgeSourceId가 slugFile을 거치지 않고 파일명에 직접 연결되어, '이중 방어' 주장이 ID 구성요소에는 1중(resolveVaultPath)만 적용됨",
      "severity": "MEDIUM",
      "component": "src/lib/vault/noteBuilder.ts:390-392,560-561, src/lib/vault/mocBuilder.ts:62",
      "risk": "현재는 모든 ID가 Prisma cuid()라 실제 공격 경로 없음. 그러나 순수 렌더러가 export되어 향후 다른 호출부(특히 Phase 5 KnowledgeSource 외부연동)에서 resolveVaultPath 호출 없이 재사용되면 방어가 0중이 됨",
      "evidence": "prisma/schema.prisma 확인 — Recording/Notebook/SmartCollection/KnowledgeSource.id 전부 @id @default(cuid()), 클라이언트 지정 경로 없음. 단 resolveVaultPath는 DB 래퍼에서만 호출되고 순수 렌더러 내부에는 없음",
      "recommendation": "ID에도 cuid 포맷 정규식 검증 또는 slugFile 적용, 혹은 resolveVaultPath를 경로 계산 헬퍼 내부로 이동해 구조적으로 우회 불가능하게 변경"
    },
    {
      "issue": "fsUtil.ts(writeFileIfChanged/writeFileIfAbsent/walkMarkdownFiles/listDirFiles) 단위 테스트 전무",
      "severity": "MEDIUM",
      "component": "src/lib/vault/fsUtil.ts (테스트 파일 없음)",
      "risk": "원자적 쓰기·write-if-changed·EEXIST 처리 등 핵심 파일 I/O 동작이 코드 논리 검토로만 확인되고 자동 회귀 테스트가 없음 — 바로 이 계층에서 위 HIGH 이슈(동시성 버그)의 증상이 나타남",
      "evidence": "__tests__/ 디렉터리에 slug/paths/noteBuilder/mocBuilder/baseBuilder 5개 파일만 존재, fsUtil.test.ts 없음",
      "recommendation": "fsUtil.test.ts 추가 — 동일 내용 재쓰기 시 mtime 불변, 변경 시 교체, writeFileIfAbsent의 EEXIST 무시, 가능하면 동시 쓰기 시 tmp 파일 충돌 여부까지 커버"
    },
    {
      "issue": "resolveVaultPath는 어휘적 경로 계산만 하고 심볼릭 링크를 확인하지 않아, vault 하위 디렉터리가 심볼릭 링크로 교체되면 이론상 우회 가능",
      "severity": "LOW",
      "component": "src/lib/vault/paths.ts:19-26",
      "risk": "현재는 vault 트리에 사용자가 임의 파일/심볼릭 링크를 만들 수 있는 입력 경로가 앱에 없어 도달 불가능. 향후 vault 디렉터리에 업로드/쓰기 기능이 추가되면 가정이 깨짐",
      "evidence": "path.resolve는 파일시스템 상태를 확인하지 않음. 디렉터리명은 전부 slugFile 산출물 또는 고정 리터럴이라 현재 공격 경로 없음(코드 전수 확인)",
      "recommendation": "당장 조치 불필요. vault 디렉터리에 사용자 쓰기 권한이 생기는 시점에 fs.realpath 기반 재검증 추가할 것 — 이번 기록을 후속 근거로 남김"
    },
    {
      "issue": "OWNER-only 가드(noteBuilder/mocBuilder/baseBuilder 3곳)에 대한 자동 회귀 테스트 없음(코드로는 정확함을 확인)",
      "severity": "LOW",
      "component": "src/lib/vault/noteBuilder.ts:639, mocBuilder.ts:78, baseBuilder.ts:127",
      "risk": "MEMBER 데이터가 단일 vault에 섞이지 않게 막는 최후 방어선인데 자동화된 회귀 테스트가 없어, 향후 리팩토링 중 실수로 조건이 깨져도 CI가 잡지 못함",
      "evidence": "DB 인증 플러그인 환경 제약으로 developer가 이미 명시한 한계(task 목표 절). role 체크 로직 자체는 3곳 모두 코드로 직접 확인해 정확함",
      "recommendation": "DB 테스트 환경 문제 해결 시 최우선으로 MEMBER no-op 회귀 테스트 추가"
    }
  ],
  "summary": { "critical": 0, "high": 1, "medium": 2, "low": 2 },
  "high_risk_areas": [
    "노트북/컬렉션을 짧은 시간에 여러 번 생성·수정하거나 여러 녹음의 Analysis가 연달아 DONE될 때 _MOC/*.md, _Collections/*.base 파일이 유실되는지(동시성 버그) — QA가 실제로 동시/연속 요청을 만들어 파일 존재 여부를 확인해볼 것",
    "MEMBER 계정으로 녹음 분석을 완료해도 knowledge-vault/ 아래 어떤 파일도 생기지 않는지 실행 검증",
    ".base 파일을 실제 Obsidian 클라이언트로 열어 or:/date()/.contains() 조건이 기대대로 필터링되는지(개발환경엔 Obsidian이 없어 라이브 검증 불가 — developer가 이미 명시한 한계, 사용자 액션 필요)"
  ]
}
```

**요약(한국어)**: Critical 0건, High 1건(동시성 race condition — mocBuilder/baseBuilder 고아 스윕이 정상 파일을 지울 수 있음), Medium 2건(ID 미슬러그화로 인한 방어 비대칭, fsUtil 테스트 부재), Low 2건(심볼릭 링크 이론적 우회, OWNER 가드 테스트 부재). **경로 탈출 방어 자체(analyst/developer가 최우선으로 강조한 부분)는 Strict Mode로 직접 공격 시나리오를 구성해 검증한 결과 실제로 견고함을 확인** — 이번 감사에서 발견된 가장 심각한 문제는 경로 탈출이 아니라 파일시스템 쓰기 전략의 동시성 결함이다. High 1건은 판정 기준상 PASS 임계값(Critical 0 + High ≤1) 안에 들지만, 실사용 패턴(연속 녹음 분석·노트북 생성)에서 재현 가능성이 낮지 않고 데이터 유실로 이어지는 성격이라 CONDITIONAL_PASS로 판정한다. QA 진행 자체는 막지 않되(Critical 없음), Developer는 동시성 수정을 병행하고 수정 후 Reviewer 재검증을 거칠 것을 권고한다.

### 재검증 (REV-005-fix)

- [07:10] **범위**: Developer의 "Developer 수정 기록 (REV-005 대응)" 3건(HIGH 락 도입,
  MEDIUM ID 검증, MEDIUM fsUtil 테스트) + QA의 "QA 검증 결과"(`mocBuilderConcurrency.test.ts`
  회귀 전환, `ownerGate.test.ts` 신규)를 코드 직접 추적 + 독립 재실행으로 재검증. 주장을
  그대로 신뢰하지 않고 전부 직접 확인.

- [07:10] **[HIGH] 동시성 수정 — 코드 추적 결과 실제로 시퀀스 전체를 직렬화함을 확인**
  - `src/lib/vault/userLock.ts`를 직접 읽음: 같은 `key`에 대한 호출을 프라미스 체이닝으로
    순차화하는 `withUserLock(key, fn)`. `previousTail.catch(() => undefined).then(fn)`
    패턴이라 (1) 앞선 호출이 reject해도 다음 대기 호출이 막히지 않고 (2) 큐 항목의
    read(`queues.get`)·write(`queues.set`)가 동기 구간 안에서만 일어나(중간에 `await`
    없음) 같은 tick에서 여러 번 호출돼도 큐 등록 자체에는 경합이 없음을 확인. `tail.finally`
    정리 로직도 "자신이 큐의 마지막 항목일 때만" 삭제하는 조건이 있어 그 사이 새 호출이
    들어왔으면 건드리지 않음 — 메모리 누수 없이 안전.
  - `mocBuilder.ts:86-88`: 공개 함수 `mocBuilder(userId)`가 `withUserLock('moc:'+userId, () =>
    mocBuilderUnlocked(userId))`로 본문 전체(조회 → `expectedFiles` 계산 → 전량 쓰기 →
    디렉터리 스윕)를 감싼다 — REV-005가 지적한 "네 단계 전체를 감싸는 락 없음"이 그대로
    해소됨을 함수 경계로 직접 확인(`mocBuilderUnlocked`가 락 밖으로 노출되지 않음).
  - `baseBuilder.ts:130-132`도 동일 패턴(`withUserLock('base:'+userId, ...)`).
  - **`noteBuilder()`가 락을 우회하지 않는지 별도 확인**: `noteBuilder.ts:24`에서
    `import { mocBuilder } from './mocBuilder'` — **공개(잠긴) 함수**를 import하고 있고
    (`mocBuilderUnlocked`가 아님), 746행에서 `await mocBuilder(userId).catch(...)`로 호출.
    developer가 "analyst 스펙에 없어 자체 판단으로 추가"했다고 밝힌 `noteBuilder → mocBuilder`
    추가 호출 경로도 빠짐없이 락을 통과함을 확인 — 이전 감사에서 지적한 "race window가
    developer 자체 판단으로 더 넓어졌다"는 문제의 근본 원인 자체가 이제 락으로 커버됨.
  - **재현 시나리오 재추적**: REV-005에서 직접 구성했던 시나리오(노트북 X 조회 시작 →
    그 사이 Y 생성·B가 먼저 완료 → A가 stale 스냅샷으로 뒤늦게 스윕하며 Y.md 삭제)를
    다시 따라가 보면, 이제 A가 `withUserLock('moc:user1', ...)` 안에서 조회~스윕 전체를
    끝내기 전까지 B의 `mocBuilderUnlocked` 자체가 시작되지 않으므로(락이 함수 진입 자체를
    막음) B가 먼저 끝나는 인터리빙이 구조적으로 불가능해짐 — 재현 경로가 사라졌음을 코드
    추적만으로도 확인했고, 아래 테스트 재실행으로 실행 증거까지 확보.
  - **`instances: 1` 전제 직접 확인**: `ecosystem.config.js` 15/36행에 `instances: 1` 2곳
    모두 확인(Next.js 앱 + whisper-service). 클러스터링이 없으므로 in-memory 프로세스
    로컬 락으로 현재 배포 토폴로지에서는 충분하다는 developer 주장과 일치.

- [07:10] **QA의 `mocBuilderConcurrency.test.ts` 데드락 우려 — 실제로는 문제 없이 해소됨을
  직접 확인**: Developer가 우려했던 대로 QA가 원래 짰던 "B가 A 대기 중 끼어드는" 전제의
  테스트는 락 도입 후 타임아웃(교착)이 났을 것이나, QA가 이미 `releaseA()`를 B를
  await하기 전에 호출하도록 재구성해 "B는 A의 락이 풀릴 때까지 시작조차 못 한다"를
  검증하는 회귀 테스트로 전환한 상태였다. 코드를 읽어 확인한 내용:
  `expect(prisma.user.findUnique).toHaveBeenCalledTimes(1)`/`expect(prisma.notebook.findMany)
  .toHaveBeenCalledTimes(1)`로 B가 A의 락이 풀리기 전에는 DB 조회조차 시작 못 함을 mock
  호출 횟수로 직접 증명하고, `releaseA()` 이후 `_MOC/`에 `X.md`만 남았다가(A 단독 완료)
  `callB` 완료 후 `['X.md', 'Y.md']` 둘 다 보존됨을 실제 파일시스템에서 확인하는 구조 —
  타이밍 추정이 아니라 구조적 증거 기반 테스트라 견고함. **QA가 자기 테스트 파일을 직접
  수정하는 것은 `.claude/agents/qa.md`의 editable_files 범위(자신이 작성한 테스트) 안이라
  절차상 문제 없음** — 별도로 재전달할 사항 없음.

- [07:10] **[MEDIUM] ID 검증(`assertSafeIdSegment`) — 적용 지점 grep으로 전수 확인, 누락 없음**
  - `slug.ts:94`에 `/^[A-Za-z0-9_-]+$/` 검증 함수 정의, 위반 시 조용히 자르지 않고 예외를
    던짐(코드 확인).
  - 적용 지점 4곳 grep으로 전수 확인: `noteBuilder.ts:393`(`buildRecordingNoteBasename` →
    recordingId), `noteBuilder.ts:565`(`buildKnowledgeSourceNote` → knowledgeSourceId),
    `mocBuilder.ts:66`(`buildMocContent` 루프 안 → recordingId), `slug.ts:127`
    (`resolveSlugCollisions` 충돌 접미사 → notebookId/collectionId 공용). id가 경로
    세그먼트에 직접 붙는 지점이 이 4곳 외에 더 있는지 `grep -n "recordingId\}\`\|
    knowledgeSourceId\}\`\|notebookId\}\`"` 패턴으로 재탐색했으나 추가 발견 없음 — 산출물6
    (`.base` 매핑)의 `notebookId`는 `'note.notebookId == "..."'`처럼 YAML 문자열식 **값**으로만
    쓰이고 경로 세그먼트가 아니라 이 검증 대상이 아님(정확한 스코프 판단).
  - **호출 순서 확인**: `noteBuilder.ts`의 `cleanupStaleNoteFiles(recording.id, ...)`(733행)는
    `relPath`(461행, `buildRecordingNoteRelPath`가 내부에서 `assertSafeIdSegment`를 이미
    통과시킨 값)가 먼저 계산된 뒤에만 도달 — id가 안전하지 않으면 그 이전에 예외가 던져져
    `cleanupStaleNoteFiles` 자체가 호출되지 않음. "이중 방어가 실제로는 1중"이라던 REV-005
    지적이 구조적으로 해소됨.
  - Developer가 Reviewer의 두 대안(ID 검증 vs `resolveVaultPath`를 렌더러 내부로 이동) 중
    전자를 택한 판단(순수/DB연동 경계 유지)도 타당 — 순수 렌더러가 `VAULT_ROOT`를 몰라도
    되는 현재 레이어 분리가 그대로 유지됨.

- [07:10] **[MEDIUM] `fsUtil.test.ts` — 파일 직접 읽어 확인, 의미 있는 동시성 테스트임**
  - 15개 테스트 전부 `fs.mkdtemp` 격리 디렉터리 위에서 실제 파일시스템으로 실행(mock 없음).
    `writeFileIfChanged`: 신규 생성/동일내용 mtime 불변/변경시 교체/tmp 잔여물 없음/상위
    디렉터리 자동 생성 + **10개 동시 호출이 서로의 tmp 파일과 충돌 없이 전부 완료되고
    최종 내용이 10개 후보 중 하나임**(Reviewer가 REV-005에서 명시적으로 요청한 항목).
    `writeFileIfAbsent`: 신규 생성/기존파일 불변경 + **8개 동시 호출 중 정확히 1개만
    승리**(OS `wx` 플래그의 EEXIST 경쟁을 실제로 실증 — 우연이 아니라 `winners === 1`
    단언으로 검증). `walkMarkdownFiles`/`listDirFiles`도 정상 케이스·방어 케이스 커버.
    이 테스트들은 트리비얼한 스모크 테스트가 아니라 REV-005가 지적한 정확한 지점(동시
    쓰기 시 파일시스템 프리미티브의 실제 동작)을 겨냥하고 있음.

- [07:10] **독립 재실행 (developer/QA 주장을 신뢰하지 않고 직접 커맨드 실행)**:
  `scripts/sync-local.sh` 재실행 후 `~/.node-local/voicevault`에서 `npx tsc --noEmit`
  (에러 0), `npx eslint`(`src/lib/vault` 전체 + `__tests__` + 변경된 5개 라우트 — 경고·
  에러 0, QA가 보고했던 `mocBuilderConcurrency.test.ts`의 `require()` 위반 2건도 현재는
  `jest.requireActual<T>()`로 이미 교체돼 있어 재현되지 않음), `npx jest`(전체 **15
  suites / 184 tests 전부 통과**), `next build`(node-local 경유, 전 라우트 정상 생성 —
  task-005 관련 5개 라우트 포함) 전부 재실행해 developer(183) + QA(184, fsUtil 15 +
  ownerGate 6 + mocBuilderConcurrency 2 반영) 보고와 일치함을 확인. Phase 0~3의 기존
  테스트(117개)도 이번 수정으로 깨지지 않았음(전체 통과에 포함).

- [07:10] **QA가 남긴 "복수 OWNER 동시 시나리오" 정보성 관찰 — 독립 검증 결과 신규 결함
  아님이 맞음**: `withUserLock` 키가 `moc:${userId}`/`base:${userId}`라 서로 다른
  userId의 호출은 병행 진행되고, 스윕 대상 디렉터리(`_MOC/`, `_Collections/`)는 userId로
  파티션되지 않은 공유 디렉터리라는 QA 관찰 자체는 코드로 정확함. 이것이 실제로 v1
  범위 밖인지 직접 확인하려고 `prisma/seed.ts`를 읽었다 — `OWNER_EMAIL` 환경변수 1개로
  단일 OWNER 행을 upsert하는 구조이고(계획서 "인증 & 가입 게이트" 절), 앱 전체에서
  사용자 role을 `'OWNER'`로 변경하는 API 엔드포인트가 존재하는지 `grep -rn "role"
  src/app/api`로 재탐색한 결과 `auth/google/callback/route.ts`의 role 필드는 **로그
  출력(읽기)뿐** — role을 쓰는 코드는 seed 스크립트 1곳뿐임을 확인. 즉 배포당 OWNER가
  구조적으로 항상 1명이라 "서로 다른 userId 둘 다 OWNER" 상황 자체가 현재 코드베이스
  에서는 도달 불가능 — QA·analyst 판단이 코드 사실과 일치함을 재확인. (참고로만 남김:
  Phase 9 멀티테넌시 결제 작업 시 이 전제가 깨지므로, 그 시점에 `_MOC/`/`_Collections/`를
  `u-<userId>/` 서브루트로 분리하는 작업과 함께 락 키 스코프도 재검토 필요 — 이미 analyst
  가 v1 범위 결정 1에서 예고한 확장 경로와 동일 지점이라 신규 이슈로 별도 기록하지 않음.)

- [07:10] **판정**

```json
{
  "reviewId": "REV-005-fix",
  "status": "PASS",
  "issues": [],
  "summary": { "critical": 0, "high": 0, "medium": 0, "low": 2 },
  "carried_forward_low": [
    "심볼릭 링크 이론적 우회(paths.ts:19-26) — 현재 도달 경로 없음, vault에 사용자 쓰기 기능이 생기는 시점에 fs.realpath 재검증 추가 권고(조치 불필요, 조건부 기록)",
    "OWNER-only 가드 3곳의 자동 회귀 테스트 — QA의 ownerGate.test.ts(6 tests)로 이번에 해소됨(더 이상 미해결 아님, 참고로만 유지)"
  ],
  "verification": {
    "tsc_noEmit_errors": 0,
    "eslint_errors": 0,
    "eslint_warnings": 0,
    "jest": "184/184 (15 suites)",
    "build": "success",
    "regression_from_phase0-3": "none (117개 기존 테스트 포함 전체 통과)"
  }
}
```

**요약(한국어)**: REV-005의 HIGH 1건(mocBuilder/baseBuilder 동시성 race condition)은
`userLock.ts`의 `withUserLock`이 "조회→전량쓰기→고아스윕" 시퀀스 전체를 같은 userId
기준으로 실제로 직렬화함을 코드 추적 + 재현 시나리오 재검토 + QA의 회귀 테스트(구조적
증거 기반, 타이밍 추정 아님) 3중으로 확인해 **해소로 판정**한다. MEDIUM 2건(ID
미슬러그화, fsUtil 테스트 부재)도 각각 `assertSafeIdSegment` 전수 적용 확인·
`fsUtil.test.ts` 15개 실질 테스트 확인으로 해소. LOW 2건 중 OWNER 가드 테스트 부재는
QA의 `ownerGate.test.ts`로 해소, 심볼릭 링크 이론적 우회는 원래도 조치 불필요 판정이라
그대로 참고 기록만 유지(신규 조치 불요). 독립 재실행(tsc/eslint/jest/build) 전부
developer·QA 보고와 일치하며 Phase 0~3 기존 테스트에 회귀 없음. QA가 남긴 "복수 OWNER
동시 시나리오" 정보성 관찰도 `prisma/seed.ts`+API 라우트 전수 확인으로 현재 코드베이스
기준 도달 불가능한 시나리오임을 재확인했다(신규 결함 아님, Phase 9 멀티테넌시 시점
재검토 대상으로만 기록).

**최종 판정: PASS (Critical 0 / High 0 / Medium 0 / Low 2-참고성)**. QA는 이 판정으로
task-005를 최종 완료 처리하고 진행할 수 있다. 추가 재순환 불필요.

- [07:15] **참고 — 병행 재검증 세션과의 중복 발견**: 이 섹션을 쓰는 도중 파일에 이미
  "## Reviewer 재검증 (REV-005 수정 대응)"(`reviewId: REV-005-followup`, 아래 참고) 섹션이
  별도로 추가돼 있음을 뒤늦게 확인했다(세션 내 Reviewer 재검증이 병행 진행된 것으로 보임 —
  developer도 동일하게 겹침을 목격했다고 보고). 그쪽 판정도 **PASS(Critical 0/High 0/
  Medium 0/Low 2)**로 이 섹션의 결론과 완전히 일치한다. 다만 그쪽이 제기한 신규 LOW
  1건("`noteBuilder()` 자신의 `cleanupStaleNoteFiles`+`writeFileIfChanged`(같은
  `recordingId`에 대한 원자 노트 쓰기)는 `withUserLock` 대상 밖" — `noteBuilder.ts:733-734`)은
  이 섹션에서 다루지 않았던 지점이라 직접 코드를 재확인했다: 사실이다(`mocBuilder(userId)`
  호출(746행)만 락으로 감싸져 있고, 그 앞의 자기 자신 파일 쓰기는 감싸져 있지 않음). 다만
  원래 REV-005 HIGH의 대상(여러 노트북/컬렉션 파일이 섞이는 크로스 엔티티 스윕)과는 범위가
  다르고, "정확히 같은 recordingId로 analyze가 동시에 두 번 이상 재요청되는" 좁은 조건에서만
  이론상 영향이 있어 **LOW로 동의하며 지금 조치를 요구하지 않는다** — 필요하면 후속 task에서
  `recordingId` 단위 락(`withUserLock('note:'+recordingId, ...)`)을 검토할 것을 권고로만
  남긴다. 두 재검증 판정 모두 PASS로 수렴하므로 task-005 완료 처리에는 영향 없다 —
  Leader가 최종 요약 작성 시 두 섹션이 중복이 아니라 서로 확인·보강 관계임을 참고할 것.

## Developer 수정 기록 (REV-005 대응)

<!-- - [HH:MM] 형식으로 append -->

- [06:35] **[HIGH] 동시성 race condition 수정 — `src/lib/vault/userLock.ts`(신규)**
  - 사용자별 in-memory async 직렬화 큐 `withUserLock(key, fn)` 추가. `mocBuilder(userId)`/
    `baseBuilder(userId)`의 본문을 각각 `mocBuilderUnlocked`/`baseBuilderUnlocked`로 이름을
    바꾸고, 공개 함수는 `withUserLock('moc:'+userId, ...)`/`withUserLock('base:'+userId, ...)`로
    감싸도록 변경. 같은 userId에 대한 "조회→전량쓰기→고아스윕" 시퀀스가 이제 항상
    순차 실행되어, 늦게 끝난 호출이 stale DB 스냅샷 기준으로 다른 호출이 방금 쓴 정상
    파일을 고아로 오판해 삭제하는 경로가 구조적으로 사라진다. 서로 다른 userId는 완전히
    독립적으로 동시 실행된다(불필요한 전역 직렬화 아님).
  - **프로세스 로컬 한계 확인**: `ecosystem.config.js` 확인 결과 `instances: 1`(클러스터
    아님) — 현재 배포 토폴로지에서는 in-memory 락으로 충분함을 확인. 다중 인스턴스로
    스케일아웃 시 파일 락(`proper-lockfile` 등)으로 교체 필요하다는 Reviewer의 장기 과제
    지적을 `userLock.ts` docstring에 그대로 남겨둠.
  - **직접 검증(수정된 코드 위에서, 스크래치패드의 격리된 순수 Node 스크립트로)**: (1) 같은
    key 호출은 제출 순서대로 직렬화됨 (2) 다른 key는 서로 기다리지 않고 병행 실행됨
    (3) 한 호출이 reject해도 다음 대기 호출은 정상 실행됨(한 사용자 오류가 다른 대기
    작업을 영구히 막지 않음) (4) 5개 동시 호출도 제출 순서대로 정확히 순차 실행됨 —
    4가지 전부 통과 확인.
  - QA가 이미 작성해둔 `mocBuilderConcurrency.test.ts`(REV-005 HIGH 재현용, 수정 전
    코드에서 FAIL하는 것이 의도)를 수정 후 코드로 재실행하면 **타임아웃으로 FAIL**한다 —
    이는 회귀가 아니라 정반대다: 그 테스트는 "A가 대기 중일 때 B가 끼어들어 먼저 끝난다"는
    옛 버그의 인터리빙을 전제로 짜여 있는데, 락이 적용되면 B는 A의 락이 풀릴 때까지 시작
    자체를 못 해 테스트 내부에서 교착(`releaseA()`가 B의 await 이후에 호출되도록 짜여
    있어서)이 발생한다. `__tests__/*`는 QA 영역이라 제가 직접 고치지 않고, QA에게
    SendMessage로 상황과 재구성 방향(예: `releaseA()`를 B를 await하기 전에 흘려보내도록
    변경)을 전달했다.

- [06:35] **[MEDIUM] ID 미슬러그화 수정 — `assertSafeIdSegment` 추가(`src/lib/vault/slug.ts`)**
  - `/^[A-Za-z0-9_-]+$/` 패턴 검증 함수를 추가하고, id가 파일 경로 세그먼트로 직접
    쓰이는 3곳 모두에 적용: `noteBuilder.ts`의 `buildRecordingNoteBasename`(recordingId)·
    `buildKnowledgeSourceNote`(knowledgeSourceId), `mocBuilder.ts`의 `buildMocContent`
    (recordingId), `slug.ts`의 `resolveSlugCollisions`(충돌 접미사로 쓰는 `id.slice(0,6)`
    이전 원본 id). 위반 시 조용히 자르지 않고 예외를 던진다 — 순수 렌더러가 향후 다른
    맥락에서 재사용될 때도 이 불변식이 구조적으로 강제된다.
  - Reviewer가 제시한 두 대안(ID 검증 vs `resolveVaultPath`를 경로 계산 헬퍼 내부로 이동)
    중 전자를 선택했다: 후자는 순수 렌더러가 `VAULT_ROOT`/파일시스템 계층을 알아야 하게
    돼(현재 `relPath`만 반환하는 순수/DB연동 분리 설계와 충돌) 테스트 스냅샷의 의미도
    "vault 루트 기준 상대경로"에서 "실제 절대경로"로 바뀌어야 하는 더 큰 리팩터링이
    필요했다. ID 정규식 검증은 기존 순수/DB연동 경계를 그대로 유지하면서 지적된 결함을
    닫는 최소 변경이라 판단.

- [06:35] **[MEDIUM] fsUtil.ts 단위 테스트 추가 — `src/lib/vault/__tests__/fsUtil.test.ts`(신규, 15개 테스트)**
  - `writeFileIfChanged`: 신규 생성, 동일 내용 재쓰기 시 mtime 불변(false 반환), 다른
    내용은 실제 교체, tmp+rename 후 `.tmp` 잔여물 없음, 상위 디렉터리 자동 생성, **10개
    동시 호출이 서로의 tmp 파일과 충돌하지 않고 전부 정상 완료**(Reviewer 권고 항목 그대로).
  - `writeFileIfAbsent`: 신규 생성, 기존 파일 절대 미덮어씀(멱등), 상위 디렉터리 자동
    생성, **8개 동시 호출 중 정확히 1개만 승리**(EEXIST 경쟁 — `wx` 플래그가 OS 레벨에서
    실제로 단일 승자를 보장함을 실증).
  - `walkMarkdownFiles`: `.md`만 재귀 수집, `skipDirNames` 제외, 미존재 디렉터리 방어.
  - `listDirFiles`: 정상 목록, 미존재 디렉터리 방어.
  - DB mock 없이 `fs.mkdtemp` 격리 디렉터리에서 실제 파일시스템 위에 실행(`slug.test.ts`/
    `paths.test.ts`와 동일 원칙). 이 파일을 제가 직접 작성한 것에 대한 역할 경계 판단은
    QA에게 SendMessage로 미리 공유해 중복 작업을 피했다.

- [06:35] **검증 결과(재실행)**: `tsc --noEmit` 에러 0. `eslint src/lib/vault`(제가 작성/수정한
  파일 전체 — QA의 신규 파일 2개는 제외하고 스코프) 경고·에러 0. `npm run build` 통과.
  `jest`(QA의 `mocBuilderConcurrency.test.ts` 제외) **183/183 통과**(기존 162 + 신규
  fsUtil.test.ts 15개 + QA의 `ownerGate.test.ts` 6개). QA의 `mocBuilderConcurrency.test.ts`
  자체 lint에 `require()` 금지 에러 2건 발견(제 스코프 밖이라 수정하지 않고 QA에게
  같이 전달).

- [06:35] **Reviewer 재검증 요청** — 위 수정 사항 전체(HIGH 1건 fix + MEDIUM 2건 fix)를
  SendMessage로 Reviewer에게 전달하고 재검증을 요청함(검증 순환 정책: QA 결함이 아니라
  Reviewer 자체 감사 결과에 대한 수정이므로 Reviewer 재검증부터 다시 순환).

- [06:52] **독립 재검증(별도 Developer 디스패치, 코드 재작성 없이 확인만)** — 이 작업 지시를
  다시 받았을 때 코드가 이미 위 내용대로 수정돼 있는 것을 확인했다(같은 세션 내 병행
  디스패치로 판단). 새로 고치는 대신 처음부터 직접 재검증했다:
  - `userLock.ts`(`Map<string, Promise>` 체이닝, key=`moc:${userId}`/`base:${userId}`)가
    `mocBuilder`/`baseBuilder` 본문 전체(`mocBuilderUnlocked`/`baseBuilderUnlocked`)를
    감싸고 있음을 코드로 직접 확인 — `noteBuilder()`가 끝에서 호출하는 `mocBuilder(userId)`도
    같은 공개 함수를 타므로 별도 조치 없이 락 범위에 포함됨을 확인.
  - `slug.ts`의 `assertSafeIdSegment`(`/^[A-Za-z0-9_-]+$/`)가 `noteBuilder.ts`의
    `buildRecordingNoteBasename`·`buildKnowledgeSourceNote`, `mocBuilder.ts`의
    `buildMocContent`, `slug.ts`의 `resolveSlugCollisions`(충돌 접미사) 전부에 적용돼
    있음을 확인 — recordingId/knowledgeSourceId뿐 아니라 notebookId/collectionId 충돌
    접미사까지 포괄해 MEDIUM 권고보다 넓게 처리됨.
  - `__tests__/fsUtil.test.ts`(15개) 존재 확인.
  - **전체 재실행(sync-local 후 처음부터, 캐시/이전 결과 신뢰하지 않음)**: `npx tsc --noEmit`
    에러 0. `npm run build` 통과(전 라우트 정상 컴파일). `eslint src/lib/vault` 경고·에러
    **0건**(위 06:35 기록이 QA 스코프라 남겨뒀던 `ownerGate.test.ts`의 `require()` 금지
    에러 1건이 재검사 시점엔 이미 QA가 `jest.requireActual`로 고쳐 해소돼 있음을 확인).
    `jest` 전체 **184/184 통과** — QA가 재작성한 `mocBuilderConcurrency.test.ts`(교착 없이
    "B는 A가 끝날 때까지 시작 자체를 못 한다"를 직접 검증하는 회귀 테스트로 전환됨)까지
    포함해 스킵 없이 전부 GREEN.
  - **결론**: Developer 관점에서 추가로 손볼 부분 없음. 06:35 기록이 남긴 QA 대기 항목
    2건(테스트 교착 재구성, lint `require()` 제거)은 이미 QA 쪽에서 해소됨 — Reviewer
    재검증만 남아 있음(이미 요청됨, 중복 요청하지 않음).

## QA 검증 결과

- [세션] Reviewer REV-005(CONDITIONAL_PASS, Critical 0 / High 1 / Medium 2 / Low 2)의
  high_risk_areas 3건 실행 기반 검증 착수. `.claude/agents/qa.md`와 본 task 파일(Analyst
  산출물 1~7, Developer 진행 기록, Reviewer 감사 결과 전문)을 전부 정독 후 진행. 경로
  탈출은 Reviewer 지시대로 재현하지 않음(Strict Mode로 이미 직접 공격 시나리오까지
  검증 완료).

### 1. 재현 검증 (직접 재실행, NFS 루트)

| 명령 | 결과 |
|---|---|
| `npx tsc --noEmit` | **0 에러** |
| `npx eslint .` | **0 에러/0 경고**(QA 신규 파일 2개의 `require()` 금지 위반 2건을 `jest.requireActual<T>()`로 교체해 해소) |
| `node ./node_modules/jest/bin/jest.js`(전체) | **184/184(15 suites) 통과** |
| `npm run build`(node-local 경유) | **성공**, task-005 관련 라우트(analyze/notebooks/collections 등) 포함 전체 정상 생성 |
| `node ./node_modules/.bin/prisma validate` | **valid** |

### 2. [HIGH] 동시성 race condition — 재현 시도 → 수정 확인으로 전환

QA가 `src/lib/vault/__tests__/mocBuilderConcurrency.test.ts`를 작성해 Reviewer가 서술한
시나리오(노트북 X 존재 중 호출 A가 DB 조회 시작 → 그 사이 노트북 Y 생성, 호출 B가 A보다
먼저 완료 → A가 stale 스냅샷으로 뒤늦게 스윕하며 B가 쓴 Y.md를 고아로 오판해 삭제)를
`@/lib/db`만 mock하고(`resolveVaultPath`는 격리된 임시 디렉터리로 리다이렉트) 나머지는
전부 실제 `writeFileIfChanged`/`listDirFiles`/`resolveSlugCollisions`/`buildMocContent`
구현으로 결정론적 재현했다. **수정 전 코드에서 이 테스트를 최초 실행한 결과 실제로
FAIL — Y.md가 삭제됨을 실측으로 확인, 즉 REV-005 [HIGH]는 실제 재현 가능한 결함이었다.**

검증 도중 Developer가 Reviewer REV-005 [HIGH]·[MEDIUM] 2건에 대한 수정을 QA 검증과
병행해 완료했고(`src/lib/vault/userLock.ts`의 `withUserLock` 추가), QA의 재현 테스트가
새 락과 충돌해 타임아웃되는 상황을 SendMessage로 공유받았다. QA가 직접 수정을 하지
않으므로(qa.md 금지사항) 코드가 아니라 **QA 자신의 테스트를 재구성**했다 — 원래
"A가 대기 중일 때 B가 끼어들어 먼저 끝난다"는 옛 인터리빙을 전제로 짠 테스트를,
"B는 A의 락이 풀릴 때까지 시작조차 못 하고, 그 결과 두 파일 모두 보존된다"를 검증하는
회귀 테스트로 전환(`releaseA()`를 B를 await하기 전에 흘려보내도록 재구성 — Developer가
제안한 방향 그대로).

**수정된 코드 위에서 재실행 결과(현재 `mocBuilderConcurrency.test.ts`, 2 tests 전부
PASS)**:
- 호출 B는 호출 A가 락을 쥐고 있는 동안 `prisma.user.findUnique`조차 호출되지 않음을
  mock 호출 횟수로 직접 확인(`toHaveBeenCalledTimes(1)` — B가 대기 중이라는 구조적 증거,
  타이밍 추정이 아님).
- A가 완료된 뒤에야 B가 실행되고, 최종 `_MOC/` 디렉터리에 `X.md`/`Y.md` 둘 다 보존됨을
  실제 파일시스템에서 확인(수정 전이었다면 Y.md가 사라졌을 지점).
- Developer 코드 3곳(`mocBuilder.ts:86-88`의 `withUserLock('moc:'+userId, ...)`,
  `baseBuilder.ts:131`의 `withUserLock('base:'+userId, ...)`, `userLock.ts`의
  프라미스 체이닝 큐 구현 — key별 직렬화·실패해도 다음 대기 차단 안 함·메모리 정리)를
  QA가 직접 읽어 Developer 서술과 일치함을 재확인.

**정보성 관찰(별도 결함 아님, 코드에 assertion으로 남기지 않고 주석으로만 기록)**: 락
key가 `moc:${userId}`/`base:${userId}`라서 같은 userId 동시 호출 race는 해소됐지만,
실제 파일 스윕 대상(`_MOC/`, `_Collections/`)은 userId로 구분되지 않는 단일 공유
디렉터리다. 만약 서로 다른 두 OWNER 사용자가 동시에 각자의 mocBuilder를 트리거하면
락은 서로 기다리지 않고 병행 진행되고, 각자 자기 자신의 expectedFiles만 알기 때문에
상대방의 파일을 고아로 오판해 지울 수 있는 이론적 여지가 남는다. 다만 analyst
산출물("OWNER 데이터만 vault 동기화" 전제, v1 범위 결정 1 — "단일 vault ↔ 사실상 단일
OWNER" 전제, 멀티테넌시 확장 시 `u-<userId>/` 서브루트로 갈 것을 이미 명시)이 애초에
복수 OWNER 동시 존재를 v1 범위로 다루지 않고, Reviewer REV-005 어디에도 이 시나리오가
언급되지 않아 신규 결함으로 보고하지 않는다 — 향후 멀티테넌시 작업 시 참고하도록
기록만 남긴다.

### 3. OWNER/MEMBER 분리 — 실행 검증

`src/lib/vault/__tests__/ownerGate.test.ts` 신규 작성(6 tests, 전부 PASS). `@/lib/db`를
mock하고 `node:fs/promises`의 `writeFile`/`mkdir`/`rename`을 spy해 MEMBER 계정일 때
실제 파일시스템 쓰기 호출이 **0회**임을 직접 확인(코드 읽기가 아니라 실행 증거):
- `noteBuilder(recordingId)` — `recording.user.role === 'MEMBER'`인 recording으로
  호출 시 `prisma.recording.findUnique` 1회만 호출되고 `fs.writeFile`/`mkdir`/`rename`
  전부 0회, 임시 디렉터리에 파일이 하나도 생기지 않음을 `fs.readdir` 결과로 재확인.
- `mocBuilder(userId)` — MEMBER 사용자면 `prisma.notebook.findMany` 자체가 호출되지
  않고(role 체크가 그 이전에 즉시 반환) fs 쓰기 0회.
- `baseBuilder(userId)` — 동일 패턴, `prisma.smartCollection.findMany` 0회.
- recording이 존재하지 않는 경우(`findUnique` → null), user가 존재하지 않는 경우도
  각각 no-op임을 확인.
- **대조군**: OWNER 사용자에서는 `prisma.notebook.findMany`가 정확한 인자로 실제
  호출됨을 확인 — 위 no-op들이 "항상 no-op"인 별개의 버그가 아니라 role 분기가 실제
  스위치로 작동하고 있음을 증명.

### 4. `.base` 파일 실 Obsidian 검증 — 환경 제약으로 라이브 검증 불가(사용자 액션 필요)

이 개발 환경에 Obsidian 클라이언트가 설치돼 있지 않음을 확인(`which`/`command -v`/
`/opt` 하위 검색 전부 결과 없음). Developer·Reviewer가 이미 동일하게 명시한 한계와
일치 — 새로운 발견 아님. `or:` 중첩·`date()`·`.contains()` 문법의 실제 필터링 동작은
사용자가 실제 Obsidian에서 `_Collections/*.base` 파일을 열어 1회 확인해야 하며, 안
되면 `baseBuilder.ts`의 해당 절을 생략하고 `#` 주석 폴백으로 전환하는 것이 이미 합의된
대응이다(analyst 산출물6·Developer 남은 이슈 항목 그대로 — QA가 추가로 정할 사항 없음).
**사용자 액션 필요 항목으로 재확인·유지.**

### 도메인 체크리스트 (task-005 관련 항목만)

- ✅ `.base`/`_MOC` 동시 생성·연속 Analysis DONE 시 파일 유실 여부 — 수정 전 재현 →
  수정 후 회귀 테스트로 전환, PASS
- ✅ MEMBER 계정 vault 무흔적 — noteBuilder/mocBuilder/baseBuilder 3곳 전부 fs 쓰기
  0회 실행 검증
- ⏸️ `.base` 실 Obsidian 필터링 — 환경 제약으로 라이브 검증 불가(사용자 액션 필요,
  기존에 이미 합의된 한계)
- ➖ 경로 탈출 — Reviewer 지시대로 재검증 생략(Strict Mode로 이미 검증 완료)

### 결론

```json
{ "taskId": "task-005", "status": "DONE", "deliverables": ["src/lib/vault/__tests__/mocBuilderConcurrency.test.ts", "src/lib/vault/__tests__/ownerGate.test.ts"], "blockers": [".base 실 Obsidian 라이브 검증은 이 환경에서 불가 — 사용자 액션 필요(기존 한계, 신규 아님)"], "risk_level": "LOW" }
```

✅ 검증 통과
실행 결과: tsc 0 에러 / eslint 0 문제 / jest 184/184(15 suites) 통과 / build 성공 /
prisma validate valid / REV-005 [HIGH] 동시성 결함 수정 전 재현(Y.md 삭제 실측) → 수정
후 회귀 테스트로 전환해 재현 안 됨(직렬화 실측 확인) / MEMBER 계정 vault 무흔적 실행
검증(fs 쓰기 0회) / `.base` Obsidian 라이브 검증만 환경 제약으로 불가
도메인 체크리스트: 위 표 참고
발견된 결함: 0건(REV-005 HIGH·MEDIUM 2건은 Developer가 이미 수정, QA가 수정된 코드
위에서 재검증해 PASS 확인 — 신규 결함 없음). 참고용 정보성 관찰 1건(복수 OWNER 동시
시나리오, v1 범위 밖)만 위 §2에 기록.

**Leader에게**: 검증 순환 정책상("QA 결함이 아니라 Reviewer 자체 감사 결과에 대한
수정이므로 Reviewer 재검증부터 다시 순환") HIGH 1건 수정에 대한 최종 게이트는
Reviewer의 재감사(REV-005 재판정)이다. Developer가 이미 Reviewer에게 재검증을
요청해뒀다(위 Developer 진행 기록 06:35). QA는 수정된 코드가 실제로 동작함을 독립
재현·실행으로 확인해 이 보고를 남기지만, task-005의 공식 완료 선언은 Reviewer의
재판정 이후로 남겨두는 것을 권고한다.

## Reviewer 재검증 (REV-005 수정 대응)

- [07:00] **독립 재검증 방식**: developer 보고를 그대로 신뢰하지 않고, 변경된 코드(`userLock.ts` 신규, `slug.ts`/`noteBuilder.ts`/`mocBuilder.ts`/`baseBuilder.ts` 수정)를 전부 직접 읽고, 테스트도 직접 재실행했다.

- [07:00] **[HIGH] 동시성 fix — 코드 로직 + 실행 양쪽으로 검증, 정상 종료**
  - `src/lib/vault/userLock.ts`의 `withUserLock` 프라미스 체이닝을 직접 추적: `queues.set(key, tail)`이 `fn` 실행 전에 **동기적으로** 이루어지므로, 같은 tick 안에서 연달아 두 번 호출돼도 두 번째 호출이 첫 번째 호출의 tail을 정확히 관측함(레이스 없음) — 제출 순서 보존 로직이 코드 구조상 타당함을 확인. 실패한 호출도 `tail = result.catch(()=>undefined)`로 다음 대기자를 막지 않으면서, 원 호출자에게는 wrapped 안 된 `result`를 그대로 반환해 에러 전파는 유지됨을 확인.
  - `mocBuilder.ts`/`baseBuilder.ts`: 실제 로직 본문이 `mocBuilderUnlocked`/`baseBuilderUnlocked`(비-export 내부 함수)로 옮겨지고, export되는 `mocBuilder`/`baseBuilder`만 `withUserLock('moc:'+userId, ...)`/`withUserLock('base:'+userId, ...)`로 감싸는 구조를 확인 — 내부 함수가 export되지 않아 락을 우회할 경로가 없음.
  - **QA의 회귀 테스트를 직접 실행**: `mocBuilderConcurrency.test.ts`를 단독 실행한 결과 **정상 PASS**(developer가 보고한 "타임아웃 FAIL"과 다름 — 파일 상단 docstring 확인 결과 QA가 developer의 재구성 제안을 받아 이미 테스트를 수정해뒀고, 그 결과가 지금 반영된 상태였음). A가 아직 `aGate`에 막혀 있는 동안 B가 `user.findUnique`/`notebook.findMany`를 한 번도 호출하지 못했음을 mock 호출 횟수로 직접 검증하는 결정론적 테스트이고, 최종적으로 `_MOC/`에 `X.md`+`Y.md` 둘 다 보존됨을 실증함 — 원래 재현했던 버그가 실제로 해소됐다.
  - **신규 발견(LOW, 참고용, 블로킹 아님)**: 이번 fix는 `mocBuilder`/`baseBuilder`(여러 노트북/컬렉션이 뒤섞이는 넓은 race)만 락으로 감쌌다. `noteBuilder()` 자신의 `cleanupStaleNoteFiles`+`writeFileIfChanged`(동일 `recordingId`에 대한 원자 노트 쓰기)는 별도 락이 없다 — 다만 이건 원래 HIGH 이슈의 대상이 아니었고(그 이슈는 "서로 다른 노트북/컬렉션 파일이 서로를 고아로 오판"하는 크로스-엔티티 스윕 문제), 이쪽은 "정확히 같은 recordingId에 대한 두 analyze 요청이 동시에 들어올 때"로 범위가 훨씬 좁고 재현 빈도도 낮다(중복 제출 방지 UX가 있다면 사실상 도달 불가). 지금 당장 조치를 요구하지 않고 기록만 남긴다.

- [07:00] **[MEDIUM] ID 미슬러그화 fix — 4개 지점 전부 확인**
  - `assertSafeIdSegment`(`slug.ts:94-99`, `/^[A-Za-z0-9_-]+$/` 위반 시 예외)가 `noteBuilder.ts:393`(`buildRecordingNoteBasename`), `noteBuilder.ts:565`(`buildKnowledgeSourceNote`), `mocBuilder.ts:66`(`buildMocContent`), `slug.ts:127`(`resolveSlugCollisions`의 충돌 접미사) 4곳 모두에 적용됐음을 grep+직접 읽기로 확인 — 지적한 지점 전부 커버.
  - 대안 선택(순수/DB연동 경계 유지 vs `resolveVaultPath` 이동) 근거도 타당함 — 후자를 택했다면 순수 렌더러 스냅샷 테스트의 의미 자체가 바뀌는 더 큰 리팩터링이 필요했을 것.

- [07:00] **[MEDIUM] fsUtil.ts 테스트 fix — 권고 항목 전부 커버, 직접 실행 확인**
  - `fsUtil.test.ts`(15개)를 직접 읽어 권고했던 4가지(동일 내용 재쓰기 시 mtime 불변, 변경 시 교체, `writeFileIfAbsent` EEXIST 무시, 동시 쓰기 충돌 여부)가 전부 테스트로 구현됐음을 확인. 특히 10개 동시 `writeFileIfChanged` 호출과 8개 동시 `writeFileIfAbsent` 호출(정확히 1개만 승리) 테스트는 애초 권고보다 더 엄격하게 구현됨.

- [07:00] **전체 재실행 결과(독립 실행)**: `tsc --noEmit` 에러 0, `eslint src/lib/vault`+5개 라우트 경고·에러 0(developer가 언급한 QA 테스트 파일의 `require()` lint 에러 2건도 지금 시점엔 0건 — QA가 이미 해소), `jest` 전체 **184/184 통과**(기존 162 + fsUtil 15 + ownerGate 6 + mocBuilderConcurrency 1). `ownerGate.test.ts`도 직접 읽어 `noteBuilder`/`mocBuilder`/`baseBuilder` 3개 진입점 모두에서 MEMBER role일 때 `fs.writeFile`/`mkdir`/`rename`이 0회 호출됨을 spy로 검증하고 OWNER 대조군까지 두었음을 확인 — 기존 [LOW] "OWNER 가드 자동 회귀 테스트 없음" 이슈도 QA 작업으로 부수적으로 해소됨.

- [07:00] **갱신된 판정**

```json
{
  "reviewId": "REV-005-followup",
  "status": "PASS",
  "issues": [
    {
      "issue": "resolveVaultPath는 어휘적 경로 계산만 하고 심볼릭 링크를 확인하지 않음(이론상 우회 가능, 현재 도달 경로 없음) — 최초 감사에서 이미 기록, 재확인만 함",
      "severity": "LOW",
      "component": "src/lib/vault/paths.ts:19-26",
      "risk": "향후 vault 디렉터리에 사용자 쓰기 권한이 추가되기 전까지는 위험 없음",
      "evidence": "REV-005 최초 리포트와 동일 — 변경 없음",
      "recommendation": "당장 조치 불필요(기존 권고 유지)"
    },
    {
      "issue": "noteBuilder() 자신의 파일 쓰기(같은 recordingId에 대한 원자 노트)는 userLock 대상이 아님",
      "severity": "LOW",
      "component": "src/lib/vault/noteBuilder.ts (cleanupStaleNoteFiles + writeFileIfChanged 호출부)",
      "risk": "정확히 같은 recordingId로 analyze가 동시에 두 번 이상 호출되는 극히 좁은 경우에만 이론상 영향 — 원래 HIGH 이슈(여러 노트북/컬렉션 간 크로스 스윕)와는 다른, 훨씬 좁은 범위",
      "evidence": "userLock.ts 적용 범위는 mocBuilder/baseBuilder 뿐, noteBuilder 자체 파일쓰기는 미포함(코드 확인)",
      "recommendation": "당장 조치 불필요 — 필요시 후속 task에서 recordingId 단위 락 검토"
    }
  ],
  "summary": { "critical": 0, "high": 0, "medium": 0, "low": 2 },
  "high_risk_areas": []
}
```

**요약(한국어)**: REV-005의 HIGH 1건·MEDIUM 2건 전부 코드 읽기+테스트 직접 재실행으로 수정 완료를 확인했다. 특히 동시성 fix는 developer의 자체 서술("QA 테스트가 타임아웃 FAIL한다")을 그대로 믿지 않고 직접 실행해, 이미 QA가 재구성해 통과 상태임을 확인했다 — 자체 보고와 실제 최신 상태 사이의 간극을 재검증으로 잡아낸 사례. 남은 것은 LOW 2건(둘 다 정보성 기록, 조치 불필요)뿐이라 **PASS**로 판정을 상향한다. QA는 이미 병행 진행 중이며 추가 재순환 불필요.

## 최종 요약 (Leader 작성, 전 역할 완료 후)

**Phase 4(Obsidian Vault 동기화) 완료.** Analyst → Developer → Reviewer(1차 CONDITIONAL_PASS→수정→재검증 PASS) → QA(Pass) 순환 전부 통과 — 이 프로젝트에서 처음으로 **Reviewer 재순환**이 실제로 발생한 사례. 누적 테스트 **184개 전부 통과**.

- Analyst가 멀티유저 앱이 단일 Obsidian vault를 쓴다는 구조적 긴장을 "OWNER 데이터만 동기화"로 해소하고, 프론트매터/본문/위키링크/파일명/MOC/.base 문법까지 바이트 단위로 확정.
- Developer가 이를 구현하면서 이 프로젝트 최초로 **실제 파일시스템 쓰기**를 도입 — 경로 탈출 방어를 스스로 2중으로 설계.
- Reviewer가 "경로 탈출은 실제로 견고하다"고 확인하면서도, 더 심각한 문제(MOC/.base "조회→쓰기→고아스윕" 시퀀스의 동시성 race condition — 늦게 끝난 요청이 방금 다른 요청이 쓴 정상 파일을 삭제할 수 있는 실제 데이터 손실 버그)를 찾아 CONDITIONAL_PASS. Developer가 `userLock.ts`(사용자별 직렬화 큐)로 즉시 수정.
- QA가 병행해서 수정 전 버그를 실제로 재현하는 회귀 테스트를 먼저 작성한 뒤, 수정 후 통과로 전환하는 방식으로 "진짜 고쳐졌는지"를 실행으로 증명.
- Reviewer 재검증에서 "developer의 자체 보고(QA 테스트가 타임아웃 FAIL한다)를 그대로 믿지 않고 직접 실행해, 이미 QA가 재구성해 통과 상태임을 확인"한 점이 특히 이 팀의 검증 문화를 잘 보여줌 — 자기 보고와 실제 최신 상태 사이 간극을 재검증으로 잡아냄.

**남겨진 이슈(신규, 블로킹 아님)**
1. **[LOW]** `resolveVaultPath`가 심볼릭 링크를 확인하지 않음(이론상 우회, 현재 도달 경로 없음) — vault 디렉터리에 사용자 쓰기 권한이 생기기 전까진 무해.
2. **[LOW]** `noteBuilder()` 자신의 파일 쓰기는 `userLock` 대상이 아님(동일 recordingId로 극히 좁게 동시 analyze 호출될 때만 이론상 영향) — 필요시 후속 task에서 recordingId 단위 락 검토.
3. `.base` 문법은 실제 Obsidian 클라이언트로 검증 못 함(이 환경엔 Obsidian이 없음) — 사용자가 직접 vault를 열어 한 번 확인 필요.

**다음 작업**: Phase 5(외부 지식 주입 — KnowledgeSource)로 이어서 진행.
