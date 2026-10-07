---
type: roadmap
project: VoiceVault
updated: 2026-10-06
phases:
  - { id: 0, name: "스캐폴딩", status: done }
  - { id: 1, name: "업로드·전사", status: done }
  - { id: 2, name: "템플릿 분석", status: done }
  - { id: 3, name: "지식저장소 DB", status: done }
  - { id: 4, name: "Obsidian 동기화", status: done }
  - { id: 5, name: "외부 지식 주입", status: done }
  - { id: 6, name: "지식 API 게이트웨이", status: done }
  - { id: 7, name: "Ask Q&A", status: done }
  - { id: 8, name: "마인드맵·내보내기·공유", status: done }
  - { id: 9, name: "결제 구조 설계", status: done }
  - { id: 10, name: "폴리싱·배포", status: done }
  - { id: 11, name: "운영 안정화·품질 개선", status: doing }
  - { id: 12, name: "안드로이드 앱", status: doing }
tags: [type/roadmap]
---

# VoiceVault 로드맵

## 인증·진입 · public
### / | 루트 진입
- [x] (11) 로그인 세션이 있으면 앱 첫 화면으로, 없으면 로그인으로 분기

### /login | 로그인
- [x] (0) Google 계정 로그인 [[task-001-scaffolding]]
- [x] (0) 초대코드 게이트와 연결된 가입 제한 [[task-001-scaffolding]]
- [x] (11) 로그인 뒤 첫 화면 404·상단 메뉴 부재 수정 [[task-013-nav-and-list-pages]]
- [x] (11) 로그인 뒤 원래 가려던 화면으로 복귀 [[task-015-crud-completeness]]

### /invite | 초대코드 입력
- [x] (0) 초대코드 입력·검증 [[task-001-scaffolding]]
- [x] (10) 초대코드 시도 횟수 제한 [[task-011-pre-deploy-hardening]]

### /shared/[token] | 공유 열람
- [x] (8) 로그인 없이 공유 링크로 분석 결과 열람 [[task-009-phase8-mindmap-export-share]]
- [x] (11) 공유 화면을 읽기 좋은 문서 형태로 표시 [[task-042-analysis-markdown-view]]

## 녹음 지식 앱 · login
### /recordings | 녹음 목록
- [x] (1) 녹음 목록과 처리 상태 표시 [[task-013-nav-and-list-pages]]
- [x] (11) 카드 어디를 눌러도 상세로 이동 [[task-023-mobile-ux-round]]
- [x] (11) 모바일 화면 대응(드로어 메뉴·터치 크기) [[task-023-mobile-ux-round]]
- [x] (11) 녹음 삭제 [[task-015-crud-completeness]]
- [x] (10) 오류·빈 상태 화면 [[task-012-phase10-polish]]

### /recordings/upload | 녹음 업로드
- [x] (1) 음성 파일 업로드 [[task-002-phase1-upload-transcribe]]
- [x] (1) 주제·목적·이슈 부가정보 입력 [[task-002-phase1-upload-transcribe]]
- [x] (11) 업로드할 때 노트북 선택 [[task-031-recording-notebook-assign]]
- [x] (11) 35분 이상 긴 녹음 업로드 통과 [[task-016-diarization-enable]]

### /recordings/[id] | 녹음 상세
- [x] 전사
  - [x] (1) 화자별 전사 결과 보기 [[task-002-phase1-upload-transcribe]]
  - [x] (1) 화자 이름 지정 [[task-002-phase1-upload-transcribe]]
  - [x] (11) 전사 진행 단계·경과 표시 [[task-023-mobile-ux-round]]
  - [x] (11) 전사 문장 수정 [[task-015-crud-completeness]]
  - [x] (11) 전사 교정(의심 단어 검출·일괄 적용) [[task-038-transcript-proofread]]
  - [ ] (11) 전사 편집 성능·동시 수정 정합성 점검 [[task-024-post-023-backlog]]
- [x] 분석
  - [x] (2) 템플릿 골라 AI 분석 실행 [[task-003-phase2-templates]]
  - [x] (11) 맞는 템플릿 자동 추천 [[task-034-b1-failures]]
  - [x] (11) 분석을 백그라운드로 처리하고 진행 표시 [[task-022-async-analysis]]
  - [x] (11) 멈춘 분석·전사 자동 정리와 환불 [[task-025-orphan-running-cleanup]]
  - [x] (11) 분석 결과를 문서 형태로 표시 [[task-042-analysis-markdown-view]]
  - [ ] (11) 분석 실패 때 삭제한 녹음의 환불 규칙 정리 [[task-024-post-023-backlog]]
- [x] 활용
  - [x] (8) 마인드맵 [[task-009-phase8-mindmap-export-share]]
  - [x] (8) 분석 결과 내보내기(Markdown) [[task-009-phase8-mindmap-export-share]]
  - [x] (8) 이메일 공유와 공유 링크 [[task-009-phase8-mindmap-export-share]]
  - [x] (11) 마인드맵·공유 서식 실패(502) 제거 [[task-037-json-directive-fix]]
- [x] 정리
  - [x] (3) 태그 자동 제안과 직접 편집 [[task-004-phase3-knowledge-db]]
  - [x] (11) 노트북에 넣기·옮기기 [[task-031-recording-notebook-assign]]

### /templates | 템플릿 목록
- [x] (2) 시스템 템플릿 6종 [[task-003-phase2-templates]]
- [x] (2) 템플릿 목록 보기 [[task-013-nav-and-list-pages]]

### /templates/new | 템플릿 만들기
- [x] (2) 개인 템플릿 생성(결과 항목 정의) [[task-003-phase2-templates]]
- [x] (2) 부가정보를 분석에 반영 [[task-003-phase2-templates]]

### /templates/[id] | 템플릿 상세
- [x] (2) 템플릿 내용 확인 [[task-003-phase2-templates]]
- [x] (11) 템플릿 수정·삭제 [[task-015-crud-completeness]]

### /notebooks | 노트북 목록
- [x] (3) 노트북 만들기·목록 [[task-004-phase3-knowledge-db]]
- [x] (11) 노트북이 정하는 Obsidian 폴더로 노트 이동 [[task-031-recording-notebook-assign]]

### /notebooks/[id] | 노트북 상세
- [x] (3) 소속 녹음 보기 [[task-004-phase3-knowledge-db]]
- [x] (3) 노트북 이름 수정·삭제 [[task-004-phase3-knowledge-db]]

### /collections | 스마트 컬렉션 목록
- [x] (3) 컬렉션 목록 [[task-004-phase3-knowledge-db]]
- [x] (11) 만들기·삭제 뒤 목록으로 돌아와 결과 확인 [[task-030-collection-save-feedback]]

### /collections/new | 컬렉션 만들기
- [x] (3) 조건(태그 등)으로 컬렉션 생성 [[task-004-phase3-knowledge-db]]
- [x] (11) 저장 결과 안내와 목록 복귀 [[task-030-collection-save-feedback]]

### /collections/[id] | 컬렉션 상세
- [x] (3) 조건에 맞는 녹음 모아 보기 [[task-004-phase3-knowledge-db]]
- [x] (11) 조건 수정 저장 안내 [[task-030-collection-save-feedback]]

### /tags | 태그
- [x] (11) 태그 목록·직접 만들기 [[task-015-crud-completeness]]
- [x] (11) 태그 이름 변경·삭제(붙은 건수 확인) [[task-015-crud-completeness]]

### /knowledge | 지식 소스 목록
- [x] (5) 외부 지식 소스 목록 [[task-006-phase5-knowledge-source]]
- [x] (5) 소스 종류 표시(직접 입력·파일 업로드) [[task-006-phase5-knowledge-source]]

### /knowledge/new | 지식 소스 추가
- [x] (5) 텍스트·문서 파일(PDF 등)로 소스 추가 [[task-006-phase5-knowledge-source]]
- [x] (5) 중복 소스 감지 [[task-006-phase5-knowledge-source]]

### /knowledge/[id] | 지식 소스 상세
- [x] (5) 소스 내용 보기 [[task-006-phase5-knowledge-source]]
- [x] (11) 소스 수정·삭제 [[task-015-crud-completeness]]

### /search | 검색
- [x] (3) 키워드 검색 [[task-004-phase3-knowledge-db]]
- [x] (11) 뜻이 비슷한 내용까지 찾는 하이브리드 검색 [[task-029-app-search-hybrid]]
- [x] (11) 사용한 검색 방식과 근사 결과 안내 표시 [[task-029-app-search-hybrid]]

### /ask | Ask 질문
- [x] (7) 새 질문 시작과 대화 목록 [[task-008-phase7-ask-qa]]
- [x] (11) 대화 삭제 [[task-015-crud-completeness]]

### /ask/[threadId] | Ask 대화
- [x] (7) 출처를 인용한 답변 [[task-008-phase7-ask-qa]]
- [x] (11) 탭을 닫아도 답변이 보존되는 백그라운드 처리 [[task-032-ask-background]]
- [x] (11) 답변 대기 시간 한도를 큐 대기까지 반영 [[task-035-background-llm-budget]]

### /profile | 내 프로필
- [x] (11) 이름·계정 정보 [[task-023-mobile-ux-round]]
- [x] (11) 요금제·사용량·결제 내역 표시 [[task-023-mobile-ux-round]]
- [x] (11) 내 데이터 ZIP 내려받기 [[task-023-mobile-ux-round]]
- [x] (11) 내 데이터 영구 삭제 [[task-023-mobile-ux-round]]
- [~] (11) 내려받는 ZIP을 계정별 폴더 구조로 정리 [[task-026-export-account-layout]]

## 관리자 · admin
### /admin/keys | 지식 API 키 관리
- [x] (6) 키 발급·폐기(소유자 전용) [[task-007-phase6-knowledge-api]]
- [x] (6) 키별 접근 범위 설정 [[task-007-phase6-knowledge-api]]

## API · api
### /api/auth | 인증 API
- [x] (0) Google 로그인·콜백·로그아웃·내 정보 [[task-001-scaffolding]]
- [~] (12) 앱 로그인 교환 코드 발급·교환 [[task-039-android-apk]]

### /api/recordings | 녹음 API
- [x] (1) 업로드·목록·상세·수정·삭제 [[task-002-phase1-upload-transcribe]]
- [x] (2) 분석 실행·조회 [[task-003-phase2-templates]]
- [x] (8) 마인드맵·내보내기·공유 [[task-009-phase8-mindmap-export-share]]
- [x] (11) 전사 문장 수정 [[task-015-crud-completeness]]
- [x] (11) 전사 교정 검출·적용 [[task-038-transcript-proofread]]

### /api/templates | 템플릿 API
- [x] (2) 템플릿 목록·생성 [[task-003-phase2-templates]]
- [x] (11) 템플릿 수정·삭제 [[task-015-crud-completeness]]

### /api/notebooks | 노트북 API
- [x] (3) 노트북 CRUD [[task-004-phase3-knowledge-db]]
- [x] (3) 소속 녹음 조회 [[task-004-phase3-knowledge-db]]

### /api/collections | 컬렉션 API
- [x] (3) 컬렉션 CRUD [[task-004-phase3-knowledge-db]]
- [x] (3) 컬렉션 녹음 조회 [[task-004-phase3-knowledge-db]]

### /api/tags | 태그 API
- [x] (3) 태그 목록·제안 [[task-004-phase3-knowledge-db]]
- [x] (11) 태그 수정·삭제 [[task-015-crud-completeness]]

### /api/knowledge-sources | 지식 소스 API
- [x] (5) 소스 추가·목록·상세 [[task-006-phase5-knowledge-source]]
- [x] (11) 소스 수정·삭제 [[task-015-crud-completeness]]

### /api/search | 검색 API
- [x] (3) 키워드(FULLTEXT·LIKE) 검색 [[task-004-phase3-knowledge-db]]
- [x] (11) 하이브리드·의미 검색 모드 [[task-029-app-search-hybrid]]

### /api/ask | Ask API
- [x] (7) 질문·답변 대화 저장 [[task-008-phase7-ask-qa]]
- [x] (11) 즉시 응답 후 백그라운드 답변 생성 [[task-032-ask-background]]

### /api/profile | 프로필 API
- [x] (11) 이름 수정 [[task-023-mobile-ux-round]]
- [x] (11) 데이터 ZIP 스트리밍·영구 삭제 [[task-023-mobile-ux-round]]

### /api/settings | 설정 API
- [~] (11) 전사 교정 모델·확신도 사용자별 저장
- [~] (11) 교정 패널에서 모델·확신도 고르기

### /api/admin | 관리자 API
- [x] (6) 지식 API 키 발급·목록·폐기 [[task-007-phase6-knowledge-api]]
- [x] (6) 소유자만 접근 허용 [[task-007-phase6-knowledge-api]]

### /api/billing | 결제 API
- [x] (9) 포트원 웹훅 수신(서명 검증·중복 방지) [[task-010-phase9-billing-structure]]
- [x] (9) 토큰 원장·사용량 과금 구조 [[task-010-phase9-billing-structure]]
- [-] (9) 실제 PG 결제 연동(결제 금액 대조) [[task-010-phase9-billing-structure]]

### /api/v1/knowledge | 대외 지식 API
- [x] (6) 키 인증 검색·게시 [[task-007-phase6-knowledge-api]]
- [x] (11) 의미(하이브리드) 검색으로 전환 [[task-028-knowledge-api-semantic-search]]

## 서비스 · service
### voicevault | 웹앱 서버(3008)
- [x] (0) Next.js·Prisma·MariaDB 기본 구조 [[task-001-scaffolding]]
- [x] (10) 배포 전 보안·입력 한도 하드닝 [[task-011-pre-deploy-hardening]]
- [x] (11) 긴 녹음이 끊기던 시간 제한 해소 [[task-018-fetch-headers-timeout]] [[task-019-transaction-timeout]] [[task-020-segment-edit-tx-budget]]
- [x] (11) AI 응답 대기 한도를 작업량에서 계산하고 실패를 화면에 표시 [[task-021-llm-timeout-and-silent-failure]]
- [x] (11) AI 모델 교체(qwen2.5)와 실패 4건 수정 [[task-034-b1-failures]]
- [x] (11) 마인드맵·공유 JSON 응답 신뢰성 [[task-036-sync-path-measurement]]
- [x] (11) 대기 한도 공식 재산출(변경 불필요 판정) [[task-041-llm-budget-recalc]]

### voicevault-whisper | 전사·화자분리 서비스(8090)
- [x] (0) 전사 서비스 뼈대 [[task-001-scaffolding]]
- [x] (1) WhisperX 전사 [[task-002-phase1-upload-transcribe]]
- [x] (11) 화자분리(pyannote) 활성화 [[task-016-diarization-enable]]
- [ ] (11) 60분 녹음 메모리 한도(8G) 적정성 확인 [[task-024-post-023-backlog]]

### knowledge-vault | Obsidian 지식저장소
- [x] (4) 노트·목차·Base 파일 생성 [[task-005-phase4-obsidian-vault]]
- [x] (11) 계정별 폴더(users/<id>/knowledge-vault)로 분리 [[task-017-per-user-vault]]

### kb-index | 벡터 지식 색인(Qdrant)
- [x] (7) 녹음·지식 소스 벡터 색인 [[task-008-phase7-ask-qa]]
- [x] (11) DB 기준 재색인으로 복구 가능 [[task-027-kb-reindex]]
- [ ] (11) 줄어든 소스의 남은 청크 삭제(M4 API 대기) [[task-024-post-023-backlog]]

## 운영 스크립트 · batch
### reindex-kb | 지식 색인 재구축
- [x] (11) 미리보기(dry-run)와 적용(--apply) 실행 [[task-027-kb-reindex]]
- [x] (11) 몇 번 실행해도 결과가 같음 [[task-027-kb-reindex]]

### measure-sync-paths | 동기 경로 실측
- [x] (11) 마인드맵·공유 소요시간·성공률 실측 [[task-036-sync-path-measurement]]
- [ ] (11) AI 모델 교체 시 구조화 응답 경로 전수 재실측 [[task-024-post-023-backlog]]

## 안드로이드 앱 · app
### android-app | 안드로이드 앱(Capacitor)
- [~] (12) 운영 사이트를 불러오는 앱 껍데기(APK) [[task-039-android-apk]]
- [~] (12) 앱에서 Google 로그인 후 앱으로 복귀 [[task-039-android-apk]]
- [~] (12) 앱 안에서 마이크 녹음 후 바로 업로드 [[task-039-android-apk]]
- [ ] (12) 화면이 꺼져도 녹음이 이어지는 포그라운드 서비스 [[task-039-android-apk]]

## 배포·검증 · infra
### deploy | 배포·운영 환경
- [x] (10) 운영 DB·OAuth·nginx·pm2 2앱 가동
- [x] (10) 5분 순찰 자동복구 등록
- [x] (11) blue/green 컷오버
- [~] (11) 푸시 자동 배포(webhook)
- [ ] (11) 롤백 리허설

### verification | 실사용 검증
- [~] (11) 실기기(갤럭시 S26+) 육안 확인 [[task-033-b1-device-verification]]
- [ ] (11) 라이브 브라우저 E2E 71시나리오 실행 [[task-014-live-browser-e2e]]
- [ ] (11) 입력창 글자 크기 16px 미만 수정 적용 판단
