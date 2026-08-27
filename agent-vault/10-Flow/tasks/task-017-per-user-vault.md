---
tags:
  - type/task
  - domain/knowledge-vault
  - domain/storage
aliases:
  - 계정별 vault 분리
status: doing
updated: 2026-08-27
---
# task-017 knowledge-vault 계정별 경로 분리

## 사용자 요구

> "모든 파일들은 계정별로 관리되어야하므로 `/project/files/voicevault/users` 하위에 계정별 경로를 생성해서 관리하도록 해주는것도 함께 진행하고 **전사작업 후에 배포**하도록 해줘"

직전 [[task-016-diarization-enable]] 후속으로 `VAULT_ROOT`를 `VoiceVault/knowledge-vault/`(소스 트리) → `files/voicevault/knowledge-vault/`(데이터 루트)로 이미 옮겼다(커밋 `0b58990`, **미배포**). 이번 라운드는 거기서 한 단계 더 들어가 **계정별 서브루트**로 분리한다.

```
변경 전: files/voicevault/knowledge-vault/                     (전 계정 공용 1개)
변경 후: files/voicevault/users/<userId>/knowledge-vault/      (계정별)

files/voicevault/users/<userId>/
├── recordings/<recordingId>/original.*   ← 기존(storage.ts, 변경 없음)
└── knowledge-vault/                      ← 신규 위치
```

원본 음성이 이미 `users/<userId>/` 아래에 있으므로, vault도 같은 계정 폴더에 넣으면 **한 계정의 데이터가 한 디렉토리에 모인다** — 계정 삭제·이관·용량 산정이 디렉토리 하나 단위로 끝난다.

## 이 설계는 원래 예정돼 있었다

[[task-005-phase4-obsidian-vault]] Analyst 전제 ①에 이미 적혀 있다.

> "멀티테넌트가 필요해지면 `knowledge-vault/u-<userId>/` 서브루트 방식으로 확장(**구조 변경 없이 루트만 한 단계 추가되도록 아래 모든 경로는 vault 루트 기준 상대경로로 정의**)"

즉 모든 경로가 이미 vault 루트 기준 상대경로로 짜여 있어, 루트를 계산하는 지점만 바꾸면 된다. 다만 사용자 지시는 `knowledge-vault/u-<userId>/`가 아니라 **`users/<userId>/knowledge-vault/`**이므로 후자를 따른다(원본 음성과 같은 계정 폴더를 공유하는 쪽이 위 이점이 크다).

## ⚠️ 이 변경의 핵심 위험 — 경로에 변수가 처음 들어온다

지금까지 `VAULT_ROOT`는 **고정 상수**였다. `resolveVaultPath`의 prefix 검사는 "고정된 루트" 아래인지만 보면 됐다.

이제 `userId`가 **경로 구성요소**가 된다. 이것이 이 라운드의 유일한 보안 쟁점이다:

- `userId`가 `..`, `/`, 절대경로, 빈 문자열, 유니코드 정규화 변종 등을 담으면 **계정 경계를 넘거나 vault 밖으로 탈출**할 수 있다.
- 현재 `userId`는 Prisma cuid(영숫자)라 실제로는 안전하지만, **그 사실에 의존하지 말 것**. `developer.md`의 "클라이언트를 신뢰하지 않는 원칙 — 서버 양쪽 다"와 [[task-005-phase4-obsidian-vault]]가 세운 "경로 탈출 방지가 최우선" 원칙을 그대로 적용한다.
- `path.resolve`는 절대경로 세그먼트를 만나면 앞선 인자를 **버린다** — `resolveVaultPath('/etc/passwd', 'x.md')` 같은 주입이 성립하지 않도록 userId를 루트 계산에 쓰기 **전에** 검증해야 한다.

## 요구사항

### R1. `paths.ts` — 루트를 계정별 함수로

- `VAULT_ROOT` 상수 제거 또는 `USERS_ROOT`(= `files/voicevault/users`)로 대체.
- `getVaultRoot(userId: string): string` 신설 — `<USERS_ROOT>/<userId>/knowledge-vault`.
- **`userId` 검증을 별도 함수로 분리**하고 부적합하면 **예외를 던진다**(조용히 통과 금지). 허용 형식은 실제 id 생성 방식(Prisma cuid)을 확인해 정하되, 최소한 경로 구분자·`..`·`.`·빈 문자열·절대경로·널바이트를 거부할 것. 화이트리스트(허용 문자 집합) 방식을 권장한다 — 블랙리스트는 새 우회가 계속 생긴다.
- `resolveVaultPath(userId, ...segments)`로 시그니처 변경. 기존 prefix 검사 로직(`${root}${path.sep}` 비교로 `knowledge-vault-evil/` 형제 디렉터리 우회 차단)은 **그대로 유지**하되 계정별 루트 기준으로 동작해야 한다.

### R2. 호출부 3개 파일에 `userId` 전달

`baseBuilder.ts`(2곳) · `mocBuilder.ts`(3곳) · `noteBuilder.ts`(5곳 + `walkMarkdownFiles(VAULT_ROOT, ...)` 1곳, 총 6곳).

세 파일 모두 이미 `user`/`recording.user`/`ks.user`를 조회해 OWNER 게이트를 검사하므로 **userId는 이미 손 안에 있다** — 새로 조회할 필요가 있는지 먼저 확인하고, 불필요한 추가 쿼리를 만들지 말 것.

`noteBuilder.ts:785`의 `walkMarkdownFiles(VAULT_ROOT, NOTE_SKIP_DIRS)`는 **전체 vault를 순회**하는 코드다. 계정별로 바뀌면 **해당 계정의 vault만 순회**해야 한다 — 이 지점이 누락되면 계정 간 데이터가 새는 정확한 지점이므로 특히 주의.

### R3. OWNER 게이트는 이번 범위 밖 — 건드리지 말 것

현재 `mocBuilder:92` · `baseBuilder:136` · `noteBuilder:730,827`이 `role !== 'OWNER'`면 조용히 no-op한다. 이 게이트가 존재한 이유는 **"단일 공용 vault에 MEMBER 데이터가 섞이면 프라이버시 문제"**([[task-005-phase4-obsidian-vault]] 전제 ①)였고, 계정별 분리로 그 근거는 사라진다.

**그러나 이번 라운드에서 해제하지 않는다.** 해제는 "누구의 데이터가 파일로 쓰이기 시작하는가"를 바꾸는 제품 결정이고, 현재 사용자는 OWNER 1명뿐이라 실익도 없다. 게이트는 그대로 두고, **Leader가 사용자에게 별도로 보고**한다.

### R4. 테스트

- `paths.test.ts`: 기존 탈출 방지 케이스를 계정별 시그니처로 갱신 + **`userId` 자체를 통한 탈출 시도**를 신규 추가(`..`, `../../`, `/etc`, 빈 문자열, `.`, 널바이트, 경로 구분자 포함 등). 각각 예외를 던지는지 확인.
- **계정 격리 테스트 신규**: 서로 다른 두 userId가 만들어내는 경로가 겹치지 않고, 한 계정의 resolver로 다른 계정 디렉토리에 도달할 수 없음을 확인.
- 기존 `ownerGate.test.ts` 등 vault 테스트 11스위트가 계속 통과해야 한다(`__QA_TMP_VAULT_ROOT__` 패턴을 쓰는 테스트가 있으니 함께 정리).
- 전체 스위트 기준선: **75스위트 / 863 통과 + 1 skip**. 이보다 줄면 안 된다.

### R5. 데이터 이관 불요 — 단 확인은 할 것

`Analysis` 0건이라 vault 파일이 생성된 적이 없다(2026-08-27 실측). 구 경로 2곳(`VoiceVault/knowledge-vault/`, `files/voicevault/knowledge-vault/`) 모두 비어 있는지 **직접 확인**하고 결과를 기록할 것. 비어 있지 않으면 이관 계획을 Leader에게 보고하고 멈출 것.

## 제약

- **배포 금지**: 사용자의 35분 녹음이 전사 중이다. `npm run build`도 실행 중 서버의 `.next`를 갈아치우므로 금지. 빌드·재기동은 **Leader가 전사 완료 후** 수행한다. Developer는 `npx jest` / `npx tsc --noEmit`까지만.
- 라이브 NAS DB는 운영 데이터다. 파괴적 테스트 금지.
- `.env`·`scripts/grant-voicevault-user.sql`은 커밋 금지(평문 비밀번호).

## 진행 기록

### Developer (2026-08-27)

#### 변경한 파일

| 파일 | 변경 요지 |
|---|---|
| `src/lib/vault/paths.ts` | **전면 개편**. `VAULT_ROOT` 상수를 **삭제**하고 `USERS_ROOT`(= `files/voicevault/users`)로 대체. `assertSafeUserId(userId)`(신규, 화이트리스트 검증·위반 시 throw) · `getVaultRoot(userId)`(신규, `<USERS_ROOT>/<userId>/knowledge-vault`) 추가. `resolveVaultPath(userId, ...segments)`로 시그니처 변경 — 기존 `${root}${path.sep}` prefix 검사 로직은 **그대로 유지**하되 계정별 루트 기준으로 동작 |
| `src/lib/vault/baseBuilder.ts` | `resolveVaultPath` 2곳에 `userId` 전달(143·172). `baseBuilderUnlocked(userId)`가 이미 인자로 받고 있어 **추가 쿼리 없음** |
| `src/lib/vault/mocBuilder.ts` | `resolveVaultPath` 3곳에 `userId` 전달(97·143·148). `mocBuilderUnlocked(userId)` 인자 재사용 — **추가 쿼리 없음** |
| `src/lib/vault/noteBuilder.ts` | `resolveVaultPath` 5곳 + `walkMarkdownFiles` 1곳 = 6곳. import를 `VAULT_ROOT` → `getVaultRoot`로 교체. 내부 헬퍼 2개(`cleanupStaleNoteFiles`·`cleanupStaleKnowledgeNoteFiles`)에 `userId`를 첫 인자로 추가. `removeKnowledgeNoteFile(id)` → `removeKnowledgeNoteFile(id, userId)` **공개 시그니처 변경**. userId는 전부 기존 조회 결과(`recording.userId`·`ks.userId`)에서 가져와 **추가 쿼리 없음** |
| `src/app/api/knowledge-sources/[id]/route.ts` | 위 시그니처 변경에 맞춰 `removeKnowledgeNoteFile(id, session.user.id)`. 이 핸들러는 바로 위에서 `loadOwned(id, session.user.id)`로 소유권을 이미 확인하므로 별도 조회 불필요 |
| `src/lib/vault/__tests__/paths.test.ts` | 계정별 시그니처로 갱신 + userId 탈출·계정 격리 테스트 신규(아래 참조) |
| `src/lib/vault/__tests__/perUserVaultIsolation.test.ts` | **신규 스위트** — 빌더 레벨 계정 격리 회귀 테스트 4건 |
| `ownerGate` · `knowledgeNoteConcurrency` · `mocBuilderConcurrency` · `recordingNoteConcurrency` · `noteBuilderLatestAnalysis` · `noteBuilder` 테스트 6종 | `../paths` mock을 계정별 시그니처로 갱신(아래 "mock 설계" 참조) |

`removeRecordingNoteFile(recordingId, userId)`는 이미 `userId`를 받고 있어 호출부 변경이 없었다.

#### userId 검증 규칙과 근거

**규칙**: `/^[A-Za-z0-9_-]{1,64}$/` 화이트리스트. 불일치 시 예외(`[vault] 경로에 사용할 수 없는 userId입니다: …`). `typeof userId !== 'string'`도 함께 거부한다(TS 타입은 컴파일 타임 보장일 뿐이라 JSON 파싱 결과 등이 런타임에 흘러들 수 있다고 가정).

**허용 문자 집합을 그렇게 정한 근거 — 확인한 사실 2가지**:
1. `prisma/schema.prisma:16` — `User.id  String @id @default(cuid())`. 직접 읽어 확인.
2. 운영 데이터의 실제 값 — `files/voicevault/users/` 하위 디렉터리가 `cmtapzra80000w175bboprajx` 하나(소문자+숫자 25자, cuid 형태). `find`로 직접 확인.

**다만 그 사실에만 의존하지 않았다**: 이 검증의 목적은 "현재 cuid니까 안전하다"를 확인하는 것이 아니라, id 생성 방식이 무엇으로 바뀌든 경로로 쓰기 전에 형태를 독립적으로 강제하는 것이다. `[A-Za-z0-9_-]`는 cuid·cuid2·uuid를 모두 덮으므로 id 형식이 바뀌어도 정상 동작한다.

**설계 판단 — `path.resolve`의 "절대경로 세그먼트를 만나면 앞선 인자를 버린다" 특성 대응**: 검증을 `getVaultRoot` **안에서, 루트를 계산하기 전에** 수행한다. `resolveVaultPath`는 `getVaultRoot(userId)`를 먼저 호출하므로 userId 검증 → 루트 확정 → segments resolve → prefix 검사 순서가 강제된다. 이 순서가 핵심인 이유: 검증을 사후(resolve 후 prefix 비교)로 미루면 **"다른 계정 디렉터리로 이동"은 prefix 검사를 그대로 통과한다**(그 경로도 `USERS_ROOT` 아래이므로). 즉 기존 prefix 검사는 "vault 밖 탈출"만 막을 뿐 "계정 간 이동"은 원리상 못 막는다.

**추가 방어**: `getVaultRoot`가 계산 결과도 `USERS_ROOT` 하위인지 한 번 더 확인한다(검증 규칙이 나중에 완화돼도 여기서 걸리도록).

**길이 상한 64를 둔 이유**: cuid 25자·uuid 36자를 넉넉히 덮으면서 비정상 입력이 ENAMETOOLONG 같은 모호한 실패로 번지는 것을 막는다. 부작용으로 64자 초과 id 체계로 바꾸면 vault 동기화가 fail-closed로 멈춘다(호출부가 전부 fire-and-forget catch라 로그만 남고 본 기능은 정상). 보안 통제로서는 이쪽이 옳다고 판단했으나 **의도된 트레이드오프이므로 명시 기록**한다.

**`slug.ts`의 `assertSafeIdSegment`(동일 문자 집합)를 재사용하지 않고 별도로 둔 판단**: 두 안이 모두 성립했다. 재사용은 DRY이고, 분리는 `paths.ts`가 vault **루트**를 결정하는 보안 경계라는 점을 지킨다. 후자를 택했다 — `slug.ts`는 목적이 "파일명 미화"라서 그 규칙이 완화되는 변경(예: 유니코드 파일명 허용)이 루트 방어까지 조용히 약화시킬 수 있기 때문이다. 대신 `paths.ts` 주석에 두 함수의 관계를 명시했다.

#### R5 확인 결과 — 구 경로 2곳

`find`로 직접 확인(2026-08-27):

| 경로 | 결과 |
|---|---|
| `VoiceVault/knowledge-vault/` | **존재하지 않음**(task-016에서 이미 이동 완료) |
| `files/voicevault/knowledge-vault/` | **존재하나 완전히 비어 있음**(항목 0개, 0바이트) |

→ **이관 불요 확정**. 데이터 손실 위험 없음.

부수 확인: `files/voicevault/users/cmtapzra80000w175bboprajx/recordings/`만 존재하며, 이 계정의 `knowledge-vault/`는 아직 없다(vault 파일이 생성된 적 없음과 일치). 첫 분석 DONE 시 `writeFileIfChanged`의 `mkdir(recursive)`가 자동 생성하므로 사전 생성 불필요.

`Analysis` 0건이라는 전제 자체는 **DB를 직접 조회해 재확인하지 않았다**(운영 DB 접근 최소화). 파일시스템 실측이 R5가 요구한 확인이며, 그 결과는 전제와 모순되지 않는다.

#### 테스트 결과

| 시점 | 스위트 | 통과 | skip |
|---|---|---|---|
| 기준선(작업 전 실측) | 75 | 863 | 1 |
| 최종 | **76** | **898** | 1 |

`npx tsc --noEmit` PASS · `eslint` (변경 영역) PASS. **`npm run build`·pm2 재기동은 제약대로 실행하지 않았다.**

`VAULT_ROOT`를 남겨두지 않고 **삭제**한 것은 의도적이다 — 호출부를 하나라도 놓치면 tsc가 컴파일 에러로 잡아준다(실제로 이 방식으로 남은 3곳을 전부 찾았다).

##### 신규 테스트가 각각 무엇을 막는가

**`paths.test.ts`** (기존 4건 → 38건)

| 테스트군 | 막는 것 |
|---|---|
| `assertSafeUserId` 적대적 입력 21종(`test.each`) | userId를 통한 탈출. `..` · `.` · `../victim-user` · `../../../../etc` · 빈 문자열 · `user/sub` · `/etc`(절대경로) · 역슬래시 · **널바이트**(`user\u0000`) · **후행 개행**(`user\n` — 정규식 `$` 앵커 우회 고전 패턴) · 탭 · 공백 · 유니코드 · **전각 슬래시**(정규화 변종) · `%2e%2e%2f` · `~` · 64자 초과. 각 케이스를 `assertSafeUserId`/`getVaultRoot`/`resolveVaultPath` **세 진입점 모두**에서 확인 — 검증이 루트 계산 전에 일어남을 고정한다 |
| 비문자열 런타임 입력 8종 | TS 타입 우회(`undefined`/`null`/숫자/객체/배열). 특히 `undefined`가 조용히 `"undefined"` 폴더로 흘러가는 사고를 막는다 |
| 정상 id 통과 확인(cuid·uuid·`user-1` 등) | **과잉 차단**. 검증을 조이다가 정상 계정의 vault 동기화가 통째로 멈추는 반대 방향 사고를 막는다 |
| `segments` 상승으로 형제 계정 도달(신규) | task-017 이전엔 없던 공격면 — 루트가 계정별이 되면서 `..` 두 번이면 다른 계정에 닿는다 |
| 계정 격리 5건 | A/B 두 계정의 루트가 겹치지 않음, 서로를 포함하지 않음, A의 resolver 산출물이 항상 A 루트 안, A의 resolver로 B 파일 지목 시도(상대경로 + **B의 절대경로 직접 전달**) 차단, `userA`/`userAB`처럼 **접두사 관계인 계정 id**가 서로의 하위로 오판되지 않음 |

**`perUserVaultIsolation.test.ts`** (신규 스위트, 4건) — **이번 라운드에서 가장 중요한 테스트**

`paths.test.ts`는 순수 함수가 계정 경계를 지킨다는 것만 증명한다. **빌더가 실제로 userId를 넘기는지는 증명하지 못한다** — R2가 지목한 `noteBuilder:785`의 갭이 정확히 여기다. 이 스위트는 임시 파일시스템에 두 계정 vault를 만들고, B 계정에 **A와 같은 id 접미사**(`-rec1.md`/`-ks1.md`)를 가진 파일을 심은 뒤 A의 빌더를 돌려 B 파일이 살아남는지 확인한다(고아 스윕이 id 접미사로 대상을 고르므로, 전역 순회가 남아 있으면 정확히 이 파일이 희생된다).

대상 4개 경로: `noteBuilder` · `removeRecordingNoteFile` · `knowledgeNoteBuilder` · `removeKnowledgeNoteFile`.

##### 뮤테이션 검증 — 두 테스트가 실제로 무언가를 막는지 실측

주장만 하지 않고 직접 되돌려 확인했다(확인 후 원복, 최종 상태는 76/898 PASS).

| 뮤테이션 | 결과 |
|---|---|
| `cleanupStaleNoteFiles`의 `walkMarkdownFiles(getVaultRoot(userId), …)` → 전 계정 공용 루트 순회(수정 전 동작 재현) | `perUserVaultIsolation` **2건 FAIL** — 그리고 **나머지 75스위트 전부 통과**. 즉 이 신규 스위트가 없었다면 R2가 지목한 누수가 전체 테스트를 그대로 통과했을 것이다 |
| `assertSafeUserId`의 검증부 제거 | `paths.test.ts` **22건 FAIL** |

#### mock 설계 — 기존 vault 테스트 6종 정리 방식

기존 mock은 `resolveVaultPath: (...segments) => join(tmpRoot, ...segments)`였다. 계정별 시그니처로 바꾸면서 **userId를 무시하는 mock**(`(userId, ...segments) => join(tmpRoot, ...segments)`)과 **userId를 경로에 포함하는 mock**(`join(tmpRoot, userId, ...segments)`) 중 후자를 택했다.

전자는 수정량이 적지만 **계정 간 누수가 테스트를 그대로 통과한다**(모든 계정이 같은 tmpRoot를 공유하므로). 후자는 빌더가 userId 전달을 빠뜨리면 `path.join(root, undefined)`가 즉시 TypeError로 터진다. 테스트의 목적이 이번 변경의 안전성 확인인 이상 후자가 맞다고 판단했다. 대신 각 테스트의 기대 경로에 `userId` 한 단계가 추가됐다(`tmpRoot/_Inbox` → `tmpRoot/user-1/_Inbox` 등).

`VAULT_ROOT`를 getter로 노출하던 2개 테스트(`recordingNoteConcurrency`·`noteBuilderLatestAnalysis`, task-015 기록 참조)는 `getVaultRoot(userId)` 함수 mock으로 대체했다 — `VAULT_ROOT`가 사라졌으므로 그 getter 우회 패턴 자체가 불필요해졌다.

부수 정리: `mocBuilderConcurrency.test.ts` 말미의 QA 참고 주석이 "서로 다른 userId끼리는 같은 전역 `_MOC/`를 스윕하므로 이론상 서로의 파일을 지울 수 있다"고 남겨둔 관찰(task-005 당시)이 **이번 변경으로 구조적으로 해소**됐으므로 그 내용으로 갱신했다.

#### 판단이 갈렸던 지점

1. **`assertSafeIdSegment` 재사용 vs 별도 정의** → 별도 정의. (근거는 위 "userId 검증 규칙" 절 마지막)
2. **mock이 userId를 경로에 포함할지** → 포함. (근거는 위 "mock 설계" 절)
3. **`VAULT_ROOT` 유지 vs 삭제** → 삭제. 남겨두면 호출부 누락이 조용히 통과하지만, 삭제하면 tsc가 전부 잡는다.
4. **`removeKnowledgeNoteFile`에 userId 인자 추가 vs 내부 DB 재조회** → 인자 추가. 호출 시점에 KnowledgeSource 행이 이미 삭제된 뒤라 내부 조회로는 userId를 알 수 없고, 호출부는 `loadOwned`로 소유권을 이미 확인한 상태다. `removeRecordingNoteFile(recordingId, userId)`의 기존 형태와도 일치한다.
5. **테스트 작성 여부** — `developer.md`의 Forbidden Actions는 `__tests__/*` 작성을 qa 영역으로 규정하지만, 이번 task는 R4로 테스트 갱신·신규 추가를 Developer에게 명시 배정했고 시그니처 변경으로 기존 테스트가 컴파일조차 되지 않는 상태였다. 지시를 우선해 작성했으며 **이 상충을 기록으로 남긴다** — QA의 독립 검증을 대체하지 않는다.

#### Leader 확인 요청 사항 (범위 밖이라 손대지 않음)

1. **`src/lib/storage.ts`에는 userId 검증이 없다.** `getRecordingDir`가 `path.join(FILES_ROOT, 'users', userId, …)`를 검증 없이 조립한다. 이번 변경으로 vault와 녹음이 **같은 `users/<userId>/` 부모를 공유**하게 됐으므로, storage 쪽에서 부적합한 userId가 들어오면 vault 디렉터리에도 영향이 갈 수 있는 경로가 생겼다. 현재 모든 호출부의 userId 출처는 세션·DB(서버 신뢰 경로)라 **실제 공격 경로는 확인되지 않았고**, 이번 라운드 범위(R1~R5)에도 없어 손대지 않았다. `paths.ts`와 동일한 검증을 storage에도 적용할지 판단 필요.
2. **`CLAUDE.md` 2곳이 구 경로를 가리킨다**(16행 "지식저장" 표, 27행 디렉터리 구조 주석). 문서는 Leader 영역이라 수정하지 않았다.
3. **`.gitignore:53-55`의 `/knowledge-vault/`** 항목은 이제 무의미하다(vault가 저장소 밖 → 계정별로 두 단계 이동). 제거 여부 판단 필요.
4. **빈 구 디렉터리 `files/voicevault/knowledge-vault/`** 가 남아 있다(0바이트). 삭제 여부 판단 필요 — 파괴적 작업이라 실행하지 않았다.
5. **R3 OWNER 게이트**는 지시대로 건드리지 않았다. 다만 `noteBuilder.ts` 상단 docstring이 게이트의 근거를 "단일 vault라 MEMBER 데이터가 섞이면 프라이버시 문제"라고 설명하고 있어 이번 변경 후 사실과 어긋나므로, **동작은 그대로 두고 주석만** "근거는 사라졌으나 R3에 따라 이번 라운드 범위 밖으로 보류"로 갱신했다.

### M-1/M-2 수정 (2라운드, 2026-08-27)

REV-017 Medium 2건 대응. 제약은 1라운드와 동일하게 지켰다 — **`npm run build`·pm2 재기동 미실행**(전사 진행 중), DB 파괴적 작업 없음, `.env`·`grant-voicevault-user.sql` 미열람, 커밋 없음.

#### 핵심 판단 — 두 이슈를 "테스트로 감시"하지 않고 "구조적으로 불가능"하게 만들었다

M-1(규칙 분화)과 M-2(루트 분화)는 증상이 다르지만 **원인이 같다**: 파일시스템 레이아웃에 관한 지식이 `storage.ts`와 `vault/paths.ts`에 각각 복제돼 있었다. 복제를 남긴 채 일치를 테스트로 감시하면 "어긋나면 알려주는" 장치가 되지만, 복제를 제거하면 **어긋남 자체가 성립하지 않는다**. 후자를 택했다.

신규 잎(leaf) 모듈 **`src/lib/dataPaths.ts`** 를 만들어 다음 셋을 단독 소유하게 했다(`node:path` 외 import 없음 → 어느 계층에서도 순환 없이 참조 가능):

| export | 역할 |
|---|---|
| `FILES_ROOT` | VoiceVault 데이터 루트(구 `storage.ts:11` 리터럴) |
| `USERS_ROOT` | `path.join(FILES_ROOT, 'users')` — **파생**이라 두 벌로 갈라질 수 없다 |
| `isSafePathSegment` / `assertSafePathSegment` | 경로 세그먼트 안전 규칙 `[A-Za-z0-9_-]{1,64}` 단일 소유 |

테스트는 그래도 추가했다(Leader 지시이자, 파생 규칙 자체가 바뀌는 변경은 여전히 잡아야 하므로).

#### 변경한 파일

| 파일 | 변경 요지 |
|---|---|
| `src/lib/dataPaths.ts` | **신규**. 위 3종 소유 |
| `src/lib/storage.ts` | 자체 `FILES_ROOT` 리터럴 제거 → `USERS_ROOT` import. **`getRecordingDir`가 `userId`·`recordingId` 둘 다 `assertSafePathSegment`로 검증**(fail-closed). `getOriginalPath`·`ensureRecordingDir`는 이 함수 경유라 자동 적용 |
| `src/lib/vault/paths.ts` | 자체 `USERS_ROOT` 리터럴 제거 → import 후 재-export(기존 import 경로 호환 유지). `assertSafeUserId`의 정규식 제거 → `isSafePathSegment` 위임(함수·에러 메시지는 vault 문맥 유지). **L-1 주석 수정**(아래) |
| `src/lib/vault/slug.ts` | `SAFE_ID_SEGMENT_PATTERN` 상수 제거 → `isSafePathSegment` 위임. 에러 메시지는 기존 그대로 |
| `src/lib/__tests__/userDataLayout.test.ts` | **신규 스위트**, 53건 |

**호출부 변경 0건** — `storage.ts`·`paths.ts`의 공개 시그니처가 그대로라 API 라우트·빌더는 손대지 않았다.

#### M-1 판단 근거

**`slug.ts`의 `assertSafeIdSegment` 재사용 여부** — Leader가 명시적으로 물은 지점이다. `paths.ts` 1라운드 주석의 우려("slug 모듈은 파일명 미화가 목적이라 그 규칙이 완화되면 루트 방어까지 약해진다")가 **여전히 유효한지 다시 판단했고, 결론은 "의존 방향에 따라 달라진다"**:

- `paths.ts` → `slug.ts` 방향이었다면 우려는 **그대로 유효**하다. 파일명 미화를 위해 규칙을 넓히는(예: 유니코드 파일명 허용) 변경이 루트 방어를 조용히 약화시킨다.
- 규칙을 **경로 세그먼트 안전성만 담당하는 잎 모듈**로 끌어올리고 `slug.ts`·`paths.ts`·`storage.ts` 셋이 모두 그것을 참조하는 방향이면 우려는 **해소된다**. `dataPaths.ts`에는 완화할 미학적 동기가 없고, 완화하면 세 모듈에 동시에 드러난다.

그래서 `assertSafeIdSegment`를 그대로 쓰지도, 복제를 남기지도 않고 **셋 다 새 잎 모듈에 위임**시켰다. 결과적으로 같은 정규식의 사본이 3벌(`paths.ts`·`slug.ts` + `storage.ts`의 무검증)에서 **1벌**이 됐다.

**부수 효과 1건 — `assertSafeIdSegment`에 64자 상한이 새로 적용된다.** 대상은 노트 파일명에 붙는 `recordingId`·`knowledgeSourceId`·`notebookId`로 전부 Prisma cuid(25자)라 영향 없다. 전체 테스트도 통과했다. 다만 **의도된 행동 변경이므로 명시 기록**한다.

**`ext`는 검증 대상에 넣지 않았다.** 유일한 호출부 `api/recordings/route.ts:118`이 `safeExt()`로 `ALLOWED_EXT` 화이트리스트를 통과한 값만 넘기고 불일치 시 `.m4a`로 폴백한다(직접 확인). Leader 지시 범위(userId·recordingId)에도 없다.

**실제 악용 경로는 여전히 "확인되지 않았다".** Reviewer가 전수 추적한 대로 두 호출부 모두 세션·DB 검증이 앞선다. 이번 수정은 **심층 방어이자 비대칭 제거**이지, 알려진 취약점 패치가 아니다.

#### M-2 판단 근거

Leader가 제시한 두 선택지(테스트만 vs 상수 통합) 중 **통합**을 골랐다. 의존 방향을 확인했다:

- 기각안: `paths.ts`가 `storage.ts`의 `FILES_ROOT`를 import — vault(파생 뷰)가 녹음 저장 모듈에 의존하게 되어 방향이 뒤집힌다.
- 채택안: 양쪽이 잎 모듈 `dataPaths.ts`에 의존 — 두 모듈 사이에 새 의존이 생기지 않고, 순환도 없다(`dataPaths.ts`는 `node:path`만 import).

**테스트는 상수 비교가 아니라 공개 함수의 산출물 비교로 작성했다.** 상수만 비교하면 한쪽 모듈이 계층 수를 바꾸는(예: `users/<userId>/audio/recordings/`) 변경을 못 잡는다. 핵심 단언은 이것이다:

```
path.dirname(path.dirname(getRecordingDir(u, r)))  ===  path.dirname(getVaultRoot(u))
```

즉 **어느 쪽 모듈이 레이아웃을 바꾸든** "한 계정 = 한 디렉터리"가 깨지는 즉시 RED가 된다.

#### 뮤테이션 검증 (4건) — 전부 직접 실행, md5로 원복 증명

| # | 뮤테이션 | 결과 |
|---|---|---|
| M-2(a) | `storage.ts`만 자체 루트 리터럴로 되돌림(= 한쪽만 이전한 상황) | 신규 스위트 **2건 FAIL**(★핵심 불변식 + 레이아웃 고정). **나머지 76스위트 전부 통과** — Reviewer가 지적한 "어떤 테스트도 실패하지 않는다"를 그대로 재현하고, 신규 테스트가 그 갭을 메움을 확인 |
| M-2(b) | `USERS_ROOT` 파생을 `join(FILES_ROOT,'accounts')`로 변경 | 신규 스위트 **1건 FAIL**(파생 규칙 테스트) |
| M-1 | `getRecordingDir`의 `assertSafePathSegment` 2개 제거(수정 전 fail-open 재현) | 신규 스위트 **31건 FAIL** |
| M-1(보조) | `slug.ts`를 자체 정규식으로 되돌림(규칙 재분화) | 신규 스위트 **1건 FAIL**(65자 샘플에서 판정 불일치 검출) |

원복 증명: 4건 모두 실행 직후 원복했고 `md5sum -c`로 4파일(`storage.ts`·`dataPaths.ts`·`vault/paths.ts`·`vault/slug.ts`) 전부 **"성공"** 확인.

#### 부수 수정 — L-1(Reviewer Low)

`getVaultRoot`의 2차 방어선 주석이 "검증 규칙이 나중에 완화돼도 여기서 걸린다"고 실효 범위를 과대 진술하고 있었다. Reviewer 실측대로 이 검사가 잡는 것은 `USERS_ROOT` **위로** 나가는 경우뿐이고 `userA/../victim`·`/etc`는 통과한다. 코드는 그대로 두고 **주석만** 정확히 고쳤다(계정 간 횡이동을 막는 것은 `assertSafeUserId` 하나뿐임을 명시). 코드 동작 변경 없음.

L-2(`paths.test.ts:81` 라벨의 `path.resolve`/`path.join` 오기)·L-3~L-6은 이번 지시 범위가 아니라 손대지 않았다.

#### 테스트 결과

| 시점 | 스위트 | 통과 | skip |
|---|---|---|---|
| 1라운드 종료(REV-017 기준선) | 76 | 898 | 1 |
| **2라운드 최종** | **77** | **951** | 1 |

`npx tsc --noEmit` exit 0 · `eslint`(`src/lib`, `src/app/api/recordings`) exit 0.

#### 확인하지 못한 것

- **실행 환경에서의 동작** — 빌드·재기동 금지 제약으로 실제 업로드/전사/vault 생성 경로를 돌려보지 못했다. 특히 `getRecordingDir`에 검증이 들어간 뒤 **정상 업로드가 여전히 통과하는지**는 단위 테스트(정상 cuid 통과 케이스)로만 확인했다. QA 실행 검증 필요.
- **`Analysis` 0건(DB)** — 1라운드와 동일하게 운영 DB를 조회하지 않았다.
- **기존 녹음 파일 경로 영향 없음** — `USERS_ROOT` 문자열이 구 리터럴과 동일함은 테스트로 확인했으나, 실제 디스크의 기존 녹음이 계속 읽히는지는 실행 검증하지 않았다.

## REV-017

**Reviewer 독립 감사 (2026-08-27) — 판정: PASS** (Critical 0 · High 0 · Medium 2 · Low 6)

판정 근거: R1~R5 요구사항이 코드로 충족됐고, 이번 라운드의 **유일한 보안 쟁점(경로에 변수
userId가 들어옴)**에 대해 검증 순서 강제·계정 격리·호출부 전수를 직접 재현·확인해 결함을
찾지 못했다. 남은 2건은 이번 diff가 만든 결함이 아니라 **범위 밖 방어선/유지보수 결속**
문제이며, 배포를 막을 성질은 아니다.

### 감사 방법(실행한 것)

| 검증 | 명령/방법 | 결과 |
|---|---|---|
| 전체 테스트 | `node ./node_modules/jest/bin/jest.js` | **76 스위트 / 898 통과 / 1 skip** — Developer 보고와 일치 |
| 타입 | `node ./node_modules/typescript/bin/tsc --noEmit` | exit 0 |
| 뮤테이션 A(재현) | `cleanupStaleNoteFiles`의 순회 대상을 계정 루트 → **상위(공용) 루트**로 되돌림 | `perUserVaultIsolation` **2건만 FAIL**, 나머지 **75스위트 전부 PASS** |
| 뮤테이션 B(재현) | `assertSafeUserId` 검증부 제거 | `paths.test.ts` **22건 FAIL** |
| 검증 순서 증명 | `path` 산술을 그대로 옮긴 독립 스크립트로 "검증 선행" vs "검증 생략" 두 변형 비교 | 아래 C-1 참조 |
| 원복 증명 | `md5sum -c` 2파일 성공 + `git diff --stat` 12파일/322+/104- 로 최초와 동일 | 원복 완료 |

**제약 준수**: `npm run build`·pm2 재기동 **미실행**. DB 파괴적 작업 없음. `.env`·
`grant-voicevault-user.sql` 미열람. 커밋 없음. production 코드는 뮤테이션 후 전부 원복.

### 확인 결과 — 지시받은 6개 항목

**① 검증 순서(`assertSafeUserId` → `getVaultRoot` → `resolveVaultPath`)가 강제되는가 — 확인됨**

`paths.ts:78`에서 `assertSafeUserId(userId)`가 `path.join`의 **인자로** 평가되므로 루트 계산
전에 반드시 실행된다. `resolveVaultPath`(95~102)는 첫 줄에서 `getVaultRoot(userId)`를 부른 뒤
`segments`를 resolve한다. 순서 역전이 코드상 불가능하다.

**Developer 주장("검증을 사후로 미루면 다른 계정으로의 이동은 prefix 검사를 그대로 통과한다")
— 직접 재현해 사실로 확인했다.** 두 변형을 같은 입력으로 비교한 결과:

| userId | segments | 현재 구현 | 검증을 뺀 변형 |
|---|---|---|---|
| `userA/../victim` | `secret.md` | **REJECT(userId)** | `…/users/**victim**/knowledge-vault/secret.md` ← **타 계정 진입 성공** |
| `/etc` | `passwd` | **REJECT(userId)** | `…/users/**etc**/knowledge-vault/passwd` ← 통과 |
| `../victim` | `secret.md` | REJECT(userId) | REJECT(root) |
| `../../../../etc` | `passwd` | REJECT(userId) | REJECT(root) |

즉 `resolveVaultPath`의 prefix 검사는 **자기 자신이 계산한 루트**를 기준으로 하므로 루트가
오염되면 원리상 아무것도 막지 못하고, `getVaultRoot`의 2차 검사는 `USERS_ROOT` **위로** 나가는
경우만 잡는다. 계정 간 횡이동을 막는 것은 **오직 `assertSafeUserId` 하나**다 — 순서가 핵심이라는
Developer의 판단은 옳다.

**② 계정 간 데이터 격리 — 확인됨 (뮤테이션 직접 재현)**

`noteBuilder.ts:795`의 `walkMarkdownFiles(getVaultRoot(userId), NOTE_SKIP_DIRS)`가 구
`VAULT_ROOT` 전역 순회를 대체했다. Developer의 뮤테이션 보고를 **믿지 않고 직접 되돌려**
확인했다(순회 대상을 계정 루트의 상위 = 공용 루트로 변경):

- 결과: `perUserVaultIsolation.test.ts` **2건 FAIL**(`noteBuilder`, `removeRecordingNoteFile`),
  **나머지 75개 스위트는 전부 통과**.
- 의미: 이 신규 스위트가 없었다면 R2가 지목한 정확히 그 누수가 863건 기존 테스트를 **그대로
  통과**했을 것이다. Developer 주장과 일치한다.
- 원복 후 `md5sum -c` 성공, `git diff --stat` 최초와 동일(12 files, 322 insertions, 104 deletions).

**③ `resolveVaultPath` 호출부 전수 — 11곳 + `getVaultRoot` 1곳, 전부 실소유자 확인**

| 위치 | 넘기는 userId의 출처 | 실소유자인가 |
|---|---|---|
| `baseBuilder.ts:143,172` | `baseBuilderUnlocked(userId)` 인자 ← 라우트의 `session.user.id` | ✅ 컬렉션 조회가 `where:{userId}` 스코프 |
| `mocBuilder.ts:97,143,148` | `mocBuilderUnlocked(userId)` 인자 ← `session.user.id` / `recording.userId` | ✅ 노트북 조회가 `where:{userId}` 스코프 |
| `noteBuilder.ts:942,948` | `recording.userId` (같은 쿼리 결과) | ✅ 리소스 행 자체의 소유자 |
| `noteBuilder.ts:795` (`getVaultRoot`) | `cleanupStaleNoteFiles(userId,…)` ← 위 `recording.userId` 또는 `removeRecordingNoteFile`의 인자 | ✅ |
| `noteBuilder.ts:706,764,770` | `ks.userId` (같은 쿼리 결과) | ✅ |

**세션 사용자 ≠ 리소스 소유자**가 될 수 있는 경로 2곳을 특별히 추적했고, 둘 다 호출 **전에**
소유권이 DB 쿼리로 증명된다:

- `api/recordings/[id]/route.ts:119` `removeRecordingNoteFile(id, userId)` — 직전
  `deleteMany({ where:{ id, userId } })`의 `count===0`이면 404로 종료(TOCTOU 없는 소유권 조건
  내장 삭제). 통과했다면 그 녹음은 세션 사용자 소유가 확정.
- `api/knowledge-sources/[id]/route.ts:133` `removeKnowledgeNoteFile(id, session.user.id)` —
  직전 `loadOwned(id, session.user.id)`가 `ks.userId !== userId`면 null → 404. 통과했다면 동일.

또한 `session.user.id`는 JWT payload를 그대로 쓰지 않고 `auth()`(`src/lib/auth.ts`)가
`prisma.user.findUnique`로 **DB에서 되읽은 실제 행의 id**다. 즉 vault 경로에 들어가는 userId는
전부 Prisma가 생성한 cuid이며(`prisma/schema.prisma:16` `@id @default(cuid())` 직접 확인),
클라이언트가 형태를 정할 수 없다. `recordingId`를 잘못 넘기는 등의 혼동은 발견되지 않았다.

**④ OWNER 게이트(R3) 무변경 — 확인됨**

`mocBuilder.ts:92` · `baseBuilder.ts:136` · `noteBuilder.ts:734,837`의 `role !== 'OWNER'` 조건은
diff에 `+`/`-` 어느 쪽으로도 등장하지 않는다(`git diff -U0 | grep -i owner`로 확인 — 걸린 것은
주석 문구와 테스트의 경로 조립 라인뿐). 동작 변경 없음. 지시 준수.

**⑤ 추가 DB 쿼리 0건 — 확인됨**

`git diff`의 추가(`+`) 라인에 `prisma.` / `findUnique` / `findMany` / `findFirst` / `$queryRaw`가
**한 건도 없다**. 세 빌더 모두 기존 조회 결과(`recording.userId`·`ks.userId`) 또는 기존 함수
인자를 재사용한다. Developer 보고와 일치.

**⑥ `storage.ts` userId 무검증의 실제 위험도 — 아래 M-1로 평가(결론: 현시점 악용 경로 없음)**

### 발견 사항

#### Critical — 0건

#### High — 0건

#### Medium

**M-1 [보안·심층방어] `src/lib/storage.ts`에 경로 구성요소 검증이 없어, 같은 부모를 공유하게 된
vault와 fail-open/fail-closed가 엇갈린다**

- 위치: `src/lib/storage.ts:11-27` (`FILES_ROOT`, `getRecordingDir`, `getOriginalPath`)
- 확인 방법: 세 헬퍼의 production 호출부를 전수 추적했다 — `api/recordings/route.ts:132,133`
  (userId=`session.user.id`, recordingId=Prisma가 방금 `create`한 cuid, ext=`safeExt()`
  화이트리스트 `ALLOWED_EXT`), `api/recordings/[id]/route.ts:114`(userId=세션,
  recordingId=`findFirst`+`deleteMany` 두 단계로 DB 존재·소유 확정 후에만 도달). 그 외 호출부 없음.
- 실제 위험: **현시점 악용 경로는 확인되지 않았다.** 다만 이번 변경으로 vault가
  `users/<userId>/knowledge-vault`가 되면서 `getRecordingDir`의 `recordingId`에 `../knowledge-vault`
  류가 들어오면 `fs.rm(..., {recursive:true, force:true})`(`[id]/route.ts:114`)가 **vault를 통째로
  지울 수 있는 형태**가 되었다 — 지금은 DB 검증이 앞서서 도달 불가지만, task-017 이전에는 그
  형태 자체가 성립하지 않았다는 점이 달라진 부분이다.
- 더 현실적인 위험은 공격이 아니라 **비대칭**이다: `paths.ts`는 `[A-Za-z0-9_-]{1,64}`를 넘으면
  fail-closed로 멈추고, `storage.ts`는 무엇이든 그대로 쓴다. id 체계가 바뀌면 녹음은 계속
  저장되는데 vault만 조용히 동기화가 끊기는 상태가 된다.
- 권고: `assertSafeUserId`(및 recordingId용 `assertSafeIdSegment`)를 `storage.ts`에도 적용.
  Developer가 Leader 판단 항목 1로 올린 것은 적절했고, **적용 쪽을 권고**한다.

**M-2 [유지보수성] 데이터 루트가 두 파일에 각각 하드코딩되어 있고, 둘이 같다는 것을 강제하는
장치가 없다**

- 위치: `src/lib/vault/paths.ts:30` (`USERS_ROOT`) vs `src/lib/storage.ts:11` (`FILES_ROOT`) +
  `:14`의 `path.join(FILES_ROOT,'users',…)`
- 확인 방법: 두 상수를 노드로 직접 조립·비교 → **현재는 일치**한다
  (`/…/files/voicevault/users`). 그리고 `grep -rn USERS_ROOT src/` 결과 두 값의 일치를 검증하는
  테스트는 **존재하지 않는다**(`paths.test.ts`는 `USERS_ROOT` 자기 자신만 기준으로 삼는다).
- 위험: 이번 설계의 목적("한 계정 데이터가 디렉터리 하나로 모인다")은 두 상수가 같다는 데
  전적으로 의존한다. 한쪽만 옮기면 녹음과 vault가 갈라지고, **어떤 테스트도 실패하지 않는다**.
  `storage.ts`가 `FILES_ROOT`를 export하지 않아 테스트로 묶기도 어렵다.
- 권고: 데이터 루트를 한 곳에서 export하고 다른 쪽이 파생시키거나(예: `paths.ts`가 `FILES_ROOT`를
  import해 `path.join(FILES_ROOT,'users')`), 최소한 두 값의 일치를 고정하는 테스트 1건 추가.

#### Low

- **L-1 [정확성·문서] `getVaultRoot`의 2차 방어선이 주석 설명보다 실효 범위가 좁다.**
  `paths.ts:79`의 `startsWith(USERS_ROOT + sep)` 검사는 주석(`:74-75`)이 "검증 규칙이 나중에
  완화돼도 여기서 걸린다"고 설명하지만, 위 ①의 실측대로 `userA/../victim`(계정 간 횡이동)과
  `/etc`(`path.join`은 절대경로 세그먼트를 버리지 않아 `users/etc/…`가 됨) 둘 다 **통과한다**.
  실제로 걸리는 것은 `USERS_ROOT` 위로 올라가는 경우뿐. 코드는 안전하지만(앞선 검증이 잡음)
  주석이 남은 방어력을 과대 진술한다 → 문구 조정 권고.
- **L-2 [문서] `paths.test.ts:81` 라벨의 메커니즘 오기.** `'선행 슬래시(절대경로 — path.resolve가
  앞 인자를 버린다)'` — 루트 계산은 `path.resolve`가 아니라 `path.join`이라 앞 인자를 버리지
  않는다(실측: `users/etc/knowledge-vault`가 됨). 테스트의 단언(거부) 자체는 옳다.
- **L-3 [문서 정합성] `CLAUDE.md:16,27`이 구 경로를 가리키고, `.gitignore:53-55`의
  `/knowledge-vault/`는 무의미해졌으며, 빈 구 디렉터리
  `files/voicevault/knowledge-vault/`가 남아 있다.** 셋 다 Developer가 Leader 판단 항목 2·3·4로
  이미 올렸다 — Reviewer도 독립 확인했고(아래 R5 재확인 참조) 정리 권고에 동의한다.
- **L-4 [운영성] fail-closed 실패가 `console.error`로만 남는다.** `assertSafeUserId`가 던지면
  모든 vault 동기화 호출부(`derivatives.ts:44`, 각 API 라우트의 fire-and-forget catch)가 로그만
  남기고 삼킨다. 보안 통제로서는 fail-closed가 옳으나, "vault 동기화가 전면 중단됐다"를 pm2
  로그를 직접 보기 전에는 알 방법이 없다. 기존 패턴이라 이번 변경의 결함은 아니다.
- **L-5 [기존·범위 밖] `api/knowledge-sources/[id]/route.ts:130`의
  `prisma.knowledgeSource.delete({ where:{ id } })`는 userId 스코프가 없다.** 바로 위
  `loadOwned`가 소유권을 확인하므로 현재 안전하지만, 녹음 삭제(`deleteMany({where:{id,userId}})`,
  주석이 "조회와 삭제 사이 TOCTOU를 없앤다"고 명시)와 패턴이 어긋난다. 이번 diff와 무관.
- **L-6 [사용자 액션] Obsidian vault 경로가 바뀐다.** 사용자는 Obsidian에서 열던 vault 위치를
  `files/voicevault/users/<userId>/knowledge-vault/`로 다시 지정해야 한다. 코드 결함이 아니라
  Leader의 사용자 보고에 포함될 항목.

### Developer 주장 — 재현 확인 여부 구분

**직접 재현해 사실로 확인한 것**
1. 뮤테이션 A(공용 루트 순회 복원) → `perUserVaultIsolation` 2건만 FAIL, 나머지 75스위트 전원
   통과. *(내가 직접 뮤테이션·실행·원복, md5+diffstat로 원복 증명)*
2. 뮤테이션 B(`assertSafeUserId` 검증 제거) → `paths.test.ts` **22건 FAIL**. *(동일)*
3. "검증을 사후로 미루면 계정 간 이동이 prefix 검사를 통과한다" → 독립 스크립트로 재현, 사실.
4. 최종 테스트 76스위트 / 898 통과 / 1 skip, `tsc --noEmit` exit 0.
5. 추가 DB 쿼리 0건(diff의 `+` 라인에 prisma 호출 없음).
6. R5 구 경로 2곳 — `VoiceVault/knowledge-vault/` **부재**,
   `files/voicevault/knowledge-vault/` **존재하나 파일 0개**. `users/` 하위는
   `cmtapzra80000w175bboprajx/recordings/` 하나뿐이고 그 계정의 `knowledge-vault/`는 아직 없음.
   *(`ls`/`find`로 직접 실측 — Developer 결과와 일치)*
7. `prisma/schema.prisma:16`의 `User.id String @id @default(cuid())`. *(직접 읽음)*
8. OWNER 게이트 4곳 무변경.

**확인하지 못한 것(주장을 그대로 옮기지 않는다)**
- **작업 전 기준선 "75스위트 / 863 통과"** — 변경 전 트리로 되돌려 실행하지 않았으므로 검증하지
  않았다. 현재 값(76/898/1)만 실측했다. 기준선보다 줄지 않았다는 R4 조건은 Developer 보고에
  의존한다.
- **`eslint` 통과** — 허용 명령 목록 밖이라 실행하지 않았다.
- **`Analysis` 0건(DB)** — 운영 DB를 조회하지 않았다. 파일시스템 실측(vault 파일 0개)이 그 전제와
  모순되지 않는다는 것까지만 확인했다.
- **실행 환경에서의 실제 동작**(첫 분석 DONE 시 `users/<userId>/knowledge-vault/` 자동 생성 등) —
  빌드·재기동 금지 제약으로 실행 검증하지 않았다. **QA 영역**.

### QA에게 전달 — high_risk_areas

1. **`noteBuilder.ts:795` 전역 순회 회귀** — 이 한 줄이 계정 간 누수의 유일한 지점이고,
   `perUserVaultIsolation.test.ts`가 **유일한** 방어선이다(뮤테이션으로 실증). 이 스위트를
   비활성화하거나 mock을 "userId를 무시하는" 형태로 되돌리는 변경을 특히 경계할 것.
2. **최초 vault 자동 생성** — 현재 `users/<userId>/knowledge-vault/`는 **아직 없다**. 첫 분석
   DONE 시 `writeFileIfChanged`의 `mkdir(recursive)`로 생성되는지 실제 확인 필요(디렉터리
   부재 상태에서의 `listDirFiles`/`walkMarkdownFiles`는 빈 배열 반환이 코드상 보장됨).
3. **녹음 삭제 경로** — DELETE 후 `_Inbox` 노트 제거 + MOC 재생성이 계정 경로에서 정상 동작하는지.
4. **KnowledgeSource 삭제 경로** — `removeKnowledgeNoteFile(id, session.user.id)` 시그니처 변경
   후 `_Knowledge` 스윕이 정상 동작하는지.
5. **Obsidian 재연결** — 경로 변경 후 사용자가 실제로 vault를 열 수 있는지(L-6).
6. **배포 순서** — 전사 완료 확인 → `npm run build` → pm2 재기동. Reviewer는 제약대로 어느 것도
   실행하지 않았다.

### Leader 보고 요약(한 줄)

계정별 vault 분리는 **보안 설계와 구현이 모두 타당하며 PASS**. 배포 전 결정할 것은 M-1(storage.ts에
동일 검증 적용 여부)·M-2(루트 상수 결속) 2건과, 문서·`.gitignore`·빈 디렉터리 정리(L-3), 사용자에게
Obsidian 경로 재지정 안내(L-6)다. 어느 것도 배포 차단 사유는 아니다.

## REV-017 2라운드

**Reviewer 재감사 (2026-08-27) — 판정: PASS** (Critical 0 · High 0 · Medium 1 · Low 5)

M-1·M-2를 "테스트 감시"가 아니라 "복제 제거"로 푼 구조 변경은 타당하고, 가장 큰 위험이었던
**기존 데이터 접근성**을 라이브 디스크·DB 대조로 직접 확인해 이상 없음을 확정했다. 남은
Medium 1건은 production 코드가 아니라 **신규 테스트 1건이 라이브 데이터 루트에 실제 쓰기를
할 수 있는 구조**이며, 이번 라운드에 실제로 잔여물을 만든 원인임을 재현으로 특정했다.

### 감사 방법

| 검증 | 방법 | 결과 |
|---|---|---|
| 전체 테스트 | `jest` (원복 후 재확인 포함 2회) | **77 스위트 / 951 통과 / 1 skip** — Developer 보고와 일치 |
| 타입 | `tsc --noEmit` | exit 0 |
| 기존 데이터 접근성 | `tsx`로 **실제 production 모듈**(`dataPaths`·`storage`·`vault/paths`·`slug`)을 import해 라이브 디스크와 대조 | 아래 ① |
| DB 대조 | Prisma **읽기 전용** SELECT(Recording·Analysis·User·Notebook) | 아래 ① |
| 뮤테이션 M-2(a) | `storage.ts`만 자체 루트 리터럴 보유(한쪽만 이전 재현) | **2건 FAIL / 나머지 76스위트 통과** — 주장과 일치 |
| 뮤테이션 M-1 | `getRecordingDir`의 `assertSafePathSegment` 2개 제거 | **30건 FAIL**(+ 안전상 제외한 1건 = 31, 아래 ⑤) |
| 원복 증명 | `md5sum -c` 4파일 성공 + `git diff --stat` 14파일/356+/112- 로 Developer 인계 상태와 동일 | 완료 |

**제약 준수**: `npm run build`·pm2 재기동 **미실행**(전사 진행 중인 것을 DB에서 확인 — 아래 ①).
DB는 SELECT만. `.env`·`grant-voicevault-user.sql`은 열람·출력하지 않았다(DB 접속은 `dotenv`가
`process.env`에 적재하게만 했고 내용을 읽거나 출력하지 않음). 커밋 없음.
**라이브 데이터 루트에 쓰기 0건**(아래 ⑥에서 실측 증명).

### ① 기존 데이터 접근성 — 이상 없음 (최우선 항목)

`USERS_ROOT`가 리터럴 → `path.join(FILES_ROOT,'users')` 파생으로 바뀐 뒤에도 **문자열이 구
리터럴과 바이트 단위로 동일**하다. 테스트가 아니라 실제 모듈을 import해 확인했다.

| 비교 | 결과 |
|---|---|
| `dataPaths.FILES_ROOT` === `git show HEAD:src/lib/storage.ts`의 구 리터럴 | **true** |
| `dataPaths.USERS_ROOT` === 1라운드 `paths.ts` 리터럴 | **true** (66자, 동일) |
| `vault/paths.ts` 재export === `dataPaths.USERS_ROOT` | **true** |

**DB ↔ 디스크 ↔ 신규 코드 3자 대조** (Recording 2건 전수):

| Recording | status | DB `storagePath` == 신규 코드 산출 | 디스크 존재 |
|---|---|---|---|
| `cmtbe27ps0007w167ey81fzop` | TRANSCRIBED | **true** | **true** (`original.wav`) |
| `cmtbgboq90001w1w7o6y8eedn` | **TRANSCRIBING** | **true** | **true** (`original.m4a`, 34.4MB) |

두 번째 행이 사용자의 35분 녹음이며 감사 시점에 여전히 `TRANSCRIBING`이다 — 재기동 금지
제약의 근거를 DB에서 직접 확인했고, 어떤 재기동·빌드도 하지 않았다.
`path.dirname(path.dirname(getRecordingDir))` === `path.dirname(getVaultRoot)` 도 실제 모듈
산출물로 **true**. vault 디렉터리는 아직 미생성(정상 — 첫 DONE 분석 시 생성).

**부수 발견(사실 정정)**: 1라운드 R5가 근거로 삼은 "`Analysis` 0건"은 **더 이상 사실이 아니다**
— 현재 1건 존재하며 status는 `FAILED`(생성 20:44 KST). `noteBuilder`는 `status:'DONE'`만
렌더하고 0건이면 즉시 return하므로 **vault 파일 생성·이관 결론에는 영향이 없다**. 다만
"분석이 실패했다"는 사실 자체는 Leader가 별도로 확인할 사안이다.

### ② `slug.ts` 64자 상한 — Developer 주장 검증됨(전수 조사)

`assertSafeIdSegment` production 호출부는 **4곳**이며 전부 DB 발급 id다:

| 위치 | 넘기는 값 | 출처 |
|---|---|---|
| `mocBuilder.ts:66` | `e.recordingId` | `Recording.id` |
| `noteBuilder.ts:457` | `recordingId` | `Recording.id` |
| `noteBuilder.ts:645` | `input.knowledgeSourceId` | `KnowledgeSource.id` |
| `slug.ts:134` | `item.id` (`resolveSlugCollisions`) | `Notebook.id`(mocBuilder·noteBuilder) / `SmartCollection.id`(baseBuilder) |

사용자 입력(제목·노트북명)은 `slugFile`을 타고 **이 함수에 도달하지 않는다** — 호출부 전부
`${slugFile(name)}-${assertSafeIdSegment(id)}` 형태로 id만 넘긴다. 추가로 확인한 것:

- `prisma/schema.prisma` 전체에서 `@default` 없는 스칼라 `@id`는 **0개**(걸린 2건은 복합 `@@id`).
- production 코드에서 `create`에 `id`를 명시 지정하는 곳 **0곳** — 클라이언트가 id를 정할 수 없다.
- 운영 DB 실측 id는 전부 **25자**(User·Recording·Analysis).
- 실제 모듈로 경계값 실측: 25자 PASS · 64자 PASS · 65자 THROW.

→ **정상 입력이 새 상한에 걸릴 경로는 없다.** 주장 확인됨.

**Developer가 기록하지 않은 행동 변경 1건(내가 실측으로 발견)**: 구 `SAFE_ID_SEGMENT_PATTERN
.test(id)`는 비문자열을 문자열로 강제변환했으므로 `assertSafeIdSegment(undefined)`가
`"undefined"`로 평가되어 **통과했다**. 신규 `isSafePathSegment`는 `typeof === 'string'`을
먼저 보므로 이제 **throw**한다(실측 확인). 방향은 더 안전한 쪽이고 TS 타입상 도달 경로도
없지만, "64자 상한만 바뀌었다"는 기록은 불완전하다 → L-2.

### ③ 의존 방향·순환 — 주장 전부 확인됨

- `dataPaths.ts`의 import는 **`import path from 'node:path'` 단 1줄**(나머지 매칭은 전부 주석).
- 위임 3곳 확인: `storage.ts:10` · `vault/paths.ts:28` · `vault/slug.ts:13`.
- `@/lib/dataPaths`를 import하는 파일은 production 3개 + 신규 테스트 1개가 전부.
- `dataPaths.ts`가 `storage`/`vault`/`prisma`를 코드로 참조하는 곳 **0곳** → **순환 없음**.
- 구 `VAULT_ROOT` 심볼의 production 잔존 참조 **0곳**(남은 것은 테스트 주석 2곳 → L-3).

### ④ `getRecordingDir` 신규 검증 — 정상 경로는 막히지 않는다

- `api/recordings/route.ts:132-133`(업로드): `session.user.id`는 `auth()`가 `prisma.user.
  findUnique`로 되읽은 실제 행의 id(운영 실측 25자 cuid), `recording.id`는 직전 `create`가
  발급한 cuid. 둘 다 규칙 통과를 실측 확인(25자 PASS). **게다가 이 구간 전체가
  `try { … } catch`(131~190행) 안**이라 만에 하나 throw해도 500 응답 + 파일 정리로 수렴한다.
- `api/recordings/[id]/route.ts:114`(삭제): `id`는 `findFirst`+`deleteMany` 2단계 DB 검증을
  통과한 실제 id. 정상 경로 차단 없음.

→ 정상 입력이 막히는 경로는 발견하지 못했다(실행 검증은 QA 영역).

### ⑤ 뮤테이션 재현

**M-2(a)** — `storage.ts`만 자체 루트 리터럴(`…/files/voicevault-legacy/users`) 보유로 변경:
`userDataLayout.test.ts` **2건 FAIL**(`★ 핵심 불변식`, `두 경로의 구체적 레이아웃을 고정한다`),
**나머지 76스위트 전부 통과**. 1라운드 M-2 지적("한쪽만 옮겨도 어떤 테스트도 실패하지 않는다")이
정확히 메워졌음을 확인. Developer 주장과 일치.

**M-1** — `getRecordingDir`의 `assertSafePathSegment` 2개 제거: **30건 FAIL**.
Developer 주장은 31건인데, **1건(`ensureRecordingDir는 mkdir을 시도하기 전에 거부한다`)은
의도적으로 실행하지 않았다** — 그 테스트가 잔여물의 원인이기 때문이다(⑥). 배제 필터가 정확히
그 1건만 제외함을 무뮤테이션 상태에서 먼저 검증했다(53건 중 52 실행 + 1 제외). 따라서
**30 + 제외 1 = 31**로 주장과 정합하며, 31번째는 재현 대신 정적 분석으로 확정했다.

### ⑥ 라이브 데이터 루트 잔여물 — 원인 특정 완료

**결론: `src/lib/__tests__/userDataLayout.test.ts:106-116`이 원인이다.** 추정이 아니라 재현·계산으로
확정했다.

```
106  test('ensureRecordingDir는 mkdir을 시도하기 전에 거부한다(디렉터리를 만들지 않는다)', …
107    const mkdirSpy = jest.spyOn(fs, 'mkdir')          // ← mockImplementation 없음 = 실제 호출로 통과
109    await expect(ensureRecordingDir('../victim', REC)).rejects.toThrow(/userId/)
```

`jest.spyOn`은 구현을 갈아끼우지 않으면 **원본을 그대로 호출**한다. 즉 이 테스트의 안전성은
**검증하려는 바로 그 코드가 정상 동작한다는 전제**에 의존한다. M-1 뮤테이션(검증 제거) 상태로
이 테스트를 돌리면 `ensureRecordingDir`가 거부하지 않고 진짜 `fs.mkdir(recursive)`를 실행한다.

경로를 계산해 대조한 결과 **바이트 단위로 일치**한다:

```
path.join(USERS_ROOT, '../victim', 'recordings', 'cmtapzra80000w175bboprajy')
 = /…/files/voicevault/victim/recordings/cmtapzra80000w175bboprajy   ← Leader가 발견한 그 경로
```

(`REC` 상수가 `cmtapzra80000w175bboprajy`로 잔여물 디렉터리명과 동일하다.)
전체 테스트 스위트를 훑어 **라이브 데이터 루트에 실제 쓰기가 가능한 테스트는 이 1건뿐**임도
확인했다(나머지 vault·recordings 테스트는 전부 `jest.mock`으로 격리되어 있다).

**현재 데이터 루트 상태(읽기 전용 실측)**: `victim/` 잔여물은 **이미 제거되어 있고**, 1라운드에
있던 빈 `files/voicevault/knowledge-vault/`도 사라졌다(Leader 정리 완료). `files/voicevault`
아래에는 `users/cmtapzra80000w175bboprajx/recordings/` 2건과 원본 파일 2개뿐이며,
**내 이번 감사로 새로 생긴 항목은 0건**(mtime 전수 확인 — 전부 내 작업 이전 시각).

**다만 소스 트리 쪽에 다른 잔여물이 있다**: `VoiceVault/knowledge-vault/_MOC/`(20:42:09/20:42:17,
**파일 0개·빈 디렉터리**, `.gitignore:55`에 매칭되어 커밋 위험 없음). 1라운드 감사 때는
존재하지 않았다. 원인은 뮤테이션이 아니라 **라이브 서버 자신**으로 판단되며 근거는 다음과 같다 —
배포된 빌드(`~/.node-local/voicevault/.next`, 17:53 생성)를 grep하면
`VAULT_ROOT="/home/…/VoiceVault/knowledge-vault"`가 그대로 박혀 있다(즉 현재 가동 중인 서버는
task-016 이전 코드이고, 신규 `dataPaths`·`USERS_ROOT` 흔적은 전혀 없다). 20:42~20:44에 사용자가
분석을 시도했고(그 Analysis가 위 ①의 FAILED 1건), 그 경로가 구 vault 루트다.
→ **삭제해도 무해하지만 배포 전까지는 다시 생길 수 있다**(배포하면 더 이상 생기지 않는다).

### 발견 사항

#### Critical — 0건 / High — 0건

#### Medium

**M-3 [테스트 안전성] 자기가 검증하는 코드에 안전성을 의존하는 테스트가 라이브 데이터 루트에
실제 디렉터리를 만든다**

- 위치: `src/lib/__tests__/userDataLayout.test.ts:106-116`
- 확인 방법: `jest.spyOn(fs,'mkdir')`이 mock 구현 없이 call-through임을 코드로 확인하고, 그
  상태에서 산출되는 경로를 계산해 Leader가 발견한 잔여물 경로와 **바이트 일치**함을 확인(⑥).
  이 때문에 M-1 뮤테이션 재현 시 이 1건만 배제해야 했다.
- 위험: production 결함은 아니지만, `getRecordingDir` 검증이 회귀하는 순간 이 테스트가
  **경고 대신 라이브 운영 데이터 루트에 쓰기를 수행**한다. 테스트가 안전망이 아니라 사고
  유발원이 되는 구조이고, 이번에 실제로 한 번 발생했다.
- 권고: `jest.spyOn(fs,'mkdir').mockResolvedValue(undefined as never)`로 실제 호출을 차단하거나,
  `os.tmpdir()` 기반 루트를 쓰도록 바꿀 것. 어느 쪽이든 단언(`not.toHaveBeenCalled()`)은 그대로
  유지된다.

#### Low

- **L-1 [오류 계약] `api/recordings/[id]/route.ts:114`의 동기 throw가 `.catch()`를 우회한다.**
  `fs.rm(getRecordingDir(userId,id), …).catch(…)`에서 `getRecordingDir`는 **인자 평가 시점에
  동기 실행**되므로, 이제 throw할 수 있게 된 이 함수가 예외를 던지면 뒤에 붙은 `.catch()`가
  잡지 못하고 핸들러 밖으로 전파된다(별도 스크립트로 이 세만틱스를 직접 실증). 이 핸들러에는
  try/catch가 없어 500이 되고, 뒤따르는 `removeRecordingNoteFile`·`deleteRecordingFromKb`
  fire-and-forget 2건이 **아예 실행되지 않아** "DB 삭제가 성공하면 응답은 항상 성공"이라는
  이 파일의 명시 계약이 깨진다. `id`가 DB 검증을 통과한 값이라 **현재는 도달 불가**하므로 Low.
  (업로드 POST 쪽은 `try{…}catch`(131~190) 안이라 해당 없음.)
- **L-2 [기록 누락] `assertSafeIdSegment`의 행동 변경이 64자 상한 1건으로만 기록됐다.**
  실제로는 비문자열 입력 처리도 바뀌었다(구: `.test()` 강제변환으로 `undefined` **통과** →
  신: **throw**). 실측 확인. 방향은 안전하나 기록이 불완전하다.
- **L-3 [문서 부패] 구 `VAULT_ROOT` 전제를 설명하는 테스트 주석이 남아 있다.**
  `recordingNoteConcurrency.test.ts:21-22`("`VAULT_ROOT`도 getter로 임시 루트를 돌려줘야
  한다")는 이번 라운드에서 mock이 `getVaultRoot` 함수로 바뀌면서 사실과 어긋난다.
- **L-4 [잔여물] `VoiceVault/knowledge-vault/_MOC/`(빈 디렉터리)** — ⑥ 참조. 가동 중인 구 빌드가
  만든 것으로 판단되며 gitignore 대상이라 커밋 위험은 없다. 배포 후 삭제 권고.
- **L-5 [사실 갱신] 1라운드 R5의 "Analysis 0건" 전제가 더 이상 유효하지 않다**(현재 1건,
  status `FAILED`). 이관 결론에는 영향 없음(DONE만 렌더). 분석 실패 자체는 별건.
- (1라운드 L-2·L-3·L-6은 이번 지시 범위 밖으로 미해결 유지. L-1은 Developer가 주석 수정으로
  해소했고 내용이 내 실측과 일치함을 확인했다.)

### Developer 주장 — 재현 확인 여부 구분

**직접 재현/실측해 확인한 것**
1. `USERS_ROOT` 파생값이 구 리터럴과 바이트 동일 — 실제 모듈 import로 확인.
2. **기존 녹음 2건이 신규 코드로 그대로 도달 가능**(DB `storagePath` == 코드 산출 == 디스크 실존)
   — Developer가 "미검증"이라고 명시한 항목을 **내가 검증했다**.
3. 뮤테이션 M-2(a): 2건 FAIL / 나머지 76스위트 통과.
4. 뮤테이션 M-1: 30건 FAIL(+ 안전상 배제 1건 = 31, ⑤).
5. 77스위트/951통과/1skip, `tsc --noEmit` exit 0, 원복 md5 4파일 성공.
6. `dataPaths.ts`가 `node:path`만 import·순환 없음·위임 3곳.
7. `assertSafeIdSegment` 호출부 4곳 전수 + 스키마 전수 + `create` id 지정 0곳 → 64자 상한 무영향.
8. 호출부 변경 0건(공개 시그니처 유지) — `git diff`로 API 라우트 변경이 1라운드의 1줄뿐임을 확인.

**재현하지 않은 것 / 확인하지 못한 것**
- **뮤테이션 M-2(b)·M-1(보조) 2건은 재현하지 않았다** — 지시가 최소 2건이었고, 재현한 2건으로
  신규 스위트의 실효성이 이미 입증됐다고 판단했다. Developer 보고에 의존한다.
- **M-1 뮤테이션 31번째 케이스**(`ensureRecordingDir` mkdir 테스트)는 라이브 데이터 루트 쓰기가
  발생하므로 **의도적으로 실행하지 않았다**. 정적 분석과 경로 계산으로만 확정했다.
- **eslint** — 허용 명령 밖이라 실행하지 않았다.
- **실행 환경 동작**(실제 업로드·전사·vault 생성) — 빌드·재기동 금지로 미검증. **QA 영역**.
- `VoiceVault/knowledge-vault/_MOC/`의 생성 주체는 배포 빌드 문자열·시각 정황으로 **판단**한
  것이며, 서버 로그로 직접 확인하지는 않았다.

### QA에게 전달 — high_risk_areas (2라운드 추가분)

1. **정상 업로드가 여전히 통과하는가** — `getRecordingDir`에 fail-closed 검증이 새로 붙었다.
   실제 업로드 1건으로 확인 필요(단위 테스트로만 검증된 상태).
2. **녹음 삭제 경로** — L-1의 동기 throw 경로. 정상 id로는 도달 불가지만 삭제 후 vault·KB 정리가
   실제로 수행되는지 확인.
3. **기존 녹음 2건이 배포 후에도 재생·전사·분석되는가** — 경로는 감사에서 동일함을 확인했으나
   실행 검증은 남아 있다.
4. **첫 DONE 분석 시 `users/<userId>/knowledge-vault/` 자동 생성** — 1라운드 항목 그대로 유효
   (현재 vault 디렉터리 미존재를 실측 확인).
5. **`userDataLayout.test.ts`의 mkdir 테스트를 M-3대로 고치기 전에는 이 테스트를 뮤테이션과
   함께 돌리지 말 것** — 라이브 데이터 루트에 쓴다.

### Leader 보고 요약

M-1·M-2 구조 수정은 **PASS**. 가장 컸던 위험(기존 녹음 접근성)은 DB·디스크·코드 3자 대조로
**이상 없음을 확정**했고, 사용자의 35분 녹음이 감사 시점에도 정상 `TRANSCRIBING` 상태임을
확인했다(재기동·빌드 미실행). 배포 전 조치 권고는 M-3(테스트가 라이브 데이터 루트에 쓰는 구조)
1건이며, 나머지 Low 5건은 배포를 막지 않는다. 잔여물 사건의 원인은 재현으로 특정했고,
같은 성질의 테스트는 저장소 전체에 그 1건뿐임을 확인했다.
