---
project: VoiceVault
updated: 2026-08-25
tags:
  - type/context
---
# 현재 상태

## 지금 상태
✅ **Phase 0(스캐폴딩) 완료.** Developer → Reviewer(PASS) → QA(Pass) 순환 전부 통과.

- 승인된 설계 계획: `/home/brownjeon/.claude/plans/abundant-exploring-eich.md` (v5) — 플라우드노트 벤치마킹 전사·템플릿분석·지식저장소(Obsidian vault) 앱. Google OAuth+초대코드, LLM은 home-m4-api(Claude CLI 아님), 지식 API 게이트웨이로 다른 프로젝트(BJJ 등)와 느슨하게 연계, 결제(포트원)는 후반 Phase.
- [[task-001-scaffolding]]: Next.js 16+Prisma(22모델)+Google OAuth/초대코드 게이트+home-m4-api LLM 클라이언트+whisper-service 스켈레톤+에이전트팀 5인 구성 전부 완료. NFS noexec+Turbopack 심볼릭 링크 문제는 `~/.node-local/voicevault` 미러+`scripts/sync-local.sh`로 해결(TheThinker와 동일 패턴, 이후 세션은 `npm run dev`/`build`를 NFS 루트에서 그대로 실행하면 됨).
- **[HIGH, 실행 재현됨, 블로킹 아님]** `POST /api/auth/complete` 초대코드 검증에 시도 횟수 제한 없음 — 실운영 노출 전(Phase 8~10)까지 반드시 처리. 상세는 task-001의 Reviewer/QA 섹션 참조.
- git 저장소 초기화 + Gitea 원격(`http://192.168.219.154:3000/brownjeon/project_VoiceVault.git`, private) push 완료(2026-08-25, 커밋 `8034cdc`). `.gitignore`에 `/.next`(심볼릭 링크 형태 대비) 추가 반영됨.

## 다음 작업
- Phase 1(업로드+전사+화자분리+부가정보 입력) 착수.
- **사용자 액션 필요**: (1) Google Cloud Console에서 OAuth 클라이언트 발급 → `.env`의 GOOGLE_CLIENT_ID/SECRET 채우기(Owner 계정 e2e 로그인 검증에 필요), (2) home-m4-api API 키 발급(운영자 1회, `HOME-SERVER_CONFIG/docs/ai-api-integration.md` §1), (3) HuggingFace에서 `pyannote/speaker-diarization-3.1` 라이선스 동의(HF_TOKEN 발급 전 필요).
- Phase 1 스키마 변경 시 SmartCollection/ShareLink.createdBy 인덱스 누락분 함께 추가.
