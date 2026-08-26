/**
 * KnowledgeSource 생성/수정 공용 입력 검증 — Reviewer REV-006 [LOW] 대응(task-006).
 * `title String`(`prisma/schema.prisma`)은 네이티브 타입 미지정이라 MariaDB 커넥터
 * 기본 `VARCHAR(191)`로 매핑된다. 라우트가 이 한도를 사전 검증하지 않으면 초과 시
 * Prisma가 던지는 DB 에러가 그대로 처리되지 않은 500으로 노출될 수 있어, 여기서
 * 우아한 400으로 먼저 거른다.
 */
export const MAX_TITLE_CHARS = 191

export function titleLengthError(title: string): string | null {
  return title.length > MAX_TITLE_CHARS ? `title은 ${MAX_TITLE_CHARS}자를 넘을 수 없습니다` : null
}
