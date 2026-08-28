/**
 * 목록으로 돌아가는 링크 — task-023 항목5.
 *
 * 등록/생성 화면(`/recordings/upload`, `/templates/new`, `/collections/new`,
 * `/knowledge/new`)에는 저장·취소 말고 "그냥 목록으로 돌아가기" 수단이 없어서,
 * 모바일에서 상단 네비게이션까지 스크롤을 올려야 했다.
 *
 * 상태·이벤트가 없는 순수 프레젠테이션 컴포넌트라 `'use client'`를 붙이지 않는다 —
 * 서버 컴포넌트(`templates/new/page.tsx`)와 클라이언트 컴포넌트 양쪽에서 그대로 쓴다.
 *
 * `min-h-11 min-w-11`(= 44×44px)은 모바일 터치 대상 최소 크기다. 시각적으로는 작은
 * 텍스트 링크지만 히트 영역은 44px를 넘게 잡고, `-ml-2`로 좌측 패딩만큼 되밀어
 * 아래 제목과 왼쪽 정렬이 어긋나 보이지 않게 한다.
 */
import Link from 'next/link'

export default function BackLink({ href, label }: { href: string; label: string }) {
  return (
    <Link
      href={href}
      className="-ml-2 inline-flex min-h-11 min-w-11 items-center gap-1.5 self-start rounded-md px-2 text-sm font-medium text-fg-muted hover:bg-surface-muted hover:text-fg"
    >
      <span aria-hidden="true">←</span>
      {label}
    </Link>
  )
}
