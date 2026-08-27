/**
 * /templates/[id] — 템플릿 상세·편집·삭제(task-015 IMP-003). `notebooks/[id]`와 동일하게
 * 서버 컴포넌트가 `params`만 풀어 클라이언트 컴포넌트로 넘긴다.
 */
import TemplateDetail from './TemplateDetail.client'

export default async function TemplateDetailPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  return <TemplateDetail id={id} />
}
