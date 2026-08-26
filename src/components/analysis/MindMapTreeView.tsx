/**
 * 마인드맵 트리 렌더러 — task-009 "렌더링 UI(간단한 트리 컴포넌트)". 상태·훅이 없는
 * 순수 프레젠테이션 컴포넌트라 `'use client'` 선언이 없다 — 클라이언트 컴포넌트
 * (`MindMapPanel.tsx`)와 서버 컴포넌트(`/shared/[token]/page.tsx`) 양쪽에서 그대로
 * 재사용한다.
 */
export interface MindMapTreeNode {
  title: string
  children: MindMapTreeNode[]
}

export default function MindMapTreeView({ node, depth = 0 }: { node: MindMapTreeNode; depth?: number }) {
  const children = Array.isArray(node?.children) ? node.children : []
  return (
    <div className={depth === 0 ? 'flex flex-col gap-1' : 'ml-4 flex flex-col gap-1 border-l border-neutral-200 pl-3'}>
      <p className={depth === 0 ? 'text-sm font-semibold text-neutral-900' : 'text-sm text-neutral-700'}>
        {node?.title || '(제목 없음)'}
      </p>
      {children.length > 0 && (
        <div className="flex flex-col gap-1">
          {children.map((child, i) => (
            <MindMapTreeView key={i} node={child} depth={depth + 1} />
          ))}
        </div>
      )}
    </div>
  )
}
