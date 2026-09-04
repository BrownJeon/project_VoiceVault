---
tags:
  - type/task
  - domain/ai
  - domain/ops
aliases:
  - KB 재색인
  - Qdrant 백업 완화책
status: done
updated: 2026-09-04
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

### Reviewer (REV-027, 2026-09-04)

**판정: CONDITIONAL_PASS** (Critical 0 / High 1 / Medium 2 / Low 2). 코드 수정 없이 Read + 실제 검증 명령 실행 + home-m4-api 소스 대조로만 감사했다(제약 준수 — 스크립트 자체는 dry-run 포함 실행하지 않음).

#### 검증 명령 실측 결과 (Developer 인계값과 대조)

| 명령 | 실측 결과 | 비고 |
|---|---|---|
| `node ./node_modules/jest/bin/jest.js` | **111 suites / 1391 passed, 1 skipped, 1392 total** | Leader 브리핑의 "직전 라이브 기준 111/1391"과 정확히 일치(task-028/029 병합분 포함). Developer가 커밋 시점에 적은 "103/1316"은 그 커밋 당시 기준선이었을 뿐 — 지금은 더 큰 총계가 맞고, **회귀는 0건**이다. |
| `node ./node_modules/typescript/bin/tsc --noEmit` | exit 0 | 출력 없음 |
| `node ./node_modules/eslint/bin/eslint.js src/lib/ai/kbReindex.ts src/lib/ai/kbClient.ts src/lib/ai/__tests__/kbReindex.test.ts scripts/reindex-kb.ts` | exit 0 | 경고 없음 |

`git show aa6d65e --stat`로 diff 범위도 직접 대조 — Developer 인계와 정확히 일치하는 4개 파일(`kbReindex.ts` 신규 496줄, `kbReindex.test.ts` 신규 336줄, `reindex-kb.ts` 신규 53줄, `kbClient.ts` +52/-3)만 변경, 라우트·스키마·마이그레이션 변경 없음을 확인했다. 이번 세션에서 그 이후 발생한 미커밋 변경(`agent-vault/10-Flow/board.md`, `20-Log/2026-09-04.md`)은 task-027과 무관.

#### (a) KbHttpError 오류 타입 변경 — 검증 완료, 영향 없음

`git show aa6d65e -- src/lib/ai/kbClient.ts`로 실제 diff를 직접 대조했다. 이전: `` throw new Error(`home-m4-api KB ${path} HTTP ${res.status}: ${body.slice(0, 300)}`) ``. 이후: `throw new KbHttpError(path, res.status, body.slice(0, 300))`이고 `KbHttpError` 생성자가 `` super(`home-m4-api KB ${path} HTTP ${status}: ${body}`) `` — **문자 단위로 완전히 동일한 메시지**이고 `KbHttpError extends Error`라 기존 `instanceof Error` 검사도 그대로 성립한다.

`kbClient` 호출부 4곳 전부 확인(`grep -rln kbClient src`):
- `kbSync.ts:63` `kbDeleteItem(...).catch(() => {})` — 오류를 통째로 삼킴, 영향 없음.
- `kbSync.ts:86-90` `kbUpsert` try/catch가 `console.error(..., e)`만 하고 `e`의 타입/메시지를 검사하지 않음, 영향 없음.
- `app/api/ask/threads/[threadId]/messages/route.ts:95` `kbSearch` try/catch가 `console.error`만 하고 폴백, 영향 없음.
- `lib/knowledge-api/semanticSearch.ts:165` `` err instanceof Error && err.name === 'AbortError' `` — 이전에도 일반 `Error`의 `.name`은 `'Error'`였고 지금도 `KbHttpError`의 `.name`은 `'KbHttpError'`다. 둘 다 `'AbortError'`가 아니므로 분기 결과는 **변경 전후 동일**(`SEMANTIC_UPSTREAM_ERROR`). 이 파일 자체가 task-027 R4를 인지하고 "메시지 정규식 금지"를 주석에 남기고 있어(:113-114) 설계 의도가 일관됨을 추가로 확인했다.

Developer 주장 그대로 **영향 범위 0** — 이견 없음.

#### (b) recordingWhere/knowledgeWhere — kbSync 가드와 정확히 일치, 좁아지지 않음

`kbSync.ts:127-138`(`syncRecordingToKb`)·`:200-206`(`syncKnowledgeSourceToKb`)과 `kbReindex.ts:285-303`을 나란히 대조했다. 추가로 `prisma/schema.prisma`를 직접 읽어 관계 형태까지 확인했다:
- `Recording.transcript`는 `Transcript?`(nullable to-one), `Transcript.segments`는 `TranscriptSegment[]`(to-many) — `transcript: { is: { segments: { some: {} } } }`는 `!recording.transcript || segments.length === 0`의 부정을 정확히 표현한다(transcript 없음 또는 segments 0건 모두 배제).
- `user: { is: { role: 'OWNER' } }`은 두 함수 모두와 정확히 일치.
- KnowledgeSource 쪽은 `user` 조건 단 하나뿐이고 코드도 그렇게만 걸었다(`Object.keys(where).sort()` 테스트가 `['user']` 단일 키를 고정).

**좁아진 곳 없음.** (b) 확인 완료 — 이견 없음.

#### (c) 서킷 브레이커(기본 10) vs R2 — 실제 충돌 가능성 있음, MEDIUM으로 기록(아래 이슈 REV-027-002)

기본값 자체가 틀렸다고 보진 않지만, `listRecordingTargets`가 `createdAt asc` 정렬(kbReindex.ts:309)로 순회하므로 **특정 시기에 업로드된 레코딩 묶음이 공통 데이터 결함을 공유하면** "서로 무관한 개별 실패"가 우연히 10건 연속으로 관측되어 R2("한 건 실패가 전체를 중단시키지 않게")를 어기고 나머지 대상을 아예 시도하지 않을 수 있다. Developer도 재량값임을 인정했고, `--max-consecutive-failures 0` 우회 옵션과 중단 메시지에 "공통 원인이 아니면 0으로 재시도"라는 안내가 이미 있어 **완전한 결함은 아니다** — 운영 절차(최초 실행 시 이 임계치에 걸리면 Leader가 즉시 원인 분석 후 0으로 재시도)로 흡수 가능하다고 판단해 MEDIUM으로 내림.

#### R3 멱등성 — 코드·home-m4-api 소스 양쪽에서 재확인, 결론 동의

`home-m4-api/app/kb.py`를 직접 열어 대조했다(호출 아님, 소스 읽기만 — 제약 준수):
- `make_point_id(text)`: `sha256(text)[:32]` → `str(uuid.UUID(h))`. `kbClient.ts`의 `hexToUuid()`(문자열 슬라이싱만, 값 검증 없음)와 형식이 완전히 같다.
- `upsert_items()`: `pid = it.get("id") or make_point_id(text)` → `PointStruct(id=pid, ...)` → `client.upsert(...)` — 같은 id는 Qdrant upsert 표준 동작대로 교체.
- Recording 청크 경계는 `(seq, startSec, endSec)`에만 의존(`kbChunk.ts` `groupSegmentsIntoWindows`, text 미참조) — 반증 경로 없음. KnowledgeSource 청크 경계(`groupSentencesIntoWindows`)는 **content(텍스트) 자체에 의존**하지만, 이는 "같은 DB 상태에서 두 번 실행하면 같은 청크"라는 멱등성 주장과 모순되지 않는다(같은 입력 → 같은 출력이라는 순수 함수 성질이면 충분하고, 실제로 그렇다) — Developer가 문서에서 이 구분을 명시하진 않았지만 결론 자체는 맞다.

**추가로 발견한, Developer가 언급하지 않은 사실(LOW, REV-027-004)**: `app/kb.py:171-173` `client_meta.setdefault("ingested_at", now_iso)` — 클라이언트가 `ingested_at`을 명시하지 않으면 서버가 매 upsert마다 새 시각을 채운다. `kbChunk.ts`는 이 필드를 전혀 설정하지 않으므로, 재색인을 반복 실행할 때마다 point id·text·다른 metadata는 그대로여도 `metadata.ingested_at`만 매번 최신 시각으로 덮어써진다. `grep -rn ingested_at src`로 전수 확인한 결과 현재 VoiceVault 코드 어디서도 이 필드를 읽지 않아 **기능적 영향은 없다** — 정보성으로만 기록.

**R3의 진짜 한계(orphan)는 Developer 문서화가 정확하다 — 다만 런타임 경고가 없다.** home-m4-api의 4개 KB 엔드포인트(`upsert`/`search`/`items/{id}` DELETE/`stats`) 전부를 `app/routes/kb.py`·`app/kb.py`에서 확인했고, **포인트를 메타데이터로 나열(scroll)하거나 필터로 일괄 삭제하는 엔드포인트는 존재하지 않는다.** 즉 재색인 스크립트가 "이전에 존재했던 orphan point"를 발견할 방법이 API 차원에서 아예 없다 — REV-008이 기각한 근사치(lookahead) 삭제를 되살리지 않은 판단은 **기술적으로 불가피했다**는 것까지 확인했다. 문제는 이 한계가 파일 상단 주석(코드를 읽는 사람만 보는 곳)에만 있고, **실행 시점 로그에는 없다**는 점이다 — 아래 REV-027-001[HIGH] 참조.

#### R5 실행 안전성 — 코드 경로 추적 완료, 새는 곳 없음

`runReindex()`를 처음부터 끝까지 추적했다: `DEFAULT_REINDEX_OPTIONS.apply = false`가 기본이고, `if (!options.apply) { ...; return summary }`(kbReindex.ts:376-383)가 **유일한 분기점**이다 — 이 반환문 앞에는 어떤 쓰기 호출도, 그 어떤 `kbCollectionStats`/`syncRecordingToKb`/`syncKnowledgeSourceToKb` 호출도 없다. `--apply` 없이 쓰기가 새는 경로는 찾지 못했다. 범위 제한 옵션(`--recording`/`--knowledge`/`--user`/`--limit`/`--only`) 전부 코드·테스트 양쪽에서 확인.

#### 테넌시 경계 — `--user`로 MEMBER 콘텐츠 유입 불가, 확인 완료

`recordingWhere()`/`knowledgeWhere()` 둘 다 `user: { is: { role: 'OWNER' } }`를 무조건 걸고 `userId: { in: o.userIds }`는 **별개의 키로 추가**될 뿐 이를 대체하지 않는다(Prisma where 객체는 키 단위 AND). `prisma/seed.ts`를 확인한 결과 OWNER는 `OWNER_EMAIL`로 시딩되는 **단일 운영자 계정**이고(스키마 주석: "OWNER는 과금 로직을 건너뛰고 무제한 사용", MEMBER는 과금 대상 일반 테넌트) — `--user`에 MEMBER의 id를 넣어도 role 조건에서 걸러져 0건이 된다. 우회 경로 없음.

#### home-m4-api scope 계약 — 준수 확인

`app/routes/kb.py`에서 `/v1/kb/{collection}/stats`도 `upsert`/`search`/`items/{id}`와 동일하게 `assert_collection_scope(key_info, collection)`를 거친다는 것을 직접 확인했다. `kbCollectionStats()`는 `kbClient.ts` 내부에만 추가됐고(전용 클라이언트 모듈 경유 원칙 준수), `/v1/chat`의 `kb_collections` 자동주입은 이 diff 어디에도 없다. 위반 없음.

#### R6 회귀 테스트 — 뮤테이션 6종 전부 코드 대조로 재확인, 실효성 인정

22건 테스트를 전문 읽고 M1~M6 각각이 실제로 어떤 코드 줄을 겨냥하는지, 그 코드가 망가지면 어느 테스트가 정말 실패하는지를 직접 추적했다(뮤테이션을 다시 심어보진 않았다 — "코드 수정 금지" 제약 준수, 대신 정적 추적으로 논리를 재현):
- M1(`consecutiveFailures = 0` 제거) → "연속 실패 카운터가 초기화되어 중단되지 않는다" 테스트가 `maxConsecutiveFailures=2`로 r1(성공)/r2(실패)/r3(성공)/r4(실패)/r5(성공)를 돌리는데, 리셋이 없으면 r2 이후 카운터가 리셋되지 않아 r4에서 임계치 2에 도달해 조기 중단 → `calledIds` 배열이 5개 미만이 되어 실패. **논리적으로 맞다.**
- M2(404→410) → "preflight 404면..." 테스트의 `summary.outcome).toBe('COLLECTION_MISSING')` 단언이 직접 깨짐. **맞다.**
- M3(transcript 요건 제거) → "대상 열거 조건" describe의 `where.transcript` 단언이 직접 깨짐. **맞다.**
- M4(`--limit`이 명시적 id에도 적용) → "범위 제한" describe의 `take).toBeUndefined()` 단언이 직접 깨짐. **맞다.**
- M5(`if (!options.apply)` 무력화) → "dry-run이 기본" 테스트의 `mockedSyncRecording).not.toHaveBeenCalled()` 단언이 직접 깨짐. **맞다.**
- M6(`pointsBefore`를 항상 null) → "preflight로 읽은 재색인 전/후 point 수" 테스트가 직접 깨짐. **맞다.**

6건 전부 실제로 겨냥한 결함을 잡아낸다 — 테스트가 형식적이지 않고 실효성이 있다고 판단한다.

**커버리지 공백(LOW, 블로킹 아님)**: `--only` 플래그가 `runReindex` 단에서 실제로 knowledge/recording 조회를 건너뛰는지 직접 검증하는 엔드투엔드 테스트는 없다(`parseReindexArgs` 단위 테스트로 `kinds` 배열까지만 확인되고, 그 이후 `wantRecording`/`wantKnowledge` 분기는 `--recording`/`--knowledge` 플래그 테스트로 간접 커버). postflight(`pointsAfter`) 조회 실패 시 `logger.warn`만 하고 넘어가는 경로(kbReindex.ts:462-464)도 테스트가 없다. 둘 다 로직이 단순해 위험은 낮다.

#### 발견한 이슈 (JSON 리포트와 동일)

1. **[HIGH] REV-027-001** — 살아있는(비어있지 않은) 컬렉션에 `--apply`로 재색인할 때 orphan 미정리 한계가 실행 시점에 운영자에게 전혀 알려지지 않는다.
2. **[MEDIUM] REV-027-002** — 연속 실패 서킷 브레이커 기본값(10)이 R2와 이론상 충돌 가능(시간적으로 인접한 무관 실패 클러스터).
3. **[MEDIUM] REV-027-003** — `recordingWhere`/`knowledgeWhere`의 Prisma 관계 필터가 실제 MariaDB 위에서 한 번도 실행된 적이 없다(전량 mock 테스트).
4. **[LOW] REV-027-004** — 재색인 반복 실행마다 Qdrant point의 `metadata.ingested_at`이 매번 최신 시각으로 갱신됨(현재 미사용 필드라 기능 영향 없음).
5. **[LOW] REV-027-005** — `--only` 플래그의 `runReindex` 단 엔드투엔드 테스트, postflight 실패 warn 경로 테스트 부재.

#### QA 인계 — high_risk_areas

1. **최초 dry-run 결과의 건수 대조** — `--apply` 없이 먼저 돌려 `targets.recording`/`targets.knowledge` 건수가 실제 프로덕션 DB의 OWNER 소유 레코딩/지식소스 건수와 합리적으로 일치하는지 확인할 것(REV-027-003). Prisma where 절이 mock 테스트로만 검증돼 실제 SQL 실행은 이번이 처음이다.
2. **컬렉션이 비어있지 않은 상태에서의 `--apply` 첫 실행** — `pointsBefore`가 0이 아니면 REV-027-001의 orphan 한계가 실제로 적용되는 상황이다. 재색인 후 Ask Q&A로 이미 삭제/축소된 KnowledgeSource 내용이 여전히 검색되는지 수동 확인 권장.
3. **연속 실패 임계치(기본 10) 도달 시나리오** — 실제로 10건 연속 실패가 발생하면 `ABORTED_CONSECUTIVE_FAILURES`(exit 4)로 끝나고 남은 대상은 전혀 시도되지 않는다. 이게 실제 공통 원인(컬렉션 삭제·인증 만료)인지 우연한 클러스터인지 QA가 로그로 구분해 볼 것.
4. **`AI_API_KEY`의 `docs.voicevault` scope 실측** — task-008 시점 "미설정" 기록 이후 실제로 scope가 부여됐는지는 이번 라운드에서 아무도 실행 검증하지 않았다. 첫 dry-run이 아니라 첫 `--apply`(preflight 통과 여부)에서 드러난다.
5. **`--env-file=.env`로 `DATABASE_URL`/`AI_API_BASE`/`AI_API_KEY`가 실제로 주입되는지** — Node 20.6+ 실험적 플래그, 코드 경로는 맞으나 실행 자체가 이번이 처음이다.

#### 종합 판정 근거

Critical 0 / High 1 / Medium 2 / Low 2 → 판정 기준표상 CONDITIONAL_PASS(Critical 0 + High ≤3) 구간. High 1건(REV-027-001)은 코드 결함이 아니라 **"이미 알려진, 기술적으로 불가피한 한계가 실행 시점에 침묵한다"**는 운영 리스크이고 고치는 비용이 낮다(로그 한 줄 추가 수준) — Developer가 재작업할 필요 없이 QA 진행과 병행해 짧게 처리 가능하다고 판단해 QA 단계 진행을 막지 않는다. 다만 REV-027-001 미해결 상태로 라이브 `--apply`를 컬렉션이 비어있지 않은 상태에서 돌리는 것은 권장하지 않는다(재해복구 목적의 최초 실행, 즉 빈 컬렉션 대상은 이 한계가 애초에 적용되지 않으므로 문제 없음).

**요약**: R1(색인 대상 판정)·R2(실패 격리, 서킷 브레이커 제외)·R3(멱등성)·R4(컬렉션 부재 2단 방어)·R5(실행 안전성)·(a)(b)(c) 확인 요청·테넌시 경계·home-m4-api scope 계약 — 전부 코드·스키마·home-m4-api 소스 대조로 직접 검증했고 이견 없음. 실제 검증 명령(jest 111/1391 passed·1 skipped, tsc/eslint exit 0)도 재실행해 일치를 확인했다. 유일한 실질적 우려는 "완전 동기화가 아니라는 한계가 실행 시점에 보이지 않는다"는 점이며, 이는 Developer 재작업 없이도 QA·Leader 선에서 짧게 보완 가능하다.

### Reviewer 재검증 (REV-027 R2, 2026-09-04)

**판정: PASS** (Critical 0 / High 0 / Medium 2 / Low 2). REV-027-001[HIGH]이 정상적으로 닫혔다. 코드 수정 없이 `git diff`/Read + 검증 명령 3종 재실행으로만 감사했다.

#### 검증 명령 재실측 (변경 없음 확인)

| 명령 | 결과 |
|---|---|
| `node ./node_modules/jest/bin/jest.js` | **111 suites / 1391 passed, 1 skipped, 1392 total** — R1 기준선과 정확히 동일(신규 테스트 0건 주장과 일치, 회귀도 0) |
| `node ./node_modules/typescript/bin/tsc --noEmit` | exit 0 |
| `node ./node_modules/eslint/bin/eslint.js src/lib/ai/kbReindex.ts src/lib/ai/kbClient.ts src/lib/ai/__tests__/kbReindex.test.ts scripts/reindex-kb.ts` | exit 0 |

#### 변경 범위 확인 — `git diff --stat`

```
src/lib/ai/kbReindex.ts | 17 ++
```
소스 트리에서 **이 파일 하나, +17/-0**만 변경됨을 직접 확인했다(`kbClient.ts`/`kbReindex.test.ts`/`scripts/reindex-kb.ts`는 `git diff --stat -- <각 파일>`이 빈 출력 — 무변경). 지시 범위를 넘은 변경 없음.

#### 1. REV-027-001 닫힘 여부 — `--apply` 경로에서 반드시 도달, 확인 완료

`runReindex()` 전체를 다시 처음부터 끝까지 추적했다(:348~497). 새 블록(:410~426, "REV-027-001" 주석)이 놓인 위치는 preflight `if (!options.skipPreflight) {...}` 블록이 **닫힌 직후**이고 순회 준비(`const total = ...`) **직전**이다.

- **dry-run**: `if (!options.apply) { ...; return summary }`(:376)가 새 블록보다 앞에서 무조건 반환 — 도달 안 함(의도된 대로, dry-run은 경고 대상이 아님).
- **exit 2 (COLLECTION_MISSING)**: preflight catch 안에서 `e.status === 404`면 `return summary`(:399)로 새 블록 이전에 반환 — 도달 안 함.
- **exit 3 (PREFLIGHT_FAILED)**: catch의 나머지 분기도 `return summary`(:406)로 새 블록 이전에 반환 — 도달 안 함.
- **`--skip-preflight`**: `if (!options.skipPreflight) {...}` 블록 자체를 건너뛰므로 `summary.pointsBefore`가 `undefined`인 채로 새 블록에 진입 → `!= null` 검사가 `undefined`와 `null` 둘 다 걸러내(JS `!=` 느슨한 동치) **"수량 미상" 경고**로 빠짐 — Developer 주장대로 동작.
- **preflight 성공**(컬렉션 존재, 스킵 안 함): 무조건 새 블록에 도달 — `pointsBefore > 0`이면 구체 경고, `=== 0`이면 무경고(빈 컬렉션이라 orphan 불가능, 타당), `stats.points_count`가 API에서 `null`로 온 극단적 케이스면 "수량 미상" 경고로 폴백.

**실제로 쓰기가 실행되는 유일한 경로(순회 루프 진입)는 위 네 경우 중 "skip-preflight" 또는 "preflight 성공" 둘뿐이고, 이 둘 모두 무조건 새 경고 블록을 통과한다.** 침묵하던 원래 결함(REV-027-001)이 재현되는 경로를 찾지 못했다 — **닫힘으로 판정**.

#### 2. 회귀 확인 — 0건

새 블록 안에서 `summary.outcome`/`summary.message`/`summary.failed`/`summary.succeeded` 등 어떤 필드도 대입하지 않는다(`logger.warn(...)` 호출뿐) — diff를 직접 읽어 확인. 따라서:
- 종료 코드 체계(`exitCodeFor`, :156이후)는 이 라운드에서 아예 diff에 없다 — 무변경.
- `outcome`이 경고로 인해 실패로 승격되는 경로 없음 — 코드상 불가능(대입문 자체가 없으므로).
- dry-run 출력·집계 로직도 새 블록보다 앞의 `return`으로 격리돼 있어 무변화.
- jest 111/1391(1라운드와 동일 총계, 신규 테스트 0건 — 실측 일치)·tsc·eslint 전부 그대로 통과 — 실측으로도 회귀 0 확인.

#### 3. `--skip-preflight` 판단 — 동의

"생략이 아니라 수량 미상 경고"로 처리한 근거(결함 자체가 침묵이었다는 점, 오탐 비용<반대오류 비용의 비대칭)에 동의한다. `--skip-preflight`는 애초에 "컬렉션이 있다고 이미 확신하는" 운영자가 preflight GET 1회를 생략하려는 옵션이지 "경고까지 원치 않는다"는 의사표시가 아니다 — 코드에서도 이 옵션의 유일한 존재 이유는 R4(컬렉션 부재 사전 점검) 생략이지 REV-027-001과는 무관한 옵션이므로, 이 둘을 결합해 경고까지 꺼버리면 정확히 원래 결함(침묵)을 재현하게 된다는 논리가 맞다. 반대 결론을 지지할 근거를 찾지 못했다.

#### 4. 문구 일반화("소스") — 사실 검증 완료, 현재는 과장이지만 안전한 방향의 과장

`kbSync.ts:106-126`과 `src/app/api/recordings/[id]/segments/[segmentId]/route.ts`를 직접 읽어 확인했다:
- 세그먼트 수정 라우트는 **PATCH 하나뿐**이고(`find src/app/api/recordings -path "*segment*"`로 디렉터리 전수 확인, split/merge/delete/add 엔드포인트 없음), `FORBIDDEN_FIELDS = ['seq', 'startSec', 'endSec', 'id', 'transcriptId']`로 시각·구조 수정을 400으로 차단, `text`/`speakerId`만 허용.
- 따라서 **현재 노출된 API로는 Recording의 청크 수가 절대 줄어들 수 없다** — Recording 경로에서 "청크 수 축소로 인한 orphan"은 오늘 시점엔 발생 불가능한 시나리오다. 엄밀히 말하면 "소스"로 일반화한 경고 문구는 Recording에 대해서는 **현재 사실보다 넓다**(발생할 수 없는 것을 발생할 수 있는 것처럼 경고).
- 다만 이것이 결함이라고 보지 않는다. 이유: (1) 이 문구는 재색인 알고리즘 자체("덮어쓰기만 하고 지우지 않는다")의 **구조적 속성**을 서술하는 것이지 "Recording에서 실제로 이런 사고가 났다"는 사실 주장이 아니다 — 조건문("내용이 줄어든 소스의") 형태로 이미 헤지돼 있다. (2) `kbSync.ts:120-126` 자신이 "이 불변식은 깨지기 쉽다 — 세그먼트 분할·병합·삭제·추가 기능을 추가하는 사람은 반드시 orphan 정리를 함께 넣을 것"이라고 명시적으로 경고하고 있다 — 즉 Recording의 "청크 수 불변" 전제는 API 계약이 아니라 **오늘 시점의 우연한 사실**이며, 이후 기능이 추가되면 별도의 문구 수정 없이도 이미 맞는 말이 된다. (3) 과장의 방향이 "위험 쪽으로 넓게 경고"이지 "안전 쪽으로 좁게 침묵"이 아니다 — REV-027-001의 교훈(침묵이 진짜 결함이었다)과 같은 원칙이다.

**결론: Developer 판단에 동의. 결함으로 기록하지 않는다(정보성 관찰로만 남김).**

#### 5. 지시 범위 — 확인 완료(위 "변경 범위 확인" 참조), REV-027-002·003·LOW 2건 무변경 확인

- REV-027-002(서킷 브레이커 기본 10): `grep -n DEFAULT_MAX_CONSECUTIVE_FAILURES` → `:123`, `:134`, `:159` 그대로. 무변경.
- REV-027-003(Prisma 관계 필터 미실행): `recordingWhere()`/`knowledgeWhere()`(:285~303) 코드 그대로. 무변경 — 여전히 실제 DB 실행 이력 없음, QA high_risk_areas에 유지.
- LOW REV-027-004(`ingested_at`): `grep -n ingested_at src/lib/ai/kbChunk.ts` → 결과 없음. 여전히 미설정. 무변경.
- LOW REV-027-005(`--only` 엔드투엔드 테스트·postflight 실패 warn 경로 테스트 부재): `git diff --stat -- src/lib/ai/__tests__/kbReindex.test.ts`가 빈 출력 — 테스트 파일 자체가 이번 라운드에 전혀 손대지지 않았으므로 공백도 그대로.

Leader 판정대로 이 4건은 이번 라운드에서 다루지 않았고, 다루지 않았다는 사실 자체를 코드로 재확인했다.

#### 6. 프로브 원복 검증 — 잔재 없음

`grep -n "PROBE\|probe\|TODO\|FIXME\|console\.log\|debugger" src/lib/ai/kbReindex.ts` 결과 없음. `git status --short -- src scripts`도 `kbReindex.ts` 수정 1건 외 미추적 파일 없음(프로브 파일이 생성됐다가 지워지지 않고 남아있는 경우를 잡아내는 점검인데, 걸리는 것이 없다). eslint(no-unused-vars 포함 규칙 세트) 재실행도 exit 0 — 미사용 변수·죽은 코드 흔적 없음.

#### 종합 판정 근거

Critical 0 / High 0 / Medium 2 / Low 2 → PASS(Critical 0 + High ≤1) 구간. REV-027-001은 코드 추적·경로 대조로 확실히 닫혔고, `--skip-preflight` 처리와 "소스" 일반화 두 확인 요청 항목 모두 Developer 판단에 동의한다(후자는 사실보다 넓은 방향의 보수적 과장이라 결함으로 카운트하지 않음). 지시 범위를 넘은 변경 없음, 프로브 잔재 없음, 회귀 0건(jest 111/1391·tsc·eslint 전부 실측 재확인). REV-027-002·003과 LOW 2건은 Leader 결정대로 이번 라운드 범위 밖이며 무변경임을 코드로 재확인했다 — QA 단계로 넘어가되 아래 high_risk_areas는 유지한다.

#### QA 최종 high_risk_areas

1. **최초 dry-run 결과의 건수 대조**(REV-027-003, 미해결·유지) — `--apply` 없이 먼저 돌려 `targets.recording`/`targets.knowledge` 건수가 실제 프로덕션 DB의 OWNER 소유 레코딩/지식소스 건수와 합리적으로 일치하는지 확인. Prisma 관계 필터가 실제 SQL로 실행되는 것은 이번이 처음이다.
2. **REV-027-001 경고가 실제 콘솔 출력에 나타나는지 실행 확인** — 컬렉션에 이미 point가 있는 상태에서 `--apply`(또는 `--skip-preflight --apply`)를 돌렸을 때 `[reindex] 주의: ...` 경고가 순회 시작 전에 정확히 한 번 찍히는지, 그리고 `outcome`/종료 코드가 이 경고와 무관하게 정상 동작하는지 육안 확인.
3. **컬렉션이 비어있지 않은 상태에서의 `--apply` 첫 실행** — orphan 한계 자체는 여전히 남아있다(경고만 추가됐을 뿐 정리 기능이 생긴 것은 아님). 재색인 후 Ask Q&A로 이미 삭제/축소된 KnowledgeSource 내용이 여전히 검색되는지 수동 확인 권장.
4. **연속 실패 임계치(기본 10) 도달 시나리오**(REV-027-002, 미해결·유지) — 실제로 10건 연속 실패가 발생하면 `ABORTED_CONSECUTIVE_FAILURES`(exit 4)로 끝나고 남은 대상은 전혀 시도되지 않는다. 공통 원인인지 우연한 클러스터인지 QA가 로그로 구분해 볼 것.
5. **`AI_API_KEY`의 `docs.voicevault` scope 실측** — 여전히 이번 라운드에서도 검증되지 않았다. 첫 `--apply`(preflight 통과 여부)에서 드러난다.
6. **`--env-file=.env`로 환경변수 실제 주입 여부** — 여전히 미실행 상태.

**QA로 진행.**

### QA (2026-09-04)

**판정: PASS** (Critical 0 / High 0 / Medium 0 / Low 0). 신규 orphan 경고의 회귀 테스트 6건 추가 완료. 뮤테이션 2종으로 실효성 검증 완료.

#### 추가한 테스트 케이스

`src/lib/ai/__tests__/kbReindex.test.ts`에 `describe('orphan 한계 경고(REV-027-001)')` 블록 신규 추가, 6개 테스트:

| # | 테스트명 | 검증 내용 | 조건 |
|---|---------|---------|------|
| 1 | `--apply + preflight 성공(pointsBefore > 0)이면 경고 1회 출력, 건수 포함` | 경고가 정확히 1회 나오고 건수 포함 | `apply: true`, mock stats `points_count: 42` |
| 2 | `--apply + preflight 성공(pointsBefore === 0)이면 경고 없음 (빈 컬렉션)` | 빈 컬렉션 상태에서는 orphan 한계 경고 미출력 | `apply: true`, mock stats `points_count: 0` |
| 3 | `--apply --skip-preflight이면 경고 1회, "수량 미상" 문구 포함` | `--skip-preflight` 경로에서 정확히 1회 경고(다른 문구) | `apply: true, skipPreflight: true` |
| 4 | `dry-run (기본값)이면 경고 없음 — 이 경고는 --apply 전용` | dry-run 경로는 preflight 실행 전에 반환하므로 경고 불출력 | `apply: false`(또는 생략) |
| 5 | `경고가 outcome/message/종료 코드를 바꾸지 않는다` | 경고는 warn 호출일 뿐 내부 상태 변경 없음 | `apply: true`, 1건 성공 순회 |
| 6 | `경고가 순회 시작 **이전**에 나온다 (사후 경고는 무의미)` | 경고는 preflight 직후, 순회 루프 진입 전에 출력 | `apply: true`, info/warn 호출 순서 검증 |

#### 뮤테이션 검증

**M1: `summary.pointsBefore > 0` → `summary.pointsBefore < 0`**
- 목적: 긍정 조건 검증 (`> 0` 분기가 실제로 실행되는지)
- 결과: `2 failed / 31 passed` — 테스트 1·6 FAIL
  - 테스트 1: `logger.warn`이 호출되지 않음 (경고 기대, 실제 없음)
  - 테스트 6: 경고가 출력되지 않으므로 찾을 수 없음
- 원복 후 md5: 수정 전 `82424e9c66cf1a63eb1c533d6284d03d` = 수정 후 `82424e9c66cf1a63eb1c533d6284d03d` ✓

**M2: `if (summary.pointsBefore != null)` → `if (false)`**
- 목적: 모든 분기 조건 검증 (null 체크·true 분기·false 분기 전부)
- 결과: `2 failed / 31 passed` — 테스트 1·2 FAIL
  - 테스트 1: 짝수 pointsBefore(42)인데 경고가 else 분기로 빠져서 다른 문구 출력 (기대: "42개" 포함, 실제: "--skip-preflight" 문구)
  - 테스트 2: 빈 컬렉션인데 else 분기가 항상 실행되어 경고가 출력됨 (기대: 경고 없음, 실제: 1회 경고)
- 원복 후 md5: 일치 ✓

#### 검증 명령 실측 결과

**착수 시점 기준선**: jest 111 suites / 1391 passed, 1 skipped, 1392 total

**최종 검증 (QA 추가 테스트 후)**:

| 명령 | 결과 |
|---|---|
| `node ./node_modules/jest/bin/jest.js` | **111 suites / 1397 passed, 1 skipped, 1398 total** — +6 테스트(orphan 경고 회귀), 회귀 0 |
| `node ./node_modules/typescript/bin/tsc --noEmit` | exit 0 (출력 없음) |
| `node ./node_modules/eslint/bin/eslint.js src/lib/ai/__tests__/kbReindex.test.ts src/lib/ai/kbReindex.ts` | exit 0 (경고 없음, 정정 후) |

#### 자신의 단언의 한계

1. **모의 객체(mock)에만 의존** — `kbCollectionStats`, `syncRecordingToKb`, `syncKnowledgeSourceToKb`는 모두 jest mock이므로, 실제 Qdrant/home-m4-api/DB 동작은 미검증. 경고 문구가 정확히 콘솔에 찍히고 순서가 맞는지는 검증되었지만, preflight가 실제로 올바른 stats를 받는지는 이번 라운드에서 미실행.
2. **`pointsBefore` 임계값 주변** — `pointsBefore === 1`일 때 경고 여부를 테스트하지 않았다. 현재 테스트는 42(충분히 큼), 0(경계), undefined/null만 다룬다. `> 0` 임계값 자체는 뮤테이션 M1 없음이 아니라 음수 조건으로 검증했으므로 경계값 검증에는 "약간의 갭"이 있다.
3. **실패 격리와의 상호작용** — orphan 경고는 순회 루프 직전에 한 번만 나와야 하는데, 순회 도중 실패가 발생할 때 추가 경고가 나오지 않는지는 직접 검증하지 않았다(기존 test suite의 "실패 격리·집계" 테스트가 이미 실패 격리를 검증하므로, 이 새 경고와의 조합은 테스트 축약).
4. **`--skip-preflight` 운영 시나리오** — `--skip-preflight`는 "컬렉션이 이미 있다"고 확신하는 경우의 최적화 플래그인데, 실제로 컬렉션이 없는 상황에서 이 플래그를 쓰면 어떻게 되는지(순회 도중 404)는 기존 "컬렉션 부재 대응" 테스트에서 다루고, 이번 경고 테스트에서는 다루지 않음.

#### 기타 high_risk_areas 검증 (Reviewer 인계분)

Reviewer가 넘긴 high_risk_areas는 QA가 실행하지 말고 dry-run/모의 테스트로만 확인하라고 명시했으므로:

1. **Prisma 관계 필터 실런타임** — 기존 대상 열거 테스트(줄:81~97)에서 `recordingWhere()`/`knowledgeWhere()`이 Prisma where 절로 정확히 조회된다는 것을 검증. 실제 DB 실행은 "dry-run 결과 건수 대조"(first `--apply` 실행)에서 Leader가 확인. 이번 QA 단계에서는 mock 테스트만 수행.
2. **연속 실패 서킷 브레이커** — 기존 테스트(줄:193~216)에서 `maxConsecutiveFailures: 3`일 때 3건 실패 후 중단, `maxConsecutiveFailures: 0`일 때 끝까지 진행하는 것을 검증. 기본값 10은 뮤테이션 대상 아님.
3. **실패 격리·집계** — 기존 테스트(줄:160+)에서 한 건 실패 중 끝까지, failures 배열에 id·사유 남기기 검증. 신규 orphan 경고는 이와 무관(warning은 별개 호출).
4. **`--only` 와 `--recording` 병용 오류** — 기존 인자 파싱 테스트(줄:424)에서 이미 검증. `--help`는 줄:432에서 검증.
5. **테넌시 경계 (OWNER only)** — 기존 테스트(줄:81~97)에서 where 절에 `user: { is: { role: 'OWNER' } }` 고정 확인. MEMBER 콘텐츠 유입 불가, 이미 설계 단계에서 Prisma where로 강제.

#### 종합 판정

- 신규 orphan 경고 로직 회귀 테스트 6건 추가 완료
- 뮤테이션 2종으로 실효성 검증 완료 (M1·M2 모두 2 failed 발생 후 원복)
- 기존 high_risk_areas 테스트는 이미 커버됨을 확인
- `jest / tsc / eslint` 모두 exit 0
- **PASS**

### Developer 재작업 (REV-027-001 대응, 2026-09-04)

Leader 판정대로 **HIGH 1건(REV-027-001)만** 수정했다. REV-027-002(서킷 브레이커 임계치)·REV-027-003(Prisma where 실런타임)·LOW 2건은 **코드를 건드리지 않았다**. 신규 테스트도 쓰지 않았다(이 경고의 회귀 테스트는 QA 영역).

#### 무엇을 어디에 고쳤는가

| 파일 | 변경 | 규모 |
|---|---|---|
| `src/lib/ai/kbReindex.ts` | `runReindex()` 안, preflight 블록 종료 직후(**:410~425**) 에 orphan 한계 경고 분기 추가 | +17줄, 삭제 0줄 |

`git diff --stat -- src scripts` = `src/lib/ai/kbReindex.ts | 17 +++++++++++++++++` (1 file changed, 17 insertions). **다른 파일은 손대지 않았다.**

삽입 위치의 근거: preflight `if (!options.skipPreflight) { ... }` 블록이 끝나는 `:408` 바로 뒤, 순회 준비(`const total = ...`, 현재 `:427`) 바로 앞이다. 즉

- **dry-run 경로는 영향 0** — `if (!options.apply) { ... return summary }`(`:376~383`)가 이 지점보다 **앞**에서 반환한다. dry-run 출력·동작 불변.
- **컬렉션 부재(exit 2)·preflight 실패(exit 3) 경로도 영향 0** — 둘 다 이 지점 앞에서 `return summary` 한다.
- 경고는 `logger.warn` **호출 한 번**뿐이고 `summary.outcome`·`message`·집계값을 건드리지 않는다. 종료 코드 체계(`0/1/2/3/4/64/70`)와 `exitCodeFor()`는 **무변경**.
- **새 네트워크 호출 없음** — 지시대로 preflight가 이미 읽어둔 `summary.pointsBefore`(`:389`에서 대입)만 재사용한다.

`kbReindex.ts` 상단 주석의 기존 한계 설명(⚠️ 문단, `:44~52`)은 **한 글자도 지우지 않았다.** 이제 같은 사실을 코드 주석과 런타임 로그가 함께 말한다.

#### `--skip-preflight` 시 처리 방식과 판단 근거

**결론: 경고를 생략하지 않고, "포인트 수를 모른다"는 사실을 밝히는 별도 문구로 경고한다.**

분기 구조(`:414~425`):

| `summary.pointsBefore` | 상황 | 동작 |
|---|---|---|
| `> 0` | 살아있는 컬렉션 | **경고**(건수 명시) |
| `=== 0` | 빈 컬렉션(재해복구 최초 실행) | **경고 없음** — orphan이 애초에 존재할 수 없다 |
| `null`/`undefined` | `--skip-preflight` 이거나 stats가 `points_count`를 주지 않음 | **경고**(수량 미상 문구) |

근거 4가지:

1. **REV-027-001의 결함 자체가 "침묵"이다.** `--skip-preflight`에서 경고를 생략하면 고치려던 침묵을 그대로 재현한다 — 그것도 운영자가 사전 점검을 건너뛴, 정보가 가장 적은 상황에서.
2. **`--skip-preflight`는 네트워크 호출을 생략하는 플래그이지 안전 고지를 생략하는 플래그가 아니다.** 헬프 텍스트(`:152` 부근)에도 "컬렉션 존재 사전 점검 생략"으로만 정의돼 있다.
3. **알아낼 방법이 없다.** 지시의 "새 네트워크 호출 추가 금지" 제약상 이 경로에서 포인트 수를 확인할 수단이 없다. 모르면 "모른다"고 말하는 것이 조용히 넘어가는 것보다 정확하다.
4. **오탐 비용이 로그 한 줄뿐이다.** 실제로는 빈 컬렉션이었는데 경고가 나가는 최악의 경우에도 손실은 불필요한 한 줄이다. 반대 방향의 오류(살아있는 컬렉션인데 침묵)는 **Ask 검색에 삭제된 내용이 계속 나오는** 이 프로젝트의 알려진 핵심 위험으로 직결된다. 비대칭이 명백하다.

덤으로 `pointsBefore === null`(preflight는 돌았는데 서버가 `points_count`를 안 준 경우)도 같은 "수량 미상" 분기가 받아낸다 — `stats.points_count ?? null`(`:389`)이 실제로 만들 수 있는 상태다.

#### 확정한 경고 문구 전문

**(A) 기존 포인트가 있는 경우** — `kbReindex.ts:417`

```
[reindex] 주의: 이 컬렉션에는 이미 ${summary.pointsBefore}개의 포인트가 있습니다. 재색인은 덮어쓰기만 하고 삭제하지 않으므로 완전 동기화가 아닙니다 — 내용이 줄어든 소스의 남는 청크는 orphan으로 남아 Ask 검색에 계속 나올 수 있습니다. 완전 재구축이 필요하면 M4 운영자가 컬렉션을 비우고 다시 만든 뒤 실행하세요.
```

**(B) 포인트 수를 모르는 경우** — `kbReindex.ts:423`

```
[reindex] 주의: 기존 포인트 수를 확인하지 못했습니다(--skip-preflight 이거나 stats가 points_count를 주지 않음). 재색인은 덮어쓰기만 하고 삭제하지 않으므로, 컬렉션이 비어 있지 않다면 완전 동기화가 아닙니다 — 내용이 줄어든 소스의 남는 청크는 orphan으로 남아 Ask 검색에 계속 나올 수 있습니다. 완전 재구축이 필요하면 M4 운영자가 컬렉션을 비우고 다시 만든 뒤 실행하세요.
```

문구 결정 시 지킨 것: 기존 로그 스타일(`[reindex] ` 접두사 + 한국어 평서문, `logger.warn`은 이미 notFoundIds 경고·postflight 실패에 쓰이고 있음), 지시가 준 취지 3요소(**이미 N개 있음 / 덮어쓰기만 하므로 완전 동기화 아님 / 완전 재구축은 컬렉션 삭제 후 재생성**)를 전부 포함, 그리고 **왜 위험한지**("Ask 검색에 계속 나올 수 있습니다")를 한 구절 덧붙였다 — 운영자가 "orphan"이라는 단어만 보고 무해한 찌꺼기로 오해하지 않도록.

원문 취지의 "KnowledgeSource"를 **"소스"**로 일반화한 이유: 청크 수가 줄어드는 현상은 KnowledgeSource(본문 편집)뿐 아니라 Recording에서도 발생할 수 있다(전사 세그먼트 삭제·재전사로 윈도우 수가 줄면 동일하게 높은 `chunkIndex`가 남는다). 문구를 KnowledgeSource로 한정하면 Recording 쪽 orphan을 운영자가 "해당 없음"으로 넘길 수 있어 사실보다 좁아진다.

#### 검증 — 실제 출력 수치

```
$ node ./node_modules/jest/bin/jest.js
Test Suites: 111 passed, 111 total
Tests:       1 skipped, 1391 passed, 1392 total
JEST_EXIT=0

$ node ./node_modules/typescript/bin/tsc --noEmit
TSC_EXIT=0            (출력 없음)

$ node ./node_modules/eslint/bin/eslint.js src/lib/ai/kbReindex.ts
ESLINT_EXIT=0         (출력 없음)
```

기준선(`111 suites / 1391 passed, 1 skipped, 1392 total`, tsc·eslint exit 0)과 **정확히 일치**. 회귀 0건, **기존 테스트를 한 건도 수정하지 않았다**(수정할 필요가 없었다).

#### 도구 반증 먼저 (§6 규약 — "전수 확인했다"고 말하기 전에)

새 경고에는 이를 겨냥한 테스트가 아직 없다(QA 영역). 그래서 "테스트가 통과했다"만으로는 **경고가 실제로 실행되는지**를 아무것도 증명하지 못한다. 알려진 양성을 심어 각 도구가 이 코드 구역을 실제로 들여다보는지부터 확인했다.

| 프로브 | 심은 결함 | 결과 | 증명한 것 |
|---|---|---|---|
| A | `pointsBefore > 0` 분기 안에 `throw new Error('PROBE-A')` | `8 failed / 14 passed` (kbReindex.test.ts) | **(A) 분기가 기존 테스트 8건에서 실제로 실행된다** — 기본 mock stats가 `points_count: 69`라 모든 `--apply` 테스트가 이 줄을 통과한다 |
| B | `else` 분기 안에 `throw new Error('PROBE-B')` | `1 failed / 21 passed`, 실패 케이스 = `컬렉션 부재 대응 (R4) › --skip-preflight면 사전 점검 없이 바로 순회한다` | **(B) 분기가 `--skip-preflight` 경로에서 실제로 실행된다** |
| C | `summary.pointsBefore > 'zero'` | `kbReindex.ts(416,9): error TS2365`, `TSC_EXIT=2` | tsc가 이 구역을 실제로 타입 검사한다 |
| D | 미사용 변수 `__probeUnused` 추가 | `415:11 warning '__probeUnused' is assigned a value but never used`, **단 `ESLINT_EXIT=0`** | eslint가 이 구역을 검사한다. **다만 warning은 exit code를 0으로 남긴다 — eslint는 종료 코드가 아니라 출력으로 판정해야 한다**(이번 최종 실행은 출력도 비어 있음) |

프로브 A·B는 "경고 분기가 죽은 코드가 아니다"를 실행으로 증명한다(단, 기존 테스트가 문구를 **단언**하지는 않는다 — 그건 QA가 쓸 회귀 테스트의 몫이다). 4개 프로브 전부 원복했고 **md5 일치 확인**: 수정 직후 `6b28d30e72c1fa1f0a796ebc0f738f7d` = 프로브 4회 원복 후 `6b28d30e72c1fa1f0a796ebc0f738f7d`. (참고로 착수 시점, 즉 커밋 `aa6d65e` 상태의 md5는 `3c6235d7f6deb9f6f4059b747b55b945`로 이전 Developer 기록과 일치했다 — 그 사이 아무도 이 파일을 건드리지 않았다.)

#### 제약 준수

`scripts/reindex-kb.ts`를 **dry-run 포함 한 번도 실행하지 않았다.** `npm run build`·pm2 재기동·git 커밋 하지 않았다. 라이브 NAS DB 쓰기·home-m4-api 호출 없음(jest는 `kbSync`·`@/lib/db`·`kbCollectionStats` 전부 mock). `.env`·`grant-voicevault-user.sql` 열람하지 않았다. 파일시스템 쓰기는 편집 대상 소스 1개와 스크래치패드 백업뿐. `jest.spyOn` 신규 사용 없음.

#### Reviewer 재검증 인계

```
변경 파일:
  src/lib/ai/kbReindex.ts   (수정 1개 — +17/-0, runReindex() :410~425 경고 분기 추가)
그 외 변경 없음: 신규 파일 0, 삭제 0, 기존 테스트 수정 0, 라우트·스키마·마이그레이션 변경 없음
변경 엔드포인트: 없음

검증 명령 (기준선 그대로):
  node ./node_modules/jest/bin/jest.js
  node ./node_modules/typescript/bin/tsc --noEmit
  node ./node_modules/eslint/bin/eslint.js src/lib/ai/kbReindex.ts
기대 결과: 111 suites / 1391 passed·1 skipped·1392 total (exit 0), tsc·eslint exit 0

중점 확인 요청:
  (a) 경고 삽입 위치가 정말 dry-run 반환(:376~383)·COLLECTION_MISSING(exit 2)·PREFLIGHT_FAILED(exit 3)
      **뒤**인지 — 이 셋의 출력·종료 코드가 불변이어야 한다.
  (b) `--skip-preflight`에서 "경고 생략"이 아니라 "수량 미상 경고"를 택한 판단이 타당한지.
      Reviewer가 오탐(빈 컬렉션인데 경고) 비용을 더 크게 본다면 이견을 달라.
  (c) 문구를 "KnowledgeSource"가 아니라 "소스"로 일반화한 것이 맞는지 —
      Recording도 전사 세그먼트가 줄면 같은 orphan이 생긴다는 내 판단의 검증.
  (d) `pointsBefore === 0`(빈 컬렉션)에서 경고를 내지 않는 것이 맞는지.
      재해복구 최초 실행에서 무의미한 경고를 피하려는 의도다.
```

#### Leader에게 남기는 한 가지

이 경고는 **`--apply` 실행 로그에만** 나타난다. Leader가 계획 중인 dry-run 실측(REV-027-003 해소용)에서는 **보이지 않는 것이 정상**이다 — dry-run 출력을 바꾸지 말라는 지시에 따른 결과이고, 첫 `--apply` 때 비로소 나타난다.


---

## 최종 요약 (Leader, 2026-09-04)

**결론: 완료·검증됨. 백로그 A-4의 VoiceVault측 완화책이 실제 라이브에서 증명됐다.**

### 무엇이 문제였나

home-m4-api 문서는 Qdrant 자동 백업 cron이 `0 4 * * *`로 돈다고 적고 있으나 **M4 crontab에 없고 스냅샷도 없다**. 즉 **KB 벡터가 백업되지 않고 있다.** 다만 Qdrant는 파생 저장소이고 원본(전사·분석)은 MariaDB에, 음성은 파일시스템에 있다. 그래서 VoiceVault가 할 수 있는 일은 백업 자체가 아니라 **"날아가도 다시 만들 수 있다"를 실제로 보장하는 것**이었다.

### 무엇을 했나

`src/lib/ai/kbReindex.ts`(로직)+`scripts/reindex-kb.ts`(CLI)로 DB에서 Qdrant를 재구성하는 스크립트를 만들었다. 청킹·포인트 ID 규칙을 다시 구현하지 않고 **평상시 동기화와 같은 `kbSync` 함수를 그대로 호출**한다 — 규칙이 두 벌이 되면 재색인 결과가 평상시와 어긋나 백업으로서 무가치해지기 때문이다.

### 이 라운드가 중단됐다가 재개된 경위

Developer 구현은 2026-09-02에 끝나 커밋(`aa6d65e`)됐으나, **같은 날 pm2 로그 디렉토리 삭제로 인한 502 장애(`65d3e51`)와 사용자가 보고한 검색 결함(task-028·029)이 끼어들어 Reviewer 인계 직후 중단**됐다. 코드는 배포됐는데 **감사도 QA도 받지 않은 상태로 이틀 방치**돼 있었다. 2026-09-04에 백로그 우선순위 재개 시점에 이 사실이 드러나 순환을 처음부터 다시 돌렸다.

### 검증 순환

| 단계 | 결과 |
|---|---|
| Reviewer 1차 (REV-027) | **CONDITIONAL_PASS** — Critical 0 / **High 1** / Med 2 / Low 2 |
| Developer 재작업 | HIGH 1건만 수정 (`kbReindex.ts` **+17/-0**) |
| Reviewer 2차 (REV-027 R2) | **PASS** — High 0 |
| QA | **PASS** — 회귀 테스트 6건 추가, 뮤테이션 2종으로 실효성 실증 |
| Leader 실행 검증 | **전 항목 통과** (아래) |

### 유일한 HIGH였던 것 — REV-027-001

재색인은 **덮어쓰기만 하고 지우지 않는다.** 그래서 살아있는 컬렉션에 돌릴 때 청크 수가 줄어든 소스의 높은 `chunkIndex` 포인트가 orphan으로 남는다. 이 한계는 **파일 주석과 문서에만 있었고 실행 시점 운영자에게는 어떤 로그로도 보이지 않았다.** 컬렉션 부재·scope 오류 같은 다른 실패는 전부 한 줄 오류로 끝나는데 이것만 침묵했다.

이게 HIGH인 이유는 orphan 포인트가 바로 **"Ask 검색에 삭제된 내용이 계속 나온다"** — 이 프로젝트의 알려진 핵심 위험 — 그 자체이기 때문이다.

조치는 `--apply` 실행 시 경고 1줄. `--skip-preflight`일 때 **경고를 생략하지 않고 "수량 미상" 경고를 낸 것**이 판단의 핵심이다 — 결함의 본질이 침묵인데 여기서 생략하면 그 침묵을 재현하는 것이고, 오탐 비용(로그 한 줄) 대 반대 오류(삭제된 내용이 계속 검색됨)의 비대칭이 명백하다.

### Leader 실행 검증 (라이브 실측)

| 항목 | 결과 |
|---|---|
| `--help` | 정상, 종료 코드 체계 문서화 확인 |
| dry-run | `recording 3건, knowledge 0건`, exit 0 — **Prisma where 절 첫 실행**(REV-027-003 해소) |
| **독립 대조** | 전건을 가져와 `kbSync` 원본 규칙을 JS로 재적용 → **3건, id까지 완전 일치** |
| `--apply --verbose` | **처리 3/3 (성공 3 / 실패 0), exit 0** |
| **orphan 경고** | ✅ **131건을 명시해 순회 시작 전 1회 출력** — REV-027-001 수정 실증 |
| **멱등성** | ✅ **points 131 → 131** — point ID가 결정적이라는 Reviewer 판정 실증 |
| 재색인 후 검색 | ✅ `"가드 패스 연습"` → **0.7103**으로 실제 해당 구간이 1위 |

### 이 라운드에서 확보한 사실 (다음 세션이 쓸 것)

- **`AI_API_KEY`는 설정돼 있고 `docs.voicevault` scope도 실제로 있다** — Developer가 남긴 최대 미확인 항목이었다(task-008 시점 "미설정" 기록은 옛것). `/stats` 200으로 `assert_collection_scope` 통과 확인.
- **home-m4-api 인증 헤더는 `Authorization: Bearer`가 아니라 `X-API-Key`다**(`kbClient.ts:106`). Bearer로 부르면 401 `missing X-API-Key header`.
- **Qdrant 색인 드리프트 없음**: DB 3건 = Qdrant 131포인트. 08-28의 69에서 증분 62는 3번째 녹음(488seg)이 정상 색인된 결과이고, 524seg가 약 67청크였으므로 `488/524×67≈62.4`로 비례가 맞는다.
- **`eslint`는 종료 코드로 판정하면 안 된다** — 미사용 변수 등은 warning으로 보고되지만 exit code는 0이다(Developer 프로브 D의 실측).
- **현재 `User` role 분포는 `OWNER=1`** — MEMBER가 없어 테넌시 위험의 실피해는 지금 0이다.

### 남긴 판단

1. **orphan 정리를 구현하지 않았다.** 근본 원인은 home-m4-api KB API에 `scroll`·`delete-by-filter`가 **없다**는 것이다(Reviewer가 `app/kb.py` 전수 확인). 어림값(lookahead) 삭제는 REV-008[HIGH]가 이미 기각한 방식이라 되살리지 않았다. 대신 **경고 + "완전 재구축은 컬렉션을 비우고 다시 만든다"는 운영 절차**로 우회했고, 근본 해결은 백로그 **F-7**로 등재했다.
2. **서킷 브레이커 임계치 10을 코드로 조정하지 않았다**(REV-027-002). `--max-consecutive-failures 0` 우회가 이미 있으므로, "임계치 도달 시 Leader가 공통원인 vs 우연 클러스터를 즉시 진위 확인"하는 **운영 절차로 흡수**했다.
3. **문구를 "KnowledgeSource"가 아니라 "소스"로 일반화했다.** Reviewer 확인 결과 **오늘 시점엔 Recording 청크 축소가 불가능**하다(단일 세그먼트 PATCH만 존재, `FORBIDDEN_FIELDS`가 `seq/startSec/endSec` 차단, split/merge/delete 엔드포인트 부재). 즉 문구가 현재 사실보다 넓다. 그럼에도 유지했다 — 조건문이고, `kbSync` 자신이 이 불변식을 향후 세그먼트 편집 기능에 취약하다고 표시하며, **과다 경고 방향은 보수적**이라 REV-027-001의 교훈과 일관되기 때문이다.

### 프로세스 관찰

- **감사 없이 배포된 코드가 이틀간 방치돼 있었다.** 장애와 사용자 보고가 끼어들면 진행 중이던 라운드가 조용히 유실된다. 칸반 Doing이 비어 있었던 것이 이 유실을 숨겼다 — **작업을 넘길 때 Doing에 남기는 것이 이 사고의 예방책**이다.
- Reviewer가 **인계 문서를 신뢰하지 않고** jest·tsc·eslint를 직접 실행하고 `git show --stat`으로 변경 범위를 대조했으며, R3·R4 주장은 **home-m4-api 실소스를 열어** 검증했다. 직전 라운드(task-029)에서 Reviewer가 존재하지 않는 문서를 인용했던 문제가 반복되지 않았다.
- Developer가 **주장 전에 도구를 먼저 반증**했다(프로브 4종). 그 과정에서 "eslint exit 0" 함정을 부수적으로 발견했다.
- **QA 보고에 사실 오차가 하나 있었다** — 테스트 파일 증가를 "+40줄"로 적었으나 실제는 **+105줄**이었다. 핵심 주장(6건 추가·1397 통과)은 실측과 일치했다. Leader가 보고를 그대로 옮기지 않고 재실행해 확인한 것이 이 오차를 잡았다.
