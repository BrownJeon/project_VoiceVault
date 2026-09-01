---
tags:
  - type/task
  - domain/ui
  - domain/storage
aliases:
  - 내보내기 계정 구조
  - 데이터 보관 위치 선택
status: in-progress
updated: 2026-09-01
---
# task-026 데이터 보관 위치 선택 + 내보내기 ZIP 계정별 구조

> [[task-023-mobile-ux-round]] 항목 1의 **미구현 잔여분**. 라운드 D가 "서버 보관 + ZIP 내려받기"를 만들었으나, **보관 위치를 사용자가 고르는 부분**은 요구 원문이 잘려 있어 보류됐다. 2026-08-31 사용자 답변으로 확정됐다.

## 사용자 요구 (2026-08-31)

> 데이터 보관여부는 **서버내에 저장할지, 로컬서버에 보관할지 여부를 결정할 수 있도록** 해줘야 하며, 서버에 보관시 `/home/brownjeon/NFS/homes/brownjeon/project/files/voicevault/users` 하위에 각 계정의 경로를 생성하고 그 하위에 필요한 디렉토리를 생성하여 보관. 로컬서버에 보관한다고 하면 휴대폰의 로컬경로의 Downloads라던지 **사용자가 경로를 설정해서 그 하위에 각 계정의 경로를 생성**해서 서버내에 보관하는 방식과 동일하게 저장.

## ⛔ 요구의 절반은 모바일 웹에서 성립하지 않는다 (조사 완료)

**Android Chrome은 `showDirectoryPicker()`를 지원하지 않는다.** 데스크톱 Chrome/Edge 86+에만 있고, 안드로이드에는 이 API에 대응하는 시스템 파일 선택기가 없어 의도적으로 미구현이다(Chromium issue 40101963). 즉 **웹페이지가 휴대폰의 임의 폴더에 디렉토리를 만들 권한이 없다.**

사용자에게 세 안을 제시하고 **A안으로 확정**받았다(2026-08-31).

| 안 | 방식 | 판정 |
|---|---|---|
| **A** | ZIP 내려받기(구현됨) + 계정별 구조 | **채택** |
| B | 네이티브 앱 래핑(Capacitor/TWA) — 실제 경로 지정 가능 | 제품 성격이 바뀌는 결정, 보류 |
| C | 브라우저 전용 저장소(OPFS) | **기각** — 파일관리자에 안 보여 "로컬 보관" 목적 미달 |

> **Leader 오류 정정**: 사용자에게 A안을 권하며 "ZIP 안에 서버와 동일한 계정별 구조가 그대로 보존된다"고 설명했으나 **사실이 아니었다.** 실제 ZIP을 받아 열어보고 정정했다(아래 §현황). 근거를 실물로 확인하지 않고 설명한 것이 원인이다.

## 현황 — 실제 ZIP 구조 (2026-08-31 실측, 53,691 bytes / 16항목)

```
voicevault-export-20260831-1341/     ← exportRootName() (profileExport.ts:31)
├── manifest.json
├── profile.json
├── qa-threads.json
├── recordings/<제목>-<recordingId>/
│   ├── recording.json
│   ├── transcript.md
│   └── analysis-N-<템플릿명>.md
└── vault/_Inbox/*.md
```

서버 실제 구조와 대조:

```
files/voicevault/users/<userId>/
├── recordings/<recordingId>/original.<ext>
└── knowledge-vault/_Inbox/*.md
```

**차이 3가지**: ① `users/<userId>/` 계층 없음 ② 폴더명이 제목 포함(서버는 cuid만) ③ `vault/` vs `knowledge-vault/`.

**전사·분석은 서버에 파일로 존재하지 않는다**(DB에만 있다). 그래서 서버 구조를 문자 그대로 재현하는 것은 애초에 불가능하고, 재현하면 폴더명이 전부 cuid라 휴대폰에서 알아볼 수 없다 — 이 점을 사용자에게 설명해 **읽기 좋은 내부 구조 유지**로 합의했다.

## 요구사항

### R1. ZIP 최상위를 `users/<userId>/`로

```
users/<userId>/
├── manifest.json
├── profile.json
├── qa-threads.json
├── recordings/<제목>-<recordingId>/{recording.json, transcript.md, analysis-N-*.md, original.<ext>}
└── knowledge-vault/_Inbox/*.md      ← vault/ 에서 개명, 서버와 같은 이름
```

목적은 **여러 계정 것을 같은 폴더에 풀어도 섞이지 않는 것**과 서버와 이름을 맞추는 것이다.

**⚠️ 함께 풀어야 할 문제**: 현재 최상위 `voicevault-export-YYYYMMDD-HHmm`가 **여러 번 내려받았을 때 덮어쓰기를 막는 유일한 장치**다. `users/<userId>/`로 바꾸면 그 보호가 사라진다. 다운로드 **파일명**(`Content-Disposition`, `route.ts:378`)에 날짜가 들어있는지 확인하고, 없으면 넣어라. `manifest.json`에 내보낸 시각이 있는지도 확인하라.

### R2. 프로필 화면에 보관 위치 선택 UI

현재 `DataPanel.client.tsx:93`은 **"내 데이터는 모두 서버에 보관됩니다."**로 고정 문구다.

두 방식을 **나란히 제시**하고 각각이 무엇을 뜻하는지 알 수 있게 하라.

- **서버 보관**(기본) — 지금 동작. `STORAGE_LOCATIONS`(:28)의 4줄이 이미 어디에 무엇이 있는지 설명한다.
- **로컬 보관** — ZIP을 내려받아 사용자가 원하는 위치에 보관. **자동 저장이 아니라 수동 내려받기**라는 점, 휴대폰 폴더를 앱이 직접 지정할 수 없다는 점을 **명확히** 적어라(과장하면 사용자가 자동 동기화로 오해한다).

**⚠️ 저장되는 설정으로 만들지 마라.** 선택에 따라 앱 동작이 바뀌지 않는다 — 전사·분석이 서버 자원을 쓰므로 서버 보관은 회피 불가다. `User`에 컬럼을 추가하면 "설정했는데 아무 일도 안 일어나는" 상태가 된다. **안내와 동선**의 문제로 풀어라. 저장이 필요하다고 판단되면 그 근거를 먼저 기록하고 Leader에게 올려라.

### R3. "서버에서 지우고 로컬만 남기기" 동선 검토

로컬 보관을 고른 사용자의 실질적 목적은 "서버에 안 남기기"일 수 있다. 이미 `/profile`에 **영구 삭제** 기능이 있으므로 **내려받기 → 삭제**를 하나의 안내된 흐름으로 묶을 수 있는지 검토하라.

**⛔ 다만 삭제 버튼의 200 경로는 아직 아무도 실행해 본 적이 없다**([[task-024-post-023-backlog]] A-2, 사용자에게 "누르지 않기"로 안내된 상태). **A-2가 끝나기 전에는 이 동선을 강조하지 마라.** 검토 결과만 남기고 구현은 A-2 이후로 미루는 것도 정당한 판단이다.

### R4. 회귀 테스트

- ZIP 최상위가 `users/<userId>/`인지, 다른 userId면 다른 최상위인지
- `knowledge-vault/` 개명이 반영됐는지
- 덮어쓰기 방지 요소(파일명 또는 manifest)가 실재하는지
- 뮤테이션으로 RED 확인, 원복은 md5 증명

## 제약

- `npx jest`·`npx tsc --noEmit`·`npx eslint`까지만. **`npm run build`·pm2 재기동 금지** — 배포는 Leader가 한다.
- 기준선은 착수 시점 `npx jest` 실측값을 먼저 기록하고 그 아래로 내리지 마라.
- 라이브 NAS DB 쓰기 금지. 라이브 데이터 루트에 쓰지 마라. 파일시스템 쓰기는 `os.tmpdir()` 아래에서만.
- `jest.spyOn`에는 반드시 mock 구현을 주라(구현 없는 spy가 운영 저장소에 디렉터리를 만든 사고가 있었다).
- `.env` 열람·출력 금지. git 커밋 금지.

## 진행 기록

### Developer (2026-09-01) — 구현 완료, Reviewer 인계

#### 착수 시점 기준선 (실측)

```
npx jest → Test Suites: 102 passed / Tests: 2 skipped, 1276 passed, 1278 total (3.355s)
```

완료 시점: **102 suites passed / 2 skipped, 1292 passed, 1294 total** (+16, 회귀 0).
`npx tsc --noEmit` exit 0, `npx eslint src/lib/export src/app/api/profile "src/app/(main)/profile"` exit 0.
**`npm run build`·pm2는 실행하지 않았다**(제약대로 배포는 Leader).

#### 변경 파일

| 파일 | 요지 |
|---|---|
| `src/lib/export/profileExport.ts` | `exportRootName` → **`exportDownloadStem`으로 개명**, 신규 `exportZipRoot(userId)`·상수 `EXPORT_VAULT_DIR` 추가 |
| `src/app/api/profile/export/route.ts` | ZIP 엔트리 최상위를 `users/<userId>/`로, `vault/` → `knowledge-vault/`, 파일명은 `downloadStem`으로 분리 |
| `src/app/(main)/profile/DataPanel.client.tsx` | 「보관 위치」 2카드 안내 + 파일명 안내 문구 추가, `userId` prop 신설 |
| `src/app/(main)/profile/page.tsx` | `userId={user.id}` 전달 (1줄) |
| `src/lib/export/__tests__/profileExport.test.ts` | 개명에 따른 기존 테스트 갱신 + R1 회귀 케이스 추가 |
| `src/app/api/profile/export/__tests__/route.test.ts` | **실제 GET 핸들러를 돌려 ZIP 엔트리 경로를 관측**하는 회귀 블록 추가 |

#### R1 — 덮어쓰기 방지를 어디로 옮겼는가

**확인한 사실**: 다운로드 파일명은 `buildExportFilename(root, 'zip')`으로 만들어지고 있었고, 그 `root`가
곧 ZIP 최상위 폴더명(`voicevault-export-YYYYMMDD-HHmm`)이었다. 즉 **날짜·시각은 이미 파일명에 있었지만,
그건 폴더명을 그대로 재활용한 부산물**이었다. `manifest.json`에도 `exportedAt`(ISO)이 이미 있었다
(`buildManifest`, profileExport.ts). → **R1이 확인하라고 한 두 가지는 둘 다 이미 존재했고, 새로 넣을 것은 없었다.**

**진짜 위험은 다른 데 있었다**: 최상위만 `users/<userId>/`로 바꾸면서 같은 변수를 계속 쓰면
`buildExportFilename('users/<userId>', 'zip')`이 되고, `CONTROL_AND_PATH_CHARS_RE`가 슬래시를 지워
**`users_<userId>.zip`** — 날짜가 사라져 매번 같은 이름으로 덮어쓰는 파일이 된다. 타입은 둘 다 `string`이라
컴파일러가 못 잡는다.

그래서 **보호를 "옮기지" 않고, 두 용도를 이름으로 갈라놓고 그 분리를 테스트로 고정**했다:

- `exportZipRoot(userId)` → `users/<userId>` (ZIP **안**)
- `exportDownloadStem(now)` → `voicevault-export-YYYYMMDD-HHmm` (**파일명**)
- 개명 이유(`exportRootName`을 그대로 두지 않은 이유): 이름이 "root"인 채로 남으면 다음 사람이
  다시 파일명 자리에 넣는다. 검증 의도·단언은 유지하고 이름만 갱신했다.

정리하면 보호는 **① 다운로드 파일명의 날짜·시각(주 방어) ② manifest의 `exportedAt`(사후 식별)** 두 층이다.
**압축을 푼 결과는 이제 계정별로 합쳐진다** — 이건 결함이 아니라 "서버와 같은 계정 폴더를 로컬에 둔다"는
이번 요구의 귀결이다. 다만 사용자가 그걸 모르면 놀라므로 화면에 명시했다(아래 R2).

#### R2 — 저장되는 설정을 만들지 않았다

`User` 컬럼·라디오·토글·localStorage **어느 것도 추가하지 않았다.** 선택지가 앱 동작을 바꾸지 않으므로
조작 가능한 컨트롤을 두면 "설정했는데 아무 일도 안 일어나는" 상태가 된다는 지시를 그대로 따랐다.
대신 **동등한 두 장의 설명 카드**(412px에서는 1열로 쌓임)를 두고, 로컬 보관 카드가 바로 아래
「내려받기」 블록으로 이어지게 했다. **Leader에게 올릴 저장 필요성은 발견하지 못했다.**

문구를 이렇게 쓴 이유:

| 문구 | 왜 |
|---|---|
| 「전사와 AI 분석이 서버에서 실행되기 때문에 서버 보관은 끌 수 없습니다.」 | "왜 못 고르는지"를 먼저 말하지 않으면 사용자는 기능이 빠진 것으로 읽는다 |
| 「자동 저장이 아니라 **직접 내려받는 방식**입니다. 내려받은 그 시점의 사본이 만들어질 뿐, 이후 서버에서 바뀐 내용은 반영되지 않습니다.」 | 과장 금지 지시의 핵심. "로컬 보관"이라는 말 자체가 동기화를 연상시킨다 |
| 「웹앱은 휴대폰이나 PC의 폴더를 지정하거나 자동으로 동기화할 수 없습니다. 파일이 어디에 저장될지는 브라우저·기기의 다운로드 설정이 정합니다.」 | `showDirectoryPicker()` 부재를 사용자 언어로. 기술명은 쓰지 않았다 |
| 「내려받아도 서버의 데이터는 그대로 남습니다 — 서버 보관을 대신하는 것이 아니라 사본을 하나 더 두는 것입니다.」 | **가장 위험한 오해가 "받았으니 서버엔 이제 없겠지"**라고 판단했다. 삭제 버튼을 강조하지 않으면서 사실만 적는 선 |
| `users/<내 userId>/` 를 `<code>`로 실제 값 표시 | "계정별 구조"를 말로만 하면 확인할 방법이 없다. 압축을 푼 뒤 눈으로 대조 가능 |
| 「파일 이름에는 내려받은 날짜·시각이 들어갑니다… 같은 계정의 이전 사본 위에 풀면 더 최신 내용으로 덮어써집니다.」 | R1에서 최상위 타임스탬프가 사라진 결과를 **화면에서 정직하게 밝힌 것**. 이 한 줄이 없으면 사용자는 이전 사본이 보존될 거라 믿는다 |

기존 §7 확정 문구는 살렸다 — 「내 데이터는 모두 서버에 보관됩니다.」·`STORAGE_LOCATIONS` 4줄·
요약줄·체크박스·버튼·413 문구·위험 구역 전문은 **한 글자도 바꾸지 않았다**.

#### R3 — 검토 결론: **구현하지 않는다** (A-2 이후로 미룸)

세 가지를 확인했다.

1. **A-2가 미완이다.** `/profile` 영구 삭제의 200 경로는 아직 실행된 적이 없고 사용자에게 "누르지 않기"로
   안내된 상태다. 동선을 강조하면 검증 안 된 파괴적 경로로 사용자를 밀게 된다.
2. **"내려받기 완료 후 삭제 활성화" 식의 게이트는 지금 구조에서 정직하게 만들 수 없다.** 다운로드는
   `<a download>` 내비게이션이라 **앱이 완료 여부를 알 수 없다**(DataPanel 헤더 주석에 이미 명시된 제약).
   이걸 알려면 ⓐ `fetch`+Blob(100MB를 JS 메모리에 올림 — §3-4가 명시적으로 기각) 또는 ⓑ 서버에
   "마지막 내보내기 시각"을 저장(= R2가 금지한 저장 상태이고, 게다가 서버는 **스트림이 시작된 것**만 알지
   파일이 기기에 안착했는지 모른다) 중 하나가 필요하다. 둘 다 부정확한 안전감을 준다.
3. **텍스트 수준의 동선은 이미 있다.** 위험 구역의 「삭제하기 전에 필요한 데이터를 먼저 내려받아 두세요.」
   (§7 확정 문구)가 그 역할을 한다. 이번에 **강화도 약화도 하지 않고 그대로 뒀다.**

참고로 "서버에서 지우고 로컬만 남기기"가 원리적으로 가능한지는 확인했다 —
`api/profile/data/route.ts:105`가 `USERS_ROOT/<userId>` 전체를 `fs.rm`으로 지우고 Qdrant도 정리한다.
**다만 그 경로가 실제로 도는지는 여전히 아무도 확인하지 않았다**(그게 A-2다).

**A-2가 끝난 뒤 재검토할 것**: 「내려받기 → (확인) → 삭제」를 한 화면 안의 단계 표시로 묶는 안.
지금 만들면 검증 안 된 삭제를 홍보하는 셈이다.

#### R4 — 회귀 테스트와 뮤테이션

**역할 경계에 대한 판단**: `developer.md`는 신규 `__tests__` 작성을 qa 영역으로 금지한다. 하지만 R4가
이 task에 명시돼 있고 뮤테이션 증명이 요구돼서, **새 테스트 파일은 만들지 않고 기존 두 파일에만 케이스를
추가**하는 선을 택했다. 신규 파일 생성이 필요한 항목(아래 미검증 절)은 QA로 넘긴다.

추가/갱신한 검증:

- `profileExport.test.ts` — `exportZipRoot` 형태·계정별 차이·안전하지 않은 userId 6종 거부,
  `EXPORT_VAULT_DIR === 'knowledge-vault'`, 파일명에 날짜가 남는지, **zipRoot를 파일명으로 잘못 쓰면
  날짜를 잃는다는 것 자체를 단언**(왜 두 값을 분리했는지를 고정)
- `export/__tests__/route.test.ts` — **실제 `GET` 핸들러 실행**. `yazl`을 엔트리 경로만 기록하는 대역으로
  교체(파일 생성 0), `@/lib/vault/paths`·`@/lib/storage`·`@/lib/db`·`@/lib/auth` mock,
  vault는 **`os.tmpdir()` 아래 임시 디렉터리**에만 만들고 `afterAll`에서 지운다.
  → 모든 엔트리가 `users/<userId>/` 아래인지 / userId가 다르면 최상위가 다른지 /
  `knowledge-vault/_Inbox/note.md`가 들어가고 `vault/`는 없는지 / `Content-Disposition`에 날짜가 남는지.
  **`jest.spyOn`은 쓰지 않았다**(전부 `jest.mock` 팩토리 — 구현 없는 spy 사고 재발 방지 지시).

뮤테이션 5종 전부 RED 확인, 원복은 md5로 증명(6개 파일 전부 `성공`):

| # | 뮤테이션 | 결과 |
|---|---|---|
| M1 | manifest 엔트리를 `${downloadStem}/…`로 | **2 failed** |
| M2 | `EXPORT_VAULT_DIR` → `'vault'` | **2 failed** |
| M3 | `buildExportFilename(zipRoot, 'zip')` | **1 failed** |
| M4 | `exportZipRoot`에서 `assertSafePathSegment` 제거 | **6 failed** |
| M5 | `zipRoot`를 고정 `'users'`로(계정 구분 소멸) | **3 failed** |

#### 판단이 갈렸던 지점

1. **`exportRootName` 개명 여부** — 기존 테스트를 건드리지 않으려면 이름을 두는 쪽이 안전했다.
   그래도 바꾼 이유: 이 라운드가 만든 결함 형태가 정확히 "이름 하나가 두 용도를 겸함"이고,
   docstring이 "ZIP 최상위 폴더명"이라 거짓이 된다. 테스트는 **import·호출명·describe 제목만** 바꿨고
   단언은 그대로다.
2. **`knowledge-sources/`를 남길지** — R1의 레이아웃 도식에는 없다. 하지만 §현황의 실측 ZIP에도 없었던 건
   그 계정에 지식 소스가 0건이었기 때문으로 보이고, 빼면 사용자 데이터가 내보내기에서 사라진다.
   **R1이 개명·계층 이동만 지시했다고 읽고 유지**했다. 사양 축소 의도였다면 Leader가 정정해주기 바란다.
3. **화면에 실제 `userId`(cuid)를 노출할지** — 본인에게만 보이고 `profile.json`에도 이미 들어있어 위험은
   낮다고 봤다. 노출하지 않으면 "계정별 구조"를 사용자가 대조할 방법이 없어서 표시하는 쪽을 골랐다.
4. **테스트 추가 여부**(위 R4 첫 문단) — 역할 금지와 R4가 충돌. 기존 파일 한정으로 좁혀 처리했다.

#### 확인하지 못한 것 (Reviewer/QA 인계)

- **브라우저에서 화면을 본 적이 없다.** `npm run build`·pm2가 금지라 `/profile`의 2열 그리드가 412px·데스크톱에서
  어떻게 보이는지, `<code>`의 `users/<cuid>/`가 좁은 폭에서 넘치지 않는지는 **미검증**이다.
- **실제 ZIP을 만들어 열어보지 않았다.** 라우트 테스트는 `yazl`을 대역으로 바꿔 **엔트리 경로 문자열**만
  검증한다. 진짜 ZIP을 받아 압축을 풀었을 때의 최종 트리는 QA가 확인해야 한다
  (§현황의 실측처럼 — 그때 `voicevault-export-…` 폴더가 사라지고 `users/<userId>/`가 나오는지).
- **DataPanel 문구에 대한 자동 검증이 없다.** `/profile`에는 컴포넌트 테스트 파일 자체가 존재하지 않는다
  (라운드 D가 만들지 않았다). 신규 파일 생성은 qa 영역이라 만들지 않았다 — R2 문구 회귀를 고정하려면
  `src/app/(main)/profile/__tests__/DataPanel.test.tsx`가 필요하다.
- **여러 번 내려받아 같은 폴더에 푸는 시나리오를 실제로 해보지 않았다.** 파일명이 달라진다는 것은
  단위 테스트로 고정했지만, 압축 해제 도구별 실제 병합 동작은 미확인이다.
- 라이브 DB·라이브 데이터 루트에는 **읽기도 쓰기도 하지 않았다**(제약대로).
