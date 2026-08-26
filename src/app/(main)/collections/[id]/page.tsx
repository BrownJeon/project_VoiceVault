/**
 * /collections/[id] — 스마트 컬렉션 상세(조건 편집) + 조건에 매칭되는 녹음 목록. task-004
 * developer 담당.
 */
import CollectionDetail from './CollectionDetail.client'

export default async function CollectionDetailPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  return <CollectionDetail id={id} />
}
