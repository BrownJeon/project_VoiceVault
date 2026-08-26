/**
 * /notebooks/[id] — 노트북 상세(이름 변경/삭제) + 소속 녹음 목록. task-004 developer 담당
 * UI 범위(`notebooks/[id]`만 — 목록 화면은 이번 Phase 범위 밖, 노트북 생성/조회는
 * `/api/notebooks` API로 우선 제공한다).
 */
import NotebookDetail from './NotebookDetail.client'

export default async function NotebookDetailPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  return <NotebookDetail id={id} />
}
