/**
 * /recordings/[id] — 전사 진행률 폴링 + 결과 화면(task-002). params가 Next.js 16에서
 * Promise라 서버 컴포넌트에서 await로 풀어 id만 클라이언트 컴포넌트로 넘긴다(폴링은
 * 클라이언트에서만 가능).
 */
import RecordingDetail from './RecordingDetail.client'

export default async function RecordingDetailPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  return <RecordingDetail id={id} />
}
