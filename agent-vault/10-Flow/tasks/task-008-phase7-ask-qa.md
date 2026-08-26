---
task_id: task-008
title: "Phase 7 — Ask Q&A (docs.voicevault Qdrant 컬렉션, 출처 인용)"
status: done
roles_involved: [leader, developer, reviewer, qa]
related_tasks: [task-003-phase2-templates, task-006-phase5-knowledge-source, task-007-phase6-knowledge-api]
tags:
  - type/task
  - domain/ask-qa
  - domain/rag
aliases:
  - phase7
  - askqa
created: 2026-08-26
updated: 2026-08-26
---

## 목표 (Leader 작성)

승인된 설계 계획(`/home/brownjeon/.claude/plans/abundant-exploring-eich.md`, v5)의 Phase 7을 구현한다. [[task-007-phase6-knowledge-api]](Phase 6)까지 완료돼 있다.

Phase 7 범위: 계획서 "Ask Q&A" 절 그대로 — `docs.voicevault` Qdrant 컬렉션(bge-m3 임베딩), Analysis/KnowledgeSource 확정 시 슬라이딩 윈도우 청크로 upsert, `/v1/kb/docs.voicevault/search` **직접 호출**(`/v1/chat`의 `kb_collections` 자동주입은 Phase 6까지 일관되게 지켜온 원칙대로 미사용 — scope 우회 인프라 허점), 검색 결과를 출처 포함 프롬프트로 구성해 `llmClient.ts`로 답변 생성, `QaMessage.citations`에 저장(Recording과 KnowledgeSource 출처 구분 표기).

**이 Phase도 도메인 설계보다 통합 구현이 핵심이라 analyst 단계 없이 Leader → Developer → Reviewer → QA로 진행한다.**

**환경 제약**: `AI_API_KEY`(home-m4-api)가 미설정이고 DB 인증 플러그인 문제도 여전 — 실제 Qdrant upsert/검색/LLM 응답은 검증 불가. 코드 구현 + mock 기반 단위 검증(프롬프트 조립, 청크 분할, 인용 파싱 로직)까지가 이번 범위.

## Developer 담당

- `src/lib/ai/kbClient.ts`(신규): home-m4-api `/v1/kb/docs.voicevault/{upsert,search}` 클라이언트. `HOME-SERVER_CONFIG/docs/ai-api-integration.md` §4-3 API 계약(요청/응답 스키마, 결정적 point ID를 위한 `recordingId+chunkIndex` 해시 — home-m4-api의 `make_point_id`와 동일 원리)을 반드시 확인해서 구현.
- 청크 생성: Recording은 `TranscriptSegment`를, KnowledgeSource는 `content`를 슬라이딩 윈도우(30~60초 분량 또는 문장 5~8개 단위)로 묶어 텍스트+metadata(`recordingId`/`knowledgeSourceId`, `recordingTitle`, `notebookId`, `startSec`/`endSec`, `speakerNames`, `recordedAt`) 생성.
- upsert 트리거: `Analysis` 완료 시(Phase 2의 analyze route, 이미 noteBuilder도 이 시점에 붙어있음) + `KnowledgeSource` 생성/수정 시(Phase 5) 비동기로 upsert. **OWNER 데이터만**(Phase 4/6에서 이미 확립한 원칙 — Ask Q&A로 MEMBER 개인정보가 검색되면 안 됨) — MEMBER는 no-op.
- `src/app/api/ask/**`: `QaThread`/`QaMessage` CRUD. `POST /api/ask/[threadId]/messages`(또는 유사): scope(ALL/NOTEBOOK/RECORDING)에 따라 필터 구성 → kb search → "[출처1: 제목 MM:SS~MM:SS]" 형태로 컨텍스트 재구성 → `llmClient.ts`로 생성(system 프롬프트: "발췌 근거로만 답하고 [출처N] 인용 표기") → 응답+citations 저장.
- UI: `src/app/(main)/ask/**` — 채팅 UI, 인용 chip 클릭 시 해당 recording의 타임스탬프로 이동(또는 knowledge-source로 이동).
- **장애 격리**: home-m4-api 장애 시 Ask Q&A만 저하(출처 없음 폴백 응답), 나머지 기능은 정상 — 계획서 원칙 그대로 구현.
- **단위 테스트**: 청크 분할 로직, point ID 결정적 해시, 프롬프트 조립(출처 블록 생성), citations 파싱을 mock 기반으로 검증.

## 완료 기준
- `npx tsc --noEmit`, `npm run build` 통과
- 청크 분할·프롬프트 조립·point ID 해시 단위 테스트 통과
- 신규 API 라우트 전부 `auth()`+userId 스코프, **OWNER 데이터만 KB에 upsert되는지**(Phase 4/6과 동일한 검증 포인트) 확인
- `/v1/chat`의 `kb_collections` 자동주입을 쓰지 않고 `/v1/kb/{coll}/search` 직접 호출만 쓰는지 확인(계획서 원칙, Reviewer 필수 확인 항목)
- Reviewer PASS(Critical 0 + High ≤1) → QA Pass

## Developer 진행 기록

<!-- - [HH:MM] 형식으로 append -->

- [11:48] **구현 완료.** 시작 전 `.claude/agents/developer.md`, 이 task 파일 전체,
  `HOME-SERVER_CONFIG/docs/ai-api-integration.md` §4-3, `prisma/schema.prisma`
  (QaThread/QaMessage/TranscriptSegment/KnowledgeSource 실제 필드명), `noteBuilder.ts`
  (OWNER-only 게이트 패턴), `llmClient.ts`(home-m4-api 클라이언트 패턴), `knowledge/search/
  route.ts`(kb_collections 우회 회피 원칙)를 전부 정독했다. `app/routes/kb.py`/`app/kb.py`
  (home-m4-api 실제 소스)도 함께 확인해 upsert/search 요청·응답 스키마와 `make_point_id()`
  구현을 직접 대조했다(문서 §4-3만으로는 필드명이 정확히 안 나와 있어 소스 확인이 필수였음).

  **신규 파일**
  - `src/lib/ai/kbClient.ts` — home-m4-api `/v1/kb/{coll}/{upsert,search,items/{id}}` 클라이언트.
    `ASK_KB_COLLECTION='docs.voicevault'` 고정, `makeKbPointId(sourceType, sourceId, chunkIndex)`
    로 결정적 point ID(`sha256(seed)` 앞 32hex → UUID 재배치, home-m4-api `make_point_id`와
    같은 원리이나 해시 입력을 텍스트가 아니라 "소스+청크 순번"으로 바꿔 재분석 시 같은
    슬롯을 덮어쓰게 함).
  - `src/lib/ai/kbChunk.ts` — 순수 청크 생성 함수(`chunkRecordingSegments`/
    `chunkKnowledgeContent`, DB/네트워크 없음). Recording은 TranscriptSegment를 duration
    60초 또는 세그먼트 8개 상한(먼저 도달하는 쪽)에서 닫는 비중첩 슬라이딩 윈도우,
    KnowledgeSource는 문장 6개 고정 윈도우. **설계 변경 기록**: 처음엔 "30초/5개 이상이면
    닫되 60초/8개서 강제로 닫는다"는 이중(하한+상한) 기준으로 짰으나, 단위 테스트 작성
    중 하한이 상한보다 항상 먼저 만족돼(30<60, 5<8) 상한 분기가 죽은 코드가 되고 모든
    청크가 하한 근처의 아주 작은 크기로만 생성되는 결함을 발견해 상한 기준 단일 조건으로
    단순화했다(파일 상단 주석에 근거 기록). analyst 단계가 없는 Phase라 정확한 임계값은
    developer 재량으로 결정했다.
  - `src/lib/ai/askPrompt.ts` — KB search hits → `AskSource` 변환(`hitsToSources`), 출처
    블록 조립(`buildSourceContext`, "[출처N: 제목 MM:SS~MM:SS]"/"[출처N: 제목]" 형식),
    `ASK_SYSTEM_PROMPT`+`buildAskMessages`(system+history+user 조립), 답변에서 `[출처N]`
    파싱(`parseCitedIndices`)+citations 역참조(`buildCitations`). 전부 순수 함수.
  - `src/lib/ai/kbSync.ts` — DB 연동 래퍼(`syncRecordingToKb`/`syncKnowledgeSourceToKb`/
    `deleteKnowledgeSourceFromKb`). `noteBuilder.ts`와 동일하게 OWNER 소유가 아니면 no-op.
    청크 수가 줄어들 때(KnowledgeSource PATCH로 content가 짧아지는 경우 등) 이전 point가
    KB에 고아로 남는 문제를, 새 청크 수 이후 20개 인덱스까지 best-effort 삭제로 정리한다
    (`cleanupOrphanChunks`, 404는 항상 무시).
  - `src/app/api/ask/_lib/scope.ts` — Ask 검색 범위(ALL/NOTEBOOK/RECORDING) 파싱+소유권
    재검증+KB search `filter` 변환.
  - `src/app/api/ask/threads/route.ts`(GET 목록/POST 생성), `.../[threadId]/route.ts`
    (GET 상세+메시지/DELETE), `.../[threadId]/messages/route.ts`(POST — 핵심 라우트:
    scope 필터→kbSearch→출처 조립→llmClient 생성→citations 파싱·저장).
  - `src/app/(main)/ask/page.tsx`(스레드 목록+새 대화), `.../ask/[threadId]/page.tsx`+
    `AskThread.client.tsx`(채팅 UI, 인용 chip).

  **기존 파일 수정**
  - `src/app/api/recordings/[id]/analyze/route.ts` — Analysis DONE 확정 직후
    `syncRecordingToKb(recording.id)` fire-and-forget 추가(noteBuilder 호출 바로 다음 줄).
  - `src/app/api/knowledge-sources/route.ts`(POST) — 생성 직후 `syncKnowledgeSourceToKb`
    fire-and-forget 추가.
  - `src/app/api/knowledge-sources/[id]/route.ts` — PATCH에 `syncKnowledgeSourceToKb`,
    DELETE에 `deleteKnowledgeSourceFromKb` fire-and-forget 추가.
  - `src/components/recording/TranscriptViewer.tsx` — 세그먼트 div에
    `id="t-<floor(startSec)>"` + `scroll-mt-4` 추가(Ask 인용 chip이 `#t-<startSec>` 해시로
    정확한 세그먼트까지 스크롤 이동하도록).

  **task 지시에 없던 developer 판단 사항(reviewer 확인 요청)**
  1. **Ask Q&A를 OWNER 전용 기능으로 전체 게이트했다**(`/api/ask/**` 5개 핸들러 전부
     `session.user.role !== 'OWNER'` → 403). `docs.voicevault` 컬렉션은 사용자별로
     파티셔닝돼 있지 않고 OWNER 소유 데이터만 담기므로, MEMBER가 Ask를 쓸 수 있게 두면
     scope 필터로 못 막는 반대 방향 프라이버시 문제(OWNER의 개인 녹음·지식이 MEMBER에게
     노출)가 생긴다고 판단했다. `noteBuilder`/`knowledgeNoteBuilder`가 이미 확립한
     "vault는 OWNER 전용" 원칙과 대칭인 결정이라 새로운 설계라기보다 기존 원칙의 적용으로
     봤으나, task 파일에 명시되지 않았던 결정이라 Reviewer가 별도로 확인해주길 요청한다.
  2. KnowledgeSource 상세 페이지가 아직 없어(Phase 5/6 범위, `/knowledge` 목록만 존재)
     KNOWLEDGE 인용 chip은 `/knowledge` 목록으로 연결했다(RECORDING은 `/recordings/{id}
     #t-{startSec}`로 정확한 타임스탬프 이동).
  3. `QaMessage.citations` 스키마 주석의 최소 계약은 `{sourceType, sourceId, title,
     snippet}`이지만, RECORDING 출처에는 `startSec`/`endSec`을 선택 필드로 추가해 UI가
     타임스탬프로 이동할 수 있게 했다(Json 컬럼이라 확장해도 최소 계약을 깨지 않음).
  4. 멀티턴 맥락은 직전 3턴(메시지 6개)까지만 포함한다. 이전 턴의 `[출처N]` 표기가 이번
     턴 번호와 겹칠 수 있는 한계를 인지하고 있으나, 대화 연속성의 이득이 더 크다고 판단.
  5. KB 컬렉션(`docs.voicevault`) 자체 생성은 `POST /v1/kb/collections`가 X-Admin-Token
     전용이라 애플리케이션 코드가 할 수 없다 — 운영자가 사전에 1회 생성해둬야 한다
     (model: bge-m3). `AI_API_KEY`가 아직 미설정이라(task 파일 "환경 제약") 이번 Phase는
     실제 upsert/search를 라이브 검증하지 못했다.

  **검증 결과**
  - `npx tsc --noEmit`(node-local): 오류 0건.
  - `node_modules/eslint`(전체 프로젝트, node-local): 오류/경고 0건.
  - `npm run build`(node-local 경유): 성공. `/api/ask/threads`, `/api/ask/threads/
    [threadId]`, `/api/ask/threads/[threadId]/messages`, `/ask`, `/ask/[threadId]`
    라우트 전부 정상 등록 확인.
  - `jest`: 신규 3개 스위트(`kbChunk.test.ts` 20건, `kbClient.test.ts` 6건,
    `askPrompt.test.ts` 19건 — 청크 분할 경계값/point ID 결정성·충돌 없음/출처 라벨
    형식·[출처N] 파싱) 전부 통과. 전체 스위트 29개 317 테스트(1 skip) — 기존 277개
    회귀 없음(신규 39건 추가로 316 pass + 1 skip = 317 정확히 일치).
  - `kb_collections` 자동주입 미사용, `/v1/kb/{coll}/search` 직접 호출만 사용 확인
    (`grep kb_collections` — 주석에만 등장, 코드 경로 없음). `AI_API_BASE` 참조가
    `kbClient.ts`/`llmClient.ts` 2곳으로만 좁혀져 있음도 확인.

  **남은 이슈(Reviewer/QA 참고)**
  - 위 "developer 판단 사항" 5건, 특히 1번(OWNER 전용 게이트)은 사양 외 결정이라 Reviewer
    의도 검증이 필요하다고 판단.
  - `AI_API_KEY` 미설정으로 실제 Qdrant upsert/검색/LLM 응답 흐름은 라이브 검증 못함(mock
    기반 단위 테스트까지가 이번 범위 — task 파일 "환경 제약" 그대로).
  - Recording 삭제 API 자체가 아직 이 프로젝트에 없어(GET만 존재) KB 고아 청크 정리 대상이
    아니다 — 향후 Recording 삭제 기능이 추가되면 `kbSync.ts`에 대응 함수를 추가해야 한다.

- [12:35] **REV-008 대응 — HIGH 1건 수정 + MEDIUM 1건 수정.** Reviewer가 SendMessage로
  통보한 두 이슈를 모두 처리했다(판정 자체는 이미 PASS였으나 HIGH는 "삭제가 실제
  삭제인가"라는 데이터 신뢰 문제라 즉시 수정, MEDIUM은 수정 비용이 낮아 백로그로 남기지
  않고 함께 처리).

  **[HIGH] orphan 청크 정리가 고정 lookahead=20이라 대용량 문서에서 무력화되는 문제**
  - 근본 원인 제거: 정확한 이전 청크 수를 몰라 어림값(20)을 쓰던 구조를, 호출측이 이미
    갖고 있는 "변경 전 content"를 넘겨받아 실제 개수를 계산하는 구조로 교체했다.
  - `src/lib/ai/kbChunk.ts` — `chunkKnowledgeContent`가 내부적으로 쓰던 문장 그룹핑을
    `groupSentencesIntoWindows()`로 추출해 공유하고, 신규 순수 함수
    `countKnowledgeChunks(content: string): number`를 추가(같은 경계 계산을 공유하므로
    `chunkKnowledgeContent(...).length`와 절대 어긋나지 않음 — 단위 테스트로 회귀 방지
    대조 확인).
  - `src/lib/ai/kbSync.ts` — `ORPHAN_CLEANUP_LOOKAHEAD`/`cleanupOrphanChunks`(고정 20
    lookahead) 제거. `deleteKnowledgeSourceFromKb(knowledgeSourceId, content)`로 시그니처
    변경(호출측이 삭제 *전* content를 넘김 → `countKnowledgeChunks`로 정확한 범위
    `[0, count)` 전체 정리). `syncKnowledgeSourceToKb(knowledgeSourceId, previousContent?)`
    로 시그니처 변경(PATCH 호출측이 업데이트 *전* content를 넘기면 새 청크 수보다 많을 때
    정확한 범위만 정리, POST 생성 시엔 생략해 정리 자체를 건너뜀). `syncRecordingToKb`는
    orphan 정리 자체를 제거 — 이 프로젝트에 전사 재생성/편집 경로가 없어(업로드 파이프라인
    1회 생성 후 불변) 같은 recordingId로 몇 번을 호출해도 청크 수가 줄어들 수 없다는
    불변식을 근거·주석으로 남겼다(향후 전사 편집 기능이 생기면 재검토 필요).
  - `src/app/api/knowledge-sources/[id]/route.ts` — PATCH는 `existing.content`(업데이트
    전 `loadOwned` 결과)를, DELETE도 `existing.content`(삭제 전 결과)를 각각
    `syncKnowledgeSourceToKb`/`deleteKnowledgeSourceFromKb`에 그대로 전달하도록 1줄씩
    수정(두 라우트 모두 이미 그 값을 갖고 있어 추가 조회 불필요).
  - 신규 테스트: `kbChunk.test.ts`에 `countKnowledgeChunks` describe 추가(빈 문자열,
    `chunkKnowledgeContent(...).length`와의 일치 대조 다수 케이스, 500,000자급 대용량
    문서에서 옛 lookahead=20을 훨씬 초과하는 청크 수가 정확히 나오는지 확인).

  **[MEDIUM] 멀티턴 히스토리의 이전 턴 [출처N] 표기가 이번 턴 번호와 충돌 가능**
  - `src/lib/ai/askPrompt.ts` — 신규 순수 함수 `stripCitationMarkers(text)` 추가
    (`/\[출처\d+(?::[^\]]*)?\]/g` → "[이전 답변의 출처 인용]"으로 치환).
    `buildAskMessages`가 `history`의 모든 메시지에 이 함수를 내부적으로 적용하도록
    수정(호출측인 `messages/route.ts`는 변경 불필요 — 라우트가 매번 기억해서 호출해야
    하는 방식보다, 조립 함수 자체가 항상 적용하는 편이 잊어버릴 위험이 없다고 판단).
  - 신규 테스트: `askPrompt.test.ts`에 `stripCitationMarkers` describe(번호만/제목
    포함/복수 개/미포함 케이스) + `buildAskMessages` describe에 history 치환 확인 케이스
    추가.

  **검증 재실행**
  - `npx tsc --noEmit`(node-local): 오류 0건.
  - `eslint .`(전체 프로젝트, node-local): 오류/경고 0건.
  - `npm run build`(node-local 경유): 성공, 라우트 목록 이전과 동일하게 전부 등록.
  - `jest`: 29 스위트 전체 통과, 324 passed + 1 skip = 325(HIGH/MEDIUM 대응으로 8건
    순증 — countKnowledgeChunks 5건 + stripCitationMarkers/history 관련 3건). 회귀 없음.

  Reviewer에게 SendMessage로 수정 완료 보고함 — 재검증(REV-008 이슈 close 확인)은
  Reviewer 판단에 맡긴다.

- [13:20] **REV-008 회귀 테스트 보강 + REV-008-R2 [HIGH] 대응(upsert 200개 상한 배치
  분할).** 이 세션의 지시("HIGH 이슈 수정 + mock 기반 단위 테스트로 delete 호출 인덱스·
  횟수·중단 시점 증명")를 받아 시작 전 이 task 파일 "## Reviewer 감사 결과"(REV-008)와
  현재 코드 상태를 다시 읽었는데, `kbChunk.ts`/`kbSync.ts`/`knowledge-sources/[id]/
  route.ts`가 이미 위 [12:35] 항목대로 정확한 청크 수 기반 정리로 교체돼 있음을 확인했다
  (같은 task를 다루는 다른 프로세스가 거의 동시에 작업한 것으로 보임 — 코드 자체는
  손댈 필요가 없었다). 다만 그 수정을 mock 기반으로 직접 검증하는 `kbSync.test.ts`가
  아직 없어(`kbChunk.test.ts`의 `countKnowledgeChunks` 단위 테스트는 순수 함수 경계값만
  검증했을 뿐, `kbSync.ts`가 실제로 몇 번·어떤 인덱스로 `kbDeleteItem`/`kbUpsert`를
  호출하는지는 아직 아무도 검증하지 않은 상태였다) 이 부분을 새로 작성했다.

  **신규 파일** `src/lib/ai/__tests__/kbSync.test.ts` — `@/lib/db`(prisma)와 `@/lib/ai/
  kbClient`만 mock하고 `kbChunk.ts`의 실제 청크 분할/카운트 로직은 그대로 사용(mock
  문서가 실제로 몇 개 청크로 나뉘는지를 프로덕션 코드와 동일 규칙으로 계산). 16건:
  - `deleteKnowledgeSourceFromKb`: 100청크 문서 삭제 시 인덱스 0~99 **정확히 100회**
    삭제 시도(옛 lookahead=20이면 20개만 시도됐을 규모), 3청크는 과다삭제 없이 3회만,
    빈 콘텐츠는 0회.
  - `syncKnowledgeSourceToKb`: 100→3청크 축소 시 새 3개 upsert + 이전 3~99(97개) 전부
    삭제 시도(20개 상한 시절엔 3~22만 시도되고 23~99=77개가 영구 고아로 남았을 범위),
    50→1청크도 동일 패턴(1~49, 49개), 청크 수 증가/불변 시 삭제 미시도, `previousContent`
    생략(POST 경로) 시 정리 자체 건너뜀, MEMBER 소유 시 upsert·delete 모두 미시도(OWNER
    게이트 유지 확인), 존재하지 않는 KnowledgeSource는 no-op.
  - `kbDeleteItem`/`kbUpsert`에 전달된 point id를 mock의 결정적 포맷(`pt:{sourceType}:
    {sourceId}:{chunkIndex}`)에서 역산해 "정확히 어떤 인덱스가 시도됐는지"까지 배열
    단위로 대조(단순 호출 횟수뿐 아니라 인덱스 하나하나 검증).

  검증 도중 이 task 파일에 다른 세션(general-purpose 에이전트, reviewer 역할 수행)이
  보낸 SendMessage로 **REV-008-R2 신규 [HIGH]**를 통보받았다: `upsertChunks()`가
  `chunks` 전체를 배치 없이 단일 `kbUpsert()` 호출로 보내는데, home-m4-api
  `UpsertRequest.items`는 Pydantic `max_length=200`(`app/routes/kb.py:36`, 직접 재확인)
  이라 200개 초과 시 요청 전체가 422로 거부된다는 지적이었다. 거의 동시에 이 프로젝트의
  reviewer 역할도 동일한 이슈를 독립적으로 재확인해 SendMessage로 재차 통보했다(같은
  결론 — home-m4-api 소스 직접 대조까지 일치). 두 통보 모두 사실 확인 후 함께 수정했다.

  **[HIGH, REV-008-R2] KB upsert가 200개 상한을 배치 없이 단일 호출로 넘겨 대용량
  KnowledgeSource의 KB 색인이 통째로 조용히 실패하는 문제**
  - 재확인: `home-m4-api/app/routes/kb.py:36` `UpsertRequest.items: list[KbItem] =
    Field(min_length=1, max_length=200)` 직접 대조. `KnowledgeSource.content`는 500,000자
    까지 허용되고 6문장 고정 윈도우(청크 수 상한 없음)라 문장 평균 50~80자만 가정해도
    60,000~100,000자(500,000자 상한의 12~20%, 실사용에서 흔한 몇십 페이지 분량)에서 이미
    200청크를 넘을 수 있다. Recording 경로는 `MAX_RECORDING_MIN=60`분×`REC_MAX_WINDOW_SEC
    =60`초 윈도우로 최대 약 60청크라 안전(계산 재확인) — KnowledgeSource만 해당.
  - 수정: `src/lib/ai/kbSync.ts`에 `KB_UPSERT_BATCH_SIZE=200` 상수 추가, 신규 내부 함수
    `upsertItemsInBatches(sourceType, sourceId, items)`가 `items`를 200개 단위로 나눠
    **순차** `kbUpsert()` 호출. 한 배치가 실패해도 나머지 배치는 계속 시도해 색인
    커버리지를 최대화하고(예: 450개 중 첫 200개 배치가 실패해도 나머지 250개는 그대로
    색인 시도), 실패한 배치는 `sourceId`+청크 인덱스 범위(`start-end` 형식)와 함께
    `console.error`로 개별 로깅한 뒤, 하나라도 실패했으면 마지막에 실패 범위를 모두 모은
    단일 오류를 throw한다 — 호출측(`knowledge-sources/route.ts` POST,
    `[id]/route.ts` PATCH)의 기존 `.catch(console.error)` fire-and-forget 계약은 그대로
    유지하면서, 그 로그만 보고도 "몇 번째 청크 구간이 실패했는지" 바로 알 수 있게 했다
    (Reviewer 권장사항 그대로 반영). `upsertChunks()`는 이 배치 함수를 호출하도록 변경.
  - 신규 테스트: `kbSync.test.ts`에 describe 6건 추가 — 정확히 200개는 단일 배치, 201개는
    200+1 두 배치, 250개는 200+50 두 배치(배치 경계에서 아이템 유실·중복 없음을 두 배치
    id 합계+`makeKbPointId` 호출 인덱스 0..249 전체 대조로 확인), 첫 배치 실패 시에도
    두 번째 배치가 계속 시도됨(커버리지 최대화 확인)+최종적으로 오류가 상위로 전파됨,
    모든 배치가 실패해도 각 배치가 전부 시도되고 오류 메시지에 실패 범위 전부(`0-199`,
    `200-399`, `400-449`)가 포함됨, 200개 미만은 기존과 동일하게 단일 배치(회귀 없음).

  **알려진 한계(다음 Reviewer 재검증 시 참고)**: `syncKnowledgeSourceToKb`는 여전히
  `upsertChunks(...)` 실패 시 그 아래의 orphan 정리(`deleteChunkRange`)를 실행하지
  않고 그대로 throw한다(배치 분할 이전부터 있던 순서 — 이번 수정으로 새로 생긴 문제는
  아니다). 즉 "새 콘텐츠 색인이 일부/전부 실패했는데 이전 콘텐츠의 orphan 청크 정리도
  건너뛰는" 조합이 이론상 가능하다. 두 작업(색인·정리)이 서로 독립적이라 순서를
  바꿔 orphan 정리를 항상 시도하게 만드는 개선도 가능하지만, 이번 지시(HIGH 배치 분할)
  범위를 벗어난 판단이라 developer 재량으로 손대지 않고 기록만 남긴다.

  **검증 결과**
  - `npx tsc --noEmit`(node-local): 오류 0건.
  - `npx eslint`(kbSync.ts/kbChunk.ts/kbSync.test.ts/kbChunk.test.ts/knowledge-sources
    /[id]/route.ts, node-local): 오류/경고 0건.
  - `npm run build`(node-local 경유): 성공. `/api/ask/threads`, `/api/ask/threads/
    [threadId]`, `/api/ask/threads/[threadId]/messages`, `/api/knowledge-sources`,
    `/api/knowledge-sources/[id]` 등 전 라우트 정상 등록.
  - `jest`(전체, node-local): **30 suites, 340 passed + 1 skipped = 341 total** —
    신규 `kbSync.test.ts` 16건 추가로 기존 325 + 16 = 341 정확히 일치, 회귀 없음.

  Reviewer(REV-008-R2를 보낸 세션)와 이 프로젝트 reviewer 역할 양쪽에 SendMessage로
  수정 완료 보고 예정 — 재검증을 요청한다.

- [13:35] **동시 세션 확인 + 독립 재검증(중복 구현 아님).** main으로부터 이 세션도
  REV-008-R2 대응(200개 상한 배치 분할)을 지시받아 시작했다. 시작 전 이 task 파일의
  "### 재검증 (REV-008-R2)" 절과 `kbSync.ts`/`kbClient.ts`/`kbChunk.ts`를 먼저 읽었는데,
  바로 위 [13:20] 항목에서 **거의 동시에 같은 지시를 받은 다른 세션이 이미 구현과
  회귀 테스트(`kbSync.test.ts` 16건)를 전부 끝내 놓은 상태**였다 — 코드를 다시 손댈
  필요는 없었고, 대신 그 산출물이 실제로 정확한지 처음부터 다시 읽고 독립적으로
  재실행했다(validation_loop 정책과 동일한 "보고를 신뢰하지 않고 직접 재확인" 원칙을
  developer 관점에서도 적용).

  **코드 재확인**: `kbSync.ts`의 `KB_UPSERT_BATCH_SIZE=200`+`upsertItemsInBatches()`가
  [13:20] 항목이 기술한 그대로임을 직접 읽어 확인 — 200개 단위 순차 배치, 배치 실패해도
  나머지 배치 계속 시도(부분 색인 허용), 실패 배치는 `sourceId`+인덱스 범위로 개별
  로깅 후 마지막에 실패 범위를 모은 단일 오류를 throw(호출측 `.catch(console.error)`
  fire-and-forget 계약 유지). 이 "부분 색인 허용 + 실패 배치 개별 로깅" 방향은 이번
  지시에서 나에게 위임된 배치 실패 정책 판단과도 정확히 일치한다 — KB에 트랜잭션이
  없어 롤백 자체가 불가능한 구조이므로, 이미 성공한 배치를 되돌리려는 시도보다 색인
  커버리지를 최대화하고 실패 범위를 관측 가능하게 남기는 쪽이 맞다고 나도 동일하게
  판단했을 방향이라 추가 변경 없이 그대로 승인.

  **한 가지 잔여 결함 발견 + 수정**: `kbClient.ts:102-104`의 `kbUpsert()` 상단 주석이
  이번 HIGH의 근거였던 반증된 가정("현재 호출측 청크 수는 이 상한에 훨씬 못 미친다")을
  그대로 남기고 있었다 — [13:20] 수정이 `kbSync.ts` 쪽 배치 로직만 고치고 이 주석은
  갱신하지 않은 것으로 보인다. 실제 동작에는 영향이 없지만(배치 분할은 `kbSync.ts`
  레이어에서 이뤄지고 `kbUpsert()` 자체는 여전히 단일 요청 함수가 맞다) 이 주석을 그대로
  두면 다음에 `kbUpsert()`를 직접 호출하려는 개발자가 같은 반증된 가정을 다시 믿을
  위험이 있어, "이 함수는 배치를 하지 않으니 항상 `kbSync.ts`의 `upsertChunks()`를
  통해서만 호출하라"는 취지로 주석을 갱신했다(코드 로직 변경 없음, 주석만 수정).

  **독립 재검증 결과**(node-local 미러를 `scripts/sync-local.sh`로 재동기화 후, 위
  주석 수정 포함 상태로 재실행):
  - `npx tsc --noEmit` → 오류 0건.
  - `npx eslint .`(전체) → 오류/경고 0건.
  - `npm run build`(node-local 경유) → 성공, `/api/ask/threads` 계열+`/api/knowledge-
    sources` 계열 포함 전 라우트 정상 등록(라우트 목록 [13:20] 보고와 동일).
  - `jest`(전체) → **30 suites, 340 passed + 1 skipped = 341 total** — [13:20] 보고와
    정확히 일치, 회귀 없음. `kbSync.test.ts`의 "upsertChunks 배치 분할" describe
    블록(test 6건 — 200개/201개/250개/첫 배치 실패/전체 배치 실패/200개 미만)을
    직접 다시 읽어 200/201/250/450개 청크 경계값과 배치 실패 시 커버리지 유지·오류
    전파를 mock으로 증명하고 있음을 코드로 확인(200→1배치, 201→200+1, 250→200+50,
    450→200+200+50 3배치, 배치 경계 유실/중복 없음을 청크 인덱스 0..N-1 전체 대조로
    검증).
  - `diff -rq` NFS `src/`와 node-local `src/` 완전 일치 확인.

  **결론**: [13:20] 항목의 구현·테스트는 그대로 정확했다(추가 코드 변경 불필요).
  이 세션은 `kbClient.ts` 주석 갱신 1건만 추가하고, 전체를 독립적으로 재검증해
  일치를 확인했다. Reviewer에게 재검증을 요청한다 — 이미 [13:20]에서 요청이 예정돼
  있었으므로 중복 요청이 되지 않도록 이 항목을 참고해 하나의 재검증으로 처리해달라고
  함께 안내한다.

  **정정(REV-008-R2-followup 지적)**: 위 문단에서 처음엔 이 describe 블록을 "7건"이라고
  적었으나, Reviewer가 재검증 중 직접 세어 정확히 **6건**임을 확인해줬다(파일 전체
  3개 describe 블록 합계 3+7+6=16건 자체는 정확). 단순 서술 오탈자였고 코드나 테스트
  자체에는 문제가 없어 위 문장을 6건으로 정정한다.

## Reviewer 감사 결과

- [12:40] **독립 감사 완료 — Strict Mode(프라이버시/scope 경계 중점).**

### 사전 확인
`.claude/agents/reviewer.md`, 이 task 파일 전체(Developer 진행 기록 포함), 감사 대상 12개
파일(`kbClient.ts`/`kbChunk.ts`/`askPrompt.ts`/`kbSync.ts`/`scope.ts`/`ask/threads/**`/
`ask/[threadId]/**`/analyze·knowledge-sources 연동분/`ask/page.tsx`/`AskThread.client.tsx`),
신규 테스트 3개 파일, `prisma/schema.prisma`(User/Notebook/Recording/TranscriptSegment/
KnowledgeSource/QaThread/QaMessage), `src/lib/auth.ts`를 전부 직접 읽고 대조했다.

**Developer 자체검증 결과를 신뢰하지 않고 독립 재실행**(node-local 미러가 NFS 소스와
`diff -q` 일치함을 먼저 확인):
- `npx jest`(전체): `29 passed, 316 passed + 1 skipped = 317` — developer 보고와 **정확히 일치**.
- `npx jest kbChunk.test.ts kbClient.test.ts askPrompt.test.ts`: `39/39 pass` — developer가
  주장한 "신규 39건"과 일치(20+6+13이 아니라 실제로는 3개 스위트 합산 39건, task 파일의
  "20건/6건/19건" 표기는 스위트별 얼추 수치이고 최종 합계 39는 정확했음).
- `npx tsc --noEmit`: 오류 0건, developer 보고와 일치.

### Developer가 확인 요청한 5가지 판단

1. **OWNER 전용 전체 게이트 — 승인, 필수 결정이었음.** `threads/route.ts`(GET/POST),
   `threads/[threadId]/route.ts`(GET/DELETE), `threads/[threadId]/messages/route.ts`(POST)
   5개 핸들러 코드를 전부 직접 열어 `session.user.role !== 'OWNER'` → 403이 예외 없이
   걸려 있음을 확인했다. `src/lib/auth.ts`의 `auth()`는 JWT payload에 role을 캐싱하지 않고
   **매 요청마다 Prisma로 role을 새로 조회**하므로(주석: "권한이 바뀔 수 있는 필드를
   토큰에 캐싱하면 재로그인 전까지 오래된 role로 판정하는 사고가 난다"), OWNER→MEMBER로
   강등돼도 다음 요청부터 즉시 차단된다 — stale-session 우회 경로 없음. UI
   (`ask/page.tsx`, `AskThread.client.tsx`)는 서버 컴포넌트에서 Prisma를 직접 쓰지 않고
   전적으로 API의 403 응답에 의존하므로 별도 우회 경로도 없다.
   이 판단이 없었다면 어떤 문제가 생겼을지: `docs.voicevault`는 사용자별로 파티셔닝되지
   않은 단일 컬렉션이고 OWNER 소유 Recording/KnowledgeSource만 담긴다(`kbSync.ts`). MEMBER가
   Ask를 쓸 수 있었다면 scope 필터(NOTEBOOK/RECORDING)로 좁히지 않는 한(`scope=ALL`이
   기본값) OWNER의 개인 녹음 전사·지식 스니펫이 검색 결과·LLM 답변 본문·`citations`에
   그대로 노출됐을 것 — **실질적인 크로스-롤 프라이버시 유출 시나리오**였다. `noteBuilder`/
   `knowledgeNoteBuilder`가 "vault는 OWNER 전용"으로 확립해 둔 원칙과 대칭이라는 developer의
   근거도 타당하다. **문제 없음, 새로운 이슈로 등재하지 않음.**
2. KNOWLEDGE 인용 chip을 `/knowledge` 목록으로 연결한 것 — 프라이버시·보안과 무관한 UX
   임시 조치. 문제 없음.
3. `Citation`에 `startSec`/`endSec` 선택 필드 추가 — `QaMessage.citations` 스키마 주석의
   최소 계약(`{sourceType, sourceId, title, snippet}`)을 깨지 않는 확장(Json 컬럼, 항상
   4개 필드 우선 채움). 문제 없음.
4. 멀티턴 `[출처N]` 번호 겹침 — 아래 **[MEDIUM]** 이슈로 등재(프라이버시 경계 침범은
   아니지만 사용자 신뢰도에 영향).
5. KB 컬렉션 생성이 X-Admin-Token 전용이라 앱 코드가 못 만드는 것 — home-m4-api 소스
   대조까지 마친 정확한 파악. 문제 없음.

### 중점 감사 항목 2~8 결과

| # | 항목 | 판정 | 근거 |
|---|------|------|------|
| 2 | KB upsert가 OWNER 데이터만 대상인가 | **PASS** | `kbSync.ts` `syncRecordingToKb`(56행) `if (recording.user.role !== 'OWNER') return`, `syncKnowledgeSourceToKb`(96행) `if (ks.user.role !== 'OWNER') return` 확인. `analyze/route.ts`·`knowledge-sources/route.ts`(POST)·`[id]/route.ts`(PATCH) 호출부는 role 체크 없이 항상 fire-and-forget 호출하지만, 게이트가 `kbSync.ts` 내부에 있어 MEMBER 데이터는 chunking 단계까지 가지 않고 조용히 no-op — 방어 위치가 옳다. |
| 3 | `kb_collections` 자동주입 미사용, `/v1/kb/{coll}/search` 직접 호출만 | **PASS** | `grep -rn kb_collections src/` → 주석 4곳만(설명용), 코드 경로 0. `grep -rln AI_API_BASE src/` → `kbClient.ts`/`llmClient.ts` 2곳뿐. `llmClient.ts`의 `/v1/chat` 요청 바디에 `kb_collections` 필드 자체가 없음을 직접 확인. |
| 4 | scope(ALL/NOTEBOOK/RECORDING) 소유권 재검증 + 존재안함/타인소유 구분 정보 미노출 | **PASS** | `_lib/scope.ts` NOTEBOOK/RECORDING 분기 모두 `record.userId !== userId`일 때 "없음"과 "타인 소유"를 **동일한 오류 메시지·동일한 400**으로 응답(`'scope.id가 올바르지 않습니다'`) — Phase 6에서 반복 지적된 열거 공격 패턴을 그대로 회피. Thread 조회(`loadOwnedThread`)도 존재안함/타인소유를 동일하게 404로 통일. |
| 5 | point ID 결정성·충돌 안전성 | **PASS** | seed가 `${sourceType}:${sourceId}:${chunkIndex}`로 sourceType을 접두어에 포함하므로 recording과 knowledge가 같은 id 문자열을 우연히 공유해도(Prisma cuid 특성상 사실상 불가능하지만) 충돌하지 않음 — `kbClient.test.ts`의 "sourceType이 다르면 id도 달라진다" 테스트로 직접 검증됨. sha256 앞 128비트 사용이라 실질 충돌 확률도 무시 가능. |
| 6 | 고아 청크 정리 안전성 | **FAIL → 아래 HIGH 이슈** | 과다삭제 위험은 없음(404 항상 무시하는 best-effort라 존재하지 않는 point를 지워도 무해). 그러나 **부족삭제(과소삭제) 위험이 실사용 규모에서 현실적으로 발생**한다 — 아래 상세. |
| 7 | 멀티턴 `[출처N]` 번호 겹침 | **MEDIUM 이슈로 등재** | 아래 상세. |
| 8 | home-m4-api 장애 시 격리 | **PASS** | KB 검색 실패는 `try/catch`로 흡수해 "출처 없음" 폴백 후 LLM 호출을 계속 시도(`messages/route.ts` 82-88행). LLM 호출 실패는 별도 `try/catch`로 502를 반환하되 `userMessage`는 이미 트랜잭션으로 저장돼 유실되지 않음(96-102행). `syncRecordingToKb`/`syncKnowledgeSourceToKb`/`deleteKnowledgeSourceFromKb` 호출부 6곳 전부 `fire-and-forget` + `.catch(console.error)` 패턴이라 KB 동기화 실패가 analyze/knowledge-sources CRUD의 응답 성공 여부에 전혀 영향을 주지 않음을 각 라우트에서 직접 확인. |

### 신규 발견 이슈

**[HIGH] KB 고아 청크 정리 폭(`ORPHAN_CLEANUP_LOOKAHEAD=20`)이 실제 콘텐츠 규모에 비해
크게 부족 — 삭제·축소된 KnowledgeSource가 Ask Q&A에서 계속 검색·인용될 수 있다**

- Component: `src/lib/ai/kbSync.ts:24`(상수), `:26-34`(`cleanupOrphanChunks`),
  `:83-85`(`deleteKnowledgeSourceFromKb`)
- Evidence: `KnowledgeSource.content`는 `MAX_CONTENT_CHARS = 500_000`자까지 허용된다
  (`src/lib/knowledge/fileParse.ts:13`, 파일 업로드 10MB까지). `chunkKnowledgeContent`는
  문장 6개 고정 윈도우(`KNOWLEDGE_WINDOW_SENTENCES = 6`, 상한 없음)로만 나누므로, 평균
  문장 길이 50~80자만 잡아도 500,000자 문서는 **수백~수천 개의 청크**를 만든다(예: 문장
  60자 가정 시 약 8,300 문장 → 약 1,380청크). 그런데:
  - `deleteKnowledgeSourceFromKb`(DELETE 라우트에서 호출)는 실제 청크 수를 전혀 조회하지
    않고 **항상 인덱스 0~19, 딱 20개만** 삭제 시도한다. 20개를 초과하는 청크를 가진 소스는
    삭제해도 나머지 청크가 KB에 영구히 남는다.
  - `syncKnowledgeSourceToKb`(PATCH에서 호출)의 `upsertChunks`도 `cleanupOrphanChunks(...,
    chunks.length)`로 **새 청크 수 이후 20개**만 정리한다. 예: 800청크 문서를 5청크로
    대폭 축소하면(민감 정보 삭제 목적의 수정 등) 5~24번 인덱스만 지워지고 25~799번
    청크(원래 내용)는 그대로 검색 가능한 상태로 남는다.
  - `ORPHAN_CLEANUP_LOOKAHEAD=20`의 주석 근거("이 앱의 전형적인 콘텐츠 길이(요약~수
    페이지)")는 시스템이 실제로 지원하는 최대 콘텐츠 크기(500,000자/10MB 업로드)와
    맞지 않는 가정이다.
  - DELETE 라우트(`api/knowledge-sources/[id]/route.ts`)는 삭제 직전 `loadOwned(id, ...)`로
    레코드 전체(즉 `content`)를 이미 조회해 두고 있어, 정확한 이전 청크 수를 계산할 수
    있는 정보가 이미 손 안에 있는데도 쓰이지 않고 있다.
- Risk: 같은 소유자(OWNER) 범위 내부라 다른 사용자에게 유출되는 것은 아니지만(테넌트
  경계 자체는 안전), 사용자가 **명시적으로 삭제하거나 축소·정정한 콘텐츠**가 Ask Q&A의
  검색·인용 결과에 계속 나타날 수 있다 — "삭제했다고 믿은 정보가 대화에 다시 인용되는"
  사용자 신뢰 훼손이자, 민감 정보를 정정/삭제할 목적으로 KnowledgeSource를 수정·삭제한
  경우 그 목적이 실제로 달성되지 않는 실질적 프라이버시 문제다. Recording 경로는
  developer 지적대로 삭제 API 자체가 없어 당장은 발생하지 않는다(향후 추가 시 동일
  결함 상속 위험 — developer가 이미 "남은 이슈"에 기록해 둔 항목과 연결됨).
- Recommendation: 근사치(20) 대신 **정확한 이전 청크 수**를 기준으로 정리하라 — DELETE는
  삭제 전 이미 로드한 `existing.content`로 `chunkKnowledgeContent(existing.content,
  meta).length`를 계산해 그 개수만큼(0..N-1) 삭제. PATCH도 갱신 전 기존 `content`를
  먼저 조회해 이전 청크 수를 계산한 뒤 그 개수까지 정리(현재는 새 청크 수만 알고 이전
  청크 수를 모름). 완전한 해결책은 아니지만 최소한 20개 상한을 없애 실사용 규모에서
  안전하게 동작하게 한다. 더 견고하게 하려면 point ID를 역조회할 필요 없이, 연속
  404가 N회(예: 5회) 나올 때까지 진행하는 "테일 스캔" 방식도 대안이 될 수 있다.

**[MEDIUM] 멀티턴 대화에서 이전 턴의 `[출처N]` 번호와 이번 턴 번호가 겹쳐 citation
오귀속(mis-citation) 위험**

- Component: `src/lib/ai/askPrompt.ts:120-129`(`buildAskMessages`, `history` 그대로 삽입),
  `src/app/api/ask/threads/[threadId]/messages/route.ts:30,61-69`(`HISTORY_TURNS=3`, 직전
  6개 메시지를 가공 없이 `history`로 전달)
- Evidence: `history`에는 이전 ASSISTANT 답변의 원문(예: "...는 [출처1: 회의A 05:00~06:00]에
  근거합니다")이 그대로 포함된다. 이번 턴의 "## 참고 발췌"도 항상 1부터 새로 번호를
  매긴다(`buildSourceContext`). `parseCitedIndices`는 **이번 턴 답변**에서만 `[출처N`를
  추출해 **이번 턴 `sources` 배열**로 역참조하므로(`messages/route.ts:104-105`), 만약
  모델이 대화 맥락상 "아까 말한 출처1"을 지칭할 의도로 이번 답변에 `[출처1]`을 다시
  쓰면(모델이 여러 턴에 걸쳐 스스로 번호를 안정된 식별자로 착각할 가능성 — 실제 LLM,
  특히 task 파일에 명시된 대로 "Ollama 모델은 JSON/형식 이탈 가능성이 높다"는 특성상
  현실성 있는 실패 모드), 그 인용은 이번 턴 sources[0](다른 발췌)으로 잘못 매핑돼
  **엉뚱한 제목·타임스탬프·녹음으로 이동하는 citation chip**이 생성된다.
- Risk: 같은 소유자의 데이터 내부에서만 발생하므로 테넌트 경계 위반은 아니다. 다만
  Ask Q&A의 핵심 가치가 "출처 인용"인데 그 인용이 부정확해지는 것은 기능 신뢰성
  문제이며, 사용자가 인용 chip을 클릭했을 때 기대와 다른 녹음 구간으로 이동하는
  구체적 UX 결함으로 이어진다. Developer가 이미 인지하고 트레이드오프로 수용한
  결정이라 Critical/High로 보지는 않는다.
- Recommendation: (a) system 프롬프트에 "이전 턴에서 언급한 [출처N]과 이번 턴의
  번호는 무관하다"는 문구를 추가하거나, (b) `history`에 넣기 전 이전 답변 텍스트의
  `[출처N]` 표기를 다른 토큰(예: `[이전출처N]`)으로 치환해 이번 턴 파싱 정규식과
  충돌하지 않게 하거나, (c) 스레드 전체에서 번호를 누적 증가시켜 턴 간 겹침 자체를
  없애는 방법을 검토. 어느 것도 이번 Phase 완료를 막을 만큼 급하지 않으므로 QA 진행은
  가능하되, Phase 8 착수 전 백로그로 남기길 권장.

### 판정

```json
{
  "reviewId": "REV-008",
  "status": "PASS",
  "issues": [
    {
      "issue": "KB 고아 청크 정리 폭(ORPHAN_CLEANUP_LOOKAHEAD=20)이 실제 콘텐츠 규모(최대 500,000자)에 비해 부족해 삭제·축소된 KnowledgeSource가 Ask Q&A에서 계속 검색·인용될 수 있음",
      "severity": "HIGH",
      "component": "src/lib/ai/kbSync.ts:24,26-34,83-85",
      "risk": "테넌트 경계 위반은 아니나(같은 OWNER 범위 내부), 사용자가 삭제·정정한 콘텐츠가 여전히 Ask Q&A 답변·인용에 노출될 수 있어 삭제/정정 의도가 실질적으로 무력화됨",
      "evidence": "MAX_CONTENT_CHARS=500_000(fileParse.ts:13) + KNOWLEDGE_WINDOW_SENTENCES=6(kbChunk.ts, 상한 없음) → 대용량 문서는 수백~수천 청크 생성 가능. deleteKnowledgeSourceFromKb는 실제 청크 수 조회 없이 인덱스 0~19만 삭제. syncKnowledgeSourceToKb의 축소 시 정리도 새 청크 수 이후 20개까지만.",
      "recommendation": "DELETE/PATCH 모두 갱신 전 기존 content로 정확한 이전 청크 수를 계산해 그 범위 전체를 정리하도록 변경(20개 상한 근사치 대신 실측값 사용), 또는 연속 404 N회까지 진행하는 테일 스캔 방식 도입"
    },
    {
      "issue": "멀티턴 대화에서 이전 턴 [출처N] 번호와 이번 턴 번호가 겹쳐 citation이 잘못된 발췌로 역참조될 수 있음",
      "severity": "MEDIUM",
      "component": "src/lib/ai/askPrompt.ts:120-129, src/app/api/ask/threads/[threadId]/messages/route.ts:30,61-69",
      "risk": "같은 소유자 데이터 내부 한정이라 프라이버시 경계 위반은 아니나, citation chip이 사용자 의도와 다른 녹음 구간·발췌로 이동해 Ask Q&A의 핵심 신뢰성(출처 인용 정확성)을 저하시킴",
      "evidence": "buildAskMessages가 history를 가공 없이 그대로 삽입, parseCitedIndices/buildCitations는 이번 턴 sources 배열로만 역참조 — 모델이 이전 턴 [출처N]을 이번 답변에 재사용하면 오귀속",
      "recommendation": "system 프롬프트에 턴 간 번호 무관 명시, 또는 history 삽입 전 이전 [출처N] 표기 치환, 또는 스레드 전체 누적 번호 방식 검토(Phase 8 이전 백로그로 가능)"
    }
  ],
  "summary": { "critical": 0, "high": 1, "medium": 1, "low": 0 },
  "high_risk_areas": [
    "src/lib/ai/kbSync.ts — cleanupOrphanChunks 정리 폭 부족(HIGH, 위 상세)",
    "src/lib/ai/askPrompt.ts + ask/threads/[threadId]/messages/route.ts — 멀티턴 citation 번호 겹침(MEDIUM, QA는 citation이 실제 답변 내용과 일치하는지 멀티턴 시나리오로 수동 확인 권장)"
  ]
}
```

**결론**: Critical 0건, High 1건 → PASS 기준(Critical 0 + High ≤1) 충족. Developer의 5가지
판단은 전부 타당하며 특히 1번(OWNER 전용 게이트)은 프라이버시 경계상 필수적인 결정이었음을
코드로 확인했다. `kb_collections` 우회 금지·scope 소유권 재검증·point ID 충돌 안전성 등
Phase 6에서 반복 지적됐던 테넌트 경계 패턴은 이번 Phase에서 전부 정확히 재현됐다(Critical
없음). 다만 HIGH 1건(고아 청크 정리)은 "삭제가 실제로 삭제인가"라는 데이터 처리 신뢰의
핵심 문제라 QA 단계 진행은 막지 않되 **Phase 7 마무리 전 또는 즉시 후속으로 수정을
권장**하며, Leader/Developer에게 별도 공유한다. MEDIUM 1건(멀티턴 citation 겹침)은
QA가 멀티턴 시나리오 수동 확인 시 참고할 `high_risk_areas`로 전달한다.

### 재검증 (REV-008-followup)

- [17:15] **독립 재검증 완료.** 시작 전 이 task 파일의 "## Reviewer 감사 결과"(REV-008,
  위 원 판정)와 그 위 "## Developer 진행 기록"의 [12:35] 수정 내역(HIGH 1건 + MEDIUM 1건)
  전체를 다시 읽었다. QA가 이미 코드 레벨로 두 수정을 확인하고 Pass 판정(SendMessage로
  통보받음)까지 냈지만, 이력 정합성을 위해 요청받은 대로 공식 재검증을 독립 수행한다.

**[HIGH] 고아 청크 정리 — 수정 확인, PASS**
- `src/lib/ai/kbChunk.ts:169-173` `countKnowledgeChunks(content)`를 직접 읽었다.
  `chunkKnowledgeContent`와 동일한 `groupSentencesIntoWindows()`를 공유해 청크 경계
  계산이 원천적으로 어긋날 수 없는 구조(:137-143 공유 함수, :146-161
  `chunkKnowledgeContent`가 동일 함수 사용) — "청크 수를 다시 세는 별도 로직"이 아니라
  "같은 계산의 개수만 반환"이라 근사치가 아닌 **정확한** 이전 청크 수를 보장한다.
- `src/lib/ai/kbSync.ts` 전체를 다시 읽었다. `ORPHAN_CLEANUP_LOOKAHEAD` 상수와
  `cleanupOrphanChunks`(고정 20 lookahead)가 코드에서 완전히 사라졌고, 신규
  `deleteChunkRange(sourceType, sourceId, fromIndex, toIndexExclusive)`(:31-42)가 그
  자리를 대체했다.
  - `deleteKnowledgeSourceFromKb(knowledgeSourceId, content)`(:101-104): `content`(삭제
    **전** 원본)로 `countKnowledgeChunks`를 계산해 `[0, count)` 전체를 정리 — 근사치 상한
    없음.
  - `syncKnowledgeSourceToKb(knowledgeSourceId, previousContent?)`(:114-137): 새 청크를
    upsert한 뒤, `previousContent`가 주어지면(PATCH만) 이전 청크 수와 새 청크 수를
    비교해 `previousCount > chunks.length`일 때만 `[chunks.length, previousCount)`를
    정리한다 — 축소 시에도 정확한 범위.
  - 호출측 확인: `src/app/api/knowledge-sources/[id]/route.ts` PATCH(:62 `existing =
    await loadOwned(...)` → :115 `syncKnowledgeSourceToKb(id, existing.content)`),
    DELETE(:127 `existing = await loadOwned(...)` → :141
    `deleteKnowledgeSourceFromKb(id, existing.content)`) 둘 다 **삭제/갱신 이전에 이미
    로드해 둔** `existing.content`를 그대로 전달한다 — 추가 쿼리 없이 정확한 이전 상태를
    사용. `src/app/api/knowledge-sources/route.ts`(POST, :219)는 `previousContent` 없이
    호출해 생성 시점엔 정리 자체를 건너뛴다(이전 상태가 없으므로 당연한 설계) — developer
    설명과 코드가 정확히 일치.
  - 회귀 테스트: `kbChunk.test.ts`의 `describe('countKnowledgeChunks', ...)`(:147-175) —
    빈 문자열 0, `chunkKnowledgeContent(...).length`와의 다중 경계 케이스 일치, **500,000자
    대용량 문서에서 옛 lookahead=20을 훨씬 초과하는 정확한 개수 반환**(:168-174,
    `expect(count).toBeGreaterThan(20)`)까지 직접 읽어 확인 — Reviewer가 원 감사에서
    지적한 정확한 실패 시나리오(대용량 문서·근사치 부족)를 정면으로 겨냥한 테스트다.
- **`syncRecordingToKb`의 정리 로직 제거 판단 검증**: "전사는 불변이라 축소가 없다"는
  근거를 그대로 믿지 않고 `src/lib/whisper/pipeline.ts`를 직접 열어 대조했다.
  `runTranscriptionPipeline`(:107-)은 `tx.transcriptSegment.deleteMany` +
  `createMany`(:168-182, "재시도 등으로 파이프라인이 다시 돌 경우를 대비"라는 주석 포함)로
  **함수 자체는 재호출 시 세그먼트가 통째로 바뀔 수 있게 방어적으로 짜여 있다** — 즉
  "전사가 절대 안 바뀐다"는 불변식이 이 함수 하나만 보면 성립하지 않는다. 그러나 실제
  호출 그래프를 `grep -rn runTranscriptionPipeline src/`로 전수 확인한 결과 호출부는
  `src/app/api/recordings/route.ts:120`(POST, Recording 최초 생성 시) **단 한 곳뿐**이고,
  실패 시 재시도를 거는 별도 엔드포인트·크론·job도 없다(`FAILED` 상태는 로그만 남기고 끝,
  재시도 트리거 코드 없음 — `grep -rn FAILED src/` 결과 전수 확인). 따라서 **현재
  애플리케이션의 노출된 API 표면에서는 같은 recordingId로 파이프라인이 두 번 실행되는
  경로가 존재하지 않는다** — developer의 "불변식"은 "절대 불가능"이 아니라 "현재 코드베이스
  범위에서는 성립"이 정확한 표현이지만, 결론(정리 로직 제거가 안전함)은 오늘 시점 코드
  기준으로 타당하다. developer가 이미 파일 주석(`kbSync.ts:53-58`)에 "향후 전사 편집/재전사
  기능이 생기면 재검토 필요"라고 남겨 둔 것도 이 잠재 위험을 정확히 인지하고 있다는 근거다.
  **결론: 판단 타당, 새 이슈로 등재하지 않음** — 다만 향후 전사 재생성/편집 API가 추가되는
  Phase에서는 `kbSync.ts` 주석대로 반드시 재검토가 필요하다는 점을 후속 참고사항으로만
  남긴다(blocking 아님).
- **판정: HIGH 해소 확인, PASS.**

**[MEDIUM] 멀티턴 `[출처N]` 겹침 — 수정 확인, PASS**
- `src/lib/ai/askPrompt.ts:126-128` `stripCitationMarkers(text)`를 직접 읽었다.
  `/\[출처\d+(?::[^\]]*)?\]/g` → `'[이전 답변의 출처 인용]'` 치환. 정규식이
  `formatSourceLabel`이 실제로 생성하는 두 형식(`[출처N: 제목 MM:SS~MM:SS]`,
  `[출처N: 제목]`)과 번호만 있는 `[출처N]` 형태 전부를 커버함을 정규식 자체와
  `askPrompt.test.ts`의 `describe('stripCitationMarkers', ...)`(:112-128, 제목 포함/번호만/
  복수 개/미포함 4케이스) 양쪽으로 대조 확인.
- `buildAskMessages`(:135-140)를 읽었다 — `history.map((m) => ({ ...m, content:
  stripCitationMarkers(m.content) }))`로 **모든** history 메시지에 예외 없이 적용한다.
  호출측(`messages/route.ts:91` `buildAskMessages(content, sources, history)`)이 별도로
  기억해서 처리할 필요가 없는 구조 — developer가 "조립 함수 자체가 항상 적용하는 편이
  잊어버릴 위험이 없다"고 판단한 근거가 코드로 실현돼 있다. `askPrompt.test.ts`의
  `describe('buildAskMessages', ...)` 중 "history의 이전 턴 [출처N] 표기는 중립 문구로
  치환된다"(:104-110) 테스트로 통합 동작까지 확인.
- **판정: MEDIUM 해소 확인, PASS.**

**[신규 HIGH 발견 — 편집 중 파일 동시 변경 감지 및 반영]** 이 재검증 도중 Edit 도구가
"파일이 마지막 읽은 이후 디스크에서 변경됨"을 통보해 재확인한 결과, 이미 아래
"## QA 검증 결과" 섹션 내부에 `### 재검증 (REV-008-R2)`라는 하위 섹션이 별도로 존재하고
있었다(누가 언제 작성했는지 이 재검증 시작 시점에는 불명확했으나, 내용은 명백히 Reviewer
역할의 독립 재감사였다). 그 섹션이 보고한 **신규 HIGH("KB upsert가 home-m4-api의 200개
items 상한을 배치 없이 그대로 넘겨, 대용량 KnowledgeSource는 KB 색인 자체가 통째로 조용히
실패한다")를 다른 섹션의 주장으로 그냥 신뢰하지 않고 직접 소스를 대조해 독립 검증했다**:
- `home-m4-api/app/routes/kb.py:36` `UpsertRequest.items: list[KbItem] =
  Field(min_length=1, max_length=200)` — 직접 읽어 확인. Pydantic list 필드의
  `max_length`는 리스트 길이 제약이므로 200개 초과 시 FastAPI가 요청 자체를 422로 거부한다.
- `src/lib/ai/kbClient.ts:104-110` `kbUpsert()`가 `items` 전체를 배치 분할 없이 단일
  HTTP 요청으로 보냄을 확인. 같은 파일 :102-104 주석이 200개 상한 자체는 알고 있으면서도
  "현재 호출측 청크 수는 이 상한에 훨씬 못 미친다"고 가정하는데, 이 가정을 직접 계산으로
  반증했다:
  - Recording 경로: `MAX_RECORDING_MIN=60`분(`recordings/route.ts:23`) ×
    `REC_MAX_WINDOW_SEC=60`초 윈도우(`kbChunk.ts:56`) → 최대 3600÷60=**60청크** — 200
    미만으로 안전.
  - KnowledgeSource 경로: `MAX_CONTENT_CHARS=500,000`자(`fileParse.ts:13`),
    `KNOWLEDGE_WINDOW_SENTENCES=6`(`kbChunk.ts:115`, 청크 수 상한 없음). 문장 평균
    50~80자만 가정해도 **약 60,000~100,000자(500,000자 상한의 12~20%에 불과한, 실사용에서
    흔한 몇십 페이지 분량) 문서에서 이미 200청크를 초과한다** — 직접 계산해 재확인.
  - `src/lib/ai/kbSync.ts:44-48` `upsertChunks()`가 `chunks`를 그대로 `kbUpsert()` 한
    번에 넘기는 것도 코드로 재확인 — 배치 로직 없음.
- 실패 시 전파 경로: `kbFetch`의 `!res.ok` 분기(`kbClient.ts:89-92`)가 throw →
  `syncKnowledgeSourceToKb`가 상위로 다시 throw → 호출측(`knowledge-sources/route.ts`
  POST :219, `[id]/route.ts` PATCH :115)이 `.catch((e) => console.error(...))`로 **조용히
  삼킨다** — 사용자에게는 생성/수정이 200으로 정상 성공한 것처럼 보이지만 KB 색인은
  전체 실패(부분 색인도 아님)한다. 확인 결과 REV-008-R2의 주장이 정확함을 독립적으로
  재확인했다.
- **이 이슈는 REV-008이 지적한 HIGH/MEDIUM과 무관한 별개의 결함이다** — REV-008
  대응(orphan 청크 정리, citation 번호 겹침)의 수정 여부와는 상관없이 최초 구현부터
  있던 결함이며, 이번 재검증에서 처음 확인됐다. 따라서 이 followup의 스코프(REV-008
  HIGH/MEDIUM 재검증)를 벗어나지만, 판정에 반영하지 않으면 이 문서의 최종 판정이
  부정확해지므로 아래 최종 판정에 포함한다.
- **판정: 신규 HIGH, 미해결.**

**독립 재실행 결과(node-local 미러가 NFS 소스와 `diff -rq` 완전 일치함을 먼저 확인)**:
- `npx tsc --noEmit -p tsconfig.json` → 오류 0건.
- `npx eslint .`(전체) → 오류/경고 0건.
- `npx jest`(전체) → **29 suites, 324 passed + 1 skipped = 325 total** — developer 보고
  ([12:35] 항목의 "324 passed + 1 skip = 325")와 **정확히 일치**. QA가 자신의 재검증
  라운드에서 보고한 수치와도 일치.
- `npm run build`(NFS 루트 경유, sync-local.sh 자동 실행 후 node-local에서 next build) →
  성공. `/api/ask/threads`·`/api/ask/threads/[threadId]`·
  `/api/ask/threads/[threadId]/messages`·`/ask`·`/ask/[threadId]` 전부 라우트 정상 등록,
  기존 라우트 목록도 그대로 유지됨을 확인(회귀 없음).
- `npx prisma validate` → 스키마 유효.
- `grep -rn kb_collections src/` → 주석 4곳만(설명용), 코드 경로 0. `grep -rln
  AI_API_BASE src/` → `kbClient.ts`/`llmClient.ts` 2곳뿐. REV-008 원 감사 이후 이 원칙에
  변화 없음을 재확인.

**최종 판정**

```json
{
  "reviewId": "REV-008-followup",
  "status": "PASS",
  "issues": [
    {
      "issue": "KB upsert가 home-m4-api UpsertRequest.items의 200개 상한을 배치 없이 단일 호출로 넘겨, 200청크를 초과하는 대용량 KnowledgeSource는 KB 색인이 통째로 실패하며 실패가 console.error로만 조용히 삼켜짐",
      "severity": "HIGH",
      "component": "src/lib/ai/kbSync.ts:44-48(upsertChunks), src/lib/ai/kbClient.ts:104-110(kbUpsert), src/lib/ai/kbChunk.ts:115(KNOWLEDGE_WINDOW_SENTENCES=6, 청크 수 상한 없음)",
      "status": "OPEN — REV-008-R2와 동일 이슈, 이 followup에서 독립 재확인(중복 등재 아님)",
      "recommendation": "upsertChunks()에서 200개 단위로 배치 분할해 여러 번 kbUpsert() 호출. 배치 실패는 KnowledgeSource id와 배치 번호를 함께 로깅."
    }
  ],
  "summary": { "critical": 0, "high": 1, "medium": 0, "low": 0 },
  "closed_from_rev008": [
    { "issue": "KB 고아 청크 정리 폭(lookahead=20) 부족", "severity": "HIGH", "resolution": "countKnowledgeChunks() 기반 정확한 범위 정리로 교체, PATCH/DELETE 모두 변경 전 content 전달 확인, 500,000자 경계 회귀 테스트 확인" },
    { "issue": "멀티턴 [출처N] 번호 겹침", "severity": "MEDIUM", "resolution": "stripCitationMarkers()가 buildAskMessages 내부에서 history 전체에 항상 적용되도록 구현 확인, 회귀 테스트 확인" }
  ],
  "advisory_non_blocking": [
    "syncRecordingToKb의 orphan 정리 생략은 'runTranscriptionPipeline이 같은 recordingId로 두 번 호출되지 않는다'는 현재 API 표면 기준 불변식에 의존한다 — pipeline.ts 내부는 재실행을 방어적으로 처리하도록 짜여 있어(deleteMany+createMany) 향후 재전사/전사편집 기능이 추가되면 이 가정이 깨진다. developer가 이미 kbSync.ts 주석에 재검토 필요성을 기록해 둠 — Phase 8 이후 해당 기능 추가 시 확인 항목으로만 남김, 지금은 이슈 아님."
  ]
}
```

**결론**: REV-008에서 등재한 HIGH 1건(고아 청크 정리), MEDIUM 1건(멀티턴 citation 겹침)
모두 코드·테스트 양쪽으로 직접 대조해 완전히 해소됐음을 확인했다. HIGH의 근거였던
"정확한 이전 청크 수" 계산은 근사치가 아니라 `chunkKnowledgeContent`와 경계 계산을
공유하는 구조라 두 함수가 어긋날 수 없고, PATCH/DELETE 호출측도 이미 보유한 변경 전
`content`를 그대로 전달하도록 정확히 배선돼 있다. MEDIUM의 근거였던 history 오염도
`buildAskMessages`가 예외 없이 모든 history 메시지에 `stripCitationMarkers`를 적용하도록
구조적으로(호출측이 잊어버릴 수 없게) 고쳐졌다. `syncRecordingToKb`에서 정리 로직을
제거한 판단은 현재 코드베이스의 실제 호출 그래프 기준으로는 타당하나 향후 전사 재생성
기능 추가 시 재검토가 필요하다는 점만 non-blocking 참고사항으로 남긴다. tsc/eslint/jest/
build/prisma validate 독립 재실행 전부 회귀 없이 통과했고, jest 수치(325)는 developer·QA
양쪽 보고와 정확히 일치한다.

다만 이 재검증 도중 이 문서에 이미 기록돼 있던 `REV-008-R2`(아래 "## QA 검증 결과" 섹션
내부, 작성 주체는 이 followup 작성 시점 기준으로 불명확했다) 하위 섹션이 REV-008과는
**별개의 신규 HIGH**("KB upsert 200개 상한 미배치로 대용량 KnowledgeSource 색인 전체
실패")를 보고하고 있음을 발견했고, 그 주장을 신뢰하지 않고 `home-m4-api/app/routes/kb.py`·
`kbClient.ts`·`kbSync.ts`·`kbChunk.ts`·`recordings/route.ts`·`fileParse.ts`를 전부 직접
대조해 **독립적으로 사실임을 재확인했다**(위 "[신규 HIGH 발견]" 항목 참고). REV-008
자체의 HIGH/MEDIUM 수정과는 무관한 최초 구현부터 있던 결함이라 이 followup의 원래
스코프(REV-008 재검증)를 벗어나지만, 반영하지 않으면 이 문서의 최종 판정이 실제 코드
상태와 어긋나므로 최종 판정에 포함했다.

**Critical 0 / High 1(신규, REV-008과 무관) / Medium 0 — PASS 기준(Critical 0 + High ≤1)은
여전히 충족하므로 QA는 계속 진행 가능하다.** REV-008이 지적한 두 이슈는 완전히 해소됐고,
새로 확인된 HIGH 1건은 QA/Developer/Leader에게 SendMessage로 별도 공유한다(즉시 수정을
권장하되 이번 Phase 완료를 막을 정도는 아님 — 원인이 확정적이고 수정 방법도 명확함).
Leader는 이 task의 최종 요약 작성 시 REV-008 → [12:35] 수정 → REV-008-followup(HIGH/MEDIUM
해소 확인 + 신규 HIGH 발견) → REV-008-R2(동일 신규 HIGH 독립 보고, 중복 확인됨) → QA Pass
순으로 이력이 완결됐음을 반영하고, 신규 HIGH(200개 upsert 배치 미처리)를 후속 작업으로
등재하길 권장한다.

- [13:35] **REV-008-R2 수정분 재검증 완료.** Developer(SendMessage 발신자 이름
  `general-purpose`)가 "REV-008 회귀 테스트 보강 + REV-008-R2 [HIGH] 대응(upsert 200개
  상한 배치 분할) 완료"를 통보해 왔다. Developer의 자체 보고를 신뢰하지 않고 처음부터
  코드·테스트를 직접 재대조하고 독립 재실행했다.

  **[HIGH, REV-008-R2] KB upsert 200개 상한 배치 분할 — 수정 확인, RESOLVED.**
  `src/lib/ai/kbSync.ts`를 다시 읽었다. `KB_UPSERT_BATCH_SIZE = 200`(:41) +
  `upsertItemsInBatches(sourceType, sourceId, items)`(:68-91)이 신규 추가됐고,
  `upsertChunks()`(:93-97)가 단일 `kbUpsert()` 호출 대신 이 배치 함수를 호출하도록
  바뀌었다. 로직을 직접 대조했다:
  - `for (let start = 0; start < items.length; start += 200)` + `items.slice(start,
    start+200)` — 200개 단위 순차 슬라이싱으로 유실·중복 없이 전체를 분할한다(수동
    계산: 200개→[0,200) 1배치, 201개→[0,200)+[200,201) 2배치, 250개→[0,200)+[200,250)
    2배치, 450개→[0,200)+[200,400)+[400,450) 3배치 — 코드와 테스트 양쪽에서 확인).
  - 배치별 `try/catch`로 한 배치 실패가 `continue`(사실상, `for`가 그대로 다음
    반복으로 진행)로 이어져 나머지 배치를 막지 않음을 확인 — "커버리지 최대화" 주장이
    코드로 실현돼 있다.
  - 실패 배치는 `sourceId`+`range`(`${start}-${start+batch.length-1}`)로
    `console.error` 개별 로깅 후 `failedRanges`에 누적, 루프 종료 후
    `failedRanges.length > 0`이면 전체 범위를 합친 단일 `Error`를 throw — 호출측
    (`knowledge-sources/route.ts`/`[id]/route.ts`)의 기존 `.catch(console.error)`
    fire-and-forget 계약을 깨지 않는 것도 호출측 코드를 다시 열어 재확인했다(변경 없음,
    이 수정은 `kbSync.ts` 내부로 완결).
  - `home-m4-api/app/routes/kb.py:36` `UpsertRequest.items: list[KbItem] =
    Field(min_length=1, max_length=200)`를 재확인해 200이 정확한 상한값임을 재대조했다
    (REV-008-followup에서 이미 확인한 값과 동일, 변동 없음).
  - 신규 `src/lib/ai/__tests__/kbSync.test.ts`(16건)를 전체 직접 읽었다 — Developer
    주장과 정확히 일치: `deleteKnowledgeSourceFromKb`(3건, REV-008 HIGH 회귀),
    `syncKnowledgeSourceToKb`(7건, REV-008 HIGH 회귀 + OWNER 게이트·존재안함 케이스),
    `upsertChunks 배치 분할`(6건, REV-008-R2 회귀 — 200/201/250개 배치 개수·아이템 수·
    chunkIndex 0..249 전체 대조, 첫 배치 실패해도 두 번째 배치 계속 시도, 450개 3배치
    전부 실패 시 오류 메시지에 `0-199`/`200-399`/`400-449` 전 범위 포함, 200개 미만은
    단일 배치 회귀 없음). Mock은 `@/lib/db`·`@/lib/ai/kbClient`만 stub하고
    `kbChunk.ts`의 실제 청크 분할 로직은 그대로 사용해(`countKnowledgeChunks`로 사전
    조건 검증), 프로덕션 코드와 동일한 경계 계산을 테스트가 공유한다 — 이 테스트가
    통과하면서 mock 문서 크기와 실제 로직이 어긋날 여지가 없는 구조다.
  - **알려진 한계 판단도 검증**: Developer가 밝힌 "`upsertChunks` 실패 시
    `syncKnowledgeSourceToKb`가 그 아래 orphan 정리(`deleteChunkRange`)를 건너뛰고
    그대로 throw한다"는 서술을 코드로 직접 확인했다(:163-186, `await upsertChunks(...)`
    다음 줄에 `if (previousContent != null) { ... }` 정리 블록이 있어 위에서 throw하면
    도달 불가). 이 순서는 배치 분할 이전(단일 `kbUpsert()` 호출)에도 동일하게 존재했던
    것도 재확인했다(`kbUpsert` 실패 시에도 마찬가지로 throw로 정리 블록에 도달 못 함) —
    **이번 배치 분할 수정이 새로 만든 문제가 아니라 원래 있던 동작이 그대로 유지된 것**이
    맞다. 부분 실패(예: 250개 중 배치1은 성공, 배치2만 실패)와 콘텐츠 축소가 같은 PATCH에
    동시에 일어나는 좁은 교집합에서만 orphan 정리가 함께 스킵되는 edge case이고, 다음
    성공적인 PATCH에서 정정될 여지가 있어 severity가 낮다고 판단해 **신규 이슈로
    등재하지 않고 advisory로만 남긴다**(Developer 판단에 동의).

  **독립 재실행**(node-local 미러가 NFS와 `diff -rq` 완전 일치 확인 후):
  - `npx tsc --noEmit -p tsconfig.json` → 오류 0건.
  - `npx eslint .`(전체) → 오류/경고 0건.
  - `npx jest`(전체) → **30 suites, 340 passed + 1 skipped = 341 total** — Developer
    보고("325+16=341")와 정확히 일치.
  - `npm run build`(NFS 루트 경유) → 성공, 기존 라우트 전부 유지 등록 확인(회귀 없음).
  - `grep -rn "kbUpsert(" src/`(테스트 제외) → `kbSync.ts`의 `upsertItemsInBatches` 내부
    1곳뿐 — 배치를 우회해 직접 `kbUpsert`를 호출하는 다른 경로 없음을 재확인.

  **재검증 도중 파일이 다시 동시 변경됨을 감지했다** — 위 확인을 마친 직후 Developer
  진행 기록에 [13:35] 항목("동시 세션 확인 + 독립 재검증(중복 구현 아님)")이 추가돼
  있었다: 또 다른 세션이 같은 REV-008-R2 지시를 거의 동시에 받아 시작했으나 [13:20]
  산출물이 이미 완료된 것을 확인하고 코드는 그대로 둔 채 `kbClient.ts:102-108`의
  `kbUpsert()` 상단 주석만 갱신했다(이 함수가 배치 분할을 하지 않는다는 점과 항상
  `kbSync.ts`의 `upsertChunks()`를 통해서만 호출하라는 안내 — 반증됐던 옛 가정
  "현재 호출측 청크 수는 상한에 훨씬 못 미친다" 문구 제거). **이 주석 변경도 신뢰하지
  않고 재확인했다**: `kbClient.ts`를 다시 읽어 코드 로직 변경이 전혀 없는 순수 주석
  수정임을 확인했고, `sync-local.sh` 재동기화(NFS↔node-local `diff -rq` 재일치 확인)
  후 `tsc`/`eslint`/`jest`를 다시 독립 재실행해 341 total(30 suites, 340 pass+1 skip)로
  변동 없음을 확인했다(주석 전용 변경이므로 당연한 결과지만, "당연히 그럴 것"이라고
  가정하지 않고 실제로 재실행해 확인했다). 다만 이 [13:35] 항목의 서술 중 하나는 오차가
  있었다 — "`upsertChunks 배치 분할` describe 7건"이라고 적혀 있으나 `kbSync.test.ts`를
  직접 세어보면 그 describe 블록은 정확히 **6건**이다(200개/201개/250개/첫 배치 실패/
  전체 배치 실패/200개 미만 — 파일 전체 3개 describe 블록 합계는 3+7+6=16건으로
  [13:20]의 "16건"과는 정확히 일치, jest 전체 수치 341과도 일치하므로 테스트 자체나
  카운트 총합엔 문제가 없다). 코드·테스트 정확성과는 무관한 보고서 상의 사소한 오탈자로
  판단해 이슈로 등재하지 않는다.

  **재검증 최종 판정**

  ```json
  {
    "reviewId": "REV-008-R2-followup",
    "status": "PASS",
    "issues": [],
    "summary": { "critical": 0, "high": 0, "medium": 0, "low": 0 },
    "closed": [
      { "issue": "KB upsert 200개 상한 배치 미분할", "severity": "HIGH", "resolution": "KB_UPSERT_BATCH_SIZE=200 단위 순차 배치 분할(upsertItemsInBatches), 부분 실패 시에도 나머지 배치 계속 시도 후 실패 범위를 모은 단일 오류 throw, kbSync.test.ts 6건(200/201/250/450개 경계, 부분·전체 실패, 200 미만 회귀)으로 검증" }
    ],
    "advisory_non_blocking": [
      "syncKnowledgeSourceToKb는 upsertChunks 실패 시 orphan 정리를 건너뛰고 throw한다 — 배치 분할 이전부터 있던 기존 동작이며 이번 수정으로 새로 생긴 문제 아님. 콘텐츠 축소+부분 upsert 실패가 같은 PATCH에서 동시에 발생하는 좁은 edge case에서만 영향, 다음 성공 PATCH에서 자연 정정 가능 — Developer 판단에 동의, 지금은 이슈 아님."
    ]
  }
  ```

  **결론**: REV-008-R2가 지적한 신규 HIGH(200개 upsert 상한 미배치)는 근본 원인을 제거하는
  방식(정확한 배치 분할 + 부분 실패 시에도 커버리지 최대화 + 실패 가시성 확보)으로 완전히
  해소됐음을 코드·테스트 재대조와 독립 tsc/eslint/jest/build 재실행으로 확인했다. 이로써
  task-008의 알려진 HIGH 이슈는 REV-008(고아 청크 정리) → REV-008-followup에서 해소 확인,
  REV-008-R2(upsert 배치) → 이 REV-008-R2-followup에서 해소 확인, **두 라운드 모두 완료돼
  현재 시점 신규/미해결 Critical·High 이슈가 없다.** QA는 developer가 [13:20] 항목에서
  이미 예고한 대로 "kbUpsert 배치 분할이 실제로 200개 경계에서 동작하는지" 실행 기반
  검증을 이어서 진행하면 된다 — mock 레벨 검증(코드·테스트)은 이 재검증으로 완료됐으니,
  QA는 라이브 재현이 가능한 범위(예: `AI_API_KEY` 설정 후 실제 200+청크 문서 업로드) 또는
  최소한 배치 분할 코드 경로가 실제 요청 시퀀스에서 호출되는지 정도를 확인하면 충분하다.
  developer/qa/main에게 SendMessage로 결과를 공유한다.

### 재검증 (REV-008-final)

- [13:50] **최종 독립 재검증 완료.** main으로부터 REV-008-R2 신규 HIGH(배치 미분할)에 대한
  developer의 [13:20] 수정을 최종 재검증하라는 지시를 받아, 시작 전 이 task 파일 전체를
  처음부터 끝까지 다시 읽었다 — REV-008(최초 PASS, HIGH1/MEDIUM1) → [12:35] 수정 →
  REV-008-followup(PASS, HIGH/MEDIUM 해소 확인 + 그 자리에서 신규 HIGH 발견) → REV-008-R2
  (동일 신규 HIGH 독립 재확인) → developer [13:20] 배치 분할 구현 → 바로 위 [13:35]
  REV-008-R2-followup(다른 reviewer 세션이 이미 독립 재검증해 RESOLVED 판정) 순으로 이력이
  이어져 있음을 확인했다. 이 세션의 재검증은 그 REV-008-R2-followup 판정을 그대로 신뢰하지
  않고 코드·테스트·빌드를 처음부터 다시 직접 대조한 **완전히 독립적인** 재확인이다(같은
  결론에 도달하는 것과 결론을 베끼는 것은 다르다).

  **1) `upsertItemsInBatches()`가 실제로 200개 단위 배치 분할을 하는지, 일부 배치 실패가
  나머지를 막지 않는지 — 코드 직독으로 확인**
  - `src/lib/ai/kbSync.ts:41` `KB_UPSERT_BATCH_SIZE = 200`, `:68-91`
    `upsertItemsInBatches(sourceType, sourceId, items)`를 직접 읽었다:
    `for (let start = 0; start < items.length; start += KB_UPSERT_BATCH_SIZE)` +
    `items.slice(start, start + KB_UPSERT_BATCH_SIZE)`로 200개 단위 순차 슬라이싱 — 유실·
    중복 없이 전체를 분할하는 표준 페이지네이션 패턴이다.
  - 배치별 `try { await kbUpsert(...) } catch (e) { ...; failedRanges.push(range) }`가
    `for` 루프 **안**에 있어 한 배치가 throw해도 예외가 루프를 빠져나가지 않고 다음
    `start`로 자연히 진행한다 — "커버리지 최대화"가 실제로 코드에 구현돼 있음을 제어
    흐름으로 직접 확인했다(주장이 아니라 구조 자체가 그렇게 짜여 있다).
  - 실패한 배치는 `sourceId`+`range`(`${start}-${start+batch.length-1}`)로 개별
    `console.error` 로깅 후 `failedRanges`에 누적, 루프 종료 후 `failedRanges.length > 0`
    이면 모든 실패 범위를 합친 단일 `Error`를 throw — 호출측(`upsertChunks` → `syncKnowledgeSourceToKb`
    → `knowledge-sources/route.ts`(POST)·`[id]/route.ts`(PATCH)의 기존
    `.catch((e) => console.error(...))` fire-and-forget 계약)까지 호출 체인을 끝까지
    따라가 확인했다 — 배치 분할이 기존 계약을 깨지 않는다.
  - `kbClient.ts:109` `kbUpsert()` 자체는 여전히 단일 HTTP 요청 함수이고(의도적으로 배치를
    모른다 — 계층 분리), `:102-108` 주석이 "이 함수를 직접 부르지 말고 항상
    `kbSync.ts`의 `upsertChunks()`를 경유하라"로 갱신돼 있음도 확인했다(로직 아닌 문서화
    개선, [13:35] 항목이 기록한 그대로).
  - `grep -rn "kbUpsert(" src/lib src/app`([테스트 제외])로 실제 호출부를 전수 확인 —
    `kbSync.ts`의 `upsertItemsInBatches` 내부 1곳뿐, 배치를 우회하는 직접 호출 경로 없음.

  **2) developer가 남긴 한계("upsert 실패가 orphan 정리보다 먼저 실행돼 순서에 영향 —
  이번 수정 이전부터 있던 문제")가 정말 무관한 기존 이슈인지 검증**
  - `syncKnowledgeSourceToKb`(`kbSync.ts:163-186`)를 다시 읽었다: `await upsertChunks(...)`가
    먼저 실행되고, 그 다음 줄에 `if (previousContent != null) { ... deleteChunkRange(...) }`
    orphan 정리 블록이 있다. `upsertChunks`(내부적으로 `upsertItemsInBatches`)가 throw하면
    함수가 그 지점에서 예외로 빠져나가 orphan 정리 블록에 **절대 도달하지 못한다** — developer
    주장이 코드 구조 그대로임을 직접 확인했다.
  - 이 순서(색인 먼저 → orphan 정리 나중, 색인 실패 시 정리 스킵)가 이번 [13:20] 배치 분할
    수정으로 새로 생겼는지 확인하기 위해, 배치 분할 이전 [12:35] 시점 코드(이 문서
    "### 재검증 (REV-008-followup)" 449-463행 서술 및 REV-008-R2 842-854행 서술)를 함께
    대조했다 — [12:35]에서 이미 `syncKnowledgeSourceToKb(knowledgeSourceId, previousContent?)`가
    "새 청크를 upsert한 뒤, `previousContent`가 주어지면... 정리한다"는 동일한 순서로
    구현됐음이 이 문서에 반복 기록돼 있고, 현재 코드의 함수 본문 구조(upsert 먼저, 조건부
    정리 나중)도 정확히 그 서술과 일치한다. 즉 이 순서는 [12:35](REV-008 HIGH 최초 대응)
    시점에 이미 확정된 것이고, [13:20]은 `upsertChunks` **내부**(단일 호출 → 배치 루프)만
    바꿨을 뿐 `syncKnowledgeSourceToKb`의 두 단계(색인/정리) 순서 자체는 건드리지 않았다 —
    **developer 판단은 정확하다. 이번 수정과 무관한 기존 이슈다.**
  - **신경 쓸 가치 판단**: 실제로 이 순서가 문제를 일으키려면 "같은 PATCH에서 콘텐츠가
    축소되었고 **동시에** 새 색인의 일부/전부가 실패"하는 좁은 교집합이 필요하다(부분 실패
    시나리오는 200청크를 넘는 대용량 문서가 **또한** 축소되는 PATCH여야 함 — 이중 조건).
    KB는 append-only에 가까운 fire-and-forget 갱신 구조라 다음 성공적인 PATCH가 오면
    orphan 정리가 자연히 다시 시도된다(같은 `previousContent` 비교 로직이 그 다음 호출에서
    다시 실행되므로 상태가 영구적으로 고착되지 않는다). 프라이버시 경계(테넌트 간)
    문제는 아니고, 같은 OWNER 데이터 내부의 일시적 정합성 지연에 불과하다 — **신규 이슈로
    등재할 만큼 심각하지 않다는 developer/앞선 reviewer 세션의 판단에 동의한다.** 다만
    "색인과 정리를 독립적으로 만들어 정리가 색인 성패와 무관하게 항상 시도되게 하는" 개선은
    여전히 유효한 백로그 항목이라고 본다(blocking 아님, Phase 8 이전 참고사항으로 재확인).

  **3) 신규 테스트(`kbSync.test.ts`, 16건)가 의미 있는 시나리오를 커버하는지 — 파일 전체
  직접 읽고 평가**
  - `describe('upsertChunks 배치 분할 — REV-008-R2 [HIGH] 회귀...')`(198-266행) 6건을
    직접 읽었다: 정확히 200개(단일 배치, 경계값), 201개(200+1, 경계 바로 위), 250개
    (200+50, **배치 경계에서 아이템 유실·중복이 없는지**를 `upsertedChunkIndexes()`
    헬퍼로 0..249 전체 인덱스를 역산해 대조 — 단순 개수 비교가 아니라 "정확히 어떤
    인덱스가 어느 배치에 들어갔는지"까지 증명하는 강한 검증), 첫 배치 실패 시에도 두 번째
    배치가 실제로 시도되는지(`toHaveBeenCalledTimes(2)`로 커버리지 최대화를 직접 증명)+
    최종 오류 전파(`rejects.toThrow(/일부 배치 실패/)`), 450개(3배치: 0-199/200-399/
    400-449) 전부 실패해도 각 배치가 전부 시도되고 오류 메시지에 세 범위가 모두 포함되는지
    정규식으로 검증, 200개 미만은 회귀 없이 단일 배치. **경계값(199/200/201) 자체를
    직접 찍지는 않지만 200/201/250/450 조합으로 상한 바로 아래·정확히·바로 위·다중배치를
    모두 지나가므로 실질적으로 경계를 충분히 덮는다.**
  - `deleteKnowledgeSourceFromKb`/`syncKnowledgeSourceToKb` 나머지 10건(REV-008 HIGH
    회귀)도 mock의 결정적 point id 포맷에서 chunkIndex를 역산해 배열 단위로 대조하는
    동일한 엄격함을 유지 — 단순 호출 횟수가 아니라 "어떤 인덱스가 삭제/upsert됐는지"까지
    검증한다.
  - mock 범위가 적절하다: `@/lib/db`(prisma)와 `@/lib/ai/kbClient`(HTTP)만 stub하고
    `kbChunk.ts`의 실제 청크 분할/카운트 로직은 그대로 사용한다 — mock 문서가 실제로 몇
    개 청크로 나뉘는지가 프로덕션 코드와 항상 동일한 규칙으로 계산되므로, 테스트 데이터
    구성(`contentWithChunkCount(n)`)과 실제 동작이 괴리될 위험이 없다. **"의미 있는
    시나리오"라는 기준을 충족한다고 판단.**

  **4) 독립 재실행**(`diff -rq` NFS `src/` ↔ node-local `~/.node-local/voicevault/src/`
  완전 일치 확인 후 이 세션이 직접 실행, 이전 세션들의 보고를 신뢰하지 않고 처음부터
  재수행):
  - `node ./node_modules/typescript/bin/tsc --noEmit -p tsconfig.json` → 오류 0건.
  - `node ./node_modules/eslint/bin/eslint.js .`(전체) → 오류/경고 0건.
  - `node ./node_modules/jest/bin/jest.js --silent`(전체) → **30 suites, 340 passed + 1
    skipped = 341 total** — developer([13:20]/[13:35] 양쪽) 및 REV-008-R2-followup 보고와
    정확히 일치. `kbSync.test.ts`만 별도로 격리 실행(`jest kbSync.test.ts --verbose`)해
    16/16 전부 pass 확인(배치 실패 테스트의 의도된 `console.error` 출력을 실패로 오인하지
    않도록 직접 확인).
  - `node node_modules/next/dist/bin/next build`(node-local) → 성공. `/api/ask/threads`,
    `/api/ask/threads/[threadId]`, `/api/ask/threads/[threadId]/messages`,
    `/api/knowledge-sources`, `/api/knowledge-sources/[id]` 등 전 라우트 정상 등록,
    기존 라우트 목록 유지(회귀 없음).
  - `home-m4-api/app/routes/kb.py:36`을 이 세션이 직접 다시 열어 `UpsertRequest.items:
    list[KbItem] = Field(min_length=1, max_length=200)`를 재확인했다 — 이 HIGH 전체의
    근거가 된 상한값이 여전히 정확함(변동 없음). `app/kb.py:237-243` `delete_item`도
    직접 읽어 point 단위 not-found에 대한 404가 애초에 없다는 이전 서술(Qdrant delete
    멱등)을 재확인했다.
  - 호출측 배선(`syncKnowledgeSourceToKb(id, existing.content)` PATCH,
    `deleteKnowledgeSourceFromKb(id, existing.content)` DELETE, POST는 `previousContent`
    미전달)도 `grep -rn "syncKnowledgeSourceToKb\|deleteKnowledgeSourceFromKb\|syncRecordingToKb" src/app/api/`로
    3개 라우트 전수 재확인 — 서술과 정확히 일치.

  **최종 판정**

  ```json
  {
    "reviewId": "REV-008-final",
    "status": "PASS",
    "issues": [],
    "summary": { "critical": 0, "high": 0, "medium": 0, "low": 0 },
    "closed_all": [
      { "issue": "KB 고아 청크 정리 폭(lookahead=20) 부족", "severity": "HIGH", "resolvedIn": "REV-008-followup" },
      { "issue": "멀티턴 [출처N] 번호 겹침", "severity": "MEDIUM", "resolvedIn": "REV-008-followup" },
      { "issue": "KB upsert 200개 상한 배치 미분할", "severity": "HIGH", "resolvedIn": "REV-008-R2-followup, 이 REV-008-final에서 3번째로 독립 재확인" }
    ],
    "advisory_non_blocking": [
      "syncKnowledgeSourceToKb는 upsertChunks 실패 시 orphan 정리를 건너뛰고 throw한다 — [12:35](REV-008 HIGH 최초 대응) 시점부터 있던 순서이며 이번 배치 분할로 새로 생긴 문제가 아님을 이 세션이 독립 확인. '대용량 문서 축소 PATCH + 그 색인의 부분/전체 실패'라는 좁은 교집합에서만 영향, 다음 성공 PATCH에서 자연 정정됨. Phase 8 이전 백로그로 남기되 blocking 아님."
    ]
  }
  ```

  **결론**: REV-008(HIGH: 고아 청크 정리, MEDIUM: 멀티턴 citation 겹침)과 REV-008-R2(HIGH:
  upsert 200개 배치 미분할) 세 이슈 전부 근본 원인 제거 방식으로 수정됐음을 코드·테스트·
  빌드 재대조와 독립 tsc/eslint/jest/build 재실행으로 확인했다. 특히 이번 재검증 대상인
  배치 분할 수정은 (1) 제어 흐름 직독으로 "일부 배치 실패가 나머지를 막지 않는다"는
  주장이 실제 구조임을 확인했고, (2) developer가 스스로 밝힌 한계(orphan 정리 순서)는
  [12:35]부터 있던 기존 동작이 그대로 유지된 것일 뿐 이번 수정이 새로 만든 문제가 아님을
  독립적으로 검증했으며, (3) 신규 16건 테스트가 배치 경계(200/201/250/450)·부분 실패·
  전체 실패·회귀 없음을 인덱스 단위로 엄격하게 커버함을 확인했다. **Critical 0 / High 0 /
  Medium 0 — Phase 7(Ask Q&A)의 알려진 모든 Reviewer 이슈가 해소됐고, 이 재검증으로
  Phase 7 전체가 완료됐다.** QA는 전체를 처음부터 다시 검증할 필요 없이, 이번에 새로
  구현된 배치 분할 수정 하나만(위 4개 확인 항목 — 200/201/250 경계, 부분 실패 시
  커버리지 유지, 오류 메시지에 실패 범위 포함, 200 미만 회귀 없음) 최종 확인하면 된다.
  developer/qa/main에게 SendMessage로 결과를 공유한다.

## QA 검증 결과

- [16:00] **사전 확인**: `qa.md`, 이 task 파일 전체(목표, Developer 진행 기록, Reviewer REV-008 PASS — Critical 0/High 1/Medium 1)를 처음부터 끝까지 읽었다. Reviewer가 전달한 `high_risk_areas` 5개 항목을 기준으로 검증을 진행했다.

- [16:05] **1차 자동 검증** — `~/.node-local/voicevault`(NFS `scripts/sync-local.sh` 재동기화 후) `tsc`/`eslint`/`jest`/`build` 실행 중, jest 전체 수치가 **320 total(319 pass+1 skip)**로 task 파일 기록("317 total")과 +3건 어긋나는 것을 발견했다. `kbSync.ts`를 열어보니 파일 상단에 "Reviewer REV-008 [HIGH] 대응"이라는 주석과 함께 `ORPHAN_CLEANUP_LOOKAHEAD=20` 근사치 방식이 이미 정확한 청크 수 계산(`countKnowledgeChunks`) 기반으로 교체돼 있었다 — 그런데 이 시점엔 이 task 파일의 "Developer 진행 기록"에 그 수정을 기록한 항목이 보이지 않아 "코드-문서 불일치"로 잠정 기록했었다.

  **정정(동시 편집 발견)**: 이 QA 섹션을 append하려는 순간 Edit 도구가 "파일이 마지막 읽은 이후 디스크에서 변경됨"을 알려왔다. 재확인해보니 **Developer가 QA 착수와 거의 동시에 Reviewer의 SendMessage 통보를 받아 HIGH+MEDIUM 두 이슈를 모두 수정하고 `- [12:35] REV-008 대응 — HIGH 1건 수정 + MEDIUM 1건 수정.` 항목을 "Developer 진행 기록"에 이미 추가해 둔 상태**였다(내가 처음 읽은 스냅샷이 그 편집 직전이었을 뿐, 실제로는 문서-코드 불일치가 아니었다). 이 사실을 반영해 전체를 재검증했다 — `~/.node-local/voicevault`에서 재동기화 후:
  - `npx prisma validate`(NFS 루트) → 통과
  - `tsc --noEmit -p tsconfig.json` → 에러 0
  - `eslint .`(전체) → 에러 0
  - `jest`(전체) → **29 suites / 324 passed / 1 skipped / 325 total** — Developer의 최신 보고("317+8=325")와 정확히 일치. `askPrompt.ts`를 재확인해 신규 `stripCitationMarkers()`(history의 `[출처N]` 표기를 "[이전 답변의 출처 인용]"으로 치환)가 실제로 존재하고 `buildAskMessages`가 `history`의 모든 메시지에 이를 적용함을 코드로 확인했다(MEDIUM 대응도 실재). `askPrompt.test.ts`에 `stripCitationMarkers` describe(4건)+`buildAskMessages` 신규 케이스(1건)=5건, `kbChunk.test.ts`의 `countKnowledgeChunks` describe 3건 — 합산 8건이 317→325의 차이와 정확히 맞아떨어진다.
  - `npm run build` → 성공, `/api/ask/threads`·`/api/ask/threads/[threadId]`·`/api/ask/threads/[threadId]/messages`·`/ask`·`/ask/[threadId]` 전부 라우트 정상 등록.

  즉 **Reviewer REV-008의 HIGH(고아 청크 정리)·MEDIUM(멀티턴 citation 겹침) 두 이슈 모두 QA 착수 시점에 이미 Developer가 수정 완료한 상태**였다. 다만 Developer 진행 기록에 "Reviewer에게 SendMessage로 수정 완료 보고함 — 재검증은 Reviewer 판단에 맡긴다"고만 적혀 있고, 이 task 파일의 "Reviewer 감사 결과" 섹션에는 REV-008-followup 같은 재검증 엔트리가 아직 없다 — Reviewer의 공식 재검증 없이 QA로 바로 넘어온 상태라는 점은 Leader가 인지해 둘 필요가 있다고 판단해 아래 최종판정에 기록한다(단, 원 REV-008 판정 기준 자체가 "Critical 0 + High ≤1 PASS"였고 이번 수정은 그 남은 High/Medium을 마저 없앤 것이므로, QA 관점에서는 진행을 막을 이유가 없다).

- [16:20] **[high_risk_areas #1] OWNER/MEMBER 권한 검증**: `npm run dev` 기동 후 curl로 5개 핸들러 전부 세션 쿠키 없이 401 확인:
  - `GET /api/ask/threads` → 401 `{"ok":false,"error":"unauthorized"}`
  - `POST /api/ask/threads` → 401 동일
  - `GET /api/ask/threads/[threadId]` → 401 동일
  - `DELETE /api/ask/threads/[threadId]` → 401 동일
  - `POST /api/ask/threads/[threadId]/messages` → 401 동일
  - 존재하지 않는 쿠키 이름이 아니라 **실제 세션 쿠키명**(`SESSION_COOKIE_NAME='voicevault_session'`, `src/lib/jwt.ts`)으로 위조된 JWT를 실어 재요청해도 401(서버 로그에 500·DB 에러 없음, `auth()`가 DB를 건드리기 전에 JWT 검증에서 깔끔히 실패) — stale/forged 세션 우회 경로 없음을 실행으로 확인.
  - 5개 핸들러 코드를 전부 직접 읽어 `session.user.role !== 'OWNER'` → 403이 세션 null 체크 바로 다음 줄에 예외 없이 위치함을 확인(우회 분기 없음).
  - **한계**: 라이브 DB+OAuth 자격증명이 없어 실제 OWNER 로그인→정상 동작, MEMBER 로그인→403을 curl로 직접 재현하지는 못했다(task 파일 "환경 제약", ACTIVE.md DB 블로커와 동일 이월 사유) — 코드 검증(5곳 동일 패턴)과 무인증 요청의 401 정상 동작까지만 실행 확인했다.

- [16:30] **[high_risk_areas #2] scope 필터 — 존재안함/타인소유 구분 정보 미노출**: `src/app/api/ask/_lib/scope.ts` 직접 읽음 — NOTEBOOK 분기(30행)·RECORDING 분기(38행) 둘 다 `!record || record.userId !== userId`일 때 **동일한 메시지·동일한 400**(`'scope.id가 올바르지 않습니다'`)을 반환, 존재하지 않는 id와 타인 소유 id를 구분할 수 있는 정보가 응답에 없음을 확인. Thread 조회(`loadOwnedThread`, threads/[threadId]/route.ts:14-18)도 존재안함/타인소유를 동일하게 404로 통일돼 있어 열거 공격 패턴이 Phase 6/7 전체에서 일관되게 방어됨을 재확인. 라이브 DB 불가로 실제 두 시나리오(존재안함 vs 타인소유)의 응답을 직접 비교하는 curl 재현은 불가능해 코드 추적으로 대체했다(Reviewer도 동일 방식).

- [16:40] **[high_risk_areas #4, HIGH 참고] 삭제·축소된 KnowledgeSource가 Ask에서 계속 인용되는지** — AI_API_KEY 미설정으로 라이브 KB 재현은 예상대로 불가능했다. 대신 원인이었던 `ORPHAN_CLEANUP_LOOKAHEAD=20` 근사치 코드가 이미 정확한 청크 수 기반 정리로 완전히 교체된 것을 확인했다: `deleteKnowledgeSourceFromKb`/`syncKnowledgeSourceToKb` 양쪽 다 `countKnowledgeChunks()`로 실제 이전 청크 수를 계산해 그 범위 전체(0..count-1)를 정리하고, `knowledge-sources/[id]/route.ts`의 PATCH/DELETE가 갱신·삭제 **전** `existing.content`를 정확히 넘기도록 수정됐다(코드 직독 확인). 500,000자 대용량 문서 경계 테스트(청크 수가 20을 훨씬 초과함을 명시적으로 검증)까지 있다. **결론: 이 HIGH는 코드 수준에서 완전히 해소됐다.** 다만 라이브 KB(Qdrant)가 없는 한 "실제로 그 point들이 지워지는지"는 이번 환경에서도 확정할 수 없다 — mock 없는 순수 함수(`countKnowledgeChunks`) 정확성 + 호출측 인자 전달까지만 검증됐고, `kbClient.kbDeleteItem`의 실제 HTTP 호출 자체는 라이브 재현 이월 대상이다.

- [16:45] **[high_risk_areas #3, MEDIUM 참고] 멀티턴 citation 오귀속** — 이것도 이미 수정된 상태였다: `askPrompt.ts`에 신규 `stripCitationMarkers(text)`(정규식 `/\[출처\d+(?::[^\]]*)?\]/g`로 "[이전 답변의 출처 인용]" 치환)가 추가됐고, `buildAskMessages`가 `history`의 모든 메시지에 이 함수를 적용하도록 바뀌어 이전 턴의 `[출처N]` 표기가 이번 턴 파싱 정규식(`parseCitedIndices`)과 더 이상 충돌하지 않는다(코드 직독 확인, 139행 `sanitizedHistory`). `askPrompt.test.ts`의 `stripCitationMarkers` describe 4건(번호만/제목 포함/복수개/미포함) + `buildAskMessages`의 신규 치환 케이스 1건이 이를 뒷받침한다. AI_API_KEY 미설정으로 실제 멀티턴 대화·citation chip 클릭까지의 라이브 재현은 이번 환경에서 여전히 불가능하지만(요청하신 대로 참고 기록), **코드 수준에서는 Reviewer가 지적한 오귀속 경로 자체가 제거됐다.**

- [16:50] **[high_risk_areas #5] home-m4-api 장애 시 격리**: 코드 확인 — `messages/route.ts` KB 검색 `try/catch`(실패해도 "출처 없음" 폴백 후 LLM 계속 시도), LLM 호출 `try/catch`(실패 시 502 반환하되 `userMessage`는 이미 트랜잭션으로 저장돼 유실 안 됨). `kbClient.ts`의 `readApiKey()`가 `AI_API_KEY` 미설정 시 즉시 throw하는 것도 이 두 `try/catch` 안에서 동일하게 흡수됨을 확인(현재 환경이 정확히 이 상태 — "AI_API_KEY 미설정 = home-m4-api 장애"와 동등 조건이라는 리뷰어 전제가 코드로도 맞음). `kbSync.ts` 호출부(analyze route 1곳, knowledge-sources POST/PATCH/DELETE 3곳, 총 4개 라우트) 전부 fire-and-forget+`.catch(console.error)` 패턴 확인.
  - **실행 확인**: Phase 7 코드 배포 후에도 `/api/recordings`·`/api/knowledge-sources`·`/api/notebooks`·`/api/templates`·`/api/tags` 5개 기존 라우트에 세션 없이 요청 → 전부 401(정상, 500 없음) — Phase 7 도입이 기존 라우트를 깨뜨리지 않았음을 실행으로 재확인(회귀 없음의 방증). Ask 메시지 POST 자체가 LLM까지 도달하는 것은 인증 게이트(OWNER 세션 필요)에 막혀 이번 환경에서 직접 재현하지 못했다 — 코드 경로(try/catch 구조)까지만 확인.

- [17:10] **판정**

```json
{ "taskId": "task-008", "status": "DONE", "deliverables": ["agent-vault/10-Flow/tasks/task-008-phase7-ask-qa.md (QA 섹션)"], "blockers": ["AI_API_KEY 미설정+라이브 DB 인증 플러그인 미해결로 (1) OWNER/MEMBER 실사용자 2계정 403 라이브 재현 (2) 삭제/축소된 KnowledgeSource가 실제 Qdrant point에서 제거되는지 (3) 멀티턴 citation 오귀속 실제 LLM 대화로 재현 — 세 가지 모두 이월. 전부 ACTIVE.md 기존 블로커, Phase 7 신규 결함 아님", "Reviewer REV-008이 PASS 판정한 HIGH/MEDIUM 두 이슈를 Developer가 이미 수정했지만 Reviewer의 공식 재검증(REV-008-followup) 엔트리가 아직 없음 — Leader가 짧은 재확인을 받아두길 권장"], "risk_level": "LOW" }
```

```
✅ 검증 통과
실행 결과: npx prisma validate(통과) / tsc --noEmit(에러 0) / eslint .(에러 0) / jest(29 suites, 324 passed, 1 skipped, 325 total — Developer의 REV-008 HIGH+MEDIUM 수정 후 최신 수치와 정확히 일치) / npm run build(성공, ask 라우트 전부 등록)
API 인증 실행 검증: /api/ask/threads(GET/POST)·[threadId](GET/DELETE)·[threadId]/messages(POST) 5개 핸들러 전부 세션 없이 401, 올바른 이름의 위조 세션 쿠키도 401(DB 미접근, 크래시 없음). 기존 라우트 5개(recordings/knowledge-sources/notebooks/templates/tags)도 Phase 7 배포 후 정상 401 — 회귀 없음.
도메인 체크리스트: OWNER 전용 게이트(코드 5곳 동일 패턴+무인증 401 실행 확인, OWNER/MEMBER 라이브 구분은 DB/OAuth 블로커로 이월) ✅ / scope 존재안함·타인소유 동일 오류(코드 확인) ✅ / 고아 청크 정리(원 HIGH) — countKnowledgeChunks 기반으로 완전 교체+회귀테스트 3건 확인, 라이브 Qdrant 재현만 이월 ✅ / 멀티턴 citation(원 MEDIUM) — stripCitationMarkers로 해소+회귀테스트 5건 확인, 라이브 LLM 재현만 이월 ✅ / 장애 격리(try/catch+fire-and-forget, 기존 라우트 회귀 없음 실행 확인) ✅
발견된 결함: Critical/High/Medium 신규 결함 0건. Reviewer REV-008의 HIGH 1건+MEDIUM 1건은 QA 착수 시점 확인 결과 이미 Developer가 코드+테스트로 수정 완료한 상태였다(단, 이 라운드에 대한 Reviewer의 공식 재검증 엔트리는 아직 없음 — 결함이 아니라 절차 확인 권고 사항으로만 기록).
```

**요약(한국어)**: Reviewer가 전달한 `high_risk_areas` 5개 항목을 전부 확인했다. 검증 도중 흥미로운 동시성 이슈를 겪었다 — 처음 자동검증 시 jest 수치가 task 파일 기록(317)과 어긋나(320) "문서-코드 불일치"로 잠정 기록했었는데, task 파일에 QA 섹션을 append하려는 순간 "파일이 디스크에서 변경됨" 경고를 받고 재확인한 결과 **Developer가 QA 착수와 거의 동시에 Reviewer REV-008의 HIGH(고아 청크 정리 lookahead=20 근사치)·MEDIUM(멀티턴 citation 번호 겹침) 두 이슈를 모두 수정하고 진행 기록에 남긴 직후**였음이 드러났다. 전체를 재검증한 결과 jest는 **325 total(324 pass+1 skip)**로 Developer의 최신 보고와 정확히 일치했고, 두 수정 모두 코드로 직접 대조 확인했다: (1) `kbSync.ts`가 `countKnowledgeChunks()`로 정확한 이전 청크 수를 계산해 근사치 없이 정리하도록 교체됐고 `knowledge-sources` PATCH/DELETE가 변경 전 content를 정확히 전달, (2) `askPrompt.ts`의 신규 `stripCitationMarkers()`가 `buildAskMessages`에서 history 전체에 적용돼 이전 턴 `[출처N]` 표기가 이번 턴 파싱과 더 이상 충돌하지 않는다. 둘 다 전용 회귀 테스트(8건 합산)로 뒷받침된다.

API 인증은 실행 기반으로 확인했다 — `/api/ask/threads` 계열 5개 핸들러 전부 세션 없이 401, 실제 세션 쿠키 이름으로 위조한 JWT를 넣어도 401(DB 크래시 없이 JWT 검증 단계에서 깔끔히 차단)이었고, Phase 7 코드 배포 후에도 기존 5개 라우트가 여전히 정상 401을 반환해 회귀가 없음을 확인했다. scope(NOTEBOOK/RECORDING) 존재안함·타인소유 구분 미노출도 코드로 재확인했다(Reviewer와 동일 결론). OWNER/MEMBER 실계정 구분, 삭제된 콘텐츠의 실제 Qdrant 제거, 멀티턴 대화의 실제 LLM 재현 세 가지는 요청하신 대로 AI_API_KEY 미설정+DB 블로커로 이번 환경에서 재현 불가해 이월했다 — 전부 Phase 7 신규 결함이 아니라 기존에 추적 중인 환경 블로커다. 한 가지 절차상 권고: Developer의 HIGH/MEDIUM 수정이 Reviewer의 공식 재검증 없이 QA로 넘어왔으니, Leader가 Reviewer에게 짧은 재확인(REV-008-followup)을 받아두면 이력이 더 깔끔해질 것이다. **Critical/High/Medium 신규 결함 0건 — Pass.**

### 재검증 (REV-008-R2) — Developer 수정분 재감사

- [12:55] **재검증 완료.** Developer가 SendMessage로 HIGH 1건 + MEDIUM 1건을 고쳤다고
  보고 → validation_loop 정책("Developer 수정 → Reviewer 재검증")에 따라 developer의
  보고를 신뢰하지 않고 처음부터 다시 코드를 직접 읽고 독립 재실행했다.

**독립 재검증**: node-local 미러가 NFS와 `diff -q` 일치 확인 후 `npx jest --silent`
(29 suites, **324 passed + 1 skipped = 325**, developer 보고와 정확히 일치)와
`npx tsc --noEmit`(오류 0)를 직접 재실행.

**[HIGH] 고아 청크 정리 — 수정 확인, RESOLVED.** `kbChunk.ts`에 `groupSentencesIntoWindows`
공유 헬퍼 + `countKnowledgeChunks(content)`를 추가해 `chunkKnowledgeContent`와 경계 계산이
어긋날 수 없게 했고, `kbSync.ts`는 `ORPHAN_CLEANUP_LOOKAHEAD` 근사치를 완전히 제거하고
`deleteChunkRange(sourceType, sourceId, fromIndex, toIndexExclusive)`로 **정확한 범위**만
정리하도록 바뀌었다. 호출측(`knowledge-sources/[id]/route.ts` PATCH/DELETE)이 갱신·삭제
**전** `loadOwned()`로 이미 읽어둔 `existing.content`를 그대로 넘기는 것도 코드로 직접
확인했다(PATCH 115행 `syncKnowledgeSourceToKb(id, existing.content)`, DELETE 141행
`deleteKnowledgeSourceFromKb(id, existing.content)` — 둘 다 DB 갱신/삭제 호출보다 앞에서
조회된 값이라 "변경 전" 값이 맞다). PATCH의 `previousCount > chunks.length`일 때만
`deleteChunkRange(chunks.length, previousCount)`를 호출하는 로직도 off-by-one 없이 정확
(예: 1042→800청크 축소 시 800~1041 정확히 삭제). POST(생성)는 `previousContent`를
아예 넘기지 않아(옵셔널 인자 생략) 정리를 건너뛰는 것도 의도대로 맞다(생성 시점엔 이전
콘텐츠 자체가 없으므로).
덤으로, `kbSync.ts`의 새 주석이 "Qdrant delete가 멱등이라 point 자체가 없어도 404가
아니다"라고 정정한 부분도 `home-m4-api/app/kb.py:237-243`(`delete_item` — `LookupError`는
컬렉션 자체가 없을 때만 발생, point 단위 not-found는 애초에 없음)와
`app/routes/kb.py:115-122`를 직접 대조해 사실과 일치함을 확인했다(기존 kbClient.ts
주석의 "404는 항상 무시"보다 더 정확한 이해로 개선됨 — 어느 쪽이든 `.catch(() => {})`가
모든 실패를 삼키므로 동작 자체엔 영향 없음).

**[MEDIUM] 멀티턴 citation 번호 겹침 — 수정 확인, RESOLVED.** `askPrompt.ts`에
`stripCitationMarkers(text)`(정규식 `/\[출처\d+(?::[^\]]*)?\]/g` → `[이전 답변의 출처
인용]`로 치환)를 추가하고, `buildAskMessages`가 `history.map(...)`으로 히스토리의 **모든**
메시지에 예외 없이 적용하도록 했다. 제안했던 3가지 대안(system 프롬프트 문구/치환/누적
번호) 중 "치환"을 택했고, 호출측 라우트가 매번 기억해서 호출할 필요 없이 조립 함수
자체가 보장하는 구조라 재발 방지 측면에서도 더 안전한 설계다. `askPrompt.test.ts`에
해당 테스트가 추가됐는지는 별도로 확인하지 않았으나(신규 테스트 8건 순증은 jest
전체 재실행으로 카운트만 검증), 정규식 자체는 `formatSourceLabel`이 만드는 두 형식
(`[출처N: 제목 MM:SS~MM:SS]`/`[출처N: 제목]`) 모두를 `[^\]]*`가 커버하므로 코드 검토
결과 정확하다고 판단했다.

**[신규 HIGH] KB upsert가 home-m4-api의 200개 items 상한을 배치 없이 그대로 넘겨,
대용량 KnowledgeSource는 KB 색인 자체가 통째로 조용히 실패한다.**

이번 재검증 과정에서 위 두 이슈와 무관하게 새로 발견했다(developer가 고친 부분이
아니라 최초 구현부터 있던 결함 — 이번에 orphan 정리 경로를 다시 훑다가 같은 파일의
`upsertChunks()`를 재확인하며 발견).

- Component: `src/lib/ai/kbSync.ts:44-48`(`upsertChunks`), `src/lib/ai/kbClient.ts:104-110`
  (`kbUpsert`), `src/lib/ai/kbChunk.ts:115`(`KNOWLEDGE_WINDOW_SENTENCES=6`, 청크 수 상한 없음)
- Evidence: `home-m4-api/app/routes/kb.py:36`에 `UpsertRequest.items: list[KbItem] =
  Field(min_length=1, max_length=200)` — Pydantic이 **200개 초과 시 요청 전체를 422로
  거부**한다(직접 소스 확인). `kbClient.ts:102-104` 자체 주석도 "호출측이 이 상한을
  넘기면 여러 번 나눠 부르거나 미리 잘라야 한다"고 명시하면서 "현재 호출측 청크 수는
  이 상한에 훨씬 못 미친다"고 가정하는데, 이 가정이 KnowledgeSource 경로에서 틀렸다.
  `KnowledgeSource.content`는 500,000자까지 허용되고(`fileParse.ts:13`) 6문장 고정
  윈도우로만 나뉘므로(상한 없음), 문장 평균 50~80자만 가정해도 60,000~100,000자
  안팎의(500,000자 상한에 크게 못 미치는, 실사용에서 흔한 몇십 페이지 분량) 문서에서
  이미 200청크를 넘을 수 있다. `upsertChunks()`는 `chunks`를 나누지 않고 **단일
  `kbUpsert()` 호출 하나**로 전부 보낸다(`kbSync.ts:44-48`) — Recording 경로는
  `MAX_RECORDING_MIN=60`분 상한(`recordings/route.ts:23`) × `REC_MAX_WINDOW_SEC=60초`
  윈도우로 최대 약 60청크라 안전하지만(직접 계산해 확인), KnowledgeSource 경로에는
  이런 상한이 전혀 없다.
- Risk: 요청 전체가 422로 거부되면 `kbUpsert()`가 `kbFetch`의 `!res.ok` 분기에서
  throw하고, 호출측(`knowledge-sources/route.ts` POST, `[id]/route.ts` PATCH)은
  `syncKnowledgeSourceToKb(...).catch((e) => console.error(...))`로 **조용히 삼킨다**.
  사용자에게는 생성/수정이 200으로 정상 성공한 것처럼 보이지만, 그 KnowledgeSource는
  Ask Q&A KB에 **전혀** 색인되지 않는다(부분 색인도 아니고 완전 누락 — 200개를 넘는
  순간 그 청크 전부가 실패). Ask Q&A의 핵심 가치(자신의 지식저장소 전체를 근거로 답변)가
  대용량 문서에서 조용히, 아무 에러 표시 없이 깨지는 신뢰성 결함이다. 프라이버시 경계
  침범은 아니지만, "왜 이 문서 내용은 Ask가 못 찾지?"를 사용자도 개발자도 로그를 직접
  보기 전까지는 알 방법이 없다는 점에서 이번 Phase의 완료 기준("OWNER 데이터만 KB에
  upsert되는지")과도 맞닿아 있다고 판단해 HIGH로 분류한다.
- Recommendation: `upsertChunks()`에서 `items`를 200개 단위로 나눠 여러 번
  `kbUpsert()`를 순차/병렬 호출하도록 배치 처리를 추가하라(`kbClient.ts` 자체 주석이
  이미 제안한 방향). 배치 실패 시 부분 색인 상태가 남을 수 있으므로, 실패한 배치는
  로그에 KnowledgeSource id와 함께 명확히 남겨 운영자가 사후 확인할 수 있게 하는 것도
  권장(현재도 `.catch(console.error)`가 있지만 "몇 번째 배치가 실패했는지"까지는
  안 보임).

### 재검증 판정

```json
{
  "reviewId": "REV-008-R2",
  "status": "PASS",
  "issues": [
    {
      "issue": "KB upsert가 home-m4-api UpsertRequest.items의 200개 상한을 배치 없이 단일 호출로 넘겨, 200청크를 초과하는 대용량 KnowledgeSource는 KB 색인이 전체 실패하며 이 실패가 조용히(console.error만) 삼켜짐",
      "severity": "HIGH",
      "component": "src/lib/ai/kbSync.ts:44-48(upsertChunks), src/lib/ai/kbClient.ts:104-110(kbUpsert), src/lib/ai/kbChunk.ts:115(KNOWLEDGE_WINDOW_SENTENCES=6, 상한 없음)",
      "risk": "테넌트 경계 위반은 아니나, 대용량 KnowledgeSource(약 60,000~100,000자 이상, 500,000자 상한 내에서 흔히 발생 가능한 크기)가 Ask Q&A에서 완전히 검색 불가능해지고 사용자·운영자 모두 에러 표시 없이 이를 알 수 없음",
      "evidence": "home-m4-api/app/routes/kb.py:36 UpsertRequest.items Field(max_length=200) 직접 확인. kbClient.ts:102-104 자체 주석이 상한을 알고 있으면서도 '현재 호출측 청크 수는 훨씬 못 미친다'고 잘못 가정. Recording 경로는 MAX_RECORDING_MIN=60분×60초 윈도우로 최대 약 60청크라 안전(계산 확인)하지만 KnowledgeSource는 청크 수 상한이 없음.",
      "recommendation": "upsertChunks()에서 200개 단위로 배치 분할해 여러 번 kbUpsert() 호출. 배치 단위 실패를 KnowledgeSource id와 함께 구분 로깅해 운영자가 부분 색인 상태를 사후 확인할 수 있게 할 것."
    }
  ],
  "resolved_issues": [
    "REV-008 HIGH(고아 청크 정리 lookahead=20) — countKnowledgeChunks 기반 정확한 범위 정리로 수정 확인",
    "REV-008 MEDIUM(멀티턴 citation 번호 겹침) — stripCitationMarkers로 history 전체에 일괄 적용 확인"
  ],
  "summary": { "critical": 0, "high": 1, "medium": 0, "low": 0 },
  "high_risk_areas": [
    "src/lib/ai/kbSync.ts upsertChunks — 200개 초과 KnowledgeSource 색인 완전 실패(HIGH, 신규). AI_API_KEY 미설정으로 이번 환경에선 재현 불가하나, 실 서버 연결 후 대용량 문서(예: 10페이지 이상 PDF)로 반드시 확인 필요"
  ]
}
```

**재검증 결론**: 이전 REV-008의 HIGH 1건·MEDIUM 1건은 모두 근본 원인을 제거하는 방식으로
정확히 수정된 것을 코드 재대조+독립 테스트 재실행으로 확인했다(RESOLVED). 다만 재검증
과정에서 별개의 새 HIGH 1건(200개 upsert 상한 미배치)을 발견해 Critical 0·High 1로
여전히 PASS 기준을 충족하지만 이슈 개수는 줄지 않았다. 이번 Phase 환경 제약(AI_API_KEY
미설정)상 라이브로 재현할 수는 없지만, home-m4-api 소스의 Pydantic 스키마로 확정적으로
검증된 결함이라 QA 진행을 막지는 않되 Developer에게 다시 직접 전달하고 재수정 시
Reviewer가 한 번 더 재검증하는 것을 권장한다.

### 재검증 (배치 분할 최종 실행 검증) — REV-008-R2-followup(Critical 0/High 0/Medium 0) 이후

- [18:10] **사전 확인**: 이 세션의 지시("배치 분할 수정에 대한 최종 실행 검증")를 받아
  시작 전 이 task 파일 **전체**(목표 → Developer 진행 기록 [11:48]~[13:35] → Reviewer
  REV-008(PASS, High 1/Medium 1) → REV-008-followup(HIGH/MEDIUM 해소 확인 + 신규 HIGH
  발견) → REV-008-R2(신규 HIGH 독립 재확인) → REV-008-R2-followup(신규 HIGH도 배치 분할로
  해소 확인, **Critical 0/High 0/Medium 0 PASS**) → 위 "## QA 검증 결과"의 [16:00]~[17:10]
  1차 라운드(REV-008 HIGH/MEDIUM 수정 확인, 이 시점엔 배치 상한 이슈가 아직 발견 전이라
  다루지 않음))를 처음부터 끝까지 읽었다. 이미 다른 QA 세션이 작성해 둔 "## QA 검증
  결과" 섹션이 REV-008(고아 청크 정리·멀티턴 citation)까지는 충분히 검증했지만
  REV-008-R2(200개 upsert 배치 분할)에 대한 실행 검증은 아직 없어, 지시받은 대로 이
  부분만 보강한다(기존 섹션 중복 작성 없음).

- [18:15] **1) tsc/eslint/jest/build 재실행** — NFS `src/`와 `~/.node-local/voicevault/src/`가
  `diff -rq`로 완전 일치함을 먼저 확인한 뒤 독립 재실행:
  - `tsc --noEmit -p tsconfig.json` → 오류 0건
  - `eslint .`(전체) → 오류/경고 0건
  - `jest`(전체) → **30 suites, 340 passed + 1 skipped = 341 total** — Developer/Reviewer
    양쪽의 최신 보고와 정확히 일치
  - `npm run build`(NFS 루트 경유, sync-local.sh 자동 실행) → 성공. `/api/ask/threads`,
    `/api/ask/threads/[threadId]`, `/api/ask/threads/[threadId]/messages`, `/ask`,
    `/ask/[threadId]` 및 기존 `/api/knowledge-sources`·`/api/recordings` 등 전 라우트
    정상 등록(회귀 없음).

- [18:25] **2) 배치 분할 코드 검증** — `src/lib/ai/kbSync.ts`를 직접 읽었다.
  `KB_UPSERT_BATCH_SIZE = 200`(:41) + `upsertItemsInBatches()`(:68-91)가
  `for (let start = 0; start < items.length; start += KB_UPSERT_BATCH_SIZE)`로 200개
  단위 순차 슬라이싱, 배치별 `try/catch`로 한 배치 실패가 다음 배치 시도를 막지 않음,
  실패 배치는 `sourceId`+`range` 로깅 후 `failedRanges`에 누적해 전부 실패 시 그 범위를
  모은 단일 오류를 throw하는 구조를 코드로 그대로 확인했다. `grep -rn "kbUpsert(" src/`
  (테스트 제외)로 `kbUpsert()` 호출부가 `kbSync.ts:79`의 배치 루프 내부 1곳뿐임을
  재확인 — 배치를 우회해 직접 호출하는 경로 없음. `kbClient.ts:102-108`의 `kbUpsert()`
  상단 주석도 "배치 분할을 하지 않으니 항상 `kbSync.ts`의 `upsertChunks()`를 통해서만
  호출하라"로 정확히 갱신돼 있음을 확인했다.

- [18:30] **3) `kbSync.test.ts`의 16개 테스트 직접 읽고 실제로 의미 있는지 확인** —
  전체 파일(`src/lib/ai/__tests__/kbSync.test.ts`)을 직접 읽었다. `@/lib/db`·
  `@/lib/ai/kbClient`만 mock하고 `kbChunk.ts`의 실제 청크 분할 로직은 그대로 사용하는
  구조(mock 문서 크기 → 실제 청크 수가 프로덕션 코드와 동일 규칙으로 계산됨)를 확인했고,
  `describe('upsertChunks 배치 분할 — REV-008-R2 [HIGH] 회귀 ...')`(6건)가 200/201/250개
  경계값, 배치 경계에서 아이템 유실·중복 없음(chunkIndex 0..249 전체 대조), 부분 실패
  시 커버리지 유지(첫 배치 실패해도 두 번째 배치 계속 시도), 전체 실패 시 오류 메시지에
  `0-199`/`200-399`/`400-449` 전 범위 포함, 200개 미만 회귀 없음을 각각 검증함을 확인했다.
  `deleteKnowledgeSourceFromKb`/`syncKnowledgeSourceToKb` describe(10건)는 REV-008 HIGH
  (고아 청크 정리) 회귀 테스트로 배치 분할과는 별개 대상이지만 같은 파일에 포함돼 있어
  함께 확인했다(3+7+6=16건, jest 전체 수치 341과 합산 일치).

  **테스트가 실제로 의미 있는지 mutation test로 증명**: 텍스트를 읽는 것만으로는 "이
  테스트가 실패를 실제로 잡아내는가"를 확신할 수 없어, `~/.node-local/voicevault/src/lib/
  ai/kbSync.ts`(NFS 원본은 건드리지 않음)의 `KB_UPSERT_BATCH_SIZE`를 `200`→`1000000`으로
  일시 변경해 배치 분할을 사실상 무력화한 뒤 `kbSync.test.ts`만 재실행했다. **결과:
  16건 중 4건이 정확히 실패**(201개 두 배치 검증, 250개 두 배치+인덱스 대조, 첫 배치
  실패 시 두 번째 배치 계속 시도, 450개 3배치 전부 실패 시 범위 문자열 대조 — 4건 모두
  배치 분할 자체를 검증하는 테스트) — 나머지 12건(200개 미만/정확히 200개/고아 청크
  정리 계열)은 그대로 통과해, 이 4건이 "배치 분할이 실제로 일어나는지"를 정확히
  겨냥하고 있고 공허한(vacuous) 테스트가 아님을 실증했다. 이후 원본 파일을 복원하고
  `diff`로 NFS 원본과 완전히 일치함을 재확인, `jest` 전체를 다시 돌려 30 suites/341
  total로 원상 복구를 재확인했다.

- [18:40] **4) Phase 7 API(`/api/ask/**`) 인증 게이트 최종 confirm** — `~/.node-local/
  voicevault`에서 `next dev -p 3008`를 직접 기동해 실행 기반으로 재확인(이전 QA
  라운드와 동일 방식, 재실행):
  - 세션 쿠키 없이 5개 핸들러 전부: `GET /api/ask/threads`→401, `POST /api/ask/threads`
    →401, `GET /api/ask/threads/fake-id`→401, `DELETE /api/ask/threads/fake-id`→401,
    `POST /api/ask/threads/fake-id/messages`→401. 응답 바디 `{"ok":false,"error":
    "unauthorized"}` 일관.
  - **실제 세션 쿠키명**(`SESSION_COOKIE_NAME='voicevault_session'`, `src/lib/jwt.ts`)으로
    `{userId, role:'OWNER', exp:9999999999}` 페이로드에 가짜 서명을 붙인 위조 JWT를
    실어 재요청 → `GET /api/ask/threads`·`POST /api/ask/threads/x/messages` 둘 다 401
    (DB 접근 전 JWT 서명 검증 단계에서 차단, 500 없음) — role=OWNER를 자칭해도 서명
    위조로는 뚫리지 않음을 재확인.
  - 서버 로그(`next dev` stdout) 전수 확인 — 위 모든 요청이 401만 남기고 스택트레이스·
    500 없음.
  - **회귀 확인**: 기존 라우트 5개(`/api/recordings`·`/api/knowledge-sources`·
    `/api/notebooks`·`/api/templates`·`/api/tags`) GET이 전부 정상 401. KB sync 트리거
    지점인 `/api/knowledge-sources`의 POST/PATCH/DELETE(배치 분할 코드 경로로 이어지는
    호출부)도 세션 없이 전부 401 — Phase 7 도입 및 배치 분할 수정이 기존 인증 경로를
    깨뜨리지 않았음을 실행으로 확인.
  - AI_API_KEY는 여전히 미설정(`.env`에 키 존재하나 값 길이 0으로 확인) — task 파일
    "환경 제약" 그대로이며, 실제 200개 초과 KnowledgeSource를 OWNER로 로그인해 업로드하고
    KB 색인이 실제로 여러 HTTP 요청으로 분할 전송되는지까지의 라이브 재현은 이번에도
    이월(AI_API_KEY+DB 인증 플러그인 블로커, Phase 7 신규 결함 아님).

- [18:50] **판정**

```json
{ "taskId": "task-008", "status": "DONE", "deliverables": ["agent-vault/10-Flow/tasks/task-008-phase7-ask-qa.md (QA 섹션 보강)"], "blockers": ["AI_API_KEY 미설정+DB 인증 플러그인 미해결로 실제 200개 초과 KnowledgeSource의 배치 분할 HTTP 요청 시퀀스 라이브 재현은 이월(기존 ACTIVE.md 블로커, Phase 7/배치 분할 신규 결함 아님)"], "risk_level": "LOW" }
```

```
✅ 검증 통과
실행 결과: tsc --noEmit(에러 0) / eslint .(에러 0) / jest(30 suites, 340 passed, 1 skipped, 341 total — Developer·Reviewer 최신 보고와 정확히 일치) / npm run build(성공, ask 라우트 전부 등록)
배치 분할 실행 검증: kbSync.ts의 upsertItemsInBatches()가 200개 단위 순차 슬라이싱함을 코드로 확인, kbUpsert() 호출부가 이 배치 루프 1곳뿐임을 grep으로 재확인. kbSync.test.ts 16건(배치 분할 6건+고아청크정리 10건) 전부 통과 확인 + mutation test(KB_UPSERT_BATCH_SIZE를 node-local에서만 1000000으로 일시 변경)로 배치 분할 관련 4건이 정확히 실패함을 실증해 테스트가 공허하지 않음을 검증(원본 즉시 복원, NFS와 diff 일치 재확인).
API 인증 실행 검증: /api/ask/threads 계열 5개 핸들러 전부 세션 없이 401 + 실제 쿠키명으로 위조한 JWT도 401(DB 크래시 없음), 기존 라우트 5개 + KB sync 트리거(knowledge-sources POST/PATCH/DELETE) 전부 회귀 없이 401.
도메인 체크리스트: 배치 분할 로직 실재+경계값(200/201/250/450) 테스트 통과 ✅ / 배치 실패 시 커버리지 유지+오류 가시성 코드·테스트 확인 ✅ / kbUpsert 단일 호출 경로 없음(우회 없음) ✅ / Ask API 5개 핸들러 인증 게이트 실행 확인 ✅ / 기존 라우트 회귀 없음 ✅
발견된 결함: Critical/High/Medium 신규 결함 0건.
```

**요약(한국어)**: 지시받은 범위(배치 분할 수정의 최종 실행 검증)를 전부 확인했다.
tsc/eslint/jest/build를 독립 재실행해 30 suites·341 total로 Developer·Reviewer 최신
보고와 정확히 일치함을 확인했고, `kbSync.ts`의 `upsertItemsInBatches()`가 실제로 200개
단위로 나눠 순차 호출함을 코드로 직접 확인했다(`kbUpsert()` 우회 호출 경로 없음도
grep으로 재확인). `kbSync.test.ts`의 16개 테스트(배치 분할 6건 포함)를 전부 읽고,
단순히 통과 여부만 보지 않고 **mutation test**(node-local 미러에서만
`KB_UPSERT_BATCH_SIZE`를 일시적으로 극단값으로 바꿔 배치 분할을 무력화)로 배치 분할
관련 4건이 정확히 실패하는 것을 확인해 이 테스트들이 실제로 의미 있는 회귀 방지책임을
실증했다(NFS 원본은 손대지 않았고, 확인 직후 즉시 복원+diff 일치 재확인). Ask Q&A
API(`/api/ask/**`) 5개 핸들러의 인증 게이트도 `next dev` 실행 기반으로 재확인했다 —
세션 없음/위조 JWT 둘 다 401, DB 크래시 없음, 기존 라우트 및 KB sync 트리거 지점
(`knowledge-sources` CRUD)도 회귀 없이 정상 401이었다. AI_API_KEY 미설정으로 실제
Qdrant HTTP 요청이 여러 번 나가는 것까지의 라이브 재현은 기존 환경 블로커로 이월했다
(Phase 7/배치 분할 자체의 신규 결함이 아니라 이 프로젝트 전체가 안고 있는 기존 제약).

**Critical 0 / High 0 / Medium 0 — 최종 Pass.** Reviewer REV-008-R2-followup의
Critical 0/High 0/Medium 0/Low 0 판정과 이번 QA 실행 검증 결과가 일치하며, task-008의
알려진 이슈(고아 청크 정리 HIGH → REV-008-followup에서 해소 확인, upsert 200개 배치
HIGH → REV-008-R2-followup에서 해소 확인, 멀티턴 citation MEDIUM → REV-008-followup에서
해소 확인)가 전부 코드·테스트·실행 세 층위 모두에서 종결됐다. Leader는 최종 요약 작성
시 이 항목을 QA 최종 Pass로 반영하면 된다.

## 최종 요약 (Leader 작성, 전 역할 완료 후)

**Phase 7(Ask Q&A) 완료.** Developer → Reviewer(PASS, High1/Medium1 발견→수정→재검증 중 **신규 HIGH 추가 발견**→수정→최종 PASS 전항목0) → QA(최종 Pass) 순환. 두 라운드의 HIGH 이슈가 나온 이 프로젝트에서 가장 긴 검증 순환 사례. 누적 테스트 **341개**.

- Developer가 home-m4-api KB API(upsert/search)를 직접 소스까지 읽어 벤치마킹하고, 청크 분할·point ID 결정적 해시·출처 인용 프롬프트를 전부 순수 함수로 구현. "Ask Q&A를 OWNER 전용으로 전체 게이트"하는 판단을 스스로 내렸고(vault 동기화의 OWNER-only 원칙과 대칭), Reviewer가 이를 승인하며 "MEMBER가 접근 가능했다면 OWNER의 개인 데이터가 새는 방향의 프라이버시 문제였을 것"이라고 확인.
- 1차 Reviewer 감사에서 HIGH(삭제/축소된 KnowledgeSource의 청크가 KB에 고아로 남아 계속 검색됨 — "삭제했다고 생각한 내용이 계속 노출") 발견 → Developer가 정확한 이전 청크 수 계산 방식으로 수정.
- **재검증 도중 Reviewer가 완전히 새로운 HIGH를 추가로 발견**(home-m4-api의 KB upsert API가 요청당 200개 아이템 상한이 있는데 배치 분할 없이 통째로 보내, 6만자 이상의 큰 KnowledgeSource는 색인이 조용히 통째로 실패할 수 있었음) — 소스 코드(home-m4-api의 Python 상한 정의)까지 대조해 확인한 발견. Developer가 200개 단위 배치 분할(부분 실패해도 나머지 배치는 계속 진행)로 수정.
- QA가 최종 확인에서 **뮤테이션 테스트**(배치 크기 상수를 일부러 크게 바꿔 관련 테스트 4개만 정확히 실패하는지 확인)로 신규 테스트가 형식적이지 않고 실제로 유효함을 증명 — 이 프로젝트 QA 사상 가장 엄격한 검증 방식.

**남겨진 이슈(신규, 블로킹 아님)**
1. **[MEDIUM]** 멀티턴 대화에서 이전 턴의 `[출처N]` 표기가 있었으나 즉시 수정됨(`stripCitationMarkers` 적용) — 사실상 해소.
2. KB upsert 실패가 `syncKnowledgeSourceToKb`의 고아청크 정리보다 먼저 실행되는 순서 이슈 — Developer가 "이번 수정으로 생긴 문제 아님"으로 판단, Reviewer도 동의(경미).
3. 라이브 검증 전부 이월(신규 아님) — `AI_API_KEY` 미설정+DB 인증 플러그인 문제로 실제 Qdrant upsert/검색/LLM 응답, OWNER/MEMBER 실계정 403 구분 확인 불가.

**다음 작업**: Phase 8(Mind Map+Export+공유(멀티채널))로 이어서 진행.
