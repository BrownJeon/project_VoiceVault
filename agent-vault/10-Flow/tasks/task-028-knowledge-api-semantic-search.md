---
task_id: task-028
title: "대외 지식 API(/api/v1/knowledge/search) 의미검색 전환 — 설계 사양"
status: review
roles_involved: [leader, analyst]
related_tasks: [task-007-phase6-knowledge-api, task-008-phase7-ask-qa, task-024-post-023-backlog, task-027-kb-reindex]
tags:
  - type/spec
  - domain/search
  - domain/api
aliases:
  - 지식API 의미검색
  - knowledge search hybrid
created: 2026-09-02
updated: 2026-09-02
---

> ⚠️ **task ID 충돌 알림(Leader 확인 필요)**: 이 파일은 Leader가 지정한 경로 그대로 만들었으나 `task-026-export-account-layout.md`(status: in-progress)가 이미 `task-026`을 쓰고 있고 `task-027-kb-reindex.md`도 존재한다. Bases 뷰에서 두 task-026이 섞이지 않도록 **`task-028-knowledge-api-semantic-search.md`로 rename**을 권한다(frontmatter `task_id`는 충돌을 피하려고 임시로 `task-028`으로 적었다). 본문 위키링크는 파일명 기준이라 rename 시 이 파일을 참조하는 곳(오늘 로그 1줄)만 같이 고치면 된다.

# 대외 지식 API 의미검색 전환 — 설계 사양 (Analyst, 코드 구현 없음)

## 목표 (Leader 요청 요약 — 2026-09-02)

사용자 요구: "다른 프로젝트에서 지식저장소 데이터를 가지고 정보를 찾고 재가공하고 싶다. 단순 LIKE가 아니라 **저장된 데이터에 대한 의미검색**이 필요하다."

대상은 **`GET /api/v1/knowledge/search`**(대외 API, `X-API-Key` 인증) 하나다. `/api/search`(내부 메뉴)는 범위 밖 — 재사용 가능한 부분은 §10에 기록만 한다.

결정해야 할 다섯 가지: ① scope 5중 강제를 의미검색에서 어떻게 보장하나 ② 전면 교체 vs 하이브리드 + 하위호환 ③ Qdrant 색인 범위(OWNER 전용·Analysis 미색인) ④ 색인 공백(backfill) ⑤ 실패 모드·폴백·타임아웃.

## 관련 과거 이력 요약

- [[task-007-phase6-knowledge-api]] — 대외 API 원설계. LIKE(`contains`) 채택 근거(주석 1~9행), REV-007에서 **테넌트 경계 부재 CRITICAL** → `issuerUserId`를 SQL where에 항상 강제(§T)로 해소. 응답 `tags` 재필터(§E), `candidatesTruncated` 추가. **이 라운드의 안전 원칙 "SQL 사전 필터는 최적화, 앱 레이어 `itemInScope()`가 권한 근거"가 여기서 확립됐다.**
- [[task-008-phase7-ask-qa]] — `kbClient.kbSearch()` + `scopeToKbFilter()`(notebookId/recordingId metadata 필터). Ask는 **OWNER 전용 게이트**로 프라이버시를 해결했고(REV-008 판단 1), `syncRecordingToKb`/`syncKnowledgeSourceToKb`는 **OWNER 소유만 색인**한다. KB 검색 실패 시 "출처 없음"으로 폴백하는 장애 격리 계약.
- [[task-024-post-023-backlog]] — A-4(Qdrant 백업 부재 → 재색인), C-1(24k자 절단, analyst 영역·이번 범위 밖).
- [[task-027-kb-reindex]] — **재색인 스크립트가 이미 구현돼 있다**(`src/lib/ai/kbReindex.ts`, `scripts/reindex-kb.ts`, 2026-09-02 Developer 완료, 한 번도 실행되지 않음). §4의 backfill은 이것을 선행 조건으로 쓴다.

---

## Analyst 기록

- [10:40] 역할 계약·ACTIVE·CLAUDE.md·대상 라우트·scope/apiKey 모듈·Ask 라우트·kbClient/kbSync/kbChunk/kbReindex·home-m4-api `routes/kb.py`/`kb.py`/`auth.py`/`config.py`/`cache.py`/`errors.py`·Prisma 스키마·task-007/008/024/027 원문을 전부 직접 읽었다. 아래 모든 "코드 근거"는 파일:행으로 적었고, 실측이 없는 수치는 **재량값**이라고 명시했다.
- [12:30] 사양 작성 완료. 스키마 변경 **0건**, 마이그레이션 **없음**.

### §0. 코드로 재확인한 사실 (Leader 실측과 대조)

| # | 사실 | 근거 |
|---|---|---|
| 0-1 | 대외 API는 Prisma `contains`(= `LIKE '%q%'`)만 쓴다. Recording(title/topic/purpose/issues/transcript.fullText) + KnowledgeSource(title/content). 정렬 `createdAt desc`, 후보 상한 200. | `search/route.ts:98-143, 181-183`, `CANDIDATE_FETCH_CAP=200`(44행) |
| 0-2 | scope 강제 5중: §T(96행 `tenantFilter`, 두 쿼리 모두), §A(77), §B(86), §C(154)·§D(168) `itemInScope()`, §E(149) `filterByScope`. | 같은 파일 |
| 0-3 | Ask의 KB 필터는 `{notebookId}` 또는 `{recordingId}` 하나뿐이고 소유권은 **호출 전 DB로** 확인한다. 검색 결과 자체는 DB로 재확인하지 **않는다**. | `ask/_lib/scope.ts:26-40, 50-54`, `messages/route.ts:93-101` |
| 0-4 | **Qdrant payload에는 `userId`도 `tags`도 없다.** Recording 청크 metadata = `sourceType, recordingId, recordingTitle, notebookId, startSec, endSec, speakerNames, recordedAt`; Knowledge = `sourceType, knowledgeSourceId, title, notebookId, createdAt`. 전부 **클라이언트(VoiceVault)가 써 넣은 값**을 서버가 그대로 저장한다. | `kbChunk.ts:109-118, 178-184`; home-m4-api `app/kb.py:171-175` |
| 0-5 | home-m4-api의 scope 체크는 **컬렉션 단위**(`docs.voicevault`에 접근 가능한 키인가)뿐이다. metadata 필터는 Qdrant `Filter(must=...)`로 정확히 적용되지만, `None` 값은 조건에서 **조용히 빠진다**(`notebookId: null`을 필터로 표현할 수 없음). 리스트는 any-of, 스칼라는 exact, `prefix.*` 같은 와일드카드는 표현 불가. | `app/auth.py:32-42`, `app/kb.py:183-210`(208행 `elif val is not None`) |
| 0-6 | home-m4-api 검색 응답 캐시가 있다(`response_cache_ttl`, 기본 0=비활성). 활성 시 동일 `(query, top_k, filter)`는 TTL 동안 Qdrant를 다시 보지 않는다 — **삭제된 point가 캐시에서 되살아날 수 있다.** 라이브 값은 **실측 없음**(M4 `.env`). | `routes/kb.py:103-106, 117`, `config.py:52` |
| 0-7 | `kbSearch()`는 `top_k ≤ 50`, `query ≤ 4000자`, 기본 타임아웃 30초(전역 `fetch` + `AbortController`). home-m4-api→Ollama 임베딩 read 타임아웃은 60초(bge-m3 콜드로드 꼬리 고려), 타임아웃은 504, 연결 실패 503, 풀 고갈 503으로 매핑된다. | `kbClient.ts:122, 139-150`; `routes/kb.py:41-42`; `config.py:28`; `errors.py:10-14` |
| 0-8 | `syncRecordingToKb`/`syncKnowledgeSourceToKb`는 **OWNER 소유만** 색인(137·206행). 대상 조건에 Analysis는 없다 — 전사 세그먼트만 있으면 색인된다(ACTIVE 08-28 "분석 없이도 Ask 검색 대상" 실측과 일치). Analysis `resultJson`은 어디서도 색인되지 않는다. | `kbSync.ts:127-158, 200-223`; `kbReindex.ts:17-25` |
| 0-9 | **API 키 발급은 OWNER 전용**이고 `issuerUserId`는 세션에서 서버가 채운다. 앱 안에 role을 바꾸는 라우트는 **없다**(grep 0건). 즉 현재 배포에서 MEMBER가 발급자인 키는 **만들어질 수 없다** — 단 DB 직접 수정으로는 가능하므로 구조적으로 방어한다(§3). | `admin/keys/route.ts:2-3, 119-120` |
| 0-10 | Recording의 `notebookId`를 바꾸는 라우트는 없으나, **Notebook 삭제 시 `onDelete: SetNull`**로 DB는 null이 되는데 파생물 재생성(`regenerateRecordingDerivatives`)은 notebook 삭제 경로에서 호출되지 않는다 → **Qdrant metadata.notebookId가 stale**로 남는 실제 경로가 존재한다. | `schema.prisma` Recording.notebook 관계; `derivatives.ts` 호출부 3곳(analysisRunner·context·segments) |
| 0-11 | 워크스페이스 내 `/v1/knowledge/search` **실제 소비자는 아직 0개**(bjj-trainning·TheCareerMng·TheThinker·StockInvest·TradingInvest·home-m4-api에서 `vvk_`/`voicevault`/`voice.미라클펭귄` grep 0건). 계약은 코드+task-007에만 존재하고 별도 API 문서는 없다(`docs/`에 superpowers만). | grep 실측 |
| 0-12 | `voicevault` pm2는 `instances: 1`(fork) — 프로세스 내 상태(서킷 브레이커)가 앱 전체에 단일하다. | `ecosystem.config.js:60-64` |
| 0-13 | 재색인 스크립트는 **덮어쓰기만 하고 지우지 않는다**(청크 수가 줄어든 소스의 높은 chunkIndex point는 orphan으로 남음). 이것은 이 설계의 DB 재확인 층이 흡수한다(§1-3). | `kbReindex.ts:45-52` |

---

### §1. 결정 1 — scope 보장: **"Qdrant는 후보 생성기, DB가 권한 근거"** (★ 핵심)

#### 1-1. home-m4-api 필터는 신뢰 가능한 *경계*인가 → **아니다. 정확한 *필터*이지만 *권한 경계*가 될 수 없다.** 근거 5가지

1. **경계를 표현할 필드가 payload에 없다**(§0-4). `userId`가 없으니 테넌트 조건을 아예 보낼 수 없고, `tags`가 없으니 §B/§E도 표현 불가.
2. **경계값이 클라이언트 기록값이다**. metadata는 VoiceVault가 upsert 때 써 넣은 것을 서버가 검증 없이 저장한다(`kb.py:173`). 서버가 소유권을 아는 게 아니라 "우리가 예전에 적어둔 메모"를 다시 읽는 것이다. `userId`를 metadata에 추가해도 이 성질은 바뀌지 않는다(§10 F-3 참고 — 최적화용으로만 가치 있음).
3. **stale 경로가 실재한다**(§0-10). Notebook 삭제 → DB `null`, Qdrant는 옛 id 유지. notebook-scope 키로 검색하면 Qdrant는 "그 노트북 소속"이라 답하지만 DB 기준 `notebookInScope(null, 제한됨)`은 **거부**다(`scope.ts:55`). metadata를 믿으면 정확히 이 지점에서 default-deny가 깨진다.
4. **와일드카드·null을 표현할 수 없다**(§0-5). `allowedNotebookIds`의 `prefix.*`는 Qdrant 필터로 못 옮기고, `notebookId: null`도 못 옮긴다 → 필터로 옮길 수 있는 scope는 부분집합뿐이다.
5. **응답 캐시가 있다**(§0-6). TTL이 켜져 있으면 삭제된 콘텐츠가 TTL 동안 되살아난다.

그리고 프로젝트 원칙 자체가 이미 답이다 — task-007이 확립한 "**SQL 사전 필터는 성능 최적화일 뿐 권한 근거가 아니다**"(`route.ts:22-24`). Qdrant 필터는 그 SQL 사전 필터와 정확히 같은 지위에 둔다.

#### 1-2. 설계: 후보 → DB 확인 → 기존 §C/§D/§E 한 번 통과

```
                 ┌── keyword leg (기존 코드 그대로) ──┐
q, key ─┬───────▶│ prisma.findMany(where: §T ∧ notebook ∧ contains) │──▶ rows_kw
        │        └──────────────────────────────────┘
        │        ┌── semantic leg ──────────────────────────────────────────┐
        └───────▶│ kbSearch(q, top_k=50, filter=최적화용) → hits            │
                 │   → sourceType별 id 수집(metadata는 *조회 키*로만 사용)   │
                 │   → prisma.findMany(where: { id in ids, §T, notebook })   │──▶ rows_sem  ← ★ §T′ 권한 근거
                 └──────────────────────────────────────────────────────────┘
rows_kw ∪ rows_sem ──▶ §C/§D itemInScope() ──▶ §B' hasAnyRequestedTag ──▶ §E visibleTags ──▶ 순위(§2) ──▶ slice(limit)
```

**방어선 대응표** — 다섯 겹이 전부 유지되고, 한 겹(§T′)이 semantic 경로에 *추가*된다.

| 기존 | 위치 | 새 설계에서 |
|---|---|---|
| §T 테넌트 | SQL where `userId: issuerUserId` | keyword leg **그대로** + semantic 확인 쿼리(§T′)에도 **항상** 포함. Qdrant hit의 id는 `in` 목록에만 쓰고, DB가 `userId`로 걸러낸 뒤 남은 행만 존재한다. |
| §A notebookId 파라미터 | 쿼리 전 403 | **변경 없음**(두 레그 모두 앞단) |
| §B tags 파라미터 | 쿼리 전 403 | **변경 없음** |
| §C/§D 앱 레이어 `itemInScope` | DB 행 기준 | **변경 없음** — 병합된 DB 행에 대해 한 번만 실행. Qdrant metadata의 `notebookId`/`title`은 **어떤 판정에도 쓰지 않는다**. |
| §E 응답 tags 재필터 | DB 행의 tag | **변경 없음** |
| (신규) §T′ | — | semantic 후보를 DB로 확인. 삭제된 소스(orphan point, §0-13)·타인 소유·stale notebook 전부 여기서 탈락. |

**불변식(Reviewer 감사 항목)**: (i) 응답에 실리는 모든 항목은 `prisma.*.findMany`의 반환 행에서만 만들어진다 — Qdrant hit만으로 항목이 생성되는 코드 경로가 **없어야** 한다. (ii) 두 확인 쿼리(`recording`/`knowledgeSource`)의 `where`에 `userId: key.issuerUserId`가 항상 있다(기존 `tenantBoundary.test.ts` 패턴을 semantic 확인 쿼리에도 복제). (iii) `title`·`notebook`·`tags`·`createdAt`은 DB 행에서만 읽는다. Qdrant에서 읽는 것은 `score`, `startSec/endSec`, `text`(표시용) 세 가지뿐.

#### 1-3. Qdrant 사전 필터(최적화)는 언제 보내나

| 상황 | filter | 이유 |
|---|---|---|
| `notebookId` 파라미터 있음(§A 통과) | `{ notebookId: <param> }` | Ask와 동일한 형태(`scopeToKbFilter`) |
| 파라미터 없음 & `allowedNotebookIds`가 **전부 정확 id**(`*`·`.*` 없음, ≤50개) | `{ notebookId: [ids...] }` (any-of) | 재현율 손실 없이 후보 축소. metadata가 null인 point는 자연 제외되는데 이는 `notebookInScope(null, 제한)`=false와 일치 |
| 파라미터 없음 & 와일드카드 포함 또는 무제한 | **필터 없음** | 표현 불가(§0-5). 좁게 보내면 재현율이 깎이고, DB 확인이 있으니 넓게 보내도 안전 |

**규칙**: 사전 필터는 DB 확인보다 **좁아질 수는 있어도(재현율 손실) 넓어져도 안전**하다. Developer는 "필터를 잘못 보내도 유출은 없다"를 전제로 단순하게 구현하고, Reviewer는 필터 유무와 무관하게 §T′가 항상 실행되는지를 본다.

---

### §2. 결정 2 — **하이브리드**, `mode` 파라미터, RRF 융합, 응답은 **추가 필드만**

#### 2-1. 권고: 하이브리드(기본 `mode=hybrid`), 기존 LIKE 경로는 `mode=keyword`로 **그대로 보존**

- 의미검색은 고유명사·ID·짧은 키워드에 약하고 LIKE는 문장형 질의에 0건이다(Leader 실측). "정보를 찾고 재가공"하는 소비자는 둘 다 필요하다 — 재가공 파이프라인은 보통 "주제로 훑고(semantic) → 특정 용어/제목으로 좁힌다(keyword)".
- **전면 교체는 기각**: 의미검색은 외부 의존성(M4)에 묶인다(§5). keyword 레그가 항상 살아 있어야 폴백이 "기능 저하"로 끝나지 결코 "0건"으로 끝나지 않는다.
- 기본값을 `hybrid`로 두는 근거: 사용자의 명시 요구가 의미검색이고, **실 소비자가 0개**(§0-11)라 정렬 변화로 깨질 소비자가 현재 없다. 그래도 `mode=keyword`가 **기존 코드 경로·기존 정렬(createdAt desc)을 그대로** 재현하므로 "옛 계약"은 주소를 가진 채 남는다. → **L-1(Leader 판단)**: 기본값을 `keyword`로 두고 opt-in으로 갈 수도 있다. 나는 `hybrid` 기본을 권한다.

#### 2-2. 순위 융합 — RRF(Reciprocal Rank Fusion), k=60

- 식: `score_rrf(item) = Σ_leg 1 / (k + rank_leg(item))`, item이 그 레그에 없으면 항 없음. **k=60**은 원 논문값이다(Cormack, Clarke, Buettcher, *Reciprocal Rank Fusion outperforms Condorcet and individual Rank Learning Methods*, SIGIR 2009). 점수 스케일이 다른 두 목록(LIKE는 점수 없음, Qdrant는 코사인)을 합칠 때 정규화가 필요 없어 이 상황에 정확히 맞는다.
- keyword 레그의 rank = 기존 정렬(createdAt desc) 순번. semantic 레그의 rank = 소스별 최고 청크 점수 내림차순 순번.
- 동률: semantic `score` 큰 쪽 → `createdAt` 최신 → `id` 사전순(결정적).
- **검증용 계산 예**(테스트 §8-T7과 동일): keyword 순서 `[A, B, C]`, semantic 순서 `[C, A, D]`, k=60
  - A = 1/61 + 1/62 = 0.016393 + 0.016129 = **0.032522**
  - C = 1/63 + 1/61 = 0.015873 + 0.016393 = **0.032266**
  - B = 1/62 = **0.016129**
  - D = 1/63 = **0.015873**
  - 최종 `[A, C, B, D]`. (양쪽에 다 나온 A·C가 위, 한쪽만 나온 B·D가 아래 — 원하는 성질.)
- `mode=keyword`이거나 semantic이 degraded로 빠진 경우 → 목록이 하나뿐이므로 융합 없이 **기존 정렬(createdAt desc)** 유지. 응답 `mode`가 정렬 의미를 알려준다.

#### 2-3. semantic 레그 세부

- `top_k = 50`(home-m4-api 상한). 청크 단위 hit를 `(sourceType, sourceId)`로 묶고 소스 점수 = 최고 청크 점수, 상위 3청크를 `matches`로 보존.
- 점수 임계치: **v1은 없음**(`KNOWLEDGE_SEMANTIC_MIN_SCORE` 기본 0 = 비활성). 실측이 유일하게 있는 값은 "한국어 질의→영어 전사 0.53"(ACTIVE 08-28) 하나뿐이라 무관 질의의 분포를 모른다. §9-M3의 보정 절차 후에 값을 넣는다. 소비자는 `score`를 받으므로 스스로 자를 수 있다.
- 한계(기록): 35분 녹음 하나가 67청크라 top 50이 한 소스에 몰릴 수 있다. Qdrant `group_by`는 home-m4-api가 노출하지 않는다 → §10 F-4.
- `q`가 4000자를 넘으면 semantic 레그는 앞 4000자만 임베딩(NFC 정규화 후)하고 keyword 레그는 전문 사용(기존과 동일).

#### 2-4. 응답 스키마 — 하위호환 규칙: **기존 필드는 이름·타입·의미 불변, 신규 필드는 전부 추가(additive)**

```jsonc
{
  "ok": true,
  "query": "가드 패스하는 방법",
  "mode": "hybrid",                         // ★신규. 실제 적용된 모드: "hybrid"|"semantic"|"keyword" — 정렬 의미도 이 값이 결정
  "degraded": null,                         // ★신규. null 또는 { "requested": "hybrid"|"semantic", "reason": <code>, "message": <한국어> }
  "results": [
    {
      "type": "recording",                  // 기존 — 값 집합 불변("recording"|"knowledge")
      "id": "cmtcbeemn…",                   // 기존
      "title": "주짓수수업-3차검증",          // 기존 — DB 행에서만
      "snippet": "…",                       // 기존 string|null — keyword 매치면 기존 buildSnippet 그대로, semantic-only면 최고 청크 앞 240자
      "notebook": { "id": "…", "name": "…" }, // 기존
      "tags": ["bjj"],                      // 기존 — §E 재필터 유지
      "createdAt": "2026-08-28T…",          // 기존
      "sourceType": "MANUAL",               // 기존(knowledge만)
      "originRef": null,                    // 기존(knowledge만)
      "score": 0.53,                        // ★신규 number|null — Qdrant COSINE 최고 청크 점수, keyword-only면 null. 응답 내부 비교용
      "matchedBy": ["keyword", "semantic"], // ★신규 — 비어있지 않음
      "matches": [                          // ★신규 — semantic 매치 청크 상위 3개, keyword-only면 []
        { "score": 0.53, "startSec": 812.4, "endSec": 868.9, "text": "SPEAKER_00: 가드 패스는 …" },
        { "score": 0.49, "startSec": null,  "endSec": null,  "text": "…" }   // knowledge 청크는 시각 없음
      ]
    }
  ],
  "candidatesTruncated": false              // 기존 — 의미 불변(keyword 후보 200건 절단 여부만. semantic은 본래 top-k라 여기에 섞지 않음)
}
```

- `matches[].text` 상한 500자(Ask의 `SNIPPET_MAX_CHARS=500`과 동일값 — 함수는 `askPrompt.ts` 내부 private이라 `fuse.ts`에 상수를 따로 둔다), `snippet` semantic-only 폴백 상한 240자(기존 스니펫 크기 radius 60×2와 비슷하게).
- 헤더 `X-VV-Search-Mode: <effective mode>` 추가(로그·프록시에서 본문 없이 관찰 가능). 기존 `Retry-After`(429) 유지.
- **깨지는 것**: 없음. 기존 필드를 읽는 소비자는 새 필드를 무시하면 된다. 단 `hybrid` 기본에서 **정렬과 결과 집합이 달라진다**(L-1).

#### 2-5. 요청 파라미터

| 파라미터 | 값 | 기본 | 오류 |
|---|---|---|---|
| `q` | 1자 이상 | — | 400 `q는 필수입니다`(기존) |
| `mode` | `hybrid` \| `semantic` \| `keyword` | `hybrid` | 400 `mode는 'hybrid'·'semantic'·'keyword' 중 하나여야 합니다` |
| `notebookId`, `tags`, `limit` | 기존 | 기존 | 기존 |

---

### §3. 결정 3 — Qdrant 색인 범위: MEMBER 발급자·Analysis 미색인

#### 3-1. MEMBER 발급자 → **구조적으로 방어하되, 현재는 도달 불가**

- 사실: 키 발급은 OWNER 전용이고 role 변경 라우트가 없다(§0-9). 그러나 DB 직접 수정·미래의 role 변경 기능으로 "OWNER가 아닌 발급자"가 생기면 semantic 레그는 **항상 0건 + M4 임베딩 비용만 지불**한다.
- 결정: **`ApiKeyContext`에 `issuerRole`을 추가**(`verifyApiKey`의 `findUnique`에 `include: { issuer: { select: { role: true } } }` — 쿼리 1개 그대로, 필드만 추가). semantic 레그는 `issuerRole !== 'OWNER'`면 **호출 없이 건너뛰고** `degraded.reason = 'SEMANTIC_NOT_INDEXED_FOR_ISSUER'`로 keyword 결과를 준다. `mode=semantic` 명시 요청이면 503(§5-3).
- 색인 범위를 MEMBER로 넓히는 안은 **기각**: `docs.voicevault`는 단일 컬렉션이고 Ask가 "OWNER 전용 게이트"로 프라이버시를 지키는 구조(REV-008 판단 1)라, MEMBER 콘텐츠를 넣는 순간 Ask 쪽 경계가 무너진다. 컬렉션 분리는 별도 설계(§10 F-3).
- 대안 "명시적 에러"도 기각: 소비자 입장에서 keyword 결과라도 받는 편이 낫고, `degraded`가 이유를 정직하게 전달한다.

#### 3-2. Analysis 결과 미색인 → **이번 범위에서 제외, 후속으로 기록**(§10 F-2)

근거: (a) 사용자 요구 "찾고 재가공"의 1차 재료는 **전사 원문·지식소스**이고 Analysis는 그것의 LLM 파생물이라 소비자가 스스로 재파생할 수 있다. (b) `resultJson`은 템플릿별 형태가 달라 색인용 텍스트화 규칙(어떤 필드를 어떤 순서로 평문화하나)이 별도 설계다 — 다행히 `noteBuilder`가 이미 마크다운으로 렌더하므로 그 텍스트가 자연스러운 후보다. (c) 세 번째 `sourceType`이 생기면 `kbSync`·`kbReindex`·삭제 정리·orphan 규칙(REV-008)이 전부 확장되고, 응답 `type` 값 집합이 늘어 **`type`으로 분기하는 소비자에겐 깨지는 변경**이 된다. 이번 라운드와 섞으면 §1의 보안 검증 범위가 흐려진다.

---

### §4. 결정 4 — 색인 공백(backfill): **task-027 재색인 1회 실행이 선행 조건**

- 재색인 도구는 이미 있다(§0-13, [[task-027-kb-reindex]] — 미실행). 새 코드 불필요.
- **공백 존재 여부는 실측 없음.** 정황: Qdrant 69 points(08-28 실측) = 35분 녹음 67 + 30초 검증본 2. 그런데 09-01 기준 Recording 3 · Segment 1027 → 524+15=539 외 **약 488 세그먼트의 녹음이 08-28 이후 추가**됐고 그 색인 여부는 확인된 바 없다. 이것이 정확히 "색인 코드가 붙기 전/동기화 실패 데이터" 사례일 수 있다.
- 절차(Leader 실행): ① `scripts/reindex-kb.ts` dry-run으로 대상 건수 확인 → ② `GET /v1/kb/docs.voicevault/stats`의 `points_count`와 §9-M1의 기대 청크 수 비교 → ③ 차이가 있으면 `--apply` → ④ 이 API의 semantic 모드는 **③ 이후에** 켠다. 재색인은 덮어쓰기만 하므로(§0-13) 두 번 돌려도 무해.
- orphan(줄어든 청크)은 §1-2의 DB 확인이 응답에서 걸러내므로 이 API에서는 **노출 위험 0**이다. Ask에는 그 층이 없다 → §10 F-6.

---

### §5. 결정 5 — 실패 모드·폴백·타임아웃

#### 5-1. 타임아웃 체인(현 상태)과 오늘 장애의 교훈

```
소비자 ──▶ nginx ──▶ VoiceVault route ──▶ kbClient(fetch, AbortController 30s 기본)
        ──▶ home-m4-api(uvicorn) ──▶ httpx read 60s(임베딩) ──▶ Ollama(bge-m3) ──▶ Qdrant(30s)
```

- Leader 실측(09-02): 런어웨이 `/api/chat` 하나가 슬롯을 점유해 임베딩이 6분19초 대기 후 499. **더 나쁜 것**: 클라이언트가 끊으면 Ollama가 모델 로딩을 **취소**한다 → 짧은 타임아웃이 반복되면 모델이 영영 적재되지 못하는 자기지속 실패.
- 해석: 이 "취소"는 **home-m4-api→Ollama 홉**에서 일어난다(Ollama의 클라이언트는 httpx). VoiceVault가 자기 타임아웃으로 끊어도 uvicorn은 비스트리밍 핸들러를 중단하지 않으므로(가정 — §9-M4에서 확인) home-m4-api는 60초까지 계속 기다리고 로드는 이어진다. 따라서 VoiceVault 쪽 타임아웃 값 자체가 자기지속 실패를 만들지는 않지만, **포화된 M4에 요청을 계속 얹는 것**은 상황을 악화시킨다 → 서킷 브레이커가 필요하다.

#### 5-2. 정책

| 항목 | 값 | 근거 |
|---|---|---|
| 두 레그 실행 | **병렬**(`Promise.all`) | 폴백이 추가 지연을 만들지 않는다. semantic 실패 시 keyword 결과가 이미 손에 있다 |
| semantic 타임아웃 `KNOWLEDGE_SEMANTIC_TIMEOUT_MS` | **10,000ms**(재량값) | warm 실측 0.15초(Leader 09-02)의 66배 여유. kbClient 기본 30초보다 짧게 두는 이유: 이 API는 keyword 폴백이 있어 오래 기다릴 가치가 낮고, 대외 소비자의 HTTP 클라이언트 기본 타임아웃(대개 5~30초)에 먼저 끊기면 폴백조차 못 준다. Ask(폴백이 "출처 없음")는 30초 유지. §9-M2로 p99 실측 후 `p99×2`로 확정 |
| 서킷 브레이커 | 연속 실패 **3회**로 open, **60초** 후 half-open(1회 시도), 성공 시 close(재량값) | 5-1의 악화 방지. 프로세스 단일(§0-12)이라 앱 전역 상태로 충분. 실패로 세는 것: 타임아웃(AbortError), 네트워크 오류, `KbHttpError` 전부(4xx 포함 — 404/403은 재시도해도 안 낫고 M4를 두드릴 이유가 없다). half-open 중 동시 요청은 전부 시도 허용(단순화, 기록) |
| 미설정(`AI_API_KEY`/`AI_API_BASE` 부재) | 호출 전에 env 존재를 확인해 즉시 skip | `kbFetch`가 던지는 일반 `Error` 메시지를 파싱하지 않기 위함(task-027 R4의 교훈 "메시지 정규식 금지") |
| keyword 레그 실패(DB) | **기존과 동일하게 500** | DB가 죽으면 §T′ 확인도 불가하므로 semantic만으로 응답하는 경로는 **만들지 않는다**(불변식 i) |

#### 5-3. 폴백 매트릭스 — 소비자에게 주는 신호

| 요청 `mode` | semantic 상태 | HTTP | `mode` | `degraded` | 정렬 |
|---|---|---|---|---|---|
| hybrid(기본) | 정상 | 200 | `hybrid` | `null` | RRF |
| hybrid | 타임아웃/오류/브레이커/미설정/비OWNER | **200** | `keyword` | `{requested:'hybrid', reason, message}` | createdAt desc |
| semantic | 정상 | 200 | `semantic` | `null` | 점수순 |
| semantic | 타임아웃/오류/브레이커/미설정 | **503** + `Retry-After` | — | (본문 `{ok:false, code, error}`) | — |
| semantic | 비OWNER 발급자 | **503** | — | 같은 형식, `code: SEMANTIC_NOT_INDEXED_FOR_ISSUER` | — |
| keyword | (호출 안 함) | 200 | `keyword` | `null` | createdAt desc(기존과 바이트 단위 동일 순서) |

- `Retry-After`: 브레이커 open이면 남은 cooldown 초(올림), 그 외 **30**(재량값).
- hybrid를 200으로 강등하는 이유: 소비자가 "결과를 받았지만 품질이 낮다"를 구분할 수 있어야 하고(`degraded`), 빈 응답이나 5xx는 재가공 파이프라인을 불필요하게 멈춘다. semantic 명시 요청은 소비자가 의미검색을 **조건으로** 건 것이므로 keyword 결과를 몰래 주면 계약 위반이라 503이 맞다.

#### 5-4. `degraded.reason` 코드(기계용, 영문 고정)와 한국어 `message`(확정)

| code | message |
|---|---|
| `SEMANTIC_TIMEOUT` | `의미검색 응답이 제한 시간을 초과해 키워드 검색 결과만 반환했습니다` |
| `SEMANTIC_UPSTREAM_ERROR` | `의미검색 서버 오류로 키워드 검색 결과만 반환했습니다` |
| `SEMANTIC_CIRCUIT_OPEN` | `의미검색이 일시 중지 상태여서 키워드 검색 결과만 반환했습니다` |
| `SEMANTIC_NOT_CONFIGURED` | `의미검색이 이 서버에 설정되어 있지 않아 키워드 검색 결과만 반환했습니다` |
| `SEMANTIC_NOT_INDEXED_FOR_ISSUER` | `이 API 키 발급자의 데이터는 의미검색 색인 대상이 아니어서 키워드 검색 결과만 반환했습니다` |

503 본문(semantic 명시 요청 실패): `{ "ok": false, "code": "<위 코드>", "error": "의미검색을 일시적으로 사용할 수 없습니다. 잠시 후 다시 시도하거나 mode=keyword 로 호출해 주세요" }` (비OWNER면 `error`: `이 API 키로는 의미검색을 사용할 수 없습니다. mode=keyword 로 호출해 주세요`).

---

### §6. 대상 파일과 의사코드 (Developer용 — 추가 질문 없이 구현 가능해야 함)

#### 6-1. 파일 목록

| 파일 | 성격 | 내용 |
|---|---|---|
| `src/lib/knowledge-api/fuse.ts` | **신규, 순수 함수** | `groupHitsBySource()`, `rrfFuse()`, `pickSnippet()`, 상수(`RRF_K=60`, `MATCH_TEXT_MAX_CHARS=500`, `SEMANTIC_SNIPPET_MAX_CHARS=240`, `MAX_MATCHES_PER_ITEM=3`). DB·네트워크 없음 |
| `src/lib/knowledge-api/semanticSearch.ts` | **신규** | 자격 판정(env·role·브레이커) → `kbSearch(ASK_KB_COLLECTION, q, {topK:50, filter, timeoutMs})` → 결과/실패 분류. 브레이커 상태는 이 모듈의 모듈 스코프 변수(테스트용 `_resetBreakerForTests()` export) |
| `src/lib/knowledge-api/apiKey.ts` | 수정 | `ApiKeyContext.issuerRole: string` 추가. `findUnique` → `include: { issuer: { select: { role: true } } }` |
| `src/app/api/v1/knowledge/search/route.ts` | 수정 | `mode` 파싱, 병렬 레그, §T′ 확인 쿼리, 병합 후 기존 §C/§D/§E 1회, 순위, 응답 필드 추가. **기존 keyword 쿼리·select·§A/§B/§E 코드는 옮기지 말고 그대로 둔다**(diff가 작아야 Reviewer가 §T 유지를 눈으로 확인할 수 있다) |
| `.env.example` | 수정 | `KNOWLEDGE_SEMANTIC_TIMEOUT_MS=10000`, `KNOWLEDGE_SEMANTIC_BREAKER_THRESHOLD=3`, `KNOWLEDGE_SEMANTIC_BREAKER_COOLDOWN_MS=60000`, `KNOWLEDGE_SEMANTIC_MIN_SCORE=0` |
| 테스트 | 신규/수정 | `fuse.test.ts`(순수), `semanticSearch.test.ts`(kbSearch mock — 브레이커·타임아웃·자격), `search/__tests__/tenantBoundary.test.ts` 확장(§T′), `search/__tests__/semanticMode.test.ts`(폴백 매트릭스). `kbClient`·`prisma`는 전부 mock, **실제 M4 호출 0회** |

변경하지 않는 것: `kbClient.ts`(`kbSearch`가 `timeoutMs`·`filter`를 이미 받는다), `scope.ts`, `kbSync.ts`, `kbChunk.ts`, Prisma 스키마, `/api/search`, Ask 라우트.

#### 6-2. `fuse.ts` 의사코드

```
type Leg = 'keyword' | 'semantic'
type SourceKey = `${'recording'|'knowledge'}:${string}`

groupHitsBySource(hits: KbSearchHit[]):
  Map<SourceKey, { score: number, matches: {score,startSec|null,endSec|null,text}[] }>
  for hit in hits (이미 score desc):
    st = hit.metadata.sourceType; id = st==='recording' ? hit.metadata.recordingId : hit.metadata.knowledgeSourceId
    if st ∉ {'recording','knowledge'} or typeof id !== 'string' or id==='' → skip (counter로 로그)
    key = `${st}:${id}`
    entry = map.get(key) ?? { score: hit.score, matches: [] }
    entry.score = max(entry.score, hit.score)
    if entry.matches.length < MAX_MATCHES_PER_ITEM:
      entry.matches.push({ score: hit.score,
                           startSec: st==='recording' && isFiniteNumber(meta.startSec) ? meta.startSec : null,
                           endSec:   same,
                           text: clamp(hit.text, MATCH_TEXT_MAX_CHARS) })
    map.set(key, entry)
  return map                                  // 삽입 순서 = 점수순 = semantic rank

rrfFuse(keywordOrder: SourceKey[], semanticOrder: SourceKey[], k = RRF_K):
  score = Map<SourceKey, number>
  for (i, key) in keywordOrder:  score[key] += 1/(k + i + 1)     // rank는 1부터
  for (i, key) in semanticOrder: score[key] += 1/(k + i + 1)
  return keys sorted by (score desc, tieBreak)   // tieBreak는 호출측이 semanticScore·createdAt·id로 결정적 정렬

pickSnippet(item, q, semanticEntry?):
  if item.matchedBy includes 'keyword' → buildSnippet(fullText|content, [q])   // 기존 그대로
  else → clamp(semanticEntry.matches[0].text, SEMANTIC_SNIPPET_MAX_CHARS)
```

#### 6-3. `semanticSearch.ts` 의사코드

```
type SemanticOutcome =
  | { status: 'ok', grouped: ReturnType<typeof groupHitsBySource>, elapsedMs }
  | { status: 'skipped', reason: 'SEMANTIC_NOT_CONFIGURED'|'SEMANTIC_NOT_INDEXED_FOR_ISSUER'|'SEMANTIC_CIRCUIT_OPEN', retryAfterSec? }
  | { status: 'failed',  reason: 'SEMANTIC_TIMEOUT'|'SEMANTIC_UPSTREAM_ERROR', elapsedMs }

breaker = { consecutiveFailures: 0, openUntil: 0 }     // 모듈 스코프 (pm2 fork 1 인스턴스)

runSemanticLeg(q, key, filter, now = Date.now()):
  if !process.env.AI_API_BASE || !process.env.AI_API_KEY → skipped NOT_CONFIGURED
  if key.issuerRole !== 'OWNER'                          → skipped NOT_INDEXED_FOR_ISSUER
  if breaker.openUntil > now                             → skipped CIRCUIT_OPEN, retryAfterSec = ceil((openUntil-now)/1000)
  started = now
  try:
    hits = await kbSearch(ASK_KB_COLLECTION, q.normalize('NFC').slice(0, 4000),
                          { topK: 50, filter, timeoutMs: TIMEOUT })
    breaker.consecutiveFailures = 0; breaker.openUntil = 0
    if MIN_SCORE > 0: hits = hits.filter(h => h.score >= MIN_SCORE)
    return ok(groupHitsBySource(hits), elapsed)
  catch e:
    breaker.consecutiveFailures++
    if breaker.consecutiveFailures >= THRESHOLD: breaker.openUntil = Date.now() + COOLDOWN
    reason = (e.name === 'AbortError') ? 'SEMANTIC_TIMEOUT' : 'SEMANTIC_UPSTREAM_ERROR'
    console.error(`[knowledge/search] semantic leg ${reason} elapsed=…ms keyId=${key.id}`, e)   // 질의문 q는 로그에 남기지 않는다(개인 데이터)
    return failed(reason, elapsed)

buildSemanticPrefilter(notebookIdParam, allowedNotebookIds):   // §1-3
  if notebookIdParam → { notebookId: notebookIdParam }
  if allowedNotebookIds && allowedNotebookIds.length>0 && allowedNotebookIds.every(s => s !== '*' && !s.endsWith('.*'))
     → { notebookId: allowedNotebookIds }
  else → undefined
```

#### 6-4. `route.ts` 의사코드 (기존 행 번호 기준으로 어디에 끼우는지)

```
[62-70]  §0 인증 — 그대로 (key.issuerRole 사용 가능해짐)
[72-73]  q 검증 — 그대로
         + mode = parseMode(searchParams.get('mode'))   // 잘못된 값 → 400 (문구 §2-5)
[75-89]  §A, §B — 그대로
[91-96]  limit, notebookFilter, tenantFilter — 그대로

// ── 레그 실행 (병렬) ──
keywordPromise  = mode === 'semantic' ? null : Promise.all([ 기존 recording.findMany(98-122), 기존 knowledgeSource.findMany(123-142) ])
semanticPromise = mode === 'keyword'  ? null : runSemanticLeg(q, key, buildSemanticPrefilter(notebookIdParam, key.allowedNotebookIds))
[kwRows, sem] = await Promise.all([keywordPromise, semanticPromise])

// ── §T′ semantic 후보 DB 확인 (권한 근거) ──
if sem?.status === 'ok':
  recIds = keys of sem.grouped with prefix 'recording:'  (id만, 최대 50)
  ksIds  = … 'knowledge:'
  semRec = recIds.length ? prisma.recording.findMany({ where: { id: { in: recIds }, ...tenantFilter, ...notebookFilter }, take: 50, select: <기존 113-121과 동일 select> }) : []
  semKs  = ksIds.length  ? prisma.knowledgeSource.findMany({ where: { id: { in: ksIds }, ...tenantFilter, ...notebookFilter }, take: 50, select: <기존 131-141과 동일> }) : []
  //  ★ where에 tenantFilter가 빠지면 REV-007 CRITICAL 재발. 테스트 §8-T1이 이를 고정한다.

// ── 병합: 같은 (type,id)는 한 행 ──
rows = Map<SourceKey, row & { matchedBy: Set<Leg> }>
  kwRows.recordings   → matchedBy.add('keyword')
  kwRows.knowledge    → 〃
  semRec / semKs      → matchedBy.add('semantic')   (이미 있으면 Set에 추가만)

// ── §C/§D/§E — 기존 코드(145-179)를 rows.values()에 대해 1회 적용 ──
//   itemInScope(DB 행) && hasAnyRequestedTag(DB 행 tags) → UnifiedResult + { score, matchedBy, matches, snippet: pickSnippet(...) }
//   score/matches는 sem.grouped.get(key)에서, 그 외 모든 필드는 DB 행에서.

// ── 순위 ──
effectiveMode = mode === 'keyword' ? 'keyword' : (sem.status === 'ok' ? mode : 'keyword')
if effectiveMode === 'keyword':  sort createdAt desc (기존 182행)
if effectiveMode === 'semantic': sort score desc, tieBreak
if effectiveMode === 'hybrid':   order = rrfFuse(keywordOrder(createdAt desc의 key 배열), semanticOrder(sem.grouped 삽입 순서)); tieBreak
results = ordered.slice(0, limit)

// ── 응답 ──
degraded = (mode !== 'keyword' && effectiveMode === 'keyword') ? { requested: mode, reason: sem.reason, message: MESSAGES[sem.reason] } : null
if mode === 'semantic' && sem.status !== 'ok' → 503 { ok:false, code: sem.reason, error: … } + Retry-After (§5-3)
return json({ ok:true, query:q, mode: effectiveMode, degraded, results, candidatesTruncated(기존 188행 그대로) },
            headers: { 'X-VV-Search-Mode': effectiveMode })
```

로그 한 줄(§9-M2의 데이터 소스): `[knowledge/search] mode=<req>→<eff> kw=<n>건 sem=<status>/<n>건 elapsedSem=<ms> keyId=<id>`. `q`는 로그에 남기지 않는다.

---

### §7. 엣지 케이스 카탈로그

| # | 입력 | 처리 |
|---|---|---|
| E1 | `q` 공백만 | 400(기존) |
| E2 | `q` 4001자 이상 | semantic은 앞 4000자, keyword는 전문 |
| E3 | Qdrant hit의 `sourceType` 미상 / id 없음 / id가 문자열 아님 | 해당 hit 폐기, 카운터 로그 |
| E4 | hit id가 **타인 소유** Recording | §T′ where `userId`로 DB가 반환하지 않음 → 응답에 없음 |
| E5 | hit id가 **삭제된** 소스(orphan point) | DB 행 없음 → 없음 |
| E6 | Notebook 삭제로 DB `notebookId=null`, metadata는 옛 id | DB 행 기준 `notebookInScope(null, 제한)`=false → 제외(무제한 키면 포함) |
| E7 | 같은 항목이 두 레그 모두 | 한 행, `matchedBy=['keyword','semantic']`, RRF 가산 |
| E8 | `limit` | 융합 **후** 적용 |
| E9 | `tags` 파라미터 | 병합 행의 DB tag로 §B′ 적용(기존 `hasAnyRequestedTag`) — semantic 후보도 동일 |
| E10 | Recording에 transcript 없음(색인 후 전사 삭제 등) | DB 행이 있으면 포함, `snippet`은 청크 텍스트 |
| E11 | `AI_API_KEY` 미설정 | semantic skip `SEMANTIC_NOT_CONFIGURED`, 네트워크 호출 0 |
| E12 | 브레이커 open 중 `mode=semantic` | 503, `Retry-After`=남은 cooldown |
| E13 | Qdrant `score`가 숫자가 아님 | hit 폐기 |
| E14 | semantic 50 hit가 전부 한 녹음 | 항목 1개 + `matches` 3개. 한계로 기록(F-4) |

---

### §8. 테스트 입력 · 기대 출력 (Developer 구현 검증 · Tester 인계용)

공통 픽스처: `KEY_A = { id:'key-1', issuerUserId:'owner-A', issuerRole:'OWNER', allowedNotebookIds:null, allowedTags:null, canPublish:false }`. `kbSearch`·`prisma`는 mock.

| # | 시나리오 | 입력 | 기대 |
|---|---|---|---|
| **T1** ★ | §T′ 테넌트 경계 | `mode=hybrid`, `kbSearch` mock이 `metadata.recordingId='rec-of-owner-B'` hit 반환 | `prisma.recording.findMany` **두 번째 호출**(확인 쿼리)의 `where.userId === 'owner-A'`이고 `where.id.in`에 `'rec-of-owner-B'` 포함. mock DB가 `[]`를 돌려주면 응답 `results`에 그 id **없음** |
| T2 | orphan 탈락 | hit id `'rec-deleted'`, 확인 쿼리 mock `[]` | `results`에 없음, `ok:true` |
| T3 | metadata 불신 | hit `metadata.notebookId='nb-old'`, DB 행 `notebookId:null`, 키 `allowedNotebookIds:['nb-old']` | 항목 **제외**(DB 기준 default-deny). 같은 행에 `allowedNotebookIds:null`이면 포함 |
| T4 | 사전 필터 규칙 | (a) `allowedNotebookIds:['nb-1','nb-2']` → `kbSearch` 호출 `filter` = `{notebookId:['nb-1','nb-2']}`; (b) `['proj.*']` → `filter` undefined; (c) `notebookId=nb-1` 파라미터 → `{notebookId:'nb-1'}` | 각각 |
| T5 | `mode=keyword` 하위호환 | 기존 `tenantBoundary.test.ts` 5건을 `mode=keyword`로도 통과 + `kbSearch` **호출 0회** + 응답 `mode:'keyword'`, `degraded:null`, `results` 순서가 기존과 동일 |
| T6 | 폴백(hybrid) | `kbSearch` mock이 `AbortError` throw | 200, `mode:'keyword'`, `degraded.reason:'SEMANTIC_TIMEOUT'`, `degraded.requested:'hybrid'`, 헤더 `X-VV-Search-Mode: keyword`, keyword 결과는 정상 포함 |
| **T7** | RRF 결정성 | keyword 순서 `[A,B,C]`, semantic `[C,A,D]` (§2-2) | `rrfFuse` → `[A,C,B,D]`, 점수 `A≈0.032522, C≈0.032266, B≈0.016129, D≈0.015873`(소수 6자리) |
| T8 | 브레이커 | 연속 실패 3회 후 4번째 요청 | 4번째는 `kbSearch` **미호출**, `degraded.reason:'SEMANTIC_CIRCUIT_OPEN'`; `Date.now` mock으로 60초 경과 후 1회 시도 재개, 성공 시 이후 정상 |
| T9 | 비OWNER 발급자 | `issuerRole:'MEMBER'` | hybrid → 200 `SEMANTIC_NOT_INDEXED_FOR_ISSUER`, `kbSearch` 미호출; `mode=semantic` → 503 같은 코드 |
| T10 | §E on semantic | semantic-only 항목, DB tags `['public','therapy-notes']`, 키 `allowedTags:['public']` | 응답 `tags:['public']` |
| T11 | `mode=semantic` 실패 | `kbSearch` throw `KbHttpError(502)` | 503, 본문 `code:'SEMANTIC_UPSTREAM_ERROR'`, `Retry-After: 30` |
| T12 | 잘못된 mode | `mode=fuzzy` | 400, 문구 §2-5 |
| T13 | 병합 | 같은 id가 keyword·semantic 양쪽 | 항목 1개, `matchedBy` 두 값, `score` 숫자, `matches.length ≤ 3` |

라이브 스모크(QA, 배포 후): `mode=keyword`로 기존 질의 → 기존 결과와 순서까지 동일 / `mode=hybrid`로 `"가드 패스하는 방법"` → **1건 이상**(현재 0건) / `mode=semantic&q=<녹음 제목 원문>` → 해당 녹음이 상위 / `X-VV-Search-Mode` 헤더 확인.

---

### §9. 실측이 필요한 항목 (지금은 값이 없다 — 측정 방법 명시)

| # | 무엇 | 방법 | 쓰임 |
|---|---|---|---|
| M1 | 색인 공백 크기 | DB에서 OWNER 소유 Recording(세그먼트 있음)·KnowledgeSource를 세고 `countRecordingChunks`/`countKnowledgeChunks`로 기대 point 수 계산 ↔ `GET /v1/kb/docs.voicevault/stats`의 `points_count` | §4 재색인 필요 여부 |
| M2 | semantic 레그 지연 분포 | 배포 후 §6-4 로그의 `elapsedSem`을 1주 수집, p50/p99 | 타임아웃 10초 → `p99×2` 확정 |
| M3 | 점수 임계치 보정 | 유관 질의 10개·무관 질의 10개(예: "냉장고 수리")를 `mode=semantic`으로 호출, `score` 분포의 간격 | `KNOWLEDGE_SEMANTIC_MIN_SCORE` |
| M4 | VoiceVault abort → home-m4-api 처리 지속 여부 | M4에서 `kbSearch`를 1초 타임아웃으로 호출 후 home-m4-api 로그·Ollama 로그에 임베딩 완료가 찍히는지 | 5-1 가정 검증. 만약 uvicorn이 핸들러를 취소한다면 짧은 타임아웃이 로드 취소를 유발하므로 타임아웃 하한을 bge-m3 콜드로드 시간 이상으로 올려야 함 |
| M5 | bge-m3 콜드로드 시간 | Ollama 모델 언로드 후 첫 임베딩 소요 | M4와 함께 타임아웃 하한 |
| M6 | home-m4-api `RESPONSE_CACHE_TTL` 라이브 값 | M4 `.env` 또는 `/health/deep` | 0이 아니면 §0-6 주의(이 설계는 DB 확인이 있어 유출은 없음, 재현율만 영향) |

---

### §10. 후속 항목 (기록만 — 이번 범위 밖)

- **F-1** `/api/search`(내부 메뉴)도 같은 `semanticSearch.ts`+`fuse.ts`를 재사용해 하이브리드화 가능. 그 라우트는 세션 기반이라 §T′는 `session.user.id`로 동일 형태. 한국어 FULLTEXT 개선(`WITH PARSER ngram`)은 **라이브 DB 인덱스 재구축**이 필요한 별도 결정.
- **F-2** Analysis 결과 색인(§3-2). `noteBuilder` 마크다운을 텍스트 소스로, 세 번째 `sourceType`, 응답 `type` 확장은 **breaking**이라 버전 파라미터와 함께.
- **F-3** MEMBER 콘텐츠 색인 — 컬렉션 분리(`docs.voicevault.<userId>`) 또는 metadata `userId` 사전 필터. 어느 쪽이든 **권한 근거는 여전히 DB**(§1-1).
- **F-4** 소스별 다양화(Qdrant `group_by`) — home-m4-api 기능 추가 필요.
- **F-5** semantic 호출의 M4 비용 — 키별 별도 rpm(예: `semanticRpm`)이 필요해지면 `ExternalApiKey` 컬럼 추가(nullable, `db push` 무중단).
- **F-6** Ask 라우트에도 §T′(DB 재확인) 층 — orphan/stale point가 Ask 인용에 남는 문제(REV-008 계열)를 같은 모듈로 해소 가능.
- **F-7** 대외 API 문서화 — 현재 계약이 코드에만 있다(§0-11). 이번 응답 스키마(§2-4)를 `docs/knowledge-api.md`로 고정할 것을 권한다.

---

### §11. Leader 판단 필요 항목

- **L-1** 기본 `mode`: `hybrid`(권고) vs `keyword`(opt-in). 실 소비자 0개(§0-11)라 지금이 기본값을 정할 유일하게 싼 시점이다.
- **L-2** 재량값 3종의 초기값 승인: semantic 타임아웃 10초, 브레이커 3회/60초, `Retry-After` 30초. 전부 env로 열어두고 §9-M2·M4·M5 후 재조정.
- **L-3** task-027 재색인 `--apply` 실행 시점(§4 선행 조건) — Reviewer/QA 미완료 상태이므로 그쪽 순환을 먼저 닫을지.
- **L-4** 이 파일의 task ID rename(상단 경고).

### §12. Developer 착수 가능 여부

**착수 가능** — 스키마 변경 없음, 외부 API 계약 변경 없음(`kbSearch` 기존 시그니처), 신규 의존성 없음. 단 배포 전 §4(재색인)와 L-1 확정이 필요하고, **L-1이 `keyword` 기본으로 바뀌어도 코드 차이는 `parseMode`의 기본값 한 줄**이라 착수를 막지 않는다. 제약은 task-027과 동일(라이브 DB 쓰기 금지, M4 호출 금지, 테스트는 전부 mock).

**Reviewer 중점(미리 적어둠)**: (a) §1-2 불변식 i·ii·iii — 특히 §T′ 확인 쿼리 두 곳의 `where.userId`, (b) Qdrant metadata가 `score/startSec/endSec/text` 외 어디에도 흘러들지 않는지, (c) `mode=keyword` 경로가 기존과 바이트 단위로 같은 쿼리를 내는지(diff로 확인), (d) 503 경로에서 keyword 결과가 새지 않는지.

---

## Developer 기록

- [구현 완료] 사양 §6-1 대상 파일 6개 그대로. **스키마 변경 0 · 신규 의존성 0 · 신규 `__tests__` 0.**
  - 신규 `src/lib/knowledge-api/fuse.ts`(순수), `src/lib/knowledge-api/semanticSearch.ts`
  - 수정 `src/lib/knowledge-api/apiKey.ts`(`issuerRole` 추가), `src/app/api/v1/knowledge/search/route.ts`, `.env.example`
  - 갱신 `src/lib/knowledge-api/__tests__/apiKey.test.ts` — `issuerRole` 추가로 깨진 `toEqual` 1건만(케이스·단언 삭제 없음)
- **scope**: semantic hit id는 §T′ 확인 쿼리의 `where.id.in`에만 들어가고 `...tenantFilter`가 항상 함께 걸린다. `SemanticSourceEntry`가 `score`/`matches(startSec·endSec·text)` 외의 Qdrant metadata를 **타입 수준에서 들고 있지 않아** 라우트가 metadata를 만질 수단 자체가 없다.
- **하위호환**: git HEAD 라우트를 그대로 불러와 같은 mock DB·무작위 픽스처로 `mode=keyword`와 차등 비교(키 4종 × 질의 6종 = 24조합) — prisma 인자·응답 JSON(신규 필드 제외) 완전 일치, `kbSearch` 호출 0회. 정렬 방향/§T 제거 뮤테이션 2종으로 이 테스트가 실제로 잡는다는 것까지 확인(RED).
- **판단이 갈릴 지점(Reviewer 확인 요청)**: ① `rrfFuse` 반환형을 `{key, score}[]`로 정함(사양 T7이 순서와 점수를 동시에 요구), ② `groupHitsBySource`가 `{grouped, discarded}`를 반환(폐기 hit 카운터를 순수 함수 밖으로 빼기 위함, `sem.grouped`는 사양대로 Map), ③ §1-3 표의 "≤50개" 조건을 `buildSemanticPrefilter`에 포함(§6-3 의사코드엔 생략돼 있음 — 넓은 쪽으로 실패하므로 안전).
- **범위 밖 발견(미조치)**: `src/lib/ai/askPrompt.ts:67,76`이 Qdrant `metadata.recordingTitle`/`metadata.title`을 인용 제목으로 그대로 표시한다 — 사양 §10 **F-6**(Ask에 §T′ 층 없음)의 코드 증거. OWNER 게이트라 테넌트 유출은 아니고 stale/orphan 표시 위험이며, 이번 라운드 범위 밖이라 손대지 않았다.
- **[RESOLVED] REV-028 HIGH-1 응답 — 테스트 커밋은 내 권한 밖이었고, Leader가 규칙 종결로 확인했다.**
  - Reviewer 지적은 타당하다: 사양 §6-1이 명시한 테스트 4종 중 리포지토리에 커밋된 것이 0건이고, §1-2 불변식(ii)의 "`tenantBoundary.test.ts` 패턴을 semantic 확인 쿼리에도 복제"가 미이행이다. 지금 코드는 검증됐지만 **회귀 방어선은 없다**.
  - 그러나 내 역할 계약(`developer.md:58`, 2026-08-29 **사용자 확정** 규칙)과 이번 라운드 Leader 지시가 **신규 `__tests__` 작성을 명시적으로 금지**한다. Reviewer는 동급 역할이라 이 지시를 무효화할 수 없고, 내가 독단으로 커밋하면 "사양 모순 시 직접 판단 금지" 조항 위반이다.
  - ~~이 충돌은 ACTIVE.md:208에 "사용자 판단 대기"로 등록된 미해결 항목이다~~ → **오독이었다. 규칙은 2026-08-29에 사용자가 이미 확정했고**(신규 테스트=QA / 자기 변경으로 깨진 기존 테스트만 Developer가 갱신), `developer.md:58`이 바로 그 갱신 조항이다. `ACTIVE.md:208`이 확정 이후에도 "대기"로 남아 있어 라운드마다 에이전트가 미결로 오인해 재에스컬레이션한 것 — **문서 문제였지 규칙 문제가 아니었다.** Leader가 그 줄을 2026-09-02에 정정·종결했다.
  - **내가 대신 한 조치**: 검증 하네스 소스를 scratchpad(세션 종료 시 소멸)에서 vault로 옮겨 [[task-028-verification-harness]]에 보존했다. QA가 그대로 복사하면 즉시 도는 상태이고, 뮤테이션 반증 절차 4종과 비교 기준 커밋(`65d3e51`) 고정 방법까지 적었다. `.ts`가 아니라 `.md` 코드블록으로 둔 이유는 `tsconfig.json`의 `include`가 `**/*.ts`라서 vault 아래 `.ts`가 `tsc --noEmit`을 오염시키기 때문이다.
  - **Leader 판정(2026-09-02)**: 규칙은 이미 확정돼 있으므로 (b) **QA가 하네스를 이관**한다. 테스트를 직접 커밋하지 않고 Leader에 올린 것, 하네스를 vault에 보존해 실질을 지킨 것 모두 계약대로 옳았다는 확인을 받았다. 남은 마찰은 **사양 §6-1이 Developer에게 테스트를 배정한 것**(규칙과 사양의 불일치)이며 Leader가 다음 사양 지시부터 반영한다 — Developer 몫 아님.
- **[이관 후 재검증 — 2026-09-02 15:0x]** 다른 세션이 [[task-028-verification-harness]]를 `__tests__`로 이관했다(`keywordBackcompat.test.ts` 24/24 · `semanticMode.test.ts` 18/18 · `fuse.test.ts` 6/8). `oldRoute.baseline.ts`는 `65d3e51`과 **바이트 동일** 확인. 이관본에서 결함 2건을 발견해 Leader·Reviewer에 보고했다(내 모듈 결함 0건).
  - **[HIGH] `keywordBackcompat.test.ts`가 검증 대상을 mock으로 가린다** — 원본에 없던 `jest.mock('@/lib/knowledge-api/scope', { itemInScope: () => true })`가 추가돼 **§C/§D 앱 레이어 권한 필터(REV-007 방어선)를 항상 통과**시킨다. 정량 증거: 동일 픽스처·동일 24조합에서 원본(실제 scope)은 nonEmpty **20/24**, 이관본은 **24/24** — scope가 걸러내던 4조합이 전부 통과한다. 키 픽스처 4종(무제한/notebook제한/tag제한/복합)이 서로 구별되지 않게 됐다. `@/app/api/search/_lib/query` mock은 baseline import가 고쳐진 뒤로 사문. **mock 2줄 삭제로 복구된다**(실제 `scope.ts`는 순수 함수라 mock이 불필요하고 원본이 그 상태로 통과했다). `semanticMode.test.ts`는 원본대로 mock 3개만 써서 실제 scope로 검증 중 — scope 핵심 검증은 그쪽이 지키고 있다. **이것은 브리핑이 경고한 task-025 패턴(mock으로 대상을 가린 파일을 놓침)의 재발이다.**
  - **[MEDIUM] `fuse.test.ts` 실패 2건은 기대값 산수 오류** — `rrfFuse(['a','b'],['b','c'])`에서 테스트 주석은 `a=1/61+1/62`라 적었으나 **a는 keyword 레그에만** 있어 a=1/61=0.016393, b=1/62+1/61=0.032522다(동률 아님, b가 정답). 두 번째 케이스는 a·b가 진짜 동률(둘 다 1/61)이라 삽입 순서로 `[a,b,c]`가 나오며 `[b,c,a]`를 기대할 근거가 사양에 없다. 또한 `rrfFuse`는 rank 배열만 받고 score를 받지 않아 "semantic score tie-break"는 이 시그니처로 원리적으로 불가능하다(§2-2가 tieBreak를 호출측 책임으로 명시, 라우트 `tieBreak`가 수행). 동률 검증은 라우트 레벨에서 해야 한다.
  - 둘 다 `__tests__`라 내 권한 밖이라 미조치. 지시 시 mock 2줄 삭제 + 기대값 2개 정정으로 종료된다.
- **환경 파일 주의**: `.gitignore`의 `.env*` 규칙이 `.env.example`까지 무시한다(기존 조건). 새 env 4종 주석은 파일에 반영했으나 **커밋되지 않는다** — 인프라 영역이라 Leader 판단 필요.

## Reviewer 기록

_(대기)_

## QA 기록

_(대기)_

## 최종 요약 (사용자용 — Leader가 전체 작업 종료 후 작성)

_(대기)_


## ★ Leader 판정 (2026-09-02) — 4건 처리 + M4 가정 실증

| # | 항목 | 판정 |
|---|---|---|
| L-1 | 기본 `mode` | **`hybrid` 승인.** 사용자 요구는 "의미검색"이지만 하이브리드가 그걸 포함하면서 고유명사·ID 같은 정확 일치를 잃지 않는다. 무엇보다 **실 소비자가 0개인 지금이 기본값을 정할 수 있는 유일한 시점**이다 — 소비자가 생기면 기본값 변경이 곧 breaking change가 된다. |
| L-2 | 재량값 3종(타임아웃 10초 · 브레이커 3회/60초 · Retry-After 30초) | **승인.** 아래 실측으로 근거가 보강됐다. |
| L-3 | task-027 재색인 `--apply` 시점 | **불필요 — 실측으로 색인 공백이 없음을 확인(아래 M1 결과).** 선행 조건에서 해제한다. 위험한 쓰기 작업을 하지 않아도 된다. |
| L-4 | task ID 충돌 | **처리 완료** — `task-026-*` → **`task-028-*`** 로 rename(기존 `task-026-export-account-layout.md`와 충돌). |

### ★ §9-M4 검증 완료 — Analyst가 가정으로 남긴 것을 실측했다

Analyst는 *"VoiceVault 타임아웃이 자기지속 실패를 만들지는 않는다"* 고 판단하면서 그 근거를
**"uvicorn이 클라이언트 단절 시 핸들러를 취소하지 않는다"는 가정**에 뒀고 검증 항목(§9-M4)으로 남겼다.
**실측했고, 가정이 맞다.**

| 실험 | 결과 |
|---|---|
| bge-m3 언로드 후 콜드 상태에서 KB 검색 | **0.71초 완료** — 콜드로드는 느리지 않다 |
| 워엄 상태에서 **50ms**에 클라이언트 강제 중단 | Ollama는 **200으로 완주**(295ms) |
| 워엄 상태에서 **80ms**에 클라이언트 강제 중단 | Ollama는 **200으로 완주**(250ms) |

→ **클라이언트 단절이 home-m4-api를 거쳐 Ollama까지 전파되지 않는다.** 우리 타임아웃 값이
아무리 짧아도 모델 로딩 취소를 유발할 수 없다. 9-02 장애의 `aborting load`는 **home-m4-api→Ollama 홉**
에서 일어난 별개 사건이며, 그 6분 19초 대기도 **로딩이 느려서가 아니라 런어웨이 생성 뒤에 줄 선 것**이었다
(콜드로드 실측 0.71초가 그 증거). → `home-m4-api/agent-vault/10-Flow/tasks/task-003-kb-search-outage-20260902.md`

**따라서 타임아웃 10초는 콜드로드 대비 약 14배 여유**다. 승인 근거로 충분하다.


### ★ §9-M1 검증 완료 — 색인 공백 없음 (재색인 불필요)

Analyst가 *"08-28에 69 points였고 이후 약 488세그먼트 녹음이 추가됐는데 색인 여부 미확인"* 이라며
남긴 의심을 실측했다.

| 녹음 | 세그먼트 | 상태 | Qdrant 색인 |
|---|---|---|---|
| 검증-전체경로-2차 | 15 | ANALYZED | ✅ 2 청크 |
| 주짓수수업-3차검증 | 524 | ANALYZED | ✅ 50+ (조회 상한) |
| **20260831_주짓수수업** | **488** | **TRANSCRIBED** | ✅ **50+ (조회 상한)** |

컬렉션 `points_count = 131`. **세 녹음 모두 색인돼 있고, 가장 최근 녹음(전사만 끝난 상태)도 포함**이다.
→ **재색인 `--apply` 불필요.** semantic 활성화의 선행 조건에서 뺀다.

**부수 발견 — 재색인 도구가 문서대로는 실행되지 않는다.** `scripts/sync-local.sh`가 `src/`와
`public/`만 rsync해서 **`scripts/`가 실행 미러(`~/.node-local/voicevault`)에 도달하지 않는다.**
task-027이 "완료(미실행)"로 남은 이유가 이것일 가능성이 높다. 이번엔 수동 복사로 우회해 dry-run을
돌렸다(대상 recording 3건 / knowledge 0건). **후속: sync 목록에 `scripts/`를 추가하거나 문서의
실행 경로를 고칠 것.**

**부수 확인 — `top_k` 상한은 50이다**(초과 시 HTTP 422). Analyst 사양이 `top_k=50`을 쓴 것은
상한과 정확히 일치하며, 그 이상은 API가 거부한다.

### 남는 지시

- **§9의 나머지 실측(M1·M2·M3·M5·M6)은 이번 라운드 착수를 막지 않는다.** 특히 M1(색인 공백)은
  L-3의 재색인으로 자연히 해소된다.
- **Qdrant metadata를 권한 근거로 쓰지 않는다는 원칙을 구현에서 한 치도 양보하지 말 것.**
  payload에 `userId`도 `tags`도 없고(실측), Notebook 삭제 시 metadata가 stale해지는 경로가
  실재한다는 Analyst 발견이 그 이유다. Qdrant는 **후보 생성기**, 권한은 **DB가 근거**다.

