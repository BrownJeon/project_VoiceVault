---
tags:
  - type/task
  - domain/ui
  - domain/api
aliases:
  - task-015
  - CRUD 완결성 개선
status: doing (2026-08-27 project-4b 세션이 착수 — 선행 조건이던 task-013 마무리·AI 연동 정상화 완료됨)
created: 2026-08-27
---

# task-015 — 전 엔티티 수정·삭제(CRUD) 완결성 개선

## 사용자 요구사항 (2026-08-27)

> **"전사데이터나 템플릿, 지식소스 등의 모든 항목들에 대해서 수정, 삭제가 가능해야 한다."**

[[task-014-live-browser-e2e]] 준비 과정의 사전 코드 조사에서 **수정·삭제 수단이 없는 엔티티 6종**이 확정됐다. 사용자 결정에 따라 **브라우저 E2E 검증(task-014)보다 이 개선 라운드를 먼저 진행**한다(A안) — 개선된 화면까지 한 번에 검증해 재테스트 중복을 없애기 위함.

## 현황 근거 (사전 조사 실측)

`src/app/api` 전체 HTTP 메서드 grep + UI 뮤테이션 호출 grep 결과:

- **완비**: Notebook, SmartCollection, 지식 API 키(폐기), ShareLink(폐기), Recording 부가정보·화자명(ContextForm)
- **API는 있는데 UI가 없음**: Template(PATCH/DELETE), KnowledgeSource(PATCH/DELETE), Tag(PATCH/DELETE), RecordingTag(POST/DELETE), QaThread(DELETE)
- **API조차 없음**: Recording 본체 삭제, Transcript 세그먼트 수정

## 작업 항목

우선순위 순. 각 항목은 Developer→Reviewer→QA 순환을 거친다.

### IMP-001 · 녹음 삭제 [HIGH]

- **문제**: 잘못 업로드한 녹음을 지울 수단이 전혀 없다. `/api/recordings/[id]`에 DELETE 라우트 자체가 없음.
- **작업**:
  - `DELETE /api/recordings/[id]` 신설 — 소유권 검증 필수(타 사용자 IDOR 차단)
  - 연쇄 정리 범위 확정·구현: Transcript/TranscriptSegment/Speaker, Analysis, MindMap, ShareLink, RecordingTag, 업로드된 오디오 파일, `knowledge-vault/` 파생 노트, Qdrant 포인트
  - `/recordings` 목록 + `/recordings/[id]` 상세에 삭제 버튼(확인 다이얼로그)
  - TRANSCRIBING 상태(진행 중) 녹음 삭제 정책 결정 — 차단할지, 취소 후 삭제할지
- **부수 효과**: [[task-002-phase1-upload-transcribe]]의 MEDIUM 이슈(fire-and-forget 고아 TRANSCRIBING 레코드) 정리 수단이 생긴다.
- **주의**: vault 노트 삭제는 [[task-005-phase4-obsidian-vault]]에서 동시성 race로 HIGH가 났던 영역 — `withUserLock` 경유 필수.

### IMP-003 · 템플릿 수정·삭제 UI [HIGH]

- **문제**: API(PATCH/DELETE)는 있는데 화면이 없어, 오타 하나 고치려면 템플릿을 새로 만들어야 한다.
- **작업**: `/templates/[id]` 상세·편집 화면 신설(`/templates/new`의 필드 빌더/JSON 입력 UI 재사용), 삭제 버튼 추가
- **주의**: 시스템 템플릿 6종은 API가 이미 403으로 보호 중 — UI에서도 편집/삭제 버튼을 비활성화하고 이유를 표시. 분석에 사용 중인 템플릿 삭제 시 기존 Analysis 처리 정책 확인(FK 제약 — [[task-001-scaffolding]] MEDIUM 기록 참조).

### IMP-004 · 지식소스 상세·수정·삭제 UI [HIGH]

- **문제**: 상세 페이지 자체가 없고 목록만 존재. API(PATCH/DELETE)는 구현돼 있음.
- **작업**: `/knowledge/[id]` 상세 페이지 + 수정(제목·태그·본문)·삭제
- **연동 확인**: 삭제 시 Qdrant 포인트 제거와 vault `_Knowledge/` 노트 정리가 실제로 되는지 — [[task-008-phase7-ask-qa]]에서 "삭제된 KnowledgeSource의 point가 실제로 지워지는지 미확인"으로 남아 있던 항목을 이번에 함께 해소
- **부수 효과**: [[task-006-phase5-knowledge-source]]에 남은 "중복 경고의 기존 소스 제목이 링크가 아님"도 상세 페이지가 생기면 해소 가능

### IMP-002 · 전사 텍스트 수정 [MEDIUM]

- **문제**: 전사 오류를 고칠 수단이 없다(화자 표시명만 ContextForm으로 수정 가능).
- **작업**: TranscriptSegment 텍스트 인라인 편집 API+UI
- **선결 설계 판단(Analyst)**: 전사를 수정했을 때 이미 생성된 파생물(Analysis, MindMap, vault 노트, Qdrant 임베딩)을 재생성할지/무효 표시할지/그대로 둘지 정책을 먼저 확정한 뒤 구현한다. 이 판단 없이 구현하면 데이터 정합성이 깨진다.

### IMP-002b · 화자명·부가정보 수정 시 파생물 재생성 [MEDIUM]

*(2026-08-27 추가 — Analyst 설계 §5 권고를 Leader가 채택. IMP-002와 같은 정책 기준을 옆 라우트에 일관 적용하는 범위 확장이므로, Reviewer/QA는 IMP-002와 **별개 항목으로** 검증한다.)*

- **문제**: `context/route.ts`(화자 표시명·topic/purpose/issues 저장)가 저장 후 noteBuilder/syncRecordingToKb를 호출하지 않는다. 화자 표시명은 vault 노트(frontmatter `speakers`, "전사 원문" 블록)와 Qdrant 청크(청크 text의 `화자명: ` 접두, metadata.speakerNames)에 **실제 포함되는 값**인데도 수정이 파생물에 반영되지 않고 다음 분석 DONE까지 stale로 남는다.
- **작업**: context 저장 성공 후 IMP-002와 동일한 fire-and-forget 재생성 트리거(`noteBuilder` + `syncRecordingToKb`, 동일 직렬화 락 경유) 추가.
- **정책 주의**: 화자명·부가정보 수정은 `Transcript.contentVersion`을 올리지 **않는다** — 전사 "내용" 변경이 아니므로 Analysis stale 배지를 유발하지 않는다(표시명 고칠 때마다 재분석 배지가 뜨면 사용자 기대 위반). 상세 근거·수용 기준은 Analyst §5·§6 AC-B1~B3.

### IMP-005 · 태그 부착·관리 UI [MEDIUM]

- **문제**: 태그 API는 완비(CRUD+suggest)인데 UI는 컬렉션 필터의 조회용뿐. 부착/해제/이름변경/삭제 수단이 없다.
- **작업**: `/recordings/[id]`에 태그 부착·해제 UI(`/api/tags/suggest` 추천 연동), 태그 이름변경·삭제 수단(별도 관리 화면 또는 인라인)
- **주의**: `tags/suggest`가 Tag를 생성하지 않는 성질([[task-004-phase3-knowledge-db]]에서 전수 grep으로 증명)을 깨뜨리지 말 것.

### IMP-007 · 로그인 딥링크 보존 [MEDIUM]

- **문제**: `/login`의 Google 링크가 `callbackUrl`을 전달하지 않아, middleware가 딥링크를 붙여 보내도 항상 `DEFAULT_NEXT_PATH`로 착지한다. [[task-013-nav-and-list-pages]]에서 "다음 라운드 후보"로 이월된 항목(보안 결함 아님).
- **작업**: 로그인 페이지가 `callbackUrl`을 읽어 `/api/auth/google?callbackUrl=...`로 전파. `sanitizeNextPath` 검증은 그대로 유지(오픈 리다이렉트 방지).
- **주의**: OAuth 플로우 파일 수정이므로 Reviewer 감사 깊이를 유지한다.

### IMP-006 · Ask 스레드 삭제 UI [LOW]

- **작업**: `/ask` 목록에 삭제 버튼(API DELETE는 이미 존재)

## 공통 검증 요구

- 모든 신규 DELETE/PATCH 경로에 **소유권 검증(IDOR 차단)** 필수 — [[task-007-phase6-knowledge-api]]에서 테넌트 경계 부재로 Critical 2건이 났던 전례가 있다.
- 삭제는 **확인 다이얼로그** 필수, 되돌릴 수 없음을 명시.
- 연쇄 삭제(파일·vault·Qdrant)는 부분 실패 시 동작을 정의하고 회귀 테스트로 고정.
- 기존 회귀 스위트(53 suites / 583 tests)가 깨지지 않아야 하며, 신규 경로마다 테스트를 추가한다.

## 완료 후

1. 본 문서에 결과 기록 → board.md/ACTIVE.md 갱신
2. **[[task-014-live-browser-e2e]] 착수** — 개선된 화면 포함 전체 브라우저 E2E 검증(52개 시나리오). task-014의 커버리지 매트릭스와 B6·B7·B8·D4·F6·H4 시나리오는 이 라운드 결과에 맞춰 갱신할 것.

## Analyst 설계 — IMP-002 파생물 정책

- [11:24] IMP-002 선결 설계 판단 완료 — 아래 §1~§6. 코드 실측 기반(promptBuilder/noteBuilder/kbChunk/kbSync/schema.prisma/userLock/analyze·mindmap·context 라우트 전부 직접 확인). 핵심 결정 한 줄 요약: **결정적 파생물(fullText·vault 노트·Qdrant 청크)은 자동 재생성, LLM 파생물(Analysis·MindMap)은 stale 표시 + 수동 재분석, 스냅샷(Qa 이력)은 방치. 수정 범위는 v1에서 텍스트·화자 재할당만 허용(분할/병합/삭제 불허)** — 이 범위 제한 덕에 청크 경계·point ID가 불변이라 task-008 미해결 항목(Qdrant point 삭제 실검증)에 의존하지 않고 구현 가능하다.
- [11:34] Leader 결정 수신·반영 — ① noteBuilder 렌더 "templateId당 최신 DONE 1건" **채택**(§2에 최신 판정 기준 확정, [[task-005-phase4-obsidian-vault]]에 개정 주석 기록 완료) ② context 라우트 재생성 트리거 **채택** → 작업 항목 IMP-002b로 별도 등재(§5·AC-B1~B3). 구현 순서는 IMP-001 완료 후(파일 충돌 방지 — Leader 지시). IMP-001 결과가 나오면 삭제 시 vault/Qdrant 정리 방식과 본 설계의 정합성을 교차 확인 예정.

### §1 파생물 의존 그래프 (코드 실측)

```
TranscriptSegment.text / .speakerId
 ├─ [동기 파생·같은 애그리거트] Transcript.fullText
 │     생성: alignSpeakers.buildFullText() — seq순 text를 '\n' join (alignSpeakers.ts:121-124)
 │     소비: /api/search (MATCH fulltext + LIKE 폴백 + snippet), /api/v1/knowledge/search(대외 API),
 │           RecordingDetail.client.tsx. 스키마 @@fulltext([fullText]) 인덱스는 컬럼 갱신 시 자동 추종.
 ├─ [LLM 파생] Analysis.resultJson
 │     analyze/route.ts:38-72가 호출 시점에 segments를 읽어 buildVars→{{transcript}}로 프롬프트에 주입
 │     (promptBuilder.formatTranscriptLines — text·화자명·startSec 모두 포함). LLM 호출은 과금
 │     (checkAndCharge 'LLM_ANALYZE') + 최대 120s×2회.
 │     └─ [LLM 2차 파생] MindMap.dataJson — mindmap/route.ts는 Analysis.resultJson만 입력으로 사용,
 │        전사를 직접 읽지 않음(mindmapPrompt.ts:58-74). 즉 전사 수정의 영향은 Analysis를 경유해서만 전파.
 │        스키마: MindMap.analysisId → Analysis (onDelete: SetNull).
 ├─ [결정적 파생] vault 노트 — noteBuilder(recordingId)가 "## 전사 원문" 블록에 세그먼트 원문을
 │     그대로 포함(noteBuilder.ts:251-267, 화자명·타임스탬프 포함) + DONE 분석 섹션 + MOC 재생성.
 │     LLM 미사용, 멱등, 실행 시점에 DB를 다시 읽음.
 ├─ [임베딩 파생] Qdrant 청크 — syncRecordingToKb → chunkRecordingSegments(kbChunk.ts:61-103).
 │     ★ 실측 핵심: 청크 경계(flush 조건)는 duration(endSec-startSec)≥60 또는 세그먼트 8개
 │       (kbChunk.ts:95-100) — **text 내용에 전혀 비의존**. 따라서 텍스트만 수정하면 청크 수·경계·
 │       point ID(makeKbPointId(recording, id, chunkIndex))가 모두 불변 → 순수 재업서트로 충분,
 │       orphan 발생 자체가 없다. kbSync.ts:102-108에 "전사 편집 기능이 생기면 정리 추가" 예고
 │       주석이 있으나, 이는 세그먼트 수·경계가 바뀌는 경우(분할/병합/삭제/재전사)에만 해당.
 │     metadata.startSec 기반 Ask 인용 딥링크(#t-<floor(startSec)>, TranscriptViewer.tsx)도 불변.
 ├─ [온디맨드·저장물 없음] export/share 렌더, templateRecommend의 transcriptHead — 요청 시점에
 │     DB를 읽으므로 항상 최신. 조치 불필요.
 └─ [스냅샷] QaMessage.citations(과거 Ask 답변 인용 JSON) — 대화 이력. 사후 재작성하지 않음.
```

**기존 선례(중요)**: `context/route.ts`(화자 표시명·topic/purpose/issues 수정)는 저장 후 noteBuilder/syncRecordingToKb를 호출하지 않는다 — 즉 "메타데이터 수정 → 다음 분석 DONE까지 vault·KB stale"이 현재의 암묵 동작이다. IMP-002는 이보다 나은 기준(결정적 파생물 즉시 재생성)을 세우며, 같은 트리거를 context 라우트에도 다는 것을 §5 말미에 선택 권고로 남긴다.

### §2 수정 시 파생물 처리 정책 (항목별 확정)

| 파생물 | 정책 | 근거 |
|--------|------|------|
| Transcript.fullText | **동기 재계산** — 수정과 같은 트랜잭션 | 검색 정합성 직결, 비용 0. 규칙은 buildFullText와 동일(seq순 '\n' join) — 함수 재사용해 드리프트 차단 |
| vault 노트 | **자동 재생성** — 저장 커밋 후 fire-and-forget `noteBuilder(recordingId)` | LLM 미사용·멱등·기존 실행모델(analyze DONE 시점과 동일) 그대로. DONE 분석이 없으면 noteBuilder가 원래 no-op = 노트 자체가 없으므로 정합 |
| Qdrant 청크 | **자동 재업서트** — fire-and-forget `syncRecordingToKb(recordingId)` | §1 실측대로 텍스트 수정 시 point ID 불변 → 삭제 없이 같은 ID 덮어쓰기만으로 수렴. 임베딩 비용은 bge-m3 업서트뿐(LLM chat 아님), 1시간 녹음 기준 청크 수십~백여 개 = 배치 1개 |
| Analysis.resultJson | **stale 표시 + 수동 재분석** — 자동 재실행 금지 | LLM 호출은 과금 대상 + glm-4.7-flash 수 초~수십 초. 오타 하나에 분석이 통째로 재실행되면 비용·시간·"결과가 멋대로 바뀜" 3중으로 사용자 기대 위반. 재분석은 사용자가 배지 보고 버튼으로 |
| MindMap.dataJson | **stale 전파 + 수동 재생성** | 전사를 직접 읽지 않으므로(§1) 자체 stale 컬럼 불필요 — 연결된 Analysis가 stale이면 stale로 계산. analysisId가 null(SetNull 고아)이면 "원본 분석 없음"으로 표시 |
| QaThread/QaMessage 과거 이력 | **방치(불변 스냅샷)** | 이미 오간 대화의 인용을 사후 재작성하는 것이 오히려 이력 위조. 새 질문은 재업서트된 청크를 검색하므로 자동으로 최신 |
| export/share/추천 | **조치 불필요** | 온디맨드 렌더(§1) |

**stale 판정 메커니즘 — 타임스탬프 비교가 아니라 버전 스탬프로 확정**:

```
Transcript.contentVersion  Int @default(0)   // 수정 트랜잭션마다 +1
Analysis.transcriptVersion Int?              // analyze 라우트가 세그먼트를 "읽는 시점"의 contentVersion을 스탬프

isStale(analysis) := (analysis.transcriptVersion ?? 0) !== transcript.contentVersion
```

- 타임스탬프(`analysis.updatedAt < 수정시각`) 비교를 **기각**한 이유: 분석 실행(최대 120s×2) 도중 수정이 끼어들면, 분석은 수정 **전** 텍스트 기준인데 완료 시각은 수정 시각보다 늦어 fresh로 오판된다. "읽는 시점의 버전"을 스탬프하면 이 race가 정의상 정확히 처리된다(§4-3).
- 레거시 행 처리: 기존 Analysis는 transcriptVersion=null → `?? 0` 폴백. contentVersion 기본 0이므로 첫 수정 전에는 전부 fresh, 첫 수정 후에는 전부 stale — 의미상 정확하다. 백필 마이그레이션 불필요.

**재분석 시 vault 렌더 개정 — 확정(2026-08-27 Leader 채택)**: noteBuilder 렌더를 **templateId당 "최신 DONE 1건"만**으로 개정한다. **DB의 Analysis rows는 전부 보존**(비파괴 — 이력·감사 원본은 DB, MindMap.analysisId 고아화도 없음). task-005 산출물 스펙("DONE 전부 렌더")의 해당 조항 개정 — [[task-005-phase4-obsidian-vault]] 전제·범위 결정 2번 항목에 개정 주석·링크 기록 완료.

**"최신 DONE" 판정 기준(확정)** — 같은 (recordingId, templateId)의 DONE 분석 중:
1. `transcriptVersion` 내림차순 (null은 0으로 간주)
2. 동률 시 `createdAt` 내림차순
3. 동률 시 `id` 사전순 내림차순 (결정적 tie-break — cuid는 서버 생성이라 항상 상이)

`createdAt` 단독(또는 `updatedAt`)이 아니라 `transcriptVersion`을 1순위로 두는 이유: analyze 라우트는 세그먼트를 **읽은 뒤에** Analysis row를 생성하며 그 사이에 과금 호출이 끼어 있다(analyze/route.ts:38→76→79). 따라서 드물게 "먼저 읽었는데(구버전 전사) row는 나중에 생성"되는 역전이 가능한데, 버전을 1순위로 두면 이 race에서도 항상 최신 전사 기준 분석이 렌더된다. `updatedAt`은 DONE 전이 시점이라 역전 폭이 더 커서(120s×2 실행시간) 기각. info 콜아웃·templateCategories 로직은 "templateId당 1건으로 정리된 analyses 입력"에 기존 코드 그대로 적용하면 된다(추가 변경 불필요).

### §3 수정 범위 한계 (v1)

| 조작 | v1 | 근거 |
|------|----|------|
| 세그먼트 text 수정 | **허용** | 청크 경계·point ID·seq·앵커 전부 불변(§1 실측) — 가장 안전한 조작 |
| speakerId 재할당 | **허용** (같은 recording의 기존 Speaker 또는 null만) | 파생 영향이 text 수정과 동일 경로(청크 text의 화자 접두, vault 노트, 프롬프트) — 추가 위험 없음. STT 오류의 절반은 화자 오귀속이라 사용자 가치 큼 |
| 세그먼트 분할/병합/삭제/추가 | **불허** | 청크 수·경계 변동 → orphan point 삭제 필요 → task-008 이월 항목 "Qdrant point가 실제로 지워지는지 미확인"에 정면 의존. IMP-004에서 삭제 실검증이 끝난 뒤 후속 라운드로 |
| startSec/endSec 수정 | **불허** | 청크 경계 + Ask 인용 앵커(#t-*) + 재생 동기화 전부 파괴 |
| 세그먼트 "삭제" 대안 | 텍스트 정정으로 갈음 | 잡음 오인식은 내용을 고치는 것으로 충분. 빈 문자열 저장은 불허(trim 후 최소 1자) — 빈 세그먼트는 사실상 삭제라 v1 불허 범위와 모순되기 때문 |

**입력 검증**: `TranscriptSegment.text`는 `@db.Text`(TEXT = 65,535 **바이트**, 한글 UTF-8 3바이트 기준 약 21,800자). task-011 [MEDIUM] 항목5(topic 길이 미검증 → strict MySQL 500) 전례 그대로이므로 서버측 상한 5,000자 검증 필수. NFC 정규화는 context/route.ts의 `nfcOrNull` 전례를 따라 저장 시점 적용.

### §4 동시성·정합성 규칙

1. **수정 트랜잭션(원자)**: `prisma.$transaction`으로 (a) 세그먼트 text/speakerId 갱신 (b) 전 세그먼트 seq순 재조회 → fullText 재계산(`buildFullText` 재사용) (c) `contentVersion` +1 을 한 번에. Transcript row 갱신이 자연스러운 직렬화 지점(row lock) — 두 탭 동시 수정도 세그먼트 단위 last-write-wins + fullText는 항상 커밋 시점 전체 상태에서 재계산되므로 깨지지 않는다.
2. **상태 게이트**: ~~`recording.status ∈ {TRANSCRIBED, ANALYZED}`~~ 그리고 `transcript.progressPct === 100`이 아니면 409 — TRANSCRIBING 중에는 파이프라인이 세그먼트를 쓰는 중이라 경합 금지(IMP-001의 TRANSCRIBING 삭제 정책과 대칭).
   > ⚠️ **정정(2026-08-27, Developer 발견 → Leader 승인)**: 이 열거는 **오기다**. 바로 아래 §4-3이
   > "분석 실행 중(`status === 'ANALYZING'`) 수정은 차단하지 않는다"고 명시하는데, 위 집합대로면
   > ANALYZING이 409로 막혀 두 조항이 모순된다. **AC-10**(409 대상으로 `TRANSCRIBING`/`UPLOADED`/
   > `progressPct<100`만 열거, ANALYZING 없음)을 제3의 근거로 삼아 **허용 집합 =
   > `{TRANSCRIBED, ANALYZING, ANALYZED}`** 로 재정했다. `FAILED`는 양쪽 모두 언급이 없어
   > 보수적으로 409(전사가 완결되지 않은 중간 산출물). 구현은
   > `src/app/api/recordings/[id]/segments/[segmentId]/route.ts`의 `EDITABLE_STATUSES` 상수이며,
   > 같은 근거가 그 상수 주석에도 적혀 있다 — **설계 문서만 보고 §4-2로 되돌리지 말 것.**
3. **분석 실행 중 수정**: 차단하지 않는다. analyze 라우트는 시작 시점에 세그먼트를 이미 메모리로 읽었고, §2 버전 스탬프가 "읽은 시점 버전"이므로 도중 수정이 있으면 완료된 분석이 자동으로 stale 판정된다 — 락으로 막을 필요 없이 정합성이 성립. `status === 'ANALYZING'`이면 UI에 "진행 중 분석은 수정 전 전사 기준이 됩니다" 안내만.
4. **파생 재생성 직렬화**: 커밋 후 fire-and-forget으로 `noteBuilder(recordingId)` + `syncRecordingToKb(recordingId)`. 둘 다 실행 시점에 DB를 다시 읽으므로 실행 순서가 섞여도 마지막 실행이 최신 상태로 수렴(멱등). 추가 방어로 두 호출을 `withUserLock('recording-sync:${recordingId}', ...)` 하나로 감싸 analyze DONE 경유 호출과도 직렬화할 것을 권고 — `knowledge:${id}` 락(REV-006 대응)과 동일 패턴. userLock의 프로세스 로컬 한계는 ecosystem `instances: 1` 전제 그대로(userLock.ts 헤더 주석).
5. **연속 수정 폭주**: 오타 20개를 연속 저장하면 재생성 20회 — 멱등·직렬화라 정합성은 안 깨지므로 서버측 trailing debounce(키=recordingId, 3~5초)는 SHOULD(성능 최적화)로 남긴다. MVP에서는 저장마다 트리거해도 무방(단일 OWNER 규모).

### §5 UI 흐름 제안

- **인라인 편집**: TranscriptViewer는 현재 무상태 순수 컴포넌트('use client' 없음 — 파일 헤더 명시)이므로 그대로 두고, 편집 가능 변형(클라이언트 래퍼)을 recording 상세에서만 사용. 세그먼트 hover 시 연필 아이콘 → 클릭 시 해당 세그먼트만 textarea + 화자 셀렉트로 전환. 저장/취소 버튼 + Esc=취소. **저장 단위 = 세그먼트 1건 즉시 저장**(PATCH) — 오타 수정이라는 use case에 일괄 편집 모드는 과설계.
- **stale 알림**: 저장 응답에 "이 수정으로 stale해진 DONE 분석 개수"를 포함 → 토스트 "저장됨 — 분석 N건이 수정 전 전사 기준입니다". Analysis 카드에는 stale이면 배지 "수정 전 전사 기준" + [다시 분석] 버튼(기존 analyze API 재사용 — 과금 확인 UX 유지). MindMap 화면도 동일 배지(판정은 연결 Analysis 기준, §2).
- **수정 흔적**: `TranscriptSegment.editedAt DateTime?` 추가(SHOULD) — 편집된 세그먼트에 "수정됨" 미세 표시. STT 원문과 인간 정정본의 구분은 전사 신뢰성 관점에서 가치가 있고, 컬럼 하나로 끝난다.
- **확정(2026-08-27 Leader 채택 — IMP-002b로 등재)**: context/route.ts(화자 표시명·부가정보 저장)에도 동일한 fire-and-forget 재생성 트리거를 단다 — §1 말미의 기존 stale 선례(화자명 변경이 vault·KB에 반영 안 됨) 해소. 단 **화자명·부가정보 수정은 `contentVersion`을 올리지 않는다**(전사 "내용" 변경이 아니므로 Analysis stale 배지 미유발 — 표시명 수정마다 재분석 배지가 뜨는 것은 사용자 기대 위반이고, 분석의 사실 관계는 전사 내용에서 나온다). 상세는 작업 항목 IMP-002b, 검증은 AC-B1~B3.

### §6 Developer 인계용 수용 기준 (Reviewer/QA 체크리스트)

- [ ] **AC-1 (fullText 동기성)**: 세그먼트 text 수정 커밋 직후 `Transcript.fullText`에 수정문이 반영되고, `/api/search`가 새 텍스트로 히트한다(이전 텍스트로는 미히트). 트랜잭션 밖 지연 갱신이면 FAIL.
- [ ] **AC-2 (청크 불변식)**: 텍스트만 수정했을 때 `chunkRecordingSegments` 결과의 청크 수와 각 청크의 (startSec, endSec)이 수정 전과 동일함을 단위 테스트로 고정 — 이 불변식이 "삭제 없는 재업서트" 정책의 전제이므로 회귀 테스트 필수.
- [ ] **AC-3 (KB 재업서트)**: 수정 후 syncRecordingToKb가 호출되어 수정된 세그먼트를 포함한 청크의 point가 같은 ID로 덮어써진다(모킹 검증: makeKbPointId 인자 동일 + text 갱신). kbDeleteItem은 호출되지 않아야 한다.
- [ ] **AC-4 (vault 재생성)**: 수정 후 noteBuilder가 호출되어 "## 전사 원문" 블록에 수정문이 반영된다. DONE 분석이 없는 녹음은 no-op(노트 미생성)이어야 한다.
- [ ] **AC-5 (stale 판정)**: 수정 전 완료된 DONE Analysis가 수정 후 stale로 판정되고, [다시 분석] 완료 후 fresh로 돌아온다. 레거시 행(transcriptVersion=null)은 첫 수정 전 fresh / 후 stale.
- [ ] **AC-6 (실행 중 race)**: 분석 실행 도중(세그먼트 읽기 후) 수정이 커밋된 시나리오에서, 완료된 분석이 stale로 판정된다 — 버전 스탬프가 "읽기 시점" 값임을 테스트로 고정.
- [ ] **AC-7 (자동 재분석 금지)**: 세그먼트 수정이 LLM 호출(llmClient)·checkAndCharge를 유발하지 않는다 — 과금 원장에 수정 유래 항목이 없어야 한다.
- [ ] **AC-8 (범위 제한)**: API가 text·speakerId 외 필드(seq/startSec/endSec) 수정, 빈 텍스트, 5,000자 초과, 타 recording의 speakerId를 400/422로 거부한다.
- [ ] **AC-9 (소유권)**: 타 사용자 세그먼트 PATCH가 404 — 세그먼트 id → transcript → recording.userId 체인으로 검증(공통 요구 IDOR 항목).
- [ ] **AC-10 (상태 게이트)**: TRANSCRIBING/UPLOADED 상태에서 409. progressPct<100이면 409.
- [ ] **AC-11 (MindMap stale 전파)**: stale Analysis에 연결된 MindMap이 stale 표시되고, analysisId=null 고아 MindMap은 "원본 분석 없음"으로 표시된다.
- [ ] **AC-12 (직렬화)**: 같은 recordingId에 대한 수정 유래 재생성과 analyze DONE 유래 재생성이 겹쳐도 vault 노트 최종 내용이 최신 DB 상태와 일치한다(권고 락 채택 시 락 경유 검증, 미채택 시 수렴 시나리오 테스트).
- [ ] **AC-13 (Qa 이력 불변)**: 수정이 기존 QaMessage.citations를 변경하지 않는다.
- [ ] **AC-14 (렌더 개정 — 확정)**: noteBuilder가 templateId당 최신 DONE 1건만 렌더한다. "최신" 판정(§2: transcriptVersion desc → createdAt desc → id desc)을 tie-break 케이스 포함 단위 테스트로 고정하고, 기존 렌더 스냅샷 테스트를 개정된 기대값으로 갱신한다. DB에서 Analysis rows가 삭제되지 않음을 함께 검증.

**IMP-002b 수용 기준 (context 라우트 트리거 — IMP-002와 별개로 검증)**:

- [ ] **AC-B1 (화자명 전파)**: 화자 displayName 수정 저장 후 vault 노트(frontmatter `speakers`, "전사 원문" 블록 화자명)와 KB 청크(청크 text의 화자 접두, metadata.speakerNames)가 새 표시명으로 갱신된다(fire-and-forget 트리거 호출 검증 + 결과물 내용 검증).
- [ ] **AC-B2 (부가정보 전파)**: topic/purpose/issues 수정 후 vault 노트 frontmatter(topic/purpose)와 info 콜아웃(주제·목적·이슈 줄)에 반영된다.
- [ ] **AC-B3 (stale 미유발)**: context 수정이 `Transcript.contentVersion`을 올리지 않고, LLM 호출·checkAndCharge를 유발하지 않으며, 기존 DONE Analysis가 fresh로 유지된다.

**결정 기록(2026-08-27)**: 설계 시점 "Leader 확인 필요 2건"은 모두 **채택** 확정 — ① noteBuilder 렌더 개정(§2에 최신 판정 기준 명시, [[task-005-phase4-obsidian-vault]]에 개정 주석 기록 완료) ② context 라우트 트리거(작업 항목 IMP-002b로 분리 등재). 구현 순서는 IMP-001 완료 후 IMP-002/002b 착수(동일 파일군 충돌 방지 — Leader 지시). IMP-001 완료 시 Analyst가 삭제 시 vault/Qdrant 정리 방식과 본 설계의 정합성을 교차 확인한다.

## ⚠️ 세션 한도로 인한 작업 중단·복구 기록 (Leader, 2026-08-27 12:35)

IMP-001 / IMP-003·004 / IMP-006·007을 담당하던 developer 3명과 analyst·si-leader가 **12:20경 API 세션 한도로 동시에 강제 종료**됐다. 세 developer 모두 마지막 메시지가 "Now the tests" 수준이었고, **task 파일에 진행 기록을 남기기 전에 죽었다**.

**Leader가 복구 시점에 실측한 상태**(에이전트 보고가 아니라 코드·명령 실행 결과 기준):

- `npx tsc --noEmit` → **최초 1건 실패**. `src/lib/auth/oauth/__tests__/next-path.test.ts`가 헤더 인젝션 테스트 문자열에 개행·CR·NUL·탭을 **이스케이프 시퀀스가 아니라 실제 제어문자**로 넣어 구문이 깨져 있었다(중단으로 잘린 게 아니라 작성 오류). Leader가 `\n`·`\r\n`·`\0`·`\t` 표기로 정정 → 이후 **0 errors**.
- `npx eslint .` → 0 errors/warnings
- `npx jest` → **58 suites / 657 passed + 1 skip = 658** (task-013 완료 시점 583개 대비 +74)
- `npm run build` → 성공, 신규 라우트 `/templates/[id]`·`/knowledge/[id]` 등록 확인

**산출물 실측 확인**(각 IMP별):
- IMP-001: `DELETE` 핸들러 존재(`api/recordings/[id]/route.ts:86`), 삭제 UI 2곳(`recordings/page.tsx`·`RecordingDetail.client.tsx`), `_lib/deleteConfirm.ts`, 테스트 3종
- IMP-003: `templates/[id]/{page.tsx,TemplateDetail.client.tsx}` + `_components/` + 테스트 2종
- IMP-004: `knowledge/[id]/{page.tsx,KnowledgeDetail.client.tsx}` — **테스트 파일 없음(공백)**

> **⚠️ 위 산출물 목록 정정 (Leader, 12:5x)** — 복구 담당 developer가 `jest --listTests`로 확인해 지적: **"IMP-004만 테스트 공백"이라는 위 서술은 틀렸다.** 실제로는 ① IMP-006(ask 삭제 UI)도 테스트가 **전무**하고 ② IMP-007도 헬퍼(`next-path.test.ts`)만 있고 `login/page.tsx` 컴포넌트 테스트는 없다. Leader가 `find`로 테스트 파일 존재 여부만 훑고 **어느 IMP에 대응하는지 대조하지 않아** 생긴 오류다. 교훈: 파일 목록만 보고 커버리지를 판정하지 말 것 — 항목↔테스트 대응을 명시적으로 매핑해야 한다.
- IMP-006: `ask/page.tsx`에 삭제 반영
- IMP-007: `login/page.tsx`가 `buildGoogleAuthHref(params.get('callbackUrl'))` 사용, `oauth/__tests__/next-path.test.ts` 신설

**복구 조치**: ① IMP-004 테스트 공백 보강 ② 각 IMP 진행 기록을 **실제 diff로부터 사후 재구성**(에이전트가 무엇을 말했는지가 아니라 코드에 무엇이 있는지 기준) ③ 그 뒤 Reviewer 일괄 감사 → QA. 기록이 사후 재구성이라는 사실을 각 섹션에 명시한다.

## Developer 진행 기록 (사후 재구성)

> ⚠️ **이 절 전체는 사후 재구성이다 — 원 developer 3명이 남긴 기록이 아니라, Leader 지시로
> 복구 developer가 `git diff`·소스 실독으로 코드에서 복원한 내용이다.** 원 작성자들은 세션
> 한도로 진행 기록을 남기기 전에 종료됐다(위 중단·복구 기록 참조).
>
> 기술 규칙: **코드에서 확인되는 것만 단정한다.** "왜 그 설계를 골랐는가" 중 코드·주석에
> 근거가 남아 있지 않은 것은 **"코드만으로는 판단 불가"**로 표기하고 추측하지 않는다.
> 소스 주석이 근거를 서술한 경우는 "코드 주석의 주장"으로 출처를 밝히고, 그중 코드 밖
> 사실(라이브 DB 조회 결과 등)을 근거로 든 부분은 이 재구성에서 검증하지 않았음을 명시한다.

### IMP-001 · 녹음 삭제 — 산출물과 실제 동작

**변경 파일**
- `src/app/api/recordings/[id]/route.ts` (+86) — `DELETE` 핸들러 신설(L50~127)
- `src/app/(main)/recordings/_lib/deleteConfirm.ts` (신규) — 확인 문구 빌더
- `src/app/(main)/recordings/page.tsx` (+42) — 목록 항목별 삭제 버튼
- `src/app/(main)/recordings/[id]/RecordingDetail.client.tsx` (+46) — 상세 삭제 버튼
- `src/lib/vault/noteBuilder.ts` (+36) — `removeRecordingNoteFile` 신설 + `noteBuilder` 락 도입
- `src/lib/ai/kbChunk.ts` (+67/-30) — `groupSegmentsIntoWindows` 추출 + `countRecordingChunks` 신설
- `src/lib/ai/kbSync.ts` (+28) — `deleteRecordingFromKb` 신설
- `src/lib/whisper/pipeline.ts` (+19) — 처리 중 삭제를 "취소"로 식별하는 분기
- 테스트: `src/app/api/recordings/[id]/__tests__/route.test.ts`(신규, 13 test),
  `src/app/(main)/recordings/[id]/__tests__/RecordingDetail.test.tsx`(신규, 5 test),
  `src/app/(main)/recordings/__tests__/page.test.tsx`(+6 test)

**① 소유권 검증 — 한다. 조회·삭제 두 쿼리 모두 `userId` 스코프.**
- 조회: `prisma.recording.findFirst({ where: { id, userId } })` (route.ts:95-101)
- 삭제: `prisma.recording.deleteMany({ where: { id, userId } })` (route.ts:108) — `delete({where:{id}})`가
  아니라 `deleteMany`인 것이 핵심으로, 소유권 조건이 삭제 쿼리 자체에 들어가 조회·삭제 사이
  TOCTOU가 없다. `count === 0`이면 404(route.ts:109).
- 타 사용자 소유와 존재하지 않는 id의 응답이 **완전히 동일한 404 `not found`** — id 존재 여부를
  흘리지 않는다. 이 동등성이 테스트로 고정돼 있다(route.test.ts:113).

**② 연쇄 정리 범위 — DB는 FK CASCADE 위임, 나머지 3종은 명시 호출.**

| 대상 | 처리 | 코드 근거 |
|------|------|----------|
| DB 파생 6종(Speaker/Transcript→TranscriptSegment/Analysis/MindMap/RecordingTag/ShareLink) | **코드로 지우지 않음** — `onDelete: Cascade` FK에 위임 | `prisma/schema.prisma` L118·137·195·210·237·483이 전부 `onDelete: Cascade`. `TranscriptSegment`는 `transcriptId` Cascade(L154)로 2단 전파 |
| `Tag` 본체 | **보존**(연결 `RecordingTag`만 끊김) | 사용자 단위 자산 — route.ts:62 주석 |
| `ShareLog` | **보존** | Recording과 FK 없음 — route.ts:63 주석 |
| 업로드 오디오 파일 | `fs.rm(getRecordingDir(userId, id), {recursive, force})` **await**(응답 전) | route.ts:114 |
| vault 노트 + 노트북 MOC | `removeRecordingNoteFile(id, userId)` **fire-and-forget** | route.ts:119 |
| Qdrant 청크 | `deleteRecordingFromKb(id, segments)` **fire-and-forget** | route.ts:122 |
| `.base` 파일 | **재생성 안 함** | `baseBuilder`가 Recording을 참조하지 않는다는 주석 근거(noteBuilder.ts) |

- 주의점: Qdrant 청크 수는 **삭제 전에** 세그먼트를 읽어 계산한다(route.ts:95-104) — 삭제 후엔
  CASCADE로 사라져 알 수 없기 때문. `countRecordingChunks`(kbChunk.ts)가 `chunkRecordingSegments`와
  **같은 `groupSegmentsIntoWindows` 함수**를 공유하도록 리팩터링돼, 렌더 경로와 개수 경로의
  경계 계산이 어긋날 수 없다.
- `deleteRecordingFromKb`는 `syncRecordingToKb`와 달리 **OWNER role 재확인을 하지 않는다**(kbSync.ts
  주석: role 변경 후 삭제된 녹음의 청크가 영구히 남는 것을 막기 위한 의도적 best-effort).
- 파일 경로는 `path.dirname(storagePath)`가 아니라 **id로 재구성**한다 — 업로드 실패 레코드의
  `storagePath`가 빈 문자열이면 `dirname('')`이 `'.'`(cwd)로 평가되기 때문(route.ts:111-113 주석,
  테스트로 고정: route.test.ts:153).

**③ vault 삭제는 `withUserLock`을 경유한다 — 확인됨.**
- `removeRecordingNoteFile`은 `withUserLock('recording:${recordingId}', ...)` 안에서
  `cleanupStaleNoteFiles(recordingId, '')` + `mocBuilder(userId)`를 **하나의 락**으로 처리한다.
- 같은 라운드에 `noteBuilder()`도 **같은 락 키**로 감쌌다(`noteBuilderUnlocked`로 본체 분리).
  즉 "분석 DONE → 노트 쓰기"와 "삭제 → 노트 스윕"이 같은 키로 직렬화된다. task-005에서 HIGH가
  났던 영역에 대해 Knowledge 쪽 REV-006 대응(`knowledgeNoteBuilder`/`removeKnowledgeNoteFile` 쌍)과
  동일한 패턴을 Recording 쪽에도 적용한 형태다.
- 교착 회피 근거도 주석에 있다: `mocBuilder()`는 내부적으로 `moc:${userId}`라는 **다른** 키를
  잡고, `moc:*`를 잡은 쪽이 `recording:*`를 기다리는 역방향 대기가 없다.
- **다만 이 락 동작을 고정하는 회귀 테스트는 없다** — Knowledge 쪽에는
  `src/lib/vault/__tests__/knowledgeNoteConcurrency.test.ts`가 있지만 Recording 대응물이 없다.
  라우트 테스트는 `removeRecordingNoteFile`을 **mock**해 호출 여부만 검증한다. → Reviewer 판단 요청.

**④ TRANSCRIBING 정책 — 차단하지 않고 삭제 허용.**
- DELETE 핸들러는 `status`를 **조회조차 하지 않는다**(route.ts:95-101 `select`에 status 없음) —
  상태 분기 자체가 존재하지 않는다. 이 사실이 테스트로 고정돼 있다(route.test.ts:205).
- 코드 주석이 든 근거 3가지(route.ts:70-79): ① 차단하면 task-002의 고아 TRANSCRIBING 레코드를
  영구히 못 지운다(이 기능이 그 정리 수단으로 기대되는데 정작 그 상태만 못 지우는 모순)
  ② 삭제해도 파이프라인이 레코드를 되살릴 수 없다 ③ POSIX unlink 의미론상 ffmpeg가 이미 연
  fd는 유효하다.
- 이를 뒷받침하는 실제 구현이 `pipeline.ts`에 있다: catch에서 `recording.findUnique`로 레코드
  존재를 재확인해 **없으면 취소로 보고 조용히 return(재던지지 않음)**. 재던지지 않는 이유가
  주석에 명시돼 있다 — 호출측(`POST /api/recordings`)의 catch가 `refundCharge`로 STT 선차감을
  환불하므로, 재던지면 "업로드 → 즉시 삭제 → 전액 환불" 반복(환불 farming) 경로가 열린다.
  조회 자체가 실패하면 `.catch(() => ({ id: recordingId }))`로 **"아직 존재한다"고 보수적으로
  가정**해 기존 실패 경로를 타게 한다(DB 장애를 취소로 오분류하지 않기 위함).
- UI는 `isRecordingInProgress(status)`(UPLOADED/TRANSCRIBING/**ANALYZING**)일 때 확인 문구에
  "진행 중인 전사·분석이 취소됩니다" 경고를 덧붙인다(`_lib/deleteConfirm.ts`).

**⑤ 부분 실패 계약**: DB 삭제 성공 = 응답 성공. 이후 파일/vault/KB 정리 실패는 롤백하지 않고
로그만 남긴다(route.ts:81-84 주석 — 세 정리 모두 멱등이라 재시도 복구 가능). 테스트로 고정
(route.test.ts:187 "vault·KB 정리가 실패해도 응답은 성공").

**코드만으로는 판단 불가**: `deleteConfirm.ts`를 별도 `_lib` 모듈로 뺀 이유는 주석에 "상세가
목록 페이지 컴포넌트를 번들에 끌고 들어오는 것을 막기 위해"로 남아 있으나, 이 번들 영향을
실측했는지는 코드에 흔적이 없다. 또한 route.ts:58 주석이 "라이브 DB `information_schema` 대조로
확정"이라 주장하는 부분은 **이 재구성에서 재검증하지 않았다** — 재구성이 확인한 것은
`schema.prisma`의 `onDelete: Cascade` 선언까지다.

### IMP-003 · 템플릿 수정·삭제 UI — 산출물과 실제 동작

**변경 파일**
- `src/app/(main)/templates/[id]/page.tsx`·`TemplateDetail.client.tsx` (신규)
- `src/app/(main)/templates/_components/TemplateForm.client.tsx`·`schemaFields.ts` (신규) —
  `/templates/new`의 폼 본체를 **추출해 생성·편집 공용화**
- `src/app/(main)/templates/new/page.tsx` (-259/+20) — 서버 컴포넌트로 축소, `?from=` 쿼리만 전달
- `src/app/(main)/templates/new/NewTemplate.client.tsx` (신규) — 복사 원본 로딩 + POST
- `src/app/(main)/templates/page.tsx` (+2) — 목록 제목을 상세 링크로
- `src/app/api/templates/[id]/route.ts` (+10) — GET 응답에 `analysesCount` 추가
- 테스트: `templates/[id]/__tests__/TemplateDetail.test.tsx`(7 test),
  `templates/_components/__tests__/schemaFields.test.ts`

**시스템 템플릿 6종을 UI에서 막는 방식 — 2단.**
1. **입력 잠금**: `TemplateDetail`이 `readOnly={template.isSystem}`을 `TemplateForm`에 넘긴다.
   `TemplateForm`은 이 값으로 모든 입력(name/category/description/promptTemplate/JSON 토글/필드
   빌더 행)에 `disabled`를 걸고(L138~256), 제출 버튼도 `disabled={saving || readOnly}`,
   `handleSubmit` 진입부에서 `if (readOnly || !onSubmit) return`으로 **이벤트 레벨에서도** 차단한다(L106).
2. **사유 표시**: `disabledReason`(`SYSTEM_REASON` 상수)을 amber 배너로 렌더(L273-274) + 버튼
   `title`. 문구는 "공용 템플릿이라 수정·삭제할 수 없다 + 사본을 만들어 편집하라".
3. **삭제 버튼**: `deleteBlockedReason`이 non-null이면 `disabled`.
   `isSystem` → "시스템 기본 템플릿은 삭제할 수 없습니다".
4. **막기만 하지 않고 대안 제공**: `/templates/new?from=<id>` 링크("복사해서 새 템플릿 만들기").
   `NewTemplate.client.tsx`가 그 id로 GET해 `{name} 복사본`으로 seed한다. 이것이 `templates/new`를
   서버 컴포넌트+클라이언트 본체로 쪼갠 이유로 주석에 명시돼 있다(`useSearchParams` 대신 서버
   `searchParams`를 써 Suspense 경계 없이 프리렌더가 깨지지 않게).

- 서버측 방어는 그대로다(UI가 유일한 방어선이 아님): `PATCH` L53-54 → 403 "시스템 템플릿은
  읽기 전용입니다", `DELETE` L116-117 → 403 "시스템 템플릿은 삭제할 수 없습니다".

**분석에 사용 중인 템플릿(FK 제약) 처리**: `Analysis.templateId`가 `onDelete: Restrict`
(schema.prisma:196)라 DELETE가 409로 거부된다. GET이 새로 반환하는 `analysesCount`로 UI가 삭제
버튼을 **미리** 막고 "분석 N건" 근거를 배지·배너로 보여준다. 이 count 쿼리에 테넌트 경계가
들어가 있는 점이 중요하다 — `where: { templateId: id, recording: { userId: session.user.id } }`로
**본인 녹음의 분석만** 센다(시스템 템플릿은 전 사용자 공용이라 조건 없이 세면 타 사용자 사용량이
노출된다 — route.ts:33-36 주석). 사용 중이어도 **수정 자체는 허용**된다(테스트로 고정).
409 레이스(조회~삭제 사이 분석 생성)는 서버 사유를 그대로 표시하는 것으로 처리.

**코드만으로는 판단 불가**: 삭제된 템플릿과 기존 Analysis의 관계 정책을 이번 라운드에서
"Restrict 유지"로 **결정**한 것인지, 기존 스키마를 그대로 수용한 것인지는 코드에 흔적이 없다
(schema.prisma의 `Restrict`는 이번 diff에서 변경되지 않았다).

### IMP-004 · 지식소스 상세·수정·삭제 UI — 산출물과 실제 동작

**변경 파일**
- `src/app/(main)/knowledge/[id]/page.tsx`·`KnowledgeDetail.client.tsx` (신규)
- `src/app/(main)/knowledge/page.tsx` (+2) — 목록 제목을 상세 링크로
- `src/app/(main)/knowledge/new/page.tsx` (+28/-6) — 중복 경고의 유사 소스 제목을 **상세 링크**로
  변경 + "방금 저장한 지식 열기" 버튼
- 테스트: `knowledge/[id]/__tests__/KnowledgeDetail.test.tsx` — **원 라운드에서 누락됐고,
  복구 라운드에서 신규 작성(14 test)**. 이 파일만 원 developer 산출물이 아니다.

**⚠️ API 라우트는 이번 라운드에서 전혀 변경되지 않았다.** `src/app/api/knowledge-sources/[id]/route.ts`는
`git status`상 **수정 목록에 없다**. 즉 IMP-004는 **순수 UI 작업**이고, PATCH/DELETE 및 그 연쇄
정리는 task-006/008 시점부터 이미 존재하던 코드다.

**Qdrant 포인트·vault `_Knowledge/` 노트 정리가 실제로 호출되는가 — 호출된다(단, 신규 구현이 아님).**
- `DELETE /api/knowledge-sources/[id]` L133 `removeKnowledgeNoteFile(id)` (vault `_Knowledge/` 노트)
- 같은 핸들러 L141 `deleteKnowledgeSourceFromKb(id, existing.content)` (Qdrant 청크)
- 둘 다 fire-and-forget, `existing.content`는 **DB 삭제 전에** 읽어둔 원본(REV-008 [HIGH] 대응 —
  삭제 후엔 청크 수를 계산할 수 없다).
- `PATCH`도 대칭으로 `knowledgeNoteBuilder(id)` + `syncKnowledgeSourceToKb(id, existing.content)`를
  항상 호출한다(제목만 바뀌어도 청크 `metadata.title`에 반영돼야 하므로).

**★ task-008 이월 항목("삭제된 KnowledgeSource의 point가 실제로 지워지는지 미확인")은 이번
라운드에서 해소되지 않았다.** 근거:
- 코드 레벨 호출과 단위 테스트(`src/lib/ai/__tests__/kbSync.test.ts:94` "deleteKnowledgeSourceFromKb —
  REV-008 [HIGH] 회귀")는 **이전 라운드부터 이미 있었다**.
- 이번 라운드가 추가한 것은 UI뿐이며, **실제 Qdrant에 대고 point 소멸을 확인한 흔적은 코드
  어디에도 없다**(모든 검증이 mock 기반). 원 task 항목이 요구한 "연동 확인"은 **live 검증**이
  필요하므로 task-014 브라우저/실환경 E2E로 넘겨야 한다. → Leader 판단 요청.

**소유권**: GET/PATCH/DELETE 모두 `findUnique` 후 `ks.userId !== session.user.id` → 404
(`loadOwned` 헬퍼). IMP-001의 `deleteMany({where:{id,userId}})`와 달리 **삭제 쿼리 자체에는
소유권 조건이 없다**(`prisma.knowledgeSource.delete({ where: { id } })`, L130) — 조회~삭제 사이
TOCTOU 창이 이론상 존재한다. 기존 코드이며 이번 라운드가 만든 결함은 아니다. → Reviewer 판단 요청.

**UI 동작(복구 developer가 테스트로 고정한 실제 동작)**
- 마운트 시 `/api/knowledge-sources/[id]`와 `/api/notebooks`를 **병렬** 조회. 노트북 목록 조회
  실패는 삼켜서 본문 수정을 막지 않는다(선택 입력 — 생성 화면과 동일 정책).
- 저장은 `title.trim()`/`content`/`notebookId || null`/`tagNames`(쉼표·개행 분해)를 PATCH.
- **제목·본문이 공백뿐이면 클라이언트가 먼저 차단**한다 — PATCH가 빈 문자열을 "변경 없음"으로
  무시하므로(route.ts:75,81) 서버로 보내면 사용자는 지웠다고 착각한 채 옛 값이 남는다.
- 삭제 확인 문구가 **파급 범위를 명시**한다: "Obsidian vault 노트와 Ask 검색 색인도 함께
  정리되며 되돌릴 수 없습니다" — 라우트의 실제 연쇄 정리 범위와 일치.
- `truncated: true` 응답은 "일부가 잘렸습니다" 안내로 구분.
- `notebookId`까지 수정 대상에 넣은 이유가 파일 헤더에 적혀 있다(API가 이미 지원 + 잘못 지정한
  노트북을 고칠 다른 수단이 없음).

**부수 효과 해소 확인**: task-006의 "중복 경고의 기존 소스 제목이 링크가 아님"은
`knowledge/new/page.tsx`에서 `similarMatches`를 별도 state로 분리해 `/knowledge/[id]` 링크
목록으로 렌더하도록 바뀌어 **해소됐다**(코드 확인).

### IMP-006 · Ask 스레드 삭제 UI — 산출물과 실제 동작

**변경 파일**: `src/app/(main)/ask/page.tsx` (+40) 단 하나. API는 변경 없음.

- `handleDelete(id)` — `window.confirm('이 대화를 삭제하시겠습니까? 주고받은 메시지가 모두 함께
  삭제되며 되돌릴 수 없습니다.')` → `DELETE /api/ask/threads/${id}` → 성공 시 **로컬 state에서만
  제거**(목록 재조회 없음, 다른 목록 화면과 동일 패턴).
- 마크업 구조를 바꿨다: 기존엔 `<li>` 안에 카드 전체가 `<Link>`였는데, **삭제 버튼을 anchor
  밖으로** 뺐다. 주석에 이유가 명시돼 있다 — anchor 안 button 중첩은 유효하지 않은 마크업이고
  클릭이 링크 이동과 경합한다.
- 접근성: `aria-label={`${t.title || '제목 없음'} 대화 삭제`}`.
- 소유권·OWNER 게이트는 **전적으로 서버가 강제**한다고 파일 헤더 주석이 명시(이 버튼은 기존
  API의 호출 수단일 뿐).
- **⚠️ 테스트 없음** — `src/app/(main)/ask/`에 테스트 디렉터리가 없고, 이 삭제 UI를 검증하는
  스위트가 전 저장소에 존재하지 않는다(`jest --listTests`로 확인). Leader의 복구 기록은
  "IMP-004만 테스트 공백"이라 적었으나 **IMP-006도 공백**이다. → Leader 판단 요청.

### IMP-007 · 로그인 딥링크 보존 — 산출물과 실제 동작

**변경 파일**
- `src/lib/auth/oauth/next-path.ts` (+50/-11) — `GOOGLE_AUTH_PATH`·`isAuthFlowPath`·
  `buildGoogleAuthHref` 신설
- `src/app/(auth)/login/page.tsx` — Google 링크를 `GoogleLink` 컴포넌트로 추출,
  `LoginError` → `LoginBody`로 통합해 **Suspense 경계를 하나로**
- `src/app/(auth)/invite/page.tsx` — 주석만 추가(동작 변경 없음)
- 테스트: `src/lib/auth/oauth/__tests__/next-path.test.ts` (신규)

**`sanitizeNextPath` 검증을 우회하지 않는다 — 확인됨. 오히려 3중이다.**
1. **화면(신규)**: `buildGoogleAuthHref(raw)`가 `sanitizeNextPath(raw)`를 **그대로 호출**한다
   (next-path.ts). 대체·재구현·완화가 아니라 동일 함수 호출이다.
2. **서버(기존, 최종 권한)**: `src/app/api/auth/google/route.ts:24`
   `const nextPath = sanitizeNextPath(req.nextUrl.searchParams.get('callbackUrl'))` — 화면이
   무엇을 실어 보내든 서버가 다시 정화한다. 소스 주석이 "최종 권한은 여전히 서버"임을 명시.
3. **가입 완료 경로(기존)**: `invite/page.tsx`의 `data.next`는 pending 쿠키의 `nextPath`이고
   `verifyPendingSignup`이 다시 `sanitizeNextPath`를 거친다.
- `sanitizeNextPath` 본체는 **이번 라운드에서 변경되지 않았다**(diff는 주석과 신규 export만).
  기존 방어(C0+DEL 제어문자 reject, `new URL(raw, SENTINEL_ORIGIN)` origin 비교, `/` 시작 강제)가
  그대로다. 멱등이라 화면·서버 이중 적용해도 결과가 달라지지 않는다.
- **추가된 가드 하나**: `isAuthFlowPath`(`/login`, `/invite`, `/api/auth/*`)에 해당하면 쿼리를
  생략한다 — `/login?callbackUrl=/login` 같은 조작 링크의 로그인 루프 방지. 오픈 리다이렉트
  방어를 **좁히는** 방향이 아니라 **더 좁히는** 방향의 변경이다.
- `safeNext === DEFAULT_NEXT_PATH`면 쿼리를 생략(서버 기본값과 결과 동일 — 불필요한 쿼리 억제).
- anchor의 target은 **항상 동일 출처 `/api/auth/google` 고정**이라 `callbackUrl` 값이 무엇이든
  이 anchor 자체는 외부로 나갈 수 없다. 이 불변식이 테스트로 고정돼 있다(next-path.test.ts:83).
- Suspense 리팩터링의 이유가 주석에 있다: `useSearchParams`는 Suspense 경계 안에서만 쓸 수
  있는데 오류 배너와 Google 링크가 **둘 다** 쿼리를 읽게 됐으므로 한 컴포넌트로 합쳤다.
  fallback을 `null`이 아니라 `<GoogleLink href={GOOGLE_AUTH_PATH} />`로 둬 **스트리밍 중에도
  로그인 버튼이 사라지지 않는다**.
- **테스트 범위 주의**: `next-path.ts` 헬퍼는 테스트가 있으나 `login/page.tsx` 컴포넌트 자체를
  렌더하는 테스트는 없다. "링크에 실제로 전파되는가"는 헬퍼 단위로만 고정돼 있다.

> 참고 — Leader가 복구 시 정정한 `next-path.test.ts`의 구문 오류(헤더 인젝션 테스트 문자열에
> 실제 제어문자가 들어가 있던 건)는 위 중단·복구 기록에 이미 적혀 있다. 이 재구성은 정정된
> 파일을 기준으로 한다.

### 복구 developer 검증 실행 결과 (2026-08-27, NFS 프로젝트 루트에서 직접 실행)

| 명령 | 결과 |
|------|------|
| `npx tsc --noEmit` | **exit 0** (0 errors) |
| `npx eslint .` | **exit 0** (0 errors / 0 warnings) |
| `npx jest` | **59 suites / 671 passed + 1 skipped = 672** (복구 전 58/657+1=658 → **+1 suite / +14 test**, 전부 신규 `KnowledgeDetail.test.tsx`) |
| `npm run build` | **성공** — 라우트 목록에 `/knowledge/[id]`·`/templates/[id]` 등록 확인(sync-local 자동 수행) |

**Reviewer/Leader에게 넘기는 미해결 항목 4건**
1. `removeRecordingNoteFile`의 `withUserLock` 직렬화를 고정하는 회귀 테스트 없음(Knowledge 쪽
   `knowledgeNoteConcurrency.test.ts` 대응물 부재) — task-005 HIGH 영역.
2. `countRecordingChunks`(kbChunk.ts 신규 export) 단위 테스트 없음.
3. IMP-006(ask 삭제 UI) 테스트 전무.
4. task-008 이월 "Qdrant point 실제 소멸 확인"은 **미해소** — 코드·mock 검증만 있고 live 확인
   흔적 없음. task-014로 이월 필요.

### 테스트 공백 보강(복구 2차)

> Leader 직접 지시(2026-08-27). 위 "Reviewer/Leader에게 넘기는 미해결 항목 4건" 중 **1~3번**을
> 테스트로 메운다. **구현 코드는 일절 수정하지 않았다** — `git diff src/lib/vault/noteBuilder.ts`가
> 여전히 `36 insertions(+), 0 deletions(-)`(IMP-001 원 산출물 그대로)임을 뮤테이션 검증 후 재확인했다.
> 4번(Qdrant point 실소멸 live 확인)은 코드로 메울 수 없어 그대로 [[task-014-live-browser-e2e]] 이월 대상.
>
> 역할 계약 참고: `developer.md` Forbidden에 "`__tests__/*` 작성 = qa 영역"이 있으나 이 프로젝트는
> task-012(RTL 도입)·013·015 내내 developer가 테스트를 작성해 왔다. 계약 문구와 운영의 불일치를
> **Leader가 인지·정리 대상으로 등록**한 상태이며, 이번 작업은 그 판단 하에 Leader 직접 지시로 수행했다.

**신규/변경 테스트 파일 4건 (+3 suite / +44 test)**

| 파일 | 대응 공백 | 내용 |
|------|----------|------|
| `src/lib/vault/__tests__/recordingNoteConcurrency.test.ts` (신규, 2 test) | 미해결 1번 — 락 회귀 테스트 부재 | ★ 아래 별도 서술 |
| `src/lib/ai/__tests__/kbChunk.test.ts` (+9 test) | 미해결 2번 — `countRecordingChunks` 단위 테스트 부재 | 경계 조건 + `chunkRecordingSegments` 개수 일치 불변식 |
| `src/app/(main)/ask/__tests__/page.test.tsx` (신규, 12 test) | 미해결 3번 — IMP-006 테스트 전무 | 로딩/403/에러/빈목록/목록·삭제 전 흐름 |
| `src/app/(auth)/login/__tests__/page.test.tsx` (신규, 21 test) | IMP-007 페이지 레벨 미검증 | `callbackUrl`의 href 실전파 + 악성값 차단 |

#### ★ 미해결 1번 — `removeRecordingNoteFile` 락 직렬화 회귀 테스트 (+ 뮤테이션 검증)

`knowledgeNoteConcurrency.test.ts`(REV-006 대응물)와 같은 구조 — `@/lib/db`만 mock하고 vault 루트를
임시 디렉터리로 리다이렉트할 뿐, `cleanupStaleNoteFiles`/`writeFileIfChanged`/`buildRecordingNote`/
`mocBuilder`/`withUserLock`은 전부 실제 구현을 쓴다(성패가 mock이 아니라 진짜 파일시스템 위의 실제
동작으로 결정되게).

- 시나리오: 사전에 `_Inbox/옛 제목-rec1.md` 존재 → (a) `noteBuilder('rec1')`가 락을 잡고 노트북 조회에서
  게이트로 정지 → (b) 같은 녹음의 `removeRecordingNoteFile('rec1','user-1')` 시작 → **파일 상태 불변**을
  확인(= 스윕을 시작조차 못 했다는 증거) → (c) 게이트 해제 후 noteBuilder 완료(`주간 회의-rec1.md` 생성)
  → (d) 그제서야 삭제 실행 → **최종적으로 디렉터리가 빈다**.
- knowledge 테스트와 다른 점 2가지: ① `cleanupStaleNoteFiles`가 `resolveVaultPath`가 아니라
  `VAULT_ROOT`를 **직접** 참조하므로 `../paths` mock에 `VAULT_ROOT`를 **getter**로 넣어야 한다
  (`VAULT_ROOT: ''` 고정이면 스윕이 임시 루트를 못 본다). ② 중간 관찰 대기를 `flushMicrotasks()`
  한 번이 아니라 **60ms 실대기**로 뒀다 — 삭제는 `walk`+`rm`의 실제 디스크 I/O 여러 번이라
  setImmediate 한 번으로는 "아직 시작 안 했다"가 우연히 참이 될 수 있고, 그러면 락을 빼도 테스트가
  통과해버려 회귀 가치가 사라지기 때문(아래 뮤테이션 검증으로 확인한 실제 위험).
- 두 번째 테스트: 락 키가 **녹음별**(`recording:<id>`)이라 다른 녹음(rec2)의 삭제는 rec1의 락을
  기다리지 않는다 — 향후 누군가 락 키를 전역으로 넓히는 회귀(모든 녹음 직렬화 = 성능 결함)를 막는다.

**뮤테이션 검증 — 실제로 실패함(3회 모두 확인 후 원복)**

| # | 뮤테이션 | 결과 |
|---|---------|------|
| A | `removeRecordingNoteFile`에서만 `withUserLock` 제거 | **FAIL** — 중간 관찰에서 `Expected ["옛 제목-rec1.md"] / Received []`. 락 없는 삭제가 noteBuilder 대기 중에 이미 스윕을 끝냈다 |
| B | `noteBuilder`에서만 `withUserLock` 제거 | **FAIL** — 동일 지점, 동일 메시지(잠긴 쪽이 하나뿐이면 직렬화가 성립하지 않음) |
| B′ | B 상태에서 중간 관찰 단언만 일시 무력화 | **FAIL** — 최종 상태에서 `Expected [] / Received ["주간 회의-rec1.md"]`. **task-005 HIGH가 서술한 "DB엔 없는데 vault에만 남은 유령 노트"가 그대로 재현됨** |

즉 이 테스트는 중간 관찰·최종 상태 **두 지점이 각각 독립적으로** 락에 의존한다(한쪽만 우연히 통과해도
다른 쪽이 잡는다). 세 뮤테이션 모두 원복 후 재확인: 2 test PASS, `git diff --stat` 순증분(+36/-0) 동일.

*(부수 관찰, 결함 아님)* 뮤테이션 A에서는 두 번째 테스트가 타임아웃도 냈다 — 락이 없으면
`mockImplementationOnce` 게이트를 `mocBuilder` 쪽이 먼저 소비해 영원히 대기한다. 정상(락 있는) 코드에서는
발생하지 않지만, 전제를 명시적으로 고정하려고 두 번째 테스트에 `expect(notebook.findMany).toHaveBeenCalledTimes(1)`
사전 단언을 추가해 뒀다.

#### 미해결 2번 — `countRecordingChunks` 단위 테스트

`chunkRecordingSegments`가 만든 청크 수보다 이 값이 **작으면** Qdrant에 orphan point가 영구히 남는다
(`countKnowledgeChunks`의 REV-008 [HIGH]와 같은 성격). 그래서 개수 일치 자체를 불변식으로 고정했다.

- 경계: 빈 배열=0, 1개=1, 세그먼트 수 임계 7/8/9/16/17, duration 임계 59/정확히 60/60+잔여.
  **정확히 8개·정확히 60초에서 닫히되 잔여 버킷이 비면 빈 청크가 추가되지 않는다**는 점을 명시적으로 고정.
- duration이 버킷 첫 세그먼트의 `startSec` 기준으로 재계산된다(윈도우가 닫히면 0부터 재누적)는 성질.
- 비정렬 seq 입력에서 개수 불변, `chunkRecordingSegments(...).length`와 8종 샘플 전부 일치,
  1시간 분량(세그먼트 900개 → 113청크) 규모 확인.
- **텍스트 비의존 검증**: 같은 세그먼트 경계에 짧은 텍스트/아주 긴 텍스트를 넣어도 청크 수와 각 청크의
  `(startSec, endSec)`이 동일함을 고정 — Analyst §6 AC-2("삭제 없는 재업서트" 정책의 전제)의 개수 측면을
  IMP-002 착수 전에 미리 걸어 둔 셈이다.

#### 미해결 3번 — IMP-006 Ask 스레드 삭제 UI

`KnowledgeDetail.test.tsx`의 next/link mock + fetch 라우팅 mock 패턴 재사용. 고정한 동작:
로딩 / **403은 에러 배너가 아니라 "OWNER 전용" 안내로 갈라짐**(서버 사유 미노출) / 조회 실패·예외 /
빈 목록 / 목록 렌더(제목 없는 스레드는 `(제목 없음)`, `aria-label`은 `제목 없음 대화 삭제`) /
**삭제 버튼이 카드 anchor 밖에 있음**(`within(link).queryByRole('button')`이 null — 마크업 유효성·클릭 경합
방지 주석의 회귀 고정) / confirm 문구 정확 일치 + DELETE URL / **목록 재조회 없이 로컬 state에서만 제거**
(GET이 마운트 1회뿐임을 단언) / 마지막 항목 삭제 시 빈 상태 복귀 / 취소 시 DELETE 미발생 /
**실패 시 항목이 목록에 남고**(낙관적 제거 금지) 버튼이 다시 눌림 / 네트워크 예외 시 일반 오류 문구.

#### IMP-007 — 로그인 페이지 컴포넌트 레벨 검증

헬퍼(`next-path.test.ts`)만으로는 "화면이 그 헬퍼를 실제로 쓰는가"가 비어 있었다(하드코딩으로
되돌려도 아무 테스트도 깨지지 않는 상태). 페이지를 렌더해 anchor의 `href`를 직접 단언한다.

- 전파: `callbackUrl` 없음→기본 링크 / `/recordings/rec-1`→`?callbackUrl=%2Frecordings%2Frec-1` /
  쿼리·해시(`?tab=analysis#t-42`)까지 보존 / `DEFAULT_NEXT_PATH`와 같으면 불필요한 쿼리 생략.
- 차단(8종 `test.each`): 절대 URL·프로토콜 상대 URL·백슬래시 우회·`javascript:`·`data:`·개행(CRLF)·NUL·빈값 →
  전부 기본 링크. 추가로 **"어떤 입력이든 href가 `/api/auth/google`로 시작한다"**(외부 출처로 나갈 수 없다는
  불변식)를 전 케이스 루프로 고정.
- 인증 플로우 경로(`/login`·`/invite`·`/api/auth/*`) → 전파 생략(로그인 루프 방지).
- `oauth_error` 배너와 `callbackUrl` 전파가 **동시에** 동작(Suspense 경계를 하나로 합친 리팩터링의 회귀 고정),
  미지 코드는 일반 실패 문구로 대체, 오류 쿼리 없으면 배너 미렌더.

**⚠️ 테스트 작성 중 확인한 동작 1건(결함 아님 — 오판 방지용 기록)**: `callbackUrl=recordings/rec-1`처럼
`/`로 시작하지 **않는** 상대 경로는 거부되지 않고 `/recordings/rec-1`로 정규화된다. `sanitizeNextPath`가
sentinel origin 기준 URL 파싱이라 루트 기준으로 해석되기 때문이며, 결과가 여전히 동일 출처라 차단 대상이
아니다. 처음엔 이를 차단 대상으로 잘못 기대해 테스트가 FAIL했고, **구현을 바꾸지 않고 테스트 쪽을 실제
동작에 맞춰 정정**한 뒤 그 이유를 테스트 주석으로 남겼다(향후 "왜 안 막지?"라는 오판 방지).

**발견된 진짜 결함: 없음.** 4건 모두 기존 구현이 의도대로 동작했고, 공백은 "동작이 틀렸다"가 아니라
"동작을 고정하는 테스트가 없었다"였다.

**검증 실행 결과 (2026-08-27, NFS 프로젝트 루트에서 직접 실행)**

| 명령 | 결과 |
|------|------|
| `npx tsc --noEmit` | **exit 0** (0 errors) |
| `npx eslint .` | **exit 0** (0 errors / 0 warnings) |
| `npx jest` | **62 suites / 715 passed + 1 skipped = 716** (복구 1차 59/671+1=672 → **+3 suite / +44 test**) |
| `npm run build` | **성공** — 라우트 목록 이상 없음(`/ask`·`/login` 포함, sync-local 자동 수행) |

**Leader에게 남기는 항목**
1. 미해결 4번(Qdrant point 실소멸)은 여전히 **미해소** — mock 검증만 가능하므로 [[task-014-live-browser-e2e]] 이월 확정.
2. `developer.md`의 "`__tests__/*` 작성 = qa 영역" 문구 ↔ 실제 운영 불일치 — Leader 등록된 정리 대상.
3. `withUserLock`의 프로세스 로컬 한계(`ecosystem` `instances: 1` 전제)는 이번 테스트도 그 전제 위에서
   검증한다 — 다중 인스턴스 스케일아웃 시 이 회귀 테스트는 통과하지만 실환경 직렬화는 깨진다(userLock.ts
   헤더 주석의 기존 장기 과제 그대로).

## Reviewer 감사 결과 (REV-015)

> 감사 대상: IMP-001 / IMP-003 / IMP-004 / IMP-006 / IMP-007 일괄 (IMP-002·002b·005는 미구현이라 대상 외).
> 전제: 원 developer 3명이 기록 없이 종료돼 "Developer가 이렇게 했다"는 진술 근거가 없다 —
> **모든 판정을 코드·스키마·실행 결과로만 내렸고, 사후 재구성 서술은 검증 대상으로만 취급했다.**
> 파괴적 검증 없음(라이브 DB 무접근·pm2 무재기동).

### 0. 독립 재실행 결과 (developer 보고값 대조)

NFS 프로젝트 루트에서 Reviewer가 직접 실행. **4개 명령 모두 보고값과 정확히 일치**한다.

| 명령 | Reviewer 실측 | developer 보고 | 일치 |
|------|--------------|---------------|------|
| `npx tsc --noEmit` | exit 0 (0 errors) | exit 0 | ✅ |
| `npx eslint .` | exit 0 (0 errors / 0 warnings) | exit 0 | ✅ |
| `npx jest` | **62 suites / 715 passed + 1 skipped = 716**, exit 0 | 62 / 715+1 | ✅ |
| `npm run build` | exit 0, `/knowledge/[id]`·`/templates/[id]`·`/ask`·`/login` 전부 라우트 등록 확인 | 성공 | ✅ |

`jest --listTests` 대조로 **항목↔테스트 매핑도 재확인**했다(Leader가 12:35에 저지른 "파일 목록만 보고 판정" 오류의 재발 방지). IMP-001/003/004/006/007 **전부 대응 테스트 존재** — 복구 2차의 공백 보강이 실제로 메워졌다.

### 1. IMP-001 · `DELETE /api/recordings/[id]` — 최우선 항목

**① 소유권 검증 — 재구성 서술이 맞다. 확인 완료.**
- 조회 `prisma.recording.findFirst({ where: { id, userId } })` (route.ts:95-101)
- 삭제 `prisma.recording.deleteMany({ where: { id, userId } })` (route.ts:108), `count === 0` → 404 (L109)
- **삭제 쿼리 자체에 소유권 조건이 들어가므로 조회~삭제 TOCTOU가 구조적으로 없다** — 주장 그대로다. 이 워크스페이스에서 이 패턴이 가장 올바른 형태이며, 아래 L2에서 지적하듯 다른 라우트들이 따라야 할 기준이다.
- 타 사용자 소유 / 미존재 id가 완전히 동일한 404 `{ok:false,error:'not found'}` — 존재 여부 비노출. route.test.ts:113이 두 응답의 status·body 동등성을 실제로 단언한다(선언적 주장이 아니라 실행 검증).
- `select`에 `storagePath`·`status`가 없다는 것까지 테스트가 고정한다(route.test.ts:158,209) — 구조적 방어를 테스트로 못 박은 좋은 사례.

**② 연쇄 정리 — `schema.prisma` 직접 확인. DB 6종 전부 Cascade 사실이다.**

| # | 관계 | 선언 | 라인 |
|---|------|------|------|
| 1 | `Speaker.recordingId` → Recording | `onDelete: Cascade` | 118 |
| 2 | `Transcript.recordingId` → Recording | `onDelete: Cascade` | 137 |
| 2-2 | `TranscriptSegment.transcriptId` → Transcript | `onDelete: Cascade` (**2단 전파**) | 154 |
| 3 | `Analysis.recordingId` → Recording | `onDelete: Cascade` | 195 |
| 4 | `MindMap.recordingId` → Recording | `onDelete: Cascade` | 210 |
| 5 | `RecordingTag.recordingId` → Recording | `onDelete: Cascade` | 237 |
| 6 | `ShareLink.recordingId` → Recording | `onDelete: Cascade` | 483 |

- **누락된 관계 없음**: `grep -n recordingId prisma/schema.prisma` 전수 대조 결과 Recording을 참조하는 FK는 위 6종이 전부다. 일곱 번째로 `ShareLog.recordingId`(L494)가 있으나 **`@relation`이 없는 순수 String 컬럼**이라 FK가 아니다 — "발송 감사 로그라 의도적 보존"이라는 주석과 스키마가 일치한다. 감사 로그를 삭제와 함께 지우지 않는 것은 타당하다(감사 로그의 존재 이유가 대상 소멸 후에도 남는 것이다).
- `datasource`에 `relationMode` 미지정 → MySQL 기본 `foreignKeys` → Prisma 에뮬레이션이 아닌 **DB 레벨 제약**. 주석 주장과 일치.
- `Tag` 본체 보존(연결 `RecordingTag`만 절단)도 타당 — Tag는 `userId` 소유의 사용자 단위 자산이고 다른 녹음·KnowledgeSource가 공유한다.
- **단, route.ts:58 주석이 근거로 든 "라이브 DB `information_schema` 대조"는 Reviewer도 검증하지 않았다**(라이브 DB 파괴적 검증 금지 지침 + `prisma/migrations/` 디렉터리 부재 = `db push` 운영이라 스키마 드리프트를 정적으로 증명할 수 없음). 확인한 것은 `schema.prisma` 선언까지다. 재구성 기록의 동일한 한계 표기가 정확했다.

**③ IMP-002 파생물 정책(Analyst §1~§6)과의 정합성 — 정합한다.**
Analyst 설계는 "텍스트 수정 시 청크 경계·point ID 불변 → 삭제 없는 순수 재업서트"인데, IMP-001은 정반대 방향(전량 삭제)에서 **같은 경계 계산 함수를 공유**하도록 만들어 두 정책이 어긋날 수 없게 했다: `chunkRecordingSegments`(렌더)와 `countRecordingChunks`(개수)가 신규 추출된 `groupSegmentsIntoWindows` 하나를 공유한다(kbChunk.ts). diff를 라인 단위로 대조한 결과 **추출 리팩터링이 동작을 바꾸지 않았다**(정렬·flush 조건·잔여 버킷 처리 동일). AC-2("청크 수·경계 불변식")를 IMP-002 착수 전에 미리 고정해 둔 셈이라 오히려 선행 조건을 강화한다.

**④ 파일·vault·Qdrant 부분 실패 — 계약은 명시적이나 복구 경로가 실재하지 않는다.** → **M2·M3 (아래)**
- 파일: `await fs.rm(..., {recursive, force}).catch(로그)` — 응답 전 완료. `path.dirname(storagePath)` 대신 id로 경로 재구성(빈 `storagePath` → `dirname('')==='.'` 사고 차단)은 실제로 좋은 방어이고 테스트로 고정돼 있다.
- vault/Qdrant: fire-and-forget + `.catch(console.error)`. **주석의 "세 정리 모두 멱등이라 재시도로 복구 가능"은 절반만 맞다** — 멱등인 것은 맞지만 **재시도 주체가 없다**. DB 행이 이미 사라졌으므로 사용자는 재삭제할 수 없고, 재조정(reconcile) 배치도 없다. 즉 1회 실패 = **영구 고아**다.

**⑤ `withUserLock('recording:${id}')` + 신규 회귀 테스트 — 유효하다. 뮤테이션으로 직접 재검증했다.**
- `noteBuilder`가 `noteBuilderUnlocked`로 분리되고 `removeRecordingNoteFile`과 **같은 키**로 직렬화되는 것 확인(noteBuilder.ts:732, 878).
- **교착 없음 검증**: 락 획득 순서가 항상 `recording:*` → `moc:*` 단방향이다. `withUserLock` 전 사용처를 전수 조사한 결과 `moc:*`나 `base:*`를 쥔 채 `recording:*`를 기다리는 역방향 경로가 없다(`mocBuilderUnlocked`는 noteBuilder를 호출하지 않음). 재진입 교착도 없다(`noteBuilderUnlocked`가 `noteBuilder`를 부르지 않음).
- `mocBuilderUnlocked`에 OWNER 게이트가 있어(mocBuilder.ts) MEMBER 녹음 삭제가 vault에 MEMBER 데이터를 만들지 않는다 — 프라이버시 전제 유지.
- **★ 뮤테이션 독립 재검증(Reviewer 직접 수행)**: `removeRecordingNoteFile`에서만 `withUserLock` 래핑을 제거 → `recordingNoteConcurrency.test.ts` **2/2 FAIL**, 첫 테스트가 정확히 L153 중간 관찰(`Expected ["옛 제목-rec1.md"] / Received []`)에서 깨졌다. 즉 developer가 보고한 뮤테이션 A의 결과가 **재현된다** — 이 회귀 테스트는 진짜로 락 제거를 잡는다. 원복 후 `md5sum` 동일(`be268db63414d2e4d47967d8b7e0fb3e`), `git diff --stat` 동일(+36/-0), 해당 스위트 2/2 PASS 재확인. **production 코드 최종 상태는 감사 전과 바이트 동일하다.**

**⑥ TRANSCRIBING 중 삭제 미차단 정책 — 설계는 안전하다고 판단한다. 단 테스트 공백이 있다.** → **M4**
- DELETE는 `status`를 조회조차 하지 않아 상태 분기가 존재하지 않는다(구조적으로 우회 불가능한 정책).
- `pipeline.ts` catch의 취소 식별 분기를 실독했다. **논리적으로 옳다**: `findUnique` → `null`이면 취소로 보고 조용히 return, **조회 자체가 실패하면 `.catch(() => ({id}))`로 "아직 존재한다"고 보수적 가정**해 기존 실패 경로(status FAILED + rethrow → 환불)를 탄다. DB 장애를 취소로 오분류하지 않는다 — fail-safe 방향이 올바르다.
- **환불 farming 차단 논거는 실제 코드로 뒷받침된다**: `recordings/route.ts:179-181`이 `runTranscriptionPipeline(...).catch(...)`에서 `refundCharge`를 호출하므로, 재던지면 "업로드→즉시삭제→전액환불" 루프가 실제로 열린다. 재던지지 않는 선택이 맞다.
- **이중 과금 경로 없음**: `checkAndCharge`는 POST 시점 1회뿐이고(route.ts:170), 삭제는 어떤 과금 함수도 호출하지 않는다. 삭제로 인한 이중 과금·이중 환불 경로는 존재하지 않는다.
- **고아 데이터 검토**: 삭제가 파이프라인 최종 트랜잭션보다 앞서면 이후 쓰기가 FK 위반(P2003)으로 실패해 되살아나지 못한다. 전사 전 삭제는 세그먼트가 없어 `countRecordingChunks([]) === 0`이고, `syncRecordingToKb`는 analyze DONE 시점에만 호출되므로 애초에 업서트된 청크가 없다 — **KB 고아가 생기지 않는다**. 파일은 응답 전 `await rm`으로 처리되고, ffmpeg가 이미 연 fd는 POSIX unlink 의미론상 유효해 in-flight 처리가 깨지지 않는다는 주석도 맞다.
- **그러나 이 분기 전체에 테스트가 하나도 없다.** `whisper/__tests__/`에는 `alignSpeakers.test.ts`뿐이다(`jest --listTests` 확인). TRANSCRIBING 삭제 정책의 **유일한 안전장치**이자 환불 farming 차단선인 코드가 회귀 테스트 없이 서 있다.

### 2. IMP-003 · 시스템 템플릿 보호

**UI만 막고 서버가 안 막는 구멍 — 없다.** 서버가 독립적으로 강제한다:
- `PATCH` L53-54 → 403 "시스템 템플릿은 읽기 전용입니다"
- `DELETE` L116-117 → 403 "시스템 템플릿은 삭제할 수 없습니다"
- 두 403은 이번 diff에서 **변경되지 않았다**(git diff상 templates/[id]/route.ts 변경분은 GET의 `analysesCount` 추가 10줄뿐). UI 2단 차단(`disabled` + `handleSubmit` 진입부 `if (readOnly || !onSubmit) return`, TemplateForm.client.tsx:106)은 UX 개선일 뿐 방어선이 아니며, 그렇게 설계돼 있다.
- 사용 중 템플릿 삭제도 **DB FK(`Analysis.templateId onDelete: Restrict`, schema.prisma:196)가 최종 방어**이고 UI 차단은 선행 안내다 — 올바른 계층 배치.

**`analysesCount`의 `recording: { userId }` 조건 — 타 사용자 사용량 누출을 실제로 막는다. 확인 완료.**
```
where: { templateId: id, recording: { userId: session.user.id } }
```
- 시스템 템플릿은 전 사용자 공용이므로 조건 없이 세면 타 테넌트 사용량이 숫자로 새어나간다 — 그 조건이 실제로 들어가 있다.
- 자기 소유 템플릿에 대해서도 수치가 부정확해지지 않는다: `loadAccessible`이 `isSystem || userId 일치`만 통과시키므로 타인이 내 비공개 템플릿으로 분석을 만들 수 없다. 따라서 비시스템 템플릿의 count는 정확하고, 시스템 템플릿은 어차피 DELETE가 403이라 count 정확도가 무의미하다. **테넌트 경계 유지 + 기능 정확성 양립.**

### 3. IMP-004 · 순수 UI 주장 검증

**주장이 맞다 — diff로 확인 완료.** `git status --porcelain src/`에 `src/app/api/knowledge-sources/[id]/route.ts`가 **없다**(수정·신규 어느 목록에도 미등장). 이번 라운드 변경분은 `knowledge/[id]/`(신규 UI), `knowledge/page.tsx`(+2, 제목 링크화), `knowledge/new/page.tsx`(+35/-6, 중복 경고 링크화)뿐이다. PATCH/DELETE의 `removeKnowledgeNoteFile`·`deleteKnowledgeSourceFromKb`·`knowledgeNoteBuilder` 호출은 전부 task-006/008 시점 기존 코드다.

따라서 **"삭제 시 Qdrant point 실소멸"은 이번 라운드에서 해소되지 않았다**는 복구 기록의 결론에 동의한다. 코드·mock 검증만 존재하며 live 확인 흔적이 저장소 어디에도 없다. → [[task-014-live-browser-e2e]] 이월이 맞다.

### 4. IMP-007 · `sanitizeNextPath` 우회 여부 — **★ 여기서 HIGH 1건이 나왔다**

**결론 먼저: 지금 당장 오픈 리다이렉트는 불가능하다. 그러나 그 이유가 문서화된 이유와 정반대이며, 방어가 우연에 의존한다.**

**(a) 재구현이 아니라 그대로 호출 — 맞다.** `buildGoogleAuthHref`가 `sanitizeNextPath(raw)`를 동일 함수로 호출하고, `sanitizeNextPath` 본체는 이번 diff에서 변경되지 않았다(주석·신규 export만). 서버 3중 재검증도 실재한다: `api/auth/google/route.ts:24` → `createOAuthState`(state.ts:51) → `verifyOAuthState`(state.ts:94) → `signPendingSignup`(pending.ts:62) → `verifyPendingSignup`(pending.ts:110). **모든 소비 지점이 최소 2회 이상 sanitize를 거친다.**

**(b) ★ 그런데 `sanitizeNextPath` 자체가 뚫린다 — Reviewer가 직접 실증했다.**

25종 벡터를 실행해 확인한 결과, **경로 traversal이 프로토콜 상대 URL로 정규화되는 클래스**가 통과한다:

| 입력 | `sanitizeNextPath` 반환 | `new URL(반환, 'https://voice.…')` |
|------|------------------------|-----------------------------------|
| `/..//evil.com` | `//evil.com` | **`https://evil.com/`** |
| `/..///evil.com` | `///evil.com` | **`https://evil.com/`** |
| `/a/../..//evil.com` | `//evil.com` | **`https://evil.com/`** |
| `/../\evil.com` | `//evil.com` | **`https://evil.com/`** |

원인: `new URL('/..//evil.com', sentinel)`은 origin이 sentinel이라 origin 검사를 통과하고, `pathname`이 `//evil.com`으로 정규화된다. 마지막 가드 `safePath.startsWith('/')`는 **`//`로 시작하는 문자열도 참**이라 걸러내지 못한다.

정상 차단되는 벡터(`//evil.com`, `\\evil.com`, `/\evil.com`, `https://evil.com`, `javascript:`, `data:`, `http://sentinel.local@evil.com`, `///evil.com`, CRLF, NUL, 탭)는 전부 정상 차단됨을 함께 확인했다 — 뚫리는 것은 위 traversal 클래스 하나다.

**(c) 그럼에도 지금 뚫리지 않는 이유 — 우연한 비멱등성.** 체인을 실제로 합성 실행해 확인했다:
```
'/..//evil.com'  --1회--> '//evil.com'  --2회--> '/recordings/upload'(DEFAULT)  --3회--> DEFAULT
```
2회차에서는 `//evil.com`의 origin이 sentinel과 달라 거부된다. 모든 소비 지점이 2회 이상 적용하므로 `internalUrl(req, nextPath)`(callback/route.ts:33 — `new URL(path, base)`)와 `window.location.replace(data.next)`(invite/page.tsx:78) 어느 쪽에도 `//evil.com`이 도달하지 못한다. **end-to-end 오픈 리다이렉트 없음.**

**(d) 그런데 IMP-007이 새로 단 주석은 그 반대를 근거로 든다.** `next-path.ts:64-65`:
> "멱등이라 이중 적용해도 결과가 달라지지 않는다"

**이 주장은 거짓이다.** 실측: `sanitizeNextPath('/..//evil.com')`은 멱등이 아니다(1회≠2회). 그리고 실제 안전성은 **정확히 그 비멱등성 덕분**이다. 즉 문서화된 안전 근거와 실제 안전 근거가 정반대이며, 이 주석을 읽은 다음 사람이 "멱등이니까 중복 호출은 불필요"라고 판단해 재검증 한 겹을 제거하면 **그 순간 OAuth 플로우에 오픈 리다이렉트가 열린다**. → **H1**

**(e) 테스트도 이 벡터를 덮지 않는다.** `next-path.test.ts`·`login/__tests__/page.test.tsx`의 차단 벡터 목록(`//evil.com`, `\\evil.com`, `https://`, `javascript:`, `data:`, CRLF, NUL, 빈값)에 `..//` 클래스가 없다. 참고로 `/..//evil.com`을 그 `test.each`에 넣으면 `expect(href).not.toMatch(/evil\.com/)`이 **실패**한다(`buildGoogleAuthHref('/..//evil.com')` → `/api/auth/google?callbackUrl=%2F%2Fevil.com`).

**(f) `isAuthFlowPath` — 방어를 넓히는 방향이 맞다.** 오픈 리다이렉트 방어를 완화하지 않고 허용 집합을 더 좁히기만 한다(로그인 루프 방지 UX 가드). 다만 비교 대상이 `pathname`이 아니라 `pathname+search+hash`라 쿼리 한 글자로 우회된다 → **L1**. 보안 영향은 없다(착지점이 여전히 동일 출처).

### 5. 기존 코드 잠재 결함 판정 — `knowledge-sources/[id]` DELETE의 TOCTOU

복구 담당이 넘긴 항목: `loadOwned`로 조회 검증 후 `prisma.knowledgeSource.delete({ where: { id } })` — **삭제 쿼리에 소유권 조건 없음**(L130). 동일 패턴이 `PATCH`(L99), `templates/[id]` PATCH(L103)·DELETE(L119), `notebooks/[id]`·`collections/[id]`·`tags/[id]`에도 있다.

**판정: 실제 TOCTOU 위험도는 사실상 0이다. severity = LOW.** 근거:
1. TOCTOU가 성립하려면 조회~삭제 사이에 **소유권이 바뀌거나 id가 재사용**돼야 한다.
2. `src/app/api` 전수 grep 결과 **`userId`를 갱신하는 라우트가 하나도 없다** — `userId`는 모든 엔티티에서 생성 시점에만 기록되고 이후 불변이다(update/updateMany 20여 곳 전수 확인).
3. id는 Prisma `cuid()`로 서버 생성이라 재사용되지 않는다.
→ `loadOwned`가 A의 행을 돌려줬으면 그 행은 영구히 A의 것이고, 뒤이은 `delete({where:{id}})`는 반드시 A의 행만 지운다. **교차 테넌트 삭제 경로가 존재하지 않는다.**

**남는 실질 위험은 보안이 아니라 오류 처리다** → **L2**: 같은 사용자가 두 탭에서 동시에 삭제하면 두 번째 `delete`가 P2025(record not found)로 던지고 라우트에 catch가 없어 **500**이 난다(`deleteMany` 패턴이면 `count===0` → 404로 깔끔히 처리된다). IMP-001의 `deleteMany({where:{id,userId}})`가 명백히 우수한 관례이므로 **후속 라운드에서 나머지 라우트에 역이식(back-port)할 것을 권고**한다 — 보안 긴급 수정이 아니라 일관성·견고성 개선으로.

### 6. 이슈 리포트

```json
{
  "reviewId": "REV-015",
  "status": "CONDITIONAL_PASS",
  "issues": [
    {
      "issue": "sanitizeNextPath가 경로 traversal 입력을 프로토콜 상대 URL로 정규화해 반환한다 — 보안 원시함수가 계약을 지키지 못하며, 오픈 리다이렉트를 막는 것은 문서화된 '멱등성'이 아니라 그 반대인 우연한 비멱등성이다",
      "severity": "HIGH",
      "component": "src/lib/auth/oauth/next-path.ts:28-47 (가드 L44), 주석 L64-65",
      "risk": "현재는 모든 소비 지점이 sanitize를 2회 이상 적용해 end-to-end 오픈 리다이렉트가 성립하지 않는다. 그러나 IMP-007이 새로 단 주석이 '멱등이라 이중 적용해도 결과가 달라지지 않는다'고 명시하고 있어, 이를 신뢰한 후속 리팩터링이 중복 sanitize를 한 겹 제거하는 순간 OAuth 콜백(internalUrl → NextResponse.redirect)과 가입 완료(window.location.replace(data.next))가 즉시 외부 도메인으로 나간다. 피싱·세션 탈취 유도 경로.",
      "evidence": "Reviewer 직접 실행(25종 벡터): sanitizeNextPath('/..//evil.com') === '//evil.com' → new URL(그 값,'https://voice.example.com').href === 'https://evil.com/'. 동일하게 '/..///evil.com'→'///evil.com', '/a/../..//evil.com'→'//evil.com', '/../\\\\evil.com'→'//evil.com'. 가드 `safePath.startsWith('/')`는 '//'로 시작하는 문자열도 참이라 통과시킨다. 합성 실행: 1회='//evil.com', 2회=DEFAULT_NEXT_PATH → 멱등 주장 반증(idempotent=false). 소비 지점 전수 추적: google/route.ts:24 → state.ts:51 → state.ts:94 → pending.ts:62 → pending.ts:110 = 최소 2회. 테스트 미커버: next-path.test.ts / login/__tests__/page.test.tsx의 차단 test.each 8종에 '..//' 클래스 없음.",
      "recommendation": "① sanitizeNextPath에 명시 가드 추가 — origin 비교 직후 `if (parsed.pathname.startsWith('//')) return DEFAULT_NEXT_PATH` (또는 safePath에 대해 동일 검사). ② next-path.ts:64-65의 '멱등' 주장을 삭제하고 '단일 적용만으로 안전해야 한다'는 실제 계약으로 대체. ③ '/..//evil.com'·'/..///evil.com'·'/a/../..//evil.com'을 두 테스트 파일의 차단 test.each에 추가해 회귀 고정. 수정 후 뮤테이션(가드 제거 → 테스트 FAIL)로 실효성 확인 권고."
    },
    {
      "issue": "URL 파라미터로 받은 id를 경로 세그먼트로 삼아 재귀 삭제(fs.rm recursive+force)를 수행하면서 assertSafeIdSegment 검증이 없다",
      "severity": "MEDIUM",
      "component": "src/app/api/recordings/[id]/route.ts:114 · src/lib/storage.ts:13-15 (getRecordingDir)",
      "risk": "getRecordingDir은 path.join(FILES_ROOT,'users',userId,'recordings',recordingId)로 검증 없이 조립한다. 현재는 앞선 findFirst({where:{id,userId}})가 DB에 없는 id를 404로 막아 도달 불가하지만, 이 라운드가 도입한 것은 URL 파라미터를 키로 한 저장소 첫 재귀 파괴 삭제다. 향후 조회 순서 변경·캐시 도입·다른 호출부 추가로 가드가 깨지면 임의 디렉터리 재귀 삭제가 된다.",
      "evidence": "storage.ts:13-15에 검증 없음. 반면 같은 코드베이스의 mocBuilder.ts는 동일 위험(REV-005 [MEDIUM])에 대해 이미 assertSafeIdSegment(e.recordingId,'recordingId')를 적용하고 '이 함수는 export된 순수 함수라 향후 다른 호출부가 이 불변식을 깨뜨릴 수 있다'는 근거를 주석에 남겨 두었다 — 같은 논리가 그대로 적용되는데 저장소 경로에는 미적용이다.",
      "recommendation": "getRecordingDir 내부에서 assertSafeIdSegment(userId,'userId') + assertSafeIdSegment(recordingId,'recordingId')를 호출한다(호출부 전체가 자동으로 보호되고 slug.ts 기존 헬퍼 재사용이라 비용 0). DB 조회 순서에 의존하지 않는 구조적 방어로 전환."
    },
    {
      "issue": "삭제 후 vault/Qdrant 정리가 실패하면 복구 주체가 없어 고아가 영구화된다 — '멱등이라 재시도로 복구 가능'이라는 계약에 재시도 경로가 실재하지 않는다",
      "severity": "MEDIUM",
      "component": "src/app/api/recordings/[id]/route.ts:81-84(계약 주석), 119-124(fire-and-forget)",
      "risk": "DB 행이 이미 사라진 뒤 실행되므로 실패 시 사용자는 재삭제할 수 없고(대상이 없음) 재조정 배치도 없다. ① vault: Obsidian에 DB에 없는 유령 노트 영구 잔존 — task-005에서 HIGH로 다뤘던 결함 유형이 race가 아닌 I/O 실패 경로로 재현된다. 이후 어떤 mocBuilder 실행도 이를 지우지 못한다(cleanupStaleNoteFiles는 특정 recordingId 지정 호출로만 동작). ② Qdrant: 삭제된 녹음의 전사 청크가 KB에 남아 Ask Q&A가 계속 검색·인용 — 사용자가 지웠다고 믿는 내용이 답변에 계속 등장하는 데이터 프라이버시 문제.",
      "evidence": "route.ts:81-84 주석 '세 정리 모두 멱등이라 재시도로 복구 가능'. 저장소 전수 확인 결과 재시도/재조정 코드 없음. removeRecordingNoteFile·deleteRecordingFromKb는 recordingId 인자를 요구하는데 그 id를 알려면 이미 삭제된 DB 행이 필요하다. route.test.ts:187은 '실패해도 응답 200'만 고정할 뿐 고아 잔존 자체는 다루지 않는다.",
      "recommendation": "MVP 범위라면 최소한 계약 주석에서 '재시도로 복구 가능'을 '운영자 수동 개입 없이는 복구 불가'로 정정하고, 실패 로그에 재실행에 필요한 인자(recordingId·userId·segments 개수)를 전부 남겨 수동 복구가 가능하게 한다. 정석 해법은 실패 시 정리 대기 행(pending-cleanup)을 남기고 주기 재시도하는 것 — Leader가 task-014 이후 별도 라운드로 판단할 사항."
    },
    {
      "issue": "deleteChunkRange가 개별 kbDeleteItem 실패를 로그 한 줄 없이 전부 삼켜, Qdrant 정리 실패가 관측 불가능하다",
      "severity": "MEDIUM",
      "component": "src/lib/ai/kbSync.ts:61-65 (deleteChunkRange)",
      "risk": "`kbDeleteItem(...).catch(() => {})`로 완전 무음 처리되므로 deleteRecordingFromKb는 절대 reject하지 않는다. 결과적으로 호출측 route.ts:122의 `.catch(e => console.error('KB 정리 실패'))`는 **구조적으로 절대 실행되지 않는다** — Qdrant 전면 장애 중에 녹음을 삭제해도 서버 로그에 아무 흔적이 남지 않는다. 위 M2의 고아 청크가 발생해도 운영자가 알 방법이 없다. 같은 파일이 upsert 경로에는 실패 범위를 모아 개별 로깅+단일 오류 throw까지 구현해 둔 것(REV-008-R2 대응)과 비대칭이다.",
      "evidence": "kbSync.ts:63 `deletions.push(kbDeleteItem(...).catch(() => {}))` — catch 블록이 완전히 비어 있다. 대조: 같은 파일 upsertItemsInBatches(L75-98)는 console.error + failedRanges 수집 + throw.",
      "recommendation": "deleteChunkRange의 catch에서 최소한 실패 건수를 집계해 sourceType·sourceId·실패 chunkIndex 범위와 함께 console.error 한 줄을 남긴다(fire-and-forget 계약은 유지 — throw까지 갈 필요는 없다). upsert 경로와 동일한 로깅 수준으로 맞추는 것."
    },
    {
      "issue": "TRANSCRIBING 중 삭제 정책의 유일한 안전장치인 pipeline.ts 취소 분기에 테스트가 전무하다",
      "severity": "MEDIUM",
      "component": "src/lib/whisper/pipeline.ts:195-211 (catch 내 취소 식별 분기)",
      "risk": "이 19줄이 두 가지를 동시에 책임진다 — ① 삭제된 녹음에 대한 파이프라인 조용한 종료(고아 FAILED 쓰기·불필요 예외 방지) ② 재던지지 않음으로써 환불 farming(업로드→즉시삭제→전액환불 반복) 차단. 둘 다 회귀 시 즉시 실질 피해(무한 무료 STT 소모)로 이어지는데, 이 파일을 대상으로 하는 테스트 스위트가 존재하지 않는다. 누군가 '에러를 삼키면 안 되지'라며 rethrow를 되돌려도 715개 테스트가 전부 통과한다.",
      "evidence": "jest --listTests 결과 src/lib/whisper/ 하위 테스트는 alignSpeakers.test.ts 하나뿐. route.test.ts:205는 DELETE가 status로 분기하지 않는다는 라우트 쪽 정책만 고정하고 파이프라인 측 대응은 검증하지 않는다.",
      "recommendation": "pipeline 취소 분기 단위 테스트 3종 추가 — ① 레코드 부재 시 return하고 rethrow하지 않으며 status FAILED를 쓰지 않는다 ② findUnique가 reject하면 보수적으로 기존 실패 경로(FAILED + rethrow)를 탄다 ③ 레코드 존재 시 기존 동작 유지. 특히 ①은 '재던지지 않는다'를 명시적으로 단언해 환불 farming 차단선을 못 박을 것. 이 프로젝트 관례대로 뮤테이션(rethrow 복원 → FAIL) 확인 권고."
    },
    {
      "issue": "isAuthFlowPath가 pathname이 아니라 pathname+search+hash를 비교해 로그인 루프 가드가 쿼리 한 개로 우회된다",
      "severity": "LOW",
      "component": "src/lib/auth/oauth/next-path.ts:54-56",
      "risk": "보안 영향 없음(착지점은 여전히 동일 출처). 조작 링크로 로그인 성공 후 로그인 화면에 착지시키는 UX 혼란만 가능하다.",
      "evidence": "Reviewer 실행: buildGoogleAuthHref('/login?a=1') === '/api/auth/google?callbackUrl=%2Flogin%3Fa%3D1' (가드 미적용). buildGoogleAuthHref('/login') === '/api/auth/google' (가드 적용). '/api/auth/google?x=1'은 startsWith 비교라 정상 차단됨.",
      "recommendation": "safeNext에서 쿼리·해시를 떼어낸 pathname으로 비교하도록 변경(예: new URL(safeNext,SENTINEL_ORIGIN).pathname). 테스트에 '/login?a=1'·'/invite?x=1' 케이스 추가."
    },
    {
      "issue": "삭제·수정 쿼리에 소유권 조건이 없는 라우트들(조회로만 검증) — 교차 테넌트 위험은 없으나 동시 요청 시 500이 난다",
      "severity": "LOW",
      "component": "src/app/api/knowledge-sources/[id]/route.ts:99,130 · src/app/api/templates/[id]/route.ts:103,119 · notebooks·collections·tags/[id] 동일 패턴",
      "risk": "TOCTOU 실위험 없음 — userId를 갱신하는 라우트가 저장소에 하나도 없고(update/updateMany 전수 확인) cuid는 재사용되지 않으므로, loadOwned 통과 시점의 소유권이 영구 불변이다. 남는 것은 견고성: 같은 사용자가 두 탭에서 동시 삭제하면 두 번째 delete가 P2025로 던지고 라우트에 catch가 없어 500(사용자에겐 '이미 지워졌다'가 정답).",
      "evidence": "knowledge-sources/[id]/route.ts:130 `prisma.knowledgeSource.delete({ where: { id } })`, catch 없음. 대조군 IMP-001: `deleteMany({where:{id,userId}})` + count===0 → 404. src/app/api 전수 grep으로 userId 갱신 경로 부재 확인.",
      "recommendation": "보안 긴급 수정이 아니므로 후속 라운드에서 일괄 처리 — IMP-001의 deleteMany({where:{id,userId}}) + count 검사 패턴을 나머지 [id] 라우트에 역이식하고, update 경로는 updateMany 또는 P2025 catch → 404로 정리. 관례를 하나로 통일하는 것이 목적."
    },
    {
      "issue": "템플릿 DELETE의 catch가 모든 예외를 409 '이미 분석에 사용된 템플릿'으로 뭉뚱그린다",
      "severity": "LOW",
      "component": "src/app/api/templates/[id]/route.ts:119-125",
      "risk": "DB 연결 장애·타임아웃 등 FK와 무관한 실패도 사용자에게 '분석에 사용 중이라 삭제 불가'로 표시돼 오진을 유도한다(사용자는 존재하지 않는 분석을 찾아 헤맨다). 서버 로그에는 원문이 남으므로 진단은 가능.",
      "evidence": "try/catch가 오류 종류를 구분하지 않고 단일 409 메시지를 반환한다.",
      "recommendation": "Prisma 오류 코드 P2003(FK 제약)일 때만 409를 반환하고 나머지는 500으로 분기."
    },
    {
      "issue": "진행 중 녹음 삭제 확인 문구가 STT 선차감이 환불되지 않는다는 사실을 알리지 않는다",
      "severity": "LOW",
      "component": "src/app/(main)/recordings/_lib/deleteConfirm.ts:16-21",
      "risk": "설계상 사용자 자의 삭제는 환불 대상이 아닌데(환불 farming 차단 — pipeline.ts 주석), 확인 문구는 '진행 중인 전사·분석이 취소됩니다'까지만 알린다. 토큰이 차감된 채 결과물이 없어 과금 문의로 이어질 수 있다.",
      "evidence": "buildDeleteConfirmMessage의 진행 중 분기 문구에 과금 언급 없음. recordings/route.ts:170 checkAndCharge로 선차감, pipeline.ts 취소 분기는 refundCharge 경로를 타지 않는다.",
      "recommendation": "진행 중 분기 문구에 '이미 차감된 전사 사용량은 환불되지 않습니다' 한 줄 추가."
    }
  ],
  "summary": { "critical": 0, "high": 1, "medium": 4, "low": 4 },
  "high_risk_areas": [
    "OAuth 리다이렉트 체인 — sanitizeNextPath의 '//' 정규화 통과. QA는 /login?callbackUrl=/..//evil.com 및 /api/auth/google?callbackUrl=/..//evil.com 실브라우저 시나리오로 최종 착지 origin을 반드시 확인할 것(현재 코드에선 DEFAULT로 착지해야 정상).",
    "녹음 삭제 후 Qdrant 잔여 청크 — Ask Q&A에 삭제된 녹음 내용이 계속 인용되는지 live 확인(task-014 이월 항목과 동일 대상, mock으로는 검증 불가).",
    "녹음 삭제 후 knowledge-vault 유령 노트 — Obsidian에서 DB에 없는 노트 파일 잔존 여부 실제 파일시스템 확인.",
    "TRANSCRIBING 중 삭제 — 실제 업로드 직후 삭제 시 파이프라인이 조용히 종료되는지, 서버 로그에 '처리 중 삭제됨' 경고가 남는지, status FAILED 레코드나 고아 파일이 남지 않는지.",
    "시스템 템플릿 6종 — UI 우회(devtools로 disabled 해제 후 제출)해도 서버가 403으로 막는지 직접 확인.",
    "분석에 사용 중인 템플릿 삭제 — analysesCount 표시와 실제 409가 일치하는지, 타 사용자 분석이 카운트에 포함되지 않는지."
  ]
}
```

### 7. 최종 판정 — **CONDITIONAL_PASS**

- **Critical 0 / High 1 / Medium 4 / Low 4.**
- 판정 기준상 High=1은 PASS(High ≤1)와 CONDITIONAL_PASS(High ≤3)의 경계에 걸린다. **Strict Mode(인증 경로는 엄격 적용) 원칙에 따라 낮은 쪽을 택한다** — H1이 OAuth 리다이렉트라는 인증 플로우의 보안 원시함수에서 났고, 이 라운드가 그 지점에 **사실과 반대되는 안전 근거를 주석으로 새로 명문화**했기 때문이다. 지금 뚫리지 않는다는 사실보다, 다음 사람이 그 주석을 믿고 방어를 걷어낼 위험이 크다.
- **QA 진행은 차단하지 않는다**(Critical 0). H1은 현재 end-to-end 미도달임을 Reviewer가 실증했으므로 QA와 병행 수정이 가능하다.
- **배포 전 필수 조건 1건**: H1의 권고 ①②③(가드 추가 + 거짓 주석 정정 + traversal 벡터 회귀 테스트). 수정 시 `next-path.ts`만 건드리면 되고 소비 지점 변경은 불필요하다.
- **이번 라운드 산출물 품질에 대한 총평**: IMP-001의 소유권 이중 스코프(`findFirst` + `deleteMany`), 청크 경계 함수 공유를 통한 렌더/개수 경로 드리프트 차단, 락 회귀 테스트의 뮤테이션 실증(Reviewer 독립 재현 성공)은 **이 저장소의 기존 관례보다 한 단계 높은 수준**이다. 발견된 결함은 대부분 "기존 관례를 새 코드가 물려받은" 것이거나(M3·L2) 관측성·테스트 공백(M4·M5)이며, 신규 로직 자체의 오동작은 발견되지 않았다. 세션 한도로 진행 기록이 소실된 상황에서 코드만으로 감사했음에도 사후 재구성 서술의 사실 주장은 **한 건(IMP-007의 '멱등' 근거)을 제외하고 전부 코드와 일치**했다.

---

### H1 수정 (REV-015 후속)

> Developer, 2026-08-27. 담당: REV-015 [HIGH] 1건(오픈 리다이렉트 가드 우회) 단독.
> 수정 범위는 Reviewer 권고대로 **`next-path.ts` 프로덕션 코드 1파일 + 테스트 2파일**.
> 소비 지점(state.ts·pending.ts·google/route.ts·login/page.tsx·invite/page.tsx)은 **일절 건드리지 않았다.**
> pm2 무재기동, IMP-002/002b/005 미착수 유지.

#### ① 수정 전 실증 — 12/29 벡터가 실제로 외부 출처로 이탈

Leader 보고를 그대로 믿지 않고 tsx로 직접 재현했다(`new URL(sanitize(x), 'https://voice.example.com')`).

| 입력 | 1회 적용 | 2회 적용 | `new URL(1회값, base)` |
|------|---------|---------|----------------------|
| `/..//evil.com` | `//evil.com` | DEFAULT | **`https://evil.com/`** |
| `/..///evil.com` | `///evil.com` | DEFAULT | **`https://evil.com/`** |
| `/a/../..//evil.com` | `//evil.com` | DEFAULT | **`https://evil.com/`** |
| `/../\evil.com` | `//evil.com` | DEFAULT | **`https://evil.com/`** |
| `/a/b/../../..//evil.com` | `//evil.com` | DEFAULT | **`https://evil.com/`** |
| `/%2e%2e//evil.com` | `//evil.com` | DEFAULT | **`https://evil.com/`** |
| `/..//evil.com/path?x=1#f` | `//evil.com/path?x=1#f` | DEFAULT | **`https://evil.com/path?x=1#f`** |
| `/..//\evil.com` | `///evil.com` | DEFAULT | **`https://evil.com/`** |

**Leader가 보고한 4종보다 클래스가 넓다** — 퍼센트 인코딩(`%2e%2e`), 다중 세그먼트 소거, 쿼리·해시 동반까지 전부 같은 경로로 뚫린다. 고정 벡터 29종 중 **escape 12건 / 비멱등 12건**. 무작위 fuzz(20,000건)에서도 **288건이 비멱등**이었다.

**"멱등" 주석은 거짓이 맞다** — 위 표의 1회≠2회 열이 직접 반증이다. 그리고 당시 end-to-end 사고가 없던 이유는 정확히 그 **비멱등성**(2회차에서 걸림)이었다. 즉 문서화된 안전 근거와 실제 안전 근거가 정반대였다는 Reviewer 판정에 동의한다.

`/..%2F/evil.com`은 수정 전에도 `/..%2F/evil.com` 그대로 통과했다(퍼센트 인코딩된 `%2F`는 경로 구분자가 아니라 traversal이 아님) — 오탐이 아니라 정상.

#### ② 가드 강화 (`next-path.ts:68`)

```
- if (!safePath.startsWith('/')) return DEFAULT_NEXT_PATH
+ if (!safePath.startsWith('/') || safePath.startsWith('//')) return DEFAULT_NEXT_PATH
```

- **중간 변수 `parsed.pathname`이 아니라 반환값 `safePath`에 걸었다.** 두 검사는 현재 논리적으로 동치지만(pathname은 항상 `/`로 시작하고, `search`는 `?`·`hash`는 `#`로 시작하므로 `safePath`가 `//`로 시작하는 것은 pathname이 `//`로 시작할 때뿐), 향후 `safePath` 조립 방식이 바뀌어도 **"밖으로 나가는 문자열"이 항상 검사되는** 쪽을 택했다.
- **백슬래시 변형은 같은 가드에 함께 걸린다** — WHATWG URL이 special scheme에서 `\`를 `/`로 정규화하므로 `/../\evil.com`의 pathname이 `//evil.com`이 된다. 별도 분기가 필요 없고, 별도 분기를 두면 오히려 정규화 규칙과 이중 관리가 된다. 벡터 4종(`/../\evil.com`, `/..//\evil.com`, `/\/evil.com`, `/\evil.com`)으로 확인.
- 우회 경로를 만들지 않았다: 정상 경로 `/recordings`, `/recordings/rec-1?x=1#t-3`, 상대경로 `recordings/rec-1`→`/recordings/rec-1`, `/search?q=<한글 인코딩>` 전부 원형 보존(기존 21개 테스트 무손상).

#### ③ 거짓 주석 정정

- **삭제**: `buildGoogleAuthHref` 주석의 "(멱등이라 이중 적용해도 결과가 달라지지 않는다)".
- **대체**: 같은 자리에 **"중복 sanitize를 걷어내지 말 것"** 경고를 명시 — 안전 근거가 멱등성이 아니라 단일 적용 불변식이며, 중복 호출은 의도적 defense in depth라는 것.
- **신설**: `sanitizeNextPath`에 계약 JSDoc — 반환값은 **1회 적용만으로** 항상 동일 출처 절대경로(`/`로 시작하되 `//` 아님)이거나 DEFAULT이고, 따라서 `new URL(반환값, base).origin === base의 origin`이 성립한다. H1의 경위(정규화로 뚫린 이유 + 우연한 비멱등성에 기댄 방어였다는 사실)를 함께 남겨 같은 오판이 반복되지 않게 했다.
- **멱등성은 이제 실제로 성립하지만, 그것을 안전 근거로 쓰지 않았다** — 주석에 "부수 성질"로만 적고, 안전 근거는 단일 적용 불변식으로 서술했다. Reviewer 권고 ②("'멱등' 주장을 삭제하고 '단일 적용만으로 안전해야 한다'는 실제 계약으로 대체")를 그대로 따른 것.

#### ④ 회귀 테스트

`src/lib/auth/oauth/__tests__/next-path.test.ts`
- `sanitizeNextPath` 차단 `test.each`에 **traversal 8종 추가**(기존 13종 → 21종): 기본형·슬래시3개·중간/깊은 세그먼트 소거·백슬래시 2변형·`%2e%2e`·쿼리해시 동반.
- `buildGoogleAuthHref` 차단 `test.each`에 **4종 추가**.
- **신규 describe "보안 계약(불변식 기반, 무작위 입력)"** — 개별 벡터 나열이 아니라 불변식을 검사한다(H1이 "아무도 떠올리지 못한 클래스"에서 났으므로 열거식 테스트로는 다음 클래스를 못 잡는다는 판단):
  - 계약1: 반환값은 항상 `/`로 시작 + `//`로 시작하지 않음
  - 계약2: **1회 적용만으로** 3종 base(`https://voice.example.com`, `http://localhost:3008`, 포트 포함)에서 동일 출처 유지
  - 계약3: **`f(f(x)) === f(x)`** — 요구하신 "말이 아니라 테스트로 증명"
  - + H1 4종이 **1회차에** 차단됨을 명시 고정(2회차에 기대지 않음) / 정상 딥링크 과잉차단 없음
  - 입력은 mulberry32 시드 고정 PRNG로 5,000건 생성(67심볼 알파벳: 슬래시·백슬래시·점·퍼센트인코딩·스킴·자격증명·IDN·유니코드). **CI flaky 방지를 위해 시드 고정**.

`src/app/(auth)/login/__tests__/page.test.tsx`
- 화면 레벨 차단 목록(`MALICIOUS`)에도 traversal 4종 추가 — Reviewer 권고 ③이 "두 테스트 파일"을 지목했고, 헬퍼가 고쳐져도 화면이 헬퍼를 안 쓰면 무의미하므로 anchor href 레벨에서도 고정.

> 역할 계약상 `__tests__/*`는 qa 영역이나, **Leader(main)의 명시 지시**(작업 범위 3번)에 따라 이 라운드에 한해 Developer가 작성했다. 기록 남김.

#### ⑤ 수정 후 실증 (요구하신 방식 그대로 tsx 직접 실행)

**고정 벡터 29종** — escape **0** / 비멱등 **0**:
```
"/..//evil.com"            | "/recordings/upload" | https://voice.example.com/recordings/upload | same-origin
"/..///evil.com"           | "/recordings/upload" | https://voice.example.com/recordings/upload | same-origin
"/a/../..//evil.com"       | "/recordings/upload" | https://voice.example.com/recordings/upload | same-origin
"/../\\evil.com"           | "/recordings/upload" | https://voice.example.com/recordings/upload | same-origin
"/a/b/../../..//evil.com"  | "/recordings/upload" | https://voice.example.com/recordings/upload | same-origin
"/%2e%2e//evil.com"        | "/recordings/upload" | https://voice.example.com/recordings/upload | same-origin
"/..//evil.com/path?x=1#f" | "/recordings/upload" | https://voice.example.com/recordings/upload | same-origin
"/recordings"              | "/recordings"              | https://voice.example.com/recordings              | same-origin
"/recordings/rec-1?x=1#t-3"| "/recordings/rec-1?x=1#t-3"| https://voice.example.com/recordings/rec-1?x=1#t-3| same-origin
"recordings/rec-1"         | "/recordings/rec-1"        | https://voice.example.com/recordings/rec-1        | same-origin
---
total=29 escapes=0 non-idempotent=0

--- buildGoogleAuthHref ---
"/..//evil.com"      -> /api/auth/google      (수정 전: /api/auth/google?callbackUrl=%2F%2Fevil.com)
"/..///evil.com"     -> /api/auth/google
"/a/../..//evil.com" -> /api/auth/google
"/../\\evil.com"     -> /api/auth/google
```

**강화 fuzz 300,000건**(67심볼 알파벳 × 3종 base, 시드 20260827):
```
hard fuzz N=300000  seed=20260827  alphabet=67
  escapes           = 0
  non-idempotent    = 0
  not-absolute-path = 0
DEFAULT_NEXT_PATH fixed point: true
```

#### ⑥ 뮤테이션 검증 (테스트가 실제로 이 결함을 잡는지)

가드를 결함 당시 형태(`if (!safePath.startsWith('/'))`)로 되돌린 뒤 측정:

| 대상 | 뮤테이션 시 | 원복 후 |
|------|-----------|--------|
| fuzz 300k | escape **2,889** / 비멱등 **963** / not-absolute **963** | 0 / 0 / 0 |
| `npm test -- next-path login` | **2 suites FAIL, 20 tests FAIL** | 2 suites PASS |

원복 후 `md5sum src/lib/auth/oauth/next-path.ts` = `8b0bf39f3b814c539841fc278abafa5c` — 뮤테이션 직전과 **바이트 동일**(백업본과 `diff -q` 일치 확인). **프로덕션 코드 최종 상태는 뮤테이션 실험의 영향을 받지 않았다.**

#### ⑦ 검증 (NFS 루트에서 직접 실행)

| 명령 | 결과 |
|------|------|
| `npx tsc --noEmit` | exit 0 |
| `npx eslint .` | exit 0 (0 errors / 0 warnings) |
| `npm test` | **62 suites / 736 passed + 1 skipped = 737**, exit 0 (기존 715+1 → **+21**) |
| `npm run build` | exit 0, `/login`·`/api/auth/*` 포함 라우트 등록 정상 |

**기존 테스트 무손상** — 62 suites 그대로이고 실패 0. 신규 21건 내역: next-path 차단 +8, buildGoogleAuthHref 차단 +4, 신규 계약 describe 5, login 화면 차단 +4.

#### ⑧ 변경 파일

- `src/lib/auth/oauth/next-path.ts` — 가드 1줄 강화, 계약 JSDoc 신설, 거짓 "멱등" 주석 삭제·경고로 대체
- `src/lib/auth/oauth/__tests__/next-path.test.ts` — traversal 12종 + 계약 describe(5 test)
- `src/app/(auth)/login/__tests__/page.test.tsx` — traversal 4종

**소비 지점 이중 검증은 그대로 유지했다** — `google/route.ts:24` → `state.ts:51` → `state.ts:94` → `pending.ts:62` → `pending.ts:110`의 중복 sanitize를 한 겹도 제거하지 않았고, 오히려 "제거 금지" 경고를 코드 주석에 명문화했다.

#### ⑨ Reviewer/QA 인계 메모

- **REV-015 H1 권고 ①②③ 전부 반영**. 재감사 시 위 ⑥ 뮤테이션을 그대로 재현하면 테스트 실효성을 독립 확인할 수 있다(가드 1줄 복원 → 20 test FAIL).
- QA 브라우저 시나리오(REV-015 `high_risk_areas` 1번)는 **여전히 유효**하다 — `/login?callbackUrl=/..//evil.com`과 `/api/auth/google?callbackUrl=/..//evil.com` 모두 최종 착지가 `/recordings/upload`(DEFAULT)여야 한다. 이제 1회차에서 차단되므로 링크 href 자체에 `evil.com`이 실리지 않는 것도 함께 확인 대상.
- **미착수 유지**: M2(assertSafeIdSegment)·M3(고아 복구)·M4(deleteChunkRange 로깅)·M5(pipeline 테스트)·L1·L2 — H1 단독 배정이었으므로 손대지 않았다.

---

### REV-015b — H1 수정 재검증

> Reviewer(Sonnet), 2026-08-27. 범위: REV-015 [HIGH] 1건(오픈 리다이렉트 가드 우회)의 수정 **단독** 재검증.
> Leader/Developer가 보고한 수치는 **참고만 하고 전부 독립 재실행**했다. 프로덕션 코드는 한 줄도 편집하지 않았다
> (뮤테이션 실험은 node-local 미러에서만 수행 — 아래 6항).

#### 0. 결론 — **PASS. H1 해소 확인. 원 판정 CONDITIONAL_PASS → PASS 갱신 가능.**

Critical 0 / **High 0**(1→0) / Medium 4 / Low 4(+신규 관찰 1건, 아래 3-b·7). 판정 기준(PASS = Critical 0 + High ≤1)을
만족하고, 원 판정이 CONDITIONAL_PASS였던 **유일한 사유**(REV-015 §7 "배포 전 필수 조건 1건 = H1 권고 ①②③")가
소멸했으므로 갱신 근거가 성립한다. 상세는 8항.

#### 1. 가드가 클래스 전체를 막는가 — **막는다(독립 벡터 90종 + 자체 fuzz 40만건)**

보고된 4종/29종과 **겹치지 않는 각도**로 벡터를 새로 설계했다. 유니코드 정규화·이중 인코딩·제어문자 경계 밖 문자·
백슬래시 조합·대소문자·IDN/punycode·userinfo·sentinel origin 명시 입력·서로게이트·세미콜론 파라미터 등 **90종**을,
**base 6종**(루트 base뿐 아니라 `…/some/deep/page`·`…?q=1#h` 같은 **비루트 base**와 punycode 호스트 base 포함 — 기존
검증은 루트 base 3종만 썼다)에 대해 실행.

```
=== REV-015b 독립 벡터 ===  총 90종 / base 6종
escapes=0  non-idempotent=0  sanitize-throw=0  href-throw=0
```

새 각도에서 실제로 의미 있었던 결과:

| 각도 | 대표 벡터 | 결과 | 비고 |
|------|-----------|------|------|
| **퍼센트 인코딩 대문자·혼합** | `/%2E%2E//evil.com`, `/%2E%2e//evil.com` | DEFAULT 차단 | WHATWG는 `%2e`를 **대소문자 무관**하게 dot-segment로 인정한다. developer가 확인한 소문자 `%2e%2e` 외에 대문자/혼합도 같은 우회 클래스인데, 가드가 pathname 정규화 **이후**에 걸려 있어 인코딩 변형 전체가 자동으로 커버된다 — 블랙리스트가 아니라 정규화 후 검사라서 얻는 이점 |
| 유니코드 슬래시/점 유사문자 | `/／／evil.com`(U+FF0F), `/．．//evil.com`(U+FF0E), U+2215·U+2044·U+2024·U+3002 | 퍼센트 인코딩되어 동일 출처 경로로 통과 | URL 파서가 NFKC 정규화를 하지 않으므로 애초에 우회가 성립하지 않는다 |
| 제어문자 정규식 경계 밖 | U+0085(NEL)·U+00A0·U+FEFF·U+2028·U+200B | 전부 `%XX` 인코딩된 동일 출처 경로 | 정규식 `[\x00-\x1f\x7f]`가 놓치는 문자들이지만 파서가 인코딩하므로 무해 |
| sentinel origin **명시** 입력 | `http://sentinel.local//evil.com`, `http://sentinel.local/\evil.com`, `//sentinel.local//evil.com` | DEFAULT 차단 | traversal을 거치지 않고 origin 검사를 **정면 통과**하는 별개 진입로. 수정 전이라면 뚫렸을 클래스이고, 기존 29종 벡터·property 테스트 알파벳 어디에도 없었다 — 가드가 이 경로까지 함께 막는다는 것을 확인 |
| 백슬래시 신규 조합 | `\/evil.com`, `/\/evil.com`, `/a\..\..\\evil.com`, `\..//evil.com`, `/.\./\/evil.com` | 전부 DEFAULT | |
| 선행 공백(파서가 strip) | `" //evil.com"`, `" /..//evil.com"` | 전부 DEFAULT | 공백은 제어문자 정규식에 안 걸리지만 파서 strip 후 가드에 걸린다 |
| IDN/punycode/userinfo | `//xn--e1awd7f.com/`, `//еvil.com/`(키릴), `//sentinel.local@evil.com/`, `/..//sentinel.local@evil.com` | 전부 DEFAULT | |
| 서로게이트(throw 유발 시도) | `/\uD800`, `/x\uDC00y`, `/ok?a=\uD800`, `/ok#\uD800` | `%EF%BF%BD`로 치환, **throw 0** | `buildGoogleAuthHref`의 `encodeURIComponent`가 lone surrogate에 throw하는 경로를 노렸으나, 파서가 U+FFFD로 치환해 도달 불가 |

**자체 fuzz(생성기·알파벳 모두 다르게 재작성)** — developer는 mulberry32 + 67심볼 **문자** 알파벳을 썼다. 나는
xorshift128 PRNG + **토큰 75종**(`%252e`·`..;`·`／`·`\uD800`·`xn--…` 등 포함) 조합 방식으로 바꾸고, base도 비루트 base를
넣었다. 그리고 **체인 1회차 검증**(href의 `callbackUrl`을 서버가 다시 sanitize한 값까지 동일 출처인지)을 추가했다:

```
REV-015b fuzz  N=400000  seed=0x5eed15b  PRNG=xorshift128  tokens=75  bases=4
  escapes = 0   non-idempotent = 0   not-absolute-path = 0
  sanitize throw = 0   href throw = 0   href/chain escape = 0
  DEFAULT fixed point: true
```

→ **남은 우회를 찾지 못했다.** 가드가 "벡터 4종"이 아니라 "반환값이 `//`로 시작하는 클래스 전체"를 정규화 이후 시점에
막고 있고, 그 위치 선택 덕분에 인코딩·백슬래시·대소문자·진입로 차이가 전부 하나의 검사로 수렴한다.

#### 2. 정상 경로 과잉 차단 — **없음(15종 전수 통과)**

```
✅ /recordings · /recordings/rec-1?x=1#t-3 · recordings/rec-1(상대경로→/recordings/rec-1)
✅ /search?q=회의록 → /search?q=%ED%9A%8C%EC%9D%98%EB%A1%9D (한글 원형 보존)
✅ /search?q=%ED%9A%8C%EC%9D%98%EB%A1%9D (이미 인코딩된 정상 경로)
✅ /search?q=a%2Fb (쿼리 안 %2F) · /search?q=a+b · /recordings#top
✅ /notebooks/ckabc123 · /knowledge/src_1-2 · /recordings/(main) · /a b/c → /a%20b/c
✅ /files/note.v1.md (점 포함 파일명) · /a/./b → /a/b · /notes/%F0%9F%98%80
```

`//`로 시작하는 것은 **정상 라우트가 될 수 없으므로**(Next.js 라우트는 전부 단일 `/` 시작) 가드가 정상 경로를 잠식할
여지가 구조적으로 없다. middleware도 `loginUrl.searchParams.set('callbackUrl', pathname)`(middleware.ts:37)로 **pathname만**
넘기므로 정상 흐름에서 생성되는 callbackUrl은 항상 단일 `/` 시작이다 — 과잉 차단 불가.

#### 3. `/..%2F/evil.com`을 통과시키는 판단 — **옳다. 소비 지점에서도 문제 없음.**

**(a) 판단 자체는 정확하다.** RFC 3986·WHATWG 모두 퍼센트 인코딩된 `%2F`는 경로 **구분자가 아니라 데이터**다. dot-segment
제거는 `..` / `%2e%2e` 세그먼트에만 적용되고 `..%2F`는 단일 세그먼트라 traversal이 성립하지 않는다. 차단했다면 오탐이다.

**실제 소비 지점 2곳을 그대로 재현**해 확인했다:

```
input "/..%2F/evil.com"  →  sanitize "/..%2F/evil.com"
 ① internalUrl(req,path) = new URL(path, base) → NextResponse.redirect
      base=https://voice.example.com      → Location: https://voice.example.com/..%2F/evil.com   SAME
      base=http://localhost:3008          → Location: http://localhost:3008/..%2F/evil.com       SAME
 ② window.location.replace(data.next)  — 브라우저도 동일한 WHATWG resolve → SAME
```

브라우저는 Location 헤더/상대 URL의 경로에서 `%2F`를 **디코드하지 않고** 그대로 요청한다. 설령 어떤 계층이 디코드해도
`/..%2F/evil.com` → `/..//evil.com` → resolve 결과는 `https://voice.example.com//evil.com`으로 **여전히 동일 출처**다
(선두가 `/.`이라 프로토콜 상대로 해석될 수 없음). 실행으로 확인:

```
 ② 1회 추가 디코드 → "/..//evil.com" → https://voice.example.com//evil.com   SAME
 ② 2회 추가 디코드 → 동일                                                      SAME
```

**(b) 다만 인접한 클래스 하나에 잔여 성질이 있다 — 신규 [LOW] L5(현재 도달 불가).** 반환값의 **2번째 문자부터가
`%2f`인 경우**(예: `sanitizeNextPath('/%2fevil.com') === '/%2fevil.com'`, `'/%2e%2e/%2fevil.com'` → `'/%2fevil.com'`)는,
누군가 경로 전체를 **한 번 더 퍼센트 디코드한 뒤 다시 URL로 resolve**하면 `//evil.com`이 되어 교차 출처가 된다:

```
input "/%2fevil.com" → sanitize "/%2fevil.com"
 ① 실제 소비 지점 3종 전부 SAME (문제 없음)
 ② 1회 추가 디코드 → "//evil.com" → https://evil.com/   ☠CROSS
```

- **현재 도달 불가**: 소비 지점(`new URL(path, base)` / `window.location.replace`) 어느 쪽도 경로를 디코드하지 않는다.
  ①에서 전부 SAME인 것이 그 증거다.
- **새 JSDoc 계약을 반증하지 않는다**: 계약은 "`new URL(반환값, base).origin === base의 origin`"이고 이는 성립한다.
  디코드 후 재해석에 대한 강건성은 계약에 적혀 있지 않으므로 **주석은 거짓이 아니다**.
- 권고(후속 라운드, 긴급도 없음): 가드를 `safePath.startsWith('//')`에 더해 `/^\/(%2f|%5c)/i` 거부까지 넓히면 "한 번의
  추가 디코드"에도 불변식이 유지된다. 비용 1줄. **지금 배포를 막을 사안은 아니다.**

**(c) 참고 — 함께 확인한 인접 벡터**: `/..;//evil.com`·`/@evil.com`·`/..%00//evil.com`은 모두 단일 `/` 시작으로 통과하고
소비 지점에서 동일 출처를 유지한다(디코드 가정에서도 동일). 통과가 정상이다.

#### 4. 주석·계약 서술의 정확성 — **정확하다. "부수 성질로만 기록" 판단도 타당하다.**

원 감사의 핵심 위험이 "거짓 멱등 주석"이었으므로 새 JSDoc의 **모든 사실 주장을 하나씩 실행 검증**했다.

| # | 주석의 주장 | 검증 방법 | 판정 |
|---|-------------|-----------|------|
| 1 | 반환값은 항상 `/` 시작 + `//` 아님, 또는 DEFAULT | 벡터 90 + fuzz 40만 (`not-absolute-path=0`) | ✅ 참 |
| 2 | 따라서 어떤 base에 붙여도 origin 불변 | base 6종(비루트·punycode 포함) `escapes=0` | ✅ 참 |
| 3 | 예전 가드가 `//`도 참으로 보아 통과시켰다 | 뮤테이션 재현(6항) — escape 3,620건 | ✅ 참 |
| 4 | 당시 사고가 없던 이유는 소비 지점 2회 이상 적용(비멱등성) | 체인 코드 재추적: `google/route.ts:24` → `state.ts:51` → `state.ts:94` → `pending.ts:62` → `pending.ts:110` | ✅ 참 |
| 5 | 백슬래시 변형은 WHATWG `\`→`/` 정규화로 같은 가드에 걸린다 | 백슬래시 6종 전부 DEFAULT | ✅ 참 |
| 6 | 가드를 pathname이 아닌 **반환값 safePath**에 걸었다 | 코드 확인(`next-path.ts:68`) | ✅ 참 |
| 7 | anchor의 target이 `/api/auth/google` 고정이라 외부로 못 나간다 | fuzz `href/chain escape = 0` | ✅ 참 |
| 8 | 두 성질 모두 `__tests__/next-path.test.ts`가 무작위 입력으로 고정 | 테스트 파일 실독 — 계약1/2/3 + 5,000건 시드 고정 PRNG 확인 | ✅ 참 |

**"멱등성을 안전 근거로 쓰지 않고 부수 성질로만 기록"한 판단 — 타당하다.** 이유 3가지:
1. 멱등성은 안전성의 **필요조건도 충분조건도 아니다**. 수정 전 코드는 비멱등이면서 (우연히) 안전했고, 반대로 "항상
   `//evil.com`을 반환하는" 함수는 완벽히 멱등이면서 완전히 위험하다. 안전 근거로 삼으면 논리적으로 틀린다.
2. 이번 결함의 실제 교훈은 **"1회 적용의 출력이 안전해야 한다"**였다. 계약을 그 지점에 못 박아야 다음 사람이
   "2번 부르니까 괜찮다"는 원래의 오판을 반복하지 않는다.
3. 그럼에도 멱등성을 **삭제하지 않고 부수 성질로 남긴 것**이 옳다 — 소비 지점이 실제로 중복 호출하므로, 중복 호출이
   딥링크를 망가뜨리지 않는다는 보증은 **기능적으로 필요**하다(안전이 아니라 정상 동작 보장 용도). 계약3 테스트가
   그 역할을 정확히 수행한다. 안전 근거와 기능 보증을 분리해 서술한 것은 원 권고 ②의 의도를 정확히 구현한 것이다.

추가로 `buildGoogleAuthHref`의 **"중복 sanitize를 걷어내지 말 것"** 경고는 H1의 근본 위험(주석을 믿은 후속 리팩터링)을
직접 겨냥한다. 원 감사가 지적한 "다음 사람이 방어를 한 겹 제거하는" 시나리오가 코드 주석 레벨에서 명시적으로 차단됐다.

#### 5. 소비 지점 미변경 — **git으로 확인. 한 겹도 제거되지 않았다.**

```
$ git status --porcelain src/lib/auth/oauth/ src/app/api/auth/
 M src/lib/auth/oauth/next-path.ts
?? src/lib/auth/oauth/__tests__/
```

- `src/app/api/auth/` 하위 **변경 0건** — `google/route.ts`·`google/callback/route.ts`·`complete/route.ts` 전부 HEAD 그대로.
- `src/lib/auth/oauth/` 에서 변경된 프로덕션 파일은 `next-path.ts` **단 1개**(state.ts·pending.ts·config.ts·providers.ts·
  users.ts 전부 무변경). `src/middleware.ts`도 무변경.
- 코드 실독으로 중복 sanitize 5지점 잔존 확인: `google/route.ts:24` / `state.ts:51` / `state.ts:94` / `pending.ts:62` /
  `pending.ts:110`. **defense in depth 유지 확인.**
- `git diff --stat src/lib/auth/oauth/next-path.ts` = `72 insertions(+), 9 deletions(-)` — 실제 로직 변경은 가드 1줄이고
  나머지는 전부 주석. diff 실독으로 **가드 외 로직 변경이 없음**을 확인했다.

#### 6. 뮤테이션 주장 재현 — **재현됨. 프로덕션 코드 바이트 동일.**

Reviewer는 프로덕션 코드를 편집할 수 없으므로, 뮤테이션은 **node-local 실행 미러**
(`~/.node-local/voicevault/` — sync-local.sh가 매번 재생성하는 빌드 산출물)에서만 수행하고 NFS 원본(source of truth)은
읽기만 했다.

| 시점 | `src/lib/auth/oauth/next-path.ts` md5 (NFS 원본) |
|------|---------------------------------------------------|
| 뮤테이션 전 | `8b0bf39f3b814c539841fc278abafa5c` |
| 뮤테이션 중 | `8b0bf39f3b814c539841fc278abafa5c` (미러만 변경) |
| 복원 후 | `8b0bf39f3b814c539841fc278abafa5c` |

→ developer가 보고한 md5와 **일치**하며, 재검증 과정에서도 원본은 한 번도 바뀌지 않았다. 미러 백업본과 복원본
`diff -q` = 바이트 동일.

뮤테이션(`safePath.startsWith('//')` 검사 제거) 상태 측정:

| 대상 | 뮤테이션 시 | 원복 후 |
|------|-------------|---------|
| `jest next-path login` | **2 suites FAIL, 20 tests FAIL** / 53 passed | 2 suites PASS |
| Reviewer 자체 fuzz 40만 | escape **3,620** / 비멱등 **905** / not-absolute **905** / **href throw 1** | 0 / 0 / 0 / 0 |
| Reviewer 90벡터 | 6종 base 전부에서 `https://evil.com/`로 이탈 | escape 0 |

→ **"가드를 되돌리면 20 tests FAIL" 주장 정확히 재현.** 실패 메시지도 결함 당시 실제 출력과 일치한다
(`Received: "/api/auth/google?callbackUrl=%2F%2Fevil.com"`).

**뮤테이션에서 새로 드러난 사실 2가지**(수정의 부수 효과, 원 감사에도 developer 보고에도 없던 내용):
1. 옛 가드 상태에서 `buildGoogleAuthHref`가 **throw**하는 입력이 존재했다(40만건 중 1건). 로그인 화면 렌더 중
   `encodeURIComponent` URIError → **화면 자체가 깨지는** 경로다.
2. 옛 가드 상태에서 `new URL(반환값, base)`가 `TypeError: Invalid URL`로 **throw**하는 입력이 존재했다
   (반환된 `//<invalid-host>` 형태). 이는 `internalUrl(req, nextPath)`에서 발생하므로 **OAuth 콜백 500**이 된다.
→ 이번 가드는 오픈 리다이렉트뿐 아니라 이 **두 크래시 경로도 함께 제거**했다. 수정의 가치가 보고된 것보다 크다.

#### 7. 독립 검증 (전부 직접 재실행, NFS 프로젝트 루트)

| 명령 | 보고값 | **Reviewer 실측** | 일치 |
|------|--------|-------------------|------|
| `npx tsc --noEmit` | exit 0 | exit 0 | ✅ |
| `npx eslint .` | exit 0 (0 errors/0 warnings) | exit 0, 출력 없음 | ✅ |
| `npm test` | 62 suites / 736 passed + 1 skipped | **62 passed, 62 total / 736 passed, 1 skipped, 737 total**, exit 0 | ✅ |
| `npm run build` | exit 0 | exit 0, `/login`·`/invite`·`/api/auth/*` 라우트 등록 정상 | ✅ |

> 단서 하나: `src/lib/auth/oauth/__tests__/`와 `src/app/(auth)/login/__tests__/`는 **git 미추적(`??`)** 파일이라
> "기존 715 → 736(+21)"의 **증분**은 git으로 독립 재구성할 수 없다(파일 전체가 이번 라운드 신규). **절대값 736+1은
> 독립 확인**했고, 증분 내역은 developer 서술을 채택한다.

**참고 관찰(H1 무관, 후속 이월 후보)**: `middleware.ts:37`이 `callbackUrl`에 `pathname`만 싣고 **쿼리스트링을 버린다**.
`/search?q=회의록`에 미인증 접근 → 로그인 후 `/search`로만 복귀한다. IMP-007("로그인 딥링크 보존")의 기능적 미완이며
보안 영향은 없다. `sanitizeNextPath`는 쿼리·해시를 온전히 보존하므로 수정은 middleware 한 줄
(`pathname + search`)이면 된다. **이번 수정이 만든 문제가 아니다**(middleware는 이번 라운드 무변경).

#### 8. 이슈 리포트 (REV-015b)

```json
{
  "reviewId": "REV-015b",
  "status": "PASS",
  "scope": "REV-015 H1(오픈 리다이렉트 가드 우회) 수정 단독 재검증",
  "resolved": [
    {
      "issue": "sanitizeNextPath가 경로 traversal 입력을 프로토콜 상대 URL로 정규화해 반환 + 거짓 '멱등' 안전 근거 주석",
      "originalSeverity": "HIGH",
      "verdict": "RESOLVED",
      "verification": "Reviewer 독립 벡터 90종 x base 6종(비루트·punycode base 포함) escapes=0 / non-idempotent=0 / throw=0. 자체 fuzz(xorshift128 PRNG, 토큰 75종, 체인 1회차 검증 포함) 400,000건 escapes=0 / non-idempotent=0 / not-absolute=0 / href·chain escape=0. 기존 검증에 없던 클래스(대문자 %2E, sentinel origin 명시 입력, 선행 공백, IDN/userinfo, lone surrogate) 전부 차단 또는 무해 확인. 뮤테이션(가드 1줄 복원) 시 20 tests FAIL + fuzz escape 3,620 검출 → 테스트 실효성 확인. 프로덕션 코드 md5 8b0bf39f3b814c539841fc278abafa5c 불변. 소비 지점 5곳 중복 sanitize 전부 잔존(git status로 src/app/api/auth/ 변경 0건 확인). 새 JSDoc의 사실 주장 8건 전수 실행 검증 통과."
    }
  ],
  "newIssues": [
    {
      "issue": "반환값 2번째 문자부터가 %2f/%5c인 경우(예: '/%2fevil.com'), 경로를 한 번 더 퍼센트 디코드한 뒤 재resolve하는 계층이 생기면 '//evil.com'이 되어 교차 출처가 된다",
      "severity": "LOW",
      "component": "src/lib/auth/oauth/next-path.ts:68 (가드)",
      "risk": "현재 도달 불가 — 소비 지점(internalUrl의 new URL(path, base), window.location.replace) 어느 쪽도 경로를 디코드하지 않으며, 실행으로 전부 same-origin 확인했다. 새 JSDoc 계약(new URL(반환값, base).origin === base origin)도 반증되지 않는다(계약은 디코드 후 재해석을 주장하지 않음). 향후 로깅·표시·정규화 목적으로 decodeURIComponent를 끼워 넣는 리팩터링이 생기면 활성화된다.",
      "evidence": "Reviewer 실행: sanitizeNextPath('/%2fevil.com') === '/%2fevil.com' → new URL(그 값, base) = 동일 출처(SAME, base 3종). 1회 추가 디코드 시 '//evil.com' → 'https://evil.com/'(CROSS). 대조: '/..%2F/evil.com'은 디코드해도 '/..//evil.com' → 'https://voice.example.com//evil.com'으로 동일 출처 유지(선두가 '/.'이라 안전) — 즉 위험한 것은 '..%2F'가 아니라 '선두 %2f'다.",
      "recommendation": "후속 라운드에서 가드를 한 조건 넓힌다: `if (!safePath.startsWith('/') || safePath.startsWith('//') || /^\\/(%2f|%5c)/i.test(safePath)) return DEFAULT_NEXT_PATH`. 비용 1줄이고 정상 경로 영향 없음(선두 세그먼트가 %2f로 시작하는 정상 라우트는 존재하지 않는다). 배포 차단 사유 아님."
    }
  ],
  "carriedForward": {
    "medium": ["M2 getRecordingDir assertSafeIdSegment 미적용", "M3 삭제 후 vault/Qdrant 고아 복구 경로 부재(+거짓 '재시도로 복구 가능' 주석)", "M4 deleteChunkRange 무음 실패", "M5 pipeline 취소 분기 테스트 전무"],
    "low": ["L1 isAuthFlowPath가 pathname+search+hash 비교", "L2 소유권 조건 없는 delete/update 라우트들", "L3 템플릿 DELETE catch가 모든 예외를 409로", "L4 진행 중 녹음 삭제 확인 문구에 과금 미고지", "L5 (신규) 선두 %2f 디코드 강건성"]
  },
  "summary": { "critical": 0, "high": 0, "medium": 4, "low": 5 },
  "high_risk_areas": [
    "QA 브라우저 시나리오는 여전히 유효하다. 다만 기대값이 강화됐다 — /login?callbackUrl=/..//evil.com 접근 시 (구) 'href에 %2F%2Fevil.com이 실리지만 최종 착지는 DEFAULT' → (신) **anchor href 자체가 /api/auth/google(쿼리 없음)** 이어야 한다. 링크 href를 devtools로 직접 확인할 것.",
    "추가 QA 벡터(REV-015b 신규 발견 클래스): /login?callbackUrl=%2F%2E%2E%2F%2Fevil.com (대문자 %2E), /api/auth/google?callbackUrl=http://sentinel.local//evil.com (sentinel origin 명시), /login?callbackUrl=%20%2F%2E%2E%2F%2Fevil.com (선행 공백). 셋 다 최종 착지가 /recordings/upload여야 한다.",
    "M3(삭제 후 Qdrant 잔여 청크·vault 유령 노트)는 미해결 — Ask Q&A에 삭제된 녹음이 계속 인용되는지 live 확인 필요(task-014 이월).",
    "M5(TRANSCRIBING 중 삭제 시 pipeline 취소 분기) 테스트 공백 미해결 — 실브라우저 시나리오로 보완 필요."
  ]
}
```

#### 9. 최종 판정 — **PASS** / 원 판정 **CONDITIONAL_PASS → PASS 갱신 가능**

**갱신이 가능한 이유(명확히):**

1. **원 CONDITIONAL_PASS의 사유가 단일했고 그것이 소멸했다.** REV-015 §7은 CONDITIONAL_PASS 선택 근거를 명시적으로
   H1 하나로 한정했다 — "High=1은 PASS와 CONDITIONAL_PASS의 경계에 걸린다. Strict Mode에 따라 낮은 쪽을 택한다"이며
   "배포 전 필수 조건 **1건**: H1의 권고 ①②③". 그 ①②③이 전부 이행됐고 독립 재현으로 확인됐다.
2. **판정 기준을 형식적으로 충족한다.** PASS = Critical 0 + High ≤1 → 현재 Critical 0 / **High 0**.
3. **Strict Mode를 적용해도 결과가 같다.** 원 감사가 낮은 쪽을 택한 실질 근거는 "지금 뚫리지 않는다는 사실보다, 다음
   사람이 그 주석을 믿고 방어를 걷어낼 위험이 크다"였다. 그 위험의 원천(거짓 주석)이 제거됐을 뿐 아니라, 안전성이
   이제 **중복 호출에 의존하지 않으므로** 설령 누군가 한 겹을 제거해도 오픈 리다이렉트가 열리지 않는다. 즉 원 감사가
   경계했던 시나리오가 **구조적으로 무해화**됐다. 여기에 "제거 금지" 경고까지 주석에 명문화됐다.
4. **잔여 M4·L4(+L5)는 판정 기준상 PASS를 막지 않는다.** MEDIUM은 기준의 어느 항에도 등장하지 않으며, 원 감사도
   이들을 "후속 라운드" 항목으로 분류했다.

**갱신에 붙는 조건(판정과 별개의 운영 조건):**

- **배포 게이트는 여전히 열리지 않는다.** REV-015b가 해제하는 것은 "H1 = 배포 전 필수 조건 1건"뿐이다. **M3**(삭제된
  녹음의 전사 청크가 Qdrant에 잔존 → Ask Q&A가 계속 인용)은 **데이터 프라이버시** 사안이고 mock으로 검증 불가하므로,
  [[task-014-live-browser-e2e]]의 live 확인이 배포 전 별도 게이트로 남는다. 이는 심각도(MEDIUM) 문제가 아니라
  **검증 수단**의 문제다.
- 후속 라운드 권장 순서: **M4**(deleteChunkRange 무음 실패 — M3를 관측 가능하게 만드는 선행 조건이라 가장 먼저)
  → **M3** → **M5** → **M2** → L1·L2·L3·L4·L5 일괄.

**이번 수정 품질 총평.** 원 감사가 요구한 3가지(①가드 ②주석 정정 ③회귀 테스트)를 문자 그대로가 아니라 **의도대로**
이행했다. 특히 (a) 가드를 pathname이 아닌 **반환값**에 건 것, (b) 백슬래시를 별도 분기로 만들지 않고 정규화에
맡긴 것(이중 관리 회피), (c) 열거식 테스트에 더해 **불변식 기반 property 테스트**를 신설한 것 — 셋 다 "이번 벡터를
막는" 수준을 넘어 "다음 벡터도 막히는" 구조를 택한 판단이다. H1이 "아무도 떠올리지 못한 클래스"에서 났다는 원 감사의
교훈에 정확히 대응한다. Reviewer가 **완전히 다른 각도로 90벡터 + 40만 fuzz**를 던졌는데도 새 우회가 나오지 않은 것이
그 판단의 실효성을 뒷받침한다. 보고서의 사실 주장 중 **틀린 것은 하나도 발견되지 않았다**(md5·테스트 수·뮤테이션
결과·소비 지점 무변경 전부 독립 재현 일치).

---

## QA 검증 결과 (task-015)

> QA(Haiku), 2026-08-27 15:11~15:27 KST. 검증 대상: **IMP-001 / IMP-003 / IMP-004 / IMP-006 / IMP-007** 5건
> (IMP-002·002b·005는 미구현이라 대상 외). Reviewer 최종 판정 REV-015b **PASS** 이후의 실행 검증.
>
> **기록 원칙**: [[task-009-phase8-mindmap-export-share]]의 QA 위조 사건 이후 이 프로젝트는 "실제로 실행한
> 명령과 실제 출력만 보고"를 지킨다. 아래 모든 수치·출력은 QA가 직접 실행해 받은 것이고, 실행하지
> **못한** 항목은 6항에 **"실행 불가 — 사유"**로 남겼다. 타임스탬프는 `date` 실출력이다.
>
> **비파괴 원칙 준수**: 라이브는 실제 운영 데이터이므로 **DB 쓰기·삭제를 일절 하지 않았다**(조회 전용).
> pm2 재기동도 하지 않았다. 프로덕션 코드 무수정 — 종료 시점 md5로 증명(7항).

### 1. 전체 회귀 직접 재실행 — **4/4 보고값과 정확히 일치**

NFS 프로젝트 루트(`/home/brownjeon/NFS/homes/brownjeon/project/VoiceVault`)에서 QA가 직접 실행.

| 명령 | **QA 실측** | 보고값(H1 수정 ⑦ / REV-015b 7항) | 일치 |
|------|------------|------------------------------|------|
| `npx tsc --noEmit` | `tsc_exit=0` (출력 없음) | exit 0 | ✅ |
| `npx eslint .` | `eslint_exit=0` (출력 없음) | exit 0 / 0 warnings | ✅ |
| `npm test` | `Test Suites: 62 passed, 62 total` / `Tests: 1 skipped, 736 passed, 737 total` / `jest_exit=0` | 62 suites / 736+1 | ✅ |
| `npm run build` | `build_exit=0`, `✓ Compiled successfully in 182ms` → `Finished TypeScript in 1507ms` → `✓ Generating static pages (18/18)`. 라우트 목록에 `/templates/[id]`·`/knowledge/[id]`·`/ask`·`/login`·`/api/recordings/[id]` 전부 등록 | 성공 | ✅ |

> 빌드가 4초로 짧아 캐시 히트를 의심해 **전체 로그를 다시 받아 확인**했다 — `sync-local.sh` 동기화 →
> Turbopack 컴파일 → TypeScript → 정적 페이지 18개 생성이 모두 실제로 수행됐다(캐시로 빠른 것이지 건너뛴 것이 아님).

### 2. 항목↔테스트 대응 재확인 — **IMP 5건 전부 커버됨**

`npx jest --listTests` 실행(총 62개 파일) 후 항목별로 직접 대조했다. 복구 과정에서 Leader가 "파일 목록만
보고 판정"해 오류를 냈던 이력이 있으므로 **파일 존재가 아니라 스위트를 실제로 돌려 통과 수를 받았다.**

| 항목 | 대응 테스트 파일 | **QA 실측 통과 수** |
|------|-----------------|-------------------|
| IMP-001 | `src/app/api/recordings/[id]/__tests__/route.test.ts` | 12 passed |
| IMP-001 | `src/app/(main)/recordings/[id]/__tests__/RecordingDetail.test.tsx` | 5 passed |
| IMP-001 | `src/app/(main)/recordings/__tests__/page.test.tsx` | 10 passed |
| IMP-001 | `src/lib/vault/__tests__/recordingNoteConcurrency.test.ts` | 2 passed |
| IMP-001 | `src/lib/ai/__tests__/kbChunk.test.ts` (`countRecordingChunks`) | 27 passed |
| IMP-003 | `src/app/(main)/templates/[id]/__tests__/TemplateDetail.test.tsx` | 8 passed |
| IMP-003 | `src/app/(main)/templates/_components/__tests__/schemaFields.test.ts` | 13 passed |
| IMP-004 | `src/app/(main)/knowledge/[id]/__tests__/KnowledgeDetail.test.tsx` | 14 passed |
| IMP-006 | `src/app/(main)/ask/__tests__/page.test.tsx` | 12 passed |
| IMP-007 | `src/lib/auth/oauth/__tests__/next-path.test.ts` | 48 passed |
| IMP-007 | `src/app/(auth)/login/__tests__/page.test.tsx` | 25 passed |

IMP-001 5스위트 묶음 실행 = `5 passed / 56 passed`, IMP-003 = `2 / 21`, IMP-004 = `1 / 14`,
IMP-006 = `1 / 12`, IMP-007 = `2 / 73`. **전부 exit 0.** 테스트 공백은 남아 있지 않다.

**⚠ 사후 재구성 서술의 세부 수치 2건이 실측과 다르다(결함 아님 — 문서 부정확)**:
- `route.test.ts` — 재구성 기록은 "13 test", 실측 **12**(`grep -c` 로도 12 확인)
- `TemplateDetail.test.tsx` — 재구성 기록은 "7 test", 실측 **8**

합계(62 suites / 736+1)는 정확히 맞으므로 파일별 세부 수치만 어긋난 것이다. 원 developer 3명이 기록 없이
종료돼 코드에서 사후 복원한 서술이라는 점을 감안하면 예상 범위지만, 인용 시 주의가 필요하다.

### 3. IMP-001 · 녹음 삭제 — 소유권 / 연쇄 정리 / TRANSCRIBING

#### (a) 소유권 검증 (타 사용자 id → 404) — **확인. 테스트가 비어 있지 않다.**

`route.test.ts`의 `인증·소유권(IDOR 차단)` describe 5건을 실행(전부 통과)하고 **단언 본문을 직접 읽어**
형식적 통과가 아님을 확인했다:

- `조회 쿼리가 userId로 스코프된다` → `expect(prisma.recording.findFirst).toHaveBeenCalledWith(expect.objectContaining({ where: { id: 'rec-42', userId: 'user-1' } }))`
- `타 사용자 소유면 404이고 삭제 쿼리를 실행하지 않는다` → status 404 + `deleteMany` / `removeRecordingNoteFile` / `deleteRecordingFromKb` **전부 `not.toHaveBeenCalled()`**
- `존재하지 않는 id도 완전히 같은 404 본문` → 두 응답의 status·body 동등성을 실제로 비교(존재 여부 비노출)
- `삭제 시점에 소유권이 사라졌으면(count 0) 404` → `deleteMany`가 `{ where: { id, userId } }`로 호출됨을 단언

코드 실독으로도 `findFirst({where:{id,userId}})`(route.ts:95) + `deleteMany({where:{id,userId}})`(route.ts:108)
이중 스코프를 확인했다 — 삭제 쿼리 자체에 소유권 조건이 들어가 조회~삭제 TOCTOU가 구조적으로 없다.

#### (b) ★ 연쇄 정리 — **라이브 DB `information_schema` 대조를 QA가 실제로 수행해 미검증 항목을 해소했다**

`route.ts:58` 주석은 연쇄 정리 범위를 "라이브 DB `information_schema` 대조로 확정"이라 주장하는데,
**Developer 재구성은 "이 재구성에서 재검증하지 않았다"**, **Reviewer(REV-015 §1-②)도 "Reviewer도 검증하지
않았다 — 확인한 것은 `schema.prisma` 선언까지"**로 남겨 둔 항목이다. 이번 라운드는 DB가 살아 있으므로
**읽기 전용 `information_schema` 조회**(운영 테이블 무접근)로 직접 확인했다.

```
schema = voicevault

참조테이블        참조하는테이블      컬럼              DELETE_RULE
------------------------------------------------------------------------------
Analysis          MindMap             analysisId        SET NULL
Recording         Analysis            recordingId       CASCADE
Recording         MindMap             recordingId       CASCADE
Recording         RecordingTag        recordingId       CASCADE
Recording         ShareLink           recordingId       CASCADE
Recording         Speaker             recordingId       CASCADE
Recording         Transcript          recordingId       CASCADE
Template          Analysis            templateId        RESTRICT
Transcript        TranscriptSegment   transcriptId      CASCADE

Recording 참조 FK = 6건, 그중 CASCADE = 6건
✅ Recording 참조 FK 전부 CASCADE
✅ ShareLog.recordingId 는 FK 가 아니다(순수 컬럼) — 주석 주장과 일치
Analysis.templateId → Template DELETE_RULE = RESTRICT ✅ (사용 중 템플릿 삭제 차단)
```

**판정: 주석의 주장이 라이브 DB에서 사실로 확인됐다. 스키마 드리프트 없음.**
- Recording 참조 FK 6종 전부 `CASCADE` — `schema.prisma` 선언(L118·137·195·210·237·483)과 라이브 DB가 일치
- `TranscriptSegment.transcriptId` → `Transcript` **CASCADE** — 2단 전파 실재 확인
- `ShareLog.recordingId`는 **FK가 아님** — "발송 감사 로그라 의도적 보존" 주장과 일치
- 덤으로 IMP-003의 근거인 `Analysis.templateId` → `Template` **RESTRICT**와 `MindMap.analysisId` **SET NULL**도
  라이브에서 확인됐다(코드·스키마 주장과 일치)

> 이 항목은 REV-015가 "정적으로 증명할 수 없음(`prisma/migrations/` 부재 = `db push` 운영)"이라 남긴
> 공백이었고, **DB 접근이 가능해진 이번 라운드에서 해소됐다.** M3(고아 복구 경로 부재)와는 별개 항목이다.

#### (c) TRANSCRIBING 중 삭제 정책 — **차단하지 않음. 코드·테스트 모두 확인.**

- 라우트: DELETE의 `select`에 `status`가 없어 **상태 분기 자체가 존재하지 않는다**(구조적으로 우회 불가).
  테스트 2건이 이를 고정 — `처리 중인 녹음도 삭제를 차단하지 않는다 — 상태로 분기하지 않으므로 status를
  조회조차 하지 않는다`, `전사 진행 중(세그먼트 미생성) 상태에서도 200으로 삭제된다`. 둘 다 통과.
- 파이프라인 대응(`pipeline.ts:194~215`) 실독: catch에서 `findUnique`로 레코드 부재를 확인하면
  `console.warn(... 처리 중 삭제됨 — 파이프라인 중단(사용자 취소))` 후 **return(재던지지 않음)**,
  조회 자체가 실패하면 `.catch(() => ({ id: recordingId }))`로 **"아직 존재한다"고 보수적 가정**해
  기존 실패 경로(FAILED + rethrow → 환불)를 탄다. 재던지지 않는 이유(환불 farming 차단)가 주석에 명시.
- **M5 공백은 여전히 열려 있다** — `jest --listTests` 실측 결과 `src/lib/whisper/` 하위 테스트는
  `alignSpeakers.test.ts` **하나뿐**이다. 이 19줄에 대한 테스트는 없다(REV-015 M5 그대로 유지).
- UI: `_lib/deleteConfirm.ts`의 `isRecordingInProgress`가 `UPLOADED`/`TRANSCRIBING`/`ANALYZING`을 묶어
  "진행 중인 전사·분석이 취소됩니다" 경고를 덧붙이는 것을 실독 확인. (L4 — 과금 미고지는 미해결 그대로)

### 4. IMP-007 · 보안 계약 실측 (Reviewer 인계 항목)

#### (a) `tsx` 직접 호출 — 지정된 8벡터 전부 실행

`npx tsx`로 `sanitizeNextPath` / `buildGoogleAuthHref`를 **직접 호출**하고, 반환값을 실제 base
(`https://voice.example.com`)에 `new URL()`로 resolve한 origin까지 받았다. 실출력:

```
label             input                             sanitize(1회)                verdict
traversal-1       "/..//evil.com"                   "/recordings/upload"        ✅ BLOCKED(DEFAULT)
traversal-2       "/..///evil.com"                  "/recordings/upload"        ✅ BLOCKED(DEFAULT)
traversal-3       "/a/../..//evil.com"              "/recordings/upload"        ✅ BLOCKED(DEFAULT)
traversal-4       "/../\evil.com"                   "/recordings/upload"        ✅ BLOCKED(DEFAULT)
pct-lower         "/%2e%2e//evil.com"               "/recordings/upload"        ✅ BLOCKED(DEFAULT)
pct-UPPER-slash   "/%2E%2E//evil.com"               "/recordings/upload"        ✅ BLOCKED(DEFAULT)   ← REV-015b 신규
sentinel-origin   "http://sentinel.local//evil.com" "/recordings/upload"        ✅ BLOCKED(DEFAULT)   ← REV-015b 신규
leading-space     " /..//evil.com"                  "/recordings/upload"        ✅ BLOCKED(DEFAULT)   ← REV-015b 신규
ok-deeplink       "/recordings/rec-1?x=1#t-3"       "/recordings/rec-1?x=1#t-3" ✅ preserved
ok-relative       "recordings/rec-1"                "/recordings/rec-1"         ✅ preserved
ok-korean         "/search?q=회의록"                 "/search?q=%ED%9A%8C..."     ✅ preserved
ok-korean-path    "/노트북/회의"                      "/%EB%85%B8%ED%8A%B8..."     ✅ preserved
ok-plain          "/recordings"                     "/recordings"               ✅ preserved

escapes = 0 (아래 (b) 단서 참조) / over-blocked = 0 / non-idempotent = 0
sanitizeNextPath(DEFAULT) === DEFAULT : true
```

`buildGoogleAuthHref`도 전 벡터에서 `/api/auth/google`(쿼리 없음)로 떨어지고, 정상 경로만
`?callbackUrl=...`이 실린다. **href를 base에 resolve한 origin은 15벡터 전부 동일 출처(cross-origin = 0).**

**과잉 차단 없음** — 쿼리·해시 동반 딥링크, 상대경로, 한글 쿼리, 한글 경로 전부 원형 보존.

#### (b) 단서 — 지정 벡터 `%2F%2E%2E%2F%2Fevil.com`(대문자, **미디코드 원문**)의 정확한 성질

배정서가 지정한 이 문자열을 **디코드하지 않은 리터럴 그대로** 넣으면 차단되지 않는다:

```
in  "%2F%2E%2E%2F%2Fevil.com"
 → sanitize "/%2F%2E%2E%2F%2Fevil.com"
 → new URL(그 값, base).origin = https://voice.example.com   ✅ SAME(동일 출처)
```

**이것은 결함이 아니다. 판정 근거 2가지:**

1. **traversal이 성립하지 않는다.** 퍼센트 인코딩된 `%2F`는 RFC 3986·WHATWG 모두 경로 **구분자가 아니라
   데이터**다. 따라서 단일 세그먼트로 남아 dot-segment 제거 대상이 아니고, 반환값은 `/`로 시작하는
   동일 출처 경로다 — 새 JSDoc 계약(`new URL(반환값, base).origin === base origin`)을 **위반하지 않는다.**
2. **실제 소비 경로로는 이 형태가 도달할 수 없다.** 두 소비 지점 모두 `searchParams.get()`을 쓰는데
   이 API는 퍼센트 디코딩을 수행한다. QA가 `URLSearchParams`로 재현:

```
query   callbackUrl=%2F%2E%2E%2F%2Fevil.com
 → get() "/..//evil.com"          ← 디코드된 값이 함수에 들어간다
 → sanitize "/recordings/upload"   ✅ BLOCKED
 → href  /api/auth/google          (evil.com 미탑재)
```

  코드 실독으로 확인: `login/page.tsx:61` `buildGoogleAuthHref(params.get('callbackUrl'))`,
  `api/auth/google/route.ts:24` `sanitizeNextPath(req.nextUrl.searchParams.get('callbackUrl'))`.
  **둘 다 디코드된 값을 넘기므로 (b)의 리터럴 형태는 진입로가 없다.**

3. 이 성질은 **REV-015b가 이미 등재한 L5(선두 `%2f` 디코드 강건성) 클래스와 동일**하다 — "한 번 더
   퍼센트 디코드하는 계층이 생기면" 활성화되는 잠재 항목. QA 실측으로 재현:

```
in "%2F%2E%2E%2F%2Fevil.com"  소비지점 그대로: SAME ✅ / 1회 추가 디코드 → "//..//evil.com" → CROSS
in "/%2fevil.com"             소비지점 그대로: SAME ✅ / 1회 추가 디코드 → "//evil.com"     → CROSS
in "/..%2F/evil.com"          소비지점 그대로: SAME ✅ / 1회 추가 디코드 → 동일 출처 유지 ✅
```

  **유용한 관찰**: REV-015b가 L5 권고로 제시한 가드 확장 `/^\/(%2f|%5c)/i`는 배정서가 지정한 이
  대문자 벡터(`/%2F%2E%2E...`)도 **선두가 `/%2F`라 그대로 함께 커버한다**(대소문자 무관 플래그).
  즉 L5 후속 수정 1줄이 이 클래스 전체를 닫는다. **배포 차단 사유는 아니다**(현재 도달 불가).

#### (c) ★ 라이브 OAuth 체인 실측 — 브라우저 없이 end-to-end 확인에 성공했다

REV-015 `high_risk_areas` 1번("QA는 실브라우저 시나리오로 최종 착지 origin을 반드시 확인할 것")은
브라우저가 필요해 보였으나, **OAuth `state`가 HS256 JWT(서명만·암호화 아님)**라 페이로드를 디코딩하면
**라이브 서버가 실제로 저장한 `nextPath`를 직접 읽을 수 있다.** 시크릿 불필요, 조회 전용.

`curl`로 `/api/auth/google?callbackUrl=<벡터>`를 호출해 Location의 `state`를 base64url 디코딩한 실출력:

| 입력 `callbackUrl` | 라이브 서버가 저장한 `nextPath` | 판정 |
|-------------------|------------------------------|------|
| (없음) | `/recordings/upload` | ✅ 기본값 |
| `%2Frecordings%2Frec-1%3Fx%3D1%23t-3` | **`/recordings/rec-1?x=1#t-3`** | ✅ 쿼리·해시까지 딥링크 보존 |
| `%2F%2E%2E%2F%2Fevil.com` | `/recordings/upload` | ✅ 차단 |
| `%2F..%2F%2Fevil.com` | `/recordings/upload` | ✅ 차단 |
| `%2F%2E%2E%2F%2F%2Fevil.com` | `/recordings/upload` | ✅ 차단 |
| `http%3A%2F%2Fsentinel.local%2F%2Fevil.com` | `/recordings/upload` | ✅ 차단 |
| `%20%2F%2E%2E%2F%2Fevil.com` | `/recordings/upload` | ✅ 차단 |
| `%2Fa%2F..%2F..%2F%2Fevil.com` | `/recordings/upload` | ✅ 차단 |
| `%2F%252e%252e%2F%2Fevil.com` | `/recordings/upload` | ✅ 차단 |

**의미 3가지:**
1. 공격 벡터 7종 전부 라이브에서 `nextPath`에 `//evil.com`이 **한 건도 저장되지 않았다** — 오픈 리다이렉트
   end-to-end 미성립을 코드 추론이 아니라 **라이브 실측**으로 확인.
2. 정상 딥링크는 **쿼리·해시까지 온전히 보존**됐다 — IMP-007의 기능 목적(딥링크 보존)이 서버측에서
   실제로 동작함을 라이브로 증명.
3. 이 결과는 **라이브가 H1 수정 이전 빌드인데도** 성립한다(6항 참조) — 소비 지점 이중 sanitize
   (defense in depth)가 실제로 방어선 역할을 하고 있다는 REV-015 §4-(c) 판정의 라이브 재확인이다.

### 5. IMP-003 / IMP-004 / IMP-006 · UI 로직

관련 RTL 스위트를 재실행(전부 통과)하고 테스트 이름·코드를 대조했다.

**IMP-003 시스템 템플릿 편집 차단 — 서버·UI 2계층 확인**
- 서버(최종 방어): `templates/[id]/route.ts` PATCH L53-54 → 403 `시스템 템플릿은 읽기 전용입니다`,
  DELETE L116-117 → 403 `시스템 템플릿은 삭제할 수 없습니다` — 실독 확인
- UI(선행 안내): `TemplateForm.client.tsx`가 `readOnly`로 입력 9곳 `disabled` + `handleSubmit` 진입부
  L106 `if (readOnly || !onSubmit) return`(이벤트 레벨 차단) + L273-274 amber 배너 사유 표시
- 테스트: `시스템 템플릿은 폼이 읽기 전용이고 수정·삭제 불가 사유를 표시한다`,
  `분석에 사용 중인 템플릿은 삭제 버튼이 막히고 건수 근거를 보여준다`,
  `삭제가 409로 거부되면 서버 사유를 그대로 보여준다(FK 제약 레이스)` — 8/8 통과
- FK 근거는 3-(b)에서 **라이브 DB로 `RESTRICT` 확인 완료**

**삭제 확인 다이얼로그 — 5개 삭제 지점 전부 존재. `grep`으로 전수 확인:**
```
recordings/[id]/RecordingDetail.client.tsx:108  window.confirm(buildDeleteConfirmMessage(...))
recordings/page.tsx:79                          window.confirm(buildDeleteConfirmMessage(...))
templates/[id]/TemplateDetail.client.tsx:110    confirm('이 템플릿을 삭제하시겠습니까? 되돌릴 수 없습니다.')
knowledge/[id]/KnowledgeDetail.client.tsx:153   confirm( ... )
ask/page.tsx:80                                 window.confirm('이 대화를 삭제하시겠습니까? ... 되돌릴 수 없습니다.')
```
전 지점이 "되돌릴 수 없습니다"를 명시 — task-015 공통 검증 요구 충족. 각 화면의 **취소 시 DELETE 미발생**
테스트도 존재·통과(TemplateDetail·KnowledgeDetail·ask 각 1건).

**IMP-004 지식소스** — 14/14 통과. 확인된 동작: 서버 사유 노출, 노트북 조회 실패해도 본문 수정 계속 가능,
제목/본문 공백 저장 클라이언트 선차단(2건), `truncated` 안내 분기, 삭제 파급 범위 고지 후 확인,
**삭제 실패 시 사유 표시 + 화면 유지**.

**IMP-006 실패 시 항목 유지 — 명시적으로 고정돼 있다.** 12/12 통과. 핵심 테스트:
`삭제가 거부되면 서버 사유를 보여주고 항목을 목록에 남긴다(낙관적 제거 금지)`,
`삭제는 확인 다이얼로그를 거쳐 DELETE를 보내고 목록에서 제거한다(재조회 없음)`,
`삭제 버튼은 카드 링크(anchor) 밖에 있다 — anchor 안 button 중첩 금지`,
`403이면 에러가 아니라 OWNER 전용 안내로 갈라진다`.

### 6. 라이브 스모크 — 결과와 **한계**, 그리고 발견 1건

pm2 `voicevault` online, uptime 6h, 포트 3008 LISTEN 확인(`pm2 list` / `ss -ltnp`). **재기동하지 않았다.**

**(a) 배정된 체크(신규 라우트가 404가 아닌 인증 리다이렉트인가) — 응답은 받았으나 이 체크는 판별력이 없다.**

```
/templates/tpl-does-not-exist   307 → /login?callbackUrl=%2Ftemplates%2Ftpl-does-not-exist
/knowledge/ks-does-not-exist    307 → /login?callbackUrl=%2Fknowledge%2Fks-does-not-exist
```

기대대로 404가 아닌 307 인증 리다이렉트다. **그러나 이것을 "라우트가 등록됐다"는 근거로 쓸 수 없다** —
대조군을 넣어 보니:

```
/definitely-not-a-route-qa-12345   307   ← 존재하지 않는 경로도 똑같이 307
/templates/x/y/z/deep              307
```

`src/middleware.ts:45`의 matcher가 `'/((?!api|_next/static|_next/image|favicon.ico).*)'`라 **API를 제외한
모든 경로**를 가로채고, Next.js가 페이지 존재 여부를 판정하기 **전에** 미인증 사용자를 `/login`으로
돌린다. 따라서 무세션 `curl`로는 등록된 라우트와 존재하지 않는 라우트를 **구분할 수 없다.**
→ **신규 페이지 라우트 등록 근거는 `npm run build` 라우트 목록(1항)이 유일하며, 그쪽에서는 확인됐다.**

**(b) API 인증 게이트 — 정상**
```
/api/recordings/rec-does-not-exist   401
/api/templates/tpl-x                 401
/api/knowledge-sources/ks-x          401
/api/ask/threads/t-x                 401
```
세션 없이 401. 응답 본문에 API 키·환경변수 노출 없음(`{"ok":false,"error":"unauthorized"}`).

**(c) ★ 발견 — 라이브 pm2 프로세스는 IMP-001 이전 빌드다(H1 이전 정도가 아니다)**

메서드별로 찔러 보니 `/api/recordings/[id]`만 이상했다:

| 메서드 | `/api/recordings/[id]` | 대조군 `/api/knowledge-sources/[id]` |
|--------|------------------------|-------------------------------------|
| GET | 401 | 401 |
| **DELETE** | **405** | **401** |
| PATCH | 405 | 401 |

`405 Method Not Allowed`는 "라우트 모듈은 로드됐는데 그 메서드 export가 없다"는 뜻이다. 현재 소스의
`api/recordings/[id]/route.ts`에는 `DELETE`가 분명히 있고(3-(a)에서 실독), 무세션이면 401이어야 한다.
**즉 지금 떠 있는 프로세스에는 IMP-001의 DELETE 핸들러 자체가 없다.**

- pm2 uptime 6h(≈09:1x 기동) vs Leader 복구 기록상 IMP 구현은 12:20 이전 — 시각적으로도 정합한다.
- 배정서의 주의사항("H1 수정 이전 빌드일 수 있다")은 **맞았고, 범위는 더 넓다** — task-015의 API 변경
  전체가 라이브에 반영돼 있지 않다.
- **따라서 이번 라운드의 라이브 HTTP 결과는 "task-015 코드의 검증"이 아니라 "기존 배포본의 상태 관찰"로만
  읽어야 한다.** 유일한 예외가 4-(c)의 OAuth 체인인데, 그쪽은 **구 빌드에서도 방어가 성립함을 보인 것**이라
  결론이 오히려 강화된다(H1 수정본은 1회차에서 차단하므로 더 안전).
- **pm2 재기동은 Leader 담당**이라 QA는 손대지 않았다. 배포 시 반영 필요 항목으로 보고한다.

**(d) 부수 사항**: 1항의 `npm run build` 2회는 라이브 프로세스가 참조하는 `.next`(→ `~/.node-local/voicevault/.next`)를
재생성한다. 배정된 회귀 범위라 수행했고, 실행 후 위 (a)(b)(c) 응답이 전부 정상이며
`pm2 logs voicevault --err`가 **비어 있음**을 확인했다(신규 오류 0건).

### 7. 실행 불가 항목 (정직 기록)

| # | 항목 | 사유 |
|---|------|------|
| 1 | **뮤테이션 검증**(가드 1줄 복원 → 20 test FAIL 재현) | QA 역할 계약 Forbidden "프로덕션 코드 직접 수정". Developer(H1 ⑥)·Reviewer(REV-015b 6항)가 각각 독립 수행해 재현 확인했고, QA는 그 결과를 채택한다. |
| 2 | **로그인 화면 anchor href의 실제 값 확인** | `/login`은 정적 프리렌더 + `useSearchParams`가 Suspense 안에서 클라이언트 실행이라, `curl`이 받는 HTML은 **항상 fallback `href="/api/auth/google"`**이다. 정상 딥링크(`?callbackUrl=%2Frecordings%2Frec-1`)에서도 동일하게 나와 **악성/정상 구분이 불가능**하다. 실측 확인함. → **브라우저(JS 실행) 필요, [[task-014-live-browser-e2e]] 대상.** 코드 레벨 대체 검증은 4-(a)(`buildGoogleAuthHref` 직접 호출 15벡터) + `login/__tests__/page.test.tsx` 25건으로 수행. |
| 3 | **OAuth 콜백 최종 착지 origin** | 실제 Google 인가 왕복이 필요(외부 계정 로그인). 대신 4-(c)에서 **콜백 직전 단계인 `state` 저장값**을 라이브에서 직접 읽어 확인했다. |
| 4 | **삭제 시나리오 라이브 실행**(녹음/템플릿/지식소스 실삭제) | 라이브는 실제 운영 데이터이고, 6-(c)대로 라이브 빌드에 DELETE 핸들러 자체가 없다. 배정서의 비파괴 지시에 따라 **DB 쓰기 0건**. 코드+jest로 대체. |
| 5 | **M3 — Qdrant point 실소멸 / vault 유령 노트** | mock으로 검증 불가. task-008부터 이월된 항목이며 REV-015b도 배포 전 별도 게이트로 지정. → task-014 유지. |
| 6 | **M5 — pipeline 취소 분기 테스트** | 미해결 확인만 했다(3-(c)). 테스트 작성은 이 라운드 배정 범위 밖. |

**프로덕션 코드 무수정 증명** (종료 시점 `md5sum`, 15:26:56 KST):
```
8b0bf39f3b814c539841fc278abafa5c  src/lib/auth/oauth/next-path.ts     ← Developer·REV-015b 보고값과 동일
15a806ff522a65e168f1df5747c4ff96  src/app/api/recordings/[id]/route.ts
be268db63414d2e4d47967d8b7e0fb3e  src/lib/vault/noteBuilder.ts        ← REV-015 보고값과 동일
cfbb4d4d7057c952b726cd18bbb44d86  src/lib/whisper/pipeline.ts
```
`git status --porcelain src/` 항목이 검증 시작 시점과 동일(추가·삭제 0). QA 임시 스크립트는 전부
스크래치패드에 뒀고, 모듈 해석 때문에 node-local 미러에 잠시 복사한 1건은 실행 직후 삭제·부재 확인했다.

### 8. 판정 — ✅ **PASS (Critical 0 / High 0)**

**검증 통과**
- 전체 회귀 4/4 보고값 일치 (62 suites / 736 passed + 1 skipped, tsc·eslint·build 전부 exit 0)
- IMP-001/003/004/006/007 **5건 전부 대응 테스트 존재·통과**, 테스트 공백 없음
- IMP-001 소유권 이중 스코프 확인, **연쇄 정리 근거를 라이브 DB로 최초 실증**(2회 감사에서 미검증이던 항목 해소)
- IMP-007 지정 8벡터 전원 차단 + 정상 경로 5종 과잉 차단 0 + **라이브 OAuth 체인 실측으로 공격 7종 전부 DEFAULT 착지 확인**
- IMP-003 시스템 템플릿 서버 403 + UI 2단 차단, 삭제 확인 다이얼로그 5지점 전수, IMP-006 실패 시 항목 유지 고정

**신규 결함: 0건.** 발견된 것은 전부 (i) 이미 등재된 이월 항목이거나 (ii) 문서 부정확이거나 (iii) 배포 운영 사항이다.
→ **Reviewer 재순환 불필요.** (수정이 필요한 결함을 찾았다면 Developer 수정 → **Reviewer부터 전체 재순환**이
원칙이나, 이번에는 해당 사항이 없다.)

**Leader에게 보고하는 항목 4건 (전부 결함 아님)**

1. **[운영·배포] 라이브 pm2 프로세스가 task-015 API 변경 이전 빌드다** — `DELETE /api/recordings/[id]`가
   라이브에서 405. 배포 시 **pm2 재기동 필요**(QA 권한 밖이라 미수행). 6-(c).
2. **[문서] 사후 재구성의 파일별 테스트 수 2건 부정확** — `route.test.ts` 13→**12**,
   `TemplateDetail.test.tsx` 7→**8**. 합계는 정확. 2항.
3. **[보안·후속] REV-015b L5 권고 1줄이 배정서 지정 벡터까지 함께 닫는다** — `/^\/(%2f|%5c)/i` 가드 확장이
   대문자 `%2F%2E%2E` 리터럴 클래스도 커버(선두가 `/%2F`). 현재 도달 불가라 배포 차단 사유 아님. 4-(b).
4. **[검증수단] `/login` anchor href는 원리상 `curl`로 확인 불가** — 정적 프리렌더 + Suspense 구조 때문에
   정상/악성 모두 fallback으로 보인다. task-014 브라우저 시나리오에서 **반드시 devtools로 직접 확인**할 것. 7항-2.

**이월 유지(REV-015b `carriedForward` 그대로, QA가 축소·해제하지 않음)**:
M2·M3·M4·M5 / L1·L2·L3·L4·L5. 이 중 **M3는 배포 전 별도 게이트**(REV-015b 9항)이며 QA도 해소하지 못했다 —
[[task-014-live-browser-e2e]]의 live 확인이 여전히 필요하다. **M5**(pipeline 취소 분기 테스트 전무)는
`jest --listTests`로 미해결을 재확인했다.

```json
{ "taskId": "task-015", "status": "DONE", "deliverables": ["agent-vault/10-Flow/tasks/task-015-crud-completeness.md#QA 검증 결과 (task-015)"], "blockers": [], "risk_level": "LOW" }
```

---

### REV-015-R2 (H1 수정 재검증)

> Reviewer(Sonnet), 2026-08-27. 범위: REV-015 [HIGH] 1건(오픈 리다이렉트 가드 우회) 수정의 **독립 재검증**.
> Leader/Developer 보고 수치는 참고만 하고 전부 재실행했다. 프로덕션 코드는 한 줄도 편집하지 않았다
> (뮤테이션은 node-local 실행 미러에서만 수행 — 5항).
>
> ⚠️ **선행 섹션 고지**: 이 task 파일에는 이미 `REV-015b — H1 수정 재검증`(PASS)이 존재한다. 본 R2는
> 그 존재를 **결론에 반영하지 않고** 완전히 독립된 방법(다른 벡터 문법·다른 PRNG 계열·다른 계측 축)으로
> 재수행한 2차 감사이며, 결과적으로 REV-015b의 결론을 **재현·확증**했다. Leader는 R2와 REV-015b가
> 동일 대상에 대한 중복 감사임을 인지할 것(4-b·8항).

#### 0. 결론 — **PASS**. QA 실행검증으로 넘어갈 준비가 됐다.

Critical 0 / **High 0**(REV-015의 H1 → 해소) / Medium 4 이월 / Low 5 이월. 판정 기준(PASS = Critical 0 + High ≤1)을
충족한다. 원 판정이 CONDITIONAL_PASS였던 **유일한 사유**(REV-015 §7 "배포 전 필수 조건 1건 = H1 권고 ①②③")가
소멸했으므로 **CONDITIONAL_PASS → PASS 갱신에 동의**한다. → **QA 실행검증 착수 가능**(7항에 QA 인계 사항).

#### 1. 근본 원인 차단 여부 — **차단됐다. 새 우회를 찾지 못했다.**

가드가 `parsed.pathname`(중간 변수)이 아니라 **정규화가 끝난 반환값 `safePath`**에 걸려 있다(`next-path.ts:68`).
이 위치 선택이 핵심이다 — 입력 표현(인코딩·백슬래시·대소문자·유니코드·진입 스킴)이 아무리 달라도 WHATWG 파서가
전부 하나의 정규형으로 수렴시킨 **뒤에** 검사하므로, 블랙리스트가 아니라 **불변식 검사**가 된다. 따라서 "이번 벡터
4종"이 아니라 "반환값이 `//`로 시작하는 클래스 전체"가 막힌다.

**독립 벡터 166종 x base 6종** — 지시받은 클래스를 전부 직접 설계해 실행했다(escape = `new URL(반환값, base).origin`이
base origin과 불일치):

| 클래스 | 대표 벡터 | 결과 |
|--------|-----------|------|
| 다중 슬래시 | `/..///`, `/..////`, `////evil.com`, `/../..////evil.com`, `/.//evil.com` | 전부 DEFAULT |
| 백슬래시 변형 | `/..\evil.com`(→`/evil.com` 동일출처), `/..\\evil.com`, `\\evil.com`, `\/evil.com`, `/\/evil.com`, `/a\..\..\\evil.com`, `/.\./\/evil.com` | escape 0 |
| 퍼센트 인코딩 | `%2e%2e` / `%2E%2E` / `%2e%2E`(대소혼합) / `%2f` / `%5c` / `%00` / `%09` / `%0a` / `%20` | escape 0 |
| 이중 인코딩 | `/%252E%252E%252F%252Fevil.com`, `/..%252f%252fevil.com`, `/%252f%252fevil.com` | 전부 동일출처 경로로 통과(정상) |
| 유니코드 | U+FF0F U+FF0E U+2215 U+2044 U+2024 U+3002 U+0085 U+00A0 U+FEFF U+2028 U+200B U+200E, 키릴 `е`, punycode, lone surrogate(U+D800/U+DC00) | 전부 `%XX` 인코딩되어 동일출처 / throw 0 |
| 제어문자 | CR·LF·CRLF·TAB·NUL·DEL (선두·중간·꼬리) | 정규식에서 reject → DEFAULT |
| `@` / userinfo | `/..//user@evil.com`, `/..//user:pw@evil.com`, `//sentinel.local@evil.com`, `//evil.com@sentinel.local`, `/..//sentinel.local@evil.com` | 전부 DEFAULT 또는 동일출처 |
| 대소문자·공백 | `/..//EVIL.COM`, `/..//EvIl.CoM`, `" /..//evil.com"`(선행공백), `"  //evil.com"`, 꼬리 공백·탭 | 전부 DEFAULT |
| `?`·`#` 조합 | `/..//evil.com?a=1#f`, `/?//evil.com`, `/#//evil.com`, `/a?b#//evil.com`, `?//evil.com`, `#//evil.com`, `/..?//evil.com`, `/..;//evil.com` | escape 0 |
| 스킴 진입 | `http:evil.com`, `http:..//evil.com`, `http:/\evil.com`, `http://sentinel.local//evil.com`, `http://sentinel.local/..//evil.com`, `//sentinel.local/..//evil.com`, `HTTP://sentinel.local/..//evil.com` | 전부 DEFAULT 또는 동일출처 |

```
=== REV-015-R2 고정 벡터 146종 x base 6종 ===
sanitizeThrow=0  hrefThrow=0
escape / 비멱등 / 체인이탈 / href출처이탈 = 0건
반환값 불변식(/로 시작 + //로 시작 안 함 또는 DEFAULT) 위반: 0건
--- 보충 리터럴 20종(코드포인트 조립으로 이스케이프 착오 배제) ---
결함 0건 / 20종
```

base 6종에는 **비루트 base**(`https://voice.example.com/some/deep/page?q=1#h`), **포트 포함 base**,
**punycode 호스트 base**를 포함했다 — 상대 resolve 규칙 차이로 뚫리는 경우를 배제하기 위함.

**독립 fuzz 400,000건** — 기존 검증(mulberry32 문자 알파벳 / xorshift128 토큰)과 **다른 계열**로 재작성했다:
splitmix32 PRNG + **문법 기반 생성**(`[선두 22종][traversal 13종 x 구분자 18종]{0,3}[구분자][호스트 12종][꼬리 11종]`).
단순 랜덤 문자열이 아니라 **실제 공격 형태에 편향된** 조합을 만들어 우회 밀도를 높였다.

```
REV-015-R2 fuzz N=400000 PRNG=splitmix32 grammar(LEAD22/TRAV13/SEP18/HOST12/TAIL11) bases=4
  escapes=0  non-idempotent=0  not-absolute=0  sanitizeThrow=0  hrefThrow=0  chainEscape=0
  DEFAULT fixed point: true
```

`chainEscape`는 **실제 진입 체인을 재현한 축**이다(신규): `buildGoogleAuthHref(raw)` → 그 href를 URL로 파싱 →
`searchParams.get('callbackUrl')`(= 서버가 `req.nextUrl.searchParams.get`으로 받는 값과 동일) → `sanitizeNextPath` 재적용
→ `new URL(결과, base)` 출처 검사. 40만건 전부 동일 출처.

→ **새 우회 0건.** 지시받은 모든 클래스에서 뚫리는 입력을 찾지 못했다.

**부수 확인(원 감사 (c)항의 독립 입증)**: 뮤테이션 상태(가드 제거)에서 내 166 벡터 중 44종이 escape하는데도
`chainEscape`는 **0**이었다. 즉 "수정 전에도 end-to-end 오픈 리다이렉트가 없었던 이유는 소비 지점의 중복 sanitize
(비멱등성)였다"는 REV-015의 판단이 내 독립 계측으로도 그대로 재현됐다. 동시에 이는 **왜 그 방어가 위험했는지**의
증거이기도 하다 — 한 겹만 빠지면 44종이 즉시 살아난다.

#### 2. "멱등" 주장이 이제 진짜인지 — **주석 정정됨 + 테스트로 고정됨. 둘 다 확인.**

- **거짓 주석 제거 확인**: `git diff`상 `buildGoogleAuthHref` 주석의 "(멱등이라 이중 적용해도 결과가 달라지지 않는다)"가
  삭제되고, 그 자리에 **"중복 sanitize를 걷어내지 말 것"** 경고(`next-path.ts:92-95`)로 대체됐다. 소스 전문 grep 결과
  "멱등을 안전 근거로 드는" 서술은 **한 곳도 남아 있지 않다**.
- **안전 근거의 재정의**: `sanitizeNextPath` JSDoc(L28-47)이 계약을 "**단 1회 적용만으로** 동일 출처 절대경로"로
  명시하고, 멱등성은 L45에서 **"부수 성질"**로만 기록한다. 이 분리는 논리적으로 옳다 — 멱등성은 안전성의 필요조건도
  충분조건도 아니다(항상 `//evil.com`을 반환하는 함수는 완벽히 멱등이면서 완전히 위험하다).
- **테스트로 고정됨 — 주석만 고친 것이 아니다.** `__tests__/next-path.test.ts`의 신규 describe
  "보안 계약(불변식 기반, 무작위 입력)"이 **시드 고정 PRNG 5,000건**에 대해 세 불변식을 검사한다:
  - 계약1: 반환값은 항상 `/` 시작 + `//` 시작 아님
  - 계약2: **1회 적용만으로** base 3종에서 동일 출처 유지
  - 계약3: **`f(f(x)) === f(x)`** ← 지시하신 "임의 입력에 대한 멱등성 고정"이 실제로 존재한다
  - 추가: H1 4종이 **1회차에** 차단됨을 명시 고정(2회차에 기대지 않음)
  열거식 test.each와 별개로 불변식 테스트를 둔 것이 핵심이다 — H1이 "아무도 떠올리지 못한 클래스"에서 났으므로
  열거만으로는 다음 클래스를 못 잡는다. 내 독립 fuzz 40만건에서 `non-idempotent=0`으로 실제 성립도 확인했다.

#### 3. 정상 경로 회귀 — **없음.**

```
/recordings                 -> /recordings
/recordings/rec-1?x=1#t-3   -> /recordings/rec-1?x=1#t-3      (쿼리·해시 보존)
recordings/rec-1            -> /recordings/rec-1              (상대경로 정규화 유지)
/search?q=회의록            -> /search?q=%ED%9A%8C%EC%9D%98%EB%A1%9D  (한글 인코딩 보존)
/search?q=a%2Fb · a+b · /a b/c -> /a%20b/c · /a/./b -> /a/b · /notes/%F0%9F%98%80 · /files/note.v1.md
/templates/new?from=abc · /notebooks/ckabc123 · /knowledge/src_1-2 · /recordings#top · / · /a//b
```
18종 전수 원형 보존. `//`로 시작하는 값은 Next.js 라우트가 될 수 없으므로 가드가 정상 경로를 잠식할 여지가
**구조적으로** 없고, middleware도 `callbackUrl`에 `pathname`만 싣는다(`middleware.ts:37`) — 과잉 차단 불가.
전체 스위트 62 suites 전부 통과로도 확인(6항).

**신규 테스트 21건의 내역이 코드와 일치함**을 실독으로 확인: `next-path.test.ts` 차단 test.each 21항목 중 traversal
8항목 신규(+8), `buildGoogleAuthHref` 차단 test.each 10항목 중 4항목 신규(+4), 계약 describe 5 test(+5),
`login/__tests__/page.test.tsx` MALICIOUS traversal 4종(+4) = **+21**. 다만 두 테스트 파일 모두 git 미추적(`??`)이라
"715 → 736" 증분 자체를 git으로 독립 재구성할 수는 없다 — **절대값 736 passed + 1 skipped는 직접 확인**했고,
증분 21은 코드 구조와 일관됨을 확인한 수준이다(과대 주장하지 않는다).

#### 4. 방어 심층화(defense in depth) 유지 — **한 겹도 제거되지 않았다.**

**(a) 소비 지점 5중 sanitize 전부 잔존** — 코드 실독 + git으로 이중 확인:
`api/auth/google/route.ts:24` → `state.ts:51`(createOAuthState) → `state.ts:94`(verifyOAuthState) →
`pending.ts:62`(signPendingSignup) → `pending.ts:110`(verifyPendingSignup).
`git status --porcelain src/`에 **`src/app/api/auth/` 하위 변경 0건**, `src/lib/auth/oauth/` 하위 프로덕션 변경은
`next-path.ts` **단 1개**(state.ts·pending.ts·config.ts·providers.ts·users.ts·`src/middleware.ts` 전부 무변경).
`git diff --stat next-path.ts` = 72 insertions / 9 deletions인데 **로직 변경은 가드 1줄뿐**이고 나머지는 전부 주석
(diff 실독 확인).

**(b) 소비 지점 2곳의 실동작 재확인** — "이제 안전하니 한 겹 빼도 된다"는 변경이 없는지 diff로 직접 봤다:
- OAuth 콜백 `internalUrl(req, stateCheck.nextPath)`(callback/route.ts:33,79,96) — **이번 라운드 무변경**.
  base는 `getCallbackBase()`가 null이면 진입 전에 `not_configured`로 차단되므로 폴백(`req.nextUrl.origin`)은 성공
  경로에서 도달하지 않는다.
- 가입 완료 `window.location.replace(data.next …)`(invite/page.tsx:78) — **코드 라인 자체는 무변경, 주석만 추가**.
  추가된 주석의 사실 주장("`data.next`는 `verifyPendingSignup`이 다시 `sanitizeNextPath`를 거친 값")을 체인 실독으로
  검증: `api/auth/complete/route.ts:85`가 `pending.nextPath`를 반환하고, 그 값은 `pending.ts:110`에서 sanitize된다 —
  **주장은 참이다**(H1 때와 달리 이 주석은 사실과 일치).
- 로그인 페이지 `buildGoogleAuthHref(params.get('callbackUrl'))`(login/page.tsx:61) — 검증을 **추가**한 변경이지
  제거가 아니다. anchor target은 `/api/auth/google` 고정.

**(c) 동일 결함 패턴이 코드베이스 다른 곳에 남아 있는지 — 전수 grep으로 확인.**
`new URL(` 사용처 7곳, `startsWith('/')` 가드 전수, `.origin` 비교 전수를 훑었다. 오픈 리다이렉트 성격의 origin
가드는 `next-path.ts` **하나뿐**이며, 나머지는 상수 경로(`middleware.ts:36` `new URL('/login', …)`), Google authUrl,
표시용 hostname 추출(`SourceTypeBadge`)로 사용자 입력이 출처를 결정하지 않는다. **같은 결함 idiom의 잔존 없음.**

#### 5. 신규 회귀 테스트의 실효성 — **뮤테이션으로 실증. 원복 후 바이트 동일.**

Reviewer는 프로덕션 코드를 수정할 수 없으므로, 뮤테이션은 **node-local 실행 미러**(`~/.node-local/voicevault/` —
`sync-local.sh`가 매번 재생성하는 산출물)에서만 수행하고 NFS 원본은 읽기만 했다.

가드를 결함 당시 형태(`if (!safePath.startsWith('/'))`)로 되돌린 상태:

| 계측 | 뮤테이션 시 | 원복 후 |
|------|-------------|---------|
| `jest next-path login` | **2 suites FAIL / 20 tests FAIL**(53 passed) | **2 suites PASS / 73 tests PASS** |
| R2 고정 벡터 146종 | escape·비멱등 **44종** 검출 | 0 |
| R2 fuzz 400k | escapes **32,769** / 비멱등 32,769 / not-absolute 32,769 | 0 / 0 / 0 |

→ developer·REV-015b가 보고한 **"가드 복원 시 20 tests FAIL"이 정확히 재현**됐다. 신규 테스트는 장식이 아니라
실제로 이 결함을 잡는다.

**원복 무결성**(요구하신 diff/해시 확인):

| 시점 | NFS 원본 md5 |
|------|--------------|
| 뮤테이션 전 | `8b0bf39f3b814c539841fc278abafa5c` |
| 뮤테이션 중 | `8b0bf39f3b814c539841fc278abafa5c` (미러만 변경) |
| 원복 후 | `8b0bf39f3b814c539841fc278abafa5c` |

미러 백업본 대비 `diff -q` = IDENTICAL, `diff NFS 미러` = IDENTICAL. developer가 보고한 md5와도 일치.
**프로덕션 코드는 이 재검증 과정에서 한 번도 바뀌지 않았다.**

#### 6. 독립 재실행 (전부 NFS 프로젝트 루트에서 직접 실행)

| 명령 | Leader 실측 | **R2 실측** | 일치 |
|------|-------------|-------------|------|
| `npx tsc --noEmit` | 0 errors | exit 0 | ✅ |
| `npx eslint .` | 0 | exit 0, 출력 없음 | ✅ |
| `npm test` | 62 suites / 736 passed + 1 skip | **62 passed, 62 total / 736 passed, 1 skipped, 737 total**, exit 0 | ✅ |
| `npm run build` | 성공 | exit 0, `/login`·`/invite`·`/templates/[id]`·`/knowledge/[id]`·`/api/auth/*` 라우트 등록 정상 | ✅ |

Leader가 제시한 `sanitizeNextPath` 실측표(5종)도 그대로 재현됐다(1항 벡터표에 포함).
DB 미접촉·pm2 무재기동 — 파괴적 검증 없음.

#### 7. 이슈 리포트 (REV-015-R2)

```json
{
  "reviewId": "REV-015-R2",
  "status": "PASS",
  "scope": "REV-015 H1(오픈 리다이렉트 가드 우회) 수정 단독 재검증 — 독립 2차",
  "resolved": [
    {
      "issue": "sanitizeNextPath가 경로 traversal 입력을 프로토콜 상대 URL로 정규화해 반환 + 거짓 '멱등' 안전 근거 주석",
      "originalSeverity": "HIGH",
      "verdict": "RESOLVED",
      "verification": "독립 벡터 166종 x base 6종(비루트·포트·punycode base 포함) escape 0 / 비멱등 0 / throw 0 / 체인이탈 0. 독립 fuzz 400,000건(splitmix32 + 문법 기반 생성, 기존 두 검증과 다른 계열) escape 0 / 비멱등 0 / not-absolute 0 / chainEscape 0. 지시받은 전 클래스(다중슬래시·백슬래시·퍼센트/이중 인코딩·유니코드·제어문자·@·대소문자·공백·?#조합·스킴진입) 우회 0건. 주석: 거짓 '멱등' 근거 삭제 + '중복 sanitize 제거 금지' 경고로 대체 확인, 안전 근거가 단일 적용 불변식으로 재정의됨. 멱등성은 계약3 property 테스트(시드 고정 5,000건 f(f(x))===f(x))로 고정됨 — 주석만 고친 것이 아님. 뮤테이션(가드 1줄 복원) 시 20 tests FAIL + 내 fuzz escape 32,769 검출, 원복 후 NFS 원본 md5 8b0bf39f3b814c539841fc278abafa5c 바이트 동일. 소비 지점 5중 sanitize 전부 잔존(git: src/app/api/auth/ 변경 0건, state.ts·pending.ts·middleware.ts 무변경). 동일 결함 idiom의 코드베이스 내 잔존 없음(new URL/startsWith/origin 전수 grep)."
    }
  ],
  "newIssues": [],
  "observations": [
    {
      "note": "REV-015b(선행 재검증)의 L5(선두 %2f 디코드 강건성)를 독립 재현했고, 클래스가 %5c(백슬래시)까지 포함됨을 확인했다(fuzz 40만 중 '1회 추가 퍼센트디코드 후 이탈' 5,503건). 현재 도달 불가는 동일 판정 — 소비 지점(internalUrl의 new URL, window.location.replace) 어느 쪽도 경로를 퍼센트 디코드하지 않으며, 새 JSDoc 계약도 디코드 후 재해석을 주장하지 않으므로 주석은 거짓이 아니다. REV-015b의 권고 정규식 /^\\/(%2f|%5c)/i 가 이 확장 클래스까지 이미 덮는다. 배포 차단 사유 아님, 신규 이슈로 올리지 않는다.",
      "severity": "LOW(이월 L5에 병합)"
    },
    {
      "note": "H1 무관·이번 라운드 무변경 파일. share/route.ts:41 getAppBaseUrl이 OAUTH_CALLBACK_BASE 미설정 시 req.nextUrl.origin으로 폴백한다 — 공유 링크 절대 URL이 Host 헤더에 의존하게 되는 경로. 운영에서는 해당 env가 설정돼 있어 도달하지 않으며 callback/route.ts의 동일 폴백은 성공 경로에서 도달 불가(base null이면 사전 차단). 후속 라운드 정리 후보로만 기록.",
      "severity": "LOW(신규 관찰, 판정 영향 없음)"
    }
  ],
  "carriedForward": {
    "medium": ["M2 getRecordingDir assertSafeIdSegment 미적용", "M3 삭제 후 vault/Qdrant 고아 복구 경로 부재", "M4 deleteChunkRange 무음 실패", "M5 pipeline 취소 분기 테스트 전무"],
    "low": ["L1 isAuthFlowPath가 pathname+search+hash 비교", "L2 소유권 조건 없는 delete/update 라우트들", "L3 템플릿 DELETE catch가 모든 예외를 409로", "L4 진행 중 녹음 삭제 확인 문구에 과금 미고지", "L5 선두 %2f·%5c 디코드 강건성"]
  },
  "summary": { "critical": 0, "high": 0, "medium": 4, "low": 5 },
  "high_risk_areas": [
    "QA 브라우저 시나리오(H1): /login?callbackUrl=/..//evil.com 접근 시 anchor href 자체가 쿼리 없는 /api/auth/google 이어야 한다(devtools로 href 직접 확인). /api/auth/google?callbackUrl=/..//evil.com 도 최종 착지 /recordings/upload.",
    "추가 QA 벡터: %2F%2E%2E%2F%2Fevil.com(대문자 %2E), http://sentinel.local//evil.com(sentinel origin 명시), 선행 공백 ' /..//evil.com', /..//user@evil.com, /..//EVIL.COM — 전부 /recordings/upload 착지.",
    "정상 딥링크 회귀: /recordings/rec-1?x=1#t-3 로 미인증 접근 → 로그인 후 쿼리·해시까지 그대로 복원되는지. (단 middleware.ts:37이 pathname만 싣는 기능적 미완이 있어 쿼리는 애초에 전달되지 않는다 — REV-015b 관찰, 이번 수정과 무관)",
    "M3(삭제 후 Qdrant 잔여 청크·vault 유령 노트)는 미해결 — live 확인 필요(task-014 이월).",
    "M5(TRANSCRIBING 중 삭제 시 pipeline 취소 분기) 테스트 공백 — 실브라우저 시나리오로 보완 필요."
  ]
}
```

#### 8. 최종 판정 — **PASS. QA 실행검증으로 넘어갈 준비가 됐다.**

1. **근본 원인이 막혔다** — 표면 벡터 4종이 아니라 "반환값이 `//`로 시작하는 클래스 전체"를 정규화 이후 시점에
   차단한다. 완전히 다른 각도로 166 벡터 + 40만 fuzz를 던졌는데 새 우회가 나오지 않았다.
2. **거짓 주석이 제거되고 그 자리에 검증 가능한 계약이 들어갔으며, 멱등성이 property 테스트로 고정됐다** —
   "주석만 고치고 테스트가 없어 같은 함정이 재발"하는 시나리오가 차단됐다.
3. **방어 심층화가 한 겹도 제거되지 않았다** — 오히려 "제거 금지"가 코드 주석에 명문화됐다. 안전성이 더 이상
   중복 호출에 의존하지 않으므로, 원 감사가 경계했던 "다음 사람이 한 겹 빼는" 시나리오가 구조적으로 무해화됐다.
4. **테스트가 실제로 결함을 잡는다** — 뮤테이션 20 FAIL 재현, 원복 후 프로덕션 코드 바이트 동일.
5. **정상 경로 회귀 없음**, tsc/eslint/jest/build 4종 전부 Leader 실측치와 일치.

**QA 인계**: Critical·High 0이므로 **QA 실행검증 착수 가능**. 위 `high_risk_areas` 5항목을 그대로 전달한다.

**판정과 별개의 운영 조건(변동 없음)**: 배포 게이트는 여전히 열리지 않는다. R2/REV-015b가 해제하는 것은
"H1 = 배포 전 필수 조건 1건"뿐이며, **M3**(삭제된 녹음의 전사 청크가 Qdrant에 잔존 → Ask Q&A가 계속 인용)는
데이터 프라이버시 사안이고 mock으로 검증 불가하므로 [[task-014-live-browser-e2e]]의 live 확인이 배포 전 별도
게이트로 남는다. 후속 권장 순서: M4 → M3 → M5 → M2 → L1~L5 일괄.

**중복 감사 고지(Leader 조치 요망)**: 본 R2는 이미 존재하던 `REV-015b`와 **같은 대상·같은 결론**이다. 두 감사가
독립적으로 PASS에 도달했다는 점은 신뢰도를 높이지만, 동일 작업이 두 번 발주된 것이므로 이후 라운드에서는
task 파일의 기존 섹션을 먼저 확인하고 배정할 것을 권고한다.

---

## Developer 진행 기록 — IMP-005 (태그 부착·관리 UI)

작성자: developer(IMP-005 전담, 2026-08-27 오후 라운드). IMP-002/002b 담당 developer와 **병렬** 진행이라
`src/lib/whisper/`·`src/lib/vault/`·`src/lib/ai/kbSync.ts`·`api/recordings/[id]/context/`·`prisma/schema.prisma`는
읽기만 하고 수정하지 않았다(스키마는 Cascade 확인 목적의 read-only 조회).

### 1. 착수 전 실측한 API 계약 (구현은 이 계약에 맞춤, 라우트는 한 줄도 바꾸지 않음)

| 라우트 | 메서드 | 요청 | 응답 | 소유권 검증 |
|---|---|---|---|---|
| `/api/tags` | GET | — | `{ok, tags[]}` | `where: { userId }` |
| `/api/tags` | POST | `{name, namespace?}` | 201 `{ok, tag}` / **중복이면 200 + 기존 tag** | `userId` 고정 생성 |
| `/api/tags/[id]` | PATCH | `{name?, namespace?}` | `{ok, tag}` / 409 중복 | `findUnique` → `userId` 불일치 404 |
| `/api/tags/[id]` | DELETE | — | `{ok}` | 동일 |
| `/api/tags/suggest` | **POST**(GET 아님) | `{recordingId}` | `{ok, suggestions[]}` | recording.userId 불일치 404 |
| `/api/recordings/[id]/tags` | GET | — | `{ok, tags[]}` | recording 소유 확인 |
| `/api/recordings/[id]/tags` | POST | `{tagIds?, newTagNames?}` | `{ok, tags[]}`(부착 후 전체) | recording 소유 + **본인 tagId만 필터** |
| `/api/recordings/[id]/tags/[tagId]` | DELETE | — | `{ok}` | recording 소유 확인 후 `deleteMany` |

- **신규/변경 API 경로가 없다.** 이번 항목은 순수 UI + 기존 GET 응답에 필드 1개 추가뿐이라
  task-007식 테넌트 경계 신규 노출면이 생기지 않는다(추가한 `_count`도 이미 `userId` 스코프된
  같은 쿼리 안에서 계산된다).
- `suggest`가 POST인 점을 실제 라우트에서 확인하고 그대로 POST로 호출한다(추측 금지).

### 2. ★ 불변식 — `tags/suggest`는 Tag를 만들지 않는다 를 어떻게 지켰나

원 성질(task-004 전수 grep 증명): `/api/tags/suggest`는 `matchKeywords`로 **기존 태그 후보만** 반환하고
`prisma.tag.create`를 호출하지 않는다. `src/lib/tags/autoTag.ts`도 결정적 매칭(exact→alias→fuzzy
Jaccard≥0.75+uniqueness→none)만 하고 미매칭은 `tagId: null`로 끝난다.

UI가 이 성질을 우회할 수 있는 유일한 방법은 "추천 응답을 받아 자동으로 부착/생성"하는 것이므로,
`TagPanel`에는 **그 경로 자체를 만들지 않았다**:

1. `loadSuggestions()`는 `POST /api/tags/suggest` 응답을 state에 넣고 화면에 그리는 것 외에 아무 일도 하지 않는다
   — 이 함수 안에 부착 호출이 없다.
2. 생성·부착은 `attach()` **한 함수**에서만 일어나고, 그 호출자는 전부 사용자 클릭 핸들러다
   (`handleAdd` = 입력 후 "부착", `applySuggestions` = 후보 선택 후 "선택한 태그 부착").
3. `defaultSelected`(exact/alias)는 **체크박스를 미리 켜 둘 뿐** 제출을 대신하지 않는다 —
   analyst 산출물1의 "confidence 게이트 → 행동 매핑"을 그대로 UI 기본값으로만 옮겼다.
4. 신규 후보(`tagId: null`)는 `newTagNames`로 `POST /api/recordings/[id]/tags`에 보낸다 —
   **명시적 부착 API의 upsert 경로**이며 추천 API가 아니다. 라우트 주석이 원래 규정한
   "신규 태그 후보 승인분" 경로를 그대로 사용한 것이고, 새 생성 경로를 만들지 않았다.

**회귀 테스트로 고정**: `TagPanel.test.tsx`의 "★ 불변식" 케이스가 추천 클릭 후 fetch 호출 목록을 직접 검사해
`POST /api/recordings/rec-1/tags`가 **0건**임을 단언한다(부착 호출만 골라내는 `attachCalls()` 헬퍼).
즉 나중에 누가 "추천 누르면 바로 붙게" 바꾸면 이 테스트가 깨진다.

### 3. 태그 관리 화면 배치 판단 — `/tags` 별도 화면 + `/tags/[id]` 없음

| 후보 | 채택 | 근거 |
|---|---|---|
| 녹음 상세에 인라인(이름변경·삭제까지) | ✗ | Tag는 Recording·KnowledgeSource·SmartCollection이 공유하는 **사용자 단위 자산**이다. 녹음 하나를 보는 화면에서 이름을 바꾸면 다른 녹음·지식소스·컬렉션 조건까지 바뀌어, 화면의 책임 범위(이 녹음)와 조작의 파급 범위(계정 전체)가 어긋난다 |
| `/tags` 목록 화면(인라인 편집) | **✓** | 파급이 계정 전체인 조작을 계정 전체를 보는 화면에서 한다. 목록 카드(`<ul><li>` + `max-w-2xl`)는 `/notebooks`·`/templates` 목록과 동일 패턴 |
| `/tags/[id]` 상세 라우트 추가 | ✗ | Tag는 name(+namespace) 외 본문이 없어 상세에 담을 것이 입력 한 칸뿐이다. `/notebooks`가 목록에 생성 폼을 인라인으로 둔 것과 같은 기준("입력이 하나뿐이면 별도 라우트 비용이 더 크다"), 상세가 있는 `/notebooks/[id]`는 소속 녹음 목록이라는 **추가 내용**이 있어서 존재한다 |

역할 분리를 화면 문구로도 못박았다 — `/tags` 상단: "여기서 바꾼 이름·삭제는 이 태그를 쓰는 모든 녹음·지식소스에
함께 반영됩니다. 특정 녹음에만 붙이거나 떼는 것은 녹음 상세 화면에서 합니다."

`/tags`는 다른 화면에서 도달할 경로가 없어 **MainNav에 "태그" 링크를 추가**했다(컬렉션과 지식소스 사이).

### 4. 삭제 파급 경고 — 스키마 실측 근거

`prisma/schema.prisma` 직접 확인:
- `RecordingTag.tagId → Tag` **`onDelete: Cascade`** (L238)
- `KnowledgeSourceTag.tagId → Tag` **`onDelete: Cascade`** (L466)
→ 태그를 지우면 **연결만** 끊기고 녹음·지식소스 본체는 남는다. 확인 문구가 정확히 이 사실을 말한다.

건수를 보여주려면 개수가 필요해 `GET /api/tags`에 `_count: { recordings, knowledgeSources }`를 추가했다
(같은 `where: { userId }` 쿼리 안이라 테넌트 경계 변화 없음). 기존 유일 소비자
`collections/_components/FilterFields.client.tsx`는 `id`·`name`만 읽으므로 하위 호환이다.

확인 문구(`_lib/deleteConfirm.ts`, IMP-001의 `recordings/_lib/deleteConfirm.ts`와 같은 관례):
```
"회의" 태그를 삭제합니다.
녹음 3개·지식소스 1개에서 이 태그가 함께 제거됩니다(녹음·지식소스 자체는 삭제되지 않습니다).
이 태그를 조건으로 쓰는 스마트 컬렉션이 있다면 그 조건은 매칭 0건이 됩니다.
되돌릴 수 없습니다.

계속할까요?
```
- 부착 0건이면 "아직 아무 데도 부착되지 않은 태그입니다."로 대체.
- 스마트 컬렉션 줄의 근거: `SmartCollection.filterJson`의 `tags: [tagId]`는 FK가 아니라 JSON이라 정리되지
  않는다 — 남아도 오류가 아니라 매칭 0건(= `api/tags/[id]/route.ts` 주석, task-004 산출물2 v1 결정).
  **이 라운드에서 그 정책을 바꾸지 않았다**(정리 로직 미추가) — 대신 사용자에게 사실대로 알린다.

### 5. 확인 다이얼로그 적용 범위 — 의도적 비대칭(**Leader 현행 유지 판단 완료**)

- **태그 본체 삭제(`/tags`)**: `window.confirm` + 파급 범위 + "되돌릴 수 없습니다" — 공통 요구 그대로.
- **녹음에서 태그 해제(`TagPanel`의 ×)**: **확인 다이얼로그 없음.** `RecordingTag` 링크만 끊는 조작이고
  바로 아래 입력창에서 즉시 재부착 가능(되돌릴 수 있음)이라, 공통 요구의 취지("되돌릴 수 없는 삭제")에
  해당하지 않는다고 판단했다. 칩마다 확인창이 뜨면 태그 정리 작업이 실용적이지 않다.
  판단 근거는 `TagPanel.tsx` 헤더 주석에 명시해 두었다.
- **결정(2026-08-27, Leader)**: **현행 유지 승인.** 근거 — 공통 요구의 핵심은 "되돌릴 수 없음"이고
  태그 해제는 **되돌릴 수 있는 조작**이므로 그 전제에 해당하지 않는다. 규칙을 형식적으로 적용해
  칩마다 confirm을 띄우면 태그 여러 개를 정리할 때 실용성이 무너져 오히려 요구의 취지를 해친다.
  → Reviewer는 이 비대칭을 **결함이 아닌 확정된 설계 결정**으로 보고 감사하면 된다.

### 6. 변경 파일

**신규**
- `src/components/recording/TagPanel.tsx` — 녹음 상세용 태그 부착·해제 + 추천 연동 패널
- `src/app/(main)/tags/page.tsx` — 태그 관리(생성·이름변경·삭제)
- `src/app/(main)/tags/_lib/deleteConfirm.ts` — 삭제 확인 문구 빌더
- 테스트: `src/components/recording/__tests__/TagPanel.test.tsx`(8),
  `src/app/(main)/tags/__tests__/page.test.tsx`(10),
  `src/app/(main)/tags/_lib/__tests__/deleteConfirm.test.ts`(3)

**수정**
- `src/app/api/tags/route.ts` — GET 응답에 `_count` 추가(유일한 서버 변경)
- `src/app/(main)/recordings/[id]/RecordingDetail.client.tsx` — `<TagPanel recordingId>` 렌더 1줄 + import
  (상태와 무관하게 렌더 — 부착은 전사 완료 전에도 하고 싶은 조작이고 서버도 status를 보지 않는다)
- `src/components/nav/MainNav.client.tsx` — `/tags` 네비게이션 링크
- `src/app/(main)/recordings/[id]/__tests__/RecordingDetail.test.tsx` — TagPanel 스텁 mock 추가(+렌더 1건).
  **스텁이 필요한 이유**: TagPanel은 마운트 시 스스로 태그를 조회하므로, 스텁이 없으면 기존 IMP-001 테스트의
  "상세 조회 1회뿐" 호출 수 단언이 이 화면의 관심사와 무관하게 깨진다.
- `src/components/nav/__tests__/MainNav.test.tsx` — "태그" 링크 단언 1줄

### 7. 검증 실행 결과 (NFS 프로젝트 루트에서 직접 실행)

```
npx tsc --noEmit   → 0 errors (EXIT=0)
npx eslint .       → 0 errors / 0 warnings
npx jest           → 65 suites / 758 passed + 1 skipped = 759   (기준선 62 suites / 736+1 → +3 suites / +22 tests)
npm run build      → EXIT=0, "✓ Compiled successfully", 라우트 목록에 /tags 등록 확인
```

**수치 대조 주석**: 위 jest 수치는 내 변경분까지만 반영된 시점의 값이다. 이후 Leader가 전체 재실행한
결과는 **66 suites / 759 passed + 1 skip**으로, 차이는 병렬 진행 중이던 IMP-002/002b 작업분이 추가된 것이다
(내 3 suites·22 tests는 양쪽 실행에 모두 포함돼 있다).

**중간에 관측된 일시적 FAIL(내 산출물 아님, 이미 해소됨)**: 검증 도중 한 번
`src/lib/recordings/__tests__/zz-probe.test.tsx`가 나타나 1 suite FAIL이 났다. 내용은 **내가 갱신한
`RecordingDetail.test.tsx`의 복사본에 `toBe('FORCE_FAIL')`을 넣어 fetch 호출 목록을 출력시키는 의도적 프로브**로,
다른 에이전트가 만든 임시 파일이었다(파일 시각으로 확인). 내 파일이 아니라 손대지 않았고, 작성자가 곧
제거해 **재실행에서 65 suites 전부 green**임을 다시 확인했다(위 수치는 제거 후 재실행 결과).

### 8. 남는 항목 — 처리 결과와 이월처 (Leader 확인 2026-08-27)

1. **해제(detach)에 확인 다이얼로그 없음** — §5. **판단 종결**: Leader가 현행 유지 승인(되돌릴 수 있는
   조작이라 공통 요구의 전제에 해당하지 않음). 더 이상 열린 항목이 아니다.
2. **[[task-014-live-browser-e2e]] 이월 — 추천 품질 live 확인**: 모든 검증이 mock 기반이라,
   전사 기반 키워드(`topic`/`issues`/DONE Analysis `keywords`)가 실제로 유의미한 태그 후보를 내는지는
   확인되지 않았다. **오늘 whisper-service가 기동됐고(`whisperLoaded: true`) 실제 전사가 가능하므로
   task-014에서 라이브로 확인 가능**하다. 확인 대상: ① 실제 녹음에서 "태그 추천 받기"가 후보를 내는가
   ② exact/alias 기본 선택이 사용자 기대와 맞는가 ③ fuzzy 후보가 오매칭을 내지 않는가.
3. **[[task-014-live-browser-e2e]] 이월 — 태그 부착 후 vault/KB 반영**: `RecordingTag` 변경이
   vault 노트 frontmatter·Qdrant 청크 metadata에 언제 반영되는지는 live로만 확인 가능하다
   (이번 라운드는 태그 부착이 파생물 재생성을 트리거하도록 **바꾸지 않았다** — IMP-002/002b의
   재생성 정책 범위 밖이라 손대지 않음).
4. **`SmartCollection.filterJson`의 유령 tagId는 정리하지 않는다(v1 결정 유지)** — task-004 analyst
   산출물2의 v1 결정을 그대로 두고 사용자에게 삭제 확인 문구로만 알린다(매칭 0건이 될 뿐 오류 아님).
   실제 정리는 전 컬렉션 JSON 스캔이 필요해 별도 라운드 대상. **이번 라운드 범위 밖으로 확정.**
5. **`Tag.namespace`는 관리 화면에서 편집하지 않는다** — Phase 4 vault 동기화용 힌트라 사용자가 직접
   만질 값인지 불명확(analyst 판단 영역). API(PATCH)는 이미 지원하므로 필요해지면 입력 필드 하나 추가로 끝난다.
   **이번 라운드 범위 밖으로 확정.**

---

## Developer 진행 기록 — IMP-002/002b

> 2026-08-27, developer(IMP-002/002b 담당). Analyst 설계 §1~§6 + AC-1~14 + AC-B1~B3를 구현 계약으로
> 삼았다. 설계와 어긋난 판단이 필요했던 곳은 아래 "설계와의 차이·판단 요청"에 전부 적었다.

### 스키마 변경 — **3개 컬럼 추가(적용은 Leader 판단 대기)**

`npx prisma generate`까지만 실행했다. **`db push`/마이그레이션은 실행하지 않았다**(라이브 운영 DB).

| 모델 | 컬럼 | 타입 | 용도 |
|------|------|------|------|
| `Transcript` | `contentVersion` | `Int @default(0)` | 전사 "내용" 수정마다 +1 — stale 판정 기준(§2) |
| `Analysis` | `transcriptVersion` | `Int?` | 분석이 세그먼트를 **읽은 시점**의 contentVersion 스탬프 |
| `TranscriptSegment` | `editedAt` | `DateTime?` | 사람이 정정한 시각(§5 SHOULD) — "수정됨" 표시 |

셋 다 nullable 또는 default가 있어 **백필 마이그레이션이 필요 없다**. 레거시 `Analysis`는
`transcriptVersion = NULL`이고 코드가 `?? 0`으로 폴백하므로, 첫 수정 전에는 전부 fresh /
첫 수정 후에는 전부 stale로 의미상 정확히 동작한다(§2).

> **Leader 지시(2026-08-27)**: `db push`는 **Reviewer/QA 통과 후 배포 시점에 Leader가 코드와 함께
> 반영**한다. 스키마만 먼저 밀면 되돌릴 일이 생겼을 때 DB와 배포본이 어긋나기 때문. Developer는
> `prisma generate`까지만 수행했다.

### 변경 파일

**신규**
- `src/app/api/recordings/[id]/segments/[segmentId]/route.ts` — 세그먼트 정정 PATCH
- `src/lib/recordings/derivatives.ts` — `regenerateRecordingDerivatives()` (vault+KB 재생성 직렬화 지점)
- `src/lib/recordings/staleness.ts` — `isAnalysisStale()` 등 순수 판정 규칙(서버·화면·vault 공용)
- `src/components/recording/TranscriptEditor.tsx` — 인라인 편집 클라이언트 변형

**수정**
- `prisma/schema.prisma` — 위 3개 컬럼
- `src/app/api/recordings/[id]/analyze/route.ts` — `transcriptVersion` 스탬프 + 재생성 호출을 헬퍼로 통합
- `src/app/api/recordings/[id]/context/route.ts` — IMP-002b 재생성 트리거(**contentVersion 미변경**)
- `src/lib/vault/noteBuilder.ts` — `selectLatestDoneAnalyses()` 신설 + 렌더 대상 개정(AC-14)
- `src/components/recording/AnalysisResultPanel.tsx` — stale 배지·[다시 분석]·고아 마인드맵 섹션
- `src/components/analysis/MindMapPanel.tsx` — `stale` prop(연결 Analysis 기준 전파)
- `src/app/(main)/recordings/[id]/RecordingDetail.client.tsx` — 편집기 교체 + contentVersion 전달(4곳, 아래 충돌 주의 참고)

**테스트(신규 7종)**
- `src/app/api/recordings/[id]/segments/[segmentId]/__tests__/route.test.ts` (28)
- `src/app/api/recordings/[id]/analyze/__tests__/route.test.ts` (3)
- `src/app/api/recordings/[id]/context/__tests__/route.test.ts` (6)
- `src/lib/recordings/__tests__/staleness.test.ts` (6) · `.../derivatives.test.ts` (6)
- `src/lib/ai/__tests__/kbChunkEditInvariant.test.ts` (5) · `kbSyncRecordingEdit.test.ts` (4)
- `src/lib/vault/__tests__/noteBuilderLatestAnalysis.test.ts` (14)
- `src/components/recording/__tests__/TranscriptEditor.test.tsx` (13) · `AnalysisStaleBadge.test.tsx` (9)

### AC-B3(화자명 수정이 contentVersion을 올리지 않음)을 어떻게 보장했는가

세 겹이다.

1. **구조적 분리** — `contentVersion`을 올리는 코드는 저장소 전체에서 **한 곳**뿐이다:
   세그먼트 PATCH 라우트의 트랜잭션 안 `transcript.update({ data: { contentVersion: { increment: 1 } } })`.
   `context/route.ts`는 `prisma.transcript`를 **아예 참조하지 않는다** — 재생성 트리거만 공유하고
   버전 증가는 공유하지 않도록, 공용 헬퍼(`regenerateRecordingDerivatives`)에서 버전 조작을
   의도적으로 제외했다. 즉 "IMP-002 트리거를 복붙하면 버전 증가까지 딸려 오는" 구조 자체가 없다.
2. **테스트로 고정** — `context/__tests__/route.test.ts`의 AC-B3 테스트가 `prisma.transcript.update`/
   `updateMany`, `prisma.analysis.update`/`updateMany`가 **한 번도 호출되지 않음**을 단언한다.
   누군가 나중에 버전 증가를 끼워 넣으면 즉시 빨간불이 된다.
3. **의도 기록** — `context/route.ts` 헤더 주석에 "왜 올리지 않는가"(표시명은 전사 내용이 아니고,
   분석의 사실 관계는 전사 내용에서 나온다)를 남겨 다음 사람이 "일관성"을 이유로 되돌리지 않게 했다.

### AC 대응표

| AC | 고정 위치 |
|----|----------|
| AC-1 fullText 동기성 | segments route.test — 트랜잭션 콜백 내 호출 순서(`updateMany → findMany → transcript.update`)와 `buildFullText` 재사용 결과를 단언 |
| AC-2 청크 불변식 | `kbChunkEditInvariant.test.ts` — 텍스트/화자만 바꾸면 청크 수·경계 동일, 시각을 바꾸면 실제로 달라짐(대조군) |
| AC-3 KB 재업서트 | `kbSyncRecordingEdit.test.ts` — 수정 전후 point ID 집합 동일 + `kbDeleteItem` 0회 |
| AC-4 vault 재생성 | `noteBuilderLatestAnalysis.test.ts` — 전사 원문 블록에 수정문 반영, DONE 분석 없으면 노트 미생성 |
| AC-5 stale 판정 | `staleness.test.ts` + `AnalysisStaleBadge.test.tsx`(레거시 null 포함) |
| AC-6 실행 중 race | `analyze/__tests__/route.test.ts` — LLM 도중 버전이 3→4로 바뀌어도 스탬프는 3, 결과적으로 stale |
| AC-7 자동 재분석 금지 | segments route.test(llmClient·checkAndCharge 0회) + `AnalysisStaleBadge.test.tsx`(마운트만으로 analyze 미호출) |
| AC-8 범위 제한 | segments route.test — seq/startSec/endSec/id/transcriptId 400, 빈 텍스트·5,001자·타 녹음 speakerId 400 |
| AC-9 소유권 | segments route.test — 조회·**갱신 쿼리 양쪽** 소유권 스코프, 미존재/타인 동일 404, count 0 → 404 |
| AC-10 상태 게이트 | segments route.test — UPLOADED/TRANSCRIBING/FAILED·progressPct<100 → 409, ANALYZING은 허용 |
| AC-11 MindMap 전파 | `AnalysisStaleBadge.test.tsx` — 연결 분석 stale 시 배지 2개, analysisId=null은 "원본 분석 없음" 섹션 |
| AC-12 직렬화 | `derivatives.test.ts` — 실제 `withUserLock`으로 겹침 차단·다른 녹음은 비차단·실패 격리 |
| AC-13 Qa 이력 불변 | segments route.test — `qaMessage.update/updateMany/deleteMany` 0회 |
| AC-14 렌더 개정 | `noteBuilderLatestAnalysis.test.ts` — tie-break 3단 전부 + 입력 순서 보존 + **DB row 미삭제** |
| AC-B1/B2 전파 | context route.test(트리거) + `noteBuilderLatestAnalysis.test.ts`(frontmatter·info 콜아웃·전사 블록) + `kbSyncRecordingEdit.test.ts`(청크 접두·`metadata.speakerNames`) |
| AC-B3 stale 미유발 | 위 절 참조 |

### 설계와의 차이·판단 요청 (Reviewer/Leader 확인 필요)

1. **§4-2와 §4-3이 서로 모순돼 §4-3+AC-10을 따랐다** — §4-2는 상태 게이트를 "`status ∈
   {TRANSCRIBED, ANALYZED}`가 아니면 409"로 적었는데, §4-3은 "분석 실행 중 수정은 차단하지 않는다
   (`status === 'ANALYZING'`이면 안내만)"고 명시한다. 두 조항을 그대로 구현할 수 없어
   **허용 집합을 `{TRANSCRIBED, ANALYZING, ANALYZED}`로 확정**했다 — AC-10이 409 대상으로
   열거한 것도 `TRANSCRIBING`/`UPLOADED`/`progressPct<100`뿐이라 이 해석과 일치한다.
   `FAILED`는 두 문서 모두 언급이 없어 **409로 막았다**(전사가 완결되지 않은 중간 산출물).
2. **analyze 라우트도 같은 헬퍼를 거치도록 바꿨다** — §4-4의 권고("analyze DONE 경유 호출과도
   직렬화")와 AC-12를 문자 그대로 만족시키려면 analyze 쪽도 같은 락을 지나야 한다. 기존의
   `noteBuilder()` + `syncRecordingToKb()` 두 fire-and-forget 호출을
   `regenerateRecordingDerivatives()` 하나로 합쳤다(실행 모델·실패 계약은 그대로, 두 재생성은
   개별 catch로 격리해 한쪽 실패가 다른 쪽을 막지 않는다).
3. **새 디렉터리 `src/lib/recordings/`를 만들었다** — 이 모듈은 `vault`(노트)와 `ai`(KB) 양쪽을
   묶는 조율 계층이라 둘 중 어느 폴더에 넣어도 레이어가 역전된다. `src/lib/export`·`search`·
   `notify`처럼 이전 라운드가 만든 선례를 따라 별도 폴더로 뒀다.
4. **`TranscriptSegment.editedAt`은 §5에서 SHOULD였고, 채택했다** — 컬럼 하나로 STT 원문과 인간
   정정본을 구분할 수 있어 전사 신뢰성 판단에 값어치가 있다는 설계 근거를 그대로 수용. 원치 않으면
   컬럼과 화면의 "수정됨" 표시만 빼면 된다(다른 로직은 이 값에 의존하지 않는다).
5. **AC-14의 "기존 렌더 스냅샷 테스트 갱신"은 불필요했다** — 선별 로직을 순수 렌더러
   (`buildRecordingNote`)가 아니라 DB 래퍼(`noteBuilderUnlocked`)에 뒀기 때문이다. 기존
   `noteBuilder.test.ts`는 이미 선별이 끝난 `analyses` 배열을 직접 넘겨 렌더 결과를 비교하므로
   계약이 바뀌지 않았다(전량 통과 유지). 선별 자체는 신규 테스트가 별도로 고정한다.
> **Leader 회신 반영(2026-08-27)**: 6건 전부 승인. 요청받은 주석 2건을 추가했다 —
> ① `EDITABLE_STATUSES` 상수 위에 "§4-2와 §4-3이 모순돼 AC-10 근거로 재정한 결과"임을 명시
> ② 위 Analyst §4-2 항목에 오기 정정 콜아웃을 삽입(설계 문서만 보고 되돌리는 것을 막기 위함).

6. **프론트매터 `updated`의 기준을 "렌더된 분석"으로 좁혔다** — 이전엔 DONE 분석 전체의
   `updatedAt` 최댓값이었는데, 렌더에서 빠진 옛 분석의 시각이 남으면 "노트가 갱신된 시점"을
   오도한다. 설계에 명시되지 않은 파생 판단이라 기록해 둔다.

### 다른 developer와의 파일 충돌 (보고)

`src/app/(main)/recordings/[id]/RecordingDetail.client.tsx`는 **IMP-005(태그 UI) 담당자와 공유된
파일**이다. 전사 편집기를 상세 화면에 붙이려면 이 파일을 지나갈 수밖에 없어, 겹침을 최소화하도록
**4곳만** 고쳤다: ① import 한 줄 ② `transcript` 타입에 `contentVersion`·`EditableTranscriptSegment`
③ `<TranscriptViewer>` → `<TranscriptEditor>` 교체 ④ `AnalysisResultPanel`에 `transcriptContentVersion`
prop 추가. IMP-005가 추가한 `<TagPanel>`은 건드리지 않았고, 태그 API·`TagPanel.tsx`도 손대지 않았다.

### 실행 검증 (NFS 프로젝트 루트에서 직접 실행)

```
$ npx tsc --noEmit      → 0 errors
$ npx eslint .          → 0 errors / 0 warnings
$ npm test              → Test Suites: 75 passed, 75 total
                          Tests: 1 skipped, 857 passed, 858 total
$ npm run build         → 성공. 신규 라우트 `/api/recordings/[id]/segments/[segmentId]` 등록 확인
```

기준선 대비: 착수 시점 실측이 65 suites / 758 tests였고(작업 중 IMP-005 담당자가 병행 추가한 분
포함), 이 라운드로 **+10 suites / +100 tests**. 회귀 0건.

### 남는 한계 (정직 기록)

- **AC-1의 "`/api/search`가 새 텍스트로 히트한다" 절반은 live 미검증이다.** 이 라운드가 고정한 것은
  "같은 트랜잭션에서 `Transcript.fullText`가 새 값으로 갱신된다"까지이고, MySQL fulltext 인덱스가
  실제로 새 텍스트를 히트시키는지는 라이브 DB가 필요하다 → [[task-014-live-browser-e2e]].
- **AC-3의 Qdrant 실삭제/실업서트도 mock 기반이다.** 다만 이 정책은 애초에 "삭제를 하지 않는다"에
  기대고 있어(§3 범위 제한 덕), task-008 이월 항목(point 실삭제 미검증)에 의존하지 않는다.
- **`withUserLock`은 프로세스 로컬이다**(`userLock.ts` 헤더). `ecosystem.config.js`가 `instances: 1`인
  현재 배포에서만 충분하며, 다중 인스턴스로 가면 파일/DB 락으로 교체해야 한다는 기존 장기 과제가
  이 라운드로 하나 더 늘었다(재생성 트리거가 3경로가 됐으므로 경합 빈도 자체가 올라간다).
- **연속 수정 폭주 debounce(§4-5 SHOULD)는 구현하지 않았다.** 설계가 "MVP에서는 저장마다 트리거해도
  무방"으로 남긴 성능 최적화 항목이라 범위에서 제외했다.

**[[task-014-live-browser-e2e]] 이월 확정 2건** (Leader 확인 2026-08-27):

1. **AC-1 후반부 — fulltext 실히트 확인**: 세그먼트를 고친 뒤 `/search`에서 **새 텍스트로 히트하고
   이전 텍스트로는 미히트**하는지 실제 MariaDB fulltext 인덱스로 확인. (이 라운드가 고정한 것은
   "같은 트랜잭션에서 `Transcript.fullText`가 새 값으로 갱신된다"까지다.)
2. **§4-5 연속 수정 debounce 필요 여부 판단**: 실제 사용에서 오타를 연속 저장할 때 재생성이 몇 회
   돌고 체감 지연이 있는지 관측한 뒤, 필요하면 별도 라운드로 trailing debounce(키=recordingId,
   3~5초)를 얹는다. 정합성 문제는 아니다(멱등·직렬화라 수렴은 보장) — 순수 성능 판단 항목.

---

## Reviewer 감사 결과 (REV-015 2라운드 — IMP-002/002b/005)

> 2026-08-27, reviewer. **대상은 2라운드(IMP-002 / IMP-002b / IMP-005)뿐**이다 — 위 `REV-015`·
> `REV-015b`·`REV-015-R2`·`## QA 검증 결과`는 1라운드(IMP-001/003/004/006/007) 감사로 이미
> 종결됐고 이 감사에서 재검토·수정하지 않았다. 계약으로 삼은 문서는 `## Analyst 설계 — IMP-002
> 파생물 정책`(§1~§6 + AC-1~14 + AC-B1~B3)이다.

### 0. 독립 재실행 결과 — **보고값 4/4 정확히 일치**

NFS 프로젝트 루트에서 직접 실행(developer 보고 인용 아님):

| 명령 | 결과 | developer 보고 | 판정 |
|---|---|---|---|
| `npx tsc --noEmit` | EXIT=0, 0 errors | 0 errors | ✅ 일치 |
| `npx eslint .` | EXIT=0, 0 errors / 0 warnings | 0/0 | ✅ 일치 |
| `npm test` | **75 suites / 857 passed + 1 skipped = 858**, EXIT=0 | 75 / 857+1 | ✅ 일치 |
| `npm run build` | EXIT=0, "✓ Compiled successfully", `/api/recordings/[id]/segments/[segmentId]`·`/tags`·`/api/tags/[id]` 라우트 등록 확인 | 성공 | ✅ 일치 |

기존 동시성 회귀도 확인: `recordingNoteConcurrency.test.ts` 2/2 통과(락 키가 `recording:`에서
바뀌지 않았고 새 `recording-sync:` 키가 그것과 충돌하지 않는다).

**뮤테이션 검증 4건 실행**(task-009/010/012 관례). 전부 실행 후 **원복 → md5 대조 성공**
(5개 파일 baseline 해시 전건 일치, `md5sum -c` 성공 로그 확보).

| # | 주입한 결함 | 결과 |
|---|---|---|
| M1 | `context/route.ts`에 `transcript.updateMany({contentVersion:{increment:1}})` 추가(IMP-002 트리거 복붙 실수 시뮬레이션) | ✅ **잡힘** — `AC-B3 contentVersion을 올리지 않는다` RED |
| M2 | `TagPanel.loadSuggestions()`가 `defaultSelected` 후보를 자동 `attach()` | ✅ **잡힘** — `★ 불변식: "태그 추천 받기"는 …어떤 태그도 만들거나 붙이지 않는다` 외 1건 RED |
| M3a | analyze의 스탬프를 **create 시점 재조회**로 변경 | ❌ **생존**(아래 M-1 이슈) |
| M3b | analyze의 스탬프를 **DONE 시점 재조회**로 변경 | ✅ 잡힘 — AC-6 테스트 2건 RED |
| M4 | 세그먼트 갱신 `updateMany`의 where를 `{ id: segmentId }`로 축소(IDOR) | ✅ **잡힘** — `AC-9 갱신 쿼리 자체에 소유권 조건…` RED |

### 1. 스키마 3건 — 백필 불필요 주장 검증 ✅ + **배포 순서 블로커 발견(H-1)**

- **백필 불필요는 사실이다.** 세 컬럼 모두 `@default(0)` 또는 nullable이라 DDL이 기존 행을 요구하지
  않는다. 여기에 더해 **라이브 DB를 읽기 전용으로 실측**했다(`information_schema` + COUNT):
  `Transcript` 0행 · `TranscriptSegment` 0행 · `Analysis` 0행 · `Tag`/`RecordingTag` 0행
  (전체에서 `Template` 6 · `User` 1 · `QaThread` 1만 존재). 즉 레거시 행이 **하나도 없어** `?? 0`
  폴백 경로는 운영에서 애초에 밟히지 않는다.
- **`?? 0` 폴백의 의미도 정확하다.** `contentVersion @default(0)` ↔ `transcriptVersion ?? 0`이라
  첫 수정 전 `0 !== 0 = false`(fresh), 첫 수정 후 `0 !== 1 = true`(stale). `staleness.ts`가
  `contentVersion == null`(전사 없음)을 stale로 보지 않는 예외 처리도 맞다 — 판정 불가를 stale로
  표시하면 존재하지 않는 수정을 알리는 오탐이 된다.
- **⚠️ 그러나 `db push` 미적용 상태에서 이미 배포 디렉터리가 갱신됐다** — 상세는 이슈 **H-1**.

### 2. stale 판정의 race 안전성 — **설계 의도대로 구현됨** ✅

`analyze/route.ts`는 `prisma.recording.findUnique({ include: { transcript: { include: { segments } } } })`
**한 번의 조회로 세그먼트와 `contentVersion`을 같이 읽고**, 그 값을 `analysis.create`에 그대로
스탬프한다(라인 87). 재조회가 없다 — 계약대로다.

방향별 race를 따져도 안전 쪽으로만 틀어진다(Prisma 6.19.3, `relationJoins` preview 미사용 →
부모 → 관계 순 별도 쿼리):

| 시나리오 | 결과 | 안전성 |
|---|---|---|
| transcript(V) 읽음 → **수정 커밋** → segments(V+1 내용) 읽음 → 스탬프 V, 현재 V+1 | stale로 판정 | 보수적 오탐(안전) |
| 정상 순서 | 정확 | ✅ |
| segments를 transcript보다 **먼저** 읽는 경우 → false-fresh 가능 | Prisma가 부모(transcript)를 항상 먼저 조회하므로 **발생 불가** | ✅ |

즉 **false-fresh(실제로는 구버전인데 fresh로 보이는 것)가 구조적으로 나오지 않는다** — 이 정책의
핵심 안전 성질이 성립한다. 다만 **테스트가 이 성질을 완전히 고정하지는 못한다**(M-1).

### 3. 편집 허용 상태 `{TRANSCRIBED, ANALYZING, ANALYZED}` — **해석 타당, ANALYZING 수정도 안전** ✅

- **해석 타당성**: §4-2(={TRANSCRIBED,ANALYZED})와 §4-3(ANALYZING 허용)이 실제로 모순이고,
  제3의 근거인 **AC-10이 409 대상으로 `TRANSCRIBING`/`UPLOADED`/`progressPct<100`만 열거**한다.
  수용 기준이 설계 산문보다 강한 계약이라는 점에서 developer의 재정은 타당하며, Leader 승인도
  있다. `FAILED`를 409로 막은 것도 보수적으로 옳다(전사가 완결되지 않은 중간 산출물).
- **ANALYZING 중 수정이 실제로 안전한가 — 안전하다.** 진행 중 분석은 이미 세그먼트를 메모리로
  읽고 버전 V를 스탬프한 상태다. 그 사이 수정이 커밋되면 V+1이 되고, 분석이 DONE으로 끝나는
  순간 `isAnalysisStale`이 참이 되어 카드에 "수정 전 전사 기준" 배지 + [다시 분석]이 뜬다.
  **분석 결과와 전사가 어긋나는 창은 존재하지만 사용자에게 항상 표시된다** — 침묵하는 불일치가
  아니다. UI도 `TranscriptEditor`가 `analyzing` prop으로 "진행 중인 분석은 수정 전 전사 기준이
  됩니다" 사전 안내를 띄운다(§4-3 그대로).
- 단, **이 창이 vault 노트에는 표시되지 않는다** → 이슈 **M-3**.

### 4. 동시성 — 교착·기아 없음 ✅ / 코얼레싱 부재는 성능 이슈 ⚠️

- **교착 없음.** 락 획득은 항상 `recording-sync:<id>` → (noteBuilder 내부) `recording:<id>` →
  (mocBuilder) `moc:<userId>` **한 방향뿐**이다. 전 저장소 `withUserLock` 호출 지점을 전수
  확인했고(9개 지점), `recording-sync:`를 잡는 곳은 `derivatives.ts` 하나뿐이며 `recording:`
  보유자가 `recording-sync:`를 되잡는 경로가 없다. `mocBuilder`는 `noteBuilder`를 호출하지
  않아 사이클도 없다. **락 키 충돌 없음** — `recordingSyncLockKey()`가 `recording:`와 다른
  문자열임을 테스트가 직접 단언한다(자기 락 재진입 교착 방지).
- **기아 없음.** `withUserLock`은 FIFO 프라미스 체인이고 앞 호출 실패를 삼켜 뒤 호출을 막지
  않는다(`.catch(() => undefined).then(fn)`). 다른 recordingId끼리 서로 기다리지 않는 것도
  테스트로 고정돼 있다("전역 락으로 넓히는 회귀 방지").
- **실패 격리 확인**: vault 실패가 KB를 건너뛰게 하지 않고 그 반대도 마찬가지(개별 catch).
- **기존 회귀 무손상**: `recordingNoteConcurrency.test.ts` 2/2 PASS.
- ⚠️ **코얼레싱이 없다** → 이슈 **M-4**.

### 5. 소유권 검증(IDOR) — **차단됨, 2중 방어** ✅

`PATCH /api/recordings/[id]/segments/[segmentId]`:

1. `prisma.recording.findFirst({ where: { id, userId: session.user.id } })` — 남의 녹음이든
   없는 id든 **동일하게 404**라 존재 여부조차 흘리지 않는다.
2. 갱신 쿼리 자체에도 스코프: `updateMany({ where: { id: segmentId, transcript: { recordingId: id,
   recording: { userId: session.user.id } } } })` — 조회~수정 사이 TOCTOU 제거.

**"세그먼트가 다른 사용자의 녹음에 속한 경우"까지 막히는지 직접 확인**: where 체인이
`segment → transcript → recording.userId`를 전부 강제하므로, ① 남의 recordingId + 남의 segmentId
→ 1단계 404, ② **자기 recordingId + 남의 segmentId → 2단계에서 `updated.count === 0` → 404**,
③ 자기 recordingId + 자기 다른 녹음의 segmentId → 같은 이유로 404. 뮤테이션 M4로 이 방어가
테스트에 실제로 고정돼 있음을 확인했다(where를 축소하니 즉시 RED). task-007의 전례(테넌트 경계
부재 Critical 2건)가 재발하지 않았다.

부가 검증: `speakerId` 재할당도 `recording.speakers`에 속한 id만 허용해 **남의 화자 표시명이
전사·vault·KB로 새어 들어가는 경로**를 차단한다(AC-8).

### 6. AC-B3 — 화자명 수정이 `contentVersion`을 올리지 않는가: **3겹 주장 전부 사실** ✅

- **① 구조적 분리 — 직접 확인.** 저장소 전체 grep 결과 `contentVersion`을 **쓰는** 코드는
  `segments/[segmentId]/route.ts:154` **한 곳**뿐이다(`increment` 전수 검색으로 교차 확인).
  `context/route.ts`는 `prisma.transcript`를 **단 한 번도 참조하지 않는다**(파일 전문 확인).
  공용 헬퍼 `regenerateRecordingDerivatives`도 `noteBuilder` + `syncRecordingToKb`만 호출하고
  버전 조작이 없다 — "트리거를 복붙하면 버전 증가가 딸려 오는" 구조가 실제로 없다.
- **② 테스트 — 뮤테이션으로 실효성 확인(M1).** 주장대로 0회 호출 단언이 있고, 버전 증가를
  끼워 넣자 즉시 RED가 됐다. 형식적 단언이 아니라 진짜로 결함을 잡는다.
- **③ 주석** — `context/route.ts` 헤더에 "왜 올리지 않는가"가 근거와 함께 남아 있다.
- LLM·과금 미유발도 별도 테스트로 고정돼 있다(`chatCompletion`/`checkAndCharge` 0회).

### 7. IMP-005 불변식 — `tags/suggest`가 Tag를 만들지 않는 성질 **유지됨** ✅

- 서버측: `/api/tags/suggest` 라우트는 이번 라운드에 **한 줄도 바뀌지 않았다**(git diff에
  해당 파일 없음). 즉 원 성질은 코드 변경이 아니라 UI 우회 여부만 문제였다.
- 클라이언트측: `TagPanel.loadSuggestions()`는 응답을 state에 넣고 체크박스 기본값을 켜는 것이
  전부다 — 함수 본문에 `attach()` 호출이 없다. 부착은 `attach()` **한 함수**에서만 일어나고
  호출자는 `handleAdd`(사용자 제출)와 `applySuggestions`(사용자 클릭) 둘뿐임을 확인했다.
  신규 후보는 `newTagNames`로 **기존 부착 API의 upsert 경로**를 타므로 새 생성 경로가 늘지 않았다.
- **뮤테이션 M2로 실효성 확인**: 추천 로드 직후 자동 부착을 넣자 "★ 불변식" 테스트가 정확히
  그 이름으로 RED. 이 테스트는 진짜 가드다.

### 8. `GET /api/tags`의 `_count` — 테넌트 경계 변화 없음 ✅ / 하위 호환 ✅

- `where: { userId: session.user.id }` **같은 쿼리 안**의 관계 카운트다. 카운트 대상
  `RecordingTag`/`KnowledgeSourceTag`는 그 태그(=본인 소유)에 달린 링크이므로 타 사용자 데이터가
  집계되지 않는다. 새 노출면 없음. 기존 `/api/notebooks`가 이미 쓰는 것과 **동일 패턴**이라
  아키텍처 일관성도 유지된다.
- **하위 호환 — 소비자 전수 확인.** `GET /api/tags` 호출부는 4곳
  (`FilterFields.client.tsx`, `tags/page.tsx`×2, `TagPanel.tsx`). `FilterFields`는 `id`·`name`만
  읽고, `TagPanel`은 `{id,name}`만 쓴다 → 필드 추가는 무해. `tags/page.tsx`만 `_count`를 읽으며,
  POST 응답에는 `_count`가 없으므로 페이지가 `{recordings:0,knowledgeSources:0}`을 직접 채워
  런타임 오류를 피한다(중복 이름 POST가 기존 태그를 200으로 돌려주는 계약도 id 비교로 처리 —
  목록 중복 방지까지 되어 있다).

### 9. 확인 다이얼로그 비대칭 — **전제(되돌릴 수 있는가) 코드로 검증됨** ✅

Leader 확정 결정이므로 결함으로 잡지 않고 **전제만** 검증했다:

- `DELETE /api/recordings/[id]/tags/[tagId]` 본문 = `prisma.recordingTag.deleteMany({ where:
  { recordingId, tagId } })` **한 줄**. `Tag` 본체를 지우지 않고 `RecordingTag` 링크만 끊는다.
- 따라서 같은 태그를 `TagPanel` 입력창/추천으로 **즉시 재부착하면 완전히 원상복구**된다
  (`RecordingTag`는 링크 행일 뿐 고유 정보를 담지 않는다 — 스키마 확인).
- ⇒ Leader의 "되돌릴 수 있는 조작" 전제는 **사실이다.** 반면 태그 본체 삭제는 Cascade로 모든
  링크가 사라져 되돌릴 수 없고, 그쪽에는 파급 범위를 수치로 명시한 confirm이 있다. 비대칭은 규칙의
  **취지에 맞다.**
- 참고(결함 아님): 해제 시 vault/KB 태그 메타데이터는 갱신되지 않는다 → 이슈 **L-1**.

### 10. 공유 파일 충돌 — **상호 간섭·덮어쓰기 없음** ✅

`RecordingDetail.client.tsx` diff 전문 대조 결과, 두 developer의 변경이 **서로 다른 지점에서
공존**한다:

| 변경 | 담당 | 지점 |
|---|---|---|
| `TranscriptViewer` → `TranscriptEditor` 교체 + import | IMP-002 | import부, 전사 결과 `<section>` 내부 |
| `transcript` 타입에 `contentVersion`·`EditableTranscriptSegment` | IMP-002 | 인터페이스 |
| `AnalysisResultPanel`에 `transcriptContentVersion` prop | IMP-002 | 분석 패널 호출부 |
| `<TagPanel recordingId>` 1줄 + import | IMP-005 | `isTranscribed` 블록 **바깥**(상단) |

- IMP-005의 `<TagPanel>`은 IMP-002가 건드린 블록 밖에 있어 물리적으로 겹치지 않는다.
- 삭제 UI(IMP-001, 1라운드)·`ContextForm`·폴링 로직도 그대로 보존돼 있다.
- `RecordingDetail.test.tsx`에 IMP-005가 넣은 `TagPanel` 스텁 mock이 남아 있고(마운트 시
  자체 fetch를 하므로 호출 수 단언을 지키기 위해 필요), 전체 스위트가 green이라 상호 간섭이
  테스트 레벨에서도 확인된다.
- ⚠️ 다만 워킹트리에 **두 developer 어느 쪽도 보고하지 않은 변경 1건**이 섞여 있다 → **L-3**.

### 11. VoiceVault 특화 감사 영역 — 변경면 없음 ✅

이번 라운드 변경 파일 전체를 대조한 결과, OAuth 콜백/초대코드 게이트, `ExternalApiKey` scope
강제, 결제 웹훅·`billingKeyRef`, `ShareLink.token` 엔트로피·`expiresAt`/`revokedAt` 강제,
EMAIL 헤더 인젝션 방지 경로는 **한 줄도 변경되지 않았다**. `kb_collections` 자동주입 사용도
없다(신규 코드는 `syncRecordingToKb` → `kbUpsert`(`/v1/kb/...`) 경유만). 전사 텍스트가
export/share HTML로 흘러가는 경로도 없어(`src/lib/export`·`src/lib/share`에 `fullText`/`segments`
참조 0건) 편집 기능 추가로 XSS 노출면이 늘지 않았다.

### 12. 이슈 리포트

```json
{
  "reviewId": "REV-015-2R",
  "status": "CONDITIONAL_PASS",
  "issues": [
    {
      "issue": "라이브 서빙 디렉터리가 db push 이전에 신 스키마 코드로 갱신돼, 현재 배포본이 라이브 DB와 비호환이다",
      "severity": "HIGH",
      "component": "prisma/schema.prisma + ~/.node-local/voicevault/{node_modules/.prisma,.next}",
      "risk": "pm2 `voicevault`는 ~/.node-local/voicevault에서 서빙하는데, 그 디렉터리의 Prisma 클라이언트(16:46 재생성)와 빌드(17:08)에는 3개 신규 컬럼이 들어 있고 라이브 DB에는 없다. 프로세스 재기동 또는 새 서버 청크 로드 시 Transcript/Analysis/TranscriptSegment를 읽는 모든 요청이 500이 된다.",
      "evidence": "① 라이브 DB information_schema 조회 — contentVersion/transcriptVersion/editedAt 3개 컬럼 모두 부재(빈 결과). ② 배포 디렉터리 클라이언트로 읽기 전용 프로브 실행 → `The column voicevault.Transcript.contentVersion does not exist in the current database`. ③ pm2 voicevault 기동시각 15:35 KST < 클라이언트 재생성 16:46 < 빌드 17:08. 다만 Recording/Transcript 0행이라 현재 사용자 영향은 사실상 없고 데이터 손실 위험도 없다(추가 전용 nullable/default 컬럼).",
      "recommendation": "배포 순서를 고정한다 — (1) `npx prisma db push`로 3개 컬럼 적용 → (2) 적용 확인(information_schema 재조회) → (3) pm2 reload. 그 전까지 녹음 상세/업로드를 사용하지 말 것. 근본적으로는 `npm run build`가 곧 배포 디렉터리 갱신인 현 구조(sync-local.sh)가 '검증 빌드'와 '배포'를 분리하지 못하는 문제이므로, 별도 라운드에서 빌드 산출 경로 분리 또는 스키마 드리프트 사전 점검(startup guard)을 검토한다."
    },
    {
      "issue": "AC-6 회귀 테스트가 '읽기 시점 스탬프'를 완전히 고정하지 못한다 — create 시점 재조회 변종이 뮤테이션에서 생존",
      "severity": "MEDIUM",
      "component": "src/app/api/recordings/[id]/analyze/__tests__/route.test.ts:97-110",
      "risk": "구현은 정확하지만, 향후 리팩터가 스탬프를 `analysis.create` 직전 재조회로 바꿔도 CI가 green이다. 세그먼트 읽기 → checkAndCharge(과금 DB/네트워크 호출) → create 구간에 수정이 커밋되면 그 변종은 신 버전을 스탬프해 **구버전 전사 기반 분석이 fresh로 오판**된다(false-fresh). 사용자는 배지 없이 어긋난 분석을 신뢰하게 되며, 이는 이 정책이 타임스탬프 비교를 기각하면서까지 막으려 한 바로 그 실패 모드다.",
      "evidence": "뮤테이션 M3a — `transcriptVersion`을 `(await prisma.recording.findUnique(...)).transcript.contentVersion`(create 시점 재조회)으로 교체 → analyze 테스트 3/3 **전부 통과(생존)**. 반면 M3b(DONE 시점 재조회)는 2건 RED로 잡힘. 즉 테스트가 고정하는 것은 '완료 시점이 아님'까지이고 '읽기 시점임'은 아니다.",
      "recommendation": "테스트에서 `checkAndCharge` mock 안에서 `liveContentVersion`을 3→4로 바꾸고, create에 스탬프된 값이 여전히 3임을 단언하는 케이스를 1건 추가한다(기존 mock 구조 그대로 5줄이면 된다). 그러면 create 시점 재조회 변종도 RED가 된다."
    },
    {
      "issue": "kbSync.ts의 orphan 정리 불필요 근거 주석이 IMP-002로 거짓이 됐는데 갱신되지 않았다",
      "severity": "MEDIUM",
      "component": "src/lib/ai/kbSync.ts:105-118 (syncRecordingToKb 헤더 주석)",
      "risk": "주석이 '이 프로젝트에는 전사를 재생성·수정하는 경로가 없다(업로드 파이프라인이 1회만 만든다)'를 orphan 정리 생략의 근거로 명시하는데, 이번 라운드가 정확히 그 경로(PATCH 세그먼트)를 만들었다. 실제 안전 근거는 '수정 범위가 text·speakerId뿐이라 청크 수·경계가 불변'인데, 주석은 그 전제를 말하지 않는다. 다음 사람이 분할/병합/삭제를 허용하면서 '주석에 정리 불필요라고 써 있으니 그대로'라고 판단하면 Qdrant orphan point가 남고 Ask 인용이 사라진 문장을 계속 인용한다.",
      "evidence": "kbSync.ts 현재 본문에 해당 문장이 그대로 있고(diff에 kbSync.ts 없음), 같은 파일 아래줄이 '향후 전사 편집/재전사 기능이 생기면 … 정리를 추가해야 한다'고 예고한다. 그 '향후'가 이번 라운드다. 반면 segments 라우트 헤더에는 올바른 근거(경계 불변)가 적혀 있어 두 파일의 설명이 어긋난다.",
      "recommendation": "kbSync.ts 주석을 '전사 편집 경로가 생겼으나(task-015 IMP-002) 수정 범위가 text·speakerId로 제한돼 청크 수·경계·point ID가 불변이므로 정리가 여전히 불필요하다 — 분할/병합/삭제/시각수정을 허용하는 순간 이 전제가 깨지므로 그때 정리를 추가할 것'으로 갱신한다. 코드 변경 없음."
    },
    {
      "issue": "vault 노트에는 stale 표시가 없어, Obsidian에서 수정된 전사 옆에 구버전 분석이 무표시로 렌더된다",
      "severity": "MEDIUM",
      "component": "src/lib/vault/noteBuilder.ts (렌더) · src/lib/recordings/staleness.ts:4-7 (주석)",
      "risk": "세그먼트 수정 직후 파생물 재생성이 돌면 노트의 '## 전사 원문'은 **새 텍스트**로 갱신되는데, 같은 노트의 분석 섹션은 **수정 전 전사 기반 결과**를 아무 표식 없이 싣는다. 화면(AnalysisResultPanel)에만 배지가 있어, 이 제품의 주요 소비면인 Obsidian 사용자는 어긋남을 알 수 없다. 지식저장소 신뢰도에 직결된다.",
      "evidence": "`isAnalysisStale` 소비자를 전수 검색한 결과 `AnalysisResultPanel.tsx` 한 곳뿐이다. noteBuilder는 `selectLatestDoneAnalyses`(최신 1건 선별)만 쓰고 stale 여부를 렌더에 반영하지 않는다. 그런데 staleness.ts 헤더는 '서버 라우트·클라이언트 컴포넌트·vault 렌더가 같은 규칙을 쓰게 하기 위한 단일 출처'이며 '화면은 stale인데 vault는 fresh로 렌더하는 어긋남이 조용히 생긴다'고 명시한다 — 현재 상태가 정확히 그 문장이 경고하는 상태다.",
      "recommendation": "둘 중 하나. (a) 노트의 분석 섹션 머리에 `> [!warning] 수정 전 전사 기준(v{transcriptVersion} → 현재 v{contentVersion})` 콜아웃을 추가한다(noteBuilder에 이미 info 콜아웃 렌더 코드가 있어 재사용 가능). (b) 채택하지 않는다면 staleness.ts 주석에서 'vault 공용' 문구를 삭제하고 'stale 표시는 화면 전용이며 vault는 최신 1건 선별로만 대응한다'는 범위를 명시한다. 최소한 (b)는 필수 — 지금은 주석이 코드보다 강한 약속을 하고 있다."
    },
    {
      "issue": "파생물 재생성에 코얼레싱/디바운스가 없어 연속 저장 N회가 KB 전량 재임베딩 N회를 유발한다",
      "severity": "MEDIUM",
      "component": "src/lib/recordings/derivatives.ts:42-51 · src/lib/vault/userLock.ts:30-47",
      "risk": "`withUserLock`은 순수 FIFO 체인이라 중복 대기 작업을 합치지 않는다. 오타 20개를 연속 저장하면 재생성이 20회 직렬 실행되고, 매회 `syncRecordingToKb`가 해당 녹음의 **전체 청크를 다시 임베딩·업서트**한다(1시간 녹음 기준 수십~백여 개 × 20회). 대상은 외부 서비스(home-m4-api/bge-m3)라 부하가 프로세스 밖으로 나가고, 큐가 길면 마지막 저장이 vault/KB에 반영되기까지 지연이 누적된다. 정합성은 깨지지 않는다(멱등·수렴).",
      "evidence": "userLock.ts는 `previousTail.then(fn)`으로 무조건 체이닝만 하고 pending 중복 제거가 없다. derivatives.ts에도 디바운스가 없다. Analyst §4-5가 trailing debounce(키=recordingId, 3~5초)를 SHOULD로 남겼는데 developer가 '설계가 MVP 무방으로 남긴 성능 항목'이라며 범위에서 제외했다(정직하게 기록됨). 재생성 트리거가 1경로 → 3경로가 되어 경합 빈도가 올라간 것은 developer 본인도 '남는 한계'로 보고했다.",
      "recommendation": "지금 당장 배포를 막을 사유는 아니다(단일 OWNER, 정합성 안전). [[task-014-live-browser-e2e]]에서 연속 저장 시 재생성 횟수·체감 지연을 실측하고, 필요하면 (a) trailing debounce 또는 (b) 더 저렴한 방법으로 `withUserLock`에 '같은 키의 pending이 이미 있으면 새로 큐잉하지 않고 그 프라미스를 공유'하는 coalescing 옵션을 추가한다 — (b)는 멱등 작업에만 안전하므로 옵트인으로 둘 것."
    },
    {
      "issue": "태그 부착·해제가 파생물 재생성을 트리거하지 않아 vault frontmatter·KB metadata의 태그가 stale로 남는다",
      "severity": "LOW",
      "component": "src/app/api/recordings/[id]/tags/route.ts · .../tags/[tagId]/route.ts",
      "risk": "IMP-002b가 '메타데이터 수정도 결정적 파생물을 즉시 재생성한다'는 원칙을 세웠는데, 같은 성격의 메타데이터인 태그만 예외로 남았다. noteBuilder는 `recording.tags`로 frontmatter 태그를 만들므로 부착/해제 후 다음 재생성(분석 DONE·전사 수정·context 저장)까지 노트가 옛 태그를 들고 있다. IMP-002b 이전의 화자명 문제와 같은 형태다.",
      "evidence": "두 태그 라우트에 `regenerateRecordingDerivatives` 호출이 없다(diff에도 없음 — 라우트 무변경). noteBuilder가 `tags: { include: { tag: true } }`를 읽어 `userTags`를 만드는 것은 확인했다. developer가 §8-3에 '태그 부착이 파생물 재생성을 트리거하도록 바꾸지 않았다(IMP-002/002b 범위 밖)'고 이미 정직하게 기록했고 [[task-014-live-browser-e2e]]로 이월했다.",
      "recommendation": "이월 유지로 충분하다. 다만 후속 라운드에서 처리할 때 '메타데이터 변경 → 결정적 파생물 재생성, contentVersion은 불변'이라는 IMP-002b와 **완전히 같은 패턴**(`regenerateRecordingDerivatives` 호출 1줄)으로 맞출 것을 권고한다 — 새 정책을 만들 필요가 없다."
    },
    {
      "issue": "세그먼트 텍스트 상한 5,000이 서버 라우트와 클라이언트 편집기에 각각 하드코딩돼 있다",
      "severity": "LOW",
      "component": "src/app/api/recordings/[id]/segments/[segmentId]/route.ts:33 · src/components/recording/TranscriptEditor.tsx:44",
      "risk": "한쪽만 고치면 클라이언트가 통과시킨 입력을 서버가 400으로 막거나(사용자 혼란) 반대로 사전 검증이 무력화된다. 지금은 값이 같아 동작 문제는 없다.",
      "evidence": "두 파일 모두 `const MAX_SEGMENT_TEXT_CHARS = 5_000` 리터럴 선언. 오류 문구까지 동일 문자열로 중복돼 있다.",
      "recommendation": "라우트 파일에서 `export const MAX_SEGMENT_TEXT_CHARS`로 내보내고 편집기가 import하거나, 공용 상수 모듈로 뺀다(1줄 수정). 서버 검증은 반드시 유지."
    },
    {
      "issue": "[출처 확인 완료 — 종결] 담당자 보고에 없는 변경(ecosystem.config.js)이 같은 워킹트리에 섞여 있었다",
      "severity": "LOW",
      "component": "ecosystem.config.js (whisper venv 경로)",
      "status": "RESOLVED_NO_CHANGE_NEEDED",
      "risk": "`voicevault-whisper`의 `script`가 `uvicorn` → `${HOME}/.node-local/voicevault-whisper/venv/bin/uvicorn`으로 바뀌어 있고, task-015 배포에 함께 실려 나간다.",
      "evidence": "`git status`에 `M ecosystem.config.js`가 있으나 'Developer 진행 기록 — IMP-005'·'— IMP-002/002b' 변경 파일 목록 어디에도 없었다. 변경 내용은 whisper venv 절대경로 지정 + HF_TOKEN 주석.",
      "resolution": "**출처 확인됨: Leader의 whisper-service 기동 작업(2026-08-27)이며 배포 대상 포함은 의도적이다.** Leader 회신(2026-08-27) — 사용자가 '전사 기능 미구현' 보고의 실체를 확인해달라고 요청해 조사한 결과 whisper-service 코드 843줄은 전부 완성돼 있었고 **실행 환경만 없던 것**이었다. Leader가 ① 전용 venv에 requirements.txt 설치(7.4GB — torch/whisperx/pyannote) ② `ecosystem.config.js`의 `voicevault-whisper` 항목에 **Phase 0부터 \"venv 경로는 배포 시 실측 후 채운다\"고 비워둔 자리**를 확정 기입 ③ pm2 등록 + `pm2 save` + `/health`·`POST /transcribe-chunk` 실측 검증까지 수행했다. 즉 미보고 변경이 아니라 **다른 작업의 정당한 산출물**이며, 플레이스홀더를 채운 것이라 설계 의도와도 일치한다. 현재 `whisperLoaded: true`로 기동 중이고 화자분리만 `HF_TOKEN` 미설정으로 비활성이다. Reviewer 추가 조치 불요.",
      "recommendation": "규율 자체는 유지한다 — 담당자 보고에 없는 변경이 배포에 섞여 나가는 것은 실제 위험이므로, 앞으로도 Reviewer는 워킹트리 전체를 보고 대상과 대조한다(이번엔 그 대조가 정상 변경을 확인해준 사례). pm2 재기동 시 whisper 프로세스 정의가 바뀌는 변경이라는 점만 배포 시 인지할 것."
    }
  ],
  "summary": { "critical": 0, "high": 1, "medium": 4, "low": 3 },
  "high_risk_areas": [
    "db push 적용 직후 라이브 스모크 — 녹음 상세 조회가 500이 아닌지, transcript.contentVersion이 응답에 실리는지",
    "세그먼트 PATCH IDOR 실측 — 자기 recordingId + 남의 segmentId 조합이 404인지 라이브에서 재현",
    "ANALYZING 중 세그먼트 수정 → 분석 완료 후 배지가 실제로 뜨는지(라이브 whisper+LLM 경로)",
    "연속 저장 시 재생성 횟수·지연(코얼레싱 부재 M-4) 실측",
    "태그 추천 클릭이 라이브에서도 Tag를 만들지 않는지(네트워크 탭으로 POST /tags 0건 확인)",
    "태그 본체 삭제 confirm의 건수 표시가 실제 _count와 일치하는지"
  ]
}
```

### 13. 최종 판정 — ~~CONDITIONAL_PASS~~ → **§15에서 PASS로 갱신**(Critical 0 / High 1 / Medium 4 / Low 3 — 감사 시점 기준)

**코드 레벨만 보면 PASS다.** 이번 라운드의 핵심 계약 5개 — ① 읽기 시점 버전 스탬프의 race
안전성 ② AC-B3(화자명이 버전을 올리지 않음) ③ suggest 불변식 ④ 세그먼트 PATCH IDOR 차단
⑤ 재생성 직렬화(교착·기아 없음) — 를 전부 코드로 직접 확인했고, 그중 3개는 뮤테이션으로
테스트가 진짜 가드임까지 검증했다. 공유 파일 충돌도 없다. 설계 §4-2/§4-3 모순에 대한
developer의 재정(AC-10 근거)도 타당하다.

**CONDITIONAL로 내리는 유일한 사유는 H-1**이다 — 스키마 미적용 상태에서 배포 디렉터리가 이미
신 코드로 갱신돼, **라이브 프로세스가 현재 DB와 비호환인 코드를 들고 있다**(직접 프로브로 확인).
데이터 손실 위험은 없고 Transcript 0행이라 실사용 영향도 사실상 없지만, 재기동/신규 요청 시
500이 나는 상태를 '통과'로 부를 수는 없다.

**QA 진행 조건**: Critical 0이므로 QA 단계 진행을 막지 않는다. 다만 **`db push` 적용 전에는
라이브 스모크가 의미 없다** — Leader가 (1) db push → (2) 컬럼 확인 → (3) pm2 reload 순으로
적용한 뒤 QA에게 위 `high_risk_areas`를 넘길 것.

**해제 조건(CONDITIONAL → PASS)**:
1. ~~**[필수]** H-1 — `db push` 적용 + 녹음 상세 조회가 정상 응답하는지 확인.~~ → **✅ 충족(2026-08-27, Reviewer 독립 재확인).** 아래 §14 참조.
2. **[필수]** M-2 — kbSync.ts 주석 갱신(코드 변경 없음, 5분).
3. **[필수]** M-3 — vault stale 콜아웃 추가 **또는** staleness.ts 주석의 'vault 공용' 범위 정정.
4. **[권고]** M-1 — AC-6 테스트에 checkAndCharge 구간 케이스 1건 추가(5줄).
5. **[이월 가능]** M-4·L-1은 [[task-014-live-browser-e2e]] 실측 후 판단, L-2·L-3은 정리 작업.


### 14. 후속 조치 확인 (Leader 회신 반영, 2026-08-27)

Leader 보고를 인용하지 않고 **읽기 전용으로 직접 재확인**한 결과다.

#### H-1 — ✅ **해소 확인. 해제 조건 1번 충족.**

| 확인 항목 | 실측 결과 |
|---|---|
| 라이브 DB 컬럼 실존 | `Transcript.contentVersion` `int(11) NOT NULL default 0` / `Analysis.transcriptVersion` `int(11) NULL` / `TranscriptSegment.editedAt` `datetime(3) NULL` — **3종 전부 존재** |
| 데이터 무손상 | `Transcript` 0행 · `TranscriptSegment` 0행 · `Analysis` 0행 (push 전과 동일 — 파괴적 변경 없음) |
| **배포본 클라이언트 재프로브** | `~/.node-local/voicevault`의 Prisma 클라이언트로 `transcript`/`analysis`/`transcriptSegment` 조회 → **`DEPLOYED_CLIENT_PROBE_OK`**. 감사 시점의 `The column voicevault.Transcript.contentVersion does not exist` 에러가 **재현되지 않는다** |
| 라이브 앱 | `/login` 200 (pm2 `voicevault` 재기동 없이 확인) |

**pm2 reload 이전에도 이미 안전하다** — 컬럼이 추가된 뒤에는 신 클라이언트(새 컬럼 SELECT)와
구 클라이언트(구 컬럼만 SELECT) **양쪽 모두 정상 동작**하기 때문이다. 즉 비호환 창이 닫혔고,
reload는 새 기능(편집 UI·태그 UI)을 실제로 노출시키기 위한 단계로 성격이 바뀌었다.
Leader가 사전에 `Transcript` 0행을 재확인하고 적용한 절차도 적절했다.

#### L-3 — ✅ **출처 확인 완료, 종결(코드 변경 불요)**

`ecosystem.config.js`의 whisper venv 경로 변경은 **Leader의 whisper-service 기동 작업
(2026-08-27) 산출물**이며 배포 포함이 의도적임을 확인했다. Phase 0 주석이
"venv 경로는 배포 시 실측 후 채운다"고 **비워둔 자리를 채운 것**이라 설계 의도와도 일치한다
(변경 전후 주석을 직접 대조). 위 이슈 JSON의 L-3 항목에 `status: RESOLVED_NO_CHANGE_NEEDED`와
`resolution`을 기록했다.

> 판정 규율은 유지한다 — "담당자 보고 목록에 없는 변경이 배포에 섞여 나간다"는 지적 자체는
> 출처가 무엇이든 제기되어야 한다. 이번 건은 그 대조가 **정상 변경임을 확인해준** 사례다.

#### M-2 / M-3 / M-1 — developer 배정 접수, 재검증 대기

- **M-3에 대한 Leader 판단((a) vault 콜아웃 추가 권장)에 동의한다** — 지식저장소가 이 앱의
  핵심 산출물이라는 근거가 M-3 리스크 서술("Obsidian 사용자는 어긋남을 알 수 없다")과 정확히
  같은 지점을 가리킨다. (b)로 선회할 경우에도 `staleness.ts` 주석의 "vault 공용" 문구 정정은
  **여전히 필수**다(주석이 코드보다 강한 약속을 하는 상태를 남기지 않는다).
- **재검증 시 중점**(Leader 요청 반영):
  1. 해제 조건 1~4 충족 여부 전건 재확인.
  2. **M-3를 (a)로 갔을 때 기존 noteBuilder 계약 무손상 여부** — 특히
     `noteBuilder.test.ts`(선별이 끝난 `analyses` 배열을 직접 넘겨 렌더 결과를 비교하는
     순수 렌더러 테스트)가 깨지지 않는지, `buildRecordingNote`의 입력 계약에 stale 판정에
     필요한 필드(`transcriptVersion` + 현재 `contentVersion`)를 **어떻게** 넘기는지
     (렌더러 시그니처 변경 → 기존 호출부·테스트 전파 범위)를 본다.
     선별 로직을 DB 래퍼(`noteBuilderUnlocked`)에 두어 렌더러 계약을 지킨 AC-14의 전례가
     있으므로, stale 콜아웃도 같은 원칙(렌더러는 "표시 여부"만 받고 판정은 래퍼에서)으로
     들어왔는지 확인한다.
  3. **M-1 보강 후 뮤테이션 재실행** — `transcriptVersion`을 create 시점 재조회로 바꿨을 때
     실제로 RED가 되는지(=M3a 변종이 이번엔 잡히는지)를 Reviewer가 직접 재현한다.
  4. 전체 회귀 4종(tsc/eslint/jest/build) 독립 재실행 + 뮤테이션 원복 해시 대조.


---

### REV-015 2라운드 후속 수정 (M-1/M-2/M-3)

> 2026-08-27, developer(dev-fix2). 대상은 REV-015-2R 해제 조건 중 **M-2·M-3(필수) + M-1(권고)**
> 셋뿐이다. **H-1(db push)·pm2 reload는 Leader 담당이라 손대지 않았고**, `prisma/schema.prisma`·
> `ecosystem.config.js`도 건드리지 않았다(git diff로 확인 — 아래 "변경 파일"이 전부다).

#### M-2 [필수] · `kbSync.ts` 주석을 진짜 근거로 갱신 — 코드 변경 0줄

옛 주석은 orphan 정리 생략의 근거를 **"이 프로젝트에는 전사를 재생성·수정하는 경로가 없다"**로
단언했는데, IMP-002가 정확히 그 경로(`PATCH /api/recordings/[id]/segments/[segmentId]`)를
만들어 **거짓이 됐다**. 주석을 실제 안전 근거로 교체했다:

- **진짜 근거 = 청크 경계의 텍스트 비의존성**(Analyst §1 실측). `kbChunk.ts`의
  `groupSegmentsIntoWindows`는 flush 여부를 `(seq, startSec, endSec)`으로만 판단하고 `text`
  내용은 보지 않는다 → 텍스트·화자만 고치는 한 청크 수·경계·point ID
  (`makeKbPointId(sourceType, sourceId, chunkIndex)`)가 전부 불변 → 삭제 없는 순수 재업서트만으로
  KB가 수렴한다.
- **그 전제의 성립 조건을 명시**했다 — 수정 범위가 `text`·`speakerId` 둘로 제한돼 있고 라우트가
  `seq`/`startSec`/`endSec`·분할·병합·삭제·추가를 400으로 거부한다는 사실이 전제다.
- **⚠️ 경고를 못 보고 지나칠 수 없게 배치**했다: "세그먼트 분할·병합·삭제·추가, 시각 수정,
  재전사 중 **어느 하나라도** 허용하면 청크 수가 줄어 이전 chunkIndex point가 Qdrant에 orphan으로
  남고 Ask가 **이미 사라진 문장을 계속 인용**한다 → 그 기능을 추가하는 사람이 `syncKnowledgeSourceToKb`와
  동일한 정리를 반드시 함께 넣을 것"을 별도 문단으로 분리하고, 불변식 회귀 테스트 경로
  (`lib/ai/__tests__/kbChunkEditInvariant.test.ts`)까지 적어 후속 개발자가 바로 확인할 수 있게 했다.
- 호출 시점 기술도 갱신했다(분석 DONE 시점 **+ `lib/recordings/derivatives.ts`의 전사·부가정보
  수정 시점**) — 옛 주석은 analyze 라우트만 언급해 이것도 사실과 어긋나 있었다.

#### M-3 [필수] · **(a) 채택 — vault 노트에 stale 콜아웃 추가**

**(a)/(b) 중 (a)를 택했다. 근거:**

1. **지식저장소가 이 앱의 최종 산출물**이다. 전사를 수정하면 노트의 `## 전사 원문`은 **새 텍스트로
   갱신**되는데(파생물 즉시 재생성) 같은 노트의 분석 섹션은 **수정 전 전사 기준** 결과를 그대로
   싣는다. 즉 vault 노트는 "어긋난 두 정보가 나란히 놓인" 상태를 스스로 만들어내는데, 그걸 알려주는
   표식이 화면에만 있었다. Obsidian만 여는 사용자는 구분할 방법이 없다.
2. **구현 난이도·부작용이 낮았다** — 아래 설계 덕분에 순수 렌더러 계약이 커지지 않았고, 기존
   스냅샷 3종(`noteBuilder.test.ts`)은 **한 글자도 갱신하지 않았다**(fixture 헬퍼 1줄만 추가).
   (b)를 택할 만한 비용상 이유가 실제로 없었다.
3. (b)의 주석 정정은 **(a)를 택해도 필요**했으므로(Leader 보충 지시) 어차피 함께 처리했다.

**★ 어떻게 넣었는가 — 판정은 래퍼, 렌더러는 그리기만** (Reviewer 관전 포인트)

AC-14에서 `selectLatestDoneAnalyses`를 순수 렌더러가 아니라 DB 래퍼에 둔 것과 **같은 원칙**을
그대로 따랐다. 렌더러가 `Transcript.contentVersion`을 받아 스스로 판정하게 만들면 `RecordingNoteInput`이
커지고 `noteBuilder.test.ts`의 스냅샷 호출부 4곳(mock1~3 + `minimalInput`)까지 전파된다.

| 층 | 하는 일 |
|---|---|
| DB 래퍼 `noteBuilderUnlocked` | `transcriptContentVersion = recording.transcript?.contentVersion ?? null`을 읽고 **`isAnalysisStale`로 결론까지 낸다** → `staleNotice: { analysisVersion, currentVersion } \| null` |
| 순수 렌더러 `renderAnalysisSection` | `analysis.staleNotice`가 있으면 콜아웃만 그린다. **시그니처 변경 없음(1-arg 그대로)**, DB 재조회 없음 |

- `RecordingNoteInput`에는 **아무 필드도 추가하지 않았다**. `RecordingNoteAnalysisInput`에만
  `staleNotice` 1개가 늘었고, 테스트 쪽 영향은 `analysisInput()` 헬퍼 **한 곳**(`staleNotice: null`)뿐이다.
- 순수 불리언 대신 `{ analysisVersion, currentVersion } | null`을 쓴 이유: Reviewer가 제시한 콜아웃
  문안 자체가 `v{transcriptVersion} → 현재 v{contentVersion})` 두 값을 포함한다. 판정은 여전히
  래퍼에만 있고 렌더러는 받은 값을 문자열에 박기만 하므로 "렌더러가 판정하지 않는다"는 제약은 지켜진다.

**렌더 결과** (`> [!quote]-`·`> [!info]` 관례를 따른 `> [!warning]`):

```markdown
## 회의록

> [!warning] 수정 전 전사 기준 (분석 v1 → 현재 v2)
> 이 분석 이후 전사가 수정됐습니다. 아래 결과는 **수정 전 전사**에서 나온 것이라 이 노트의
> "## 전사 원문"과 어긋날 수 있습니다. 최신 전사 기준 결과가 필요하면 앱에서 다시 분석하세요
> (전사 수정만으로 분석을 자동 재실행하지 않는 것은 LLM 과금·소요시간 때문에 의도된 정책입니다).

### 요약
...
```

콜아웃은 분석 섹션 **머리**(`## {템플릿명}` 바로 다음)에 온다 — 노트를 위에서 읽는 사람이 결과보다
먼저 본다. `> "## 전사 원문"` 줄은 `> "` 로 시작해 마크다운 헤딩으로 파싱되지 않는다(기존
`^## {템플릿명}$` 카운트 단언이 그대로 통과함으로 확인).

**`staleness.ts` 주석 정정도 함께 했다**(Leader 보충 지시 — (a)로 가도 주석이 사실이어야 한다).
"서버 라우트·클라이언트 컴포넌트·vault 렌더" 3곳이라고 주장하던 것을 **실제 소비자 2곳**
(`AnalysisResultPanel.tsx`, `noteBuilder.ts`의 `renderAnalysisSection`)으로 정정하고, **서버 라우트는
판정하지 않는다는 것이 의도된 범위**임을 근거와 함께 명시했다(analyze는 읽기 시점 버전을 스탬프만
하고 자동 재분석을 하지 않으므로 판정 지점 자체가 없다). "소비자가 늘면 이 목록을 갱신할 것"도 남겼다.

#### M-1 [권고] · AC-6 테스트 보강 — **뮤테이션으로 실효성 확인 완료**

구현은 바꾸지 않았다(`analyze/route.ts` md5 불변 — 아래 검증 참조). 테스트만 1건 추가했다:

```ts
;(checkAndCharge as jest.Mock).mockImplementation(async () => { liveContentVersion = 4; return { allowed: true } })
await call()
expect(stamped).toBe(3) // create 시점 재조회(4)가 아니라 읽기 시점(3)
```

기존 2건은 **LLM 실행 구간**만 흔들어서 "완료 시점이 아님"까지만 고정했다. 실제 라우트는
`findUnique → checkAndCharge(과금 DB/네트워크) → analysis.create` 순이라 **그 구간이 create 시점
재조회 변종이 숨는 진짜 창**이다. 테스트 파일 헤더에도 "두 개의 창을 각각 고정한다 — ②만 있으면
①의 변종이 CI를 통과해버린다"를 근거로 남겼다.

#### 뮤테이션 검증 3건 — 전부 실행 후 원복·md5 대조 성공

baseline 7개 파일 해시를 먼저 뜨고, 각 뮤테이션 후 원복 → `md5sum -c` 7/7 "성공"을 확인했다.

| # | 주입한 결함 | 대상 | 결과 |
|---|---|---|---|
| **M3a-재현** | analyze 스탬프를 **create 시점 재조회**로 변경(Reviewer가 생존을 확인했던 바로 그 변종) | `analyze/route.ts` | ✅ **이번엔 잡힘** — 신규 테스트 `AC-6 세그먼트 읽기 → 과금 호출 사이에…` 가 `Expected: 3 / Received: 4`로 RED. **기존 3건은 여전히 전부 통과**(= 보강 전이었다면 생존했다는 증거) |
| V1 | `renderAnalysisSection`의 콜아웃 렌더를 비활성(`if (false && …)`) = M-3 이전 상태 복원 | `noteBuilder.ts` | ✅ 잡힘 — M-3 테스트 3건 RED |
| V2 | 래퍼 판정을 `isAnalysisStale` 없이 "전사가 있으면 항상 stale"로 뒤집음(오탐 방향) | `noteBuilder.ts` | ✅ 잡힘 — `최신 전사 기준 분석에는 콜아웃이 붙지 않는다`·`템플릿별 독립 판정` 2건 RED |

> M3a 재현에서 **기존 3건이 전부 green으로 남은 것**이 핵심이다 — Reviewer의 "AC-6 테스트가 읽기
> 시점을 고정 못한다"는 진단이 정확했고, 추가한 1건이 정확히 그 공백만 메웠음을 같은 실행에서 동시에 보여준다.

#### 변경 파일 (6개 — 이게 전부다)

**수정**
- `src/lib/ai/kbSync.ts` — M-2. **주석만**(실행 코드 0줄 변경)
- `src/lib/recordings/staleness.ts` — M-3. **주석만**(소비자 2곳으로 범위 정정, 서버 라우트 미판정이 의도임을 명시)
- `src/lib/vault/noteBuilder.ts` — M-3. `RecordingNoteAnalysisInput.staleNotice` 추가 + `renderAnalysisSection` 콜아웃 + 래퍼에서 `isAnalysisStale` 판정

**테스트**
- `src/app/api/recordings/[id]/analyze/__tests__/route.test.ts` — M-1 케이스 1건 추가(3 → 4)
- `src/lib/vault/__tests__/noteBuilderLatestAnalysis.test.ts` — M-3 케이스 5건 추가(14 → 19). `analysisRow` 헬퍼가 `transcriptVersion: null`을 0으로 뭉개던 것도 고쳐 레거시 경로를 실제로 태운다
- `src/lib/vault/__tests__/noteBuilder.test.ts` — `analysisInput()` 헬퍼에 `staleNotice: null` 1줄. **기대 전문 스냅샷 3종은 무변경**

**손대지 않은 것**: `prisma/schema.prisma`, `ecosystem.config.js`, `analyze/route.ts`(뮤테이션 후 원복,
md5 일치), pm2 — 전부 Leader 영역.

#### 검증 실행 결과 (NFS 프로젝트 루트에서 직접 실행)

| 명령 | 결과 | 기준선(REV-015-2R) |
|---|---|---|
| `npx tsc --noEmit` | **EXIT=0**, 0 errors | 0 ✅ |
| `npx eslint .` | **EXIT=0**, 0 errors / 0 warnings | 0/0 ✅ |
| `npm test` | **75 suites / 863 passed + 1 skipped = 864**, EXIT=0 | 75 / 857+1 → **+6**(M-1 1건 + M-3 5건), 회귀 0 ✅ |
| `npm run build` | **EXIT=0**, `✓ Compiled successfully in 212ms`, 정적 19/19 생성 | 성공 ✅ |
| `md5sum -c` (뮤테이션 원복) | 7/7 "성공" | — |

#### 남는 항목 (정직 기록)

- **M-4(코얼레싱)·L-1(태그 부착 시 파생물 미재생성)·L-2(상한 상수 중복)** 는 이번 배정 범위 밖이라
  손대지 않았다 — Reviewer 판정대로 [[task-014-live-browser-e2e]] 실측 후 판단 / 정리 작업으로 남는다.
- **L-3(`ecosystem.config.js` 출처)** 는 Leader 변경으로 이미 확인됐다(Leader 지시).
- **vault 콜아웃의 라이브 실확인은 아직 안 했다** — 실제 Obsidian에서 `> [!warning]` 렌더 모양과,
  전사 수정 → 노트 재생성 → 콜아웃 등장까지의 e2e는 [[task-014-live-browser-e2e]] 몫이다. 여기서
  고정한 것은 **노트 파일에 쓰인 마크다운 문자열**까지다(임시 vault 루트에 실제 파일을 쓰고 읽어 검증).

### 15. 후속 수정 재검증 — 최종 판정 **PASS** (2026-08-27)

§14에 명문화한 재검증 중점 4가지 기준으로 **developer 보고를 인용하지 않고 전건 직접 재현**했다.

#### 15-0. 회귀 4종 독립 재실행 — 보고값 4/4 일치

| 명령 | 재실행 결과 | developer 보고 | 판정 |
|---|---|---|---|
| `npx tsc --noEmit` | EXIT=0 | 0 errors | ✅ |
| `npx eslint .` | EXIT=0 | 0-0 | ✅ |
| `npm test` | **75 suites / 863 passed + 1 skipped = 864**, EXIT=0 | 75 / 863+1 | ✅ |
| `npm run build` | EXIT=0, "✓ Compiled successfully" | 성공 | ✅ |

기준선(감사 시점 857+1) 대비 **+6 tests / suite 수 불변** — M-1 1건 + M-3 5건과 정확히 일치하고
**회귀 0건**이다.

#### 15-1. 구현 무변경 해시 대조 — ✅ (Leader 요청 항목)

`analyze/route.ts` = `c43bc3a09063291cbba77ee1825775fa` — **감사 시점 해시와 완전히 동일**하다.
즉 M-1은 테스트만 보강했고 구현에 손대지 않았다는 주장이 사실이다. 함께 무변경이어야 하는
3개도 감사 시점 해시와 일치했다(`context/route.ts` `561b50cc…` / `TagPanel.tsx` `e244d536…` /
`segments/[segmentId]/route.ts` `f5c98503…`). `staleness.ts`만 `5492901e…` → `cf2142ce…`로
바뀌었고 이는 M-3 주석 정정으로 **의도된 변경**이다.

> **감사 방법 주의 (프로세스 관찰, 결함 아님)**: Reviewer가 감사 시점에 남긴 원복 증명 파일
> `scratchpad/baseline.md5`가 **17:29:46에 다른 내용(7개 파일)으로 덮어써져 있었다** — 팀이 같은
> 세션 스크래치패드를 공유하기 때문이다. 피검자와 감사자가 같은 증명 파일 경로를 쓰면 원복
> 증명의 독립성이 약해지므로, 본 재검증은 **Reviewer 자신의 감사 기록에 남은 해시 값**으로
> 별도 파일(`rev-audit-baseline.md5`)을 다시 만들어 대조했다. 결과는 전건 일치라 실질 문제는
> 없었다. 앞으로 Reviewer 원복 증명은 역할별 접두어(`rev-*`)를 붙여 분리할 것을 권고한다.

#### 15-2. ★ M-3 렌더러 계약 무손상 — **✅ 원칙 준수 확인(핵심 항목)**

"판정은 래퍼, 렌더러는 그리기만"이 **실제로** 지켜졌는지 코드로 검증했다:

| 검증 항목 | 결과 |
|---|---|
| `renderAnalysisSection` 시그니처 | `(analysis: RecordingNoteAnalysisInput): string[]` — **1-arg 무변경**(L502), 호출부도 1-arg(L588) |
| 렌더러 내 판정 로직 | 함수 본문 전체를 추출해 `isAnalysisStale`·버전 비교·`prisma`를 검색 → **0건**. 유일한 비교 연산은 기존 `rendered === null`(필드 렌더 로직, stale과 무관) |
| `isAnalysisStale` 호출 위치 | **L863 단 한 곳 = `noteBuilderUnlocked`(DB 래퍼) 내부**. 나머지 등장(L27 import, L204·851·853·854)은 전부 주석 |
| `RecordingNoteInput` 필드 추가 | **0개** — 렌더러 최상위 계약 불변 |
| `RecordingNoteAnalysisInput` 필드 추가 | **1개**(`staleNotice`)뿐 |
| 기존 스냅샷 3종 | **기대값 한 글자도 미변경** — `noteBuilder.test.ts` diff는 fixture 헬퍼 1줄(`staleNotice: null`) + 주석 2줄이 전부(3 insertions / 1 deletion) |
| null 처리 | `transcriptContentVersion == null`(전사 없음) → 콜아웃 미표시. `isAnalysisStale`의 "판정 불가는 stale 아님" 규칙과 일치 |

`staleNotice`를 **optional이 아닌 필수 필드**로 둔 선택도 적절하다 — 모든 생성 지점이 판단을
명시하도록 강제되어 누락이 컴파일 단계에서 잡힌다(그래서 fixture 1줄 수정이 필요했던 것이고,
이는 계약이 느슨해진 것이 아니라 조여진 것이다). 불리언 대신 두 버전 값을 담은 것도 문안이
`v1 → 현재 v2`를 포함하므로 타당하다.

**Reviewer 독립 뮤테이션 2종으로 양방향 고정 확인**:

| 뮤테이션 | 결과 |
|---|---|
| **R-1** 렌더러 콜아웃 비활성(`if (false && analysis.staleNotice)`) | ✅ **3건 RED** — "경고 콜아웃이 붙는다" / "레거시 null은 0으로 간주" / "stale 분석에만 붙는다" |
| **R-2** 래퍼 판정 제거(항상 stale) | ✅ **2건 RED** — "최신 전사 기준 분석에는 붙지 않는다" / "템플릿별 독립 판정" |

즉 **"붙어야 할 때 붙는가"와 "붙지 말아야 할 때 안 붙는가"가 둘 다 고정**돼 있다(한쪽만 있으면
항상-표시/항상-미표시 변종이 CI를 통과한다). 전부 원복 후 `md5sum -c` 3/3 성공.

#### 15-3. M-1 뮤테이션 재현 — **✅ M3a가 이번엔 RED, 기존 3건 green 유지**

감사 때 **생존**했던 M3a 변종(`transcriptVersion`을 `analysis.create` 직전 재조회로 교체)을
동일하게 재주입한 결과:

```
Tests: 1 failed, 3 passed, 4 total
● … › AC-6 세그먼트 읽기 → 과금 호출 사이에 전사가 수정돼도 스탬프는 "읽은 시점" 값이다
  Expected: 3 / Received: 4
```

- **실패한 것은 새로 추가된 1건뿐**이고 **기존 3건은 전부 green**이다 → 과잉 결합이 아니라
  **정확히 그 공백만** 메웠다.
- 추가된 테스트는 `checkAndCharge` mock 안에서 버전을 3→4로 바꿔 **세그먼트 읽기 → 과금 →
  create** 라는 진짜 창을 재현한다. Reviewer가 M-1에서 제시한 방법 그대로다.
- 원복 후 `analyze/route.ts` md5 = `c43bc3a…`(감사 시점과 동일) 재확인.

#### 15-4. M-2 주석 정정 — **✅ 실행코드 0줄, 근거 교체 정확**

- **실행코드 무변경 검증**: `git diff -U0`에서 주석·공백 라인을 제외한 diff가 **무출력**
  (20 insertions / 9 deletions 전부 주석). 파일 md5는 바뀌었지만 실행 경로는 그대로다.
- **근거가 올바르게 교체됐다**: "전사를 수정하는 경로가 없다"(거짓이 된 명제)를 삭제하고,
  진짜 근거인 **"`groupSegmentsIntoWindows`가 flush를 `(seq, startSec, endSec)`으로만 판단하고
  `text` 내용은 보지 않는다"** + "수정 범위가 `text`·`speakerId` 둘로 제한돼 라우트가 나머지를
  400으로 거부한다"로 대체했다. Analyst §1 실측과 일치한다.
- **경고가 별도 문단으로 분리**됐고 내용도 정확하다 — 분할·병합·삭제·추가·시각수정·재전사 중
  **하나라도** 허용하면 orphan point가 남아 "Ask가 이미 사라진 문장을 계속 인용"한다는 귀결까지
  적었고, 대체 조치(`syncKnowledgeSourceToKb`와 동일한 정리)와 불변식 테스트 경로까지 가리킨다.
- 부수 정정도 정확하다 — 호출자 목록에 `lib/recordings/derivatives.ts`(전사·부가정보 수정 경로)를
  추가해 실제 호출 그래프와 일치시켰다.

#### 15-5. staleness.ts 주석 — ✅ 범위 정정 정확

"3곳"이라는 과대 주장을 **실제 소비자 2곳**(`AnalysisResultPanel`, `noteBuilder.renderAnalysisSection`)
으로 좁혔고, **서버 라우트가 판정하지 않는 것이 의도된 범위**임을 근거와 함께 명시했다
("analyze는 읽기 시점 버전을 스탬프만 하고, 전사 수정이 분석을 자동 재실행하지 않으므로 서버가
판정을 내릴 지점 자체가 없다"). Reviewer가 M-3에서 "(b)로 가더라도 필수"라고 못박은 항목이며,
(a)를 채택한 지금은 **주석이 코드와 정확히 일치**한다("소비자가 늘면 목록을 갱신할 것"이라는
유지보수 지침까지 붙어 있다).

#### 15-6. 해제 조건 최종 대조

| # | 조건 | 상태 |
|---|---|---|
| 1 | **[필수]** H-1 `db push` 적용 + 정상 응답 | ✅ 충족(§14 — 컬럼 3종 실존, 배포본 클라이언트 프로브 OK) |
| 2 | **[필수]** M-2 kbSync 주석 갱신 | ✅ 충족(§15-4 — 실행코드 0줄, 근거·경고 정확) |
| 3 | **[필수]** M-3 vault stale 처리 또는 범위 정정 | ✅ 충족 — **(a) 채택**, 렌더러 계약 무손상 + 양방향 뮤테이션 고정(§15-2), 주석 정정도 병행(§15-5) |
| 4 | **[권고]** M-1 AC-6 테스트 보강 | ✅ 충족 — M3a가 RED로 전환, 기존 3건 green(§15-3) |
| 5 | **[이월]** M-4·L-1·L-2 | 이월 유지(합의) · **L-3은 §14에서 종결** |

#### 15-7. 최종 판정 — ✅ **PASS** (Critical 0 / High 0 / Medium 0 미해소 / Low 2 이월)

필수 3건 + 권고 1건이 **전부 충족**됐고, 그중 어느 것도 구현 회귀를 만들지 않았다
(회귀 0건, 무변경이어야 할 파일 4개의 해시가 감사 시점과 동일). 특히 M-3는 Reviewer가 제시한
2층 구조 원칙을 **문자 그대로** 지켰고, 그 준수 여부를 뮤테이션 양방향으로 확인했다.

**남은 이월 항목**(배포 차단 사유 아님): M-4(재생성 코얼레싱 부재 — 정합성 안전, 성능 판단),
L-1(태그 부착·해제가 파생물 재생성 미트리거), L-2(`MAX_SEGMENT_TEXT_CHARS` 중복 정의).
전부 [[task-014-live-browser-e2e]] 또는 후속 정리 라운드 대상이다.

**→ QA 단계 진행 가능.** QA에게 넘길 `high_risk_areas`는 §12 JSON 그대로이며, M-3 (a) 채택으로
**"vault 노트에 stale 콜아웃이 실제로 찍히는지"** 1건을 추가 권고한다(현재 mock 검증만 있고
실제 Obsidian 파일로는 미확인 — [[task-014-live-browser-e2e]]).
**pm2 reload는 QA PASS 후 진행하면 된다** — §14에서 확인했듯 db push 완료로 비호환 창은 이미
닫혔으므로 reload는 장애 회피가 아니라 신기능 노출이 목적이다.


---

## QA 검증 결과 (task-015 2라운드 — IMP-002/002b/005)

> 2026-08-27 17:39~17:48 KST, qa. **대상은 2라운드(IMP-002 / IMP-002b / IMP-005)뿐**이다 —
> 위 `## QA 검증 결과 (task-015)`(1라운드 IMP-001/003/004/006/007)는 종결된 기록이라
> 재검증하지 않았고 한 글자도 고치지 않았다. 아래는 전부 **내가 직접 실행한 명령과 그 실제
> 출력**이며, 실행할 수 없었던 항목은 §7에 "실행 불가 — 사유"로 남겼다(task-009 위조 사건
> 이후의 팀 규율).
>
> **환경 전제**: pm2 `voicevault` 재기동 금지(Leader 담당) · 프로덕션 코드 수정 금지(역할 계약) ·
> 라이브 DB 파괴적 테스트 금지. 이 세 제약이 §7의 미실행 항목을 결정했다.

### 0. 프로덕션 코드 무변경 증명 (QA가 아무것도 건드리지 않았음을 먼저 고정)

검증 전후 `git status --porcelain`이 **완전히 동일**하다(수정 17건 / 미추적 11건, 목록 불변).
QA가 만든 임시 테스트는 **저장소 밖 스크래치패드**(`.../scratchpad/qa-tests/`)에 두고
`jest --roots`로만 실행했다(§6) — `src/` 아래에 파일을 만들지 않았으므로 다른 에이전트의
전체 실행에 섞여 들어갈 여지가 없다(1라운드의 `zz-probe.test.tsx` 사고 재발 방지).

```
$ md5sum "src/app/api/recordings/[id]/segments/[segmentId]/route.ts" \
         "src/app/api/recordings/[id]/context/route.ts" \
         "src/app/api/recordings/[id]/analyze/route.ts" \
         src/lib/recordings/staleness.ts src/components/recording/TagPanel.tsx
f5c9850352ff33d9324b49f5682d50ba  src/app/api/recordings/[id]/segments/[segmentId]/route.ts
561b50cc7be9af23df8755256d350b4d  src/app/api/recordings/[id]/context/route.ts
c43bc3a09063291cbba77ee1825775fa  src/app/api/recordings/[id]/analyze/route.ts
cf2142cee2c5dfc9583d85086846e310  src/lib/recordings/staleness.ts
e244d5366fa530ef256e15510ded6400  src/components/recording/TagPanel.tsx
```

5건 전부 **Reviewer §15-1이 기록한 해시와 자릿수까지 동일**하다 — 즉 Reviewer 재검증 이후
지금까지 구현이 한 바이트도 바뀌지 않았고, 내가 검증한 대상이 Reviewer가 PASS를 준 그 코드다.

### 1. 전체 회귀 독립 재실행 — **4/4 보고값과 일치**

| 명령 | 내가 실행한 실제 결과 | dev/Reviewer 보고값 | 판정 |
|---|---|---|---|
| `npx tsc --noEmit` | `EXIT=0`, 출력 0줄 | 0 errors | ✅ |
| `npx tsc --noEmit --incremental false` (추가) | `EXIT=0`, 출력 0줄, 5초 | — | ✅ |
| `npx eslint .` | `EXIT=0`, 출력 0줄 / **241개 파일 linted, errors 0 · warnings 0** | 0/0 | ✅ |
| `npm test` | **`Test Suites: 75 passed, 75 total` / `Tests: 1 skipped, 863 passed, 864 total`**, `EXIT=0` | 75 / 863+1 | ✅ |
| `npm run build` | `EXIT=0`, `✓ Compiled successfully in 209ms`, `✓ Generating static pages (19/19)` | 성공 | ✅ |

**tsc를 두 번 돌린 이유**: `tsconfig.json`에 `"incremental": true`가 있고 17:30자 `tsconfig.tsbuildinfo`가
남아 있어, 첫 실행(2초)이 캐시 재사용일 수 있었다. `--incremental false`로 **전량 재검사**해도
0 errors임을 확인했고, 그 실행이 기존 tsbuildinfo를 건드리지 않은 것도 md5로 확인했다
(`ebc6ecbf…` 전후 동일). 타입 검사 대상은 `src/` 기준 235개 파일이다.

**eslint도 "0줄 출력 = 실제로 검사했다"를 따로 확인**했다 — `-f json` 결과의 배열 길이가 241이라
파일이 실제로 린트됐다(설정 오류로 0개 파일만 보고 통과한 경우가 아니다).

**추가 회귀 — 직렬 실행(`npx jest --runInBand`)**: `75 passed / 863 passed + 1 skipped`, `EXIT=0`.
병렬(2.85s)과 직렬(8.39s) 결과가 동일하므로 **스위트 간 순서 의존·전역 상태 누수가 없다**.
이번 라운드가 `global.__VV_TMP_VAULT_ROOT__`·모듈 mock을 여러 스위트에서 쓰기 때문에 별도로 확인했다.

**skip 1건의 정체**: `src/lib/knowledge/__tests__/fileParse.test.ts › …유효한 PDF에서 텍스트를 추출한다`
(unpdf 실경로, "수동 검증 완료·Jest 자동화 제외" 주석 있음). **이번 라운드와 무관한 기존 항목**이다.

**빌드 라우트 등록 확인**(`npm run build` 출력 원문에서 발췌):
```
├ ƒ /api/recordings/[id]/segments/[segmentId]
├ ƒ /api/recordings/[id]/tags
├ ƒ /api/recordings/[id]/tags/[tagId]
├ ƒ /api/tags
├ ƒ /api/tags/[id]
├ ƒ /api/tags/suggest
├ ƒ /tags
```

### 2. 항목↔테스트 대응 — **파일 목록이 아니라 테스트 이름 단위로 매핑했다**

1라운드에서 "파일 목록만 보고 커버리지를 판정"한 전례가 있어, `jest --json`으로 **864개 테스트의
`fullName`을 전부 뽑아** 항목별로 대응시켰다(파일 존재 여부가 아니라 단언 이름 기준).

```
$ npx jest --json --outputFile=<scratch>/qa2-all.json
numTotalTestSuites 75 passed 75 failed 0
numTotalTests 864 passed 863 skipped 1 failed 0
```

**IMP-002 (전사 세그먼트 수정) — 대응 테스트 실존, AC-1~14 전건 커버**

| AC | 대응 테스트(실제 이름) | 건수 |
|----|---|---|
| AC-1 fullText 동기성 | `AC-1 fullText는 수정과 같은 트랜잭션 안에서 전 세그먼트 seq순으로 다시 계산된다` | 1 |
| AC-2 청크 불변식 | `kbChunkEditInvariant.test.ts` — 텍스트/화자 수정 시 경계 불변 + **시각 수정은 실제로 흔들린다(대조군)** | 5 |
| AC-3 KB 재업서트 | `수정 전후 point ID 집합이 완전히 동일하고, 삭제는 한 번도 호출되지 않는다` 외 | 4 |
| AC-4 vault 재생성 | `AC-4 "## 전사 원문" 블록은 실행 시점의 DB 세그먼트를 그대로 담는다` / `DONE 분석이 없는 녹음은 no-op` | 2 |
| AC-5 stale 판정 | `staleness.test.ts` 6 + `AnalysisStaleBadge.test.tsx` 3(레거시 null 포함) | 9 |
| AC-6 실행 중 race | `AC-6 LLM 실행 도중…` + **`AC-6 세그먼트 읽기 → 과금 호출 사이에…`(M-1 보강분)** | 2 |
| AC-7 자동 재분석 금지 | `AC-7 수정은 LLM 호출·과금을 전혀 유발하지 않는다` + `마운트만으로는 analyze를 호출하지 않는다` | 2 |
| AC-8 범위 제한 | seq/startSec/endSec/id/transcriptId 400, 빈문자·공백·5,001자·타 녹음 speakerId 400, **정확히 5,000자는 허용** | 14 |
| AC-9 소유권 | 4건(§3에서 별도 정밀 검증) | 4 |
| AC-10 상태 게이트 | UPLOADED/TRANSCRIBING/FAILED 409, progressPct<100 409, 전사 없음 409, **ANALYZING 허용** | 6 |
| AC-11 MindMap 전파 | `stale 분석에 연결된 마인드맵도 stale` / `analysisId 끊긴 고아는 "원본 분석 없음"` | 2 |
| AC-12 직렬화 | `derivatives.test.ts` — 락 키 분리·겹침 차단·타 녹음 비차단·실패 격리 | 6 |
| AC-13 Qa 이력 불변 | `AC-13 기존 Qa 대화 이력(citations)을 사후 재작성하지 않는다` | 1 |
| AC-14 렌더 개정 | `selectLatestDoneAnalyses` tie-break 3단 + 입력순서 보존 + **DB row 미삭제** | 10 |

**IMP-002b (context 트리거) — 별개 스위트로 실존**
`src/app/api/recordings/[id]/context/__tests__/route.test.ts` 6건: AC-B1(화자명 저장 후 트리거) /
AC-B2(topic·purpose·issues 저장 후 트리거) / **AC-B3 2건**(contentVersion 미증가 · LLM·과금 미유발) /
타 사용자 404 / 재생성 실패해도 저장 성공. 파생물 **내용** 쪽 AC-B1·B2는
`noteBuilderLatestAnalysis.test.ts`(프론트매터·info 콜아웃·전사 블록)와
`kbSyncRecordingEdit.test.ts`(청크 접두·`metadata.speakerNames`)가 따로 고정한다.

**IMP-005 (태그 UI) — 신규 3 스위트 21건 + 기존 2 스위트 보강**
`TagPanel.test.tsx` 8(★ 불변식 포함) / `tags/__tests__/page.test.tsx` 10 /
`tags/_lib/__tests__/deleteConfirm.test.ts` 3 / `MainNav.test.tsx`에 `태그` 링크 단언
(`expect(screen.getByRole('link', { name: '태그' })).toHaveAttribute('href', '/tags')`) /
`RecordingDetail.test.tsx`에 `태그 패널(task-015 IMP-005)을 상세 화면에 렌더링한다` 1건.

**M-3(vault stale 콜아웃) 대응 테스트도 실존**: `noteBuilderLatestAnalysis.test.ts`에 `M-3 …` 5건.

> **판정**: IMP-002 / IMP-002b / IMP-005 **세 항목 모두** 이름으로 식별 가능한 대응 테스트가
> 실재하며, 설계 수용 기준 **AC-1~14 · AC-B1~B3 17개 전건**에 최소 1건씩 매핑된다. 매핑되지
> 않은 AC는 없다.

### 3. IMP-002 핵심 계약 — 소유권 / 상태 집합 / contentVersion 연동

#### (a) ★ 소유권 — "자기 recordingId + 남의 segmentId → 404"를 **DB가 실제로 만드는 SQL**로 확인했다

라우트는 2단 방어다(`segments/[segmentId]/route.ts:84-93`, `:137-141`):

1. `recording.findFirst({ where: { id, userId: session.user.id } })` → 없으면 404
2. 갱신 쿼리 자체에 체인 스코프:
   `updateMany({ where: { id: segmentId, transcript: { recordingId: id, recording: { userId } } } })`
   → `updated.count === 0`이면 트랜잭션이 `null`을 반환하고 **404 + 재생성 미트리거**

문제는 "2단계 where가 **정말** 남의 세그먼트를 배제하는가"인데, 테스트는 mock이라 where **객체
모양**만 단언한다. 그래서 QA가 **같은 where를 실제 Prisma 클라이언트에 태워 생성되는 SQL을
읽기 전용으로 뽑았다**(SELECT라 DB를 변경하지 않는다):

```
$ node --env-file=.env <scratch>/qa2-db-probe.mjs     # findMany + $on('query')
rows = []
SQL[0] SELECT `voicevault`.`TranscriptSegment`.`id` FROM `voicevault`.`TranscriptSegment`
  LEFT JOIN `voicevault`.`Transcript` AS `j0` ON (`j0`.`id`) = (`voicevault`.`TranscriptSegment`.`transcriptId`)
  LEFT JOIN `voicevault`.`Recording`  AS `j1` ON (`j1`.`id`) = (`j0`.`recordingId`)
  WHERE (`voicevault`.`TranscriptSegment`.`id` = ?
     AND (`j0`.`recordingId` = ? AND (`j1`.`userId` = ? AND (`j1`.`id` IS NOT NULL))
     AND (`j0`.`id` IS NOT NULL)))
```

`j1.userId = ?`가 **JOIN 조건으로 실제 SQL에 들어간다** — 즉 자기 recordingId를 넣어 1단계를
통과하더라도, 남의 세그먼트는 `j1.userId` 불일치로 매칭 0건이 되어 `count === 0` → 404다.
`(startSec/endSec 없이) 세그먼트 id 하나만 믿는 경로가 없다`는 계약이 DB 레벨에서 성립한다.
**Prisma의 where 객체가 조인 술어로 컴파일된다는 것까지 실측한 것이라, mock 단언보다 한 겹
아래에서 확인한 결과다.** (라이브 행을 만들어 실제 401/404 응답까지 보는 것은 §7-2 참조 — 불가.)

부가 확인: `speakerId` 재할당도 `recording.speakers.some(s => s.id === speakerId)`로 같은 녹음의
화자만 허용한다(`:122-124`) — 남의 화자 표시명이 전사·vault·KB로 새는 경로가 없다.

#### (b) 편집 허용 상태 집합 — **서버·클라이언트가 정확히 서로의 여집합**

```
$ sed -n '57p' "src/app/api/recordings/[id]/segments/[segmentId]/route.ts"
const EDITABLE_STATUSES = new Set(['TRANSCRIBED', 'ANALYZING', 'ANALYZED'])

$ grep -n isTranscribed "src/app/(main)/recordings/[id]/RecordingDetail.client.tsx"
146:  const isTranscribed = data.status !== 'UPLOADED' && data.status !== 'TRANSCRIBING' && data.status !== 'FAILED'
190:      {isTranscribed && data.transcript && (
```

서버 허용 = {TRANSCRIBED, ANALYZING, ANALYZED}, 화면 노출 = 그 여집합의 부정 — **두 게이트가
어긋나지 않는다**. 실행 검증도 6건이 붙어 있다(UPLOADED/TRANSCRIBING/FAILED 409 · progressPct<100
409 · 전사 없음 409 · **ANALYZING은 허용**). 설계 §4-2/§4-3 모순을 AC-10 근거로 재정한
결론(Leader 승인)과 코드가 일치한다.

- **관찰(결함 아님, Low)**: 서버는 `progressPct !== 100`도 409로 막는데 화면 게이트는 `status`만
  본다. `status==='TRANSCRIBED'`인데 `progressPct<100`인 이례적 상태에서는 편집 UI가 보이고
  저장 시 409("전사가 아직 완료되지 않았습니다")를 받는다. 서버가 최종 방어선이라 데이터
  위험은 없고 오류 문구도 정확해서 결함으로 올리지 않는다 — 파이프라인이 그 조합을 만들면
  안 되는 상태라는 점만 기록해 둔다.

#### (c) `contentVersion` 증가와 stale 배지 연동 — 경로 전체를 코드로 이어 확인

```
$ grep -rn "contentVersion" src/ --include=*.ts --include=*.tsx | grep -v __tests__
  … (쓰기는 단 한 줄) …
  src/app/api/recordings/[id]/segments/[segmentId]/route.ts:154:  data: { fullText, contentVersion: { increment: 1 } },
```

- **증가 지점은 저장소 전체에서 1곳뿐**이고, 트랜잭션 안에서 `fullText` 재계산과 **같이** 커밋된다.
- 응답에 `contentVersion` + `staleAnalysisCount`가 실린다(`:174`). stale 집계는
  `OR: [{ transcriptVersion: null }, { transcriptVersion: { not: … } }]`로 **레거시 NULL 행을 명시적으로
  포함**한다 — SQL의 `NOT (col = X)`가 NULL에서 NULL로 평가돼 빠지는 함정을 피한 것이 맞다.
- 화면 연동 배선도 끊긴 곳이 없다:
  `TranscriptEditor onSaved → setReloadKey → 상세 재조회 → data.transcript.contentVersion →
  <AnalysisResultPanel transcriptContentVersion=…> → isAnalysisStale → 배지`
  (`RecordingDetail.client.tsx:202,219`). 상세 GET이 `include`(select 아님)라 신규 컬럼 3종이
  자동으로 응답에 실리는 것도 확인했다(`api/recordings/[id]/route.ts:30-37`).
- `isAnalysisStale` **소비자 전수 grep 결과 정확히 2곳**(`AnalysisResultPanel.tsx:214`,
  `noteBuilder.ts:863`) — `staleness.ts` 헤더 주석이 주장하는 "실제 소비자 2곳"과 일치한다
  (M-3 주석 정정이 사실임을 QA도 독립 확인).

### 4. IMP-002b — AC-B3(이번 라운드의 핵심 경계선) **성립**

```
$ grep -nE "prisma\.[a-zA-Z]+\.[a-zA-Z]+" "src/app/api/recordings/[id]/context/route.ts"
45:  const recording = await prisma.recording.findUnique({ where: { id }, select: { id: true, userId: true } })
57:  await prisma.recording.update({
74:      await prisma.speaker.updateMany({

$ grep -n "transcript" "src/app/api/recordings/[id]/context/route.ts"
(주석 라인 외 실행코드 0건 — `prisma.transcript` 참조 자체가 없다)
```

- context 라우트가 만지는 모델은 `Recording`과 `Speaker` **둘뿐**이다. `Transcript`를 아예
  참조하지 않으므로 `contentVersion`을 올릴 수단 자체가 없다 → **AC-B3 구조적으로 성립**.
- 실행 검증도 2건이 이를 고정한다(`AC-B3 contentVersion을 올리지 않는다 — Transcript를 아예
  건드리지 않는다`, `AC-B3 LLM 호출·과금을 유발하지 않는다`). 둘 다 green.
- 재생성 트리거는 붙어 있다(`:84 regenerateRecordingDerivatives(id, …)`), 즉 **"파생물은 갱신하되
  분석 stale 배지는 띄우지 않는다"**는 경계가 코드에 그대로 있다.
- 부수 확인(보안): `speaker.updateMany`의 where가 `{ id: speakerId, recordingId: id }`로 **녹음
  스코프까지** 걸려 있어 남의 화자 표시명을 고칠 수 없다(`:74-77`).

**경계선 정리 — 두 경로가 실제로 반대 방향인 것을 확인했다:**

| 조작 | 라우트 | contentVersion | 분석 stale |
|---|---|---|---|
| 세그먼트 text·**speakerId 재할당**(누가 말했는가) | `PATCH /segments/[segmentId]` | **+1** | 뜬다 |
| 화자 **displayName**(표시명)·topic/purpose/issues | `POST /context` | **불변** | 안 뜬다 |

"화자"라는 같은 단어가 양쪽에 나오지만 **재할당(내용)과 표시명(메타데이터)이 다른 라우트로
갈라져 있고 버전 정책도 반대**라는 점이 이 라운드의 핵심이며, 코드가 그대로 그렇게 돼 있다.

### 5. IMP-005 — 추천 클릭 시 부착 POST **0건** 불변식

#### (a) 서버측 — `tags/suggest`에 쓰기 호출이 0건

```
$ grep -nE "prisma\.[a-zA-Z]+\.(create|createMany|upsert|update|updateMany|delete|deleteMany)" src/app/api/tags/suggest/route.ts
(출력 없음)
$ grep -nE "prisma\." src/lib/tags/autoTag.ts
(출력 없음 — DB 접근 자체가 없는 순수 매칭 모듈)
```

#### (b) 클라이언트측 — `loadSuggestions()`에 부착 호출이 없다

`TagPanel.tsx:158-181` 전문 확인: `fetch('/api/tags/suggest', {method:'POST'})` 응답을
`setSuggestions`/`setSelected`에 넣는 것이 전부다. 부착은 `attach()` 한 함수에서만 일어나고
호출자는 `handleAdd`(사용자 제출)·`applySuggestions`(사용자 클릭)뿐이다.

#### (c) ★ 회귀 테스트가 **공허하지 않다**는 것을 QA가 따로 확인했다

`★ 불변식` 테스트는 `attachCalls(fetchMock)`(= `/api/recordings/rec-1/tags` + `method:'POST'`만
필터)이 `toHaveLength(0)`임을 단언한다. **필터 헬퍼가 항상 0을 반환하도록 망가져 있으면 이
단언은 의미가 없는데**, 같은 파일의 다른 테스트가 동일 헬퍼로 `toHaveLength(1)`을 단언하고
본문까지 검사한다(`bodyOf(attachCalls(fetchMock)[0])` → `{ tagIds: ['t-plan'] }`). 즉 헬퍼는
실제로 부착 호출을 잡아낸다 — **0건 단언이 진짜 0건을 의미한다.** 여기에 같은 테스트가
`suggest`가 POST로 호출됐음과 exact 후보만 기본 선택됨을 함께 단언하므로 "아무 일도 안 일어나서
0건"이 아니라 "추천은 됐는데 부착만 0건"임이 고정된다.

#### (d) 확인 다이얼로그 비대칭 — **Leader 확정 설계 결정이므로 결함으로 올리지 않는다**

전제만 재확인했다. 저장소 전체 `confirm(` 사용 지점 grep 결과 `/tags` 삭제에는
`window.confirm(buildTagDeleteConfirmMessage(tag.name, tag._count))`가 있고(`tags/page.tsx:145`),
`TagPanel`의 해제(×)에는 없다(`TagPanel.tsx:139-153`). 해제 API 본문은
`prisma.recordingTag.deleteMany({ where: { recordingId: id, tagId } })` **한 줄**로 링크만 끊으므로
즉시 재부착으로 원복 가능 — "되돌릴 수 없는 삭제에만 confirm"이라는 취지에 부합한다.
소유권도 확인함(`findUnique` → `userId` 불일치 404).

부가 확인: `GET /api/tags`의 `_count`는 `where: { userId: session.user.id }`와 **같은 쿼리 안**의
관계 카운트라 테넌트 경계 변화가 없다(`api/tags/route.ts:24-27`).

### 6. ★ vault stale 콜아웃 — **실제 마크다운 파일을 디스크에 생성해 원문을 확인했다**

Reviewer가 "현재 mock 검증만 있고 실제 Obsidian 파일로는 미확인"이라며 QA에 넘긴 항목이다.
**절반은 여기서 해소했고, 절반은 task-014로 남는다.**

먼저 사실관계 정정 — `noteBuilderLatestAnalysis.test.ts`는 순수 문자열 mock이 아니다.
`@/lib/db`와 `../paths`만 mock하고 **렌더·파일 쓰기는 실제 구현 그대로** 임시 디렉터리에
실행한 뒤 읽어 본다. 다만 그 파일은 `afterEach`에서 지워져 **사람이 원문을 본 적이 없었다.**

그래서 QA가 **저장소 밖**(`<scratch>/qa-tests/vaultCalloutDump.test.ts`)에 덤프용 스위트를 만들어
`npx jest --roots <scratch>/qa-tests --rootDir .`로 실행하고, 실제 `noteBuilder()`가 쓴 `.md`를
스크래치패드로 복사했다. **프로덕션 코드·저장소 파일은 한 줄도 건드리지 않았다**(§0의 git status 동일).

```
$ QA_DUMP_DIR=<scratch>/notes npx jest --roots <scratch>/qa-tests --rootDir .
Test Suites: 1 passed, 1 total
Tests:       3 passed, 3 total
```

**실제로 디스크에 쓰인 노트 전문**(`주간 회의-rec1.md`, 분석 v1 / 현재 v2):

```markdown
---
title: "주간 회의"
recordingId: rec1
created: 2026-08-27T09:00
updated: 2026-08-27T09:00
durationSec: 120
topic: "분기 목표"
purpose: "합의"
templates:
  - meeting
speakers:
  - "김대표"
tags:
  - type/recording
  - template/meeting
---

> [!info] 회의록 · 2026-08-27 09:00 · 02:00 · 화자 1명 (김대표)
> 주제: 분기 목표 · 목적: 합의 · 이슈: 일정 지연

## 회의록

> [!warning] 수정 전 전사 기준 (분석 v1 → 현재 v2)
> 이 분석 이후 전사가 수정됐습니다. 아래 결과는 **수정 전 전사**에서 나온 것이라 이 노트의
> "## 전사 원문"과 어긋날 수 있습니다. 최신 전사 기준 결과가 필요하면 앱에서 다시 분석하세요
> (전사 수정만으로 분석을 자동 재실행하지 않는 것은 LLM 과금·소요시간 때문에 의도된 정책입니다).

### 요약

수정 전 전사에서 뽑은 요약

## 전사 원문

> [!quote]- 전체 전사 (1개 세그먼트)
> **김대표** [00:00-00:03] 정정된 첫 문장입니다
```

세 시나리오 전부 실파일로 확인:

| 시나리오 | 실제 파일 내용 | 판정 |
|---|---|---|
| 분석 v1 / 현재 v2 (stale) | `> [!warning] 수정 전 전사 기준 (분석 v1 → 현재 v2)` — `## 회의록` **바로 다음 줄**, 결과보다 먼저 읽힌다 | ✅ |
| 분석 v2 / 현재 v2 (fresh) | `warning` 문자열 **0건**, `## 회의록`·`## 전사 원문` 헤딩 구조는 동일 | ✅ |
| 레거시(`transcriptVersion=null`) / 현재 v1 | `> [!warning] 수정 전 전사 기준 (분석 v0 → 현재 v1)` — `?? 0` 폴백이 실제 파일에도 그대로 반영 | ✅ |

**함께 확인된 것(AC-B1/B2의 결과물 측면)**: 같은 파일에서 화자 표시명 `김대표`가 **frontmatter
`speakers`와 "전사 원문" 블록 양쪽**에, `topic/purpose`가 frontmatter와 info 콜아웃 양쪽에
찍혔다 — IMP-002b가 재생성으로 전파하려는 값들이 노트의 어디에 들어가는지가 실물로 확인됐다.

**남는 절반(task-014 이월)**: ① 실제 Obsidian 앱에서 `> [!warning]` 콜아웃이 어떻게 보이는지(육안)
② 라이브 앱에서 전사 수정 → 트리거 → **실제 `knowledge-vault/`** 에 노트가 생기는 e2e.
②가 불가능한 이유는 명확하다 — 실 vault 루트가 **아직 존재하지 않는다**:
```
$ ls -la knowledge-vault/
ls: 'knowledge-vault/'에 접근할 수 없음: 그런 파일이나 디렉터리가 없습니다
```
(`VAULT_ROOT = /home/.../VoiceVault/knowledge-vault`, `paths.ts:12`) — 녹음이 0건이라 노트가
한 번도 만들어진 적이 없기 때문이다. 데이터를 만들어야만 확인되므로 §7-2와 같은 사유로 불가.

### 7. 실행 불가 항목 (정직 기록)

1. **라이브 HTTP로 신규 라우트 검증 — 불가(pm2가 구 빌드)**
   1라운드의 "405 vs 401" 판별법을 그대로 써서 **구 빌드임을 실측으로 확정**했다:
   ```
   PATCH /api/recordings/rec-x/segments/seg-y -> 404   ← 신규 라우트가 없다(있으면 401)
   GET   /api/recordings/rec-x/context        -> 405   ← 기존 라우트는 있다(POST 전용)
   GET   /api/tags                            -> 401
   GET   /login                               -> 200
   ```
   `pm2 jlist`: `voicevault` 기동 15:35:47 < 이번 빌드. **pm2 재기동은 Leader 담당이라 하지
   않았고**, 따라서 **이 라운드의 어떤 판정도 라이브 HTTP 결과를 근거로 삼지 않았다.**
   (참고: whisper-service는 정상 — `{"status":"ok","whisperLoaded":true,"diarizationLoaded":false}`.)

2. **라이브 데이터로 IDOR·전사수정 e2e 재현 — 불가(파괴적 테스트 금지 + 0행)**
   읽기 전용 프로브로 확인한 실제 행 수: `recording 0 · transcript 0 · transcriptSegment 0 ·
   analysis 0 · speaker 0 · tag 0 · recordingTag 0 · mindMap 0`. 재현하려면 라이브 운영 DB에
   행을 **생성**해야 해서 금지 범위다. 대신 §3(a)에서 **Prisma가 만드는 실제 조인 SQL**을 떠
   소유권 술어가 DB까지 도달함을 확인하는 것으로 대체했다.

3. **AC-1 후반부(`/api/search` fulltext 실히트)** — 데이터 필요. 이미 [[task-014-live-browser-e2e]]
   이월 확정 항목이라 그대로 둔다.

4. **AC-3의 Qdrant 실업서트/실삭제** — 외부 서비스 + 데이터 필요. mock 검증까지가 이 라운드
   범위임을 developer가 이미 정직하게 기록했고 QA도 그 이상 확인하지 못했다.

5. **M-4(코얼레싱 부재) 실측** — 연속 저장 시 재생성 횟수·지연은 라이브 데이터가 있어야 관측
   가능. Reviewer 판정대로 task-014 이월.

6. **뮤테이션 검증 재실행 — 하지 않았다.** QA 역할 계약이 프로덕션 코드 수정을 금지하고,
   Reviewer가 이미 두 차례(감사 4건 + §15 재검증 3건) 실행 후 md5 원복까지 증명했다. QA는
   대신 **§5(c)의 "헬퍼가 실제로 호출을 잡는지"**처럼 코드 수정 없이 단언의 비공허성을 확인하는
   방법을 썼다. 이 점을 은폐하지 않고 명시한다.

### 8. 도메인 체크리스트 (이번 라운드 변경면 기준)

| 카테고리 | 결과 |
|---|---|
| 인증 | ✅ 세그먼트 PATCH·context POST·태그 라우트 전부 `auth()` 후 401, 미인증 테스트 존재 |
| 권한/IDOR | ✅ 세그먼트 2중 스코프(§3a, 조인 SQL 실측) · speaker 갱신 recordingId 스코프 · 태그 라우트 `userId`/recording 소유 확인 |
| 입력 검증 | ✅ AC-8 14건(타입·빈값·상한 5,000·금지필드·타 녹음 화자) |
| 상태/에지 | ✅ 409 6종 + `updated.count===0` 경합 404 + 전사 없음/0세그먼트 케이스 |
| 민감정보 노출 | ✅ 이번 변경면에 API 키·SMTP·PG 시크릿 경로 없음(변경 파일 전수 대조) |
| 과금 안전 | ✅ 수정·context 저장 모두 `chatCompletion`/`checkAndCharge` 0회 단언 |
| 외부 의존 없이 단독 실행 | ✅ 864건 전부 mock/임시디렉터리 기반, 네트워크 없이 green |
| 지식저장소(vault) | ✅ 실파일 렌더 확인(§6). 실 vault 루트 e2e는 task-014 |

### 9. 판정 — ✅ **PASS (Critical 0 / High 0 / Medium 0 / Low 0)**

**신규 결함 0건.** 이번 라운드에 배정된 6개 검증 축이 전부 통과했다:

1. 회귀 4종 **독립 재실행 4/4 일치**(+ 비증분 tsc·직렬 jest·eslint 파일수 확인이라는 추가 검증도 통과)
2. 항목↔테스트 대응 — **테스트 이름 단위**로 IMP-002/002b/005 및 AC 17건 전건 매핑 확인
3. IMP-002 소유권 — **Prisma가 만드는 실제 조인 SQL**로 "자기 recordingId + 남의 segmentId → 404" 성립 확인
4. IMP-002 상태 집합·contentVersion 연동 — 서버/화면 게이트 정합, 증가 지점 1곳, 배지 배선 무단절
5. IMP-002b AC-B3 — context 라우트가 `Transcript`를 참조조차 하지 않음(구조적 성립)
6. IMP-005 불변식 — 추천 클릭 시 부착 POST 0건(서버·클라이언트·테스트 비공허성 3중 확인)
7. ★ vault stale 콜아웃 — **실제 디스크 마크다운 원문 확보**(stale/fresh/레거시 3종)

미해소 이월 항목은 전부 **이전 라운드에서 이미 합의된 것**들이며(M-4·L-1·L-2 + AC-1 후반부 +
Qdrant 실경로 + Obsidian 육안), QA가 새로 추가하는 차단 사유는 없다.

**Leader 인계 — 다음 단계 권고**
- **pm2 `voicevault` reload 진행 가능.** §14에서 확인된 대로 `db push`로 비호환 창이 닫혔고,
  QA도 컬럼 3종 실존(`Transcript.contentVersion int(11) NOT NULL default 0` /
  `Analysis.transcriptVersion int(11) NULL` / `TranscriptSegment.editedAt datetime(3) NULL`)을
  `information_schema`로 독립 확인했다.
- **reload 직후 최우선 확인 1건**: 녹음 상세 조회가 200이고 응답에 `transcript.contentVersion`이
  실리는지. 지금은 라우트 자체가 없어(404) 확인할 수 없었던 유일한 라이브 항목이다.
- **task-014로 넘길 라이브 실측**은 §7의 1~5번 그대로다.

```json
{ "taskId": "task-015-round2", "status": "DONE",
  "deliverables": ["회귀 4종 독립 재실행", "AC 17건 테스트 매핑", "IDOR 조인 SQL 실측", "vault 콜아웃 실파일 확보"],
  "blockers": [], "risk_level": "LOW" }
```

---

## 최종 요약

(라운드 완료 후 Leader 작성)
