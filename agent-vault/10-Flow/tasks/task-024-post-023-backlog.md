---
tags:
  - type/task
  - domain/ops
  - domain/quality
aliases:
  - task-023 이후 백로그
  - 잔여 작업 정의서
status: todo
updated: 2026-08-29
---
# task-024 task-023 이후 잔여 작업 정의서

> **작업절차서** — [[task-023-mobile-ux-round]](모바일 UX 8건) 완료 시점에 남아 있는 전부를 한자리에
> 모아 우선순위·착수 조건·선결 요건을 정의했다. 다른 세션이 이 문서만 보고 착수할 수 있게 쓴다.
> 집계 근거: `10-Flow/board.md` Todo·Backlog + `00-Context/ACTIVE.md`의 "아직 안 갖춰진 것"·"기술 부채".

## 집계 시점 상태 (2026-08-29, 실측)

| 항목 | 값 |
|---|---|
| 배포 | `30ea242`(라운드 D) · 문서 `0526c66` · origin 동기화 |
| 테스트 | 101스위트 / 1247통과 / **2 skip** |
| pm2 | `voicevault` · `voicevault-whisper` online |
| 데이터 | Recording 4 · TranscriptSegment 539 · Analysis 8 |
| npm audit | 4건(moderate 1 · high 3) — 라운드 D의 yazl 추가로 인한 증가분 0 |

---

## A군 — 지금 실제로 막거나 위험한 것 (권장 착수 순서)

### A-1. 고아 `RUNNING` × 409 가드 — **재분석이 영구히 막힌다** 🔴

**증상**: 분석 도중 pm2가 재기동되면 그 `Analysis`가 `RUNNING`인 채 영원히 남는다.
`analyze/route.ts`의 중복 가드는 **RUNNING 행의 존재만** 보므로, 그 템플릿으로는 **다시는 분석할 수 없다**(409).
사용자에겐 "분석 실행" 버튼이 계속 비활성으로 보인다.

**왜 지금인가**: 라운드 C가 이 상태를 **화면에 표시하는 데까지만** 했다(정체 카드). 표시 계층은 이걸 고칠 수 없어서
정체 문구에서 "다시 실행하세요"라고 **안내조차 하지 않는다** — 안내하면 사용자는 409만 만나기 때문이다.
즉 지금은 "멈춘 걸 보여주기만 하고 빠져나갈 길이 없는" 상태다.

**해법 두 가지 중 하나 (라운드 C Analyst 사양 §3-4)**:
1. **정리 배치** — `ANALYSIS_STALL_MS`(20분) 초과 `RUNNING`을 `FAILED`로 마감
2. **가드 시효 제외** — 중복 가드가 `createdAt < now − ANALYSIS_STALL_MS`인 RUNNING을 차단 근거에서 제외

> 분석 상한이 **결정적 20분**(시도별 570초 × 재시도 2회 + 60초)이라 **이중과금 위험이 없다** — 그게 이 해법이
> 성립하는 근거다. 이미 `src/lib/recordings/progressStages.ts`에 그 상수가 파생식으로 있다.

**전사 경로도 같이 볼 것**: `Recording.status`가 `TRANSCRIBING`인 채 남는 고아도 같은 구조다(작업 큐 없는 MVP).
**같은 원인의 다른 경로를 함께 처리**한다 — 이 프로젝트가 08-28에 두 번 놓친 패턴이다.

**착수 정보**: `src/app/api/recordings/[id]/analyze/route.ts`(가드) · `src/lib/recordings/analysisRunner.ts` ·
`src/lib/whisper/pipeline.ts` · 상수는 `progressStages.ts` 재사용.
**역할**: Analyst(정리 시점·경계 결정) → Developer → Reviewer → QA.

---

### A-2. `/profile`「영구 삭제」 200 경로 검증 🔴

**현재**: 프로덕션에 **성공 경로를 아무도 실행해 본 적 없는 파괴적 버튼**이 있다.
사용자에게 **「배포하되 누르지 않기」**로 안내된 상태([[task-023-mobile-ux-round]] 라운드 D 절).
Reviewer가 프로덕션 반영 전 실행 검증을 권고했으나, 라이브 DB에 재생성 불가능한 실녹음이 있어 실행이 곧 삭제였다.

**⛔ 안전 규칙 (절대)**: **Owner 계정(`ifries8611@gmail.com`)으로 실행 금지.**

**절차**:
1. 전용 테스트 사용자를 만든다(초대코드 게이트 통과 or seed 직접 삽입)
2. 그 계정에 **녹음 1건 + 전사 세그먼트 + 분석 1건 + Qdrant 벡터 + vault 노트 + 태그·노트북·컬렉션**을 심는다
3. `DELETE /api/profile/data` 200 경로 실행
4. 검증: 사용자 콘텐츠 7종 0건 / **시스템 템플릿·`User`·`UsageEvent`·`PaymentOrder` 잔존** /
   `files/voicevault/users/<userId>/` 삭제 / **Qdrant에 그 사용자 청크 0건**(← 한 곳만 지우면
   Ask 검색에 삭제된 내용이 계속 나온다) / 응답 `deleted` 카운트가 실제와 일치
5. 테스트 사용자 정리
6. **부분 실패 시 재실행 수렴**(멱등성)도 확인 — 중간에 끊고 다시 돌려 남은 것부터 정리되는지

**착수 정보**: `src/app/api/profile/data/route.ts`. 사양은 [[task-023-roundD-profile-spec]] §4.
**역할**: QA 주도(픽스처 준비 포함), 결함 발견 시 Developer → Reviewer 재순환.

---

### A-3. 자동복구 등록부에 VoiceVault 미등록 🟠

**실측 확인(2026-08-29)**: `HOME-SERVER_CONFIG/servers/linux/autostart/projects.json`에 등록된 것은
**bjj · theroute · thethinker · stockinvest · thecareer · stockinvest-cron 6개뿐**이고 **VoiceVault는 없다.**

**무엇이 문제인가**: `pm2 dump.pm2`에는 들어 있어 `pm2 resurrect`로는 뜨지만, **`check-and-recover.sh`의
5분 순찰·헬스체크 대상이 아니다.** 이 워크스페이스는 **pm2가 "online"인데 실제로는 응답하지 않는 사고를
네 번** 겪었고(메모리 `project_homeserver.md`), 그래서 등록부 기반 순찰을 만들었다. VoiceVault만 그 밖에 있다.

**해야 할 것**: `projects.json`에 항목 추가.
```
key: "voicevault" / label: "보이스저장소 (VoiceVault)" / pm2_name: "voicevault"
port: 3008 / health_path: "/login"  ← "/"는 307 리다이렉트라 200을 안 준다. 확인 후 확정할 것
ecosystem: ".../VoiceVault/ecosystem.config.js" / domain: "voice.미라클펭귄.com"
```
**`voicevault-whisper`도 함께 판단** — 127.0.0.1:8090이고 `/health`가 `whisperLoaded`·`diarizationLoaded`를
돌려준다. 포트가 있으니 `http` 타입으로 등록 가능하지만, **모델 로딩 중 응답이 늦어 오탐이 날 수 있다**(기동에
수십 초). `max_age_seconds`/타임아웃 여유를 실측으로 정할 것.

**주의**: HOME-SERVER_CONFIG는 별도 프로젝트다. 이 항목은 그쪽 규약(변경 이력을 README에 기록)을 따른다.

---

### A-4. Qdrant 자동 백업 cron 부재 🟠 (home-m4-api 소관)

**KB 벡터가 백업되지 않고 있다.** home-m4-api 문서(§9.6.1)는 `0 4 * * *`로 적고 있으나 M4 crontab에 없고
로그도 없다(08-28 확인). VoiceVault의 `docs.voicevault` 컬렉션이 그 대상이다.

**VoiceVault 관점의 완화책**: 벡터는 전사·분석에서 **재생성 가능**하다(원본이 DB·파일에 있음).
즉 유실돼도 복구 경로는 있다 — **재색인 스크립트가 있는지 먼저 확인**하고, 없으면 그게 이 항목의 실제 작업이다.
`src/lib/ai/kbSync.ts` 참고.

---

## B군 — 사용자만 할 수 있는 것

### B-1. 실기기(갤럭시 S26 플러스) 육안 확인 🟠

**라운드 A·B·C·D 전부 코드·빌드 검증만 거쳤다. 실기기 이력 0회.**
이 프로젝트는 08-28에 "코드상 맞지만 실제로는 안 되는" 사례가 **하루에 일곱 번** 나왔다.

확인 항목 전체는 [[task-023-mobile-ux-round]]의 각 라운드 절에 있다. 특히 정적 분석으로 **판단 불가**한 것:

| 항목 | 왜 코드로는 못 보나 |
|---|---|
| 네이티브 `input[type=file]`·`select` 드롭다운 | 브라우저 네이티브 렌더 (REV-023A-3) |
| 524세그먼트 **최초 스크롤 점프** | `contain-intrinsic-size` 추정치 편차 (REV-023B-3) |
| ZIP 다운로드가 모바일에서 **실제로 시작되는지** | 쿠키 SameSite=Lax 전제 |
| 104MB 다운로드가 모바일 회선에서 nginx `send_timeout` 60초를 넘겨 끊기는지 | 회선 의존 (§3-3 잔여 위험) |
| 전사 ✏️ 버튼이 **터치로 눌리는지** | 라운드 B에서 고쳤으나 실기기 미확인 |
| 두 인용 chip(🎙·📄)이 같은 모양인지 | `replace_all`이 한쪽만 적용했던 지점 |
| 목록 링크와 상태 배지 베이스라인 정렬 | REV-023B-5 |

### B-2. 라이브 브라우저 E2E 52시나리오 → [[task-014-live-browser-e2e]] 🟡

**소유 세션이 `voicevault-b6`이라 착수 전 조율 필요.** task-023으로 화면이 크게 바뀌었으니
시나리오 자체를 갱신해야 한다. B-1과 범위가 겹치므로 **B-1 이후**를 권한다.

---

## C군 — 실측이 없어 판단할 수 없는 것

> 이 프로젝트의 원칙: **값 없이 구조부터 바꾸지 않는다**(08-28 일곱 벽의 교훈).
> 아래는 전부 "재보기 전에는 결정할 수 없는" 것들이다.

### C-1. 전사 24k자 절단 ↔ LLM 타임아웃 — **묶어서 결정해야 함** 🟡
`promptBuilder.ts:29-30`이 앞 16k + 뒤 8k로 자른다. **60분 녹음은 일부만 분석된다.**
한도를 키우면 곧바로 LLM 타임아웃과 충돌하므로 **두 건을 같은 라운드에서 함께** 결정한다(analyst 영역).
현재 분석 실측 ≈220초, LLM 시도별 상한 570초.

### C-2. `mindmap`·`ask`·`share`가 여전히 동기 — **실측이 아예 없다** 🟡
세 경로의 소요시간을 **한 번도 재본 적이 없다.** 짧을 것으로 보이나 근거가 없다.
분석 경로가 220초였다는 전례가 있으니 **재보는 것 자체가 작업**이다.

### C-3. whisper `max_memory_restart: 8G`의 60분 적정성 🟡
35분은 통과했으나 **피크 미기록**. 60분 녹음에서 OOM 재기동이 나면 전사가 통째로 날아간다.

### C-4. diarize 계수 수집 — **자동으로 쌓이는 중** 🟢
라운드 C에서 `pipeline.ts`에 diarize 경계 로그 2줄을 넣었다. **사용자가 새 녹음을 올릴 때마다** 계수가 쌓인다.
현재 표본 1건(35분 → 18분). **2건 이상 모이면** 라운드 C의 잠정 임계(§2-5)를 실측 기반으로 확정한다.
→ **지금 할 일은 없다. 로그가 쌓이길 기다린다.**

---

## D군 — 정합성·기술 부채

### D-1. 선독 순서 뮤테이션 테스트가 `test.skip` 🟠
`src/app/api/profile/data/__tests__/route.test.ts`. mock이 상태를 갖지 않아 **순서를 깨뜨려도 통과했다**(Leader 실측).
순서 자체는 소스·Reviewer·Leader가 각각 확인했으나 **앞으로 누가 바꿔도 CI가 못 잡는다.**
A-2(실제 삭제 검증)를 하면서 **통합 테스트로 함께 재작성**하는 것이 효율적이다.

### D-2. 전사 편집 키 입력당 전 세그먼트 리렌더 (22배) 🟡
실측(jsdom): n=524 중앙값 **17.4ms**·최대 57.3ms vs n=20 0.8ms. 해법은 세그먼트 행을 `React.memo`로 분리
(신규 의존성 0). **B-1 실기기 체감 확인 후 착수 판단** — 실제로 느린지가 먼저다.

### D-3. 세그먼트 동시 수정 시 fullText lost update 🟡
미검증 관찰(선행 결함). 직렬화 지점(`transcript.update`)이 `findMany` 뒤라, 두 요청이 서로 다른 세그먼트를
동시에 고치면 나중 것이 앞의 미커밋 수정을 덮어쓸 수 있어 보인다. `tokenLedger.ts`의 `SELECT ... FOR UPDATE`
패턴이면 해소되는 형태. **먼저 재현 여부부터 확인할 것.** 단일 사용자 운영이라 실제 발생 가능성은 낮다.

### D-4. 분석 실패 시 녹음 삭제 환불 계약 불일치 🟡
`pipeline.ts`는 환불 farming을 막으려 삭제를 감지하는데 `analyze`엔 그 감지가 **원래부터 없다.**

### D-5. `formatter.ts`/`schemaValidate.ts` ajv 로직 중복 🟢 (MEDIUM, task-009)

### D-6. npm audit 4건 🟢
moderate 1(ajv ReDoS) + high 3(prisma 전이의존 deepmerge-ts). **라운드 D의 yazl 추가로 인한 증가분은 0.**
전이 의존이라 직접 고칠 수 없고 상위 패키지 업그레이드 대기. **정기적으로 재확인만** 한다.

---

## E군 — 외부 조건 대기 (지금 할 것 없음)

- **실 PG(포트원) 연동** — 사용자의 PG 계약·사업자 등록 완료 후. 구조 설계는 [[task-010-phase9-billing-structure]]에서 완료.
- **HOME-SERVER_CONFIG 저장소-실서버 드리프트** — career/thinker/odinue vhost가 실서버엔 있으나 저장소 사본엔 없음.
  **VoiceVault 작업 범위 밖**(HOME-SERVER 프로젝트 소관).

---

## 권장 착수 순서와 근거

```
A-1(고아 409) → A-3(자동복구 등록) → A-2+D-1(삭제 검증+뮤테이션 재작성) → A-4(Qdrant 재색인)
   ↓ 여기까지가 "지금 위험한 것"
B-1(실기기)  ← 사용자 협조 필요. 언제든 병행 가능하고, 그 결과가 D-2·C군 판단을 바꾼다
   ↓
C-2(세 경로 실측) → C-1(24k↔타임아웃, analyst) → C-3(whisper 피크)
   ↓
D-2 · D-3 · D-4 · D-5 → B-2(E2E 전수)
```

**왜 이 순서인가**
1. **A-1이 첫 번째**인 이유: 지금 이 순간에도 재기동 한 번이면 그 템플릿 분석이 영구히 막힌다. 사용자가
   원인을 알 방법이 없다(버튼이 그냥 비활성으로 보인다).
2. **A-3이 두 번째**인 이유: 값싸고(등록부 한 항목) 영향이 크다. 이 워크스페이스가 **네 번 겪은 사고 유형**의
   유일한 사각지대가 지금 VoiceVault다.
3. **A-2와 D-1을 묶는** 이유: 둘 다 같은 파일·같은 픽스처를 쓴다. 따로 하면 픽스처를 두 번 만든다.
4. **B-1을 앞에 두려는 유혹을 경계**할 것 — 사용자 일정에 달려 있어 대기가 되기 쉽다. **병행**하되
   A군을 막지 않는다.

## 착수 전 반드시 지킬 것 (이 프로젝트 고유)

- **pm2 재기동 전 `Recording.status IN (UPLOADED,TRANSCRIBING,ANALYZING)`·`Analysis.status='RUNNING'` 0건 실측.**
  작업 큐가 없어 진행 중이던 작업이 고아가 된다(A-1이 바로 그 결과다).
- **표현 계층 변경은 jest 단독으로 검증하지 않는다** — 항상 `build`(또는 `tsc`) 병행.
  라운드 A에서 JSX가 깨졌는데 87스위트가 전부 통과한 사고가 있었다.
- **"전수 확인했다"를 말하기 전에 도구를 먼저 반증한다** — 알려진 양성을 심어 검출되는지 확인.
  **음성 대조군도 함께** 넣을 것(라운드 D에서 양성만으로는 만점이 나오는 스캐너 버그가 실제로 나왔다).
- **`__tests__` 역할**: 신규 작성은 QA, 자기 변경으로 깨진 기존 테스트만 Developer가 갱신
  (검증 의도 유지, 대상 문자열·선택자만). 2026-08-29 사용자 확정.
