/**
 * ExternalApiKey scope 매칭 — home-m4-api `app/store.py`의 `collection_in_scope()`와 동일
 * 사상(task-007 벤치마킹 대상)을 순수 함수로 옮긴 것. DB 접근 없음, AI 재호출 없음.
 *
 * 매칭 규칙(home-m4-api와 동일):
 * - `"*"`        → 항상 매치(전체 허용)
 * - `"foo.*"`    → `"foo."`로 시작하는 값과 prefix 매치(마지막 `*`만 제거 — `"foo."`는 유지)
 * - 그 외        → 정확히 같을 때만 매치
 *
 * **null/빈 배열 = 무제한(전체 허용)** — home-m4-api `get_api_key()`의 `if not scopes: scopes
 * = ["*"]` 하위호환 기본값과 동일 컨벤션(task-007 "동일 사상" 벤치마킹 지시를 문자 그대로
 * 따름). VoiceVault는 개인 녹음/지식이라는 민감도 높은 데이터를 내보내므로, 발급 시점에
 * `allowedNotebookIds`/`allowedTags`를 실제로 채우는 것은 발급자(OWNER)의 책임이다 — 이
 * 모듈은 home-m4-api와 동일하게 "비어있으면 전체 허용"으로 동작하되, 관리 UI(`/admin/keys`)
 * 쪽에서 발급 시 이 기본값의 위험성을 명확히 안내한다(Developer 진행 기록 참고, Reviewer
 * 확인 필요 항목으로 별도 표기).
 */

/** `allowed`가 null/undefined/빈 배열이면 무제한으로 취급한다(위 파일 docstring 참고). */
export function scopeAllows(value: string, allowed: readonly string[] | null | undefined): boolean {
  const scopes = allowed && allowed.length > 0 ? allowed : ['*']
  for (const scope of scopes) {
    if (scope === '*') return true
    if (scope.endsWith('.*')) {
      const prefix = scope.slice(0, -1) // 마지막 '*'만 제거 — "foo." 유지
      if (value.startsWith(prefix)) return true
    } else if (scope === value) {
      return true
    }
  }
  return false
}

/** `values` 전부가 scope를 통과해야 true(publish 시 tagNames 필터링 등에 사용). */
export function scopeAllowsAll(values: readonly string[], allowed: readonly string[] | null | undefined): boolean {
  return values.every((v) => scopeAllows(v, allowed))
}

/** `values` 중 scope를 통과하는 것만 남긴다(순서 보존). */
export function filterByScope(values: readonly string[], allowed: readonly string[] | null | undefined): string[] {
  return values.filter((v) => scopeAllows(v, allowed))
}

/**
 * Recording/KnowledgeSource 한 건의 notebookId가 `allowedNotebookIds` scope 안에 있는지
 * 판정한다. `allowedNotebookIds`가 무제한(null/빈 배열)이면 노트북 미지정(null) 항목도
 * 통과하지만, scope가 실제로 제한돼 있는데 항목에 notebookId가 없으면(어느 노트북에도
 * 안 속함) **어떤 허용 목록에도 매치할 수 없으므로 제외**한다(default-deny) — `/v1/knowledge/
 * search`·`/v1/knowledge/publish` 양쪽 모두 이 함수 하나로 판정해야 한다(task-007 "모든 코드
 * 경로에서 예외 없이 scope 체크" 요구 — 판정 로직을 두 곳에 따로 구현하지 않는다).
 */
export function notebookInScope(notebookId: string | null, allowedNotebookIds: readonly string[] | null | undefined): boolean {
  const unrestricted = !allowedNotebookIds || allowedNotebookIds.length === 0
  if (unrestricted) return true
  if (notebookId === null) return false
  return scopeAllows(notebookId, allowedNotebookIds)
}

/**
 * 한 건의 태그 이름 목록이 `allowedTags` scope를 통과하는지 판정한다. `allowedTags`가
 * 무제한이면 항상 통과(태그가 하나도 없는 항목 포함). scope가 제한돼 있으면 **태그 중
 * 최소 1개**가 scope 안에 있어야 통과(태그가 없는 항목은 이 경우 항상 제외 — default-deny).
 */
export function tagsInScope(tagNames: readonly string[], allowedTags: readonly string[] | null | undefined): boolean {
  const unrestricted = !allowedTags || allowedTags.length === 0
  if (unrestricted) return true
  return tagNames.some((t) => scopeAllows(t, allowedTags))
}

/** notebook scope AND tag scope — search/publish 공통 최종 판정 지점. */
export function itemInScope(
  item: { notebookId: string | null; tagNames: readonly string[] },
  key: { allowedNotebookIds: readonly string[] | null; allowedTags: readonly string[] | null },
): boolean {
  return notebookInScope(item.notebookId, key.allowedNotebookIds) && tagsInScope(item.tagNames, key.allowedTags)
}
