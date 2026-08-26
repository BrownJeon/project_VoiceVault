/**
 * `buildSnippet` 단위 테스트 — `src/app/api/search/_lib/__tests__/query.test.ts`에서
 * 이전됨(task-011 [MEDIUM] 항목7, buildSnippet을 `src/lib/search/snippet.ts` 공유
 * 위치로 옮긴 데 맞춰 테스트도 함께 이동).
 */
import { buildSnippet } from '../snippet'

describe('buildSnippet — 특수문자 포함 전사에서도 안전하게 스니펫 생성', () => {
  test('따옴표·퍼센트가 섞인 전사에서도 매치 지점 주변을 정상적으로 잘라낸다', () => {
    const full = '가격은 "특가 50% 할인"이라고 말했고 그 다음 회의로 넘어갔다.'
    const snippet = buildSnippet(full, ['회의'], 10)
    expect(snippet).not.toBeNull()
    expect(snippet).toContain('회의')
  })

  test('토큰이 전사에 없으면 앞부분을 잘라 반환한다(예외 없음)', () => {
    const snippet = buildSnippet('전혀 다른 내용의 전사입니다.', ['존재하지않는토큰'], 10)
    expect(snippet).not.toBeNull()
  })

  test('fullText가 null/undefined면 null 반환', () => {
    expect(buildSnippet(null, ['a'])).toBeNull()
    expect(buildSnippet(undefined, ['a'])).toBeNull()
  })
})
