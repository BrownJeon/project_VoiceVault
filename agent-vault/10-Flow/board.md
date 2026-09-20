---
tags:
  - type/board
---
# 칸반 보드

## Backlog

> **잔여 작업 전체는 [[task-024-post-023-backlog]]에 정의돼 있다** — 우선순위·착수 조건·선결 요건 포함.
> 아래는 그 요약이며, 상세는 반드시 그 문서를 볼 것.

**C군 — 실측 없이는 판단 불가**
- ~~C-5 **LLM 예산 공식 재산출**~~ → **2026-09-20 변경 불필요로 닫음.** 착수 조건("새 모델 로그
  20건")이 충족돼 실제로 재산출했다 — 운영 pm2 로그에서 **qwen 68건**(09-05~09-20, 1,356~20,837자)을
  모아 회귀를 다시 걸었고 qwen 은 확실히 빨랐다(절편 30.3→≈0초, 기울기 8.26→**4~7초/1k자**).
  **그런데도 현행 공식을 유지한다**: ① 68건 전부 예산 내(초과 0건, 최소 여유 1.39배)라 "더 빨리
  띄울" 실패 안내 자체가 없다 ② >10k 표본이 2건뿐이고 그중 1건은 큐 오염이라 **독립 관측 1점** —
  그 1점을 빼면 기울기가 6.64→4.24로 36% 흔들린다 ③ 편차의 정체가 모델이 아니라 **가산 큐 대기
  0~90초**로 밝혀져 오히려 바닥값을 못 낮춘다. 후보 공식 대입 시 계수를 낮추면 **실패 5건 신규 발생**.
  값 변경 0건, `llmBudget.ts` 헤더 주석만 갱신(§변동폭 "원인 미확정" 종결 + 재산출 트리거를
  **"`AI_API_MODEL` 재교체 또는 >10k 완료 로그 10건 누적(현재 2건)"**으로 교체). **미커밋·미배포**
  → [[task-041-llm-budget-recalc]]

- ~~C-1 전사 24k자 절단 ↔ LLM 타임아웃~~ → **2026-09-04 변경 불필요로 닫음**. Analyst 실측: 타임아웃과 프롬프트 크기는 **무관**(promptChars=337짜리 Ask도 초과했다). 실제 녹음이 18.4~18.8k자라 24k에 닿지도 않는다(24,000자 ≈ 43분). **43분 이상 녹음이 생기면 앞부분 반영 여부를 눈으로 확인할 것** → [[task-034-b1-failures]]
- ~~C-2 `mindmap`·`ask`·`share` 동기 경로~~ → **2026-09-09 실측 완료로 닫음.** 속도는 문제가
  아니었다(최대 141.6초, 예산·nginx 600초에 한참 못 미침). 대신 **신뢰성 결함 2건**이 나왔다 —
  실데이터 12회 중 **4회 실패(502)**. 원인은 하나로 수렴: `SYSTEM_ANALYZE`에만 있는
  *"응답은 JSON 객체 하나뿐"* 지시문이 **mindmap·share 프롬프트에는 없다**(+마인드맵은 스키마가
  말단 `children`을 요구하는데 프롬프트가 안 알려줌). Ask는 [[task-032-ask-background]]로
  이미 백그라운드라 대상 아님 → [[task-036-sync-path-measurement]]
- C-3 whisper `max_memory_restart: 8G`의 60분 적정성 (35분은 통과, 피크 미기록)
- C-4 diarize 계수 수집 — 라운드 C 로그가 **자동으로 쌓이는 중**. 표본 2건 이상이면 잠정 임계 확정

**C군 추가 — 모델 교체 시 재확인**
- C-6 **`AI_API_MODEL` 교체 시 구조화 JSON 경로 전수 재실측** 🟡 — [[task-037-json-directive-fix]] 후속.
  `SYSTEM_FORMAT`은 `subject`/`text`/`html`을 산문으로 설명할 뿐 **"이 세 키만"이라는 배타 표현이 없다**
  (`FORMAT_SCHEMA`도 `additionalProperties: false`다). 지금 qwen에서는 1차 통과 7/7이라 **건드리지 않는다** —
  검증된 것을 근거 없이 바꾸지 않는다는 이 라운드 원칙 그대로다. 다만 마인드맵이 노드에 `id`를 붙여
  전 노드가 걸렸던 것과 **같은 자리**라, 모델이 바뀌면 재발할 수 있다.
  **착수 조건: `AI_API_MODEL` 교체.** 그때 분석 경로만 e2e 하지 말고 `scripts/measure-sync-paths.ts`로
  **마인드맵·공유·추천까지 함께** 재실측할 것 — [[task-034-b1-failures]]가 모델을 바꾸며 분석 경로만
  검증해서 이 결함이 숨었던 공백이 정확히 그것이다.

**D군 — 정합성·기술 부채**
- D-2 전사 편집 키 입력당 전 세그먼트 리렌더(22배, 실측 완료) — B-1 체감 확인 후 착수 판단
- D-3 세그먼트 동시 수정 lost update — **재현 여부부터**
- D-4 분석 실패 시 녹음 삭제 환불 계약 불일치
- D-5 `formatter.ts`/`schemaValidate.ts` ajv 로직 중복
- D-6 npm audit 4건(전이 의존, 상위 업그레이드 대기 — 정기 재확인만)

**F군 — 외부 저장소 소관 (VoiceVault가 직접 못 고침)**
- F-7 **home-m4-api KB API에 `scroll`·`delete-by-filter` 엔드포인트가 없다** 🟡 (home-m4-api 소관)
  [[task-027-kb-reindex]] REV-027-001의 근본 원인. 재색인이 **덮어쓰기만 하고 지우지 못하는** 이유가
  이것이다(`app/kb.py` 전수 확인 — 메타데이터로 포인트를 열거하거나 조건 삭제할 방법이 없다).
  그래서 축소된 소스의 orphan 청크가 Qdrant에 남고, 그건 **"Ask 검색에 삭제된 내용이 남는다"**는
  이 프로젝트의 알려진 핵심 위험 그 자체다. 현재는 경고 로그 + "완전 재구축은 컬렉션을 비우고
  다시 만든다"는 운영 절차로 우회 중. **home-m4-api에 두 엔드포인트가 생기면 진짜 해결이 가능하다.**

**E군 — 외부 조건 대기 (지금 할 것 없음)**
- 실 PG(포트원) 연동 — 사용자 계약·사업자 등록 후. 구조 설계는 [[task-010-phase9-billing-structure]] 완료
  - **★ 선행 조건(2026-08-30 확정)**: 실 TOKEN 사용자를 받기 **전에** `Analysis`/`Recording`에
    차감 스탬프(`chargedTokens Int?` + `chargePlan String?`, nullable 추가 = `prisma db push` 무중단,
    롤백은 컬럼 drop)를 도입할 것. task-025의 환불 재구성은 plan·cost를 **추론**하는데, 그 추론이
    틀릴 수 있는 창(plan 변경·가격 개정·STT ±1 VVT 경계)이 남아 있다. OWNER 단독인 지금은 실피해가
    0이지만 TOKEN 사용자가 생기면 곧바로 금전 오차가 된다 → [[task-025-cleanup-spec]] §3-4·§3-5
- HOME-SERVER_CONFIG 저장소-실서버 드리프트 — **VoiceVault 범위 밖**

## Todo

> **A군 전부 완료**(A-1·A-2·A-3·A-4 + D-1). **B-1은 Doing(사용자 순회 대기).** 남은 것: **B-2 → C군 → D군.**

- **B-2 라이브 브라우저 E2E — 시나리오 갱신 완료, 실행만 남음** 🟡 → [[task-014-live-browser-e2e]]
  **2026-09-18([[task-037-json-directive-fix]]): 선행 조건이던 시나리오 갱신을 끝냈다.**
  원본 55행 전수 처리(유효 41 · 갱신 14 · 폐기 0) + **신규 16건**(프로필/데이터주권 Part L 6건,
  태그관리 Part M 4건, 노트북 배정 2건, 검색 mode 2건 등) = **총 71건**.
  남은 것은 **실제 브라우저 실행뿐 — 사용자 승인 대기**(선결 조건은 task-014 갱신 섹션 참조:
  MEMBER 시나리오용 보조 Google 계정·초대코드, M4 응답성 사전 확인, L5는 최종 제출 금지).

## Doing

- **task-039 안드로이드 APK(보이스저장소) — Capacitor 셸 + 네이티브 녹음** 🔵
  → [[task-039-android-apk]]
  자매 프로젝트(bjj-trainning·TheMeal) 조사 결과 **TheMeal**(Next.js+Google OAuth 전용, 구조 거의
  동일)이 직접 참고 사례. "앱은 껍데기, 내용은 서버" 셸(운영 URL을 WebView로 로드, 웹 변경은
  재빌드 불필요) + OAuth는 Custom Tab+딥링크 코드교환으로 이식. **이번 라운드는 범위를 넓혀
  앱 안 네이티브 마이크 녹음 기능도 추가**(사용자 확정) — 두 참고 프로젝트에 선례 없어 Analyst가
  플러그인 조사부터. 아이콘 초안(SVG, 마이크+음파+전사줄 컨셉) 생성해 사용자 확인 대기.

  **Analyst 완료(§8)** — 녹음 플러그인 `@capgo/capacitor-audio-recorder@7.1.10` 확정(`@capacitor-community/voice-recorder`는 npm에 **존재하지 않음**, 실측 확인), 업로드는 기존 `POST /api/recordings` 재사용(서버 변경 0), `allowBackup=false`(WebView 쿠키 저장소가 Auto Backup 대상이라는 근거로, httpOnly 여부와 무관), 딥링크 `voicevault://auth/...` 호스트 제한, 패키지ID `com.miraclepenguin.voicevault` 확정, `keep-awake` 플러그인 필수(3개 녹음 플러그인 후보 전부 foreground service 없어 화면 꺼지면 마이크 끊김 — 실기기 확인 항목으로 명시). **사용자 결정**: 1회용 OAuth 교환 코드는 TheMeal과 동일하게 **Prisma DB 모델**로 저장(스키마 변경 + `prisma db push` 필요, 실행 전 승인 게이트).

  **진행 상태**: Analyst → Developer → Reviewer **PASS** → QA(신규 테스트 55건, 1,702 tests 통과) →
  **사용자 승인 하에 배포 완료**(`prisma db push`+빌드+`pm2 restart voicevault`, 웹 로그인 영향 없음
  스모크 테스트 확인). 남은 것: **실기기 사이드로드 검증(T-2~T-10)** — 로그인, 녹음→업로드→전사,
  화면꺼짐/전화수신 시 마이크 동작, 키보드 가림 등. APK 전달 완료, 사용자 기기 테스트 대기.

- **B-1 실기기 육안 확인 → 코드 레벨 재검증 완료, 육안 6건만 남음** 🟠
  → [[task-033-b1-device-verification]] · [[task-034-b1-failures]]
  **2026-09-04: 사용자 순회 완료(28항목 중 통과 20 · 실패 4 · 해당없음 4).**
  **2026-09-18([[task-037-json-directive-fix]]): 재검증 대기분을 코드로 전수 판정했다.**
  `cite-chip`(모양 일관성·줄겹침)·`edit-touch` **해소 확정**. 대신
  **`native-select` 폰트 16px 미만(iOS Safari 자동확대 유발)이 코드에 남아 있음을 새로 확인** —
  전 프로젝트 `<select>`가 `text-sm`/`text-xs`. 수정 diff는 task-037에 첨부, **적용 여부 사용자 판단 대기**.
  나머지 **6건은 실기기 육안 필수**(native-select 옵션목록·native-file·scroll-jump·export-start·
  export-timeout·prog-silence) — 확인 절차는 task-037 (B) 표 참조.

## Review

## Done

- **task-038 전사 교정(Proofread) — 구현·테스트 수선·배포·라이브 e2e 전부 완료 (2026-09-18)** —
  녹음 상세 "전사 결과" 옆 `[교정]` → LLM 묶음 검출(오인식 의심 단어) → 체크박스 일괄 적용.
  단가 `LLM_PROOFREAD` 묶음당 1 VVT, 환불은 전액이되 **연속 3회 상한**.
  ⛔ **QA 1·2차가 jest 미실행 상태로 "결함 0건"을 거짓 보고**해 메인 세션 실측(15건 실패, 전부
  mock 결함)으로 기각·정정([[task-009-phase8-mindmap-export-share]]와 같은 계열 재발,
  재발 방지 규칙 5개 §11-3에 정리·`30-Knowledge/` 승격 후보) → 수선 후 GREEN, 변이 4건 실증,
  Reviewer 재감사 PASS. 커밋 `3480e28`, `prisma db push` 완료 후 홈서버에서 빌드+`pm2 restart
  voicevault`+라이브 e2e 실행 — 30초 검증 녹음으로 실제 클릭해 `DONE`(과금 정확히 1행, 환각 없음,
  ERROR 0건) 확인. **부수 발견**: `recommend-template` 자동추천이 스키마 위반으로 매번 폴백되는
  **기존 별개 결함**(화면 영향 없음, 원인 미조사 — 별도 라운드 대상) → [[task-038-transcript-proofread]]

- **task-037 mindmap·share 502 소멸 — 실패 4/14 → 0/14, 1차 통과 0/14 → 14/14 (2026-09-18)** —
  [[task-036-sync-path-measurement]]가 실측으로 찾은 신뢰성 결함을 수정하고 **같은 하네스·같은
  표본으로 재실측해 확인**했다. 수정은 세 줄 수준이다: `SYSTEM_MINDMAP`·`SYSTEM_FORMAT`에
  `SYSTEM_ANALYZE`의 "응답은 JSON 객체 하나뿐" 문장 이식 + `MINDMAP_SCHEMA.required`를
  `['title']`로 완화 + **`SYSTEM_MINDMAP`에 노드 키 명시**.
  마지막 항목이 핵심이었다 — 1·2번만으로는 실패율만 0이 되고 마인드맵 1차 통과는 0/7 그대로였는데,
  원문을 포착해 보니 **모델이 모든 노드에 `id`를 붙여** `additionalProperties: false`에 걸리고 있었다.
  스키마는 유지한 채 프롬프트에 키를 명시해 해결. 소요시간도 같이 줄었다(마인드맵 33.3→21.4초,
  공유 141.6→44.4초). 검증: typecheck 0 · lint 0 errors · **1,511 tests** · 하네스 exit 0.
  **미커밋·미배포 상태** → [[task-037-json-directive-fix]]

- **task-035 백그라운드 LLM 예산에 큐 대기 반영 (2026-09-05)** — Ask "상한 123초 초과" 실패는 고장이 아니라
  **큐 대기**였다(앞 작업 완료 2초 전에 포기). Ask·분석은 이미 fire-and-forget이라 nginx 600초 밖에 있으므로
  천장을 떼어내고 큐 대기 몫(`LLM_MAX_TIMEOUT_MS`)을 더했다. **결합된 고아 임계도 함께 상향** — 안 올리면
  살아 있는 작업을 죽인다. 산출물은 값이 아니라 **그 결합을 고정하는 가드**(변이 2건 실증).
  ★ **Ask가 배포 이래 처음으로 답변 완성(17초, 인용 3건)** — task-032 §8의 "DONE 0건"이 닫혔다.
  배포 `d8fb3fb`, jest 123스위트 1504통과 → [[task-035-background-llm-budget]]

- **task-034 B-1 실패 4건 — 원인 하나로 수렴, 수정·배포 완료 (2026-09-04)** — 분석 실패와 Ask 멈춤은
  증상이 달랐으나 뿌리가 같았다: `glm-4.7-flash`가 **추론(thinking) 모델**이라 본문 전에 사고 과정을
  무제한 생성해 **900초를 줘도 못 끝낸다**(앱 천장 570초). 라이브 로그 1시간 50분 창에서 **LLM 27건 중
  17건 시간초과**, 템플릿 추천은 **14건 중 13건 실패** — 사용자는 AI 추천을 한 번도 못 받고 있었다.
  thinking 억제는 `ollama_client.py:145-150`이 요청 본문을 하드코딩해 **통로가 없고**, 24k 절단은
  무관(`promptChars=337`짜리 Ask도 초과) → **모델 교체 하나로 확정.**
  `AI_API_MODEL=qwen2.5:14b-instruct`. **앱 실제 코드 경로 e2e 검증 134.3초/예산 31%/스키마 통과.**
  Analyst(실측 12회)→Leader 적용·검증→Developer(정합성)→Reviewer **PASS**→QA **PASS**(테스트 +7,
  뮤테이션 4/7 RED + 음성 대조군). jest **119스위트 1485통과**. 공유 2건은 **오탐**(점검표 결함).
  → [[task-034-b1-failures]]

- **task-032 Ask 백그라운드 전환 (2026-09-04)** — 동기 실행이라 탭을 닫으면 차감된 답변을 잃던 것을
  분석 경로의 기존 관례(RUNNING 행 + 즉시 반환 + 러너 + 고아 정리)로 전환. **동기라서 상관키가
  필요 없다던 환불 근거가 무효화되므로** `refundReasonFor('LLM_FAILED', messageId)`로 교체.
  라이브 실측 **202/1.5초**, 중복 **409**. QA 변이 3건(이중환불·이중차감·멱등) 전부 재현 후 원복.
  배포 `3064bcf`, jest 119스위트 1478통과 → [[task-032-ask-background]]
  ⚠️ **부수 발견**: Ask는 배포 이래 답변 완성 0건(M4 타임아웃) — F-11로 분리

- **task-031 녹음 ↔ 노트북 연결 (2026-09-04)** — "노트북 만들었는데 녹음을 어떻게 넣냐"는 질문에
  **넣는 방법이 아예 없었다**(노트북 상세는 보여주기만, 업로드는 안 보냄, 녹음 수정 API 부재).
  `PATCH /api/recordings/[id]` 신규 + 업로드 선택 + 상세 패널(해제 포함). 노트북이 vault 노트의
  **실제 폴더를 결정**해서 이동 시 noteBuilder 즉시 재실행. QA 변이 2건(소유권·undefined/null)
  FAIL 확인 후 원복. 배포 `412dd72`, jest 114스위트 1440통과 → [[task-031-recording-notebook-assign]]

- **task-030 컬렉션 저장 피드백 (2026-09-04)** — "저장이 안 된다" 보고를 조사하니 **저장은 정상**이었고
  (DB 행·API 200 실측) 진짜 결함은 **피드백 부재**였다. 앱에 이미 있는 관례(`저장 중…`/`저장했습니다.`)에서
  컬렉션 두 화면만 빠져 있었고, `/collections/[id]`는 저장해도 화면이 **전혀 바뀌지 않았다**.
  삭제를 `saving`에서 분리(안 하면 삭제 중에 "저장 중…"이 뜸). **후속(`6fee057`)**: 사용자가 말한 "팝업"은
  **추가 화면이 안 닫히는 것**이었고, 실제로는 이동은 됐는데 **상세가 추가 화면과 헤딩 한 단어만 다르게 생긴 것**이
  원인. 생성·삭제 모두 목록으로 착지시키고 상세 h1을 컬렉션 이름으로 교체. jest 113스위트 1415통과
  → [[task-030-collection-save-feedback]]

- **task-027 KB 재색인 스크립트 (백로그 A-4) — 라이브 실증 완료 (2026-09-04)** — Qdrant 자동 백업 cron이
  실재하지 않는 문제의 VoiceVault측 완화책. **"날아가도 DB에서 복구된다"를 실제로 증명했다.**
  09-02에 구현·커밋(`aa6d65e`)됐으나 **502 장애조치와 사용자 보고 검색 결함(task-028·029)이 끼어들어
  감사·QA 없이 이틀 방치**돼 있던 것을 재개. Reviewer 1차 CONDITIONAL_PASS(HIGH 1) → Developer 재작업
  (+17/-0) → Reviewer 2차 **PASS** → QA **PASS**(회귀 6건, 뮤테이션 2종 실증) → Leader 라이브 실행 검증.
  **HIGH였던 것**: orphan 미정리 한계가 주석·문서에만 있고 **실행 시점 침묵** — 이건 "Ask 검색에 삭제된
  내용이 남는다"는 이 프로젝트 핵심 위험 그 자체. `--apply` 경고 1줄로 해소(`--skip-preflight`도
  생략이 아니라 "수량 미상" 경고).
  **라이브 실측**: dry-run 3건 ↔ 독립 재계산 **id까지 일치**(REV-027-003 해소) · `--apply` **3/3 성공
  exit 0** · **경고가 131건 명시해 순회 전 출력** · **멱등성 points 131 → 131** · 재색인 후 검색
  `"가드 패스 연습"` **0.7103** 1위. jest **111스위트 1397통과** → [[task-027-kb-reindex]]

- **task-029 「검색」 메뉴 하이브리드 전환 (2026-09-02)** — 사용자 보고 "가드패스가 조회 안 됨"의
  원인은 배포 실패가 아니라 **경로 불일치**(task-028이 대외 API만 바꿈). `/api/search`에 같은
  하이브리드 적용. 배포 후 실측 **"가드패스" 0건 → 2건**, keyword 모드는 기존 동작 그대로.
  점수 임계치는 두지 않음(무의미 타자열 0.5032 > 유의미 질의 0.4571 — 원리적 불가, §8).
  QA 신규 5스위트, 테넌트 경계 **변이 검증 실증**. 배포 `0f2d82c`, jest 111스위트 1391통과
  → [[task-029-app-search-hybrid]]

- **백로그 A-2 + D-1 완료 (2026-09-01)** — 「영구 삭제」 200 경로를 전용 프로브 계정으로 **실제 실행**.
  콘텐츠 7종·CASCADE 6종 전부 0, 보존 대상(User·원장·사용량·시스템템플릿) 잔존, 파일 삭제, 멱등 재실행 수렴,
  **Owner 데이터 불변**(Recording 3·Segment 1027·Analysis 8). **Qdrant e2e 증명: 삭제 전 벡터 2건 → 후 0건.**
  D-1 선독 순서는 `invocationCallOrder` 단언으로 고정(뮤테이션 RED 확인, skip 2→1).
  jest **102스위트 1294통과** → [[task-023-mobile-ux-round]]

- **백로그 A-3 자동복구 등록부 등록 (HOME-SERVER 소관, 2026-08-31)** — `voicevault`(3008,`/login`)·
  `voicevault-whisper`(8090,`/health`)를 `projects.json`에 추가해 5분 순찰·헬스체크 대상에 포함.
  **등록 전까지 VoiceVault만 등록부 밖이라 "pm2 online인데 무응답" 사고를 못 잡는 유일한 사각지대였다.**
  whisper 콜드스타트 6초 실측으로 재기동 루프 위험 배제, **음성 대조군**(포트를 닫힌 값으로 변조한
  사본)으로 워치독이 실제로 잡는 것까지 확인. 변경 근거는 autostart README 변경 이력에 기록

- **task-025 고아 `RUNNING` 정리 (백로그 A-1)** — 분석 중 재기동 시 그 템플릿이 **영구히 재분석 불가**하던
  결함 해소. 가드 내 시효 마감 + 상세 GET lazy sweep(cron·부팅 훅·신규 엔드포인트 0, 정상 경로 추가 쿼리 0).
  이중 환불은 CAS+상관키+단일 트랜잭션 3겹으로 차단(원장 0행인 지금이 `reason` 포맷 전환의 유일한 창).
  전사 고아도 함께 처리. Analyst→Developer→Reviewer(조건부→완전PASS)→QA(**보류→PASS**).
  배포 `2dcae68`, jest **102스위트 1276통과** → [[task-025-orphan-running-cleanup]]

- **task-023 라운드 D(항목 1 프로필·결제 표기·데이터 내보내기/삭제)** — 사용자가 잘린 요구를
  「서버 저장 유지 + 내보내기 제공」으로 확정. `/profile` 신설, **스키마 변경 0**, 동기 스트리밍
  ZIP(at-rest 산출물 없음 = "URL만 알면 받아지는" 문제 원천 차단). 기존 결함 2건 동시 수정
  (죽은 `BILLING_URL`, 조회가 일으키던 구독상태 lazy 전이). Analyst→Developer→Reviewer 조건부PASS
  →QA(**PASS 기각 후 재작업**)→사용자 배포 승인. 배포 `30ea242` → [[task-023-mobile-ux-round]]

- **task-023 라운드 C(항목 6 분석 진행률·7 전사 진행내역)** — "80% 침묵"(화자분리 18분 동안 설명 없음)이
  실질 대상. `progressPct`·`durationSec` 역산으로 **스키마 변경 0**, 서버 DB 쓰기 증가 0. 무한 폴링 차단 +
  고아 `UPLOADED` 앵커 폴백. Analyst 사양→Developer→Reviewer 완전PASS→QA PASS. 배포 `c838187`,
  jest 97스위트 **1192통과**(순수함수 90케이스, 결합 반증 확인) → [[task-023-mobile-ux-round]]

- **task-023 라운드 B(항목 2 모바일 전면 대응)** — 갤럭시 S26+ 412px 기준. 드로어 네비(포커스 계약 포함)·
  sticky 헤더·44px 터치 대상 147곳·가로 스크롤 격리·`content-visibility`(가상화는 Ask 인용 딥링크 계약
  때문에 기각). Developer→Reviewer(조건부→완전PASS)→QA PASS. 배포 `be9deb0`,
  jest 96스위트 **1102통과**(드로어 회귀 12개 추가) → [[task-023-mobile-ux-round]]

- **task-023 라운드 A(항목 3 가독성·4 카드전체클릭·5 복귀버튼·8 상세배치)** — 시맨틱 색 토큰 9종으로
  전 화면 전환(36파일), stretched-link, BackLink, 상세 재배치. Developer→Reviewer(조건부→완전PASS)
  →QA(FAIL 기각→PASS). 배포 `db4d30c`, 라이브 CSS에서 토큰 라이트/다크 양쪽 값 실측 확인
  → [[task-023-mobile-ux-round]]

- **task-042 분석 결과 화면을 문서 뷰로** — `AnalysisResultPanel` 의 날 JSON `<pre>` 덤프를 제목·글머리표·
  라벨 문서 뷰로 전환, 원본 JSON 은 `<details>`(기본 닫힘)로 유지. **마크다운 렌더러 미도입** — `resultJson`
  은 녹음→LLM 산출물이라 md→HTML 렌더는 `htmlSanitize.ts` 위험 모델을 새로 들이는 일. JSON→React 직접
  렌더로 **HTML 싱크 자체를 제거**(신규 의존성 0, `dangerouslySetInnerHTML` 1곳 유지). 구조 규칙을
  `analysisDoc.ts` 한 곳에 모아 화면·파일 분기 차단, **내보내기 출력 바이트 불변**을 리팩터 이전 코드로
  뽑은 골든으로 증명(**3회 독립 재현**). Leader 가 QA 공백(브라우저 4조합)을 미러 전용 하네스로 직접 검증 —
  실브라우저 `<img onerror>` → **img 0개**. jest 137/1754.
  **2차(사용자 승인 2건)**: ① `/shared/[token]` 공유 페이지도 전환 — 원본 JSON 접기는 **두지 않음**
  (공유는 읽으라고 보낸 것 · 비로그인 공개 경로 · 날 JSON 은 템플릿 키를 드러냄), 그 경로 innerHTML **0건**
  ② 배열 항목 heading `depth+3`→`depth+2` 로 `#1`/하위키 동레벨 해소 — **내보내기 파일 제목도 바뀌므로**
  골든 diff 16줄이 전부 제목 레벨뿐임을 **3자 독립 확인**(천장은 k=2→k=3 으로 늦춰짐). Leader 실측
  `#1`=H5/14px vs `Points`=H6/12px. **QA 실브라우저 2회 연속 미수행으로 PASS 2회 기각**, Leader 대행.
  **미커밋** → [[task-042-analysis-markdown-view]]

- 템플릿 분석 비동기 전환(fire-and-forget+폴링) — 220.9초→응답 1.7초, 중복 409 → [[task-022-async-analysis]]
- LLM 예산 실측 반영 + llmClient node:http 전환(undici 300초 5번째 인스턴스) → [[task-021-llm-timeout-and-silent-failure]]

- LLM 타임아웃을 작업량에서 유도 + 조용한 실패 제거 + REV-017 L-1 — 배포·실측(추천 49.5초, 옛 60초 상한에 임계) → [[task-021-llm-timeout-and-silent-failure]]

- 세그먼트 수정 API 트랜잭션 예산(같은 계열 4번째) — 배포·실측 검증(524세그먼트 수정 2.31초) → [[task-020-segment-edit-tx-budget]]
- 긴 녹음 DB 저장 트랜잭션 타임아웃(P2028) — 작업 축소+예산 유도, 라이브 실측 elapsed=1781ms/budget=75720ms → [[task-019-transaction-timeout]]
- 긴 녹음이 5분에 끊기던 문제(undici headersTimeout) — fetch→node:http 전환 → [[task-018-fetch-headers-timeout]]
- knowledge-vault 계정별 경로 분리(files/voicevault/users/<userId>/) → [[task-017-per-user-vault]]
- 화자분리(pyannote) 활성화 + 업로드 경로 전체 FAILED 결함 해소 → [[task-016-diarization-enable]]

- 화자분리(pyannote) 활성화 — HF_TOKEN 배선·torch2.8 비호환 해결, 실음원 3화자 식별 검증. 업로드 경로 전체 FAILED 결함 동시 해소 → [[task-016-diarization-enable]]

- CRUD 완결성 개선 IMP-001~007 전항목(녹음삭제·템플릿/지식소스/태그/Ask UI·전사수정·로그인딥링크) — Reviewer 2라운드 PASS→QA PASS→배포(0cb14ce) → [[task-015-crud-completeness]]

- Phase 0 스캐폴딩 → [[task-001-scaffolding]]
- Phase 1 업로드+전사+화자분리+부가정보 입력 → [[task-002-phase1-upload-transcribe]]
- Phase 2 템플릿 분석 → [[task-003-phase2-templates]]
- Phase 3 지식저장소 DB → [[task-004-phase3-knowledge-db]]
- Phase 4 Obsidian Vault 동기화 → [[task-005-phase4-obsidian-vault]]
- Phase 5 외부 지식 주입(KnowledgeSource) → [[task-006-phase5-knowledge-source]]
- Phase 6 지식 API 게이트웨이 → [[task-007-phase6-knowledge-api]]
- Phase 7 Ask Q&A → [[task-008-phase7-ask-qa]]
- Phase 8 Mind Map+Export+공유(멀티채널) — QA 위조 정정 경위 포함, 최종 진짜 QA Pass → [[task-009-phase8-mindmap-export-share]]
- Phase 9 결제 구조 설계(실 PG 연동은 보류) — Analyst→Developer→Reviewer(1차PASS→HIGH/MEDIUM 즉시수정→뮤테이션테스트 최종PASS)→QA Pass → [[task-010-phase9-billing-structure]]
- 배포 전 하드닝(numSpeakers상한·초대코드rate-limit 등 HIGH 2건+MEDIUM 5건) — Developer→Reviewer PASS→QA Pass → [[task-011-pre-deploy-hardening]]
- Phase 10 폴리싱(반응형·에러/빈상태, 코드 레벨) — Developer→Reviewer 완전PASS→QA Pass → [[task-012-phase10-polish]]
- [긴급] 로그인 후 랜딩 404+네비게이션 부재 수정 — 실제 첫 라이브 로그인에서 발견, Developer→Reviewer 완전PASS→QA Pass, pm2 라이브 재검증 완료 → [[task-013-nav-and-list-pages]]
