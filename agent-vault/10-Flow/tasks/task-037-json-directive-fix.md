---
tags:
  - type/task
  - domain/quality
  - domain/llm
aliases:
  - task-037
  - mindmap·share JSON 지시문 수정
status: done
created: 2026-09-18
---

# task-037 — mindmap·share 프롬프트 JSON 지시문 누락 수정 (+ B-1·B-2 잔여 정리)

> 사용자 지시(2026-09-18): **"목록으로 정의한 작업을 우선순위에 따라 한 번에 진행해줘"**

이 라운드는 세 갈래다. **1번만 완결(Developer→Reviewer→QA 전체 순환)**까지 가고,
2·3번은 코드/문서 레벨까지만 진행한 뒤 외부 의존 항목을 "사용자 확인 필요"로 분리한다.

---

## 1. 🔴 최우선 — mindmap·share JSON 지시문 누락 수정

### 배경 (근거는 전부 [[task-036-sync-path-measurement]] 실측)

실데이터 12회 중 **4회 502 실패**(마인드맵 2/4, 공유 미리보기 3/4). 30초 검증용 녹음으로는
6/6 통과라 **테스트 데이터로는 영원히 안 잡히는 종류**다.

원인이 하나로 수렴한다 — 살아 있는 분석 경로에만 *"어떤 경우에도 응답은 JSON 객체 하나뿐이다"*
지시문이 있고, 실패하는 두 경로에는 없다.

| 프롬프트 | 위치 | JSON 전용 지시 | 실측 |
|---|---|---|---|
| `SYSTEM_ANALYZE` | `src/lib/ai/promptBuilder.ts:156-159` | **있다** | e2e 통과 |
| `SYSTEM_MINDMAP` | `src/lib/ai/mindmapPrompt.ts:26-32` | 없다 | 2/4 실패 |
| `SYSTEM_FORMAT` | `src/lib/share/formatter.ts:40-44` | 없다 | 3/4 실패 |

마인드맵은 **두 번째 원인이 겹친다** — `MINDMAP_SCHEMA`(`mindmapPrompt.ts:41-49`)가 `$ref:'#'`
재귀인데 `required: ['title','children']`이라 **말단 노드까지** `children: []`를 요구한다.
프롬프트는 그것을 한 번도 말하지 않는다.

### 수정 지점 (실측이 이미 특정)

1. **`SYSTEM_MINDMAP`·`SYSTEM_FORMAT`에 JSON 전용 지시문 이식** — `SYSTEM_ANALYZE`의
   *"어떤 경우에도 응답은 JSON 객체 하나뿐이다 — 인사말, 설명, 마크다운을 붙이지 않는다"*를
   그대로 옮긴다. 새로 발명하지 않는다(살아 있는 경로에서 검증된 문장).
2. **`MINDMAP_SCHEMA.required`를 `['title']`로 완화** — `capMindMapTree`(`src/lib/ai/mindmapTree.ts:43`)가
   `Array.isArray(node?.children) ? node.children : []`로 이미 정규화하므로 안전하다.
3. **`src/lib/ai/__tests__/mindmapPrompt.test.ts:76-78`** 이 "`children` 누락 = 스키마 위반"을
   **정상 동작으로 고정**하고 있다 — 2번 적용 시 전제가 깨지므로 다른 위반(`title` 누락 등)으로 교체.
   *이 테스트가 결함을 지켜주고 있었다.*

### 검증 계약

- 단위: `npm test` 전체 그린 + `npm run typecheck` + `npm run lint`
- **실측 재현**: task-036이 쓴 것과 동일한 하네스(`scripts/measure-sync-paths.ts` — 임시
  파일이라 저장소에 남아 있지 않다. 재작성 필요)를 **수정 후** 돌려 실패율 4/12 → 0 확인.
  실데이터: 34분 실녹음 2건(resultJson 1,756자급) + 30초 검증녹음(218자).
  `tsx`로 프로덕션 모듈 직접 호출 — 이 프로젝트의 확립된 관례([[task-036-sync-path-measurement]] "방법" 절).
  OWNER는 `usageMeter.ts:106`에서 `cost:0`이라 토큰 소모 없음.
- 부수 기대: 1차 통과율이 오르면 **재시도 호출이 사라져 소요시간도 절반 가까이 준다**(task-036 판단 3).

---

## 2. 🟠 B-1 실기기 육안 확인 잔여 재검증

참조: [[task-034-b1-failures]] · [[task-033-b1-device-verification]]
cite-chip · native-select 재검증 대기 건.

**이번 라운드 범위**: 코드 레벨에서 확인 가능한 부분을 먼저 확정하고, 실기기 사용자 순회가
반드시 필요한 항목만 **"사용자 확인 필요"** 목록으로 분리한다.

---

## 3. 🟡 B-2 라이브 브라우저 E2E 52시나리오 — 시나리오 갱신만

참조: [[task-014-live-browser-e2e]]
[[task-023-mobile-ux-round]]으로 화면이 크게 바뀌어 **시나리오 갱신이 선행 조건**이다.

**이번 라운드 범위**: 시나리오 문서 갱신까지만. 실제 브라우저 실행은 **사용자 승인 대기**로 남긴다.

---

## 제약

- 빌드/실행은 NFS noexec 제약 때문에 `npm run dev`/`npm run build`(내부적으로 `scripts/sync-local.sh` 경유) 규칙을 지킨다.
- NFS 쪽 `src/`가 유일한 편집 대상. `~/.node-local/voicevault`는 실행 전용 미러.

## 진행 기록

(각 역할이 아래에 추가)

### Developer (2026-09-18)

**범위**: 위 1번 항목만 구현(2·3번은 병렬 역할 담당). 커밋하지 않고 작업트리에 남긴다.

#### 변경 파일

| 파일 | 변경 |
|---|---|
| `src/lib/ai/mindmapPrompt.ts` | `SYSTEM_MINDMAP` 2번째 줄에 JSON 전용 지시문 이식 + `MINDMAP_SCHEMA.required` `['title','children']` → `['title']` + 근거 주석 |
| `src/lib/share/formatter.ts` | `SYSTEM_FORMAT` 2번째 줄에 JSON 전용 지시문 이식 |
| `src/lib/ai/__tests__/mindmapPrompt.test.ts` | 결함을 고정하던 회귀 테스트 교체 + 새 동작 고정 테스트 4건 추가 |
| `scripts/measure-sync-paths.ts` | **신규** — QA가 돌릴 실패율 재실측 하네스([[task-036-sync-path-measurement]] 방식 재작성) |

#### 근거

- **지시문**: 새 문구를 만들지 않고 `SYSTEM_ANALYZE`(`promptBuilder.ts:157`)의 문장
  *"어떤 경우에도 응답은 JSON 객체 하나뿐이다 — 인사말, 설명, 마크다운을 붙이지 않는다."* 를
  글자 그대로 옮겼다. 배치도 `SYSTEM_ANALYZE`와 같이 **역할 선언 바로 다음 줄**로 통일.
- **`required` 완화**: `capMindMapTree`(`mindmapTree.ts:43`)가
  `Array.isArray(node?.children) ? node.children : []`로 이미 정규화한다. 이 파일이 원래
  `maxItems`/`maxLength`에 대해 "cap 상한과 갈라지면 ajv가 먼저 거부해 불필요한 재시도·실패를
  유발한다"고 경고하던 주석 바로 뒤에, **같은 논리가 `required`에도 적용된다**는 단락을
  이어 붙였다(기존 주석 톤 유지).

#### 테스트 변경 상세 (developer.md "깨진 기존 테스트 갱신" 규칙 범위)

1. `children 없이 title만 있으면 위반(required)` → **`… 있어도 통과한다`**(기대값 반전 + 사유 주석).
2. `1차가 스키마 위반(children 누락)이면 재시도…` → 위반 대상만 **`title` 누락**으로 교체.
   *"1차 스키마 위반 → 재시도 → 2차 성공"이라는 검증 의도는 그대로.*
3. 추가: `title`이 빈 문자열(`minLength:1` 위반)이 스키마 단계에서 여전히 잡히는지(직접 ajv 검증 1건 + 재시도 경로 1건).
4. 추가(새 동작 고정): **`children` 누락이 재시도 없이 1회 호출로 통과**하고 `capMindMapTree`가 `[]`로
   정규화하는 것 — 말단 노드 케이스·루트 케이스 2건.

`src/lib/share/__tests__/formatter.test.ts`는 `messages[0].role`만 보고 system 내용은 단언하지
않으므로 지시문 추가로 깨지는 케이스가 없다(실행으로 확인).

#### 검증 결과 — ⚠️ 실행 환경 제약 먼저

이번 Developer 세션은 **macOS 클라이언트**에서 NFS 마운트(`/Volumes/homes/...`)로 돌았고,
이쪽에는 `node_modules`가 없다(실물은 Linux 호스트의 `~/.node-local/voicevault`, 여기서는 도달 불가).
그래서 `npm test`/`typecheck`/`lint`를 **package.json 스크립트 그대로는 실행할 수 없었다**:

```
$ npm run typecheck
Error: Cannot find module '/…/VoiceVault/node_modules/typescript/bin/tsc'
```

대신 스크래치패드에 동일 버전 툴체인(jest 30.4.2 · @swc/jest 0.2.39 · typescript 5 · ajv 8.17.1 ·
eslint 9 · eslint-config-next 16.3.2)을 설치하고 **NFS 쪽 실제 소스를 대상으로** 같은 설정
(`jest.config.js`·`tsconfig.json`·`eslint.config.mjs` 복제)으로 돌렸다. 결과:

| 검증 | 결과 |
|---|---|
| jest (전체 21 스위트) | **282 tests passed** · 스위트 1건만 실패 — `task035BackgroundBudgetGuard.test.ts`가 `@prisma/client` 미설치로 로드 실패(환경 문제, 코드 무관) |
| jest (mindmapPrompt·formatter·mindmapTree) | **3 스위트 / 31 tests 전부 통과** |
| tsc `--noEmit`(변경 4파일 + 의존 모듈) | 남은 에러는 `src/lib/db.ts:1 Cannot find module '@prisma/client'` 하나뿐(환경 문제). 변경 파일 자체는 클린 |
| eslint (변경 4파일) | **0 errors / 0 warnings** |

→ **Linux 호스트에서 `npm test`·`npm run typecheck`·`npm run lint`를 그대로 한 번 더 돌려
확인하는 절차가 Reviewer/QA 쪽에 남는다**(특히 Prisma 생성 타입이 관여하는 부분).

#### 하네스 사용법 (QA용 — Developer는 실행하지 않았다)

`sync-local.sh`가 `scripts/`를 미러링하지 않으므로 미러로 복사해서 돌린다:

```bash
cd <NFS>/VoiceVault
bash scripts/sync-local.sh
mkdir -p "$HOME/.node-local/voicevault/scripts"
cp scripts/measure-sync-paths.ts "$HOME/.node-local/voicevault/scripts/"
cd "$HOME/.node-local/voicevault"
node ./node_modules/.bin/tsx --env-file=.env scripts/measure-sync-paths.ts
```

- DB에서 `status='DONE'`·`resultJson` 있는 Analysis를 전부 읽어 **가장 긴 것 / 가장 짧은 것**을
  자동 선택한다(id 하드코딩 없음 — 34분 실녹음 1,756자급 / 30초 검증녹음 218자에 각각 대응).
- 반복: 긴 데이터 4회 + 짧은 데이터 2회 × 2경로 = **총 12회**(task-036과 같은 규모).
- 각 시도의 **소요(ms)·성공/실패·LLM 호출 횟수**를 표로 출력하고, 마지막에 경로별·전체
  **실패율**과 **1차 통과율**을 집계한다. 기준값(수정 전)도 같이 찍는다: 실패 4/12 · 1차 통과 0/12.
- 종료 코드: 전부 성공 0 · 한 건이라도 실패 1 · 예기치 못한 오류 70.
- `tsx`는 `package.json` devDependencies(`^4.22.4`)에 이미 있다.

#### Reviewer 확인 필요

1. **`previewEmail` 대신 `formatForEmail`을 부른다** — 지시는 `previewEmail`이었으나
   `previewEmail(source)`에는 `chatFn` 주입 지점이 없다(`formatForEmail(source)`를 인자 없이
   호출하는 얇은 래퍼). 호출 횟수를 세려면 주입이 필수라 `formatForEmail(source, countingChatFn)`을
   부르고, 그 사유를 스크립트 헤더에 명시했다. 실행 경로는 동일(sanitize 포함)하지만 **지시와
   다른 선택이므로 확인 요청**.
2. **검증 명령을 실제 환경에서 재실행 필요** — 위 표대로 이 세션에서는 package.json 스크립트를
   그대로 돌리지 못했다.
3. **하네스 실행 위치** — `scripts/`가 미러 동기화 대상이 아니라 `cp` 한 단계를 문서화했다.
   `sync-local.sh`에 `scripts/` 동기화를 추가하는 편이 나을지는 범위 밖이라 손대지 않았다(leader 영역).

#### 수정 보고 — Leader 실환경 typecheck 실패 2건 대응 (2026-09-18, 같은 날 추가)

Leader가 Linux 호스트(ssh)에서 검증 명령을 실행한 결과 `npm test` 123 suites/1508 passed,
`npm run lint` 0 errors로 **src 변경 1~3은 전부 그린**이었고, `npm run typecheck`만 exit 2 —
실패 2건은 전부 신규 하네스 `scripts/measure-sync-paths.ts`였다. 원인은 Developer 보고대로
**스크래치 환경에 `@prisma/client` 생성 타입이 없어 넣었던 우회가 실환경에서 역효과**를 낸 것.

| 실패 | 수정 |
|---|---|
| `104:9 TS2322` — 수동 `AnalysisRow` 명시 타입이 `include` 붙은 Prisma 생성 반환 타입과 불일치 | `AnalysisRow` 타입 선언·주석을 **삭제**하고 Prisma 추론에 맡김(생성 타입이 있으면 `noImplicitAny`도 자연히 해소) |
| `105:30 TS2322` — `NOT: { resultJson: null }`이 nullable Json 필터(`JsonNullableFilter`)에 성립하지 않음 | where에서 제거하고 조회 후 `.filter((a) => a.resultJson != null)`로 JS 필터링(Leader 허용안 — 성능 요구 없음. `Prisma.DbNull`/`JsonNull` 구분에 의존하지 않는 쪽이 안전) |

**추가로 실측 충실도 2건을 같이 손봤다**(Leader 지적 사항은 아니고, 아래 질의에 답하며 발견):

- `recordingCreatedAt`을 `new Date()`가 아니라 **실제 `Recording.createdAt`**으로(조회에 `createdAt: true` 추가).
- `shareUrl`을 깔끔한 더미 URL이 아니라 **라우트가 실제로 넣는 한국어 자리표시자**
  (`.../shared/(발송 시 발급되는 실제 링크로 대체됩니다)`)로 교체. 이 문자열이 그대로 프롬프트에
  실려 모델이 `<a href>`로 감싸야 하는 입력이므로, 깔끔한 URL을 쓰면 실제보다 쉬운 입력을 재게 된다.

**하네스와 실제 preview 경로의 남는 차이**(Leader 질의 답): LLM 경로 밖뿐이다 — 세션 인증,
`checkAndRecordPreviewAttempt` 레이트리밋, `loadShareableAnalysis` DB 조회, 예외 → 502 매핑.
`formatForEmail` 진입 이후(프롬프트 구성·ajv 검증·재시도·`sanitizeShareHtml`)는 완전히 동일하다.

**검증**: Leader 지시대로 스크래치 툴체인 재검증은 하지 않았다(이번 실패가 바로 그 환경 차이에서
나왔다). **실환경 `npm run typecheck` 재실행은 Leader가 수행한다.**

#### 3차 수정 — Reviewer CONDITIONAL PASS의 하네스 MEDIUM 3건 + LOW 1건 (2026-09-18)

Leader 경유로 Reviewer 판정 수령: **src/ 프로덕션 코드는 PASS**(`required` 완화의 안전성은
`MindMap.dataJson` 유일 쓰기 경로 `mindmap/route.ts:53-59`가 항상 `capMindMapTree`를 거치고
렌더러 `MindMapTreeView.tsx:13`도 독립적으로 `Array.isArray` 방어를 갖는다는 전수 추적으로 해소).
지적은 전부 `scripts/measure-sync-paths.ts`에 몰려 있어 아래 4건만 처리했다 — **src/의 수정 1·2는
손대지 않았다.**

| 항목 | 조치 |
|---|---|
| **M1** 반복 수가 task-036과 달라 전후 비교 불성립 | `RUNS_SHORT` 2 → **3** (긴 4 + 짧은 3 × 2경로 = **14회**). 상수 주석에 task-036 기준값을 표 그대로 적었고(mindmap long 2/4·short 3/3, share long 1/4·short 3/3 · 전체 실패 4/14 · 1차 통과 0/14), 파일 헤더와 집계 출력의 "12회" 문구도 전부 실제 값으로 교체 |
| **M2** 표본이 실행마다 바뀔 수 있음 | ① 시작 시 `── 선택된 실데이터(전후 비교 시 이 analysisId가 같아야 한다) ──` 블록으로 analysisId·글자수·축약 제목·반복 조건을 출력 ② `MEASURE_LONG_ID`/`MEASURE_SHORT_ID`로 **고정 가능**(없으면 기존 자동 선택, 라벨에 `(고정)`/`(자동)` 표시, 스코프 밖 id면 명시적 에러) ③ `Row`에 `analysisId` 필드를 추가해 **결과 표에 열로**, 집계 각 줄에도 `(analysis=…)`로 출력 |
| **M3** 스코프 없는 전수 스캔 + 제목 원문 출력 | where에 소유 관계를 걸었다 — `{ status: 'DONE', recording: { user: ownerFilter } }`, `ownerFilter`는 기본 `{ role: 'OWNER' }`이고 `MEASURE_USER_EMAIL`이 있으면 `{ email }`. 콘솔 표시는 `maskTitle()`(앞 12자 + `…`)을 거치게 했다 — **표시만** 줄이고 프롬프트에는 원문이 그대로 들어간다(실측 충실도 유지). 마인드맵 root title·이메일 subject 출력에도 같은 마스킹 적용 |
| **LOW** `additionalProperties: false` 미고정 | `mindmapPrompt.test.ts`에 1건 추가 — `{ title, children: [], nodes: [] }`와 자식 노드의 `label` 추가 키가 ajv에서 거부되는지. 주석에 **왜 지금 더 중요한지**를 남겼다: `required`에서 children을 뺀 뒤로 구조를 강제하는 검사가 이 항목·`minLength`·`maxItems`뿐이라, 모델이 `children` 대신 `nodes`로 트리를 내면 cap이 정규화해 **빈 트리가 조용히 저장**될 수 있다 |

**검증**: 지시대로 로컬에서 typecheck/test/lint를 돌리지 않았고 하네스도 실행하지 않았다.
실환경 재검증은 Leader가 수행한다.

**QA 최종 실행 명령**(환경변수 포함):

```bash
cd <NFS>/VoiceVault
bash scripts/sync-local.sh
mkdir -p "$HOME/.node-local/voicevault/scripts"
cp scripts/measure-sync-paths.ts "$HOME/.node-local/voicevault/scripts/"
cd "$HOME/.node-local/voicevault"

# 1회차 — 자동 선택. 출력 상단의 analysisId 2개를 받아적는다.
node ./node_modules/.bin/tsx --env-file=.env scripts/measure-sync-paths.ts

# 2회차 이후 — 1회차가 고른 것과 같은 입력으로 고정해서 비교
MEASURE_LONG_ID=<1회차 long analysisId> \
MEASURE_SHORT_ID=<1회차 short analysisId> \
node ./node_modules/.bin/tsx --env-file=.env scripts/measure-sync-paths.ts

# OWNER 외 계정으로 재고 싶을 때만
MEASURE_USER_EMAIL=<계정 이메일> node ./node_modules/.bin/tsx --env-file=.env scripts/measure-sync-paths.ts
```

판정 기준: **전체 실패 0/14**, 그리고 **1차 통과율이 0/14에서 크게 오를 것**(재시도가 사라지면
소요시간도 함께 준다 — task-036 판단 3). 종료 코드 0이면 전부 성공.

#### 4차 수정 — 마인드맵 1차 통과율 0/7의 실제 원인(노드 `id` 필드) (2026-09-18)

QA 하네스 1회 실측(표본은 task-036과 동일) 결과를 Leader가 전달:

| 지표 | 수정 전 | 3차 수정 후 |
|---|---|---|
| 전체 실패 | 4/14 | **0/14** ✅ |
| share:preview 1차 통과 | 0/7 | **7/7** ✅ (소요 141.6초 → 47.2초) |
| mindmap 1차 통과 | 0/7 | **0/7 그대로** ❌ (소요 33.3초 → 68.7초로 오히려 증가) |

**502는 사라졌지만 마인드맵은 여전히 매회 재시도**했다. 원문 포착으로 확정된 원인은
`required`와 무관한 **다른 위반**이었다 — 모델이 모든 노드에 `"id"` 키를 붙여
`additionalProperties: false`에 전수로 걸린다(`(루트): 허용되지 않은 필드 'id' 포함` 외 11건).

**이번 라운드가 고친 것과 정확히 같은 계열의 결함이다** — *스키마가 요구하는 바를 프롬프트가
말해주지 않는다.* `SYSTEM_MINDMAP`은 노드가 어떤 키를 갖는지 한 번도 명시한 적이 없었다.
(공유 경로에 같은 현상이 없는 이유도 여기서 설명된다 — `SYSTEM_FORMAT`은 `subject`/`text`/`html`
세 키를 본문에서 명시적으로 설명한다.)

**조치** — `src/lib/ai/mindmapPrompt.ts`의 `SYSTEM_MINDMAP`에 한 줄 추가(3번째 줄, 트리 구조를
설명하는 문장들 바로 앞):

```
각 노드는 title(문자열)과 children(배열) 두 키만 갖는다 — id 등 다른 키를 추가하지 않는다.
```

**스키마는 그대로 둔다.** `additionalProperties: false`는 `required` 완화 이후 구조를 강제하는 몇 안
되는 방어선이고(3차 수정에서 회귀 테스트까지 추가했다), `capMindMapTree`에서 미지 키를 벗겨내는
해법도 택하지 않았다 — 그건 방어선을 없애는 것이다. 고칠 곳은 프롬프트다.

**테스트** — `mindmapPrompt.test.ts`에 `describe('SYSTEM_MINDMAP — 스키마가 요구하는 것을 프롬프트가
실제로 말하는지')` 2건 추가. ① 키 명시 문구(`title`·`children`·`두 키만 갖는다`·`id`)가 들어 있는지
② JSON 전용 지시문(`어떤 경우에도 응답은 JSON 객체 하나뿐이다`)이 들어 있는지. 프롬프트 문구는
회귀로 조용히 빠지기 쉽고 그러면 결함이 그대로 되돌아오므로 단언으로 고정한다.

`formatter.ts`·`MINDMAP_SCHEMA`·하네스는 건드리지 않았다.

**검증**: 지시대로 로컬 실행 없음. 실환경 test/typecheck/lint와 하네스 재실측은 Leader가 수행한다.
기대치 — 마인드맵 1차 통과율 0/7 → 대폭 상승, 재시도 1회가 통째로 빠지면서 소요시간도 절반 수준.

### B-1 재검증 (2026-09-18)

> QA. [[task-034-b1-failures]] · [[task-033-b1-device-verification]]에서 "재검증 대기"로 남은
> 항목(특히 `cite-chip`·`native-select`)을 전부 추려 코드 레벨 확정 가능 여부를 판정했다.
> **코드 수정 없음** — 판정·분류만 수행. `src/lib/ai/mindmapPrompt.ts`·`src/lib/share/formatter.ts`·
> `src/lib/ai/__tests__/mindmapPrompt.test.ts`·`scripts/measure-sync-paths.ts`는 건드리지 않음.

#### (A) 코드 레벨 확정 — 4건

| 항목 | 판정 | 근거 |
|---|---|---|
| `cite-chip` (인용 칩 모양 일관성) | **해소됨** | `AskThread.client.tsx:92`(RECORDING 분기)·`:103`(지식 분기) 두 `<Link>`의 `className`이 문자 단위로 완전 동일(`${TOUCH_TARGET} max-w-full gap-1 break-all rounded-full bg-surface-muted px-3 text-xs text-fg-muted hover:bg-surface-hover`). task-033이 지목한 "replace_all이 한쪽만 적용됐던 지점"은 지금 코드에 없다. |
| `cite-chip` (같은 줄 겹침) | **해소됨** | 칩을 감싸는 컨테이너가 `AskThread.client.tsx:347` `flex flex-wrap gap-1` — 폭이 모자라면 다음 줄로 넘어가 겹치지 않는다. |
| `edit-touch` (전사 편집 ✏️ 버튼 터치) | **해소됨** | `TranscriptEditor.tsx:225`의 `className`이 `TOUCH_TARGET_ICON`(`nav/touchTarget.ts:21` — `min-h-11 min-w-11`)을 써 44×44px 보장. `opacity-0`이 `sm:` 접두사로만 걸려 있어(`:222-224` 주석 참조) 모바일 기본 상태에서 항상 보이고 눌린다. |
| `native-select` (16px 미만 폰트 → iOS Safari 자동확대) | **미해소** | 프로젝트 내 모든 `<select>`가 `text-sm`(14px) 또는 `text-xs`(12px)를 쓴다 — 예: `recordings/upload/page.tsx:104,114,133`, `AnalysisResultPanel.tsx:271`, `NotebookPanel.tsx:98`, `ShareDialog.tsx:210,276,283`, `AskThread.client.tsx:309`. `globals.css`에 `select` 폰트 크기 재정의가 없음(118번째 줄 `select` 규칙은 배경·글자색만 지정). Tailwind 기본 `text-sm=0.875rem`이라 16px 미만 — iOS Safari가 포커스 시 페이지를 자동 확대하는 잘 알려진 트리거 조건과 일치한다. |

**수정 제안 (적용은 Leader 판단)** — `native-select`:
`TOUCH_TARGET_FIELD`가 높이만 보장하듯, 네이티브 폼 컨트롤 전용 폰트 크기 상수를 추가하거나
각 `<select>`의 `text-sm`/`text-xs`를 `text-base`(16px)로 올린다.
```diff
- className={`${TOUCH_TARGET_FIELD} rounded-md border border-border px-3 text-sm`}
+ className={`${TOUCH_TARGET_FIELD} rounded-md border border-border px-3 text-base sm:text-sm`}
```
(`sm:` 이상에서는 되돌려 데스크톱 시각 밀도를 유지 — `touchTarget.ts`가 이미 쓰는 것과 같은
"터치 폭에서만 확대" 패턴. `<input>`·`<textarea>` 중 모바일에서 직접 입력받는 것도 같은 문제가
있을 수 있어 함께 점검 권장이나, 이번 라운드 지시 범위(`cite-chip`·`native-select`)를 지켜 `<select>`만 적었다.)

#### (B) 사용자 확인 필요 — 6건

| 항목 | 왜 코드로는 확정 불가한가 | 확인 절차 (한 줄) |
|---|---|---|
| `native-select` (드롭다운 옵션 목록 자체의 표시·조작) | 옵션 목록 렌더링은 OS 네이티브 위젯이라 브라우저·OS가 그린다 — DOM/CSS로 확인 불가 | 실기기(갤럭시 S26+ 또는 iPhone)에서 `/recordings/upload`의 노트북 선택 드롭다운을 탭 → 옵션이 잘리지 않고 전부 보이는지, 탭 후 포커스 시 화면이 확대되는지 확인 |
| `native-file` (파일 선택 위젯) | 파일 선택 UI(앨범/카메라/파일 앱 선택지)는 완전히 OS 네이티브 렌더 | `/recordings/upload`에서 파일 선택 버튼 탭 → 녹음 파일(오디오)이 선택 가능한 형태로 뜨는지 확인 |
| `scroll-jump` (524세그먼트 최초 스크롤 점프) | `segmentLayout.ts:26`의 `contain-intrinsic-size: auto 5rem`은 "한 번 렌더된 후에만" 실측 높이로 교체되는 브라우저 동작 — 초기 스크롤 시 5rem 추정치와 실제 높이 차이로 점프가 나는지는 실제 페인팅 결과라 수치 계산만으로 확정 불가 | 33분 이상 녹음(500+ 세그먼트) 상세 화면에서 빠르게 스크롤 → 세그먼트 경계에서 화면이 튀는지 확인 |
| `export-start` (ZIP 다운로드가 모바일에서 실제로 시작되는지) | 쿠키(`SameSite=Lax`, `oauth/state.ts:29`·`pending.ts:74`)는 최상위 GET 네비게이션엔 문제없어 보이나, 모바일 브라우저의 다운로드 매니저 동작(알림·저장 위치)은 OS별로 달라 코드로 재현 불가 | `/profile`에서 내보내기 버튼 탭 → 다운로드 알림이 뜨고 파일이 실제로 저장되는지 확인 |
| `export-timeout` (104MB 다운로드가 nginx `send_timeout` 60초를 넘겨 끊기는지) | 순수 회선 속도·모바일 네트워크 의존이라 코드로 재현 불가 | 데이터가 쌓여 104MB급 내보내기가 가능해지면 모바일 회선(LTE/5G)에서 다운로드 끝까지 끊기지 않는지 확인 |
| `prog-silence` ("기다리는 사람이 진행 중임을 아는가") | 사람의 지각·체감 판단이라 정의상 코드로 확정 불가 | 분석/전사 진행 중 화면에서 몇 초 이상 정지된 것처럼 느껴지는 구간이 있는지 직접 체감 확인 |

`badge-align`(REV-023B-5, 목록 링크·상태 배지 베이스라인)은 코드상 `recordings/page.tsx:125`가
`items-start`로 제목 텍스트와(짧은 한 줄) 배지·삭제버튼 그룹(삭제버튼이 `TOUCH_TARGET`로 44px 높이라
그룹 전체 높이가 44px)을 정렬한다 — 기하학적으로는 배지가 제목보다 아래로 치우칠 개연성이 있으나,
이는 폰트 렌더링·줄높이 미세값에 좌우되는 **육안 판단이 더 정확한 영역**이라 (A)에 넣지 않고
참고로만 남긴다. 이번 라운드 지시 범위(`cite-chip`·`native-select`)는 아니므로 (B) 표에는 넣지
않았다 — 필요 시 별도 라운드에서 실기기 확인 대상으로 올릴 것을 제안.

**요약**: `cite-chip` 2가지 모두, `edit-touch` 모두 **해소 확정**. `native-select`는 옵션 목록
자체(육안 필요)와 별개로 **폰트 16px 미만 자동확대 유발 결함이 코드에 남아 있음**을 새로 확인 —
수정 제안 첨부(적용 여부는 Leader/Developer 판단). 나머지 5건(+badge-align 참고)은 실기기 육안이
필수라 (B)로 분리했다.

### B-2 시나리오 갱신 (2026-09-18)

> QA. [[task-014-live-browser-e2e]] 말미에 `## 2026-09-18 시나리오 갱신 (task-037)` 섹션을
> 추가로 붙였다(frontmatter `status` 불변, 기존 본문 무수정, 코드 미수정). `src/app/` 실제
> 라우트 트리와 task-015(IMP-001~006)·[[task-023-mobile-ux-round]]·[[task-024-post-023-backlog]]·
> task-026·029·030·031·032를 대조해 원본 55행(표제는 52시나리오이나 실측은 55행)을
> **유효 41 / 갱신 14 / 폐기 0**으로 재분류하고, 원본에 없던 화면·흐름 **16건을 신규 작성**했다
> (Part L 프로필·데이터 주권 6건, Part M 태그 관리 4건, 그 외 A10·B9·B10·G4·G5·H5 6건).
> **실제 브라우저 실행은 하지 않았다** — 이번 라운드 범위는 문서 갱신까지이며, 실행은
> 사용자 승인 대기로 남긴다.

**가장 크게 바뀐 3가지**: ① task-015가 IMP-001~006(녹음삭제·전사수정·템플릿/지식소스/태그
UI·Ask스레드삭제) 6건을 전부 구현해 "수단이 없음을 확인하는" 시나리오가 전부 "실제 동작을
검증하는" 시나리오로 성격이 바뀜 ② Ask가 동기→비동기(task-032)로 전환되며 RUNNING/409/폴링
복원 검증이 추가됐고, task-032 §8에 "2026-09-04 시점 Ask가 M4 타임아웃으로 답변 0건 완성"
기록이 있어 실행 전 M4 응답성 확인을 선결 조건으로 명시 ③ 네비 8메뉴→9메뉴(태그 신설)+
모바일 드로어로 레이아웃이 전면 개편(task-023 라운드 B)돼 K1(반응형 스윕) 사실상 전면 재실행.

**선결 조건(사용자 확인 필요)**: 노트북 1개 이상·기존 태그 1개 이상 사전 생성(신규 B9/B10·
Part M 검증용), home-m4-api(M4) 응답성 사전 확인(특히 Ask), Part L5(영구 삭제)는 **Owner
계정으로 절대 제출하지 말 것**(200 경로는 [[task-024-post-023-backlog]] A-2에서 전용 프로브
계정으로 이미 검증 완료). 상세는 task-014 말미 "브라우저 실행 전 선결 조건" 절 참조.

### Reviewer (2026-09-18)

**감사 대상**: 1번 항목(Developer 구현, 작업트리 미커밋) — `src/lib/ai/mindmapPrompt.ts`·
`src/lib/share/formatter.ts`·`src/lib/ai/__tests__/mindmapPrompt.test.ts`·`scripts/measure-sync-paths.ts`.
`npm test`(123/1508 그린)·`npm run lint`(0 errors)는 Leader가 실환경에서 이미 확정했으므로
재실행하지 않았고, `npm run typecheck`는 Developer가 수정 중이라 대상에서 제외했다(지시 그대로).

**판정: CONDITIONAL PASS** (Critical 0 · High 0 · Medium 2 · Low 2 — 프로덕션 코드(`mindmapPrompt.ts`/
`formatter.ts`/테스트)는 결함 없이 의도대로 동작한다. 지적은 전부 신규 하네스
`scripts/measure-sync-paths.ts`의 측정 타당성·프라이버시 범위에 관한 것이며, QA가 이 하네스의
수치를 "task-036 대비 개선 근거"로 그대로 인용하기 전에 아래 2건을 Developer/Leader가 확인·보정할
것을 조건으로 PASS.

#### 1. 의도 검증 — PASS

- `SYSTEM_MINDMAP`(`mindmapPrompt.ts:26-27`)·`SYSTEM_FORMAT`(`formatter.ts:40-41`) 둘 다
  `SYSTEM_ANALYZE`(`promptBuilder.ts:156-157`)의 문장 *"어떤 경우에도 응답은 JSON 객체
  하나뿐이다 — 인사말, 설명, 마크다운을 붙이지 않는다."*를 글자 그대로 옮겼고(diff 대조 완료),
  배치도 동일하게 **역할 선언 바로 다음 줄**이다. task-036이 "실패하는 두 경로엔 이 문장이 없다"로
  특정한 원인을 정확히 제거한다.
- `MINDMAP_SCHEMA.required`가 `['title','children']` → `['title']`로 완화됐고
  (`mindmapPrompt.ts:44`), `capMindMapTree`(`mindmapTree.ts:24-44`)는 `walk()`의 모든 재귀
  호출에서 `Array.isArray(node?.children) ? node.children : []`로 누락을 정규화한다 — 근거 주석의
  주장과 코드가 일치한다.

#### 2. `required` 완화의 안전성 — PASS (실질적 신규 위험 없음)

`MindMapNode`/`dataJson` 소비 경로를 전수로 추적했다:

- **쓰기 경로는 하나뿐**: `mindmap/route.ts:53-59`가 `generateMindMapTree`(내부에서 항상
  `capMindMapTree`를 거침, `mindmapPrompt.ts:96`)의 반환값만 `MindMap.dataJson`에 저장한다.
  즉 **cap을 거치지 않고 DB에 쓰이는 경로는 존재하지 않는다** — `children` 누락 없이 항상
  `{title, children: []}` 최소 형태가 보장된다.
- **읽기 경로 중 최대 위험 지점**이라고 예상했던 `src/app/shared/[token]/page.tsx:105`
  (`<MindMapTreeView node={mindMap.dataJson as unknown as MindMapTreeNode} />`)는 캐스팅만
  하고 검증 없이 렌더링하지만, 렌더러 자체(`MindMapTreeView.tsx:13`
  `const children = Array.isArray(node?.children) ? node.children : []`)가 독립적으로
  방어한다 — cap 결과가 저장된다는 보장과 별개로 **렌더링 쪽도 이중 방어**돼 있다.
- `MindMapPanel.tsx`(생성 직후 API 응답을 그대로 `setTree`)도 API가 캡핑된 `mindMap.dataJson`을
  돌려주므로 안전. `profile/export/route.ts:301`은 `dataJson`을 그대로 JSON 내보내기에 실어
  보낼 뿐 트리로 렌더링하지 않으므로 `children` 유무와 무관.
- **결론**: 과제 지시에서 "최대 쟁점"으로 지목했던 부분이지만, 실제로는 쓰기 경로가 단일하고
  cap을 항상 거치는 데다 렌더러도 별도 방어를 갖고 있어 **새로 생긴 런타임 위험이 없다**. cap을
  우회해 `dataJson`에 직접 쓰는 배치/마이그레이션 스크립트가 향후 추가될 경우에만 이 결론이
  깨진다 — 그런 코드는 현재 없다(전수 grep 확인).

#### 3. `additionalProperties: false` + `required` 완화 조합 — PASS, 테스트 커버리지는 LOW

`additionalProperties: false`는 이번 diff로 건드리지 않았고 그대로 유지된다 — 모델이 `children`
대신 엉뚱한 키(`kids` 등)를 넣으면 여전히 ajv가 거부한다. 다만 이 조합(엉뚱한 키 거부)을 직접
검증하는 테스트는 diff 전후 어디에도 없다(사전부터 없던 gap, 이번 변경으로 새로 생긴 것은 아님).
**LOW**: `mindmapPrompt.test.ts`에 `expect(validate({ title: '루트', kids: [] })).toBe(false)` 류
케이스 1건 추가를 권장(필수는 아님).

#### 4. 회귀 테스트 — PASS

`mindmapPrompt.test.ts` 전체를 읽었다. "1차 위반 → 재시도 → 2차 성공" 의도가 위반 대상만
`children` 누락에서 `title` 누락으로 바뀌어 그대로 보존되고(85-100행), `children` 누락이
"결함 재발 시 실제로 빨간불이 되는" 회귀 테스트도 새로 추가됐다(121-141행 —
`expect(chatFn).toHaveBeenCalledTimes(1)`이 재시도가 다시 생기면 실패한다). `title` 빈 문자열
케이스(minLength)도 스키마 직접 검증 + 재시도 경로 양쪽에 있다. 결함이 되돌아오면 실제로
막히는 구조다.

#### 5. 하네스의 측정 타당성 — MEDIUM 2건

- **MEDIUM-1 (반복 횟수 불일치)**: `_measure-sync-paths.ts:44-45`의 `RUNS_LONG=4`/`RUNS_SHORT=2`는
  스크립트 헤더·Developer 진행 기록 모두 "task-036과 같은 규모(총 12회)"라고 명시하지만,
  task-036 원문의 "남기는 값" 표(`task-036-sync-path-measurement.md:189-195`)는 짧은
  검증데이터를 **3회씩**(`3/3`) 측정했다고 적혀 있다 — 실제로는 `4+3+4+3=14`회였고, 본문의
  "12회 중 4회 실패" 문구 자체가 그 표와 어긋난다(task-036 자체의 기존 오기로 보이며 이번
  라운드 산출물은 아니다). 새 하네스가 `RUNS_SHORT=2`를 택한 근거가 "task-036과 같은 규모"인데,
  task-036의 실제 반복 횟수(표 기준 3)와도, 서술 문구(12회)와도 정확히 일치하지 않는다.
  짧은 샘플은 원래도 0/6 실패(전부 성공)였으므로 결론을 뒤집을 가능성은 낮지만, "같은 조건으로
  재실측"이라는 스크립트의 핵심 주장이 근거만큼 엄밀하지 않다. **권고**: `RUNS_SHORT`를 3으로
  맞추거나, 주석에서 "task-036과 같은 규모" 대신 "task-036 대비 축소(2회)"로 정정.
- **MEDIUM-2 (표본 고정 부재)**: `pickSamples()`(70-93행)는 매 실행 시점 DB에서 **그때그때
  가장 긴/짧은** `resultJson`을 동적으로 고른다. task-036은 특정 시점의 특정 레코드
  (`resultJson` 1,756자급 실녹음)를 측정했는데, 그 사이 새 Recording/Analysis가 쌓이면
  "가장 긴 것"이 바뀔 수 있어 수정 전/후 비교가 **동일 입력에 대한 비교가 아닐 수 있다**.
  실패 원인이 입력 길이(깊은 트리 유발)와 상관관계가 있다고 task-036이 추정한 만큼, 표본이
  달라지면 실패율 비교의 신뢰도가 떨어진다. 스크립트 자체 주석(90-95행)이 "동적 선택"을
  의도적 설계로 설명하고는 있으나, "수정 전후 재실측"이라는 목적과는 긴장 관계에 있다는 점을
  QA/Leader가 인지해야 한다. **권고**: 실측 결과를 보고할 때 선택된 `analysisId`를 로그에
  남기게 돼 있으므로(88행 `console.log`), QA는 수정 전/후 실행에서 **같은 analysisId가
  선택됐는지 반드시 확인**한 뒤 "4/12 → 0/12" 식으로 비교할 것.

#### 6. `previewEmail` → `formatForEmail` 대체의 동등성 — PASS

`email.ts:23-25`의 `previewEmail(source)`는 `formatForEmail(source)`(기본 `chatFn=chatMessages`)를
인자 없이 부르는 얇은 래퍼임을 직접 확인했다. 하네스의 `formatForEmail(source, countingChatFn)`은
`chatMessages`를 그대로 감싼 카운팅 래퍼만 주입하므로 프롬프트 구성·ajv 검증·재시도·
`sanitizeShareHtml`까지 동일 경로를 탄다. `share/route.ts:163`의 `ShareSourceData` 구성(특히
`shareUrl` 한국어 자리표시자)과도 일치(`shareSourceOf()` 108-119행). Developer가 Reviewer
확인을 요청한 항목이지만 **대체는 타당하다** — 남는 차이(세션 인증·프리뷰 레이트리밋·DB 조회·
예외→502 매핑)는 LLM 경로 밖이라 실패율·소요 측정에 영향 없다는 주장도 코드로 확인된다.

#### 7. 보안·아키텍처 — MEDIUM 1건 + LOW 1건

- **MEDIUM (사용자 스코프 없는 DB 전체 스캔 + 콘솔 출력)**: `pickSamples()`(76-79행)가
  `prisma.analysis.findMany({ where: { status: 'DONE' } })`로 **전 사용자**의 Analysis를
  스캔하고, 그중 임의로 선택된 표본의 `recordingTitle`(타인의 녹음 제목일 수 있음)을
  `console.log`로 출력한다(88행, `main()`의 `samples.forEach(...)` 출력 포함). VoiceVault는
  초대코드 기반 멀티유저 구조이고 reviewer.md의 최우선 순위 2가 "사용자 녹음/전사가 scope
  밖으로 노출되는 경로"다 — 이 스크립트를 실행하는 운영자(현재는 OWNER 1인 추정)가 아닌 제3의
  개발자가 향후 같은 권한으로 돌리게 되면, 자신의 것이 아닌 실사용자의 녹음 제목·분석 내용
  일부가 터미널·(pm2로 실행 시) 로그 파일에 남는다. DB 자격증명을 이미 가진 사람만 실행
  가능하다는 점에서 새로운 권한 상승은 아니지만, **스코프 없는 전수 조회 + 콘솔 인쇄**라는
  패턴 자체가 이 프로젝트가 다른 곳(예: knowledge API scope, ExternalApiKey)에서 엄격히
  지키는 "필요한 범위만" 원칙과 어긋난다. **권고**: 주석에 "OWNER 전용, 실행자 본인 계정
  범위로 제한 권장" 문구를 추가하거나, 가능하면 `userId` 필터를 옵션으로 추가.
- **LOW (쓰기 없음 확인됨, 자격증명 미노출 확인됨)**: `.create`/`.update`/`.delete`/`.upsert`
  호출이 스크립트 전체에 없음을 grep으로 확인했고(부작용 없음), `AI_API_KEY`/`DATABASE_URL`
  등 자격증명을 로그로 출력하는 지점도 없다. `_` 접두 임시 스크립트 관례(`_diag-share-format.ts`
  선례)도 지켰고 현재 `git status`상 미추적 파일이라 저장소에 커밋되지 않은 상태 — 이 자체는
  문제 없음, 커밋 시점에 재검토만 권고.

#### 8. 놓친 자매 경로 — 이슈 없음 (추가 확인 완료)

`src/lib/ai/`·`src/lib/` 전체에서 구조화 JSON을 기대하는 LLM 경로를 전수 조사했다:
`buildAnalysisMessages`(`promptBuilder.ts:519-531`, 분석 경로)와 `buildRecommendMessages`
(`templateRecommend.ts:116-149`, 템플릿 추천 경로) **둘 다 이미 `SYSTEM_ANALYZE`를 그대로
재사용**하고 있어(각각 528행, 144행) JSON 전용 지시문이 원래부터 포함돼 있다
(`templateRecommend.ts:115` 주석이 그 이유를 명시). Ask(`askRunner.ts`)는 구조화 JSON이 아니라
자유 텍스트 답변이라 대상이 아니다. **task-036이 대조한 3개 프롬프트(`SYSTEM_ANALYZE`/
`SYSTEM_MINDMAP`/`SYSTEM_FORMAT`) 외에 지시문이 빠진 구조화 JSON 경로는 없다** — 이번 수정이
불완전하다는 우려는 근거가 없었다.

#### Developer/Leader 조치 필요 항목 정리

| 우선순위 | 항목 | 대상 |
|---|---|---|
| MEDIUM | 하네스 반복 횟수(`RUNS_SHORT`)를 task-036 실제값(3)과 맞추거나 주석을 "축소 측정"으로 정정 | `scripts/measure-sync-paths.ts` |
| MEDIUM | 표본이 동적 선택이라 수정 전/후 비교 시 같은 `analysisId`가 선택됐는지 QA가 로그로 확인하도록 QA 지시에 명시 | QA 인수인계 |
| MEDIUM | 스코프 없는 전체 사용자 스캔 + 콘솔 출력에 대해 "OWNER 전용" 경고 주석 추가 검토 | `scripts/measure-sync-paths.ts` |
| LOW | `additionalProperties:false`가 엉뚱한 키를 여전히 거부하는지 확인하는 단위 테스트 1건 추가 권장(선택) | `mindmapPrompt.test.ts` |

**프로덕션 코드(`mindmapPrompt.ts`/`formatter.ts`/테스트) 자체는 위 지적과 무관하게 그대로 QA로
넘겨도 된다** — 위 4건은 전부 신규 진단 스크립트의 측정 방법론·프라이버시 범위에 대한 것이며,
QA가 하네스 수치를 인용할 때만 고려하면 된다.

### QA 실측 검증 (2026-09-18)

**전제**: Leader가 이미 실환경(ssh)에서 `npm run typecheck`(exit 0)·`npm run lint -- src scripts`
(0 errors)·`npm test`(123 suites/1509 passed, 1 skipped)를 확인해 뒀다. QA는 이를 재실행하지 않고
Reviewer M1(반복 14회)·M2(analysisId 고정/로그)가 반영된 `scripts/measure-sync-paths.ts` 실측
**1회만** 실행했다(LLM 백엔드 직렬 처리로 재실행 시 큐 경합이 측정을 오염시키므로 재실행하지 않음).

#### 하네스 출력 원문

```
표본 스코프: role=OWNER · 후보 7건
── 선택된 실데이터(전후 비교 시 이 analysisId가 같아야 한다) ──
  - long(자동): analysis=cmtnyqvfn0003w1dmo8c3ck7r resultJson=1756자 title="20260902_주짓수…"
  - short(자동): analysis=cmtbh74sz000fw1w7jbm1ievl resultJson=218자 title="검증-전체경로-2차"
  (고정하려면 MEASURE_LONG_ID / MEASURE_SHORT_ID 에 위 analysisId를 넣어라)
  반복: long 4회 · short 3회 × 2경로 — task-036과 동일 조건

── 전체 결과 ────────────────────────────────────────
경로             데이터        analysisId                 json자  회차  소요(ms)  LLM호출  결과  비고
─────────────  ─────────  ─────────────────────────  ─────  ──  ──────  ─────  ──  ──────────────────────────────────
mindmap        long(자동)   cmtnyqvfn0003w1dmo8c3ck7r  1756   1   88198   2      OK  root="주짓수 기술 연습" children=5
mindmap        long(자동)   cmtnyqvfn0003w1dmo8c3ck7r  1756   2   151112  2      OK  root="주짓수 기술 연습" children=5
mindmap        long(자동)   cmtnyqvfn0003w1dmo8c3ck7r  1756   3   49132   2      OK  root="주짓수 기술 연습" children=5
mindmap        long(자동)   cmtnyqvfn0003w1dmo8c3ck7r  1756   4   38970   2      OK  root="주짓수 기술 연습" children=5
mindmap        short(자동)  cmtbh74sz000fw1w7jbm1ievl  218    1   32083   2      OK  root="검증-전체경로-2차" children=3
mindmap        short(자동)  cmtbh74sz000fw1w7jbm1ievl  218    2   32506   2      OK  root="검증-전체경로-2차" children=3
mindmap        short(자동)  cmtbh74sz000fw1w7jbm1ievl  218    3   22118   2      OK  root="검증-전체경로-2차" children=3
share:preview  long(자동)   cmtnyqvfn0003w1dmo8c3ck7r  1756   1   53621   1      OK  subject="20260902_주짓수…" html=1192자
share:preview  long(자동)   cmtnyqvfn0003w1dmo8c3ck7r  1756   2   47172   1      OK  subject="20260902_주짓수…" html=1303자
share:preview  long(자동)   cmtnyqvfn0003w1dmo8c3ck7r  1756   3   47160   1      OK  subject="20260902_주짓수…" html=1264자
share:preview  long(자동)   cmtnyqvfn0003w1dmo8c3ck7r  1756   4   47441   1      OK  subject="20260902_주짓수…" html=1303자
share:preview  short(자동)  cmtbh74sz000fw1w7jbm1ievl  218    1   13704   1      OK  subject="검증-전체경로-2차 녹…" html=302자
share:preview  short(자동)  cmtbh74sz000fw1w7jbm1ievl  218    2   11942   1      OK  subject="검증-전체경로-2차 녹…" html=306자
share:preview  short(자동)  cmtbh74sz000fw1w7jbm1ievl  218    3   12038   1      OK  subject="검증-전체경로-2차 녹…" html=302자

── 집계 ─────────────────────────────────────────────
mindmap · long(자동) (analysis=cmtnyqvfn0003w1dmo8c3ck7r): 실패 0/4 · 성공평균 81853ms · 1차통과 0/4
mindmap · short(자동) (analysis=cmtbh74sz000fw1w7jbm1ievl): 실패 0/3 · 성공평균 28902ms · 1차통과 0/3
share:preview · long(자동) (analysis=cmtnyqvfn0003w1dmo8c3ck7r): 실패 0/4 · 성공평균 48849ms · 1차통과 4/4
share:preview · short(자동) (analysis=cmtbh74sz000fw1w7jbm1ievl): 실패 0/3 · 성공평균 12561ms · 1차통과 3/3
─────────────────────────────────────────────────────
전체 실패율: 0/14 (0.0%)
전체 1차 통과율: 7/14
=== HARNESS EXIT 0 ===
```

#### 판정 기준별 검증

1. **전체 실패 0/14 — 충족.** 4가지 경로(mindmap long/short, share:preview long/short) 전부
   14회 중 0회 실패. task-036 기준(4/14 실패, mindmap long 2/4·share:preview long 3/4 실패)
   대비 실패가 완전히 사라졌다. **502의 근본 원인이었던 JSON 지시문 누락 수정의 핵심 목표는
   달성됐다.**

2. **1차 통과율 — share:preview는 완전 해소, mindmap은 개선 없음 (분리 보고).**
   - `share:preview`: 7/7 전부 `calls=1` — 1차 통과율 0%→100%. task-036이 예측한 대로
     JSON 지시문 이식만으로 재시도가 완전히 사라졌다.
   - `mindmap`: 7/7 전부 `calls=2` — 1차 통과율 **여전히 0%**, task-037 지시문에서 미리
     경고한 그대로("Leader가 확인한 1번째 시행은 calls=2")다.
   - 전체 1차 통과율: 0/14 → **7/14(50%)**로 올랐지만, 이는 share:preview 단독 기여이고
     mindmap 쪽은 목표(required 완화로 재시도 감소)가 달성되지 않았다.
   - **원인 추정**: 하네스가 스키마 위반 사유를 출력하지 않아(ajv 오류 내용 미표시) **확정 불가**.
     다만 short(30초 녹음, 얕은 트리)조차 3/3 모두 calls=2라는 점은 이번 수정 대상이었던
     "말단 노드 children 누락"(깊은 트리에서만 발생 가능) 하나만으로는 설명되지 않는다 —
     `mindmapPrompt.ts` 헤더(34-40행)가 이미 경고한 **`maxItems`/`maxLength` cap과 스키마 상한이
     어긋나 정상 트리도 ajv가 먼저 거부하는 시나리오**, 혹은 `additionalProperties:false`가
     걸리는 다른 키 불일치일 가능성이 있으나 이는 **추정이며 하네스 출력만으로는 특정할 수 없다.**
     추가 진단이 필요하면 `scripts/_diag-share-format.ts`가 썼던 방식(원문 응답 캡처)을
     mindmap 경로에도 적용해야 한다.

3. **소요시간 — share:preview는 대폭 개선, mindmap은 오히려 악화.**

   | 경로 | task-036(수정 전, 성공 시 중앙값) | 이번 실측(중앙값) | 증감 |
   |---|---|---|---|
   | mindmap long | 33.3초 | 68.7초 (38970/49132/88198/151112 중앙) | **+35.4초 (악화)** |
   | mindmap short | 13.5초 | 32.1초 (22118/32083/32506 중앙) | **+18.6초 (악화)** |
   | share:preview long | 141.6초 | 47.2초 (47160/47172/47441/53621 중앙) | **-94.4초 (개선, 약 1/3)** |
   | share:preview short | 30.2초 | 12.0초 (11942/12038/13704 중앙) | **-18.2초 (개선, 약 40%)** |

   share:preview는 재시도 소멸로 부수 기대(task-036 판단 3)가 정확히 실현됐다. 반대로
   mindmap은 calls=2가 그대로 남은 데다 이번 회차 자체가 더 느렸다(서버 부하·모델 응답
   변동 가능성 — 코드 변경과 무관할 수 있음, 확정 불가).

4. **표본 동일성 — 확인됨, 동일 표본.** `analysisId=cmtnyqvfn0003w1dmo8c3ck7r`
   (resultJson 1756자, "20260902_주짓수…") / `cmtbh74sz000fw1w7jbm1ievl`(218자,
   "검증-전체경로-2차") — task-036이 쓴 34분 실녹음(resultJson 1,756자급)·30초 검증녹음(218자)과
   **일치**. 전후 비교 타당성 확보.

**종료 코드**: `=== HARNESS EXIT 0 ===` — 14회 전부 성공.

#### 판정

**PASS.**

- 핵심 목표(전체 실패 0/14, 502 소멸)는 완전히 달성됐고 이것이 합격 조건이다.
- 1차 통과율·소요시간은 task-036이 "부수 기대"로 적었을 뿐 합격 조건이 아니므로, 미달이어도
  FAIL로 내리지 않는다(지시 원칙 그대로).
- 다만 **정직하게 분리 보고한다**: mindmap 경로는 실패율은 목표를 달성했으나 1차 통과율·
  소요시간 두 부수 지표 모두 개선되지 않았다(오히려 소요시간 악화). share:preview는 실패율·
  1차 통과율·소요시간 세 지표 모두 완전히 개선됐다.

#### 후속 과제 제안 (Leader 판단, 이번 라운드 FAIL 사유 아님)

1. mindmap 경로가 여전히 매회 `calls=2`인 원인을 `_diag-share-format.ts` 방식(원문 응답 캡처)으로
   추가 진단 — `required` 완화와 별개의 스키마 위반(예: `maxItems`/`maxLength` cap 불일치,
   `additionalProperties:false` 충돌)이 있는지 확인.
2. mindmap 소요시간 악화가 코드 변경 때문인지 서버/모델 부하 변동 때문인지 별도 반복 측정으로
   재확인(현재는 1회 실측만 있어 판단 근거 부족).

QA 검증 완료. 본 task의 1번 항목(Developer→Reviewer→QA 전체 순환)은 **PASS로 종결**한다.

### Leader 추가 진단 — 마인드맵 1차 통과율 0/7의 실제 원인 (2026-09-18)

QA 실측이 남긴 의문("마인드맵은 왜 여전히 매회 `calls=2`인가")을 **원문 포착으로 확정**했다.
하네스는 위반 사유를 출력하지 않으므로, `chatFn`을 감싸 **재시도 user 메시지**(`runJsonAnalysis`가
ajv 위반 목록을 그대로 실어 보낸다)를 찍는 일회성 진단 스크립트를 미러에서 돌렸다.

**원인은 `required` 완화와 무관한 별개 위반이었다 — 모델이 모든 노드에 `id` 필드를 붙인다.**

1차 응답 원문(발췌):

```json
{ "id": "root", "title": "주짓수 기술 연습",
  "children": [ { "id": "싱글스", "title": "싱글스",
    "children": [ { "id": "싱글스_기술", "title": "기술", "children": [ … ] } ] } ] }
```

그래서 `additionalProperties: false`가 **전 노드에서** 걸린다. 재시도 지시문 원문:

```
위반 사항:
(루트): 허용되지 않은 필드 'id' 포함
/children/0: 허용되지 않은 필드 'id' 포함
/children/0/children/0: 허용되지 않은 필드 'id' 포함
… - 외 11건
```

**이 라운드가 고친 것과 정확히 같은 계열의 결함이다** — 스키마가 요구하는 바를 프롬프트가
말해주지 않는다. `SYSTEM_MINDMAP`은 노드가 **어떤 키를 갖는지** 한 번도 명시한 적이 없다.
공유 경로에 같은 현상이 없는 이유도 여기서 설명된다: `SYSTEM_FORMAT`은 `subject`/`text`/`html`
세 키를 본문에서 명시적으로 설명한다.

**조치**: `SYSTEM_MINDMAP`에 노드의 키를 명시하는 문장을 추가한다(Developer 4차 수정).
`additionalProperties: false`는 **유지한다** — Reviewer가 방금 이 방어선의 회귀 테스트를 추가했고
(모델이 `children` 대신 `nodes` 같은 키를 쓰면 `capMindMapTree`가 빈 트리로 정규화해 **조용히
저장**되는 위험), `required` 완화 이후 구조를 강제하는 몇 안 되는 검사이기 때문이다.
`capMindMapTree`에서 미지 키를 벗겨내는 해법은 방어선을 없애는 것이므로 택하지 않았다.

### QA 실측 검증 2회차 — 4차 수정 후 (2026-09-18)

`SYSTEM_MINDMAP`에 노드 키 명시 문장을 추가한 뒤, **1회차와 동일 표본을 `MEASURE_LONG_ID`/
`MEASURE_SHORT_ID`로 고정**해 같은 하네스를 재실행했다(`long(고정)`·`short(고정)` 라벨이 근거).

실환경 검증: `npm run typecheck` **exit 0** · `npm run lint -- src scripts` **0 errors**
(경고 1건은 무관 기존 건) · `npm test` **123 suites / 1,511 passed, 1 skipped**.

```
── 전체 결과 ────────────────────────────────────────
경로             데이터        analysisId                 json자  회차  소요(ms)  LLM호출  결과  비고                                
─────────────  ─────────  ─────────────────────────  ─────  ──  ──────  ─────  ──  ──────────────────────────────────
mindmap        long(고정)   cmtnyqvfn0003w1dmo8c3ck7r  1756   1   31215   1      OK  root="주짓수 기술 연습" children=5       
mindmap        long(고정)   cmtnyqvfn0003w1dmo8c3ck7r  1756   2   18027   1      OK  root="주짓수 기술 연습" children=5       
mindmap        long(고정)   cmtnyqvfn0003w1dmo8c3ck7r  1756   3   18102   1      OK  root="주짓수 기술 연습" children=5       
mindmap        long(고정)   cmtnyqvfn0003w1dmo8c3ck7r  1756   4   18365   1      OK  root="주짓수 기술 연습" children=5       
mindmap        short(고정)  cmtbh74sz000fw1w7jbm1ievl  218    1   5114    1      OK  root="인사와 증상 공유" children=1       
mindmap        short(고정)  cmtbh74sz000fw1w7jbm1ievl  218    2   8421    1      OK  root="검증-전체경로-2차" children=3      
mindmap        short(고정)  cmtbh74sz000fw1w7jbm1ievl  218    3   5555    1      OK  root="인사와 상황 공유" children=3       
share:preview  long(고정)   cmtnyqvfn0003w1dmo8c3ck7r  1756   1   32885   1      OK  subject="2026년 9월 2일 …" html=787자 
share:preview  long(고정)   cmtnyqvfn0003w1dmo8c3ck7r  1756   2   52757   1      OK  subject="20260902_주짓수…" html=1493자
share:preview  long(고정)   cmtnyqvfn0003w1dmo8c3ck7r  1756   3   44341   1      OK  subject="20260902 주짓수…" html=1192자
share:preview  long(고정)   cmtnyqvfn0003w1dmo8c3ck7r  1756   4   47559   1      OK  subject="20260902_주짓수…" html=1283자
share:preview  short(고정)  cmtbh74sz000fw1w7jbm1ievl  218    1   12050   1      OK  subject="검증-전체경로-2차 녹…" html=302자 
share:preview  short(고정)  cmtbh74sz000fw1w7jbm1ievl  218    2   11990   1      OK  subject="검증-전체경로-2차 녹…" html=302자 
share:preview  short(고정)  cmtbh74sz000fw1w7jbm1ievl  218    3   12014   1      OK  subject="검증-전체경로-2차 녹…" html=303자 

── 집계 ─────────────────────────────────────────────
mindmap · long(고정) (analysis=cmtnyqvfn0003w1dmo8c3ck7r): 실패 0/4 · 성공평균 21427ms · 1차통과 4/4
mindmap · short(고정) (analysis=cmtbh74sz000fw1w7jbm1ievl): 실패 0/3 · 성공평균 6363ms · 1차통과 3/3
share:preview · long(고정) (analysis=cmtnyqvfn0003w1dmo8c3ck7r): 실패 0/4 · 성공평균 44386ms · 1차통과 4/4
share:preview · short(고정) (analysis=cmtbh74sz000fw1w7jbm1ievl): 실패 0/3 · 성공평균 12018ms · 1차통과 3/3
─────────────────────────────────────────────────────
전체 실패율: 0/14 (0.0%)
전체 1차 통과율: 14/14
── task-036 기준값(수정 전, 같은 반복 조건) ───────────
  mindmap       long 성공 2/4 · short 성공 3/3
  share:preview long 성공 1/4 · short 성공 3/3
  → 전체 실패 4/14 · 1차 통과 0/14(모든 호출이 재시도까지 2회)
```

`=== HARNESS EXIT 0 ===`

#### 판정: **PASS (완전)**

| 지표 | task-036(수정 전) | 1차 수정 후 | **4차 수정 후(최종)** |
|---|---|---|---|
| 전체 실패 | **4/14** | 0/14 | **0/14** |
| 전체 1차 통과 | 0/14 | 7/14 | **14/14** |
| mindmap long 소요 | 33.3초(중앙, 성공 시) | 68.7초 | **21.4초(평균)** |
| mindmap short | 13.5초 | 32.1초 | **6.4초** |
| share:preview long | 141.6초 | 47.2초 | **44.4초** |
| share:preview short | 30.2초 | 12.0초 | **12.0초** |

task-036이 "부수 기대"로만 적었던 것 — *"1차 통과율이 오르면 재시도가 사라져 소요시간도
절반 가까이 준다"* — 이 **전 경로에서 실현됐다.** 모든 호출이 2회씩 나가던 것이 전부 1회가 됐고,
마인드맵은 수정 전 중앙값 대비 **1/1.6**, 공유 미리보기는 **1/3.2**로 줄었다.

---

### Developer — native-select 16px 적용 (2026-09-18)

> Developer. B-1 재검증 (A)의 유일한 미해소 결함 `native-select`(폼 컨트롤 폰트 16px 미만 →
> iOS Safari 포커스 시 페이지 자동확대)를 사용자 승인에 따라 수정했다. 이번 범위는 `<select>`만.

**상수화 판단**: 인라인 `text-base sm:text-sm`을 11군데에 흩뿌리는 대신
`src/components/nav/touchTarget.ts`에 상수 2개를 추가하고 각 `<select>`가 참조하게 했다.
이미 같은 파일이 `TOUCH_TARGET`·`TOUCH_TARGET_ICON`·`TOUCH_TARGET_FIELD`로 "값이 흩어지면 새
컨트롤이 추가될 때 조용히 어긋난다"는 이유를 명시해 둔 관례가 있어, 같은 이유가 그대로 적용된다.
원래 `text-xs`였던 조밀한 컨트롤(Ask 스코프 선택, 전사 편집 화자 선택)은 데스크톱 밀도를
유지해야 해 별도 상수로 분리했다.

- `TOUCH_FIELD_TEXT = 'text-base sm:text-sm'` — 일반 폼 컨트롤(9곳)
- `TOUCH_FIELD_TEXT_COMPACT = 'text-base sm:text-xs'` — 조밀 컨트롤(2곳)

두 상수 모두 **왜 16px인가**(iOS Safari 자동확대 트리거, Tailwind `text-base` = 1rem = 16px가
경계선)와 **왜 `sm:` 이상에서 되돌리는가**(자동확대는 iOS Safari 고유 동작이라 `TOUCH_TARGET`의
"터치 대상 크기는 뷰포트가 아니라 입력 장치의 문제"라는 논거가 적용되지 않는다)를 주석으로 남겼다.

**변경된 `<select>` 11개 / 10개 파일**(`ShareDialog.tsx`가 2개) (전수 grep `<select` 기준, B-1 목록보다 3곳 많다 —
`FilterFields.client.tsx`·`knowledge/new/page.tsx`·`KnowledgeDetail.client.tsx`·
`TemplateForm.client.tsx`·`TranscriptEditor.tsx`가 B-1 예시에 없었다):

| 파일 | 개수 | 적용 상수 |
|---|---|---|
| `src/app/(main)/recordings/upload/page.tsx` | 1 | `TOUCH_FIELD_TEXT` |
| `src/app/(main)/collections/_components/FilterFields.client.tsx` | 1 | `TOUCH_FIELD_TEXT` |
| `src/app/(main)/knowledge/new/page.tsx` | 1 | `TOUCH_FIELD_TEXT` |
| `src/app/(main)/knowledge/[id]/KnowledgeDetail.client.tsx` | 1 | `TOUCH_FIELD_TEXT` |
| `src/app/(main)/templates/_components/TemplateForm.client.tsx` | 1 | `TOUCH_FIELD_TEXT` |
| `src/components/analysis/ShareDialog.tsx` | 2 | `TOUCH_FIELD_TEXT` |
| `src/components/recording/AnalysisResultPanel.tsx` | 1 | `TOUCH_FIELD_TEXT` |
| `src/components/recording/NotebookPanel.tsx` | 1 | `TOUCH_FIELD_TEXT` |
| `src/app/(main)/ask/[threadId]/AskThread.client.tsx` | 1 | `TOUCH_FIELD_TEXT_COMPACT` |
| `src/components/recording/TranscriptEditor.tsx` | 1 | `TOUCH_FIELD_TEXT_COMPACT` |

**테스트**: 기존 테스트 중 `<select>`의 클래스 문자열을 셀렉터로 잡는 것은 없어(전 테스트에서
`text-sm`·`text-xs`·`TOUCH_TARGET` 문자열 검색 0건) 깨진 테스트는 없다. 회귀 방어로
`src/app/(main)/recordings/upload/__tests__/page.test.tsx`에 단언 1건을 추가했다(신규 파일 생성
아님 — 기존 파일에 케이스 추가). jsdom은 Tailwind를 계산하지 않으므로 실제 px가 아니라
**클래스 계약**(상수가 `text-base`를 포함하고 `text-sm`/`text-xs`를 기본값으로 갖지 않는지 +
`<select>`가 그 상수의 클래스를 실제로 갖는지)을 고정한다.

**조사만 하고 수정하지 않은 것** — 16px 미만 `<input>`/`<textarea>`: **40건**(`<input>` 34,
`<textarea>` 6). `text-sm` 38건·`text-xs` 2건(`TemplateForm.client.tsx:172,196`).
타입별로는 `text`(기본) 29 · `number` 3 · `date` 2 · `textarea` 6 — 전부 키보드 포커스를 받아
자동확대 트리거 조건에 걸리는 것들이다(`file`·`checkbox`류는 해당 없음, 실제로 한 건도 없었다).
파일별: `admin/keys/page.tsx` 5, `TemplateForm.client.tsx` 7, `ContextForm.tsx` 4,
`FilterFields.client.tsx` 4, `knowledge/new/page.tsx` 3, `KnowledgeDetail.client.tsx` 3,
`tags/page.tsx` 2, `recordings/upload/page.tsx` 2, 나머지 10개 파일 각 1
(`notebooks/page.tsx`, `NotebookDetail.client.tsx`, `collections/new/page.tsx`,
`CollectionDetail.client.tsx`, `search/page.tsx`, `AskThread.client.tsx`,
`NameForm.client.tsx`, `DataPanel.client.tsx`, `TagPanel.tsx`, `TranscriptEditor.tsx`).
`<select>`와 달리 이들은 개수가 많고 폼 레이아웃 전반의 시각 밀도에 영향을 주므로 별도 라운드
판단 재료로만 남긴다. 상수는 이미 있으니 적용 자체는 기계적이다.

**검증 미실행**: 로컬(macOS/NFS)에 `node_modules`가 없어 `typecheck`/`test`/`lint`를 돌리지
못했다. 실환경(`ssh home_ubuntu`) 검증은 Leader가 수행. 커밋하지 않고 작업트리에 남겨 뒀다.

#### 2차 수정 — Reviewer CONDITIONAL PASS 대응 (M1·M2·L1)

1차 구현(`text-base sm:text-sm`)은 실환경 검증을 통과했으나(typecheck 0 · lint 0 · 123 suites /
1,512 passed) Reviewer가 MEDIUM 2건을 지적해 다음과 같이 고쳤다.

**M1 — 게이팅 기준을 뷰포트 폭에서 입력 장치로 교체**. `sm:`은 min-width 640px인데 iPhone
가로 모드가 844~932px라, 세로에서 16px이던 셀렉트가 가로로 돌리면 14px가 되어 자동확대가
되살아난다 — 주석에 적은 논거("자동확대는 입력 장치의 문제")와 구현(폭 게이팅)이 어긋나 있었다.
Leader가 제시한 두 안 중 **`[@media(hover:hover)]` 임의 변형**을 택했다:

- `TOUCH_FIELD_TEXT = 'text-base [@media(hover:hover)]:text-sm'`
- `TOUCH_FIELD_TEXT_COMPACT = 'text-base [@media(hover:hover)]:text-xs'`

**전 구간 `text-base`(대안 B)가 아니라 이쪽을 택한 근거**: 이 변형은 **실패 방향이 안전하다**.
Tailwind v4 빌드가 이 임의 변형을 생성하지 못하는 최악의 경우에도 남는 값은 `text-base`뿐이라
결과가 정확히 대안 B(전 구간 16px)와 같아진다 — 즉 "동작하지 않으면 결함이 되살아나는" 종류의
영리함이 아니다. 반면 성공하면 데스크톱 시각 밀도(14px/12px)를 그대로 지킨다. 프로젝트는
Tailwind v4(`@tailwindcss/postcss` ^4, `globals.css`의 `@import "tailwindcss"`)이고 상수가
평문 클래스 문자열이라 v4 소스 스캔에 그대로 잡힌다(`TOUCH_TARGET_FIELD`의 `min-h-11`이 같은
방식으로 이미 동작 중). 이 "실패해도 구멍이 없다"는 근거를 상수 주석에도 남겼다.
→ **데스크톱 밀도가 1차 검증 때와 달라 보이는지는 실환경 빌드에서 확인 필요**(육안 1회면 충분:
마우스 있는 브라우저에서 셀렉트 글자가 14px로 보이면 변형이 생성된 것이다).

**M2 — 회귀 방어를 소스 레벨 전수 검사로 확장**. 1차의 렌더 단언은 업로드 화면 1곳만 막았다.
`src/components/nav/__tests__/MainNav.test.tsx`에 `describe('touchTarget — 네이티브 select
폰트 크기 전수 검사')` 1건을 추가해, `src/` 전체 `.tsx`를 훑어 **모든 `<select>` 여는 태그가
`TOUCH_FIELD_TEXT`/`TOUCH_FIELD_TEXT_COMPACT` 중 하나를 참조하는지** 검사한다. 새로 추가되는
select도 자동으로 걸린다. 여는 태그 끝은 속성 안의 화살표 함수(`=>`)와 구분해야 해서 이 코드베이스
포매팅 관례대로 "제 줄에 혼자 있는 `>`"로 판정하고, 스캔이 고장 나 0건을 훑고 통과하는 일을 막으려
`checked >= 11` 하한도 함께 단언한다. 파일을 `nav/__tests__`에 둔 이유는 `touchTarget.ts`가 그
디렉터리 소유이기 때문(신규 테스트 파일 생성 아님 — 기존 파일에 describe 추가).
1차의 업로드 렌더 단언은 Leader 지시대로 그대로 뒀다(상수 자체의 계약 + 실제 렌더 결과 검증).
동일 스캔 로직을 파이썬으로 재현해 현재 소스에서 `checked=11, offenders=[]`임을 미리 확인했다
(로컬에서 jest는 여전히 실행 불가).

**L1 — 이력서 표기 정정**: "11개 / 11개 파일" → **11개 select / 10개 파일**(`ShareDialog.tsx` 2개).

`<input>`/`<textarea>` 40건은 지시대로 계속 손대지 않았다.

### Reviewer — native-select 16px (2026-09-18)

> Reviewer. `cb182cc`(task-037 1번, mindmap·share JSON 지시문)는 이미 커밋됐으므로 감사 대상에서
> 제외 — 작업트리에 남은 native-select 16px 변경(`touchTarget.ts` + 11개 `<select>` + 회귀 테스트
> 1건)만 감사했다. `npm run typecheck`/`lint`/`test`는 Leader가 실환경에서 이미 실행·통과 확인했다고
> 전달받아 재실행하지 않았다(로컬에 `node_modules` 없음).

**판정: CONDITIONAL PASS**

#### 1. 전수성 — 문제 없음

`grep -rn "<select" src`로 전수 재확인: 11개 `<select>` / 10개 파일, 전부 `TOUCH_FIELD_TEXT` 또는
`TOUCH_FIELD_TEXT_COMPACT`를 참조하도록 바뀌어 있다. `react-select`/`Listbox`/`Combobox` 등 대체
위젯, `createElement('select')` 동적 생성, 조건부 렌더 안의 select도 별도로 찾아봤으나 없다 —
프로젝트의 모든 드롭다운은 네이티브 `<select>`뿐이다. 놓친 항목 없음.

- LOW — Developer 로그(715행 근방)의 "**변경된 `<select>` 11개 / 11개 파일**"이라는 표기는 오기다.
  바로 아래 표가 10개 파일(그중 `ShareDialog.tsx`만 2개)임을 보여준다 — 코드는 맞고 기록만 틀렸다.
  vault 이력서 정확성을 위해 "11개 셀렉트 / 10개 파일"로 정정 권고.

#### 2. `sm:` 되돌림의 타당성 — MEDIUM (추측, 미검증)

`touchTarget.ts`의 새 주석은 "자동확대는 iOS Safari 고유 동작이고 `TOUCH_TARGET`의 '입력 장치의
문제'라는 논거가 적용되지 않는다"고 스스로 적어 놓고도, 실제 구현은 여전히 **뷰포트 폭**(`sm:`
= min-width 640px, 이 프로젝트에 `tailwind.config`가 없어 v4 기본값)을 게이팅 조건으로 쓴다.
iPad(세로 768px~, 가로 1024px~)는 640px를 넘으므로 `sm:` 구간에 들어가 `text-sm`(14px)로 되돌아가는데,
iOS Safari의 포커스 자동확대는 (내 조사로는) 화면 폭이 아니라 **터치 기반 텍스트 입력 + 계산된
폰트 크기 16px 미만**으로 트리거되는 것으로 알려져 있고, 이는 데스크톱 Safari에는 없는 동작이지만
iPadOS Safari에는 일반적으로 존재한다(단, iPadOS "요청 데스크톱 웹 사이트" 설정이 기본 On인
기기·버전에서는 데스크톱 뷰포트로 렌더돼 동작이 달라질 수 있다는 보고도 있어 기기·설정 의존적이다).
**이 부분은 실기기 검증 없이는 확정할 수 없는 추측이다.** 그러나 코드 내 주석의 자체 논거
("뷰포트가 아니라 입력 장치 문제")와 실제 구현("뷰포트 폭으로 게이팅")이 논리적으로 어긋난다는
점은 코드만으로도 확인되는 사실이다 — 이 모순 자체가 지적 대상이다.

- 권고: B-1 "(B) 사용자 확인 필요" 표에 "iPad Safari에서 `sm:` 구간 진입 시(가로/세로 모두) 노트북
  선택 드롭다운 포커스가 여전히 페이지를 확대시키는지" 항목을 추가해 `native-select`를 "완전
  해소"가 아니라 "iPhone 폭에서는 해소, iPad 폭은 미검증"으로 재분류할 것.
- 대안: 확대 방지가 목적이라면 `sm:` 되돌림 자체를 없애고 항상 16px를 쓰거나(시각 밀도 손실은
  미미), 뷰포트 폭 대신 `@media (hover: hover) and (pointer: fine)`처럼 실제 입력장치를 게이팅
  조건으로 쓰는 방법이 더 주석의 논거와 일치한다.

#### 3. 상수화 위치 — LOW (경미한 개념 혼입, 차단 사유 아님)

`touchTarget.ts`는 파일 서두 주석상 "터치 **타깃 크기**"(높이/너비)가 책임인데, 이번에 추가된
2개 상수는 **폰트 크기**(iOS 자동확대 방지)를 다룬다 — 파일의 원래 관심사와 정확히 일치하지는
않는다. 다만 Developer가 새 주석에서 이 차이를 명시적으로 인지하고 설명해 뒀고(28~44행), 상수 2개만
을 위해 별도 파일을 만드는 것도 과할 수 있어 — 차단할 사유는 아니고 네이밍(`TOUCH_TARGET_*` vs
`TOUCH_FIELD_TEXT*`)으로 구분되는 점도 완화 요인이다. `_COMPACT` 분리(9곳 vs 2곳)는 Ask 스코프
선택·전사 화자 선택이 실제로 조밀한 UI라는 근거가 있어 타당한 분리로 판단한다.

#### 4. 시각 회귀 위험 — 코드 검토로는 문제 없음, 육안 확인 권고

`ShareDialog.tsx`(209, 282행)의 두 select는 `flex flex-col` 라벨 안에서 단독 줄을 차지해 폭
640px 이하에서도 다른 요소와 나란히 정렬될 일이 없다. `AskThread.client.tsx`(308행)는
`flex items-center` 행 안에 있지만 `items-center`가 수직 정렬을 흡수하고, 애초에
`TOUCH_TARGET_FIELD`(`min-h-11`=44px)가 이미 14→16px 폰트 차이보다 훨씬 큰 높이를 강제하고
있어 행 높이가 크게 흔들릴 가능성은 낮다. `TranscriptEditor.tsx`(181행)는 `self-start`로
독립된 줄이라 정렬 파트너가 없다. 코드상 레이아웃이 깨지는 지점은 못 찾았으나, 이 판단은 실제
렌더링(폰트 실측 폭)을 보지 못한 상태의 코드 추론이므로 QA 단계에서 375px 폭 기준 육안 확인을
권고한다(특히 `ShareDialog`처럼 모달 폭이 좁은 화면).

#### 5. 회귀 단언의 실효성 — MEDIUM

`recordings/upload/__tests__/page.test.tsx`에 추가된 테스트는 (a) `TOUCH_FIELD_TEXT` 상수
자체가 `text-base`를 포함하고 `text-sm`/`text-xs`로 시작하지 않는지, (b) `/recordings/upload`
페이지의 그 select가 실제로 그 상수의 클래스를 갖는지를 고정한다. jsdom이 Tailwind를 계산하지
않는 제약상 **클래스 계약**만 지키는 것은 맞는 접근이나, (a) 검증 덕분에 상수 자체가 되돌아가면
**11개 select 전부**에 대해 빨간불이 되지만, (b) 검증은 "누군가 특정 select의 className에서
상수 참조를 빼고 `text-sm`을 하드코딩으로 되돌리는" 회귀는 **`recordings/upload` 한 곳만** 잡고
나머지 9개 select(사실상 10개 — `ShareDialog` 2곳 포함)는 무방비다. 상수 자체 회귀는 전수 방어,
개별 select의 참조 누락은 1/11만 방어 — 절반의 방어망이다.

- 권고: 모든 select를 순회하며 `TOUCH_FIELD_TEXT`(또는 `_COMPACT`)를 실제로 쓰는지 검증하는
  가벼운 정적 검사(예: 각 select 렌더 테스트에 한 줄 assertion 추가, 또는 `grep` 기반 lint 규칙)를
  추가하면 좁힐 수 있다. 이번 라운드를 막을 정도는 아니라고 판단해 MEDIUM으로 유지한다.

#### 6. 범위 준수 — 문제 없음

`git diff --stat`에 `src/lib/ai/*`·`src/lib/share/*`·`scripts/*` 경로가 전혀 나타나지 않아
task-037 1번(이미 커밋된 mindmap·share 수정) 영역을 건드리지 않았음을 확인했다. `<input>`/
`<textarea>` diff도 전수 확인했으나 추가된 줄에 `<input`/`<textarea` 패턴이 전혀 없어 — Developer
로그의 "40건은 조사만 하고 수정하지 않았다"는 진술과 diff가 일치한다.

#### Developer 조치 항목 정리

1. (MEDIUM) `sm:` 되돌림이 iPad Safari(폭 640px 이상)에서 자동확대를 재유발하지 않는지 실기기로
   확인 — 확인 전까지 B-1 표의 `native-select`를 "iPhone 폭 해소 확정, iPad 폭 미검증"으로 정정.
   확인 결과 iPad에서도 재현되면 `sm:` 되돌림 자체를 재검토(§2 대안 참고).
2. (MEDIUM) 회귀 테스트를 `recordings/upload` 1곳에서 11개 select 전체(또는 최소한 그룹 대표
   샘플)로 확장 — 개별 select의 상수 참조 누락을 잡을 수 있도록.
3. (LOW) vault 이력서 715행 근방 "11개 / 11개 파일" 표기를 "11개 셀렉트 / 10개 파일"로 정정.

Critical 0 / High 0 / Medium 2 / Low 2 — 기준상 PASS 문턱(Critical 0 + High ≤1)은 넘지만, §2의
모순(주석 논거와 구현 불일치)이 이번 수정의 존재 이유(iOS 자동확대 방지) 자체를 부분적으로
무력화할 수 있는 미검증 가정이라 QA 단계 진입 전에 최소 항목 1(실기기 확인)은 짚고 넘어가길
권고해 CONDITIONAL PASS로 판정한다.


### 배포 검증 (2026-09-18)

`cb182cc` 커밋 후 실제 배포까지 마치고 **라이브 코드로 재확인**했다.

- `git config core.filemode false` 적용 — NFS 마운트가 만들던 `mode 100644 => 100755` **283건**이
  커밋에 딸려 들어가는 것을 막았다. 커밋은 실제 변경 11개 파일만 담았다.
- `npm run build` **exit 0** → `pm2 restart voicevault` → `status=online`, `/login` **200**.
- **재기동된 라이브 코드로 하네스 재실행**: 실패 **0/14** · 1차 통과 **14/14** · 전 호출 `calls=1`.
  수정 전 상태(실패 4/14 · 1차 통과 0/14)와 대비된다. 표본은 동일 고정.

> 커밋 자체는 다른 세션이 09:00:18에 먼저 만들었다(`cb182cc`, 코드 4 + vault 7 = 11개 파일).
> 내용이 완전하고 모드비트 오염도 없어 그대로 사용했다.

### QA — native-select 16px (2026-09-18)

Developer가 Reviewer CONDITIONAL PASS의 M1(게이팅을 `sm:`→`[@media(hover:hover)]`로 교체)·M2
(11개 select 전수 회귀 테스트)·L1(이력서 표기 정정)을 반영한 작업트리 diff를 실행 검증했다.
`npm typecheck/lint/test/build`는 Leader가 이미 실환경(ssh `home_ubuntu`)에서 통과 확인했으므로
재실행하지 않았고, 이번 QA는 **M2 단언의 실효성**(뮤테이션 테스트)과 **전수성**을 직접 실증했다.

**판정: PASS**

1. **뮤테이션 (a) — select 1곳에서 상수 참조 제거** (`AskThread.client.tsx`의
   `${TOUCH_FIELD_TEXT_COMPACT}` → `text-xs`로 되돌림) →
   `MainNav.test.tsx`의 소스 전수 스캔 테스트가 **FAIL**:
   ```
   ✕ src/의 모든 <select>가 TOUCH_FIELD_TEXT(_COMPACT)를 참조한다
   - Array []
   + Array ["app/(main)/ask/[threadId]/AskThread.client.tsx (offset 10653)"]
   ```
   원복 후 재실행 → 16/16 PASS 확인.

2. **뮤테이션 (b) — `touchTarget.ts`의 `TOUCH_FIELD_TEXT`를 `'text-sm'`으로 되돌림** →
   `recordings/upload/__tests__/page.test.tsx`의 상수 계약 테스트가 **FAIL**:
   ```
   ✕ native-select — 셀렉트는 모바일에서 16px 이상(text-base) 폰트를 쓴다
   Expected value: "text-base"
   Received array: ["text-sm"]
   ```
   (참고: M2의 소스 스캔 테스트는 "상수를 참조하는가"만 검사하므로 이 뮤테이션은 걸지 않는다 —
   상수의 **값**은 별도로 이 계약 테스트가 지킨다. 두 테스트가 서로 다른 축을 담당해 상호보완.)
   원복 후 재실행 → 23/23 PASS(두 스위트 합산) 확인.

   두 뮤테이션 모두 원복 완료. `git --no-pager diff --stat`로 대조한 결과 작업트리는 뮤테이션
   전(Developer가 남긴 diff)과 완전히 동일 — `AskThread.client.tsx` 4줄(+2/-2), `touchTarget.ts`
   25줄(+25) 그대로.

3. **전수성 재확인** — `grep -rn '<select' src --include='*.tsx' | grep -v __tests__` → **11개**
   (`recordings/upload/page.tsx`, `templates/_components/TemplateForm.client.tsx`,
   `collections/_components/FilterFields.client.tsx`, `knowledge/new/page.tsx`,
   `knowledge/[id]/KnowledgeDetail.client.tsx`, `ask/[threadId]/AskThread.client.tsx`,
   `recording/TranscriptEditor.tsx`, `recording/AnalysisResultPanel.tsx`,
   `recording/NotebookPanel.tsx`, `analysis/ShareDialog.tsx`×2). `TOUCH_FIELD_TEXT` 계열을
   참조하는 파일 수는 **10개** — `ShareDialog.tsx` 1개 파일에 select 2개가 몰려 있어
   11개/10개로 정확히 일치. L1 정정 표기와 부합. 어긋남 없음.

4. **범위 준수** — diff에 `<input>`/`<textarea>` 변경 없음(select 태그와 그 import 줄만 변경).
   `src/lib/ai/*`·`src/lib/share/*`는 diff에 등장하지 않음. 스코프 이탈 없음.

5. **부수 변경 확인**
   - `scripts/_measure-sync-paths.ts` → `scripts/measure-sync-paths.ts` 이름 변경: 코드상
     남은 참조(`scripts/`, `agent-vault/`, `package.json`) 검색 결과 `_measure-sync-paths`를
     실제로 가리키는 곳은 없고, `task-036-sync-path-measurement.md:163`·`20-Log/2026-09-09.md:9`
     2건만 남아 있는데 둘 다 **그 라운드 당시의 임시 파일명을 가리키는 역사 기록**이라 지침대로
     그대로 두는 것이 맞다.
   - `sync-local.sh`의 `scripts/` 미러링 + `package.json`의 `measure:sync` 스크립트: 실행해
     확인함 — `bash scripts/sync-local.sh` 동기화 완료 로그 → 표본 스코프(`role=OWNER · 후보
     8건`) 및 선택된 `analysisId`(long/short 각 1건) 출력 → LLM 호출 시작(`[mindmap/long(자동)
     #1] OK …`)까지 확인 후 `timeout 60`으로 중단(LLM 14회 호출을 끝까지 돌리지 않음, 지침 준수).
     정상 동작.

**결론**: Reviewer M1·M2·L1 모두 실측으로 확인됐고, M2 단언은 뮤테이션 2건 모두에서 의도대로
회귀를 잡는다(단, 값 자체의 회귀는 별도 계약 테스트가 담당 — 위 (b) 참고). Critical/High 결함
없음. 부수 변경(스크립트 승격·measure:sync)도 이상 없음. **Leader에게 Pass 보고.**

### 배포 검증 — native-select (2026-09-18)

`7deaae5` 커밋 후 배포하고, **배포된 CSS에서 임의 변형이 실제로 생성됐는지**까지 확인했다.
Developer가 "만에 하나 생성되지 않아도 `text-base`가 남아 안전하다"고 설계해 뒀지만,
그 경우 데스크톱 밀도 유지라는 절반은 조용히 죽는 셈이라 눈으로 확인할 값어치가 있었다.

- `npm run build` **exit 0** → `pm2 restart voicevault` → `status=online`, `/login` **200**
- 빌드 산출 CSS(`.next/static/chunks/*.css`)에서 확인:

```css
@media (hover:hover){
  .\[\@media\(hover\:hover\)\]\:text-sm{font-size:var(--text-sm);…}
  .\[\@media\(hover\:hover\)\]\:text-xs{font-size:var(--text-xs);…}
}
```

→ **Tailwind v4가 임의 변형을 정상 생성했다.** 터치 기기는 16px, 마우스 있는 환경만 원래 밀도로
되돌아간다. 의도대로 동작한다.

> 확인 과정에서 한 번 헛짚었다 — `grep "media(hover"`가 0건이라 "컴파일 안 됨"으로 읽었는데,
> CSS가 `media\(hover\:hover\)`로 이스케이프하기 때문이었다. **빌드 산출물을 grep으로 검증할
> 때는 이스케이프를 감안할 것.**

#### 커밋에 딸려 들어간 것 2건 (정리함 / 남김)

- **정리함**: `git add -A`가 Synology NAS 메타데이터(`@eaDir/*@SynoEAStream`) 22건을 담았다.
  인덱스에서 제거하고 **`.gitignore`에 `@eaDir/` 등록** 후 amend. NFS 마운트라 어느 디렉토리에서든
  생기므로 앞으로 재발하지 않는다.
- **남김**: `agent-vault/10-Flow/tasks/task-038-transcript-proofread.md`가 함께 커밋됐다.
  **이 라운드가 만든 문서가 아니다**(다른 세션 작업물이 작업트리에 있던 것). vault 문서라
  기능 영향은 없으나, 내가 검토하지 않은 내용이 내 커밋에 들어갔다는 점을 기록해 둔다.

## 최종 요약

### 1번 — mindmap·share 502 소멸 (완결)

**마인드맵과 공유 미리보기가 실데이터에서 3~4번에 한 번씩 502로 죽던 것이 사라졌다.**
실패 **4/14 → 0/14**, 게다가 **1차 통과 0/14 → 14/14**.

원인은 전부 같은 종류였다 — **스키마가 요구하는 것을 프롬프트가 말해주지 않는다.**
분석 경로만 살아남았던 이유도 이것으로 설명된다. 세 군데를 고쳤다:

1. `SYSTEM_MINDMAP`·`SYSTEM_FORMAT`에 *"어떤 경우에도 응답은 JSON 객체 하나뿐이다"* 이식
   (분석 경로에서 이미 검증된 문장을 그대로 옮겼다 — 새로 발명하지 않았다).
2. `MINDMAP_SCHEMA.required`를 `['title']`로 완화 — 재귀 스키마라 말단 노드까지 `children: []`를
   강제하고 있었는데, `capMindMapTree`가 어차피 정규화한다.
3. **`SYSTEM_MINDMAP`에 노드가 갖는 키를 명시** — 이게 결정적이었다.

**1·2번만으로는 절반만 고쳐졌다.** 실패율은 0이 됐지만 마인드맵은 여전히 매번 재시도했고
(1차 통과 0/7) 소요는 오히려 늘었다. 원문을 포착해 보니 **모델이 모든 노드에 `id` 필드를 붙여**
`additionalProperties: false`에 전 노드가 걸리고 있었다. 3번을 추가하자 14/14가 됐다.
스키마를 푸는 대신 프롬프트를 고친 이유는, 그 검사가 *모델이 `children` 대신 엉뚱한 키로
트리를 내면 빈 마인드맵이 조용히 저장되는 것*을 막는 유일한 방어선이기 때문이다.

**곁들여 얻은 것**: 모든 호출이 2회씩 나가던 것이 1회로 줄어 **속도도 같이 좋아졌다** —
마인드맵 33.3초 → 21.4초, 공유 미리보기 141.6초 → 44.4초.

**이 결함이 오래 숨어 있던 이유**도 분명해졌다. 30초짜리 검증용 녹음으로는 6/6 통과한다.
테스트 데이터로는 원리적으로 안 잡히는 종류였고, `mindmapPrompt.test.ts`는 오히려
**결함을 정상 동작으로 고정**하고 있었다(이번에 교체).

검증: typecheck exit 0 · lint 0 errors · **1,511 tests 통과** · 하네스 exit 0(동일 표본 고정 재실측).

> ⚠️ **아직 커밋·배포 전이다.** 작업트리에만 있다 — pm2 재기동이 필요하다.

### 2번 — B-1 잔여 재검증 (코드 레벨 완료)

재검증 대기였던 `cite-chip`(모양 일관성·줄 겹침)과 `edit-touch`는 **코드로 해소 확정**했다.
대신 **새 결함을 찾았다** — 전 프로젝트 `<select>`가 `text-sm`/`text-xs`라 **16px 미만**이고,
이는 iOS Safari가 포커스 시 화면을 자동 확대하는 조건이다. 수정 diff는 첨부했으나
**적용 여부는 사용자 판단 대기**(UI 전반에 걸친 변경이고, 효과 확인에 실기기가 필요하다).

나머지 **6건은 실기기 육안이 필수**다 — 확인 절차는 위 (B) 표에 한 줄씩 적어뒀다.

### 3번 — B-2 E2E 시나리오 갱신 (문서 완료, 실행은 승인 대기)

원본 55행을 전수 처리했다(유효 41 · 갱신 14 · 폐기 0) + **신규 16건** = **총 71건**.
가장 크게 바뀐 곳은 셋이다 — ① task-015가 삭제·수정 수단을 전부 구현해 "수단이 없음을 확인하는"
시나리오 6건이 "동작하는지 검증하는" 시나리오로 성격이 뒤집혔고 ② Ask가 동기→비동기로 바뀌어
RUNNING·409·복원 검증이 새로 필요하며 ③ 네비게이션이 모바일 드로어로 전면 개편됐다.

**실제 브라우저 실행은 사용자 승인 대기**다. 선결 조건(MEMBER용 보조 계정, M4 응답성 사전 확인,
Part L5 최종 제출 금지)은 [[task-014-live-browser-e2e]] 갱신 섹션에 정리했다.
