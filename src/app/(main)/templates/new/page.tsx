/**
 * /templates/new — 사용자 정의 템플릿 생성. task-015 IMP-003에서 폼 본체를
 * `_components/TemplateForm.client.tsx`로 추출하고(편집 화면과 공용), 이 파일은
 * `?from=<templateId>` 쿼리를 읽어 클라이언트로 넘기는 서버 컴포넌트가 됐다.
 *
 * `from`은 시스템 템플릿 6종처럼 편집할 수 없는 템플릿을 "복사해서 새로 만들기"로
 * 이어가기 위한 경로다. `useSearchParams` 대신 서버 `searchParams`를 쓰는 이유는
 * Suspense 경계 없이도 프리렌더가 깨지지 않게 하기 위함이다.
 */
import NewTemplate from './NewTemplate.client'

export default async function NewTemplatePage({
  searchParams,
}: {
  searchParams: Promise<{ from?: string | string[] }>
}) {
  const { from } = await searchParams
  const fromId = Array.isArray(from) ? from[0] : from
  return <NewTemplate fromId={fromId ?? null} />
}
