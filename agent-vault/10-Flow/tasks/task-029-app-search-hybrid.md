---
type: task
id: task-029
title: 「검색」 메뉴(/api/search) 하이브리드(의미)검색 전환
status: done
created: 2026-09-02
tags:
  - type/task
  - domain/search
  - domain/knowledge-api
aliases:
  - 검색메뉴 의미검색
  - app-search-hybrid
---

# task-029 — 「검색」 메뉴 하이브리드 전환

## 0. 왜 이 task가 생겼나 (사용자 보고)

[[task-028-knowledge-api-semantic-search]]를 배포(`232908b`, 15:10)한 직후 사용자가
**"가드"는 조회되는데 "가드패스"는 조회가 안 된다"** 고 보고했다.

Leader 실측 결과 — **배포는 정상이었고, 고친 경로가 사용자가 보는 경로가 아니었다**:

| "가드패스" | 결과 |
|---|---|
| 화면 「검색」 메뉴 `/api/search` (LIKE+FULLTEXT) | **0건** |
| 대외 API `/v1/knowledge/search?mode=keyword` | 0건 |
| 대외 API `/v1/knowledge/search?mode=hybrid` | **2건** |

원문 실측: `"가드 패스"`(공백 있음) 1회 · `"가드패스"`(붙임) **0회**.
→ LIKE는 원리적으로 못 잡고, 의미검색은 잡는다. **하이브리드 자체는 정상 동작 중**이다.

**Leader 자기평가**: task-028 브리프에서 "`/api/search`(내부 메뉴) 개편은 이번 범위 밖"이라고
범위를 좁힌 것이 오판이었다. 사용자의 요구는 "저장되어 있는 데이터들에 대하여 의미검색"이었고
그 요구는 화면에서도 동일하게 성립한다. 사용자는 당연히 화면에서 확인한다.

## 1. 목표

`/api/search`를 `/v1/knowledge/search`와 **같은 하이브리드 사상**으로 전환한다.
`fuse.ts`·`semanticSearch.ts`를 그대로 재사용한다 — 두 경로가 다른 융합 로직을 갖게 되면
"화면과 API 결과가 왜 다르냐"를 영원히 디버깅하게 된다.

## 2. 범위 확정 (Leader 결정 — 스스로 넓히지 말 것)

### 2-1. 포함
- `src/app/api/search/route.ts` — semantic 레그 + RRF 융합 + degraded 강등
- `src/app/(main)/search/page.tsx` — mode 표시·degraded 안내·의미매치 표시
- `src/lib/knowledge-api/fuse.ts` — `pickSnippet`에 **선택적** 4번째 인자만 추가(§4-5)
- `src/lib/knowledge-api/semanticSearch.ts` — 로그 라벨 1단어(§4-6). 그 외 변경 금지

### 2-2. 제외 (근거 있음 — 재론 금지)
- **KnowledgeSource를 검색 메뉴에 포함하지 않는다.** Leader 실측 `knowledgeSource.count() = 0`
  (DB 전체). 지금 넣어도 화면상 차이가 0이고, 데이터가 없어 **검증 불가능한** 타입분기·
  링크분기 코드만 늘어난다. semantic 레그가 돌려주는 `knowledge:` 키는 **폐기**하고,
  폐기 건수를 로그에 남긴다. → 후속 F-2로 기록.
- 스키마 변경·신규 엔드포인트·Ask(`askPrompt.ts`) 변경 없음.
- 노트북/태그 필터 UI 추가 없음(검색 메뉴엔 원래 없다).

## 3. 반드시 지킬 불변식

1. **테넌트 경계** — semantic 후보 확인 쿼리 `where`에 `userId: session.user.id`가 **항상**
   들어간다. Qdrant payload에는 `userId`가 없다. 이게 빠지면 REV-007 CRITICAL의 세션판
   재발이다. (§T′ 사상: **Qdrant는 후보 생성기, DB가 권한 근거**)
2. **semantic이 죽어도 검색은 성공한다.** 화면 검색은 대외 API와 달리 "의미검색을 조건으로
   건 요청"이 아니다 → 503 금지. 항상 200 + keyword 결과 + `degraded` 안내.
3. **keyword-only 경로의 결과·순서는 기존과 완전히 동일**해야 한다(`mode=keyword` 및
   semantic 강등 시). 기존 FULLTEXT score desc / LIKE createdAt desc 그대로.
4. 질의문 `q`는 개인 데이터 — 로그에 남기지 않는다.

## 4. 설계 지시 (Developer)

### 4-1. 레그 실행
```
keywordPromise  : mode==='semantic' ? null : (기존 fulltext→like 폴백 로직 그대로)
semanticPromise : mode==='keyword'  ? null : runSemanticLeg(q, actor, undefined)
await Promise.all([...])   // 병렬 — semantic이 keyword를 지연시키지 않는다
```
`actor = { id: session.user.id, issuerRole: session.user.role }` — `SemanticLegKey` 타입이
이미 `{id, issuerRole}`이라 **시그니처 변경 없이 그대로 맞는다**. filter는 `undefined`
(검색 메뉴엔 notebook 파라미터가 없다).

`session.user.role !== 'OWNER'`면 `runSemanticLeg`가 `SEMANTIC_NOT_INDEXED_FOR_ISSUER`로
스킵한다 — `syncRecordingToKb`가 OWNER 소유만 색인하기 때문이며(**설계상 정상**), MEMBER
사용자는 keyword 전용으로 조용히 강등된다.

### 4-2. semantic 후보 DB 확인 (§T′)
```ts
const recIds = [...sem.grouped.keys()].filter(k => k.startsWith('recording:'))
                                      .map(k => k.slice('recording:'.length))
prisma.recording.findMany({ where: { id: { in: recIds }, userId: session.user.id }, take: 50, select: {...기존 select와 동일...} })
```
`recIds.length === 0`이면 쿼리 자체를 건너뛴다.

### 4-3. 응답 계약
- `mode`의 의미를 **전체 유효 모드**로 바꾼다: `'hybrid' | 'semantic' | 'keyword'`
- `keywordMode` 신규: `'fulltext' | 'like' | null` ← 기존 `mode`가 갖던 진단 정보를 여기로 옮긴다
- 결과 항목: 기존 필드 전부 유지(`recordingId` **삭제 금지** — 유일 소비자가 page.tsx임을
  grep으로 확인했으나 굳이 깨뜨릴 이유가 없다) + `matchedBy: ('keyword'|'semantic')[]`,
  `semanticScore: number|null`, `matches: SemanticMatch[]`
- `degraded: { reason, message } | null`
- 쿼리 파라미터 `mode` 지원(기본 `hybrid`, 잘못된 값 400) — QA 검증과 대외 API 대칭성용

### 4-4. 순위
- `effectiveMode === 'keyword'` → **기존 순서 그대로**(재정렬 금지)
- `'hybrid'` → `rrfFuse(keywordOrder, semanticOrder)`, 동률은 `semanticScore desc → createdAt desc → id asc`
- `'semantic'` → semantic rank 순
- `semanticOrder`는 **DB 확인을 통과한 키만** 남긴다(대외 API의 `present` Set 패턴 그대로)

### 4-5. 스니펫
`pickSnippet`에 **선택적** 4번째 인자 `highlightTokens?: readonly string[]`를 추가하고
기본값을 `[q]`로 둔다 → **기존 호출부(대외 API)의 동작은 바이트 단위로 불변**.
검색 메뉴는 `tokens`(전처리된 토큰)를 넘겨 기존 하이라이트 품질을 유지한다.

### 4-6. 공유 모듈 주의
- **서킷 브레이커는 두 경로가 공유한다**(모듈 스코프). M4가 하나뿐이므로 **의도된 동작**이다
  — Reviewer는 이걸 결함으로 보지 말 것.
- `semanticSearch.ts`의 실패 로그 `keyId=${key.id}`는 세션 경로에선 userId가 실린다.
  라벨을 `actor=`로 바꾼다(중립어). **그 외 이 파일 변경 금지.**
- `SEMANTIC_DEGRADED_MESSAGES`는 **대외 API 계약 문구다. 수정 금지.**
  화면용 문구는 `/api/search` 라우트(또는 page.tsx)에 별도로 둔다 — 화면에
  "이 API 키 발급자의 데이터는…"이 뜨면 안 된다.

### 4-7. 화면(page.tsx)
- 상태줄: `N건 · 하이브리드 검색(단어+의미)` / `키워드 검색(FULLTEXT)` / `키워드 검색(LIKE)`
- `degraded`가 있으면 눈에 띄되 오류처럼 보이지 않는 안내 한 줄
- 의미로만 걸린 항목에 작은 배지(예: `의미`) — 사용자가 "왜 이게 나왔지"를 알 수 있어야 한다
- 색상은 **시맨틱 토큰만**(`fg-muted`/`fg-subtle`/`surface-muted`/`border`).
  ⚠️ `fg-subtle` on `surface-muted` = 4.35:1 **AA 실패** — 배지처럼 tinted 배경 위에는
  반드시 `fg-muted`를 쓴다.
- 터치 타깃 44px 규약(`TOUCH_TARGET*`) 유지

## 5. 검증 요구 (Developer 자체 + QA)

- **`npm run build`를 반드시 통과시킬 것.** page.tsx를 건드리는 변경을 jest만으로
  검증하지 않는다(task-023에서 JSX가 깨졌는데 87 스위트 전부 통과한 전례).
- Developer는 **테스트를 새로 쓰지 않는다**(QA 영역). 자기 변경으로 깨진 기존 테스트만 수정.
- QA 필수 시나리오:
  1. `q=가드패스&mode=hybrid` → **1건 이상** (이 task의 존재 이유)
  2. `q=가드패스&mode=keyword` → 0건 (기존 동작 보존 확인)
  3. `q=가드&mode=keyword` → 기존과 **동일한 결과·동일한 순서**
  4. semantic 강등 시 200 + degraded (AI_API_BASE 미설정 모의)
  5. **테넌트 경계**: 타 사용자 소유 recordingId가 Qdrant hit로 와도 응답에 없어야 함
     (§T′ 확인 쿼리에서 `userId` 제거 시 테스트가 **실패**해야 한다 — 변이 검증 필수)
  6. `mode` 잘못된 값 → 400

## 6. 로그

- 2026-09-02 Leader: 사용자 보고 원인 규명(경로 불일치) → 범위 확정 → 본 파일 작성
- 2026-09-02 Developer: 구현 + Leader 판정 L-1~L-4 반영. build 성공 / jest 106스위트 1366통과
- 2026-09-02 Reviewer: **PASS**(CRITICAL 0·HIGH 0). 변경 전 원본을 `git show HEAD:`로 복원해
  줄 단위 대조, `tsc --noEmit`+`next build` 실제 실행. 근거 제시 품질 양호.
  ⚠️ **단, 사실오류 1건**: "CLAUDE.md에 `AI_API_KEY` 미설정이라 명시돼 있어 실측 불가"라고
  썼으나 그런 문장은 **어느 문서에도 없다**(grep 0건). 실제로는 설정돼 있고 Leader가 같은
  키로 Qdrant를 조회했다(§8). 감사 결론 자체는 독립 실행 근거가 붙어 있어 유지하되,
  **Reviewer가 확인하지 않은 것을 확인한 것처럼 쓴 사례**로 기록한다 —
  CRITICAL 항목의 변이 검증도 "정적으로 결론 가능"이라며 생략했으므로 **Leader가 직접 재확인**한다.
- 2026-09-02 Leader: 배포 전 Qdrant 점수 분포 실측(§8) → L-5(근사결과 라벨링) 추가 지시

## 8. ★ Leader 실측 — 의미검색 점수 분포 (task-028 §9-M3, 여기서 수행)

배포 전 확인차 Qdrant를 직접 때려봤다(`/v1/kb/docs.voicevault/search`, top_k=50).

| 구분 | 질의 | hits | 녹음 | max | p50 | min |
|---|---|---|---|---|---|---|
| 관련 | 가드패스 | 50 | 2 | **0.5249** | 0.3500 | 0.3316 |
| 관련 | 스윕 방어 | 50 | 2 | 0.4724 | 0.4200 | 0.4055 |
| 관련 | 주짓수 기술 | 50 | 2 | 0.4571 | 0.4069 | 0.3940 |
| **무관** | 오늘 점심 메뉴 추천 | 50 | 2 | **0.4526** | 0.4108 | 0.3981 |
| **무관** | 비트코인 환율 전망 | 50 | 2 | 0.3979 | 0.3441 | 0.3322 |
| **무관** | 자바스크립트 비동기 처리 | 50 | 2 | 0.3934 | 0.3493 | 0.3248 |
| **무관** | ㅁㄴㅇㄹ (무의미 타자) | 50 | 2 | **0.5032** | 0.4653 | 0.4512 |

### 읽어야 할 결론

1. **점수 임계치로는 무관 질의를 못 거른다.** 무의미 타자열 `ㅁㄴㅇㄹ`(0.5032)이 의미 있는
   질의 `주짓수 기술`(0.4571)보다 **높다**. 어떤 임계값을 잡아도 진짜를 버리거나 쓰레기를
   통과시킨다. → `KNOWLEDGE_SEMANTIC_MIN_SCORE=0`(비활성) 유지가 **옳다**.
2. **점수 격차(max−p50)도 안 통한다.** 가드패스 0.175 vs 주짓수 기술 0.050 — 관련 질의끼리도
   격차가 3배 이상 벌어져 기준선을 못 세운다.
3. **원인은 모델이 아니라 코퍼스 크기다.** 색인된 녹음이 **2건**뿐이라 top_k=50이면 무엇을
   물어도 전부 나온다. 변별할 대상이 없다. **이 표로 임계치를 튜닝하면 안 된다** —
   녹음이 50건쯤 쌓인 뒤 다시 재야 의미 있는 분포가 나온다.
4. **그럼에도 순위는 맞다.** `가드패스` 1위 청크가 실제 "그대로 가드 패스를 연습할거에요"
   구간이다. 사용자가 보고한 문제(원문이 "가드 패스"라 LIKE가 못 잡음)는 정확히 해결된다.

### 이 발견이 낳은 지시 (L-5)

무관한 질의에도 결과가 나온다는 사실을 **사용자에게 숨기지 않는다**. 키워드 레그가 0건인데
semantic 결과만 있는 경우, 화면에 한 줄로 알린다:
`정확히 일치하는 결과가 없어 뜻이 비슷한 결과를 보여드립니다.`
임계치를 만들어 조용히 자르는 것보다 **정직한 라벨링**이 낫다 — 위 1·2번이 임계치가
원리적으로 불가능함을 보여주기 때문이다.

## 7. 최종 요약

**결론: 완료·배포됨(`0f2d82c`). 사용자가 보고한 "가드패스가 조회되지 않는다"는 해결됐다.**

### 무엇이 문제였나
배포는 정상이었다. **고친 경로와 사용자가 쓰는 경로가 달랐다.** task-028에서 대외 지식 API만
하이브리드로 바꾸고 화면 「검색」은 손대지 않았는데, 사용자는 당연히 화면에서 확인했다.
전사 원문은 `"가드 패스"`(공백)라 `"가드패스"`로는 LIKE가 원리적으로 매치할 수 없다.

### 무엇을 했나
`/api/search`에 같은 하이브리드를 적용했다. `fuse.ts`(RRF)·`semanticSearch.ts`를 그대로
재사용해 두 경로가 같은 사상을 갖게 했다 — 다른 융합 로직을 갖게 두면 "화면과 API 결과가
왜 다르냐"를 영원히 디버깅하게 된다.

### 라이브 실측 (배포 후, 소유자 세션)
| 질의 | mode | 결과 |
|---|---|---|
| 가드패스 | hybrid(기본) | **2건** ← 이 task의 목적 |
| 가드패스 | keyword | 0건 (기존 동작 보존 확인) |
| 가드 | hybrid | 2건 (keyword 매치가 RRF 1위, 2번째만 `[의미]`) |
| 가드 | keyword | 1건 (기존과 동일) |
| 잘못된 mode | — | 400 |

`approximate` 판정도 실측 확인: `가드패스`·`오늘 점심 메뉴 추천` → true(안내문구 표시),
`가드` → false(문구 없음).

### 남긴 판단 (나중에 이 결정을 되짚을 사람을 위해)
1. **점수 임계치를 만들지 않았다.** §8 실측에서 무의미 타자열이 유의미 질의보다 점수가
   높았다 — 임계치는 원리적으로 불가능하다. 조용히 자르는 대신 `approximate` 안내로
   **정직하게 라벨링**했다. 코퍼스가 커지면 §8을 다시 재고 그때 판단할 것.
2. **KnowledgeSource를 넣지 않았다.** DB 전체 0건이라 지금은 효과가 0이고 검증 불가능한
   코드만 는다. 지식소스가 생기면 그때 넣는다(후속 F-2).
3. **화면 검색은 semantic이 죽어도 503을 내지 않는다.** 대외 API는 낸다 — 소비자가
   의미검색을 *조건으로* 걸었기 때문이다. 화면 사용자는 그런 조건을 건 적이 없다.
4. **서킷 브레이커를 두 경로가 공유한다.** 의도된 것이다. 경로별로 나누면 포화된 M4에
   실패 트래픽이 2배로 들어가고, 그게 2026-09-02 장애의 형태였다.

### 프로세스 관찰
- Developer가 사양 두 절이 서로 당기는 지점(MEMBER 강등 배너)을 **임의 판단하지 않고
  Leader로 올린 것**이 옳았다. 그 판정이 L-1이 됐다.
- Reviewer는 PASS 근거를 실제 실행으로 댔지만 **존재하지 않는 문서 내용을 인용**했고
  CRITICAL 항목의 변이 검증을 생략했다 → Leader가 재확인, QA가 변이로 실증했다.
- QA는 변이 검증을 실제로 수행하고 **"이 단언은 이 변이를 잡지 못한다"는 한계까지
  스스로 밝혔다.** 이 프로젝트 QA 보고 중 가장 신뢰할 만한 형태다.

### 후속 (task-024 백로그로 이관)
- **F-2**: KnowledgeSource를 검색 메뉴에 포함 (지식소스가 생긴 뒤)
- **F-3**: 녹음 50건 시점에 §8 점수 분포 재측정 → 그때 임계치 재검토
- **F-6**(기존): `askPrompt.ts`가 Qdrant metadata의 제목을 인용 표시에 씀 — Ask에는 §T′ 계층이 없다
