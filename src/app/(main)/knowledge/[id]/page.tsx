/**
 * /knowledge/[id] — 지식소스 상세·수정·삭제(task-015 IMP-004). `notebooks/[id]`·
 * `templates/[id]`와 동일하게 서버 컴포넌트는 `params`만 풀어 넘긴다.
 */
import KnowledgeDetail from './KnowledgeDetail.client'

export default async function KnowledgeDetailPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  return <KnowledgeDetail id={id} />
}
