/**
 * 태그 별칭 시드 사전 — task-004 analyst 산출물1. bjj-trainning `techAliases.js`(고정
 * 도메인 45종)와 달리 VoiceVault는 도메인 불특정이라 일반 어휘 시드만 소규모로 둔다.
 *
 * canonical(값)이 해당 사용자의 실제 Tag로 존재하지 않으면 `autoTag.ts`의 alias 단계가
 * 매칭 실패로 폴백할 뿐이라 오매칭 리스크는 없다. 사용자별 별칭 테이블(TagAlias 모델)은
 * Phase 3 범위 밖(analyst 산출물1 "별칭 사전" 절).
 */
export const TAG_ALIASES: Record<string, string> = {
  미팅: '회의',
  meeting: '회의',
  컨콜: '통화',
  전화: '통화',
  투두: '할일',
  todo: '할일',
  세미나: '강의',
  lecture: '강의',
  아이디에이션: '브레인스토밍',
}
