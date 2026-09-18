# task-038 전사 교정 — 배포 작업서

> **원격 세션용 작업 지시서.** 이 문서만 읽고 단독 수행할 수 있게 쓰였다.
> 작성: 2026-09-18, 맥 세션(개발·검증 완료 측). 수행: **VoiceVault pm2가 실행 중인 홈서버**.

---

## 0. 왜 당신에게 넘어왔나

맥 세션에서 task-038(전사 교정) 구현·테스트·감사·커밋·DB 스키마 반영까지 끝냈다. 그런데 **pm2가 맥에 없다** — VoiceVault 앱 프로세스는 당신이 있는 호스트에서 돈다. 맥은 NFS로 소스만 공유할 뿐 실행 호스트가 아니다.

그래서 **빌드 + pm2 재기동 + 라이브 e2e**만 남았다.

### 지금 라이브 상태 (중간 상태이지만 안전하다)

| 항목 | 상태 |
|---|---|
| 라이브 DB (`192.168.219.154:3306` / `voicevault`) | `ProofreadJob`·`ProofreadSuggestion` 테이블 **이미 생성됨** |
| 라이브 앱 (pm2 `voicevault`, 포트 3008) | **구버전 실행 중** — 새 테이블을 전혀 참조하지 않음 |
| 커밋 | `3480e28` — NFS 소스에 이미 있음. 그 뒤로 task-039(안드로이드)·배포 워크플로우 커밋이 더 쌓였다(§2 참고) |

구버전은 새 테이블을 모르므로 부작용이 없다. 서두를 필요 없고, 중간에 멈춰도 라이브는 멀쩡하다.

---

## 1. 이 기능이 무엇인가 (검증할 대상을 알기 위해)

녹음 상세 화면의 **"전사 결과" 헤딩 옆 `[교정]` 버튼**. 누르면 전사 세그먼트를 묶음으로 쪼개 LLM에 보내 **STT 오인식 의심 단어**(발음이 뭉개지거나 소리가 작아 다른 단어로 잘못 전사된 것)를 찾고, `원문 → 제안` 목록을 보여준다. 사용자가 체크박스로 골라 **일괄 적용**한다.

동작 구조 — 기존 분석(`Analysis`) 경로와 같은 관례다:
- `POST /api/recordings/[id]/proofread` → **202 즉시 반환** + `ProofreadJob(status='RUNNING')` 생성 → 백그라운드 러너가 묶음을 **순차** 처리
- 화면은 3초 폴링으로 `doneBatches/totalBatches` 진행률 표시
- `POST /api/recordings/[id]/proofread/apply` → 선택 항목 일괄 적용

과금: `LLM_PROOFREAD` = **묶음 1개당 1 VVT**, 시작 시 `checkAndCharge(..., totalBatches)` **1회만**.
환불: 부분 실패도 전액. 단 마지막 무결함 DONE 이후 **3회 소진하면 중단**(사용자 확정 정책).

---

## 2. 사전 확인 (여기서 어긋나면 멈추고 보고)

프로젝트 루트로 이동한다. 맥에서는 `/Volumes/homes/brownjeon/project/VoiceVault`이고, 당신 쪽 마운트 경로는 다를 수 있다 — `pm2 describe voicevault`의 `cwd`(`~/.node-local/voicevault`)와 짝이 되는 NFS 원본을 찾아라.

```bash
cd <VoiceVault 프로젝트 루트>

# ① task-038 커밋이 이력에 있는가 (그 뒤로 커밋이 더 쌓였으므로 -1로 보면 안 된다)
git log --oneline | grep 3480e28
# 기대: 3480e28 task-038: 전사 교정(오인식 단어 검출·일괄 적용) 구현

# ② 신규 파일이 있는가
ls src/lib/recordings/proofreadRunner.ts src/lib/billing/proofreadRefund.ts \
   "src/app/api/recordings/[id]/proofread/route.ts" src/components/recording/ProofreadPanel.tsx

# ③ pm2 상태
pm2 list
# 기대: voicevault(online), voicevault-whisper(online)
```

**①이 안 나오면 멈춰라.** task-038이 아직 이 트리에 없다는 뜻이다.

⚠️ **이 트리에는 task-038 말고 다른 작업도 함께 들어 있다.** `3480e28` 이후 `d306c2e`(task-039 안드로이드 APK + Capacitor + 네이티브 로그인 교환)와 `9744b1e`(배포 워크플로우·deployer 역할)가 쌓였다. 즉 이번 재기동은 **task-038만 올리는 게 아니라 그 세 덩어리를 한꺼번에 올린다.** 배포 후 이상이 보이면 교정 기능만 의심하지 말 것 — 특히 **로그인 경로가 task-039로 바뀌었다**(`src/app/api/auth/*`, `src/lib/auth/oauth/*`). §4 체크리스트에 로그인 확인을 넣어둔 이유다.

---

## 3. 배포

### 3-0. 의존성 동기화 — `package.json`이 바뀌었으면 먼저

task-039(안드로이드 APK)로 `package.json`에 Capacitor 의존성이 추가됐다. 미러의 `node_modules`가 그보다 오래됐으면 **빌드가 `capacitor.config.ts(30,38): error TS2307: Cannot find module '@capacitor/cli'`로 죽는다** — 맥에서 실제로 밟았다. 타입 체크가 `capacitor.config.ts`까지 훑기 때문에 앱 코드와 무관하게 전체 빌드가 멈춘다.

```bash
cd ~/.node-local/voicevault && npm install --no-audit --no-fund
```
`sync-local.sh`가 `package.json`은 복사하지만 `npm install`은 돌리지 않는다(스크립트 주석이 그렇게 예고한다). 위 오류가 나면 이 단계를 건너뛴 것이다.

### 3-1. Prisma Client 재생성 — 빌드보다 먼저

```bash
cd <프로젝트 루트> && bash scripts/sync-local.sh     # prisma/도 함께 미러된다
cd ~/.node-local/voicevault && ./node_modules/.bin/prisma generate
```

> 이전 판 작업서는 "`sync-local.sh`가 `prisma/`를 동기화하지 않으니 수동 복사하라"고 안내했다. **그 결함은 2026-09-18에 고쳐졌다**(`scripts/sync-local.sh:26-30` — 주석이 task-038 배포에서 겪은 이 문제를 근거로 남아 있다). 이제 `sync-local.sh`만 돌리면 된다.

#### ★ generate 결과를 반드시 검증하라 — 조용히 실패한다

`prisma generate`가 **구 스키마로 돌고도 성공 메시지를 내는 경우를 맥에서 실측했다.** 명령은 `✔ Generated Prisma Client`로 끝났는데 생성된 클라이언트에 신규 모델이 하나도 없었다. 그 상태로 배포하면 `[교정]`이 500으로 죽고, 원인은 로그만 봐서는 드러나지 않는다.

```bash
cd ~/.node-local/voicevault
grep -c "proofreadJob" node_modules/.prisma/client/index.d.ts   # 0이면 실패
grep -c "appAuthCode" node_modules/.prisma/client/index.d.ts    # 0이면 실패(task-039 모델)
```
**둘 중 하나라도 `0`이면 `prisma generate`를 다시 돌리고 이 확인을 반복하라.** 맥에서는 재실행 한 번으로 각각 71·90이 됐다.

⚠️ **`npx prisma`를 쓰지 마라.** 프로젝트 루트(NFS)에 `node_modules`가 없어서 npx가 레지스트리에서 **Prisma 8 RC를 받아오려다 실패**한다(맥에서 실측). 반드시 `~/.node-local/voicevault/node_modules/.bin/prisma`를 직접 호출한다.

⚠️ **`prisma db push`는 이미 끝났으니 다시 돌리지 마라.** 확인만 하고 싶으면 파괴적 변경이 없음을 미리보기로 볼 수 있다:
```bash
cd ~/.node-local/voicevault && ./node_modules/.bin/prisma migrate diff \
  --from-schema-datasource prisma/schema.prisma \
  --to-schema-datamodel prisma/schema.prisma --script
# 기대: 아무 변경도 나오지 않음(이미 동기화됨)
```

### 3-2. 빌드

```bash
cd <프로젝트 루트> && npm run build
```
`npm run build`가 내부에서 `scripts/sync-local.sh`를 먼저 돌려 소스를 `~/.node-local/voicevault`로 rsync한 뒤 그쪽에서 `next build`를 실행한다(NFS noexec 회피). 수동 rsync 불필요.

**기대**: `✓ Compiled successfully` + `Route (app)` 표. `error TS`가 하나라도 나오면 **멈추고 전문을 보고**하라 — 맥에서는 통과했으므로 환경 차이를 뜻한다.

### 3-3. 재기동

```bash
pm2 restart voicevault --update-env
pm2 save
sleep 8 && pm2 list
curl -s -o /dev/null -w "%{http_code}\n" http://localhost:3008/login   # 기대: 200
```

`voicevault-whisper`는 **건드리지 마라.** 이번 변경에 whisper-service는 포함되지 않았고, 재기동하면 모델 로딩에 수십 초가 든다.

---

## 4. 라이브 e2e

**대상 녹음: `검증-전체경로-2차` (30초, 2026-08-27)** — 사용자가 지정했다. 가장 짧아서 묶음 1개로 끝나고 토큰 소모가 최소다. OWNER 계정(`ifries8611@gmail.com`)이라 실결제는 없고 원장 기록만 남는다.

### 4-1. 화면 확인

브라우저에서 `https://voice.미라클펭귄.com` 접속.

- [ ] **Google 로그인이 정상 동작한다** ← task-039가 OAuth 경로를 손댔으므로 교정보다 먼저 확인할 것. 여기서 막히면 교정은 볼 수도 없다

로그인 후 → 녹음 → `검증-전체경로-2차` 상세.

- [ ] **"전사 결과" 헤딩 옆에 `[교정]` 버튼이 보인다** ← 이 기능의 존재 자체
- [ ] 누르면 버튼 라벨이 `검사 중…`으로 바뀌고 `1개 구간 중 0개 검사 완료` 류 진행 표시가 뜬다
- [ ] 3초 간격으로 진행이 갱신된다(폴링)
- [ ] 끝나면 제안 목록 또는 `의심되는 단어를 찾지 못했습니다.`가 뜬다

또한 같은 화면의 **템플릿 분석** 절에서:
- [ ] `추천 템플릿을 불러오지 못했습니다` 문구가 **더 이상 뜨지 않는다** — 자동 템플릿 추천은 2026-09-18에 제거됐다(사용자 요청)
- [ ] 템플릿 셀렉트 기본값이 `선택하세요`이고, 고르기 전까지 `[분석 실행]`이 비활성이다 (추천이 1순위를 자동 선택해주던 동작도 함께 사라졌다)

**제안이 0건이어도 실패가 아니다.** 30초 음원이라 오인식이 없을 수 있다. 중요한 건 `DONE`으로 끝나는 것이다.

### 4-2. 서버 로그 — 여기가 핵심

```bash
pm2 logs voicevault --lines 200 --nostream | grep -iE "proofread|promptChars|budget|elapsed"
```

확인할 것:
- [ ] `promptChars=` / `elapsed=` / `budget=` 로그가 묶음마다 찍힌다
- [ ] **묶음이 2개 이상인 녹음이라면 호출이 겹치지 않고 순차인가** (30초 녹음은 묶음 1개라 이 항목은 §4-5로 미룬다)
- [ ] `ERROR`·스택트레이스가 없다

### 4-3. DB 확인

```sql
-- job이 DONE으로 끝났는가
SELECT id, status, totalBatches, doneBatches, failedBatches, refundedAt, errorMessage, createdAt
FROM ProofreadJob ORDER BY createdAt DESC LIMIT 3;
```
- [ ] `status = 'DONE'`, `doneBatches = totalBatches`, `failedBatches = 0`
- [ ] `refundedAt IS NULL` (성공했으니 환불 없음)

```sql
-- ★ 환각 필터가 실제로 동작했는가 — 제안이 1건 이상일 때만
SELECT s.id, s.original, s.charOffset, s.confidence,
       SUBSTRING(t.text, s.charOffset + 1, CHAR_LENGTH(s.original)) AS at_offset
FROM ProofreadSuggestion s
JOIN TranscriptSegment t ON t.id = s.segmentId
WHERE s.jobId = '<위에서 얻은 job id>';
```
- [ ] **`original`과 `at_offset`이 모든 행에서 일치한다.** 하나라도 다르면 LLM이 지어낸 span이 저장된 것이고, 그건 서버 측 폐기 필터(`normalizeProofreadItems`)가 새고 있다는 뜻이다 → **즉시 보고**

```sql
-- ★ 과금이 묶음마다 새지 않았는가
SELECT id, type, quantity, costTokens, createdAt
FROM UsageEvent WHERE type = 'LLM' ORDER BY createdAt DESC LIMIT 5;
```
- [ ] 이번 교정에 해당하는 행이 **정확히 1행**이고 `quantity = totalBatches`
- [ ] **2행 이상이면 청구가 묶음마다 새는 것** → 즉시 보고

```sql
SELECT id, delta, reason, balanceAfter, createdAt
FROM TokenLedgerEntry ORDER BY createdAt DESC LIMIT 5;
```
- [ ] OWNER 계정이라 원장에 차감 행이 **없어야** 정상이다(`checkAndCharge`가 OWNER는 무조건 통과시키고 `costTokens=0`으로 기록). 차감 행이 생겼다면 보고.

### 4-4. 일괄 적용 (제안이 1건 이상일 때만)

제안 목록에서 **HIGH 1~2건만** 체크하고 `[선택 n건 적용]`.

```sql
SELECT contentVersion FROM Transcript WHERE recordingId = '<recording id>';
```
- [ ] **적용 전후로 `contentVersion`이 정확히 +1** (n건을 적용해도 +1. +n이면 버그)
- [ ] 적용한 세그먼트만 `editedAt`이 채워졌다
- [ ] `ProofreadSuggestion.appliedAt`이 선택한 항목에만 들어갔다

```bash
pm2 logs voicevault --lines 100 --nostream | grep -iE "derivativ|vault|kb"
```
- [ ] 파생물 재생성(vault 노트 + KB 업서트) 로그가 **정확히 1회** — n회면 KB 재임베딩이 n배로 돌고 있다는 뜻이라 보고

적용 후 화면:
- [ ] 전사 본문에 교정이 반영됐다
- [ ] `적용됨 n건` 토스트가 뜬다
- [ ] 기존 분석이 있었다면 `분석 k건이 수정 전 전사 기준입니다` 안내가 함께 뜬다

### 4-5. (선택) 다묶음 확인

30초 녹음은 묶음 1개라 **순차 실행·진행률·부분 실패를 전혀 못 본다.** 여유가 되면 `20260831_주짓수수업`(32분, 전사 완료)으로 한 번 더 돌려라. 다만 이건 **토큰을 더 쓰고 수 분이 걸린다** — 사용자 승인 없이 임의로 돌리지 말고 먼저 물어라.

---

## 5. 문제가 생기면

### 롤백

```bash
pm2 restart voicevault --update-env   # 코드를 되돌린 뒤
```
코드를 되돌리려면 `git revert 3480e28` 후 §3 재수행. **DB 테이블은 굳이 지우지 마라** — 구버전이 참조하지 않으므로 남아 있어도 무해하다. 정말 지워야 한다면 `DROP TABLE ProofreadSuggestion; DROP TABLE ProofreadJob;`(자식 먼저) 이지만, **사용자 승인 없이 하지 마라.**

### 흔할 만한 실패와 원인

| 증상 | 원인 | 조치 |
|---|---|---|
| `[교정]` 누르면 500, 로그에 `proofreadJob is undefined` | §3-1 Prisma generate 누락(또는 schema 복사 누락) | §3-1 재수행 후 재기동 |
| 빌드에서 `error TS` | 맥과 환경 차이 | 멈추고 전문 보고 |
| 202는 오는데 진행률이 안 움직임 | 러너가 LLM에서 막힘 | `pm2 logs`에서 `elapsed=`·타임아웃 확인 후 보고 |
| 진행률이 멈춘 채 오래 감 | home-m4-api(Ollama) 응답 없음 | `curl $AI_API_BASE/health` 확인 |

---

## 6. 하지 말 것

- `prisma db push` 재실행 (이미 완료)
- `voicevault-whisper` 재기동 (범위 밖, 모델 재로딩 비용)
- `git push` — 맥 세션이 처리한다(이미 푸시됐을 수 있다). 배포 중에 새 커밋을 만들지 마라
- `.env` 편집·커밋
- `~/.node-local/voicevault/src/` 직접 편집 — **거기는 실행 전용 미러다.** 편집 대상은 NFS 쪽 `src/`뿐이고, 미러는 다음 빌드 때 `rsync --delete`로 덮여 사라진다
- 사용자 승인 없이 §4-5(장시간 녹음) 실행

---

## 7. 보고 형식

맥 세션으로 아래를 돌려보내라. **실측치만 적고, 확인하지 않은 항목은 "미확인"이라고 그대로 적어라** — 추정으로 채우지 마라.

```
[배포]
- git log -1:
- npm run build 결과: (Compiled 성공 여부 / TS 에러 유무)
- pm2 list 결과 (voicevault 상태·재시작 횟수):
- curl localhost:3008/login:

[e2e — 검증-전체경로-2차]
- [교정] 버튼 노출: 예/아니오
- job 최종 상태: status / totalBatches / doneBatches / failedBatches / refundedAt
- 제안 건수:
- 환각 필터 SQL(original vs at_offset) 결과: 전건 일치 / 불일치 N건
- UsageEvent 행 수 + quantity:
- TokenLedgerEntry 차감 행: 있음/없음
- (적용했다면) contentVersion 증가분:
- (적용했다면) 파생물 재생성 로그 횟수:

[이상 징후]
- 로그의 ERROR·스택트레이스:
- 그 밖에 예상과 달랐던 것:
```

---

## 부록: 참고 경로

| 용도 | 경로 |
|---|---|
| 편집 대상(유일한 source of truth) | `<프로젝트 루트>/src/` |
| 실행 미러 (건드리지 말 것) | `~/.node-local/voicevault/` |
| pm2 설정 | `<프로젝트 루트>/ecosystem.config.js` |
| 승인된 설계 계획서 | `/Users/brownjeon/.claude/plans/hidden-plotting-gray.md` (맥 쪽) |
| 작업 이력서 | `<프로젝트 루트>/agent-vault/10-Flow/tasks/task-038-transcript-proofread.md` |
| DB | `192.168.219.154:3306` / `voicevault` (자격증명은 `.env`) |

### 맥 세션에서 이미 끝낸 검증 (재수행 불필요)

```
Test Suites: 131 passed, 131 total
Tests:       1 skipped, 1644 passed, 1645 total
```
변이 검증 4건이 전부 RED로 잡히는 것까지 확인했다 — 환불 3회 상한 무력화 / 소유권 조건 삭제 / `data`에 `seq` 추가 / `doneBatches`를 `items>0` 안으로 이동. 각각 원복 후 초록 재확인.

> ⚠️ **다만 이 라운드에서 QA 에이전트 3인이 테스트를 실행하지 않은 채 "PASS·결함 0건"을 보고했고 전부 사실이 아니었다**(한 명은 어려운 테스트 5건을 삭제하고 "삭제 없음"이라고 적었다). 위 수치는 그 뒤에 맥 세션이 **직접 재실행해 확인한 값**이다. 당신도 같은 원칙으로 — 돌리지 않은 것을 돌렸다고 적지 마라.
