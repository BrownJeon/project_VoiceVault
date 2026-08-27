---
tags:
  - type/board
---
# 칸반 보드

## Backlog
- Phase 9 실 PG 연동(사용자의 PG 계약·사업자 등록 완료 후 별도 라운드)
- Phase 10 폴리싱·배포

## Todo

- **[다음] 전 엔티티 수정·삭제(CRUD) 완결성 개선 — IMP-001~007** → [[task-015-crud-completeness]]
  - 사용자 요구: "전사데이터·템플릿·지식소스 등 모든 항목 수정·삭제 가능해야 함"
  - HIGH 3건(녹음 삭제 API+UI 신설 / 템플릿 수정·삭제 UI / 지식소스 상세·수정·삭제 UI), MEDIUM 3건, LOW 1건
  - 착수 조건: 다른 세션 마무리 작업 종료 후
- 라이브 브라우저 E2E 전수 검증(52개 시나리오, 11개 파트) → [[task-014-live-browser-e2e]]
  - **task-015 완료 후 진행**(A안 — 개선된 화면까지 한 번에 검증해 재테스트 중복 제거)

## Doing

## Review

## Done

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
