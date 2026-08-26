---
task_id: task-007
title: "Phase 6 — 지식 API 게이트웨이 (ExternalApiKey, /v1/knowledge/search+publish)"
status: done
roles_involved: [leader, developer, reviewer, qa]
related_tasks: [task-004-phase3-knowledge-db, task-006-phase5-knowledge-source]
tags:
  - type/task
  - domain/external-api
  - domain/security
aliases:
  - phase6
  - 지식API게이트웨이
created: 2026-08-26
updated: 2026-08-26
---

## 목표 (Leader 작성)

승인된 설계 계획(`/home/brownjeon/.claude/plans/abundant-exploring-eich.md`, v5)의 Phase 6을 구현한다. [[task-006-phase5-knowledge-source]](Phase 5)까지 완료돼 있다.

Phase 6 범위: VoiceVault가 다른 프로젝트(BJJ 등, 특정 프로젝트 한정 아님)에게 데이터를 **API로만** 내보내고 받는 대외 게이트웨이. 계획서 "지식 API 게이트웨이" 절 그대로 — 코드 공유·DB 직접 참조 없음, "강한 커플링 원치 않음" 원칙.

**이 Phase는 도메인 설계(analyst)가 아니라 기존 검증된 패턴 벤치마킹 + 보안 구현이 핵심이라 analyst 단계를 생략하고 Leader → Developer → Reviewer → QA로 바로 진행한다.**

### 벤치마킹 대상 (반드시 실제 코드를 읽고 패턴을 따를 것, 복사 아님)

`home-m4-api/app/{routes/admin.py, auth.py, ratelimit.py, store.py}` — API 키 발급(`POST /admin/keys`, X-Admin-Token), 요청 인증(`X-API-Key` → 조회 → rate limit → 사용량 기록), scope 매칭(`collection_in_scope()`: `*`=전체, `prefix.*`=접두, 정확매치). MVP는 Redis 없이 MariaDB 카운터로 시작.

**중요 — home-m4-api에서 발견된 인프라 허점을 반복하지 말 것**: task-001 조사에서 `home-m4-api`의 `/v1/chat` KB 자동주입 경로가 `assert_collection_scope()`를 거치지 않아 scope를 우회할 수 있는 것으로 확인됐다(`kb.py`의 직접 검색 라우트만 scope 체크). VoiceVault의 `/v1/knowledge/search`·`/v1/knowledge/publish`는 **반드시 모든 코드 경로에서 예외 없이 scope 체크가 적용되도록 설계**하라 — "주 경로만 체크하고 보조 경로는 빠뜨리는" 실수를 반복하면 안 된다.

## Developer 담당

- **Prisma**: `ExternalApiKey` 모델은 Phase 0에서 이미 스키마에 존재(`keyHash`,`projectName`,`allowedNotebookIds`,`allowedTags`,`rpm`,`rpd`,`revokedAt`). 필요시 rate limit 카운터용 보조 테이블(`ExternalApiUsage` 또는 유사 — 분당/일당 카운트) 추가.
- `src/app/api/admin/keys/route.ts`: OWNER 세션 전용(`role==='OWNER'` 체크, 초대코드 게이트와 별개) — `{projectName, allowedNotebookIds?, allowedTags?, rpm?, rpd?}` → `ExternalApiKey` 생성. 평문 키는 **발급 응답에서만** 노출, DB에는 해시(`crypto.createHash('sha256')` 등)만 저장.
- `src/lib/knowledge-api/{apiKey.ts, rateLimit.ts}`: `X-API-Key` 헤더 검증 → 해시 조회 → `revokedAt` 체크 → rate limit(MariaDB 카운터, 분당/일당) → scope 매칭 함수(home-m4-api의 `collection_in_scope()`와 동일 사상 — notebookId/tag 버전으로).
- `src/app/api/v1/knowledge/search/route.ts`: `X-API-Key` 인증, query+notebook/tag 필터로 Recording+KnowledgeSource 통합 검색(Ask Q&A와 동일 검색 로직 재사용 — Phase 3의 FULLTEXT 검색 재사용 가능한지 확인). scope 밖 데이터 조회 불가를 **모든 필터 조합에서** 강제.
- `src/app/api/v1/knowledge/publish/route.ts`: `X-API-Key` 인증(write scope), 외부에서 온 데이터를 `KnowledgeSource(sourceType='EXTERNAL_PUBLISH', originRef=projectName)`로 저장(Phase 5의 KnowledgeSource 생성 로직 재사용 — 중복 감지도 동일하게 적용해야 하는지 판단해서 적용).
- 관리 UI: `src/app/(main)/admin/keys/**`(OWNER 전용, 키 발급/폐기/목록 — 평문 키는 발급 직후 1회만 표시).
- **단위 테스트**: scope 매칭 함수(`*`/`prefix.*`/정확매치), rate limit 카운터 로직을 mock 기반으로 검증.

## 완료 기준
- `npx tsc --noEmit`, `npm run build` 통과
- scope 매칭·rate limit 단위 테스트 통과
- `/api/admin/keys`는 OWNER만 접근 가능(MEMBER/비로그인 차단), `/v1/knowledge/*`는 세션이 아니라 `X-API-Key`로만 인증(세션 쿠키 없어도 유효 키면 동작해야 함 — 이 프로젝트 최초의 비-세션 인증 경로이므로 Reviewer가 특히 주의 깊게 볼 것)
- **scope 우회 경로가 정말 없는지**가 Reviewer 최우선 감사 항목
- Reviewer PASS(Critical 0 + High ≤1) → QA Pass

## Developer 진행 기록

<!-- - [HH:MM] 형식으로 append -->

- [08:50] **사전 확인**: `developer.md`, 이 task 파일 전체, home-m4-api `app/{routes/admin.py, auth.py, ratelimit.py, store.py, routes/kb.py, routes/chat.py}` 실제 코드, `prisma/schema.prisma`의 `ExternalApiKey` 실제 필드(`keyHash`/`allowedNotebookIds`/`allowedTags`/`rpm`/`rpd`/`revokedAt` — `userId` 필드는 없음, 아래 publish 설계에 영향), `src/lib/tags/autoTag.ts`·`src/lib/knowledge/dedup.ts`(순수 함수+DB접근 없음+userId 모름 컨벤션 확인), 기존 라우트 패턴(`api/search`, `api/knowledge-sources/{route.ts,[id]/route.ts,_lib/*}`), `src/lib/auth.ts`(세션 `role` 필드 확인), jest 컨벤션(`__tests__/*.test.ts`, `jest.mock('@/lib/db', ...)`) 전부 확인 완료. **home-m4-api 허점 재확인**: `routes/chat.py`의 `_gather_kb_context_for_chat`이 `kb.search()`를 직접 호출하면서 `assert_collection_scope()`를 한 번도 거치지 않음(라우트 데코레이터 `require_api_key`는 인증만, scope는 route 핸들러가 각자 호출해야 하는 구조라 빠뜨리기 쉬움) — 이 프로젝트는 `/v1/knowledge/*` 두 라우트 외 보조 경로 자체를 두지 않고, `apiKey.ts`/`scope.ts` 상단에 재발방지 설계 근거를 명시했다.

- [09:05] **Prisma 스키마 변경**(`prisma/schema.prisma`):
  - `ExternalApiKey`에 `canPublish Boolean @default(false)` 추가 — 스키마에 read/write 구분 필드가 없어 task가 요구한 "`/v1/knowledge/publish`는 write scope 필요"를 표현할 방법이 없었다. `Speaker.colorHex`/`Template.description`(task-002/003 developer 추가 전례)과 동일 권한 범위(developer.md "DB 변경 시 마이그레이션 동반")로 판단해 추가. 기본값 false(명시적 opt-in, default-deny 원칙과 일관).
  - `ExternalApiUsage` 모델 신규 추가(rate limit 카운터, `apiKeyId`+`windowType`(MIN/DAY)+`windowKey`(버킷 문자열) 복합 unique, `onDelete: Cascade`) — task 지시 "필요시 rate limit 카운터용 보조 테이블 추가" 그대로.
  - `KnowledgeSource`에 `@@fulltext([title, content])` 추가 — `/v1/knowledge/search`가 KnowledgeSource 본문도 검색해야 하는데 기존엔 인덱스가 없었음(참고: 실제 검색 구현은 아래에서 설명하듯 FULLTEXT가 아니라 Prisma `contains`를 채택해 이 인덱스를 현재는 실질적으로 안 쓴다 — 향후 FULLTEXT로 전환하거나 Ask Q&A(Phase 7)가 재사용할 것을 대비해 인덱스만 먼저 걸어둠. 순수 추가 인덱스라 `db push` 시 데이터 손실 위험 없음, task-004 전례와 동일 근거).
  - **라이브 DB 검증 불가**(ACTIVE.md에 기록된 기존 블로커, 이번 Phase에서 새로 발생한 문제 아님) — `npx prisma validate`만 실행해 통과 확인(문법·관계 무결성 검증), 실제 `db push`는 DB 인증 문제 해결 후 사용자/leader가 실행해야 함.

- [09:20] **`src/lib/knowledge-api/scope.ts`(scope 매칭 — home-m4-api `collection_in_scope()` 사상)**: `scopeAllows(value, allowed)`가 `*`/`prefix.*`/정확매치 + null·빈배열=무제한(home-m4-api `get_api_key()`의 하위호환 기본값과 동일 컨벤션, "동일 사상 벤치마킹" 지시를 문자 그대로 따름)을 구현. 이 프로젝트는 notebookId·tags 두 차원을 동시에 다뤄야 해서 `notebookInScope`/`tagsInScope`/`itemInScope` 합성 함수를 추가로 얹었다.

  **developer 재량 판단(Reviewer 확인 필요)**: `scopeAllows` 자체는 home-m4-api와 동일하게 "scope 배열이 비어있으면 무제한"이지만, `notebookInScope`/`tagsInScope`는 "scope가 실제로 제한돼 있는데 해당 항목에 notebookId/태그가 아예 없으면 default-deny(제외)"로 설계했다 — home-m4-api엔 이런 경우가 없다(요청마다 collection 문자열이 항상 존재). VoiceVault는 개인 녹음/지식이 대상이라 안전한 쪽(제외)을 택했지만, 이건 task 파일에 명시되지 않은 내 판단이라 Reviewer가 의도와 맞는지 확인해달라.

- [09:35] **`src/lib/knowledge-api/rateLimit.ts`**: `minuteWindowKey`/`dayWindowKey`(UTC, home-m4-api `strftime` 버킷과 동일 형식) + `decideRateLimit`(분당 우선 체크→일당 체크, `count > limit`일 때만 차단 — home-m4-api `check_rate_limit()`과 동일 임계값 비교)을 순수 함수로 분리하고, `incrementCounter`/`checkRateLimit`만 Prisma에 의존하게 했다(task "rate limit 카운터 로직을 mock 기반으로 검증" 요구를 만족하기 위한 구조). MariaDB엔 Redis `INCR`처럼 증가 후 값을 바로 돌려주는 명령이 없어, `INSERT ... ON DUPLICATE KEY UPDATE count = LAST_INSERT_ID(count + 1)` → 같은 커넥션에서 `SELECT LAST_INSERT_ID()`로 회수하는 MySQL/MariaDB 매뉴얼의 표준 원자적 카운터 트릭을 썼다(`prisma.$transaction`의 interactive transaction이 콜백 전체를 단일 커넥션에 고정한다는 Prisma 문서 보장에 의존). **알려진 한계**: Redis TTL과 달리 오래된 `ExternalApiUsage` 행이 자동 정리되지 않는다(cron 등 별도 정리 작업 필요 — MVP 범위 밖으로 스키마 주석에 기록해둠).

- [09:55] **`src/lib/knowledge-api/apiKey.ts`**: `generateApiKey()`(`vvk_`+`randomBytes(32).base64url`, `ShareLink.token`과 동일 예측불가 원칙) / `hashApiKey()`(sha256) / `verifyApiKey(rawKey)` — task 지정 순서(해시조회→revokedAt체크→rate limit) 그대로, rpm/rpd가 null이면 `DEFAULT_RPM=60`/`DEFAULT_RPD=5000`로 보정. **이 함수 하나가 `/v1/knowledge/*` 전체의 유일한 인증 진입점**이라는 걸 파일 상단 docstring에 명시(재발방지 설계 근거).

- [10:10] **`/api/admin/keys` (OWNER 전용)**: `_lib/guard.ts`의 `requireOwnerSession()`(세션 없음→401, `role!=='OWNER'`→403 — 초대코드 게이트와 별개)을 `route.ts`(GET 목록/POST 발급)와 `[id]/route.ts`(DELETE=소프트 폐기, `revokedAt` 세팅, `ShareLink`와 동일 컨벤션)가 공유. **평문 키는 POST 응답에서만 노출** — DB엔 해시만 저장하므로 home-m4-api처럼 이후 `key[:8]+...+key[-4:]` 프리뷰조차 제공할 수 없다(더 보수적인 설계, route.ts 주석에 이유 기록). `canPublish` 미지정 시 false(admin이 명시적으로 켜야 게시 허용).

- [10:30] **`/v1/knowledge/search`(GET)**: `verifyApiKey` → notebookId/tags 쿼리 파라미터 각각 scope 체크(§A/§B, 위반 시 즉시 403) → Recording+KnowledgeSource 후보를 Prisma `contains`로 넉넉히(최대 200건) 가져온 뒤 **§C/§D — DB에서 가져온 뒤에도 `itemInScope()`로 다시 필터링**(SQL where절의 notebookId 사전조건은 성능 최적화일 뿐 권한 근거가 아님, 이게 이 라우트의 최종 방어선). 결과를 createdAt desc로 병합·limit 적용.

  **재량 판단 1(Reviewer 확인 필요)**: task는 "Ask Q&A와 동일 검색 로직 재사용 — Phase 3의 FULLTEXT 검색 재사용 가능한지 확인"을 요구했는데, Ask Q&A(Phase 7)는 아직 구현되지 않아 재사용할 대상이 없었다. Phase 3 `/api/search`의 FULLTEXT+LIKE 폴백 raw SQL 재사용도 검토했지만, 대외 API는 admin이 임의로 지정한 notebook/tag scope 목록을 매 쿼리 동적으로 결합해야 해서 손으로 짠 FULLTEXT SQL에 스코프 조건까지 얹는 것보다 Prisma 타입세이프 `contains` 필터가 scope 우회 버그 여지가 훨씬 적다고 판단해 이쪽을 택했다. 대신 스니펫 생성은 Phase 3 `src/app/api/search/_lib/query.ts`의 `buildSnippet`을 그대로 import해 재사용했다(라우트 전용 `_lib/` 관례상 다른 라우트의 `_lib`을 cross-import하는 형태라 — Reviewer가 이 커플링이 괜찮은지, 공용 위치로 옮기는 게 나을지 판단해달라).

- [10:50] **`/v1/knowledge/publish`(POST)**: `verifyApiKey` → `key.canPublish` 체크(§0) → body 검증(title/content, `MAX_CONTENT_CHARS` 재사용해 500,000자 절단) → **notebookId 필수 + scope 체크가 notebook 존재 조회보다 먼저**(§A, scope 밖이면 그 notebook의 존재 여부조차 알려주지 않기 위함) → 태그는 scope 밖인 것만 조용히 드롭(§B, 전체 요청을 막지 않음) → Phase 5 `withUserLock('knowledge-dedup:'+userId, ...)` + `checkDuplicate` + `attachTagNames` + `knowledgeNoteBuilder` fire-and-forget를 **그대로 재사용**(락 키 문자열까지 동일하게 맞춰 내부 경로와 외부 게시 경로가 같은 사용자에 대해 함께 직렬화되도록 함).

  **재량 판단 2(Reviewer 확인 필요, 설계 공백을 채운 부분)**: `ExternalApiKey`엔 `userId`가 없어 게시된 `KnowledgeSource`를 누구 소유로 저장할지 스펙에 없었다. `notebookId`를 필수로 받아 그 notebook의 소유자(`Notebook.userId`)를 상속하는 방식으로 결정했다(scope 체크를 통과한 notebookId만 받으므로 임의 사용자에게 쓰기가 새지 않음). search는 notebookId가 선택인 것과 다르다 — 이 비대칭이 의도와 맞는지 확인 필요.

- [11:05] **단위 테스트**(`src/lib/knowledge-api/__tests__/{scope,rateLimit,apiKey}.test.ts`, 41건 신규): `scope.test.ts`는 `*`/`prefix.*`/정확매치/무제한 컨벤션 + `notebookInScope`/`tagsInScope`/`itemInScope`의 default-deny 조합 전부, `rateLimit.test.ts`는 UTC 버킷 키 포맷·`decideRateLimit` 경계값(`count===limit`은 허용, `count>limit`부터 차단)·분당 우선순위·"차단돼도 두 카운터 모두 항상 증가"를 `prisma.$transaction` mock으로 검증, `apiKey.test.ts`는 `verifyApiKey`의 4단계 순서(헤더없음→401 즉시 반환/DB조회 안함, 키없음→401, revoked→401, rate limit초과→429+retryAfterSec, 성공→ApiKeyContext 정규화(빈배열→null)) 전부 mock 기반으로 검증. 코멘트 안 `*/` 리터럴이 swc 파서에서 블록코멘트를 조기 종료시키는 걸 발견해(scope.test.ts 최초 작성 시) 표현을 바꿔 해결(문법 이슈, 로직 이슈 아님).

- [11:20] **`/admin/keys` UI**(`src/app/(main)/admin/keys/page.tsx`): 발급 폼(projectName/allowedNotebookIds/allowedTags 콤마입력+참고용 본인 노트북 목록/rpm·rpd/canPublish 체크박스) + 발급 직후 평문 키 1회 노출 배너(어디에도 영속 저장 안 함) + 목록(scope·한도·폐기여부 표시, 폐기 버튼). 403이면 "OWNER 계정만 접근할 수 있습니다" 메시지만 표시(이 프로젝트의 다른 페이지들처럼 페이지 자체는 인증하지 않고 API 401/403을 그대로 보여주는 기존 컨벤션 — `middleware.ts` 기반 페이지 가드는 이 프로젝트에 아예 없음을 확인 후 동일하게 따름). **린트 이슈 1건 발견·수정**: 처음엔 `loadKeys`를 컴포넌트 최상위에 정의해 `useEffect`와 생성/폐기 핸들러가 공유하게 짰더니 `react-hooks/set-state-in-effect`에 걸림(`NotebookDetail.client.tsx` 등 기존 페이지는 effect 로컬 함수만 쓰는 걸 확인) — effect 로딩은 로컬 함수+`cancelled` 가드로, 생성/폐기 이후 갱신은 API 응답으로 받은 데이터로 로컬 state를 직접 갱신하도록 재작성해 해결.

- [11:35] **검증**: `npx prisma validate`(통과) → `npx prisma generate` → `node ./node_modules/typescript/bin/tsc --noEmit`(에러 0) → `node ./node_modules/eslint/bin/eslint.js`(신규 파일 전체, 에러 0 — 위 린트 이슈 수정 후) → `node ./node_modules/jest/bin/jest.js`(전체 스위트, **24 suites / 268 passed / 1 skipped(기존 known skip) / 269 total** — 기존 227(+1 skip) 기준 신규 41건 정확히 증가, 회귀 없음) → `npm run build`(sync-local.sh 경유 `~/.node-local/voicevault`, Turbopack 컴파일 성공, `/admin/keys`·`/api/admin/keys`·`/api/admin/keys/[id]`·`/api/v1/knowledge/search`·`/api/v1/knowledge/publish` 라우트 전부 정상 등록 확인).

- [11:40] **최종 점검 — scope 우회 방지**: `/v1/knowledge/search`·`/v1/knowledge/publish` 둘 다 `verifyApiKey()`(유일한 인증 진입점) → 각 라우트의 모든 필터 분기(§A/§B)에서 `scopeAllows`/`notebookInScope` 호출 → search는 §C/§D에서 DB 조회 결과에 `itemInScope`를 다시 적용(사전 SQL 필터를 신뢰하지 않음)으로 이중 방어. home-m4-api형 "보조 경로가 scope 체크를 빠뜨리는" 우회는 이 두 라우트 외 다른 진입점을 아예 만들지 않아 구조적으로 발생할 수 없다. **남은 이슈**: (1) 위 "재량 판단" 2건(default-deny 조합, notebookId 필수 비대칭) Reviewer 확인 필요, (2) `buildSnippet` cross-route import 커플링 재검토 필요, (3) `ExternalApiUsage` 오래된 행 정리(cron) 미구현(MVP 범위 밖), (4) 라이브 DB 미검증(기존 블로커, 이번 Phase 신규 아님) — `db push`는 DB 인증 문제 해결 후 실행 필요.

## Reviewer 감사 결과

- [12:05] **독립 재검증(주장 그대로 믿지 않고 직접 실행)**: `~/.node-local/voicevault`에서 `node ./node_modules/jest/bin/jest.js src/lib/knowledge-api`(3 suites / 41 passed, developer 주장과 일치) 및 `node ./node_modules/typescript/bin/tsc --noEmit -p tsconfig.json`(에러 0) 재실행해 일치 확인. NFS↔node-local `knowledge-api/` 디렉터리 `diff -rq` 결과 차이 없음(동기화 최신).

- [12:10] **Strict Mode 공격 시나리오 직접 추적 — 대전제 확인**: `verifyApiKey()`가 `/v1/knowledge/*` 두 라우트 외 다른 진입점에서 호출되는지 전수 검색(`grep -rn verifyApiKey src/`) → search/publish 두 곳뿐. `middleware.ts`의 `matcher`가 `api` 전체를 제외(`/((?!api|_next/static|_next/image|favicon.ico).*)/`)함을 확인 — 즉 세션 쿠키 기반 미들웨어는 `/api/v1/knowledge/*`·`/api/admin/keys*`에 전혀 관여하지 않는다. 두 라우트 모두 `auth()`를 호출하는 코드가 없음(search/publish route.ts 전체에 `auth` import 자체가 없음) — 세션 쿠키가 있어도 `X-API-Key` 없이는 401, 세션이 이 라우트를 대신 통과시켜주는 경로도 없음. **developer 주장(유일한 인증 진입점, 세션 우회 불가 양방향)은 코드로 확인됨 — 이 부분은 PASS.**

- [12:20] **notebookId/tags 파라미터 생략 시 scope 스킵 여부 — 재현 코드 추적**: search에서 `notebookIdParam` 미지정 시 `notebookFilter = {}`이 되어 SQL 사전 필터는 없어지지만, §C/§D의 `itemInScope()`가 각 후보 row의 실제 `notebookId`/`tagNames`에 대해 항상 실행됨(§A/§B는 "요청 파라미터"에 대한 조기 거부일 뿐이고, §C/§D가 "응답에 실제로 포함되는 개별 항목"에 대한 최종 게이트라는 이중 구조를 코드로 확인) — 파라미터 생략으로 scope 체크 자체가 스킵되는 경로는 없음. `tags=*`처럼 값 쪽에 와일드카드를 넣어도 `scopeAllows`는 `allowed`(스코프 목록) 쪽에서만 `*`를 특별 취급하므로 우회되지 않음(코드 재확인, `scope.ts:20-32`). publish의 `notebookId` 필수 검증도 `if (!notebookId) return 400`으로 실제 강제됨을 확인. **이 세 가지 개별 우회 시나리오는 모두 방어됨.**

- [12:35] **[CRITICAL-1] 신규 발견 — `ExternalApiKey`에 `userId`가 없고, `search`/`publish` 어디에도 `userId` 필터가 존재하지 않아, scope가 "무제한"인 키는 발급자(OWNER) 본인 데이터가 아니라 이 VoiceVault 인스턴스에 가입한 모든 사용자(MEMBER 포함)의 데이터를 대상으로 동작한다.** `grep -n userId src/app/api/v1/knowledge/search/route.ts` 결과 0건 — `prisma.recording.findMany`/`prisma.knowledgeSource.findMany`의 `where`절에 사용자 경계가 전혀 없다. `src/lib/auth/oauth/users.ts:51-60`에서 초대코드만 통과하면 누구나 `role: 'MEMBER'`로 실제 가입해 자신만의 Notebook/Recording/KnowledgeSource를 갖는 것을 확인(즉 "미래 Phase 9 멀티테넌시"가 아니라 **현재 이미 활성화된 멀티유저 구조**). `scope.ts`의 `notebookInScope`/`tagsInScope` "무제한(null/빈배열)이면 임의의 notebookId/태그도 통과"는 테스트(`scope.test.ts:66-68`)로도 재확인되는 의도된 동작인데, admin UI(`admin/keys/page.tsx:217-222`)는 이 무제한 옵션을 "비우면 이 키가 모든 노트북에 접근할 수 있습니다"로 안내한다 — 이 문구가 암묵적으로 전제하는 "모든 (내) 노트북"이 실제로는 "이 배포 전체의 모든 사용자의 모든 노트북"이라는 것을 OWNER가 알 방법이 UI/코드 어디에도 없다. **재현 경로**: OWNER가 `allowedNotebookIds`/`allowedTags`를 비운 채(관리 UI가 정상 옵션으로 제공) 검색 전용 키를 bjj-trainning 프로젝트에 발급 → 그 키로 `/v1/knowledge/search?q=<임의어>`를 호출하면 OWNER 자신뿐 아니라 초대코드로 가입한 다른 MEMBER 사용자의 녹음 제목·전사 스니펫·지식노트까지 그대로 반환된다. `scope.ts` 파일 상단 주석이 "발급 시점에 실제로 채우는 것은 발급자의 책임"이라고 위험을 문서화했지만, 그 책임 소재 자체가 "내 데이터 전체 노출"이 아니라 "전체 사용자 데이터 노출"이라는 걸 모르고 쓴 전제라 완화책이 되지 못한다. **publish도 동일 결함**: `notebookId`가 scope를 통과하기만 하면(무제한이면 임의 notebookId 통과) `prisma.notebook.findUnique({where:{id:notebookId}})`가 소유자 제한 없이 조회되고 `userId: notebook.userId`로 그 notebook 실소유자(OWNER가 아닐 수 있는 임의 사용자) 계정에 `KnowledgeSource`를 생성·태그를 부착한다 — 임의의(또는 우연히 알게 된) notebookId 하나로 타인 계정에 쓰기가 가능하다. home-m4-api의 원 허점("보조 경로가 scope 체크를 빠뜨림")과는 다른 종류지만 동급 이상으로 심각한 재발이다 — "체크는 하지만 체크 대상 자체(테넌트 경계)가 애초에 스키마에 없다."
  - **component**: `prisma/schema.prisma`(`ExternalApiKey`, `userId` 필드 부재), `src/app/api/v1/knowledge/search/route.ts`(전체, `userId` 필터 없음), `src/app/api/v1/knowledge/publish/route.ts:94-98`(`notebook` 소유자 미검증 조회), `src/lib/knowledge-api/scope.ts`(무제한 분기)
  - **recommendation**: (a) 최소 조치 — `allowedNotebookIds`를 무제한(null/빈배열)으로 발급하는 것을 금지하고 항상 최소 1개 이상 명시 강제(`admin/keys/route.ts` POST 검증 추가), UI 문구도 "비우면 전체 허용"에서 "필수 입력"으로 변경. (b) 근본 조치 — `ExternalApiKey`에 `issuerUserId`(발급한 OWNER의 userId, 현재는 OWNER가 유일하게 발급 가능하므로 도입 비용 낮음) 필드를 추가하고 search/publish 양쪽 Prisma `where`에 `userId: issuerUserId`를 항상 포함시켜, notebookId/tags scope는 그 안에서의 "추가 제한"으로만 동작하게 재설계할 것 — 이게 되어야 "무제한 = 발급자 본인 데이터 전체 허용"이라는 코드 곳곳의 주석·UI 문구가 실제로 참이 된다.

- [12:50] **[CRITICAL-2] 신규 발견 — publish의 `checkDuplicate` 재사용이 `notebookId` scope와 무관하게 대상 사용자의 전체 KnowledgeSource(다른 노트북 포함)를 비교 대상으로 삼고, 매치 결과(id+title)를 응답에 그대로 반환한다.** `src/lib/knowledge/dedup.ts` 자체 문서화("노트북 무관 사용자 전체 KnowledgeSource가 비교 대상")는 Phase 5의 **세션 인증된 본인** 라우트에는 안전하지만(자기 자신의 다른 노트북을 보는 것뿐), Phase 6 publish는 **외부 API 키** 호출이라 전제가 깨진다. `publish/route.ts:109-113`이 `WHERE userId`(notebookId 무관)로 후보를 가져오고, `DedupMatch`(`dedup.ts:97-113`)는 `knowledgeSourceId`+`title`을 포함하며, 이게 그대로 `NextResponse.json({..., duplicateCheck: result.duplicateCheck})`로 나간다(`publish/route.ts:131,139`). **재현**: notebookId=`nb-A`(scope 허용)로 발급된 publish 키가, 실제로는 `nb-B`(scope 밖, 같은 사용자의 다른 비공개 노트북)에 있는 문서와 제목이 같거나 내용이 85% 이상 유사한 content를 publish 시도하면, 응답에 `nb-B`에 있는 문서의 `knowledgeSourceId`+`title`이 그대로 노출된다 — 그 notebookId 자체는 응답에 없지만, 제목+존재 여부만으로도 CRITICAL-1과 별개로 독립적인 scope 우회형 정보 유출이다(제목을 추측해가며 던지는 "오라클" 공격에 사용 가능).
  - **component**: `src/app/api/v1/knowledge/publish/route.ts:108-116`, `src/lib/knowledge/dedup.ts`(`checkDuplicate`/`DedupMatch`)
  - **recommendation**: publish 전용으로 후보 쿼리에 `notebookId: { in: <key가 허용하는 notebookId 집합> }`(또는 최소한 `notebookId: notebookId` 하나로) 필터를 추가해 dedup 비교 자체를 scope 안으로 좁힐 것. Phase 5 내부 라우트는 지금처럼 노트북 무관 비교를 유지해도 무방(그쪽은 진짜 본인 세션이므로).

- [13:00] **[HIGH] `tagsInScope`의 "태그 중 최소 1개만 매치해도 통과"(OR) 정책이 scope 밖 태그를 포함한 항목 전체를 통째로 노출한다 — 응답의 `tags[]`에 scope 밖 태그명까지 그대로 포함됨.** `scope.test.ts:88-90`이 `tagsInScope(['unrelated', 'project.bjj'], ['project.*'])` → `true`를 명시적으로 검증하는 걸 확인했고(의도된 동작), search route `§C/§D`에서 이 판정을 통과한 항목은 `tagNames`(요청 태그로 필터링되지 않은 **전체** 태그 목록)를 그대로 `tags: r.tagNames`로 응답에 싣는다(`search/route.ts:142,156`). **재현**: `allowedTags: ['public']`로 발급된 키가, 태그가 `['public', 'therapy-notes']`인 Recording을 검색하면 그 Recording 전체(제목·스니펫)와 함께 `tags: ['public', 'therapy-notes']`가 그대로 응답에 포함된다 — `allowedTags`가 걸러야 했던 민감 태그명(`therapy-notes`)까지 유출. 개인 녹음/지식을 다루는 이 프로젝트의 원칙(default-deny를 스스로 채택한 developer 판단, task-007 발급자 책임 강조)과 정면으로 배치된다.
  - **component**: `src/lib/knowledge-api/scope.ts:64-68`(`tagsInScope`), `src/app/api/v1/knowledge/search/route.ts:133-160`(§C/§D 응답 조립)
  - **recommendation**: 응답에 포함하는 `tags` 필드를 `filterByScope(r.tagNames, key.allowedTags)`로 한 번 더 걸러 "이 키가 볼 권한이 있는 태그만" 노출하거나, scope 판정 자체를 "요청 시 명시한 태그와의 교집합"으로 재정의할 것.

- [13:05] **[MEDIUM] `CANDIDATE_FETCH_CAP=200`이 scope 필터링 이전(전역 또는 notebookId 하나로만 사전 제한된 상태) `createdAt desc` 상위 200건에서 끊는다 — scope가 좁은 키가 오래된 항목을 찾으면 그 200건 안에 scope 매치 항목이 하나도 없어 조용히 빈 결과가 반환될 수 있다(절단 사실을 알리는 필드 없음).** CRITICAL-1(무제한 스코프 시 전 사용자 데이터가 후보 pool)과 결합하면 이 절단 폭이 특히 넓어진다. 보안 유출은 아니다(fail-closed 방향)만, 이번 Phase가 대외 API 계약이라 소비자 쪽에서 "결과 없음"과 "더 있는데 못 봄"을 구분 못 하는 게 신뢰성 문제가 된다.
  - **component**: `src/app/api/v1/knowledge/search/route.ts:31-32,84-127`
  - **recommendation**: scope가 제한적(notebookId/tags 중 하나라도 무제한이 아님)일 때는 SQL `where`에 `notebookId: { in: key.allowedNotebookIds }` 같은 사전 필터를 추가해 후보 pool 자체를 scope 안으로 좁히거나, 결과에 `truncated: boolean` 플래그를 추가.

- [13:10] **[MEDIUM] publish의 `tagNames` 배열에 개수 상한이 없다 — `canPublish` 키 하나로 한 번의 요청에 임의 개수의 신규 `Tag` 행을 대상 사용자 계정에 생성할 수 있다.** admin 발급 폼의 `parseScopeInput`(`admin/keys/route.ts:68-77`)은 `MAX_SCOPE_ITEMS=50` 상한이 있는데, `publish/route.ts:48-60`의 `parseTagNames`는 trim/dedup만 하고 개수 상한이 없다. rpm/rpd로 요청 빈도는 제한되지만 요청 1건당 payload 크기는 무제한이라 저빈도로도 대량 Tag 오염이 가능.
  - **recommendation**: `parseTagNames`에도 유사한 개수 상한(예: 50) 추가.

- [13:15] **[LOW] admin `POST /api/admin/keys`의 `parseScopeInput`이 50개 초과 입력을 조용히 잘라내고 OWNER에게 알리지 않는다.** fail-safe 방향(더 제한적으로 저장됨)이라 보안 이슈는 아니나, OWNER가 의도한 것보다 좁은 scope로 발급됐다는 걸 모를 수 있음.
  - **recommendation**: 잘림이 발생하면 응답에 `truncatedFields` 같은 경고 필드를 추가.

- [13:20] **Developer의 5가지 확인 요청에 대한 답변**
  1. **`ExternalApiKey.canPublish` 필드 추가** — 적절하다. read/write 구분이 스키마에 전혀 없었고 task가 명시적으로 요구한 기능이라 추가가 불가피했다. 기본값 `false`(명시적 opt-in)도 이 감사의 default-deny 원칙과 일치. **승인.**
  2. **`notebookInScope`/`tagsInScope`의 "scope 제한 있는데 항목에 값 없으면 default-deny" 판단** — 그 판단 자체(값이 없을 때 거부)는 이 프로젝트 원칙과 정확히 맞고 **승인**한다. 다만 이번 감사에서 그 옆에 있는 **다른** 판단(태그가 "여러 개 중 하나만 매치해도 허용"하는 OR 정책, 위 HIGH 이슈)은 default-deny 원칙과 어긋난다는 걸 새로 발견했다 — "값이 없으면 거부"는 맞았지만 "여러 값 중 일부만 매치해도 전체를 허용"은 같은 원칙의 허점이니 위 HIGH 권고대로 응답 단계에서 한 번 더 필터링할 것.
  3. **search에서 FULLTEXT 대신 Prisma `contains` 채택** — 판단 근거(손으로 짠 FULLTEXT SQL + 동적 scope 조합보다 타입세이프 필터가 scope 버그 여지가 적음)에 **동의**하며 MVP 트레이드오프로 수용 가능하다. 다만 그 대가로 생긴 `CANDIDATE_FETCH_CAP=200` 사전-스코프 절단 문제(위 MEDIUM)는 별도로 봐야 한다 — "FULLTEXT를 안 쓴 것"과 "절단 위험"은 별개 이슈이며 후자는 채택한 방식과 무관하게 존재했을 문제다.
  4. **publish의 `notebookId` 필수 + `Notebook.userId` 상속, scope 체크 → 존재확인 순서** — 순서(scope 체크가 조회보다 먼저)는 코드로 재확인했고 존재 유무 유출 방지 취지에 맞게 **정확히 구현됨**. search와의 비대칭(선택 vs 필수)도 논리적으로 타당하다(설계 자체는 승인). 그러나 이 설계가 전제하는 "notebookId scope 통과 = 안전"이라는 가정이 CRITICAL-1 때문에 성립하지 않는다 — `notebookId`가 무제한 scope를 통과하기만 하면 소유자가 누구든 그 계정에 쓰기가 된다는 게 이번 감사의 핵심 발견이다. **설계 판단 자체는 승인하되, CRITICAL-1 수정 없이는 이 설계의 안전성 전제가 깨져 있다는 점을 반드시 인지할 것.**
  5. **`buildSnippet`을 `/api/search/_lib/query.ts`에서 cross-import** — `_lib/`은 이 프로젝트 컨벤션상 라우트 전용(`query.ts` 자기 문서에도 "route.ts 명명 규칙에 걸리지 않는 `_lib/`에 둔다"고 명시)이라 다른 라우트가 이를 import하는 것은 컨벤션 위반이 맞다. 지금 당장 기능 결함은 아니지만(순수 함수라 결합 자체의 위험은 낮음), Phase 7(Ask Q&A)도 스니펫이 필요할 가능성이 높아 3번째 cross-import가 생기기 전에 `src/lib/search/snippet.ts` 같은 공유 위치로 옮기길 권고한다(MEDIUM, 차단 아님).

- [13:25] **판정**

```json
{
  "reviewId": "REV-007",
  "status": "FAIL",
  "issues": [
    {
      "issue": "ExternalApiKey에 userId가 없고 search/publish 어디에도 userId 필터가 없어, scope(allowedNotebookIds/allowedTags)가 무제한인 키는 발급자(OWNER) 본인 데이터가 아니라 이 배포에 가입한 모든 사용자(MEMBER 포함)의 데이터를 대상으로 검색/게시가 동작한다",
      "severity": "CRITICAL",
      "component": "prisma/schema.prisma (ExternalApiKey), src/app/api/v1/knowledge/search/route.ts (전체), src/app/api/v1/knowledge/publish/route.ts:94-98, src/lib/knowledge-api/scope.ts",
      "risk": "크로스 테넌트 데이터 전면 유출(search) 및 임의 사용자 계정으로의 쓰기(publish) — 초대코드로 실제 가입 가능한 MEMBER 사용자 데이터가 OWNER가 발급한 무제한 scope 키를 통해 전부 노출될 수 있음. 관리 UI가 무제한 scope를 '비우면 전체 허용'이라는 정상 옵션으로 안내하고 있어 실수로 발급되기 쉽다",
      "evidence": "grep -n userId src/app/api/v1/knowledge/search/route.ts → 0건. src/lib/auth/oauth/users.ts:51-60에서 초대코드만으로 실제 MEMBER 가입이 현재 활성화돼 있음을 확인. scope.ts의 notebookInScope/tagsInScope 무제한 분기(테스트 scope.test.ts:66-68)가 임의 notebookId/태그를 통과시킴. publish/route.ts:94 prisma.notebook.findUnique가 소유자 제한 없이 조회됨",
      "recommendation": "최소 조치: allowedNotebookIds 무제한 발급을 금지(최소 1개 이상 필수)하고 UI 문구 수정. 근본 조치: ExternalApiKey에 issuerUserId를 추가하고 search/publish 양쪽 Prisma where에 항상 userId 필터를 포함시켜 notebookId/tags는 그 안에서의 추가 제한으로만 동작하게 재설계"
    },
    {
      "issue": "publish의 checkDuplicate 재사용이 notebookId scope와 무관하게 대상 사용자의 전체 KnowledgeSource(다른 노트북 포함)를 비교 대상으로 삼고, 매치된 knowledgeSourceId+title을 응답에 그대로 반환한다",
      "severity": "CRITICAL",
      "component": "src/app/api/v1/knowledge/publish/route.ts:108-116, src/lib/knowledge/dedup.ts (checkDuplicate, DedupMatch)",
      "risk": "notebookId 하나로 올바르게 scope가 제한된 키라도, 같은 사용자의 다른(scope 밖) 노트북에 있는 문서의 제목+ID를 duplicateCheck.matches[]를 통해 알아낼 수 있음 — 제목을 추측해가며 존재 여부를 확인하는 오라클 공격에 악용 가능. CRITICAL-1과 독립적으로 발생하는 별개의 scope 우회",
      "evidence": "dedup.ts의 checkDuplicate가 WHERE userId(notebookId 무관)로 후보를 가져옴(publish/route.ts:109-113), DedupMatch에 knowledgeSourceId+title 포함, 이게 그대로 NextResponse.json(...duplicateCheck...)로 응답에 실림(publish/route.ts:131,139)",
      "recommendation": "publish 경로 전용으로 checkDuplicate 후보 쿼리에 notebookId 필터(키가 허용하는 notebookId 집합, 최소 요청받은 notebookId 하나)를 추가해 dedup 비교 자체를 scope 안으로 좁힐 것"
    },
    {
      "issue": "tagsInScope의 '태그 중 최소 1개만 매치해도 통과'(OR) 정책이, scope 밖 태그를 포함한 항목 전체(제목·스니펫·태그 목록 전부)를 통째로 노출한다 — 응답 tags[]에 scope 밖 태그명까지 그대로 포함됨",
      "severity": "HIGH",
      "component": "src/lib/knowledge-api/scope.ts:64-68 (tagsInScope), src/app/api/v1/knowledge/search/route.ts:133-160 (§C/§D)",
      "risk": "allowedTags=['public']로 발급된 키가 tags=['public','therapy-notes']인 Recording을 검색하면 전체 콘텐츠와 함께 'therapy-notes' 태그명까지 노출됨 — 개인 민감 데이터를 다루는 이 프로젝트의 default-deny 원칙과 배치",
      "evidence": "scope.test.ts:88-90이 OR 정책을 명시적으로 검증(의도된 동작 확인), search/route.ts:142,156이 r.tagNames(요청 태그로 필터링되지 않은 전체 목록)를 그대로 응답에 포함",
      "recommendation": "응답 tags 필드를 filterByScope(r.tagNames, key.allowedTags)로 한 번 더 걸러 이 키가 볼 권한이 있는 태그만 노출할 것"
    },
    {
      "issue": "CANDIDATE_FETCH_CAP=200이 scope 필터링 이전 상위 200건에서 끊겨, scope가 좁은 키가 오래된 항목을 찾으면 절단 사실 안내 없이 조용히 빈 결과가 반환될 수 있음",
      "severity": "MEDIUM",
      "component": "src/app/api/v1/knowledge/search/route.ts:31-32,84-127",
      "risk": "보안 유출은 아님(fail-closed)이나 대외 API 계약 신뢰성 문제 — CRITICAL-1(무제한 스코프 시 전 사용자 데이터가 후보 pool)과 결합하면 절단 폭이 더 넓어짐",
      "evidence": "recordings/knowledgeSources 쿼리 모두 take: CANDIDATE_FETCH_CAP, orderBy createdAt desc 후 §C/§D에서 scope 필터링 — 사전 SQL 필터는 notebookId 파라미터가 있을 때만 적용됨",
      "recommendation": "scope가 제한적일 때 SQL where에 notebookId in allowedNotebookIds 사전 필터 추가, 또는 응답에 truncated 플래그 추가"
    },
    {
      "issue": "publish의 tagNames 배열에 개수 상한이 없어 canPublish 키 하나로 한 번의 요청에 임의 개수의 신규 Tag를 대상 사용자 계정에 생성할 수 있음",
      "severity": "MEDIUM",
      "component": "src/app/api/v1/knowledge/publish/route.ts:48-60 (parseTagNames)",
      "risk": "admin 발급 폼(MAX_SCOPE_ITEMS=50)과 달리 개수 상한이 없어, rpm/rpd로 요청 빈도는 제한돼도 단일 요청 payload로 대량 Tag 오염 가능",
      "evidence": "parseTagNames가 trim/dedup만 하고 개수 상한 로직이 없음(admin/keys/route.ts:68-77의 slice(0, MAX_SCOPE_ITEMS)와 대조)",
      "recommendation": "parseTagNames에도 유사한 개수 상한(예: 50) 추가"
    },
    {
      "issue": "buildSnippet을 /api/search/_lib/query.ts에서 cross-import — 이 프로젝트 _lib/ 컨벤션(라우트 전용) 위반",
      "severity": "MEDIUM",
      "component": "src/app/api/v1/knowledge/search/route.ts:25",
      "risk": "기능 결함은 아니나(순수 함수) Phase 7(Ask Q&A)도 스니펫이 필요할 가능성이 높아 cross-import가 누적되면 암묵적 결합이 커짐",
      "evidence": "query.ts 자체 문서가 'route.ts 명명 규칙에 걸리지 않는 _lib/에 둔다'고 명시 — 다른 라우트가 import하는 걸 전제하지 않은 위치",
      "recommendation": "src/lib/search/snippet.ts 같은 공유 위치로 buildSnippet을 옮길 것(Phase 7 착수 전 권고, 차단 아님)"
    },
    {
      "issue": "admin POST /api/admin/keys의 parseScopeInput이 50개 초과 입력을 조용히 잘라내고 OWNER에게 알리지 않음",
      "severity": "LOW",
      "component": "src/app/api/admin/keys/route.ts:68-77 (parseScopeInput)",
      "risk": "fail-safe 방향(더 제한적으로 저장됨)이라 보안 이슈는 아니나 OWNER가 의도보다 좁은 scope로 발급된 걸 모를 수 있음",
      "evidence": "slice(0, MAX_SCOPE_ITEMS) 후 별도 경고 응답 필드 없음",
      "recommendation": "잘림 발생 시 응답에 경고 필드 추가"
    }
  ],
  "summary": { "critical": 2, "high": 1, "medium": 3, "low": 1 },
  "high_risk_areas": [
    "CRITICAL-1/2가 수정되기 전까지 QA는 /v1/knowledge/search·publish의 실제 기능 검증(체크리스트 실행)을 진행하지 말 것 — Developer 수정 후 Reviewer 재검증(REV-007-followup)까지 전체 재순환 필요",
    "재검증 시 반드시 실제로 2명 이상의 서로 다른 userId(OWNER 1 + MEMBER 1, 초대코드로 테스트 계정 생성)로 각자 Notebook/Recording을 만든 뒤, 한쪽이 발급한 무제한 scope 키로 다른 쪽 데이터가 검색/게시되는지 실행 재현할 것 — 이번 감사는 코드 추적으로 결함을 확정했으나 실제 DB 연동 재현은 라이브 DB 블로커로 못 함",
    "HIGH(태그 OR 노출)도 함께 고쳐졌는지 재검증 대상에 포함"
  ]
}
```

**요약(한국어)**: Critical 2건 발견 — 판정 기준상 **FAIL**. developer가 명시한 완료 기준("scope 우회 경로가 정말 없는지가 Reviewer 최우선 감사 항목")의 핵심 전제 자체에 구조적 결함이 있다: `/v1/knowledge/search`·`/v1/knowledge/publish` 두 라우트는 notebookId/tags 두 차원만 scope로 다루고 **사용자(테넌트) 경계를 아예 다루지 않는다** — `ExternalApiKey`에 `userId`가 없고 두 라우트 어디에도 `userId` 필터가 없다. 이 프로젝트는 이미 초대코드로 여러 MEMBER가 실제 가입해 각자 비공개 Notebook/Recording을 갖는 멀티유저 구조가 **현재** 동작 중이므로, OWNER가 관리 UI가 정상 옵션으로 제공하는 "scope 비우기(전체 허용)"로 키를 발급하면 다른 사용자의 녹음·지식이 그대로 대외로 노출/오염될 수 있다(CRITICAL-1). notebookId 하나로 scope를 제대로 좁힌 키라도, publish가 재사용하는 Phase 5의 `checkDuplicate`가 그 notebookId 범위를 무시하고 사용자 전체 KnowledgeSource와 비교해 매치된 문서의 제목+ID를 응답에 흘린다(CRITICAL-2, CRITICAL-1과 독립). 여기에 태그 scope의 OR 매칭이 허용되지 않은 태그명까지 노출하는 HIGH 1건, 검색 절단·publish 태그 개수 무제한·`_lib` cross-import 등 MEDIUM 3건·LOW 1건이 더 있다. **home-m4-api 재발방지 지시("보조 경로가 scope 체크를 빠뜨리는 실수") 자체는 정확히 지켜졌다** — search/publish 두 라우트 외 다른 진입점이 없고, 존재하는 두 라우트 안에서 notebookId/tags 체크가 빠지는 지점도 없다(§A~§D 전수 추적 확인, 세션 우회·파라미터 생략 우회·와일드카드 값 우회 전부 방어됨). 문제는 그보다 한 층 위에 있다 — **scope 모델 자체에 "테넌트 경계"라는 차원이 애초에 빠져 있어서, notebookId/tags 체크가 아무리 완벽해도 그 경계 밖의 데이터를 막지 못한다.** Developer의 5가지 확인 요청에는 전부 답했다(1·2·3·4 설계 판단은 승인, 다만 4는 CRITICAL-1이 그 설계의 안전 전제를 깨뜨린다는 점 명시; 5는 컨벤션 위반 인정, MEDIUM으로 기록). **QA 진행 금지** — CRITICAL 2건 수정 후 Reviewer가 처음부터 재검증(REV-007-followup)해야 한다. Developer에게 직접 이슈 리포트를 전달하고 Leader(main)에게 즉시 에스컬레이션한다.

- [13:40] **REV-007 FAIL 대응 — CRITICAL 2건 + HIGH 1건 수정(Leader 승인 방향: `ExternalApiKey.issuerUserId` FK 기반 테넌트 경계 도입).**

  **[CRITICAL-1] `issuerUserId` 테넌트 경계 추가**: `prisma/schema.prisma`의 `ExternalApiKey`에 `issuerUserId String`(+ `issuer User @relation`, `@@index([issuerUserId])`) 추가 — notebookId/tags scope와 별개로 **항상** 강제되는 사용자 경계. `ApiKeyContext`(`apiKey.ts`)에 `issuerUserId` 필드 추가, `verifyApiKey()`가 그대로 정규화 없이 전달(스코프 정규화 null/빈배열 처리와 무관하게 항상 값이 있어야 함). `/api/admin/keys` POST가 `issuerUserId: guard.session.user.id`로 **서버가 직접 채움**(body로 클라이언트가 지정 불가 — 지정 가능하면 경계 자체가 무의미해지므로 route.ts 상단에 이유 명시). `/v1/knowledge/search`(`route.ts` §T)와 `/v1/knowledge/publish`(`route.ts` §T)는 Recording·KnowledgeSource 쿼리 `where`에 `userId: key.issuerUserId`를 notebookId/tags 필터와 **별개로 항상** 포함시켜 SQL 단계에서부터 다른 사용자 데이터가 후보 pool에 들어오지 않게 막았다(§C/§D의 앱 레이어 `itemInScope` 필터와는 독립된 방어선 — 어느 한쪽이 실수로 빠져도 나머지가 막음). publish는 `notebook.userId`를 신뢰해 소유자를 "상속"하던 기존 방식을 버리고 `userId = key.issuerUserId`로 고정한 뒤, 그 notebookId가 실제로 이 사용자 소유인지(`notebook.userId === userId`) 재확인(§A2) — **존재하지 않는 경우와 다른 사용자 소유인 경우를 완전히 동일한 메시지("notebookId가 존재하지 않습니다", 400)로 응답**해 타인 소유 notebookId의 존재 여부 자체도 흘리지 않는다. 관리 UI(`admin/keys/page.tsx`) 문구도 "비우면 전체 허용"이 실제로는 "이 배포 전체"였던 오해를 "비우면 **내(발급자)** 모든 노트북 허용"으로 정정하고, "이 키는 항상 발급자 본인 데이터만 대상으로 합니다" 안내 문구를 추가.

  **[CRITICAL-2] publish dedup 후보를 notebookId로 좁힘**: `publish/route.ts`의 `checkDuplicate` 후보 쿼리를 `where: { userId }`에서 `where: { userId, notebookId }`로 변경(§C) — Phase 5 내부 라우트(`/api/knowledge-sources`)는 세션 인증된 본인이 자기 노트북 전체를 비교해도 안전하므로 그대로 두고, 이 외부 API 경로만 notebookId로 좁혔다(docstring에 Phase 5와의 차이 이유 명시).

  **[HIGH] 응답 tags 필드 재필터링**: `search/route.ts`에 `visibleTags(tagNames) = filterByScope(tagNames, key.allowedTags)` 헬퍼를 추가해 §C/§D 응답 조립 시 `tags: r.tagNames` 대신 `tags: visibleTags(r.tagNames)`로 교체(§E) — `tagsInScope`의 OR 정책(태그 하나만 매치해도 항목 통과)은 항목 노출 여부에 대해서는 그대로 유지하되(의도된 동작, scope.test.ts에서 이미 검증됨), 응답에 실제로 싣는 태그 이름 목록만 scope 안으로 다시 좁혔다.

  **MEDIUM 3건 중 2건 함께 처리**: (1) publish `parseTagNames`에 `MAX_TAG_ITEMS=50` 개수 상한 추가(admin 발급 폼의 `MAX_SCOPE_ITEMS=50`과 동일 값) — canPublish 키 1건으로 무제한 Tag 오염 방지. (2) search 응답에 `candidatesTruncated: boolean` 필드 추가(`recordings.length === CANDIDATE_FETCH_CAP || knowledgeSources.length === CANDIDATE_FETCH_CAP`) — CANDIDATE_FETCH_CAP=200에서 후보가 끊겼을 가능성을 소비자에게 알림. **(3) `buildSnippet` cross-import(`/api/search/_lib/query.ts` → 공유 위치 이전)은 이번 라운드에서 보류**했다 — task-004(Phase 3) 소유 파일과 그 테스트(`query.test.ts`)까지 함께 옮겨야 해서 다른 phase 파일에 손대는 범위가 커지고, Reviewer·Leader 모두 이 항목을 "차단 아님"으로 명시했다. Phase 7(Ask Q&A) 착수 시 세 번째 cross-import가 생기기 전에 처리하는 걸 백로그로 남긴다(LOW 1건 — admin scope 입력 잘림 무경고 — 도 동일하게 이번 라운드 범위 밖으로 보류, Leader 지시 범위에 없었음).

  **신규/수정 테스트**: `apiKey.test.ts`의 mock 데이터·기대값에 `issuerUserId` 반영(2건 수정). 신규 `search/__tests__/tenantBoundary.test.ts`(5건 — notebookId/tags 파라미터 유무와 무관하게 Recording·KnowledgeSource 쿼리 `where.userId`가 항상 `key.issuerUserId`인지 직접 검증 + HIGH 응답 tags 필터링 검증), `publish/__tests__/tenantBoundary.test.ts`(4건 — 타 사용자 소유 notebookId/존재하지 않는 notebookId가 동일한 400을 반환하고 `create`가 호출되지 않는지, 정상 케이스에서 저장 `userId`가 항상 `issuerUserId`인지, dedup 후보 쿼리에 `notebookId`가 포함되는지). 라이브 DB가 없어 실제 크로스 유저 재현은 불가능하므로(Reviewer도 동일 블로커 인지), Prisma 호출에 전달되는 `where` 절 자체를 mock으로 가로채 검증하는 방식을 택했다 — 이 필터가 실제로 있으면 MariaDB가 다른 사용자 row를 애초에 반환하지 않는다는 것이 곧 보장이 되므로, 이 라운드에서 가능한 최선의 검증이라 판단.

  **검증**: `npx prisma validate`(통과) → `npx prisma generate` → `tsc --noEmit`(에러 0) → `eslint`(신규/수정 파일 전체, 에러 0) → `jest` 전체(**26 suites / 277 passed / 1 skipped / 278 total** — 기존 268 + 신규 9건, 회귀 없음) → `npm run build`(Turbopack 컴파일 성공, 라우트 전부 정상 등록).

  **Reviewer에게 재검증(REV-007-followup) 요청**: CRITICAL-1(테넌트 경계, §T가 search·publish 양쪽 모두 존재하는지·우회 경로 없는지), CRITICAL-2(dedup notebookId 스코핑), HIGH(응답 tags 필터링) 3건 수정 확인 요청. 위 "MEDIUM 3건 중 2건 처리, 1건(`buildSnippet`)·LOW 1건은 보류" 판단도 Reviewer가 동의하는지 함께 확인 부탁.

## Reviewer 재검증 (REV-007-followup)

- [14:10] **독립 재검증(Developer 요약 그대로 믿지 않고 코드 직접 대조 + 자동검증 재실행)**: `prisma/schema.prisma`의 `ExternalApiKey.issuerUserId`(`issuer User @relation(fields:[issuerUserId], references:[id], onDelete: Cascade)` + `@@index([issuerUserId])`), `src/lib/knowledge-api/apiKey.ts`(`ApiKeyContext.issuerUserId` 추가 + `verifyApiKey`가 `row.issuerUserId`를 그대로 전달), `src/app/api/admin/keys/route.ts`(`issuerUserId: guard.session.user.id` — body 어디에도 클라이언트가 지정할 수 있는 경로 없음을 확인) 전부 코드로 직접 대조했다.

- [14:15] **CRITICAL-1 재검증 — search**: `search/route.ts:96,101,102,125,126`에서 `tenantFilter = { userId: key.issuerUserId }`가 `prisma.recording.findMany`/`prisma.knowledgeSource.findMany` 두 쿼리의 `where`에 `notebookFilter`와 별개로 항상 spread됨을 확인. notebookId 파라미터를 준 경우도 `...tenantFilter, ...notebookFilter`로 AND 결합되어(우선순위 무관하게 둘 다 적용) 사라지지 않는다. 신규 `search/__tests__/tenantBoundary.test.ts`(4건)를 직접 읽고 mock 검증 대상이 실제로 `call.where.userId`(Prisma에 전달되는 실제 인자)를 가로채는 방식임을 확인 — "구현이 아니라 테스트가 우회해서 통과"하는 유형이 아님. **재현 시나리오 직접 추론**: `allowedNotebookIds=null`(무제한)인 키로 notebookId 파라미터 없이 검색해도, SQL이 `WHERE userId='issuer-A' AND (...)`로 나가므로 다른 사용자(issuer-B) 소유 Recording/KnowledgeSource는애초에 DB에서 후보로 반환되지 않는다 — CRITICAL-1(search)이 실제로 닫혔다.

- [14:20] **CRITICAL-1 재검증 — publish**: `publish/route.ts:102`(`userId = key.issuerUserId`, notebook 조회 결과를 신뢰하지 않음) → `§A`(notebookId scope 체크, 조회 이전) → `§A2`(`!notebook || notebook.userId !== userId` → 동일한 400 "notebookId가 존재하지 않습니다")를 코드로 확인. **정보 유출 재확인**: "존재하지 않음"과 "다른 사용자 소유"가 정말 동일한 메시지·상태코드인지 코드 레벨에서 문자열 비교까지 확인했고(115행 한 줄로 두 분기가 합쳐짐), 신규 `publish/__tests__/tenantBoundary.test.ts`의 두 테스트(58-67행, 69-77행)가 이 두 케이스를 각각 재현해 `body.error`가 문자 그대로 동일함을 assert하는 것도 확인했다. `knowledgeSource.create`가 두 실패 케이스 모두에서 호출되지 않는 것도 mock으로 검증됨. **재현 시나리오**: `allowedNotebookIds=null`인 canPublish 키가 타인(issuer-B) 소유 notebookId를 넣어도 §A2에서 막혀 그 계정에 절대 쓰기가 안 됨 — CRITICAL-1(publish)도 닫혔다.

- [14:25] **CRITICAL-2 재검증**: `publish/route.ts:130` `prisma.knowledgeSource.findMany({ where: { userId, notebookId }, ... })` — Phase 5(`where: { userId }`만)와 달리 `notebookId`가 추가된 것을 확인. `publish/__tests__/tenantBoundary.test.ts:104-109`가 `expect(call.where).toEqual({ userId: 'owner-A', notebookId: 'nb-A' })`로 정확히 이 두 필드만 있는지(추가 필드 없이) 검증하는 것도 확인 — scope 밖 다른 노트북 문서가 dedup 비교 후보에 더 이상 들어오지 않는다. CRITICAL-2 닫혔다.

- [14:30] **HIGH 재검증**: `search/route.ts:149`(`visibleTags = (tagNames) => filterByScope(tagNames, key.allowedTags)`)가 §C/§D 응답 조립(161,175행)에서 `tags: r.tagNames`/`tags: k.tagNames` 대신 `tags: visibleTags(...)`로 교체된 것을 확인. `itemInScope`(항목 노출 여부, OR 정책)와 `visibleTags`(응답에 실을 태그 목록, scope로 재필터)가 서로 다른 관심사로 명확히 분리됐다 — 항목 노출 정책 자체를 안 건드리고 응답 필드만 좁힌 최소 변경이라는 점도 적절하다. `search/__tests__/tenantBoundary.test.ts:83-107`가 `tags=['public','therapy-notes']`인 항목이 `allowedTags=['public']` 키로 노출되긴 하되(§ OR 정책 유지 확인) 응답 `tags`는 `['public']`만 남고 `'therapy-notes'`가 없음을 정확히 재현·검증. HIGH 닫혔다.

- [14:35] **회귀 여부 — 이전 감사에서 PASS로 확인했던 지점들 재확인**: (1) `verifyApiKey()` 유일 진입점 원칙 불변(파일 상단 docstring에 REV-007 대응 내용만 추가, 함수 시그니처·흐름 변화 없음). (2) notebookId/tags 파라미터 생략 시 §C/§D 최종 게이트 구조 불변(§T가 그 앞에 한 겹 더 추가된 것뿐). (3) `middleware.ts`/`auth()` 미개입 구조 변화 없음(파일 자체를 안 건드림, 재확인 완료). (4) rate limit(`rateLimit.ts`)·admin OWNER 가드(`guard.ts`) 파일 변경 없음(diff 없음, 이번 라운드 영향 범위 밖) — 재검증 불필요하다고 판단.

- [14:40] **미해결 MEDIUM/LOW 처리 확인**: `candidatesTruncated` 플래그(search/route.ts:188,190) 추가 확인 — 이전 MEDIUM(사전 절단 미고지) 해소. `publish/route.ts:44,60-73` `MAX_TAG_ITEMS=50` 상한 추가 확인 — 이전 MEDIUM(태그 개수 무제한) 해소. `buildSnippet` cross-import 이전은 이번 라운드에서 보류(Developer 요약과 일치, 두 역할 모두 애초에 "차단 아님"으로 표시했던 항목이라 재순환 사유 아님) — 여전히 MEDIUM으로 백로그에 남긴다. admin `parseScopeInput` 잘림 무경고(LOW)도 이번 라운드 보류 — 그대로 백로그. **부가 확인**: admin UI 문구가 `allowedNotebookIds` 쪽은 "비우면 내 모든 노트북 허용"으로 정확히 정정됐으나(`admin/keys/page.tsx:217,222`), `allowedTags` 쪽 문구(236행)는 여전히 "비우면 전체 허용"으로 남아있어 문구상 일관성이 약간 부족하다 — 다만 실제 동작(테넌트 경계)은 태그 scope와 무관하게 이미 안전하므로 이건 신규 이슈로 세지 않고 사소한 문구 정합성 메모로만 남긴다(NEW-LOW, 차단 아님).

- [14:45] **독립 자동검증 재실행**(주장 신뢰하지 않고 직접 실행, `scripts/sync-local.sh`로 NFS→node-local 재동기화 후): `~/.node-local/voicevault`에서 `node ./node_modules/jest/bin/jest.js`(전체 스위트) → **26 suites / 277 passed / 1 skipped / 278 total**(Developer 주장과 정확히 일치, 회귀 없음), `node ./node_modules/typescript/bin/tsc --noEmit -p tsconfig.json`(에러 0), `node ./node_modules/eslint/bin/eslint.js src/lib/knowledge-api src/app/api/v1/knowledge src/app/api/admin/keys "src/app/(main)/admin/keys"`(0 problems), NFS 루트에서 `npx prisma validate`("schema is valid") 전부 재실행해 통과 확인.

- [14:50] **판정**

```json
{
  "reviewId": "REV-007-followup",
  "status": "PASS",
  "issues": [
    {
      "issue": "admin/keys 발급 폼에서 allowedNotebookIds 문구는 '비우면 내 모든 노트북 허용'으로 정정됐지만 allowedTags 문구는 여전히 '비우면 전체 허용'으로 남아있어 문구 일관성이 약함(실제 동작은 이미 테넌트 경계로 안전, 순수 UX 문구 이슈)",
      "severity": "LOW",
      "component": "src/app/(main)/admin/keys/page.tsx:236",
      "risk": "기능적 위험 없음 — issuerUserId 테넌트 경계가 allowedTags 값과 무관하게 항상 적용되므로 이 문구가 여전히 어색해도 데이터 유출로 이어지지 않는다. 다만 OWNER가 문구만 보고 오해할 여지는 남는다",
      "evidence": "admin/keys/page.tsx:217,222(정정됨) vs 236행(미정정) 대조",
      "recommendation": "236행 문구도 '비우면 이 키가 접근 가능한 모든 항목에 태그 제한 없이 적용됩니다' 등으로 다음 UI 손질 시 함께 정정(차단 아님)"
    },
    {
      "issue": "buildSnippet cross-route import(_lib 컨벤션 위반) — 이전 라운드부터 이어지는 미해결 항목, 이번 라운드도 보류",
      "severity": "MEDIUM",
      "component": "src/app/api/v1/knowledge/search/route.ts:35",
      "risk": "기능 결함 아님, Phase 7(Ask Q&A) 착수 전 정리 권고",
      "evidence": "REV-007 원 감사 항목 그대로, 변경 없음",
      "recommendation": "Phase 7 착수 전 src/lib/search/snippet.ts 등 공유 위치로 이전"
    },
    {
      "issue": "admin POST /api/admin/keys의 parseScopeInput이 50개 초과 시 조용히 잘라내고 경고 없음 — 이전 라운드부터 이어지는 미해결 항목",
      "severity": "LOW",
      "component": "src/app/api/admin/keys/route.ts:75-84",
      "risk": "fail-safe 방향이라 보안 이슈는 아님",
      "evidence": "REV-007 원 감사 항목 그대로, 변경 없음",
      "recommendation": "잘림 발생 시 응답에 경고 필드 추가(차단 아님)"
    }
  ],
  "summary": { "critical": 0, "high": 0, "medium": 1, "low": 2 },
  "high_risk_areas": [
    "QA는 실 DB 연동이 가능해지는 대로(라이브 DB 블로커 해소 후) issuer-A/issuer-B 두 명의 실제 사용자로 각각 Notebook/Recording을 만들고, issuer-A가 발급한 무제한 scope 키로 issuer-B 데이터가 search/publish 양쪽에서 절대 노출/오염되지 않는지 실행 재현할 것 — 이번 재검증은 Prisma where절 인자를 가로채는 mock 기반이라 실 DB 재현은 아직 없음",
      "MEDIUM(buildSnippet cross-import)·LOW 2건은 QA 진행을 막지 않으며, Phase 7 착수 전 또는 다음 정리 라운드에 처리해도 무방"
  ]
}
```

**요약(한국어)**: Critical 0 / High 0 → **PASS**. REV-007에서 발견한 Critical 2건(테넌트 경계 부재로 인한 크로스유저 검색 노출·publish 임의계정 쓰기, dedup 크로스노트북 제목 유출)과 High 1건(태그 OR 정책으로 인한 scope 밖 태그명 노출)을 Developer 요약을 그대로 신뢰하지 않고 스키마·두 라우트 코드·신규 테스트 8건을 전부 직접 대조해 재확인했으며, 세 건 모두 제가 이전에 권고한 방식(issuerUserId 테넌트 필터를 SQL where에 항상 강제, dedup 후보를 notebookId로 좁힘, 응답 tags를 filterByScope로 재필터)과 정확히 일치하게 수정됐다. 자동검증(jest 277 passed·tsc·eslint·prisma validate)도 전부 독립 재실행해 일치 확인했다. 회귀도 없다 — 이전에 PASS였던 인증 진입점 단일화, 파라미터 생략 우회 방지, 세션 우회 불가 구조는 이번 수정으로 건드리지 않았음을 재확인했다. 남은 항목은 MEDIUM 1건(`buildSnippet` cross-import, 이전부터 보류된 항목)·LOW 2건(admin scope 잘림 무경고, 태그 필드 문구 미정정)뿐이며 전부 차단 사유 아니다. **QA 진행 승인**. QA에게는 라이브 DB가 열리는 대로 실제 두 사용자 계정으로 테넌트 경계를 직접 재현 검증해달라고 요청한다(현재는 mock 기반 검증까지만 완료된 상태).

## QA 검증 결과

- [15:00] **사전 확인**: `qa.md`, 이 task 파일 전체(목표, REV-007 최초 FAIL 상세, Developer CRITICAL-1/2+HIGH 수정 기록, REV-007-followup PASS 상세)를 처음부터 끝까지 읽었다. 이번 Phase가 "테넌트 경계 없음 → 크로스유저 데이터 유출" Critical 2건이 최초 발견됐던 영역이라는 점을 감안해 재현 검증을 특히 꼼꼼히 진행했다.

- [15:05] **자동 검증 재실행(주장 신뢰하지 않고 직접 실행)** — `~/.node-local/voicevault`(NFS `scripts/sync-local.sh`로 재동기화 후):
  - `npx prisma validate`(NFS 루트) → `The schema at prisma/schema.prisma is valid 🚀`
  - `tsc --noEmit -p tsconfig.json` → 에러 0
  - `eslint .`(전체) → 에러 0
  - `jest`(전체) → **26 suites / 277 passed / 1 skipped / 278 total** — Developer·Reviewer 주장과 정확히 일치, 회귀 없음
  - `npm run build`(NFS→sync→node-local) → Turbopack 컴파일 성공, `/admin/keys`·`/api/admin/keys`·`/api/admin/keys/[id]`·`/api/v1/knowledge/search`·`/api/v1/knowledge/publish` 전부 라우트 정상 등록 확인
  - 전부 PASS, developer/reviewer 보고와 100% 일치.

- [15:15] **API 인증 실행 검증(`npm run dev` 기동 후 curl, 포트 3008)**:
  - `GET /api/admin/keys`(세션 쿠키 없음) → **401** `{"ok":false,"error":"unauthorized"}`
  - `POST /api/admin/keys`(세션 쿠키 없음, body `{"projectName":"evil"}`) → **401** 동일
  - `DELETE /api/admin/keys/fake-id-123`(세션 쿠키 없음) → **401** 동일
  - `POST /api/admin/keys`에 `{"projectName":"evil","issuerUserId":"attacker-controlled-user-id"}`처럼 `issuerUserId`를 body에 직접 주입 시도(세션 없음) → **401**(세션 가드가 body 파싱보다 먼저라 애초에 도달 안 함) — 코드 정적 확인(`route.ts`의 `CreateKeyBody` 인터페이스 자체에 `issuerUserId` 필드가 없고, `body.issuerUserId`를 읽는 코드가 어디에도 없음, `guard.session.user.id`만 사용)과 결합해 **클라이언트가 issuerUserId를 덮어쓸 방법이 없음을 실행+코드 양쪽으로 확인**.
  - `GET /v1/knowledge/search?q=test`(X-API-Key 헤더 없음) → **401** `{"ok":false,"error":"missing X-API-Key header"}`
  - `GET /v1/knowledge/search`(X-API-Key 헤더를 빈 문자열로 전달) → **401** 동일(빈 문자열도 `!rawKey`로 정확히 걸러짐 확인)
  - `POST /v1/knowledge/publish`(X-API-Key 헤더 없음) → **401** 동일
  - `GET /v1/knowledge/search`, `POST /v1/knowledge/publish`를 **조작된(존재하지 않는) X-API-Key**(`vvk_totally_fake_key_...`)로 호출 → **기대와 다르게 500** 발생. 서버 로그 확인 결과 `verifyApiKey()`가 `prisma.externalApiKey.findUnique()`를 정상적으로 호출까지는 갔으나 `Error querying the database: Unknown authentication plugin 'sha256_password'`로 DB 연결 자체가 실패해 `PrismaClientInitializationError`가 그대로 던져짐 — **ACTIVE.md에 이미 기록된 기존 DB 인증 플러그인 블로커이며, Phase 6에서 새로 발생한 결함이 아니다.** 이 경로가 "인증 미들웨어를 우회해서 500이 난 것"이 아니라 "정상적으로 DB까지 도달했는데 그 DB 연결 자체가 안 되는 것"이라는 걸 스택트레이스로 확인했다(`apiKey.ts:79` 그대로, scope 체크에 도달하기도 전 단계). **보안 결함 아님(fail-closed — 500이어도 데이터가 새는 방향이 아님)**, 다만 라이브 curl로 "조작된 키 → 401/403"을 직접 확인하는 건 이 블로커 때문에 불가능했다. 대신 `apiKey.test.ts`(`__tests__/apiKey.test.ts:50-71`)가 "키가 DB에 없으면 401" / "revokedAt 설정 시 401(rate limit 호출 안 함)"을 Prisma mock으로 정확히 검증하고 있음을 코드로 직접 읽어 확인 — 로직 자체는 검증됐고, 라이브 HTTP 확인만 인프라 문제로 이월한다.

- [15:25] **테넌트 경계 코드 재확인(라이브 DB 불가로 코드 추적 위주, task 지시대로)**:
  1. **`issuerUserId`가 세션값으로만 채워지는지**: `grep -rn issuerUserId src/` 전수 확인 → `admin/keys/route.ts:120`에서 `guard.session.user.id`로만 채워짐, `CreateKeyBody` 인터페이스(64-71행)에 `issuerUserId` 필드 자체가 없어 body로 덮어쓸 방법이 구조적으로 없다. **확인됨.**
  2. **search/publish의 Prisma where절에 `userId: key.issuerUserId`가 notebookId/tags 필터와 독립적으로 항상 걸리는지**: `search/route.ts:96` `tenantFilter = { userId: key.issuerUserId }`가 99-102행(`recording.findMany`)·123-126행(`knowledgeSource.findMany`) 두 쿼리 모두에 `...notebookFilter`와 별개로 항상 spread됨을 확인. `grep -n "prisma\.\(recording\|knowledgeSource\|notebook\)\." src/app/api/v1/knowledge/{search,publish}/route.ts`로 두 라우트의 **모든** Prisma 호출 지점(5곳: search 2곳, publish의 notebook 조회 1곳+dedup findMany 1곳+create 1곳)을 전수 나열해 빠진 경로가 없는지 확인 — publish는 notebook 소유권을 `§A2`(114행, `notebook.userId !== userId`)로 별도 재확인하는 구조라 where절에 직접 안 걸어도 동등하게 안전함을 확인. **확인됨.**
  3. **publish의 dedup 후보 쿼리가 notebookId로 좁혀졌는지**: `publish/route.ts:129-132` `prisma.knowledgeSource.findMany({ where: { userId, notebookId }, ... })` — Phase 5(`where: { userId }`만)와 달리 `notebookId`가 추가됨을 확인. **확인됨.**
  4. **search 응답의 tags가 scope로 재필터링되는지**: `search/route.ts:149` `visibleTags = (tagNames) => filterByScope(tagNames, key.allowedTags)`가 161·175행 응답 조립에서 `tags: visibleTags(...)`로 쓰임을 확인(원본 `tagNames`가 아니라 필터링된 값). **확인됨.**
  - 추가로 `grep -rn "verifyApiKey(" src/` 전수 검색 → `/v1/knowledge/{search,publish}/route.ts` 딱 두 곳뿐, 다른 진입점 없음을 재확인(REV-007-followup의 회귀 없음 주장과 일치).
  - `prisma/schema.prisma:315-340` `ExternalApiKey.issuerUserId`가 `String`(nullable 아님) + `User @relation(onDelete: Cascade)` FK로 스키마 레벨에서도 강제됨을 확인.

- [15:35] **단위 테스트 직접 읽기 — "9건의 테넌트 경계 회귀 테스트" 실질성 검증**:
  - `src/app/api/v1/knowledge/search/__tests__/tenantBoundary.test.ts`(5건): notebookId/tags 파라미터 유무와 무관하게 `recording.findMany`/`knowledgeSource.findMany`에 실제로 전달되는 `where.userId`가 항상 `key.issuerUserId`('owner-A')인지(파라미터 없을 때 2건, 있을 때 1건), 무제한 scope에서도 다른 사용자 id('owner-B')로 확장되지 않는지(1건), HIGH 회귀(태그 OR로 항목은 노출돼도 응답 `tags`엔 scope 밖 태그가 안 남는지, 1건) — **mock이 실제 Prisma 호출 인자(`mock.calls[0][0]`)를 가로채는 방식이라 "구현이 아니라 테스트가 우회해서 통과"하는 유형이 아님을 직접 확인**.
  - `src/app/api/v1/knowledge/publish/__tests__/tenantBoundary.test.ts`(4건): 타 사용자(`owner-B`) 소유 notebookId → 400 + `"notebookId가 존재하지 않습니다"`(존재하지 않는 notebookId와 완전히 동일한 문자열 assert, 1건씩 2건) + `create` 미호출 assert, 정상 케이스에서 저장되는 `userId`가 항상 `issuerUserId`인지(`toHaveBeenCalledWith(objectContaining({userId:'owner-A'}))`, 1건), dedup 후보 쿼리 `where`가 정확히 `{userId, notebookId}` 두 필드만인지(`toEqual` 엄격 비교, 1건).
  - 5+4=**9건 정확히 일치**, 각 테스트가 실제로 "다른 사용자 데이터 접근을 막는" 구체적 시나리오(무제한 scope + 타인 소유 자원)를 재현하고 있음을 확인 — 형식적 커버리지가 아니라 REV-007에서 지적된 정확한 공격 시나리오를 그대로 재현한 회귀 테스트다. **적절함.**
  - `src/lib/knowledge-api/__tests__/apiKey.test.ts`도 함께 읽어 `issuerUserId`가 scope 정규화(빈 배열→null)와 무관하게 항상 원본 그대로 전달되는지 검증하는 테스트(119-140행)까지 확인 — 이 테스트도 사실상 테넌트 경계 회귀 테스트의 연장선.

- [15:45] **판정**

```json
{ "taskId": "task-007", "status": "DONE", "deliverables": ["agent-vault/10-Flow/tasks/task-007-phase6-knowledge-api.md (QA 섹션)"], "blockers": ["라이브 DB 인증 플러그인 미해결로 (1) 조작된 API 키 호출 시 401/403 대신 500(코드는 정상 — 기존 블로커, Phase 6 신규 결함 아님) (2) issuer-A/issuer-B 실사용자 2명 크로스테넌트 실물 재현이 아직 불가 — 둘 다 ACTIVE.md 기존 블로커, DB 해소 후 재검증 권고"], "risk_level": "LOW" }
```

```
✅ 검증 통과
실행 결과: npx prisma validate(통과) / tsc --noEmit(에러 0) / eslint .(에러 0) / jest(26 suites, 277 passed, 1 skipped, 278 total, 회귀 없음) / npm run build(성공, 신규 라우트 5개 전부 등록) — developer·reviewer 보고와 전부 일치
API 인증 실행 검증: /api/admin/keys GET·POST·DELETE 세션 없이 401(3/3), body로 issuerUserId 주입 시도도 세션가드에 막혀 401, /v1/knowledge/search·publish 헤더 없음·빈 문자열 401(4/4). 조작된(존재하지 않는) X-API-Key는 기존 DB 블로커로 500(코드 경로는 verifyApiKey→DB조회 단계까지 정상 도달, scope 우회 아님 — apiKey.test.ts로 로직 검증 완료, 라이브 확인만 이월)
도메인 체크리스트: 인증/가입(해당없음, Phase6은 세션이 아닌 API키 경로) ✅ / 지식API게이트웨이 scope — issuerUserId 세션전용 채움 ✅, search/publish where절 테넌트필터 항상 강제 ✅, publish dedup notebookId 스코핑 ✅, search 응답 tags 재필터링 ✅, 테넌트 경계 회귀테스트 9건 전부 실질적 시나리오 커버 확인 ✅ / rate limit(라이브 DB 불가로 코드+단위테스트만, apiKey.test.ts 429 케이스 확인) ✅
발견된 결함: Critical/High 0건. 기존 추적 중인 DB 인프라 블로커(ACTIVE.md)로 인해 (1) 조작된 키 라이브 401/403 확인, (2) 실사용자 2명 크로스테넌트 실물 재현 두 가지만 이월 — Phase 6 자체 결함 아니므로 Pass 판정에 영향 없음
```

**요약(한국어)**: REV-007-followup PASS(Critical 0/High 0/Medium 1/Low 2) 이후 실행 기반 재검증을 완료했다. 최초 Critical 2건(테넌트 경계 없음)이 나왔던 영역이라 특히 꼼꼼히 봤다 — 자동검증(tsc/eslint/jest 277·278/build/prisma validate) 전부 직접 재실행해 developer·reviewer 보고와 정확히 일치함을 확인했고, `npm run dev`로 실제 서버를 띄워 curl로 인증 경계를 직접 두드렸다. `/api/admin/keys`(GET/POST/DELETE)는 세션 없이 전부 401이었고, body에 `issuerUserId`를 직접 주입해도 서버가 절대 읽지 않는다는 것도 코드+실행 양쪽으로 확인했다. `/v1/knowledge/search`·`/v1/knowledge/publish`는 `X-API-Key` 없이(빈 문자열 포함) 전부 401이었다. 유일한 아쉬운 점은 **조작된(존재하지 않는) API 키**로 호출했을 때 기대한 401/403이 아니라 **500**이 났다는 것인데, 원인을 서버 로그로 직접 추적한 결과 `verifyApiKey()`가 `scope` 체크에 도달하기도 전에 `Unknown authentication plugin 'sha256_password'`로 **DB 연결 자체가 실패**하는 것이었다 — 이건 ACTIVE.md에 이미 기록된 기존 인프라 블로커(Phase 6과 무관, 데이터가 새는 방향도 아닌 fail-closed)라 Phase 6의 결함으로 보지 않았고, 해당 로직(`키 없음→401`, `revoked→401`, `rate limit 초과→429`)은 `apiKey.test.ts`가 Prisma mock으로 이미 정확히 커버하고 있음을 코드로 확인했다. 테넌트 경계 코드는 4가지 확인 항목(issuerUserId 세션전용 채움/search·publish where절 항상 강제/publish dedup notebookId 스코핑/search 응답 tags 재필터링) 전부 grep+코드 직독으로 재확인됐고, Developer가 추가했다는 "9건의 테넌트 경계 회귀 테스트"도 파일을 직접 읽어 각각이 REV-007에서 지적된 정확한 공격 시나리오(무제한 scope+타인 소유 자원)를 재현하는 실질적 테스트임을 확인했다 — 형식적 커버리지가 아니었다. **Critical/High 결함 0건, Pass.** 남은 건 라이브 DB 블로커가 풀리는 대로 (1) 조작된 키의 401/403 라이브 확인 (2) issuer-A/issuer-B 실사용자 2명으로 크로스테넌트 실물 재현 — 둘 다 Reviewer도 동일하게 이월 권고했던 항목이라 신규 블로킹 사유가 아니다. Leader에게 Pass 보고.

## 최종 요약 (Leader 작성, 전 역할 완료 후)

**Phase 6(지식 API 게이트웨이) 완료.** Developer → Reviewer(1차 **FAIL**, Critical 2건 → 수정 → 재검증 PASS) → QA(Pass) 순환 전부 통과 — 이 프로젝트에서 처음으로 **FAIL 판정과 실제 재순환**이 발생한 사례. 누적 테스트 **277/278**.

- 이 Phase는 도메인 설계가 아니라 home-m4-api 벤치마킹+보안 구현이라 analyst 단계를 생략하고 바로 진행했는데, **결과적으로 이 판단이 정확히 이 Phase의 가장 큰 리스크(scope 우회)를 놓치지 않게 하는 데 도움이 됐다** — 대신 Reviewer가 Strict Mode로 그 역할을 했다.
- Developer 1차 구현은 home-m4-api의 알려진 허점(주경로만 scope 체크)을 반복하지 않으려고 scope 매칭 자체는 완벽하게 구현했지만, **더 근본적인 구조적 결함**(ExternalApiKey에 테넌트 경계가 아예 없어 scope="무제한" 키가 초대받은 다른 회원의 개인 데이터까지 노출할 수 있었던 것)을 놓쳤다. Reviewer가 이를 Critical 2건으로 잡아내 FAIL+에스컬레이션.
- 수정 과정에서 **두 developer 인스턴스가 동시에 같은 파일을 편집하는 충돌**이 실제로 발생했다 — 하나는 Leader의 초기 지시("OWNER 하드코딩")를, 다른 하나는 Reviewer의 원 보고를 직접 받아 독립적으로 판단한 더 나은 설계("issuerUserId FK 기반 테넌트 경계")를 따르고 있었다. Leader가 충돌을 발견해 한쪽을 대기시키고 더 견고한 설계(issuerUserId)로 방향을 통일 — 원래 Leader 지시를 스스로 철회하고 더 나은 아키텍처를 채택한 사례.
- Reviewer 재검증에서 Critical 2건+High 1건 전부 해소를 코드 직접 대조로 확인, QA가 실행 검증(curl 기반 인증경계, 9개 테넌트 경계 회귀테스트 실질성 확인)까지 마무리.

**남겨진 이슈(신규, 블로킹 아님)**
1. **[MEDIUM]** `buildSnippet`이 다른 라우트의 `_lib`에서 cross-import됨(컨벤션 위반) — Phase 7(Ask Q&A, 검색 로직을 더 많이 재사용하게 될 Phase) 착수 전 공유 위치로 정리 권장.
2. **[LOW×2]** admin scope 입력이 50개 초과 시 조용히 잘림(경고 없음), `allowedTags` UI 안내 문구가 `allowedNotebookIds`와 다르게 아직 미정정.
3. 조작된 API 키 호출 시 기대한 401/403 대신 500(DB 인증 플러그인 문제로 `verifyApiKey()`가 scope 체크 이전에 DB 연결 자체가 실패 — Phase 6 결함 아니고 fail-closed, 로직은 mock 테스트로 검증됨). 라이브 DB 해소 후 재확인 필요.
4. issuer-A/issuer-B 실사용자 2명으로 크로스테넌트 데이터 유출이 실제로 안 되는지 실물 재현은 DB 블로커 해소 후 필요(현재는 코드+mock 검증까지).

**다음 작업**: Phase 7(Ask Q&A)로 이어서 진행.
