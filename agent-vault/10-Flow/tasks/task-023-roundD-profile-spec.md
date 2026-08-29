---
tags:
  - type/spec
  - domain/ui
  - domain/billing
aliases:
  - 라운드 D 프로필 사양
  - 프로필·결제·데이터주권 설계
status: done
updated: 2026-08-29
---
# task-023 라운드 D — 계정 프로필·결제 표기·데이터 내보내기/삭제 설계 사양

> Analyst(Fable) 산출물. 상위 작업: [[task-023-mobile-ux-round]] 항목 1.
> 결제 기반: [[task-010-phase9-billing-structure]] · 비동기 패턴 참조: [[task-022-async-analysis]]
> **Developer는 이 문서만으로 구현 가능해야 한다. 문구는 §7에 확정돼 있으니 창작하지 말 것.**

## §0. 범위 확정 — 무엇을 만들고, 무엇을 만들지 않는가

사용자 확정(2026-08-29): **「서버 저장 유지 + 내보내기 제공」**. 따라서:

| 만든다 | 만들지 않는다 |
|---|---|
| `/profile` 화면(계정·프로필 수정·요금/사용량·결제내역·데이터 패널) | 보관 위치 선택 토글 (단말 저장 아키텍처 소멸) |
| 내 데이터 ZIP 내보내기 (동기 스트리밍) | 실 PG(포트원) 연동 — 사용자 PG 계약 대기 |
| 내 데이터 전체 삭제 (콘텐츠만, 계정·결제기록 보존) | 회원 탈퇴(User 행 삭제) — 요구에 없음 |
| 표시 이름 수정 (기존 `User.name` 컬럼) | **스키마 변경 — 0건** (아래 §1-3 근거) |

## §1. 프로필 화면 정보 구조

### §1-1. 라우트와 진입점

- 페이지: `src/app/(main)/profile/page.tsx` — **서버 컴포넌트**가 prisma 직접 조회(다른 목록 페이지와 동일 관례). 별도 조회 API 불필요.
- 진입점(MainNav): 데스크톱 우측의 이메일 `<span>`(MainNav.client.tsx:196)과 드로어 하단의 이메일 `<span>`(:259)을 **`/profile`로 가는 `<Link>`로 교체**한다. `TOUCH_TARGET` 적용, `aria-label="내 프로필"`, `min-w-0 truncate` 유지. `NAV_LINKS`에 10번째 항목을 추가하지 않는다(드로어·데스크톱 모두 이메일=프로필 입구, 메뉴 밀도 유지).
- BackLink: 불필요 — 상단 네비가 상주하는 최상위 화면이라 "막다른 화면" 계약 대상이 아니다.

### §1-2. 화면 구성(412px 1열, 섹션 카드 순서)

```
① 계정        — Google 아바타(User.image, 있으면) + 이름 + 이메일 + "Google 계정으로 로그인됨" + [로그아웃]
② 프로필      — 표시 이름 수정 폼 (input + [저장])
③ 요금제·사용량 — OWNER: 면제 배지 / MEMBER: 플랜·구독 상태·VVT 잔액. 공통: 최근 30일 사용량
④ 결제 내역    — PaymentOrder 목록 (0건이면 §7 빈 상태 문구)
⑤ 내 데이터    — 보관 위치 안내 + 보유 데이터 요약 + [내려받기] + 위험 구역 [전체 삭제]
```

- 아바타: `User.image`(Google URL)는 `next/image` 대신 **일반 `<img>`** 사용 — `next.config` remotePatterns 변경을 피한다(설정 변경 최소화). `referrerPolicy="no-referrer"` 지정, onError 시 이니셜 원형 폴백. `auth()`는 image를 select하지 않으므로(auth.ts:36) 페이지에서 prisma로 직접 읽는다 — **auth.ts는 건드리지 않는다.**
- OWNER/MEMBER 차이: ③의 내용만 다르다(§2 표). ①②④⑤는 동일. 데이터가 자기 것으로 스코프되는 근거는 §5.

### §1-3. "수정 가능한 프로필정보"의 확정 — `name` 하나, 스키마 변경 0

`User` 스키마 실사 결과(schema.prisma:15-52) 사용자가 고칠 수 있는 후보는 `name`뿐이다.
- `email`·`oauthId` = 신원(수정 불가), `image` = Google 아바타(업로드 인프라 없음 — 만들지 않는다), `role`·`plan` = 권한/과금(사용자 수정 대상 아님).
- 전화번호·자기소개 등 신규 필드는 **현재 소비처가 없다** — 소비처 없는 컬럼을 라이브 DB에 추가하는 것은 순비용(마이그레이션+롤백 부담)이라 기각. 결제 실연동 라운드에서 청구 정보가 필요해지면 그때 함께 설계한다.
- 따라서 **마이그레이션 없음 = 롤백 계획 불필요.** 이번 라운드의 유일한 DB 접근 변화는 읽기 쿼리 추가와 `User.name` UPDATE 하나다.
- `name` 검증(서버): trim 후 1~80자, 제어문자(`\p{Cc}`) 포함 시 400. (컬럼은 VARCHAR(191)라 여유. 80은 화면 표시 한계 기준.)
- 파급 확인: `session.user.name`의 UI 소비처는 현재 없음(MainNav는 email만 사용). vault 노트는 화자명만 쓴다. Developer는 구현 시 `user.name` 소비처 grep으로 재확인할 것.

## §2. 결제·토큰 표기 — 0건 데이터를 어떻게 다루는가

### §2-1. 실데이터 원천 (코드 실사 결과)

| 표기 항목 | 원천 | 상태(2026-08-29) |
|---|---|---|
| VVT 잔액 | `tokenLedger.getTokenBalance(userId)` — 읽기 전용 | `TokenLedgerEntry` **0건**(Leader 실사) → 0 VVT |
| 구독 상태 | `Subscription` 행 + 상태 판정 | **0건**(Leader 실사) → 미가입 |
| 결제 내역 | `PaymentOrder` (userId, createdAt desc) | 0건 → 빈 상태 |
| 사용량 | `UsageEvent` groupBy(type) — **실제로 쌓이고 있는 유일한 값** (OWNER도 costTokens=0으로 기록됨, usageMeter.ts:97-101) | 건수 미실측(코드상 업로드·분석마다 생성) |
| 쿼터 | `PLAN_QUOTAS`(SUB_BASIC 600 / SUB_PRO 1500 VVT) — **실제 집행값**(usageMeter가 이 표로 402 판정) | 구독 0건이라 당분간 비노출 |

**원칙: 존재하지 않는 값을 그럴듯하게 보여주지 않는다**(task-009 교훈). 가격표·요금제 소개를 만들지 않는다 — `portone.ts`에 확정 가격 상수가 없고(amountKrw는 호출 인자) task-010이 "실 가격 확정은 사용자 몫"이라 명시했다. 화면에 넣는 숫자는 위 표의 5개 원천에서 나온 것만이다.

### §2-2. OWNER / MEMBER 분기

| 섹션 | OWNER (현재 유일 사용자) | MEMBER |
|---|---|---|
| ③ 요금제 | 배지 「OWNER — 과금 면제」+ §7 문구. 잔액·쿼터 비노출(과금 경로 밖이라 표기가 오히려 거짓) | `plan=null·TOKEN`: 「충전형」+ VVT 잔액 / `plan=SUBSCRIPTION`: 구독 상태·planCode·주기 사용량/쿼터 |
| ③ 사용량 | 최근 30일: 전사 분·분석 횟수·Ask 횟수 (UsageEvent 실집계) | 동일 |
| ④ 결제 내역 | 빈 상태 문구 + OWNER용 보조 문구(§7) | PaymentOrder 목록 or 빈 상태 |

### §2-3. 구독 상태 표시는 **읽기 전용 판정**이어야 한다 (설계 결정)

`subscription.resolveEffectiveState`는 lazy 전이 시 **DB를 쓴다**. 그 파일 상단 계약이 "전이는 웹훅 처리기 + usageMeter 두 곳에서만"이라 못박고 있으므로, 프로필 **조회**가 세 번째 전이 지점이 되면 안 된다(GET이 상태를 바꾸는 것 자체도 나쁘다). 조치:

- `subscription.ts`에서 판정 로직을 순수 함수 `computeEffectiveState(sub, now): SubscriptionState`로 추출하고, 기존 `resolveEffectiveState`는 그 결과에 따라 쓰기만 수행하도록 리팩터(동작 불변 — 기존 테스트가 그대로 통과해야 함). 프로필 페이지는 순수 함수만 호출한다.
- 상태→문구 매핑(우선순위 순): effective `ACTIVE` && `cancelAtPeriodEnd` → 「해지 예약됨」 / `ACTIVE` → 「이용 중」 / `PAST_DUE` → 「결제 지연 — 유예 기간」 / `CANCELED` → 「해지됨」 / `NONE`·행 없음 → 「미가입」.

### §2-4. 402 안내 URL 정합 (이 라운드가 잡아야 할 기존 불일치)

`usageMeter.ts:72`의 `BILLING_URL = '/billing'`인데 `/billing` 페이지는 **존재하지 않는다** — MEMBER가 402를 받으면 죽은 URL로 안내된다. 이 라운드에서 결제 표기의 실체가 `/profile`이 되므로 **`BILLING_URL`을 `'/profile'`로 변경**한다(1줄). 기존 테스트가 `/billing` 문자열을 단언하면 Developer가 갱신한다(확정 규칙: 의도 유지, 대상 문자열만 변경).

## §3. 데이터 내보내기 — 동기 스트리밍 ZIP

### §3-1. 포함 항목과 실측 크기

| 항목 | 형식 | 실측 근거 (2026-08-29) |
|---|---|---|
| 음성 원본 | 원본 그대로 (`original.m4a`/`.wav`) | 35분 m4a = **34,450,902B(32.9MiB)** ≈ 0.93MiB/분 · 사용자 데이터 루트 총 **100MiB**(du) |
| 전사 | `recording.json`(세그먼트 전체) + `transcript.md` | 524세그먼트/6,913자 → 직렬화 수백 KB 수준 (**직렬화 크기 실측 없음** — 테스트에서 확인) |
| 분석 결과 | `analysis-*.md` — **`analysisExport.buildAnalysisMarkdown` 그대로 재사용** | 기존 코드, 검증 완료(task-009) |
| vault 노트 | `vault/` 디렉터리 통째 복사 | **44KiB**(du 실측) |
| 메타 | `profile.json`(노트북·태그·컬렉션·사용자 템플릿·shareLogs) + `qa-threads.json` + `manifest.json` | 소량 |

서버측 생성 비용 실측: NFS 순차 읽기 **98.5MB/s**(33MB 파일 dd, 1회), 음성 4건 104MB 연속 읽기 **1.36초**(2차, 캐시 상태 비통제). → **서버측 병목 없음, 총 소요는 클라이언트 다운로드 대역폭이 지배**한다.

### §3-2. ZIP 구조

```
voicevault-export-YYYYMMDD-HHmm/          ← KST, kstDate.ts 재사용
├── manifest.json                          ← { exportVersion: 1, exportedAt, user: {email, name}, counts, includesAudio }
├── profile.json
├── qa-threads.json
├── recordings/<slugFile(title)>-<id>/     ← vault 노트 파일명과 동일 규칙(slug.ts)
│   ├── recording.json                     ← 메타+화자+세그먼트+태그+분석 resultJson+mindMap dataJson
│   ├── transcript.md                      ← 전사 있으면 (§9-1 빌더)
│   ├── analysis-<n>-<slugFile(templateName)>.md   ← DONE 분석마다
│   └── original.<ext>                     ← ?audio=1이고 파일 실존 시, 무압축(compress:false — m4a 재압축 무의미)
├── knowledge-sources/<slugFile(title)>-<id>.md
└── vault/…                                ← getVaultRoot(userId) 이하 일반 파일만(심볼릭 링크 제외)
```

### §3-3. 동기 스트리밍 결정 — 08-28 일곱 벽 대조

| 벽 | 해당? | 근거 |
|---|---|---|
| ① nginx `client_max_body_size` 1MB→512m | 아니오 | 요청 본문 제한. 이 라우트는 GET(본문 없음) — **응답** 크기와 무관 |
| ②⑤ undici `headersTimeout` 300초 | 아니오 | 서버발 외부 fetch가 0건(디스크·DB만 읽음) |
| ③④ Prisma 대화형 트랜잭션 5초 | 아니오(설계로 회피) | **`$transaction` 사용 금지** — 읽기 전용 `findMany` 순차 실행만 |
| ⑥⑦ LLM 예산 / Ollama read | 아니오 | LLM 호출 0건 |
| nginx `proxy_read_timeout` 600s (task-016에서 설정) | 설계로 회피 | 발동 조건은 **업스트림 무응답 600초**. 스트리밍이 연속이면 총 소요가 몇 분이어도 무관 — 최장 침묵 구간 = 파일 1개 읽기 = 실측 0.35초. **금지 구현: ZIP 전체를 메모리 Buffer로 만든 뒤 응답** — 침묵 구간+100MB 메모리 스파이크를 만드는 유일한 경로다 |
| nginx `send_timeout`(클라 방향, 기본 60s) | 잔여 위험(낮음) | 클라이언트 수신이 60초 이상 정지하면 끊김. 서버 부수효과 0(산출물이 저장되지 않음)이라 재시도로 복구 — §7 안내 문구에 반영 |

**비동기(task-022 fire-and-forget+폴링) 기각 근거**: 그 패턴은 "응답이 끝난 뒤에도 서버 작업이 계속돼야 할 때"의 해법이다. 다운로드는 **전송 자체가 산출물**이라 비동기화하면 ① 디스크 보관+만료 청소 ② 보관 파일의 별도 인증(토큰 URL = "URL만 알면 받아지는" 바로 그 문제를 새로 만든다) ③ RUNNING 고아 계열 확장(기지 부채)이 전부 새로 생긴다. 실측상 서버측 생성이 초 단위(104MB/1.36s)라 얻는 것이 없다.

### §3-4. 구현 계약

- 라우트: `GET /api/profile/export?audio=1` (audio 생략 시 음성 제외). `export const dynamic = 'force-dynamic'`, Node 런타임.
- ZIP 라이브러리: **`yazl`**(스트리밍, 의존성 `buffer-crc32` 하나) 신규 추가 — **의존성 추가는 Leader 승인 필요**(§12). 설치 시 `npm audit` 확인. `zip.outputStream`(Node Readable)을 `Readable.toWeb()`으로 감싸 `new Response(...)`로 반환.
- 응답 헤더: `Content-Type: application/zip` / `Content-Disposition`은 **`analysisExport.buildExportFilename` 재사용**(ascii 폴백+RFC5987) / `Cache-Control: no-store`. Content-Length 없음(청크 전송 — 브라우저 진행률이 불확정으로 보이는 것은 수용, §7 문구로 보완).
- 용량 가드: `?audio=1`일 때 원본 stat 합계가 **3.5GiB 초과 시 413** + §7 문구(음성 해제 유도). 근거: yazl의 ZIP64 지원이 불확실(단일 아카이브 4GiB 경계) — Developer가 설치 후 확인하고, 지원돼도 가드는 유지한다(현재 데이터 104MB로 여유 34배). 확인 결과를 코드 주석에 남길 것.
- 다운로드 트리거(클라): `<a href="/api/profile/export?audio=1" download>` 평범한 내비게이션 — 세션 쿠키(SameSite=Lax, jwt.ts:57)가 same-site GET에 실리므로 동작한다. fetch+Blob 금지(100MB를 JS 메모리에 올린다).
- 진행 중 표시: 내비게이션 방식이라 앱이 완료를 알 수 없다 — 버튼 비활성화나 스피너를 **만들지 않는다**(가짜 진행 표시가 된다). §7 안내 문구가 그 역할을 한다.
- 동시 내보내기 가드: 두지 않는다(단일 사용자 운영, 부수효과 0, 비용은 IO뿐). 비차단 관찰로만 기록.

## §4. 데이터 전체 삭제

### §4-1. 삭제/보존 범위 (근거 포함)

| 지운다 | 방법 | 보존한다 | 근거 |
|---|---|---|---|
| Recording 전부 | `deleteMany({where:{userId}})` — DB CASCADE가 Speaker/Transcript/Segment/Analysis/MindMap/RecordingTag/**ShareLink**를 지움(기존 DELETE 라우트가 라이브 DB로 검증한 사실) | `User` 행 | 로그인 유지(탈퇴 아님) |
| KnowledgeSource 전부 | 동일 (CASCADE: KnowledgeSourceTag) | `Subscription`·`TokenLedgerEntry`·`UsageEvent`·`PaymentOrder`·`BillingEvent` | 금전·감사 기록 — §7 문구에 "결제·사용량 기록은 보관됩니다" 명시 |
| 사용자 Template (`isSystem:false`) | 동일 — Analysis `Restrict`는 Recording 선삭제로 해소 | 시스템 템플릿(`userId:null`) | 공용 자산 |
| Tag·Notebook·SmartCollection·QaThread(+메시지 CASCADE) | 동일 | `ShareLog` | 발송 감사 로그(기존 DELETE 라우트와 동일 정책) |
| 파일: `users/<userId>/` 디렉터리 **통째**(녹음 원본+knowledge-vault — 실측상 이 둘이 전부) | `fs.rm(recursive)` — vault는 파생 뷰라 노트·MOC·`.base` 개별 정리 불필요 | `ExternalApiKey` | 데이터가 아니라 설정. 삭제 후 scope가 빈 대상을 가리켜도 무해(deny로 수렴). 비차단 관찰로 기록 |
| Qdrant 청크 | 기존 헬퍼 **그대로 재사용**: `deleteRecordingFromKb(id, segments)` / `deleteKnowledgeSourceFromKb(id, content)` — 멱등 | | |

**Qdrant 일관성의 핵심**: 청크 수 계산에 필요한 세그먼트·content를 **DB 삭제 전에 읽어둔다**(CASCADE 후에는 계산 불가 — REV-008 [HIGH]와 동일 근거, 기존 DELETE 라우트 계약 그대로). 이걸 놓치면 Ask 검색에 삭제된 내용이 계속 나온다.

### §4-2. 실행 계약

- 라우트: `DELETE /api/profile/data`, 본문 `{ "confirm": "전체삭제" }`. 서버가 문자열 정확 일치를 검증(불일치 400 `CONFIRM_MISMATCH`) — 클라이언트 입력 확인과 이중 방어.
- **`$transaction`으로 전체를 묶지 않는다**(5초 벽 ③④의 재발 경로 — 524세그먼트 CASCADE 등 예측 불가 소요). 순차 `deleteMany`로 진행하고, 중간 실패 시 500을 반환하되 **모든 단계가 멱등이라 재실행으로 수렴**한다(§7 실패 문구가 재시도를 안내). 파일·Qdrant 정리는 기존 DELETE 라우트와 동일하게 **DB 삭제 성공 후 fire-and-forget**(실패는 로그만 — 이미 사라진 DB를 되살리는 것이 더 나쁘다는 기존 계약 승계).
- 진행 중(TRANSCRIBING/ANALYZING) 녹음: **차단하지 않는다** — 기존 단건 DELETE의 3가지 근거(고아 정리 수단 확보 / 파이프라인이 삭제를 취소로 식별·자중단 / POSIX unlink 의미론)가 그대로 성립. RUNNING 건수가 있으면 확인 대화상자에 §7 추가 문구 노출.
- 삭제 도중 업로드 등 동시 쓰기: vault 파생 파일이 잔존할 수 있으나 파생 뷰라 무해, DB 쓰기는 FK 위반으로 자중단(파이프라인 기존 동작). 락 미도입 — 단일 사용자 운영에서 비용>이득.
- 응답: `200 { ok:true, deleted: { recordings, knowledgeSources, templates, tags, notebooks, collections, qaThreads } }` (각 deleteMany의 count). 완료 후 클라이언트는 `router.refresh()`.

## §5. 보안

- **인가**: 신규 3라우트 모두 `auth()` 세션 필수 + **모든 쿼리를 `session.user.id`로 스코프**(`where:{userId}` / `where:{id:userId}`). URL·본문에서 대상 사용자 id를 받지 않으므로 타인 데이터 접근 경로 자체가 없다. 파일 경로는 `assertSafePathSegment(userId)` 경유(dataPaths.ts 기존 규칙).
- **내보내기 산출물이 URL로 새지 않는 구조**: 파일을 디스크에 만들지 않고 응답 스트림으로만 생성 → 훔칠 at-rest 산출물이 없고, URL은 세션 쿠키 없이는 401이다. ShareLink류 토큰 발급 자체가 없다(`share/token.ts`의 randomBytes 규칙은 이 라우트와 무관 — 참고만).
- **CSRF**: export는 GET+부수효과 0이라 대상 아님. PATCH/DELETE는 SameSite=Lax 쿠키 + JSON 본문(단순 폼으로 위조 불가) + DELETE는 confirm 문자열까지 요구.
- **로그**: 삭제·내보내기 로그에 이메일 전문 금지 — `maskEmail`(oauth/users.ts) 재사용. 내보내기 파일 내부(profile.json)에는 본인 데이터이므로 전문 포함이 맞다.
- 402 응답(`billingUrl`)은 §2-4로 `/profile`을 가리키게 된다 — 정보 노출 없음.

## §6. API 계약 요약

| 메서드·경로 | 요청 | 성공 | 실패 |
|---|---|---|---|
| `PATCH /api/profile` | `{ name: string }` | `200 { ok, name }` | 400(빈값/80자 초과/제어문자, §7 문구) · 401 |
| `GET /api/profile/export?audio=1` | — | `200 application/zip` 스트림, 파일명 `voicevault-export-YYYYMMDD-HHmm.zip` | 401 · 413 `{ error:'EXPORT_TOO_LARGE' }` |
| `DELETE /api/profile/data` | `{ confirm:'전체삭제' }` | `200 { ok, deleted:{…counts} }` | 400 `CONFIRM_MISMATCH` · 401 · 500(부분 실패 — 재시도 멱등) |

## §7. 확정 한국어 문구 (Developer 창작 금지)

**① 계정**: 섹션명 「계정」 / 부제 「Google 계정으로 로그인됨」 / 버튼 「로그아웃」·「로그아웃 중…」(기존 유지)

**② 프로필**: 섹션명 「프로필」 / 라벨 「표시 이름」 / placeholder 「이름을 입력하세요」 / 버튼 「저장」·「저장 중…」 / 성공 「저장되었습니다.」 / 오류: 빈값 「이름을 입력해주세요.」 · 초과 「이름은 80자 이하여야 합니다.」 · 서버 「저장에 실패했습니다. 잠시 후 다시 시도해주세요.」

**③ 요금제·사용량**: 섹션명 「요금제·사용량」
- OWNER 배지 「OWNER — 과금 면제」 + 「소유자 계정은 사용량 제한 없이 모든 기능을 사용할 수 있습니다.」
- MEMBER 충전형: 「충전형(선불 토큰)」 + 「보유 토큰: {n} VVT」
- MEMBER 구독형: 「정기권: {planCode}」 + 상태 「이용 중 | 해지 예약됨 | 결제 지연 — 유예 기간 | 해지됨 | 미가입」 + 쿼터 있으면 「이번 주기 사용량: {used} / {quota} VVT」
- 공통 사용량: 「최근 30일 사용량」 + 「전사 {n}분 · AI 분석 {n}회 · Ask {n}회」

**④ 결제 내역**: 섹션명 「결제 내역」 / 빈 상태 「아직 결제 이력이 없습니다.」 + 「결제 수단 연동이 완료되면 이곳에서 정기권 결제와 토큰 충전 내역을 확인할 수 있습니다.」 / OWNER 보조 「소유자 계정은 과금이 면제되어 결제 없이 모든 기능을 사용할 수 있습니다.」
- 목록 매핑: kind `TOKEN_PACK`→「토큰 충전」·`SUB_INIT`→「정기권 결제」·`SUB_RENEWAL`→「정기권 갱신」 / status `CREATED`→「대기」·`PAID`→「완료」·`FAILED`→「실패」·`CANCELLED`→「취소」 / 금액 「{amountKrw.toLocaleString()}원」

**⑤ 내 데이터**: 섹션명 「내 데이터」
- 안내: 「내 데이터는 모두 서버에 보관됩니다.」 + 목록 「음성 원본 — 서버 파일 저장소 / 전사·분석·메타데이터 — 데이터베이스 / 지식 노트 — Obsidian 저장소 / 검색 색인 — 벡터 데이터베이스」 + 「아래에서 언제든지 내 데이터를 파일로 내려받거나 삭제할 수 있습니다.」
- 요약: 「녹음 {n}개 · 지식 소스 {n}개 · 노트북 {n}개 · 태그 {n}개」
- 내보내기: 체크박스 「음성 원본 포함 (약 {size})」({size}=stat 합계, 예 「약 100 MB」) / 버튼(링크) 「내 데이터 내려받기 (ZIP)」 / 안내 「데이터 양에 따라 다운로드에 몇 분이 걸릴 수 있습니다. 다운로드가 시작되면 이 화면을 벗어나도 계속 진행됩니다.」 / 413 시 「내보내기 용량이 너무 큽니다. '음성 원본 포함'을 해제하고 다시 시도해주세요.」
- 위험 구역: 제목 「전체 데이터 삭제」 / 설명 「모든 녹음·전사·분석·노트·지식 소스·태그·컬렉션·Ask 대화가 서버에서 영구히 삭제되며, 공유 링크도 모두 무효화됩니다. 이 작업은 되돌릴 수 없습니다. 결제·사용량 기록은 보관됩니다.」 + 「삭제하기 전에 필요한 데이터를 먼저 내려받아 두세요.」 / RUNNING 있으면 「진행 중인 전사·분석 {n}건도 함께 취소됩니다.」 / 확인 입력 안내 「계속하려면 아래에 '전체삭제'를 입력하세요.」 / 버튼 「영구 삭제」(입력 일치 전 disabled)·「삭제 중…」 / 완료 「삭제가 완료되었습니다.」 / 실패 「삭제 중 오류가 발생했습니다. 같은 작업을 다시 실행하면 이어서 정리됩니다.」

**UI 계약(ACTIVE.md 확정분) 준수**: 색은 시맨틱 토큰만 — tinted 배경 위 텍스트는 `fg-muted`(`fg-subtle` 금지). 위험 구역·오류는 기존 관례인 `red-600 dark:red-400` / `red-50 dark:red-950` 페어 사용(AnalysisResultPanel FAILED 카드와 동일). 모든 버튼·링크 `TOUCH_TARGET`(44px). z 계약 불변(모달 만들 경우 z-50).

## §8. 대상 파일

**신규**
- `src/app/(main)/profile/page.tsx` — 서버 컴포넌트(prisma 직접 조회: user+subscription+usage 집계+paymentOrders+데이터 카운트+음성 stat 합계)
- `src/app/(main)/profile/NameForm.client.tsx` · `DataPanel.client.tsx`(내보내기+위험 구역) — 클라이언트 분리
- `src/app/api/profile/route.ts` (PATCH) · `src/app/api/profile/export/route.ts` (GET) · `src/app/api/profile/data/route.ts` (DELETE)
- `src/lib/export/profileExport.ts` — 순수 빌더(§9-1): `buildTranscriptMarkdown` / `buildManifest` / `buildProfileJson` / `formatBytes` / `exportRootName`

**수정**
- `src/components/nav/MainNav.client.tsx` — 이메일 span 2곳 → `/profile` Link (§1-1)
- `src/lib/billing/usageMeter.ts` — `BILLING_URL` `'/billing'`→`'/profile'` (§2-4)
- `src/lib/billing/subscription.ts` — `computeEffectiveState` 순수 추출(동작 불변, §2-3)
- `package.json` — `yazl` (Leader 승인 후)

**재사용(수정 금지)**: `analysisExport.ts`(md 빌더·파일명) · `kbSync.deleteRecordingFromKb/deleteKnowledgeSourceFromKb` · `slug.slugFile` · `kstDate.*` · `dataPaths.assertSafePathSegment` · `vault/paths.getVaultRoot`

## §9. 의사코드

### §9-1. transcript.md 빌더 (순수 함수)

```
buildTranscriptMarkdown(rec {title, durationSec, speakers[], segments[]}) → string
  header = "# {title} — 전사"
  meta   = "- 길이: {formatDurationClock(durationSec)} · 화자 {speakers.length}명 · 세그먼트 {segments.length}개"
  각 세그먼트: "[{formatSegmentTime(startSec)}] {speaker.displayName ?? speaker.label ?? '화자 미상'}: {text}"
  (formatSegmentTime·formatDurationClock은 vault/kstDate.ts 재사용)
```

### §9-2. export 라우트

```
GET /api/profile/export:
  session ← auth(); 없으면 401
  recs ← recording.findMany({where:{userId}, include: speakers, transcript.segments(+speaker), analyses(+template), mindMaps, tags(+tag)})
  sources ← knowledgeSource.findMany({where:{userId}, include: tags})
  meta류 ← notebooks/tags/collections/templates(isSystem:false)/qaThreads(+messages)/shareLogs findMany  // 전부 userId 스코프, $transaction 금지
  if audio=1: sizes ← recs별 getRecordingDir stat 합계; > 3.5GiB → 413
  zip ← new yazl.ZipFile(); root ← exportRootName(now)
  addBuffer: manifest.json, profile.json, qa-threads.json
  for rec: addBuffer recording.json · (세그먼트 있으면) transcript.md · DONE 분석마다 buildAnalysisMarkdown
           audio=1 && 파일 실존 → zip.addFile(경로, `${root}/recordings/${slugFile(title)}-${id}/original${ext}`, {compress:false})
  for src: addBuffer knowledge-sources/….md
  walk getVaultRoot(userId): 일반 파일만 addFile → `${root}/vault/…`  // 심볼릭 링크·디렉터리 외 스킵
  zip.end(); return new Response(Readable.toWeb(zip.outputStream), {headers})
  // 스트림 error 핸들러에서 destroy + 로그. 전체 Buffer 조립 금지(§3-3).
```

### §9-3. delete 라우트 — §4-2 계약 그대로

```
DELETE /api/profile/data:
  session ← auth(); 401 / body.confirm !== '전체삭제' → 400
  ① 삭제 전 선독(先讀): recs(segments의 seq·startSec·endSec만), sources(content)   // Qdrant 청크 수 근거
  ② 순차 deleteMany (트랜잭션 없음, 각각 멱등):
     recording → knowledgeSource → template(isSystem:false) → tag → notebook → smartCollection → qaThread
  ③ try { fs.rm(join(USERS_ROOT, assertSafePathSegment(userId,'userId')), {recursive, force}) } catch → log
  ④ fire-and-forget: recs·sources 각각 deleteRecordingFromKb / deleteKnowledgeSourceFromKb (.catch(log))
  → 200 { ok, deleted: counts }
```

## §10. 테스트 입력/기대 출력 (QA·Developer 검증용, 5세트)

**T1 — transcript.md**: 입력 `{title:'주짓수수업', durationSec:2111, speakers:[{label:'SPEAKER_00',displayName:'코치'},{label:'SPEAKER_01',displayName:null}], segments:[{seq:0,startSec:3.2,text:'안녕하세요',speaker:SPEAKER_00},{seq:1,startSec:5.4,text:'네 반갑습니다',speaker:SPEAKER_01}]}` → 기대: `# 주짓수수업 — 전사`, 메타 줄에 `화자 2명 · 세그먼트 2개`, 본문 `[00:03] 코치: 안녕하세요` / `[00:05] SPEAKER_01: 네 반갑습니다` (시각 포맷은 `formatSegmentTime` 실반환에 맞춰 고정 — 추측 금지, 테스트 작성 시 실행값 채택)

**T2 — name 검증**: `' 홍길동 '`→200·저장값 `'홍길동'` / `''`→400 / `'가'.repeat(81)`→400 / `'ab'`→400 / 미인증→401

**T3 — 용량 가드**: stat 합계 `[34450902,34450902,34450902,960104]`(=104,312,810B)→통과 / 합계 3.5GiB+1B 픽스처→413 `EXPORT_TOO_LARGE`

**T4 — confirm 이중 방어**: `{confirm:'전체삭제'}`→200 / `{confirm:'삭제'}`→400 / 본문 없음→400 / 미인증→401 — 400·401 경로에서 **deleteMany가 한 번도 호출되지 않았음**을 단언

**T5 — 삭제 범위·선독 순서**: 픽스처(녹음1+세그먼트n, 지식소스1, 노트북1, 태그1, 컬렉션1, QA스레드1, 사용자 템플릿1, 시스템 템플릿1, UsageEvent 1, PaymentOrder 1) → 실행 후: 사용자 콘텐츠 7종 0건 · 시스템 템플릿/User/UsageEvent/PaymentOrder 잔존 · `deleteRecordingFromKb`가 **삭제 전에 읽은 segments**로 호출됨(뮤테이션: 선독을 삭제 뒤로 옮기면 RED — 빈 배열 호출 검출)

**T6 — 구독 상태 매핑(§2-3 순수 함수)**: `{ACTIVE, cancelAtPeriodEnd:true}`→「해지 예약됨」 / `{ACTIVE, currentPeriodEnd:과거, grace 내}`→「결제 지연 — 유예 기간」 / `null`→「미가입」 — 그리고 **DB 쓰기 0회** 단언(순수성 고정)

## §11. 실측 현황 — 있는 것 / 없는 것

| 상태 | 항목 |
|---|---|
| 실측 있음 | 음성 크기(33MiB/35분·총 100MiB) · NFS 읽기 98.5MB/s·104MB/1.36s(1회, 캐시 비통제) · vault 44KiB · 세그먼트 524/6,913자 · nginx 512m/600s(task-016) · Subscription·TokenLedgerEntry 0건(Leader 실사 08-29) |
| **실측 없음** | UsageEvent 건수(코드상 생성 확실, 수량 미확인) · recording.json 직렬화 크기(테스트에서 확인) · 실기기 다운로드 소요(라운드 공통: 실기기 검증 0회) · yazl ZIP64 지원 여부(설치 시 확인) · 삭제 전체 소요(순차 deleteMany — 현 데이터에선 수 초 추정, **추정임**) |
| 측정 방법 | 다운로드 소요: 갤럭시 S26+ 실기기에서 audio=1 1회(QA 항목) / 삭제 소요: 스테이징 픽스처로 `console.time` / UsageEvent: 배포 후 프로필 화면 자체가 실측값 노출 |

## §12-R. Leader 판정 (2026-08-29) — 4건 모두 처리

| # | 항목 | 판정 |
|---|---|---|
| 1 | `yazl` 의존성 추가 | **승인.** B안(음성 제외 JSON + 녹음별 개별 다운로드)은 "내 데이터를 통째로 가져간다"는 요구의 핵심을 못 채운다. 무엇보다 **동기 스트리밍이 at-rest 산출물을 만들지 않는다는 점**이 결정적이다 — 비동기로 가면 보관 파일에 별도 인증이 필요해지고, 그 순간 §5가 막으려는 "URL만 알면 받아지는" 문제를 우리 손으로 만든다. **조건**: 정확한 버전 핀, 설치 후 `npm audit` 결과 보고(기존 취약점 4건이 있으니 **증가분이 있는지**가 판단 기준), ZIP64 지원 여부 확인 결과를 코드 주석에 기록. |
| 2 | `BILLING_URL` `/billing` → `/profile` | **승인.** 사양 밖이지만 **지금 라이브에서 죽어 있는 링크**다 — MEMBER가 402를 만나면 존재하지 않는 페이지로 보내진다. 이 라운드가 `/profile`을 만드는 김에 고치는 것이 맞고, 미루면 이 결함을 아는 사람이 없어진다. |
| 3 | `subscription.ts` 순수 함수 추출 | **승인.** 프로필 조회가 DB를 쓰는 lazy 전이를 일으키면 "상태 전이는 웹훅+usageMeter 두 곳뿐"이라는 계약이 **조회 한 번으로** 깨진다. 동작 불변이어야 하며, **결제 코어 파일이므로 Reviewer 중점 감사 대상으로 지정**한다. |
| 4 | 시스템 템플릿 분석 md의 내보내기 포함 | **승인, 이견 없음.** 템플릿이 시스템 제공이어도 **분석 결과는 사용자의 녹음에서 나온 사용자 데이터**다. 빼면 "내 데이터를 받았다"가 거짓이 된다. |

**추가 지시 — 진행 표시를 만들지 않는다는 결정(§3-4)을 유지하라.** 내비게이션 방식이라 앱이 완료를
알 수 없는데 스피너를 두면 **끝났는데도 도는 가짜 표시**가 된다. 이 프로젝트는 "있어 보이는 것"에
엄격하다(task-009 전례). §7 안내 문구가 그 역할을 한다.

## §12. Leader 판단 필요 항목 (원본 — 위 §12-R에서 처리됨)

1. **`yazl` 의존성 추가 승인** — 기각 시 B안: 음성 제외 내보내기를 단일 `data.json` 스트리밍(의존성 0)으로 낮추고, 음성은 녹음별 원본 다운로드 라우트(`GET /api/recordings/[id]/audio`)로 분리. UX는 떨어지나 데이터 주권은 충족.
2. **`BILLING_URL` `/profile` 변경**(§2-4) — 사양 밖 기존 결함 수정이라 승인 확인.
3. `subscription.ts` 순수 함수 추출 리팩터(§2-3) — 동작 불변이지만 결제 코어 파일 수정이라 Reviewer 중점 감사 지정 권고.
4. 시스템 템플릿 분석 md의 내보내기 포함(현안대로 포함 — 사용자 데이터인 분석 결과이므로)에 이견 없는지.

---

## Leader용 요약 (6줄)

1. **권고안**: `/profile` 단일 화면(계정·이름수정·요금/사용량·결제내역·데이터 패널) + ZIP 내보내기 + 전체삭제. "보관 위치 선택"은 확정대로 내보내기/삭제로 해석, 토글 없음.
2. **스키마 변경 0** — 수정 가능한 프로필정보는 기존 `User.name`뿐(신규 컬럼은 소비처가 없어 기각). 마이그레이션·롤백 부담 없음.
3. **내보내기 = 동기 스트리밍 ZIP**(yazl, 무압축 음성) — 일곱 벽 전항목 비해당·회피를 §3-3에서 대조 완료. 실측(NFS 98.5MB/s, 총 104MB/1.36s)상 비동기+폴링은 보관·인증·고아 문제만 새로 만들어 기각. at-rest 산출물이 없어 "URL만 알면 다운로드" 문제 원천 차단.
4. **리스크**: yazl 신규 의존성(승인 필요, 기각 시 B안 준비됨) · 삭제의 부분 실패는 멱등 재실행으로 수렴(트랜잭션 미사용은 5초 벽 회피 목적) · Qdrant 일관성은 기존 `deleteRecordingFromKb` 재사용+선독 순서를 T5 뮤테이션으로 고정.
5. **필요한 실측**: 실기기 다운로드 1회(갤럭시 S26+) · UsageEvent 건수(화면이 노출) · yazl ZIP64(설치 시) — 나머지 수치는 실측 확보됨(§11).
6. **Developer 착수 가능** — 파일 목록·의사코드·문구·테스트 6세트 완비. 단 §12의 ①(yazl)·②(BILLING_URL)은 Leader 선판정 후 착수.
