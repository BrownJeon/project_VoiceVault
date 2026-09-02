---
tags:
  - type/task
  - domain/ai
  - domain/ops
aliases:
  - KB 재색인
  - Qdrant 백업 완화책
status: doing
updated: 2026-09-01
---
# task-027 KB 재색인 스크립트 (A-4 완화책)

> [[task-024-post-023-backlog]] A-4. **Qdrant 자동 백업 cron이 실재하지 않는다** — home-m4-api 문서(§9.6.1)는 `0 4 * * *`로 적고 있으나 M4 crontab에 없고 스냅샷 디렉터리도 없다(2026-09-01 재확인).

## 왜 재색인이 완화책인가

**Qdrant는 파생 저장소다.** 원본은 전부 다른 곳에 있다 — 전사·분석은 MariaDB, 음성은 파일시스템. 즉 벡터가 통째로 날아가도 **DB에서 다시 만들 수 있다.**

백업 cron 자체는 home-m4-api 소관이고 그쪽에 별도 등재돼 있다. VoiceVault가 할 수 있는 것은 **"날아가도 복구된다"를 실제로 보장하는 것**이며, 그게 이 작업이다.

## 현황 (2026-09-01 실측)

| 항목 | 상태 |
|---|---|
| `scripts/` | `grant-voicevault-user.sql`, `sync-local.sh` — **재색인 없음** |
| Qdrant `docs.voicevault` | 69 points / green |
| M4 백업 cron | **없음**(crontab 2건 모두 무관), 스냅샷 디렉터리 없음 |

**재생성 진입점은 이미 있다** — `src/lib/ai/kbSync.ts`:

```
syncRecordingToKb(recordingId)
syncKnowledgeSourceToKb(knowledgeSourceId, previousContent?)
deleteRecordingFromKb(...)
deleteKnowledgeSourceFromKb(...)
```

## 요구사항

### R1. 전체 재색인 스크립트

DB의 모든 대상을 훑어 Qdrant를 재구성한다. **청킹·포인트 ID 규칙을 다시 구현하지 마라** — 위 `kbSync` 함수를 그대로 호출하라. 규칙이 두 벌이 되면 재색인 결과가 평상시 동기화와 어긋나고, 그건 백업으로서 무가치하다.

대상 판정 기준을 코드로 확인하고 기록하라 — 어떤 Recording이 색인 대상인지(전사만 있으면 되는지, 분석이 있어야 하는지)는 `kbSync`의 실제 동작이 정답이다. **추측하지 말 것.**

### R2. 한 건 실패가 전체를 중단시키지 않게

수백 건을 도는 작업이다. 항목별로 성공/실패를 집계하고 **끝까지 진행한 뒤 요약**하라. 실패 건은 id와 사유를 남겨 재시도할 수 있어야 한다.

### R3. 멱등성

같은 스크립트를 두 번 돌려도 포인트가 중복되지 않아야 한다. `kbSync`의 포인트 ID가 결정적인지 코드로 확인하고, 그 근거를 기록하라. 결정적이지 않다면 **그 사실 자체가 이 작업의 결론**이 되고 재색인 전 삭제가 필요하다.

### R4. 컬렉션 부재 대응

`docs.voicevault` 컬렉션이 없으면(오늘 아침까지 실제로 없었다) upsert가 404로 실패한다. **생성은 M4 운영자 토큰이 필요해 이 스크립트가 할 수 없다.** 404를 만나면 "운영자가 컬렉션을 먼저 만들어야 한다"는 것이 분명한 메시지로 끝나게 하라 — 수백 건의 404 로그가 아니라.

### R5. 실행 안전성

**라이브 데이터를 다루는 스크립트다.** 다음을 갖춰라.

- 기본은 **dry-run**(무엇을 몇 건 색인할지만 출력). 실제 쓰기는 명시적 플래그로만.
- 대상 범위 제한 옵션(특정 recordingId, 특정 userId 등) — 전체 재색인이 유일한 선택지면 부분 복구가 불가능하다.
- 진행 상황 출력(수백 건이면 멈춘 건지 도는 건지 알 수 있어야 한다).

### R6. 회귀 테스트

`kbSync` 함수를 mock해 **호출 대상 집합과 실패 격리·집계**를 검증하라. 실제 Qdrant를 부르지 마라. 뮤테이션으로 RED 확인, 원복은 md5 증명.

## 제약

- `npx jest`·`npx tsc --noEmit`·`npx eslint`까지만. **`npm run build`·pm2 재기동 금지**, **스크립트 실제 실행 금지** — 배포·실행은 Leader가 한다.
- **착수 시점 `npx jest` 실측값을 먼저 기록**하고 그 아래로 내리지 마라.
- 라이브 NAS DB **쓰기 금지**. **home-m4-api 호출 금지**(공유 서버).
- 라이브 데이터 루트에 쓰지 마라. 파일시스템 쓰기는 `os.tmpdir()` 아래에서만.
- `jest.spyOn`에는 반드시 mock 구현을 주라.
- `.env`·`scripts/grant-voicevault-user.sql` 열람·출력 금지. git 커밋 금지.

## 진행 기록

### Developer (2026-09-02)

#### 착수 시점 실측 기준선

| 항목 | 착수 시점 | 완료 시점 |
|---|---|---|
| `jest` | **102 suites / 1294 passed, 1 skipped, 1295 total** | 103 suites / 1316 passed, 1 skipped, 1317 total |
| `tsc --noEmit` | (미측정) | exit 0 |
| `eslint` (변경 파일) | (미측정) | exit 0 |

기준선 아래로 내려간 항목 없음. 기존 1294건은 전부 그대로 통과한다.

#### 만든 파일 / 고친 파일

| 파일 | 성격 |
|---|---|
| `src/lib/ai/kbReindex.ts` | **신규** — 재색인 로직 전부(대상 열거·순회·실패 집계·preflight·인자 파싱·종료 코드) |
| `scripts/reindex-kb.ts` | **신규** — CLI 껍데기(약 50줄, 로직 없음) |
| `src/lib/ai/__tests__/kbReindex.test.ts` | **신규** — 회귀 테스트 22건 |
| `src/lib/ai/kbClient.ts` | **수정** — `KbHttpError`(상태 코드 구조화) + `kbCollectionStats()`(preflight용 GET) 추가 |

로직을 `scripts/`가 아니라 `src/lib/ai/`에 둔 이유: `jest.config.js`의 `roots`가
`['<rootDir>/src']`라 `scripts/` 아래 코드는 테스트로 고정할 수 없다. 테스트 가능한 것을
전부 `src/`로 올리고 `scripts/reindex-kb.ts`에는 인자 전달·종료 코드 매핑만 남겼다.

#### 실행 방법 (프로젝트 루트에서)

```bash
# 1) dry-run — 기본값. DB만 읽고 home-m4-api는 한 번도 부르지 않는다.
node ./node_modules/.bin/tsx --env-file=.env scripts/reindex-kb.ts

# 2) 실제 색인
node ./node_modules/.bin/tsx --env-file=.env scripts/reindex-kb.ts --apply

# 3) 부분 복구 예시
... --apply --recording <id1>,<id2>          # 특정 녹음만
... --apply --knowledge <id>                 # 특정 지식소스만
... --apply --user <userId> --limit 5        # 특정 사용자, 5건만 먼저
... --apply --only knowledge                 # 종류 한정
... --help                                   # 전체 옵션
```

- `--env-file`은 Node 20.6+ 내장 플래그다(**이 서버 node v20.20.2 실측**). 새 의존성 없음.
  Next.js 런타임 밖의 단독 프로세스라 `.env`가 자동 주입되지 않으므로 반드시 필요하다
  (`DATABASE_URL`·`AI_API_BASE`·`AI_API_KEY`).
- `sync-local.sh`로 node-local에 복사할 필요가 **없다**. `node_modules`는 로컬 디스크
  심볼릭 링크이고 `.ts` 파일은 실행이 아니라 읽기로 소비되므로 NFS(noexec)에서 그대로 돈다.
  **실측 확인**: `scripts/__alias-probe.ts`(순수 모듈 `kbChunk`만 import, DB·네트워크 무접촉)를
  임시로 만들어 `node ./node_modules/.bin/tsx`로 실행 → `alias-ok 2`, exit 0. 즉 tsx가
  `tsconfig.json`의 `@/*` → `./src/*` 경로 별칭을 런타임에 해석한다. 프로브 파일은 삭제했다.

**종료 코드**: `0` 성공/dry-run · `1` 순회는 끝났으나 실패 건 있음 · `2` 컬렉션 없음(운영자
조치 필요) · `3` 그 밖의 사전 점검 실패 · `4` 연속 실패로 중단 · `64` 인자 오류 ·
`70` 예기치 못한 오류.

#### R1 — 색인 대상 판정 근거 (추측 아님, `kbSync.ts` 코드에서 직접 읽음)

`syncRecordingToKb`(kbSync.ts:127~138)의 조기 반환 조건 전부:

```
if (!recording) return
if (recording.user.role !== 'OWNER') return
if (!recording.transcript || recording.transcript.segments.length === 0) return
```

→ **Recording 대상 조건 = 소유자 role이 `OWNER` + 전사 세그먼트 1개 이상.**
**분석(Analysis) 존재 여부는 조건이 아니다** — `syncRecordingToKb`은 Analysis를 조회조차
하지 않는다(`include`에 `speakers`/`transcript.segments`만 있음). Analysis 완료 시점에
호출되는 경로가 있다는 것과, 색인 조건이 분석이라는 것은 다른 이야기다.

`syncKnowledgeSourceToKb`(kbSync.ts:200~206):

```
if (!ks) return
if (ks.user.role !== 'OWNER') return
```

→ **KnowledgeSource 대상 조건 = 소유자 role이 `OWNER`뿐.** `content`가 문장 0개로 분해되면
청크가 0개라 `upsertChunks`가 즉시 반환하는데, 이건 오류가 아니라 정상 no-op이므로
대상 판정에서 제외하지 않았다(제외하면 kbSync보다 좁아진다).

`kbReindex.ts`의 `recordingWhere()` / `knowledgeWhere()`는 이 조건을 **그대로 미러링한
사전 필터**다. 전건을 kbSync에 넘겨 스스로 no-op 하게 두는 방식도 가능했지만, 그러면
dry-run이 "몇 건을 색인할지"를 거짓으로 보고한다(전사 없는 녹음까지 세게 됨). 미러링이
kbSync보다 **넓으면** 안전하고 **좁으면 누락**이므로, 두 where 절의 모양을 테스트가
직접 고정한다(`대상 열거 조건 — kbSync 가드 미러링` describe 블록).

#### R3 — 멱등성 확인 결과: **결정적이다. 재색인 전 삭제가 필요 없다.**

근거 3가지, 전부 코드에서 확인:

1. **point ID가 결정적** — `makeKbPointId()`(kbClient.ts:175~179)는
   `sha256("${sourceType}:${sourceId}:${chunkIndex}")`의 앞 32 hex를 UUID로 포맷한다.
   난수·타임스탬프·텍스트 해시가 전혀 섞이지 않는다. 같은 (종류, id, 청크 순번)이면
   항상 같은 UUID다. (`kbClient.test.ts`가 이미 고정값으로 이 성질을 고정하고 있다.)
2. **청크 경계가 결정적** — Recording은 `groupSegmentsIntoWindows()`가 `(seq, startSec,
   endSec)`만 보고(kbChunk.ts, `text` 내용은 보지 않음), KnowledgeSource는 `content`만
   보고 6문장 고정 윈도우로 자른다. DB가 그대로면 청크 수·순번도 그대로다.
3. **서버가 같은 id를 덮어쓴다** — home-m4-api `app/kb.py` `upsert_items()`:
   `pid = it.get("id") or make_point_id(text)` → `PointStruct(id=pid, ...)` →
   `client.upsert(...)`. Qdrant upsert는 같은 point id에 대해 교체다.

→ 같은 스크립트를 두 번 돌려도 point가 늘지 않는다.

**단, "중복 없음"과 "완전 동기화"는 다르다 (한계, 코드 근거 있음).**
재색인은 덮어쓰기만 하고 **지우지 않는다**. 살아 있는 컬렉션에 대해 돌릴 때 DB 쪽 청크
수가 이전보다 **줄어든** 소스가 있으면, 줄어든 만큼의 높은 `chunkIndex` point가 orphan으로
남는다. `syncKnowledgeSourceToKb`의 정리는 호출측이 `previousContent`를 넘길 때만 동작하는데
재색인은 이전 상태를 알 방법이 없기 때문이다. 어림값(lookahead)으로 지우는 접근은
**Reviewer REV-008 [HIGH]가 이미 기각한 방식**이라 재도입하지 않았다. 이 한계는
재해 복구(컬렉션이 비어 있거나 새로 만들어진 상태)에서는 애초에 발생하지 않는다 —
완전 재구축이 필요하면 운영자가 컬렉션을 지우고 다시 만든 뒤 돌리면 된다.
(같은 내용을 `kbReindex.ts` 파일 상단 주석에도 남겼다.)

#### R4 — 컬렉션 부재를 한 줄로 끝내는 방식

**2단 방어**로 구현했다.

1. **preflight** (`--apply`일 때만, `--skip-preflight`로 생략 가능):
   `GET /v1/kb/docs.voicevault/stats` 1회. 404면 아무것도 쓰지 않고 아래 메시지 **한 건**만
   남기고 종료(exit 2).
   > 컬렉션 생성은 이 스크립트가 할 수 없습니다 — `POST /v1/kb/collections`는 X-Admin-Token
   > 전용입니다. M4 운영자가 `docs.voicevault`(model: bge-m3)를 먼저 만든 뒤 다시 실행하세요.

   404가 **아닌** 실패(401/502/네트워크)는 `PREFLIGHT_FAILED`(exit 3)로 **구분**해서 보고한다 —
   둘을 뭉뜽그리면 운영자가 엉뚱한 조치를 한다.

   `search`가 아니라 `stats`를 쓴 이유: 둘 다 컬렉션 부재 시 404지만(`app/kb.py`의
   `collection_stats`/`search` 모두 `LookupError` → `app/routes/kb.py`에서 404),
   `search`는 질의를 bge-m3로 임베딩해야 해서 **공유 서버(M4)에 불필요한 CPU 비용**을 지운다.
   `stats`는 Qdrant 메타 조회 한 번이고 쓰기도 없다. 덤으로 재색인 전/후 `points_count`를
   얻어 요약에 넣는다(쓰기가 실제로 반영됐는지 한눈에 보이도록).

2. **연속 실패 서킷 브레이커**(기본 10, `--max-consecutive-failures 0`이면 비활성):
   순회 도중 컬렉션이 사라지거나 인증이 만료되면 preflight를 통과했어도 전건이 같은 이유로
   실패한다. 연속 N건 실패 시 남은 건수를 밝히고 중단(exit 4).

**상태 코드 판정을 위해 `kbClient.ts`에 `KbHttpError`를 추가했다** — 기존에는
``new Error(`... HTTP ${status}: ${body}`)``라 404를 알아내려면 메시지 정규식을 써야 했고,
그건 메시지 포맷이 바뀌는 순간 조용히 오작동한다. `KbHttpError`는 **메시지 포맷을 이전과
글자 단위로 동일하게 유지**하면서 `status`/`path`/`body`를 필드로 노출한다(기존 catch·로그
호환). 기존 테스트 영향 없음(전체 스위트 그대로 통과).

#### R2 — 실패 격리·집계 방식

- 항목별 `try/catch`. 실패해도 다음 항목으로 계속 진행한다.
- 실패는 `{kind, id, message}`로 모아 마지막에 전부 나열하고, **그대로 붙여 쓸 수 있는
  재시도 명령**을 출력한다: `--apply --recording r2,r7` / `--apply --knowledge k9`.
- `--recording`/`--knowledge`로 지정했는데 대상 집합에 없던 id는 실패가 아니라 별도
  `notFoundIds`로 경고한다(미존재 / OWNER 아님 / 전사 없음 — 구분은 못 하지만 셋 중
  하나임을 알린다).
- 진행 출력: 10건마다 `진행 n/total (성공 s / 실패 f)`, 실패는 즉시 한 줄, `--verbose`면 건별.
- 순차 실행(동시성 없음). 임베딩이 공유 서버 CPU를 쓰므로 병렬화하지 않았다.

#### R6 — 회귀 테스트와 뮤테이션 결과

`src/lib/ai/__tests__/kbReindex.test.ts` 22건. `@/lib/ai/kbSync`·`@/lib/db`·`kbCollectionStats`를
전부 mock — **실제 Qdrant/home-m4-api/DB는 한 번도 호출하지 않는다**. 단 `KbHttpError`만
`jest.requireActual`로 진짜 클래스를 가져온다(404 분기가 `instanceof`로 판정하므로 가짜
클래스를 쓰면 분기 자체가 검증되지 않는다).

뮤테이션 6종 전부 RED 확인, 원복 후 md5 일치:

| # | 뮤테이션 | 결과 |
|---|---|---|
| M1 | 성공 시 `consecutiveFailures = 0` 제거(실패 격리 훼손) | 1 failed / 21 passed |
| M2 | `e.status === 404` → `=== 410`(컬렉션 부재 판정 훼손) | 1 failed / 21 passed |
| M3 | Recording where에서 `transcript` 요건 제거(대상 집합 훼손) | 1 failed / 21 passed |
| M4 | `--limit`을 명시적 id 목록에도 `take`로 적용(부분 복구 훼손) | 1 failed / 21 passed |
| M5 | `if (!options.apply)` 분기 무력화(dry-run 안전장치 훼손) | 1 failed / 21 passed |
| M6 | `pointsBefore`를 항상 `null`로(preflight 결과 보고 훼손) | 1 failed / 21 passed |

원복 md5: `3c6235d7f6deb9f6f4059b747b55b945` (뮤테이션 전 = 뮤테이션 후, 일치 확인).

#### 판단이 갈린 지점

1. **R2("끝까지 진행") ↔ R4("수백 건의 404 로그가 아니라 한 줄")가 정면으로 충돌한다.**
   전건을 끝까지 돌면 컬렉션 부재 시 수백 줄의 동일 오류가 남고, 첫 실패에 중단하면
   R2가 깨진다. → **원인의 성격으로 나눴다**: 개별 실패는 격리해 끝까지, "모든 건이 같은
   이유로 실패"는 중단. 임계치는 기본 10, `0`으로 비활성 가능. 임계치 10은 근거 있는
   수치가 아니라 내 재량값이다.
2. **사전 필터 미러링 vs 전건 순회** — 미러링은 `kbSync` 가드가 바뀌면 드리프트 위험이
   있고, 전건 순회는 dry-run 건수가 거짓이 된다. dry-run의 정확성이 R5의 핵심이라 미러링을
   택하고 드리프트는 테스트로 막았다.
3. **`kbClient.ts`를 건드릴지** — 재색인만을 위해 공용 클라이언트를 고치는 것이라 망설였다.
   메시지 정규식 파싱을 피하려면 불가피하다고 판단했고, 메시지 포맷을 100% 유지하는
   방식으로 영향 범위를 0으로 만들었다. **Reviewer 확인 요망 지점.**
4. **orphan 정리 미구현** — 위 R3의 한계. 기각된 근사치 접근을 되살리지 않는 쪽을 택했다.
5. **`--only`와 `--recording/--knowledge` 병용을 오류로 처리** — 조용히 한쪽을 이기게 하면
   운영자가 의도하지 않은 범위를 색인할 수 있어 명시적 오류로 막았다.

#### 역할 계약과 어긋난 점 (Leader 확인 필요)

`developer.md` Forbidden Actions에 "**신규** `tests/*`(또는 `__tests__/*`) 작성은 qa 영역"이
있으나, task-027 **R6이 developer에게 회귀 테스트를 명시적으로 지시**하고 Leader 브리핑도
"뮤테이션 결과"를 진행 기록에 남기라고 요구했다. 작업 지시를 우선해 신규 테스트 파일
1개(`src/lib/ai/__tests__/kbReindex.test.ts`)를 작성했다. 기존 테스트 파일은 **한 건도
수정하지 않았다.**

#### 확인하지 못한 것 (제약 때문)

작성한 스크립트를 **한 번도 실행하지 않았다**(dry-run 포함). 따라서 아래는 전부 미검증이다.

- **Prisma where 절의 런타임 동작.** `tsc --noEmit`이 통과했으므로 `user: { is: { role:
  'OWNER' } }`·`transcript: { is: { segments: { some: {} } } }`가 Prisma 6 타입으로 **유효한
  필터라는 것까지는 확인**됐지만, 실제 쿼리가 몇 건을 돌려주는지는 확인하지 않았다.
- **`--env-file=.env`로 `DATABASE_URL`·`AI_API_*`가 실제로 주입되는지.** `.env` 열람 금지
  제약이 있어 키 존재 여부조차 확인하지 않았다(`.env.example`에 세 키가 모두 정의돼 있다는
  것만 확인). 특히 `AI_API_KEY`는 task-008 시점에 "미설정"으로 기록돼 있었다 — **Leader가
  실행 전에 확인해야 한다.**
- **`GET /v1/kb/{coll}/stats`의 실제 응답.** home-m4-api **소스 코드 대조로만** 확인했다
  (`app/routes/kb.py`의 `kb_stats` → `app/kb.py`의 `collection_stats`, 컬렉션 부재 시
  `LookupError` → 404). 호출 금지 제약상 실제로 부르지는 않았다. 이 엔드포인트가
  `AI_API_KEY`의 `allowed_collections` scope 체크를 거친다는 것도 소스(`assert_collection_scope`)
  로만 확인했다 — 현재 키에 `docs.voicevault` scope가 있는지는 모른다.
- **`docs.voicevault` 컬렉션의 현재 상태.** 이 task 파일에 적힌 "69 points / green"은
  내가 확인한 값이 아니라 받아 적은 값이다.
- **`npm run build`·pm2 재기동.** 제약상 하지 않았다. 이 변경은 런타임 코드(`kbClient.ts`)를
  건드리므로 배포 시 빌드가 필요하다.

#### Reviewer 인계

```
변경 파일:
  src/lib/ai/kbReindex.ts                    (신규, 로직 전부)
  src/lib/ai/__tests__/kbReindex.test.ts     (신규, 22건)
  scripts/reindex-kb.ts                      (신규, CLI 껍데기)
  src/lib/ai/kbClient.ts                     (수정: KbHttpError, kbCollectionStats)
변경 엔드포인트: 없음(라우트·스키마 변경 없음, DB 마이그레이션 없음)
테스트 명령:
  node ./node_modules/jest/bin/jest.js
  node ./node_modules/typescript/bin/tsc --noEmit
  node ./node_modules/eslint/bin/eslint.js src/lib/ai/kbReindex.ts src/lib/ai/kbClient.ts \
      src/lib/ai/__tests__/kbReindex.test.ts scripts/reindex-kb.ts
기대 결과: 103 suites / 1316 passed·1 skipped, tsc·eslint exit 0
중점 검토 요청:
  (a) kbClient.ts 오류 타입 변경이 기존 호출측(kbSync의 배치 catch 등)에 미치는 영향
  (b) recordingWhere/knowledgeWhere가 kbSync 가드보다 좁아지지 않았는지
  (c) 연속 실패 서킷 브레이커가 R2와 충돌하지 않는 선인지(기본 임계치 10)
```
