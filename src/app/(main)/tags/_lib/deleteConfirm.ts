/**
 * 태그 삭제 확인 문구(task-015 IMP-005) — `/tags` 관리 화면이 쓴다.
 * 페이지 모듈이 아니라 `_lib`에 두는 것은 `(main)/recordings/_lib/deleteConfirm.ts`와 같은 관례
 * (문구 로직만 단위 테스트로 고정하기 위함).
 *
 * 문구가 명시해야 하는 파급 범위는 `prisma/schema.prisma`에서 실제로 확인한 것만 적는다:
 *  - `RecordingTag.tagId` → Tag `onDelete: Cascade` (schema.prisma:238)
 *  - `KnowledgeSourceTag.tagId` → Tag `onDelete: Cascade` (schema.prisma:466)
 *  즉 태그를 지우면 부착돼 있던 **연결만** 사라지고 녹음·지식소스 본체는 남는다.
 *  - `SmartCollection.filterJson`의 `tags: [tagId]`는 FK가 아니라 JSON이라 정리되지 않는다.
 *    남아 있어도 오류가 아니라 "그 조건에 매칭되는 녹음 0건"이 될 뿐이다
 *    (`api/tags/[id]/route.ts` 주석 = task-004 analyst 산출물2의 v1 결정).
 */

export interface TagUsageCounts {
  recordings: number
  knowledgeSources: number
}

export function buildTagDeleteConfirmMessage(name: string, counts: TagUsageCounts): string {
  const total = counts.recordings + counts.knowledgeSources
  const usage =
    total > 0
      ? `녹음 ${counts.recordings}개·지식소스 ${counts.knowledgeSources}개에서 이 태그가 함께 제거됩니다(녹음·지식소스 자체는 삭제되지 않습니다).`
      : '아직 아무 데도 부착되지 않은 태그입니다.'

  return [
    `"${name}" 태그를 삭제합니다.`,
    usage,
    '이 태그를 조건으로 쓰는 스마트 컬렉션이 있다면 그 조건은 매칭 0건이 됩니다.',
    '되돌릴 수 없습니다.',
    '',
    '계속할까요?',
  ].join('\n')
}
