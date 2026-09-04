---
type: task
id: task-031
title: 녹음을 노트북에 넣기 — 업로드 시 선택 + 기존 녹음 이동
status: done
created: 2026-09-04
tags: [type/task, domain/recordings, domain/notebooks]
aliases: [녹음 노트북 지정]
---

# task-031 — 녹음 ↔ 노트북 연결

## 0. 사용자 요청
"노트북을 생성해서 녹음을 추가하려고 하는데 어떻게 할 수 있어?"
→ **현재 불가.** 사용자 선택: 업로드 시 지정 + 기존 녹음 이동 **둘 다**, 노트북 **해제도 허용**.

## 1. 현재 상태 (Leader 실측)

| 위치 | 상태 |
|---|---|
| `GET /api/notebooks/[id]` | `recordings`를 include해 **보여주기만** 한다 |
| `NotebookDetail.client.tsx:146` | "아직 이 노트북에 속한 녹음이 없습니다" — 넣는 수단 없음 |
| `recordings/upload/page.tsx:34-36` | `file`·`title`·`numSpeakers`만 전송. **노트북 선택 UI 없음** |
| `POST /api/recordings:92-101` | **`notebookId`를 이미 받고 소유권 검증까지 한다**(task-011 항목6) |
| `/api/recordings/[id]` | **GET·DELETE만.** 수정 API 자체가 없음 |

즉 **업로드 경로는 백엔드가 이미 준비돼 있고 UI만 안 보내고 있다.** 기존 녹음 이동은
엔드포인트가 새로 필요하다.

## 2. 구현 요구

### A. `PATCH /api/recordings/[id]` (신규)
- 본문 `{ notebookId: string | null }`. **이 필드 외에는 아무것도 수정하지 않는다** —
  제목·상태·전사 등이 이 경로로 바뀔 수 있으면 안 된다.
- **이중 소유권 검증**(둘 다 필수):
  1. 대상 Recording이 `session.user.id` 소유인가 → 아니면 404
  2. `notebookId`가 null이 아니면 그 Notebook이 `session.user.id` 소유인가 →
     아니면 **400**. 타 사용자 notebookId의 **존재 여부를 응답으로 흘리지 말 것** —
     `POST /api/recordings:95-101`이 이미 이 규칙과 문구를 갖고 있으니 **그대로 따른다**.
- `notebookId: null`이면 소속 해제(사용자가 명시적으로 요청한 동작).
- `undefined`(키 자체가 없음)와 `null`(해제)을 **구분**해야 한다. 키가 없으면 400.

### B. 업로드 화면 — 노트북 선택
`recordings/upload/page.tsx`에 노트북 `<select>` 추가, 기본 `(없음)`.
값이 있을 때만 `form.append('notebookId', …)`. **API는 이미 처리한다 — 서버 수정 불필요.**

### C. 녹음 상세 — 노트북 지정·변경·해제
`RecordingDetail.client.tsx`에 노트북 선택 + 저장. `(없음)` 선택으로 해제 가능.
저장 피드백은 **task-030에서 정한 관례**를 따른다(`저장 중…` / `저장했습니다.`).

## 3. 반드시 확인하고 보고할 것 (추측 금지)

1. **Obsidian vault 파생물** — 노트북이 vault 구조(노트 경로·MOC·`.base`)에 반영되는가?
   반영된다면 노트북이 바뀔 때 재생성이 필요하다. `POST /api/recordings`와
   `DELETE /api/notebooks/[id]`가 이 상황에서 무엇을 하는지 **읽고 그 동작에 맞추라.**
   (`src/lib/vault/` — `mocBuilder`·`baseBuilder`·`withUserLock`)
2. **Qdrant metadata** — 색인 시 `notebookId`가 payload에 들어간다. 노트북을 바꾸면
   metadata가 낡는다. **이번엔 재색인하지 않는다**(임베딩 비용, 그리고 Notebook 삭제 시
   `SetNull`에서도 이미 낡게 두는 기존 계약과 일관). 다만 **영향 범위를 조사해 보고하라** —
   우리 코드는 전부 DB를 권한 근거로 쓰지만(§T′), 대외 API 소비자가 `notebookId`로
   필터링하면 옮긴 녹음을 놓칠 수 있다. 후속 항목으로 기록만 한다.

## 4. 금지
- 다른 필드를 PATCH로 수정 가능하게 만들지 말 것.
- 스키마 변경 없음(`Recording.notebookId`는 이미 있다).
- 라이브 DB / Qdrant 쓰기 금지(개발·검증 단계).

## 5. 결과 (배포 `412dd72`)

| 화면/API | 내용 |
|---|---|
| `PATCH /api/recordings/[id]` | **신규.** `notebookId` 단일 필드만. 조회·쓰기 **둘 다** `{id, userId}` 스코프(TOCTOU 제거). 녹음 미소유 → 404, 노트북 미소유/미존재 → **동일한 400**(존재 여부 비노출) |
| 업로드 화면 | 노트북 `<select>` 추가. **서버 무수정**(POST가 이미 지원) |
| 녹음 상세 | `NotebookPanel` 신규 — 지정·변경·**해제** |

라이브 확인(데이터 미변경, 거부 경로만):
`키 없음 → 400` · `없는 노트북 → 400 "존재하지 않습니다"` · `잘못된 타입 → 400`,
거부 후 `notebookId` 불변. 화면 `/recordings/upload`·`/recordings/{id}` 200.

QA 신규 25테스트. **변이 2건 모두 FAIL 확인 후 원복** — ① 소유권 `userId` 제거
② `undefined`/`null`을 `?? null`로 뭉개기. jest **114스위트 1440통과**.

### Developer가 조사해서 밝힌 것 (§3 요구)

**vault** — 노트북은 **파생 노트의 실제 파일 폴더를 결정한다**(`noteBuilder.ts:460` —
`notebookFolderName ?? '_Inbox'`). 그 외 frontmatter·태그·MOC 위키링크에도 반영된다.
기존 노트북 개명 경로(`PATCH /api/notebooks/[id]:56`)는 *"다음 Analysis DONE 시점에
자연스럽게 이동한다"*고 미뤄두지만, 이 경로는 **녹음 1건 단위라 비용이 사실상 없어
즉시 재실행**한다. `noteBuilder`는 LLM·임베딩을 안 부르고 옛 폴더 스윕+MOC 재생성까지
스스로 한다. `.base`는 Recording을 참조하지 않아 재생성 불필요.

**Qdrant** — `metadata.notebookId`를 **읽는** 곳은 전수 조사 결과 정확히 2곳:
① Ask의 `scopeToKbFilter`(본 필터) ② 대외 `buildSemanticPrefilter`(사전 필터).
재색인하지 않으므로 노트북을 옮기면 **Ask NOTEBOOK scope에서 옛 노트북으로 계속 잡히고**,
대외 API의 `notebookId` 필터는 옮긴 녹음을 **놓칠 수 있다**(false negative).
**테넌트 유출 경로는 없다** — ②는 §T′ DB 확인에서 탈락하고, ①은 `metadata.notebookId=X`인
청크가 정의상 X 소유자의 것이다. 내부 `/api/search`는 `filter: undefined`라 무영향.

## 6. 후속 항목 (task-024 백로그로)

- **F-7**: Ask 인용문이 **DB 재확인 없이 Qdrant payload만으로** 조립된다
  (`askPrompt.ts:57-82`). `/api/search`·`/v1/knowledge/search`는 "Qdrant는 후보 생성기,
  근거는 DB"를 불변식으로 못박았는데 **Ask에만 그 계층이 없다.** 기존 F-6과 같은 뿌리.
- **F-8**: 노트북을 옮겨도 Qdrant metadata는 낡은 채로 남는다 — Ask NOTEBOOK scope 정확도.
  해소하려면 이동 시 `syncRecordingToKb` 동반(임베딩 비용) 또는 F-7 해소.
- **F-9**: `DELETE /api/notebooks/[id]`는 `mocBuilder`만 부르고 영향받는 녹음의 vault 노트를
  재생성하지 않는다 → 노트가 삭제된 노트북 폴더에 남는다. 이번 PATCH와 **비대칭**.
  기존 결함이라 이번 범위 밖. (Reviewer가 "확인 필요"로 올림 → Leader 판단: **기존 동작이
  의도적으로 문서화돼 있으므로 이번에 함께 바꾸지 않는다.** 별도 라운드에서 정리.)
- **F-10**: `PATCH /api/knowledge-sources/[id]:89`는 잘못된 타입의 `notebookId`를 400이
  아니라 **조용한 소속 해제**로 처리한다. 이번에 recordings만 엄격해져 두 라우트의 검증
  강도가 갈렸다.
