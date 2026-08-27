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
2. **상태 게이트**: `recording.status ∈ {TRANSCRIBED, ANALYZED}` 그리고 `transcript.progressPct === 100`이 아니면 409 — TRANSCRIBING 중에는 파이프라인이 세그먼트를 쓰는 중이라 경합 금지(IMP-001의 TRANSCRIBING 삭제 정책과 대칭).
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

## 최종 요약

(라운드 완료 후 Leader 작성)
