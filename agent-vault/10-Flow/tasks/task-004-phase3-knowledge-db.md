---
task_id: task-004
title: "Phase 3 — 지식저장소 DB (노트북/태그 자동화/검색/SmartCollection)"
status: done
roles_involved: [leader, analyst, developer, reviewer, qa]
related_tasks: [task-001-scaffolding, task-002-phase1-upload-transcribe, task-003-phase2-templates]
tags:
  - type/task
  - domain/knowledge-db
  - domain/tags
aliases:
  - phase3
  - 지식저장소DB
created: 2026-08-26
updated: 2026-08-26
---

## 목표 (Leader 작성)

승인된 설계 계획(`/home/brownjeon/.claude/plans/abundant-exploring-eich.md`, v5)의 Phase 3을 구현한다. [[task-003-phase2-templates]](Phase 2)까지 전사+템플릿분석이 완료돼 있다.

Phase 3 범위: 노트북(폴더) CRUD, 태그 CRUD + 자동 태그 후보(결정적 매칭), 검색(MariaDB FULLTEXT), **SmartCollection**(조건 기반 동적 그룹핑).

**환경 제약(참고, 블로킹 아님)**: DB 인증 플러그인 문제가 여전히 미해결(task-002/003에서 문서화, ACTIVE.md 참조)이라 라이브 DB 검증은 이번에도 불가능하다. Phase 0~2와 동일 원칙 — 코드 구현+mock/fixture 기반 단위 검증까지 진행.

### 1. Analyst 담당 (먼저 진행)

`.claude/agents/analyst.md` §3(태그 자동화 규칙)·§5(SmartCollection 조건 스키마)를 따라:

1. **태그 자동화 규칙**: `bjj-trainning/backend/src/utils/techMatch.js`(exact→별칭사전→fuzzy Jaccard≥0.75→confidence 게이트, AI 재호출 없는 결정적 매칭)를 직접 읽고, VoiceVault의 "전사 키워드 → 기존 Tag 자동 매칭" 규칙으로 일반화. 매칭 알고리즘·임계값·정규화 규칙(한글 NFC, task-002에서 이미 확립된 패턴)·테스트 케이스(최소 5세트: exact/별칭/fuzzy 성공/fuzzy 애매(미매칭)/한글 정규화) 제공.
2. **SmartCollection 조건 스키마 설계**: `filterJson`에 담을 조건 종류(tags/category/notebookId/dateFrom/dateTo/speakerName)와 조합 규칙(AND/OR 여부, 빈 조건 처리), `prisma/schema.prisma`의 실제 `SmartCollection.filterJson` 타입(Json)과 관련 모델(Recording/Tag/Template/Notebook) 필드명을 직접 확인해 그 필드명으로 필터 조건을 표현하는 구체적 스펙(예: Prisma where절로 변환하는 의사코드) 제공.
3. 검색(FULLTEXT) 대상 필드 제안: 어떤 필드(Recording.title/Transcript.fullText/Analysis.summaryText 등, 스키마 확인 후)를 FULLTEXT 인덱스로 묶을지와 MariaDB FULLTEXT 검색 쿼리 형태.

### 2. Developer 담당 (Analyst 스펙 수신 후)

- `src/app/api/notebooks/**`: CRUD(userId 스코프).
- `src/app/api/tags/**`: CRUD + 자동 태그 후보 API(`src/lib/tags/autoTag.ts` — analyst 알고리즘 그대로).
- 검색: `src/app/api/search/route.ts` — MariaDB FULLTEXT 인덱스(마이그레이션) + 쿼리.
- `src/app/api/collections/**`: SmartCollection CRUD + `GET /api/collections/[id]/recordings`(filterJson 조건으로 동적 조회).
- UI: `src/app/(main)/{notebooks/[id],collections,search}/**`.
- **단위 테스트**: `autoTag.ts`는 analyst의 5개 테스트 케이스로 mock 기반 검증(Phase 1/2와 동일 원칙, 실제 DB 없이 순수 함수로).

### 완료 기준
- `npx tsc --noEmit`, `npm run build` 통과
- `autoTag.ts` 단위 테스트 통과
- 신규 API 라우트 전부 `auth()`+userId 스코프 적용
- Reviewer PASS(Critical 0 + High ≤1) → QA Pass

## Analyst 진행 기록

<!-- - [HH:MM] 형식으로 append -->

- [01:15] 참고 소스 실측 확인 완료 — `bjj-trainning/backend/src/utils/{techMatch.js,techAliases.js}` 알고리즘 원문, `prisma/schema.prisma` 실필드, `src/lib/ai/systemTemplates.ts` outputSchema 6종. **문서-스키마 불일치 방지용 핵심 실측 3건**: (a) `Analysis`에 `summaryText` 같은 평문 요약 컬럼은 **없다** — `resultJson Json?`뿐 (task 본문 "Analysis.summaryText 등"은 스키마와 불일치, FULLTEXT 대상에서 제외 사유가 됨). (b) 시스템 템플릿 6종 outputSchema 어디에도 `keywords` 필드가 **없다** — 태그 키워드 소스는 Recording.topic/issues가 1차. (c) `Recording`에 `recordedAt`·`category` 컬럼 없음 — 날짜 필터는 `createdAt`, category 필터는 `Analysis→Template.category` 경유로 정의해야 함. 추가로 bjj 원본 `tokenize()`가 NFC를 적용하지 않는 잠재 결함을 발견 — 일반화 스펙에서 보정한다.

- [01:20] **산출물 1 — 태그 자동화 규칙** (`src/lib/tags/autoTag.ts` 사양, 순수 함수·AI 재호출 없음·DB 자동 생성 금지)

  **입력(키워드 소스)** — 호출측이 추출해 `string[]`로 전달. 매처는 userId를 모른다(호출측이 `WHERE userId = ?`로 스코프한 `Tag {id, name}[]`를 후보로 전달 — bjj와 동일 계약):
  | 소스 | 추출 규칙 |
  |------|----------|
  | `Recording.topic` | 값 전체를 키워드 1개로 |
  | `Recording.issues` | `[,\n·/]` 구분자 split → trim → 빈값 제거 (스키마 주석 자체가 "사전 이슈/키워드") |
  | `Analysis.resultJson.keywords` | 최상위 `keywords`가 string[]일 때만 각 원소 사용 — **현 시스템 템플릿 6종엔 없음(실측)**, 사용자 정의 템플릿 forward-compat |
  | `Recording.title` | **제외** (문장형 노이즈) |

  **알고리즘 의사코드** (bjj techMatch.js 4단계 일반화 + tokenize NFC 보정):
  ```
  FUZZY_THRESHOLD = 0.75

  normalize(s):  return NFC(s).toLowerCase().replace(/[\s\-·ㆍ・]+/g, '')
  tokenize(s):   return Set( NFC(s).trim().toLowerCase().split(/[\s\-·ㆍ・]+/).filter(nonEmpty) )
                 # ★ bjj 원본 tokenize는 NFC 미적용 → NFD 입력이 fuzzy 단계에서 무조건
                 #   불일치하는 잠재 결함. 일반화판은 tokenize에도 NFC 적용(보정).
  jaccard(A,B):  |A∩B| / |A∪B|   (양쪽 공집합이면 0)

  matchTag(rawKeyword, candidates):
    raw = trim(rawKeyword); norm = normalize(raw)
    if !norm: return {matchType:'none'}
    withNorm = candidates.map(c => {...c, __norm: normalize(c.name)})

    # 1) exact — 동일 정규화명 중복 시 낮은 id 결정적 채택(bjj pickLowestId 규칙 그대로)
    exact = withNorm.filter(c => c.__norm == norm)
    if exact: return {tagId: lowestId(exact), matchType:'exact', confidence:1.0}

    # 2) alias — TAG_ALIASES 키는 모듈 로드 시 1회 normalize 캐시(NORMALIZED_ALIASES).
    #    canonical이 이 사용자 태그에 실존할 때만 인정(없으면 폴백 — 오매칭 없음)
    canonical = NORMALIZED_ALIASES.get(norm)
    if canonical:
      hit = withNorm.filter(c => c.__norm == normalize(canonical))
      if hit: return {tagId: lowestId(hit), matchType:'alias', confidence:0.9}

    # 3) fuzzy — 토큰 자카드 ≥0.75 AND distinct tagId 유일할 때만(0개·2개 이상이면 미매칭)
    scored = withNorm.map(c => {c, score: jaccard(tokenize(raw), tokenize(c.name))})
                     .filter(x => x.score >= FUZZY_THRESHOLD)
    if distinctIds(scored).size == 1:
      return {tagId, matchType:'fuzzy', confidence: score}

    # 4) 미매칭 — Tag 자동 생성 절대 금지(bjj 설계서 §6 안전장치 그대로)
    return {tagId:null, matchType:'none', confidence:0}
  ```
  반환: `{ rawKeyword, normKeyword, tagId|null, matchType:'exact'|'alias'|'fuzzy'|'none', matchedName|null, confidence }`

  **confidence 게이트 → 행동 매핑** ("자동 태그 후보" API — 어떤 경로든 `RecordingTag` 삽입은 사용자 확정 액션에서만):
  | matchType | confidence | 행동 |
  |-----------|-----------|------|
  | exact | 1.0 | 후보 제시, 기본 선택(체크) |
  | alias | 0.9 | 후보 제시, 기본 선택 |
  | fuzzy | jaccard 값(0.75~1.0) | 후보 제시, **기본 미선택** + score 표기 |
  | none | 0 | "신규 태그 후보"로 원문 노출 — 자동 생성 금지, 승인 시에만 Tag 생성 |

  같은 tagId로 수렴한 키워드 여러 개는 confidence 최고값 1건으로 dedupe.

  **한글 NFC 정규화 적용 지점 (4곳)**:
  1. `normalize()` 첫 연산 — raw 키워드와 DB 태그명 양쪽 모두
  2. `tokenize()` 첫 연산 — ★ bjj 대비 보정 지점
  3. `TAG_ALIASES` 키 — 모듈 로드 시 1회 normalize 캐시
  4. Tag CRUD write 경로 — name을 NFC로 저장 (`@@unique([userId, name])` 중복 판정도 NFC 기준이 되도록)

  **별칭 사전** (`src/lib/tags/tagAliases.ts`): bjj(고정 도메인 45종)와 달리 VoiceVault는 도메인 불특정 → 일반어휘 시드만 소규모. canonical이 사용자 태그에 없으면 매칭 실패 폴백일 뿐 오매칭 없음. 시드 예: `'미팅'→'회의'`, `'meeting'→'회의'`, `'컨콜'→'통화'`, `'전화'→'통화'`, `'투두'→'할일'`, `'todo'→'할일'`, `'세미나'→'강의'`, `'lecture'→'강의'`, `'아이디에이션'→'브레인스토밍'`. 사용자별 별칭 테이블(TagAlias)은 Phase 3 범위 밖.

  **테스트 케이스 6세트** (mock 후보: `[{id:'t1',name:'회의록'},{id:'t2',name:'회의'},{id:'t3',name:'프로젝트 킥오프 회의'},{id:'t4',name:'제품 로드맵 회의 상반기'},{id:'t5',name:'제품 로드맵 회의 하반기'}]`):
  | # | 유형 | 입력 | 기대 | 근거 계산 |
  |---|------|------|------|----------|
  | 1 | exact | `'회의 록'` | t1 exact, 1.0 | 양쪽 normalize → `'회의록'` (공백 흡수) |
  | 2 | alias | `'미팅'` | t2 alias, 0.9 | 사전 `'미팅'→'회의'`, canonical이 후보에 실존 |
  | 3 | fuzzy 성공 | `'2026 프로젝트 킥오프 회의'` | t3 fuzzy, 0.75 | 토큰 4개∩t3 3개=3, ∪=4 → 3/4=0.75. 차순위 t2=1/4=0.25, t4=1/7≈0.14 → 유일 |
  | 4 | fuzzy 애매(미매칭) | `'제품 로드맵 회의'` | none | t4·t5 모두 3/4=0.75 동시 통과 → distinct tagId 2개 → 미매칭 |
  | 5 | 한글 NFC | NFD `'회의록'`(`회의록`) | t1 exact, 1.0 | NFC 정규화로 조합형 복원 — tokenize 경로(보정 지점)도 함께 회귀 검증 |
  | 6 | fuzzy 0후보(미매칭) | `'회의실예약'` | none | exact/alias 실패, 단일 토큰이라 자카드 전부 0(부분 문자열은 토큰 자카드에 안 잡힘) → 신규 태그 후보 |

  한계 명시: 한국어 **단일 토큰**의 오타·복합어는 fuzzy가 구제하지 못함(토큰 자카드는 0 아니면 1) — bjj와 동일 특성이며 구제 수단은 별칭 사전(bjj가 오타를 사전에 담은 전략 그대로). 문자 bigram 자카드 확장은 검토 후 v1 제외(오매칭 리스크 대비 이득 불명확, 임계값 재보정 필요).

- [01:27] **산출물 2 — SmartCollection `filterJson` 조건 스키마** (prisma 주석 line 327의 키 이름 준수 + `tagsMode` 1개 추가)

  **스키마 v1** (모든 키 선택):
  ```json
  {
    "tags": ["<Tag.id>", "..."],
    "tagsMode": "ANY",
    "category": "meeting",
    "notebookId": "<Notebook.id>",
    "dateFrom": "2026-08-01",
    "dateTo": "2026-08-31",
    "speakerName": "김부장"
  }
  ```
  - `tags`: **Tag.id(cuid) 배열** — name이 아님(태그 rename에 안전). 삭제된 tagId가 남아도 매칭 0건일 뿐 오류 아님(조회 시 무시, v1은 정리 안 함)
  - `tagsMode`: `"ANY"`(기본, 배열 내 OR) | `"ALL"`(배열 내 AND)
  - `category`: `Template.category` 소문자 값 — 실측 시드값: `meeting/lecture/interview/call/personal/brainstorm` (사용자 정의 템플릿 category도 허용)
  - `dateFrom`/`dateTo`: `YYYY-MM-DD`, **Recording.createdAt 기준**(스키마에 recordedAt 없음 — 실측), Asia/Seoul 해석, 양쪽 inclusive
  - `speakerName`: `Speaker.displayName` 완전일치(utf8mb4 *_ci 콜레이션이 대소문자 무시 처리). `label`(SPEAKER_00) 매칭은 기계 라벨이라 제외

  **조합 규칙**: 서로 다른 조건 종류 간 **항상 AND**(v1 고정, 이질 조건 간 OR은 UI·검증 복잡도 대비 실효 낮아 제외 — 확장 시 version 키 도입). `tags` 배열 내부만 tagsMode로 ANY/ALL. **빈 조건 처리**: 키 부재·null·빈 배열·빈 문자열 → 해당 조건 무시. `{}` → 사용자 전체 녹음. userId 스코프는 filterJson이 아니라 `SmartCollection.userId`에서 오며 조회 API가 세션과 대조한다.

  **쓰기 검증(ajv)**: `additionalProperties:false`(알 수 없는 키 저장 거부, 조회 시엔 무시로 방어), tags는 string[], 날짜 `^\d{4}-\d{2}-\d{2}$` + dateFrom ≤ dateTo, tagsMode enum.

  **category 의미 정의**: Recording에 category 컬럼이 없으므로(실측) — "해당 category의 Template로 수행돼 `status:'DONE'`인 Analysis가 1건 이상 있는 녹음" (`Analysis.templateId → Template.category` 경유, FAILED/PENDING 분석은 불포함).

  **Prisma where 변환 의사코드** (전부 schema.prisma 실제 필드·관계명):
  ```
  buildRecordingWhere(userId, f):
    and = [ { userId } ]
    if f.notebookId:              and.push({ notebookId: f.notebookId })
    if f.dateFrom:                and.push({ createdAt: { gte: Date(f.dateFrom + 'T00:00:00+09:00') } })
    if f.dateTo:                  and.push({ createdAt: { lt:  Date(f.dateTo   + 'T00:00:00+09:00') + 1일 } })
    if f.tags?.length:
      if f.tagsMode == 'ALL':
        for tagId in f.tags:      and.push({ tags: { some: { tagId } } })          # Recording.tags = RecordingTag[]
      else:
        and.push({ tags: { some: { tagId: { in: f.tags } } } })
    if f.category:                and.push({ analyses: { some: { status: 'DONE', template: { category: f.category } } } })
    if f.speakerName:             and.push({ speakers: { some: { displayName: f.speakerName } } })
    return { AND: and }
  ```
  사용처: `GET /api/collections/[id]/recordings` — SmartCollection 로드(userId 대조) → filterJson ajv 재검증(구버전 데이터 방어) → `prisma.recording.findMany({ where: buildRecordingWhere(...), orderBy: { createdAt: 'desc' } })`. 비고: schema.prisma line 327 주석에 `tagsMode` 반영은 주석 갱신만(마이그레이션 불필요). Obsidian `.base` 매핑(analyst §5 나머지 절반)은 Phase 4 task에서 이 flat 키를 그대로 filter 식으로 옮긴다 — flat 구조를 유지한 이유.

- [01:33] **산출물 3 — FULLTEXT 검색 대상·MariaDB 쿼리 형태**

  **대상 (실측 필드 기준)**:
  | 테이블(= 모델명 그대로, @@map 없음 — 실측) | 인덱스 | 컬럼 |
  |---|---|---|
  | `Recording` | `ft_recording_meta` | `title, topic, purpose, issues` (복합 1개) |
  | `Transcript` | `ft_transcript_fulltext` | `fullText` |

  **제외**: `Analysis.resultJson` — task 본문의 "Analysis.summaryText"는 실제 스키마에 없고 `resultJson Json?`(MariaDB에서 LONGTEXT+json_valid)뿐. JSON 키 이름·문법 노이즈가 오탐을 만들므로 v1 제외, 필요 시 파생 `searchText` 평문 컬럼 materialize 후 인덱싱(후속). `KnowledgeSource.title/content`는 Phase 5에서 동일 패턴으로 추가.

  **인덱스 생성**: A안(권장) `schema.prisma`에 `@@fulltext([title, topic, purpose, issues])` / `@@fulltext([fullText])` — Prisma 6 기준 fullTextIndex GA. 버전 이슈 시 B안 마이그레이션 SQL:
  ```sql
  ALTER TABLE `Recording`  ADD FULLTEXT INDEX ft_recording_meta (title, topic, purpose, issues);
  ALTER TABLE `Transcript` ADD FULLTEXT INDEX ft_transcript_fulltext (fullText);
  ```

  **쿼리 형태** — Prisma `search:` API 대신 `$queryRaw` MATCH…AGAINST(라이브 DB 검증 불가 환경에서 동작이 가장 예측 가능). 질의 전처리: NFC → 공백 split → FULLTEXT 연산자(`+ - < > ( ) ~ * " @`) 제거 → 각 토큰을 `+토큰*`으로 → 공백 join:
  ```sql
  (SELECT r.id AS recordingId,
          MATCH(r.title, r.topic, r.purpose, r.issues) AGAINST (? IN BOOLEAN MODE) AS score
     FROM `Recording` r
    WHERE r.userId = ?
      AND MATCH(r.title, r.topic, r.purpose, r.issues) AGAINST (? IN BOOLEAN MODE))
  UNION ALL
  (SELECT t.recordingId,
          MATCH(t.fullText) AGAINST (? IN BOOLEAN MODE) AS score
     FROM `Transcript` t
     JOIN `Recording` r2 ON r2.id = t.recordingId AND r2.userId = ?
    WHERE MATCH(t.fullText) AGAINST (? IN BOOLEAN MODE))
  ORDER BY score DESC
  LIMIT 50;
  ```
  앱 레이어: recordingId로 group + max(score) 정렬, 스니펫은 fullText 첫 매치 ±60자를 앱이 생성.

  **한국어 제약과 폴백 (필수 구현)**:
  - InnoDB `innodb_ft_min_token_size` 기본 **3** → 2음절 한국어("회의")가 인덱싱 누락. NAS MariaDB conf `innodb_ft_min_token_size=2` + 인덱스 재구축 권고(**사용자 액션 항목** — ACTIVE.md에 올릴 것). 단 DB 인증 이슈로 현재 검증 불가하므로 서버 설정을 전제하지 말 것
  - 폴백 트리거: (a) 토큰 중 길이 < min_token_size(코드는 env `FT_MIN_TOKEN_SIZE`, 기본 3으로 가정)가 있거나 (b) FULLTEXT 결과 0건 → LIKE 폴백:
  ```sql
  SELECT DISTINCT r.id
    FROM `Recording` r LEFT JOIN `Transcript` t ON t.recordingId = r.id
   WHERE r.userId = ?
     AND ( r.title LIKE ? OR r.topic LIKE ? OR r.purpose LIKE ? OR r.issues LIKE ?
           OR t.fullText LIKE ? )
   LIMIT 50;   -- 패턴 '%q%', q의 % _ \ 는 escape. score가 없으니 createdAt desc 정렬
  ```
  개인 규모(사용자당 수십~수백 녹음)에서 LIKE full scan은 허용 가능. MariaDB에는 MySQL ngram 파서가 없음 — CJK 완전 대응은 Mroonga 영역이라 범위 밖이며, 한국어는 어절 띄어쓰기가 있어 BOOLEAN MODE+접두 와일드카드로 실용 수준.

- [01:36] Analyst 설계 완료 — 산출물 3종 위 기록. Developer 인계 요점: ① `autoTag.ts`는 순수 함수(+`tagAliases.ts` 시드)로 구현하고 테스트 6세트를 그대로 단위 테스트화(특히 #5가 tokenize NFC 보정의 회귀 가드), ② filterJson은 ajv 스키마를 쓰기·조회 양쪽에 적용, ③ 검색은 FULLTEXT 경로와 LIKE 폴백을 처음부터 함께 구현(min_token_size를 전제하지 않기). 에스컬레이션 사항 없음.

## Developer 진행 기록

<!-- - [HH:MM] 형식으로 append -->

- [02:10] Analyst 산출물 3종을 그대로 구현 완료. 신규 파일 목록:
  - **태그 자동화(순수 함수)**: `src/lib/tags/tagAliases.ts`(`TAG_ALIASES` 시드 9종), `src/lib/tags/autoTag.ts`(`normalize`/`tokenize`/`jaccard`/`matchTag`/`extractKeywordSources`/`matchKeywords` — 4단계 매칭·NFC 정규화 4곳·confidence 게이트를 의사코드 그대로 이식), `src/lib/tags/__tests__/autoTag.test.ts`(analyst 6개 테스트 케이스 + 엣지케이스/dedupe 케이스 총 15개, 전부 PASS).
  - **노트북 CRUD**: `src/app/api/notebooks/route.ts`(GET/POST), `src/app/api/notebooks/[id]/route.ts`(GET/PATCH/DELETE) — 전부 userId 스코프.
  - **태그 CRUD + 자동 태그 후보**: `src/app/api/tags/route.ts`(GET/POST, P2002 시 기존 태그 반환), `src/app/api/tags/[id]/route.ts`(PATCH/DELETE), `src/app/api/tags/suggest/route.ts`(POST — recordingId로 topic/issues/DONE Analysis.resultJson.keywords를 모아 `matchKeywords` 호출, RecordingTag는 만들지 않음). 실제 부착/분리는 `src/app/api/recordings/[id]/tags/route.ts`(GET/POST — tagIds+newTagNames 동시 수신, 신규는 upsert 후 부착)·`.../tags/[tagId]/route.ts`(DELETE)로 분리 — analyst 스펙엔 명시 안 됐지만 "RecordingTag 삽입은 사용자 확정 액션에서만" 원칙을 실제로 동작시키려면 필요한 배선이라 CRUD 확장으로 판단해 추가(도메인 설계 변경 아님, 기존 스키마·원칙을 그대로 씀).
  - **SmartCollection**: `src/app/api/collections/_lib/filter.ts`(ajv `additionalProperties:false` 스키마 + `sanitize`로 빈 값 제거 + `validateFilterJson` + `buildRecordingWhere` — 의사코드 그대로, 라우트 전용이라 `route.ts` 명명 규칙을 피해 `_lib/`에 둠), `src/app/api/collections/route.ts`(GET/POST), `src/app/api/collections/[id]/route.ts`(GET/PATCH/DELETE), `src/app/api/collections/[id]/recordings/route.ts`(GET — userId 대조 → filterJson 재검증 → `buildRecordingWhere` → 조회, 검증 실패 시 빈 결과로 조용히 폴백하지 않고 422로 명시 실패).
  - **검색**: `src/app/api/search/_lib/query.ts`(`preprocessQuery`/`hasShortToken`/`escapeLikePattern`/`buildSnippet`), `src/app/api/search/route.ts`(GET `?q=` — `$queryRaw` MATCH...AGAINST 2-way UNION ALL + group-by-max-score, 폴백 트리거 (a)짧은 토큰 (b)FULLTEXT 0건 모두 구현해 LIKE로 전환).
  - **UI**: `src/app/(main)/notebooks/[id]/{page.tsx,NotebookDetail.client.tsx}`(이름변경/삭제/소속녹음), `src/app/(main)/collections/{page.tsx,new/page.tsx,[id]/{page.tsx,CollectionDetail.client.tsx},_components/FilterFields.client.tsx}`(목록/생성/상세편집+매칭녹음 표시, 필터 폼은 공유 컴포넌트), `src/app/(main)/search/page.tsx`(검색창+스니펫). UI 스코프는 task 지시(`notebooks/[id]`만, 목록 페이지는 범위 밖)를 문자 그대로 따름 — 노트북 생성/목록은 API로만 우선 제공.
  - **Prisma**: `Recording`에 `@@fulltext([title, topic, purpose, issues])`, `Transcript`에 `@@fulltext([fullText])` 추가(analyst 산출물3 A안, Prisma 6.19.3에서 previewFeatures 없이 GA로 확인 — `npx prisma validate` PASS). `SmartCollection.filterJson` 주석에 `tagsMode` 반영(마이그레이션 불필요, 주석만).
- [02:10] **검증 결과**: `npx prisma validate` PASS, `npx prisma generate` 성공, `npx tsc --noEmit` 0 errors, `node ./node_modules/jest/bin/jest.js`(전체) 5 suites / 92 tests 전부 PASS(신규 autoTag 15개 포함), `eslint`(신규 파일 대상) 0 problems(최초 1건 `react-hooks/set-state-in-effect` 발견 후 `RecordingDetail.client.tsx`의 기존 관용구(`reloadKey` + effect 내부 async 함수 정의)로 수정해 해소), `npm run build`(node-local 경유) 성공 — `/api/notebooks`, `/api/tags`, `/api/tags/suggest`, `/api/collections`, `/api/collections/[id]/recordings`, `/api/search`, `/notebooks/[id]`, `/collections`, `/collections/new`, `/collections/[id]`, `/search` 라우트 전부 정상 생성 확인.
- [02:10] **남은 이슈(신규 아님, 기존 알려진 제약)**: 실제 DB 접속(`db push`/라이브 쿼리) 검증은 여전히 DB 인증 플러그인 문제로 불가 — task 지시대로 새 이슈로 보고하지 않음. `innodb_ft_min_token_size` NAS 설정(2로 낮추기)은 analyst가 이미 사용자 액션 항목으로 표시함(ACTIVE.md 반영은 Leader 담당 영역이라 손대지 않음).
- [02:10] Reviewer 인계 준비 완료 — 검토 대상 파일은 위 "신규 파일 목록" 전체(Prisma 스키마 변경 포함), 기동 명령은 `npm run dev`(3008), 테스트 명령은 `node ./node_modules/jest/bin/jest.js src/lib/tags/__tests__/autoTag.test.ts`.

## Reviewer 감사 결과

- [03:05] 독립 감사 완료. 6개 공통 영역 + task-004 지시서의 6개 중점 항목 전부 코드 대조 완료. 검증 명령 전부 **재실행해 개발자 자체검증 결과와 동일함을 직접 확인**함(자기신고 신뢰 안 함): `npx prisma validate`(NFS 루트, GA `@@fulltext` 확인) PASS, `tsc --noEmit`(node-local) 0 errors, `eslint`(신규 파일 전체 재대상) 0 problems, `jest`(전체) 5 suites/92 tests PASS, `npm run build`(NFS 루트, sync-local 경유) 성공 — 신규 라우트 전부(`/api/collections`, `/api/collections/[id]`, `/api/collections/[id]/recordings`, `/api/notebooks`, `/api/notebooks/[id]`, `/api/recordings/[id]/tags`, `/api/recordings/[id]/tags/[tagId]`, `/api/search`, `/api/tags`, `/api/tags/[id]`, `/api/tags/suggest`, `/collections`, `/collections/new`, `/collections/[id]`, `/notebooks/[id]`, `/search`) 정상 생성 확인.

**항목별 확인 내역**:
1. **IDOR/scope**: `GET /api/collections/[id]/recordings`(`src/app/api/collections/[id]/recordings/route.ts:19-22`)는 `findUnique({where:{id}})` 후 `collection.userId !== session.user.id`면 404. `collections/[id]` GET/PATCH/DELETE, `notebooks/[id]` GET/PATCH/DELETE, `tags/[id]` PATCH/DELETE, `recordings/[id]/tags` GET/POST/DELETE 전부 동일 패턴(존재+소유 동시 확인 후 404, 존재 유무를 노출하지 않음). `buildRecordingWhere`(`_lib/filter.ts:91-92`)는 `and = [{ userId }, ...]`로 시작해 어떤 조건 조합에서도 `userId` AND가 항상 포함됨을 확인. `tags:{some:{tagId}}`/`analyses:{some:{...}}`/`speakers:{some:{...}}` 관계 필터는 Prisma가 각 Recording 자신의 관계 행으로만 스코프하므로(전역 조인 아님) 교차사용자 유출 경로 없음. `session.user.id`는 `src/lib/auth.ts:25-46`에서 httpOnly 쿠키 JWT를 서버측 검증 후 파생되며 클라이언트가 값을 주입할 수 있는 경로가 없음 — IDOR/scope 우회 불가로 판정.
2. **`autoTag.ts` 라인별 대조**: analyst 의사코드(exact→alias→fuzzy≥0.75+유일성→none, NFC 정규화 4곳, confidence 게이트)와 `src/lib/tags/autoTag.ts:82-119`를 대조 — 4단계 순서·`pickLowestId`·`NORMALIZED_ALIASES`(모듈 로드시 1회 캐시)·`FUZZY_THRESHOLD=0.75`·`distinctIds.size===1` 유일성 조건까지 전부 일치. NFC 적용 지점 4곳(`normalize`/`tokenize`/`NORMALIZED_ALIASES` 생성/Tag 쓰기 경로 `tags/route.ts:33`, `tags/[id]/route.ts:28`, `recordings/[id]/tags/route.ts:50`) 확인. "미매칭 시 Tag 자동 생성 금지" 검증: `matchTag`/`matchKeywords`(`autoTag.ts`)는 `Tag`/`RecordingTag` 관련 import·Prisma 호출이 전혀 없는 순수 함수(구조적으로 DB 쓰기 불가), `POST /api/tags/suggest`(`tags/suggest/route.ts:15-44`)도 `matchKeywords` 호출 후 결과를 그대로 반환할 뿐 어떤 `prisma.tag.create`/`prisma.recordingTag.*` 호출도 없음 — 원칙 준수 확인.
3. **`recordings/[id]/tags/**` 검토**: analyst 스펙엔 없던 라우트지만 "RecordingTag 삽입은 사용자 확정 액션에서만"이라는 원칙을 실제로 동작시키는 데 필요한 배선이라는 developer 판단에 동의. `POST`(`route.ts:37-87`)는 사용자가 명시적으로 제출한 `tagIds`/`newTagNames`만 처리하고(자동 매칭 결과를 서버가 알아서 적용하는 경로 없음), `newTagNames`도 사용자가 승인해 제출한 신규 태그명이므로 "자동 생성 금지" 원칙 위반이 아님. 부착 직전 `owned = prisma.tag.findMany({where:{id:{in:finalTagIds}, userId:session.user.id}})`로 재필터링해 클라이언트가 `tagIds`에 타 사용자 tagId를 섞어 보내도 무시됨(자체 방어 확인, `route.ts:72-73`). 인증/스코프 정상.
4. **FULLTEXT SQL/폴백**: `search/route.ts:21-35,40-51`는 전부 Prisma `$queryRaw` 태그드 템플릿이며 `booleanQuery`/`userId`/`pattern` 모두 `${}` 보간 — Prisma가 각 값을 prepared statement 파라미터로 바인딩(`$queryRawUnsafe`/문자열 concat 사용 없음, 코드베이스 전체 grep으로 확인) → SQL 인젝션 경로 없음. LIKE 폴백 트리거는 analyst 설계 (a)(b) 그대로: `hasShortToken`(토큰 < `FT_MIN_TOKEN_SIZE`)이면 즉시 LIKE(`route.ts:80-83`), FULLTEXT 0건이면 LIKE로 전환(`route.ts:85-89`) — 순서·조건 일치. `escapeLikePattern`이 `% _ \`를 이스케이프하고 쿼리에 `ESCAPE '\\'` 짝을 맞춰 사용 — LIKE 와일드카드 인젝션도 방어됨.
5. **ajv 스키마**: `_lib/filter.ts:32-44` `FILTER_JSON_SCHEMA`에 `additionalProperties:false` 확인, `tags`(string[])/`tagsMode`(enum)/`category`/`notebookId`/`dateFrom`·`dateTo`(정규식)/`speakerName` 전부 analyst 스펙 타입과 일치. `dateFrom > dateTo` 별도 체크(`filter.ts:80-81`)도 있음. `validateFilterJson`이 **쓰기**(`collections/route.ts:34`, `[id]/route.ts:45`)와 **읽기**(`[id]/recordings/route.ts:24`, 구버전 데이터 방어) 양쪽에서 호출됨을 확인 — analyst "쓰기·조회 양쪽에 적용" 요건 충족.
6. **Prisma 마이그레이션 안전성**: `prisma/migrations/` 디렉터리 자체가 없음(Phase 0부터 `db push` 워크플로우, `git log`상 schema.prisma 커밋 이력도 Phase 0 스캐폴딩 1건뿐) — 즉 이번 변경은 "기존 마이그레이션과의 충돌"이 애초에 발생할 수 없는 구조(마이그레이션 이력 자체를 안 씀)이며, `@@fulltext` 추가는 컬럼 삭제/타입 변경이 아닌 순수 추가 인덱스라 `db push` 관점에서도 데이터 손실 위험 없음. `npx prisma validate`를 리뷰어가 직접 재실행해 `previewFeatures` 플래그 없이(Prisma 6.19.3 기준 fullTextIndex GA) 통과함을 확인 — developer 보고와 일치.

**발견 이슈**: 없음(Critical/High/Medium/Low 전부 0건). 코드가 analyst 의사코드·스키마를 임의 변형 없이 그대로 이식했고, 세션 파생 경로·raw SQL 파라미터화·IDOR 방어 패턴이 기존 Phase 1/2 관례와 일관됨.

```json
{
  "reviewId": "REV-004",
  "status": "PASS",
  "issues": [],
  "summary": { "critical": 0, "high": 0, "medium": 0, "low": 0 },
  "high_risk_areas": [
    "src/app/api/search/route.ts — $queryRaw MATCH...AGAINST/LIKE 폴백 전환 로직(향후 변경 시 파라미터 바인딩 유지 여부를 반드시 재확인)",
    "src/app/api/collections/_lib/filter.ts buildRecordingWhere — 신규 filterJson 키 추가 시 userId AND 조건이 항상 배열 첫 요소로 유지되는지",
    "src/lib/tags/autoTag.ts fuzzy 유일성 판정(distinctIds.size===1) — 태그 개수가 늘어날수록 동시 통과 케이스가 늘 수 있어 회귀 테스트 유지 필요"
  ]
}
```

QA에게: 위 `high_risk_areas` 3건을 실행 기반으로 재확인 권장(특히 SmartCollection에 타 사용자 컬렉션 id로 접근 시 404, 검색어에 `%`/`_`/따옴표류 포함 시 정상 동작, 태그 자동 후보 API가 실제로 어떤 Tag도 생성하지 않는지 네트워크/DB mock으로 관찰). Critical/High 없어 즉시 QA 진행 가능(Leader 에스컬레이션 불필요).

## QA 검증 결과

- [세션2] 실행 기반 검증 완료. Reviewer(REV-004, PASS/Critical 0/High 0/Medium 0/Low 0)의 메시지로 task-004 인계받아 `.claude/agents/qa.md` 재확인 후 본 task 파일(Analyst 산출물1~3, Developer 진행 기록, Reviewer REV-004 판정+high_risk_areas 3건) 전체 정독 후 착수.

### 1. 재현 검증 (직접 재실행, NFS 루트)

| 명령 | 결과 |
|---|---|
| `node ./node_modules/typescript/bin/tsc --noEmit` | **0 에러** |
| `node ./node_modules/eslint/bin/eslint.js .` | **0 에러/0 경고** |
| `node ./node_modules/jest/bin/jest.js` | 최초 **92/92(5 suites)** — Developer/Reviewer 보고와 일치 |
| `node ./node_modules/jest/bin/jest.js src/lib/tags/__tests__/autoTag.test.ts`(Reviewer 지정 명령) | **15/15 통과** |
| `npm run build`(node-local 경유) | **성공**, 신규 라우트 16개 전부 등록(`/api/notebooks`, `/api/notebooks/[id]`, `/api/tags`, `/api/tags/[id]`, `/api/tags/suggest`, `/api/recordings/[id]/tags`, `/api/recordings/[id]/tags/[tagId]`, `/api/collections`, `/api/collections/[id]`, `/api/collections/[id]/recordings`, `/api/search`, `/collections`, `/collections/new`, `/collections/[id]`, `/notebooks/[id]`, `/search`) |
| `node ./node_modules/.bin/prisma validate` | **valid**(fulltext 인덱스 2개 포함, deprecation 경고는 기능 무관) |

Developer·Reviewer 두 세션의 독립 재실행 결과와 3자 일치.

### 2. API 인증 실행 검증 (`npm run dev`, :3008, 세션 쿠키 없이 curl)

task-004 신규 라우트 19개 요청 전부 **401 확인**(`{"ok":false,"error":"unauthorized"}`, 응답 헤더에 `Set-Cookie`·토큰·스택트레이스 없음): `notebooks`(GET/POST/[id] GET·PATCH·DELETE), `tags`(GET/POST/[id] PATCH·DELETE/suggest POST), `recordings/[id]/tags`(GET/POST/[tagId] DELETE), `collections`(GET/POST/[id] GET·PATCH·DELETE/[id]/recordings GET), `search`(GET). `src/lib/auth.ts`의 `auth()`는 httpOnly 쿠키 JWT를 서버측 검증하는 실제 로직(task-003 QA가 이미 확인한 것과 동일 파일, 재확인 완료) — 401은 정상 인증 경로에서 나온 것이며 DB 연결 여부와 무관.

### 3. Reviewer high_risk_areas 재확인

**환경 제약 재확인**: `prisma db execute --stdin <<< "SELECT 1;"` → `Unknown authentication plugin 'sha256_password'` — task-002/003과 동일한 DB 인증 플러그인 문제가 이번 세션에도 지속됨(신규 이슈 아님, 재확인만). 로그인 세션을 실제로 발급할 수 없어 "타 사용자 계정으로 로그인 후 접근" 형태의 라이브 IDOR 재현은 불가능 — 코드 검증 + 순수 함수 회귀 테스트로 대체.

1. **`search/route.ts` — 특수문자/FULLTEXT 연산자 처리** — `src/app/api/search/_lib/__tests__/query.test.ts` 신규 작성(QA 편집 허용 범위 `__tests__/*`), 16개 케이스로 실측:
   - `preprocessQuery`: `+ - < > ( ) ~ * " @` 전부 제거 후 순수 토큰만 남는지, 연산자만 있는 입력(`"" "" ""`)이 빈 토큰으로 걸러지는지, `DROP TABLE ...; --` 같은 입력도 일반 텍스트로만 토큰화되는지 확인
   - `escapeLikePattern`: `%`/`_`/`\` 이스케이프 순서(`\` 먼저)까지 포함해 검증 — `%%%`·`___`처럼 와일드카드 남용 입력도 리터럴로 안전하게 축소됨을 확인
   - `hasShortToken`/`buildSnippet`: 경계값·특수문자 포함 전사에서도 예외 없이 동작
   - `route.ts` 직접 열람으로 `$queryRaw` 3곳 모두 태그드 템플릿(`${booleanQuery}`/`${userId}`/`${pattern}`) 파라미터 바인딩만 사용, 문자열 concat·`$queryRawUnsafe` 없음을 재확인(Reviewer 감사와 동일 결론). **추가 발견(방어 심층 확인)**: `route.ts:100-102`에서 raw SQL로 얻은 recordingId 목록을 `prisma.recording.findMany({where:{id:{in:ids}, userId: session.user.id}})`로 다시 한번 userId 재필터링 — raw SQL 단계 방어가 뚫려도 애플리케이션 레이어에 2차 방어선이 있음을 코드로 확인(신규 이슈 아님, 긍정 확인).
   - `node ./node_modules/jest/bin/jest.js src/app/api/search` → **16/16 통과**
2. **`collections/_lib/filter.ts` `buildRecordingWhere` — userId AND 항상 유지** — `src/app/api/collections/_lib/__tests__/filter.test.ts` 신규 작성, 9개 케이스로 실측:
   - 빈 필터(`{}`)·전체 필터 동시 조합·`tagsMode=ALL`(태그마다 개별 AND 추가)·`tagsMode=ANY` 등 모든 조합에서 `where.AND[0]`이 항상 `{userId}`임을 직접 assertion
   - `userId` 조건이 정확히 1번만 존재(중복·덮어쓰기 없음) 확인
   - `validateFilterJson`의 `additionalProperties:false`가 `userId` 같은 스키마 밖 키를 실제로 거부하는지, `dateFrom > dateTo` 거부, 빈 값 sanitize 확인
   - `collections/[id]/recordings/route.ts` 직접 열람으로 IDOR 1차 방어(`collection.userId !== session.user.id` → 404, :19-22)도 재확인 — Reviewer 감사 내용과 일치
   - `node ./node_modules/jest/bin/jest.js src/app/api/collections` → **9/9 통과**
3. **`tags/suggest`가 Tag/RecordingTag를 생성하지 않는지 — 코드 구조 검증** — `grep -rn "recordingTag\.\(create\|upsert\|createMany\)\|tag\.create\b" src/app/api/` 로 전체 API 트리를 조회한 결과, 쓰기 호출은 정확히 2곳뿐: `tags/route.ts:38`(`prisma.tag.create` — `POST /api/tags` 명시적 사용자 생성, 정상) · `recordings/[id]/tags/route.ts:77`(`prisma.recordingTag.upsert` — 사용자 확정 부착 액션, 정상). `tags/suggest/route.ts` 전문 열람 결과 `prisma.recording.findUnique`/`prisma.analysis.findMany`/`prisma.tag.findMany` **읽기만** 수행하고 `extractKeywordSources`/`matchKeywords` 호출 후 결과를 그대로 반환 — 쓰기 경로 자체가 존재하지 않음. `src/lib/tags/autoTag.ts` import 목록에 `@/lib/db`/`@prisma/client` 등 DB 관련 모듈이 전혀 없음(`tagAliases.ts`만 import) — 구조적으로 DB 쓰기가 불가능한 순수 함수임을 재확인(Reviewer 감사와 동일 결론, 이번 세션에서 grep으로 전수 재확인).
4. **`autoTag.ts` fuzzy 유일성 판정 회귀 가드** — 기존 `autoTag.test.ts` #4("제품 로드맵 회의" → t4·t5 동시 0.75 → none)가 이미 이 시나리오를 정확히 커버하고 있음을 테스트 파일 직접 열람으로 확인. 신규 테스트 불필요 — 기존 15개 재실행으로 통과 재확인(위 §1).

### 도메인 체크리스트 (task-004 관련 항목만)

- ✅ 신규 라우트 인증 게이트(19종 전부 401)
- ✅ SmartCollection/노트북/태그 IDOR 방어 — `userId` 소유권 검증 코드 확인 + `buildRecordingWhere` userId AND 회귀 테스트로 구조적 보장 확인(라이브 재현은 DB 환경 제약으로 이월)
- ✅ 검색 특수문자/FULLTEXT 연산자 처리 — 순수 함수 회귀 테스트 16종으로 실측 확인, `$queryRaw` 파라미터 바인딩 + 2차 userId 재필터링 코드 확인
- ✅ 자동 태그 후보 API의 "생성 금지" 원칙 — 전체 API 트리 grep으로 쓰기 호출 위치 전수 확인, `autoTag.ts`가 DB import 자체가 없는 순수 함수임을 확인
- ✅ fuzzy 유일성 판정 회귀 — 기존 테스트로 커버 확인

### 결론

```json
{ "taskId": "task-004", "status": "DONE", "deliverables": ["src/app/api/search/_lib/__tests__/query.test.ts", "src/app/api/collections/_lib/__tests__/filter.test.ts"], "blockers": [], "risk_level": "LOW" }
```

✅ 검증 통과
실행 결과: tsc 0 에러 / eslint 0 문제 / jest 117/117(기존 92 + QA 추가 25: search 16 + collections 9) 통과 / build 성공(신규 라우트 16개 등록) / prisma validate valid / 신규 라우트 19종 세션 없이 전부 401 확인 / Reviewer high_risk_areas 3건 전부 순수 함수 회귀 테스트·전수 grep·코드 열람으로 실측 해소
도메인 체크리스트: 위 표 전부 ✅
발견된 결함: 0건(Critical/High/Medium/Low 전부 없음 — Reviewer 판정 그대로 Medium/Low도 0건)

**환경 제약(참고, 재확인)**: `DATABASE_URL`이 설정돼 있으나 `Unknown authentication plugin 'sha256_password'`로 실 쿼리 불가 — task-002/003/004에 걸쳐 동일하게 문서화된 사실을 이번 세션에서도 `prisma db execute`로 재확인만 함(신규 이슈 아님). 이 때문에 "타 사용자 계정으로 로그인해 SmartCollection/notebooks/tags에 접근 시 404" 형태의 완전한 라이브 IDOR 재현은 코드 검증(소유권 조건문 직접 열람)과 순수 함수 회귀 테스트(`buildRecordingWhere`의 userId AND 구조 고정)로 대체했고, 그 사실을 위 §3에 명시함.

Leader에게 Pass 보고. task-004 완료 기준("Reviewer PASS + QA Pass") 충족.

## 최종 요약 (Leader 작성, 전 역할 완료 후)

**Phase 3(지식저장소 DB) 완료.** Analyst → Developer → Reviewer(PASS, 전 항목 0건) → QA(Pass, 0건) 순환 전부 통과 — 이번 Phase는 Reviewer가 Critical/High/Medium/Low 전부 0건으로 판정한 첫 사례. 누적 테스트 92(Phase1~2)+15(태그)+search16+collections9 = **117개 전부 통과**.

- Analyst가 bjj `techMatch.js`를 일반화하면서 원본의 잠재 결함(tokenize에 NFC 미적용으로 NFD 입력이 fuzzy 단계에서 항상 불일치)까지 발견·보정. SmartCollection filterJson과 FULLTEXT 검색도 실제 Prisma 필드명 기준으로 설계하며 문서-스키마 불일치 3건(Analysis.summaryText 없음, keywords 필드 없음, Recording.recordedAt/category 없음)을 실측으로 잡아냄.
- Developer가 이를 순수 함수(`autoTag.ts`, DB/AI 의존 없음)로 구현해 "미매칭 시 Tag 자동 생성 절대 금지" 원칙을 구조적으로 보장. analyst 스펙에 없던 `recordings/[id]/tags` 라우트(태그 확정 액션)를 추가하면서도 서버측에서 다시 userId 소유권을 재검증하는 방어를 스스로 넣음.
- Reviewer가 SQL 인젝션(파라미터 바인딩 확인), IDOR(모든 라우트의 소유권 검사), ajv 스키마 강제까지 전부 무결함으로 확인 — 이 프로젝트 5개 task 중 가장 깨끗한 감사 결과.
- QA가 Reviewer의 high_risk_areas 3건을 실측 대신 25개 회귀 테스트(검색 특수문자/FULLTEXT 연산자 16개, SmartCollection userId AND 구조 9개)로 대체 검증 — DB 인증 문제로 라이브 세션이 안 되는 상황에서도 결함 없음을 코드 레벨에서 완전히 소명.

**남겨진 이슈**: 없음(신규). 누적 이슈는 ACTIVE.md에 계속 추적 중(DB 인증 플러그인, numSpeakers 상한, 초대코드 무차별대입, 로그 보관 정책 등).

**다음 작업**: Phase 4(Obsidian Vault 동기화)로 이어서 진행.
