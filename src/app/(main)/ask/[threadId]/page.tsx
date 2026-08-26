/**
 * /ask/[threadId] — Ask Q&A 채팅 화면(task-008). params가 Next.js 16에서 Promise라
 * 서버 컴포넌트에서 await로 풀어 threadId만 클라이언트 컴포넌트로 넘긴다
 * (`recordings/[id]/page.tsx`와 동일 패턴).
 */
import AskThread from './AskThread.client'

export default async function AskThreadPage({ params }: { params: Promise<{ threadId: string }> }) {
  const { threadId } = await params
  return <AskThread threadId={threadId} />
}
