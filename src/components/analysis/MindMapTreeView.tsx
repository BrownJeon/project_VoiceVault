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

function TreeNode({ node, depth }: { node: MindMapTreeNode; depth: number }) {
  const children = Array.isArray(node?.children) ? node.children : []
  return (
    <div className={depth === 0 ? 'flex flex-col gap-1' : 'ml-4 flex flex-col gap-1 border-l border-border pl-3'}>
      {/* `max-w-[32rem]`은 가로 스크롤 폭 폭주 방지용이다 — 부모가 `w-max`라 제목 하나가
          길면 스크롤 영역이 그만큼 넓어진다. 읽기 좋은 줄 길이에서 끊고 줄바꿈시킨다. */}
      <p
        className={`max-w-[32rem] break-words text-sm ${
          depth === 0 ? 'font-semibold text-fg' : 'text-fg-muted'
        }`}
      >
        {node?.title || '(제목 없음)'}
      </p>
      {children.length > 0 && (
        <div className="flex flex-col gap-1">
          {children.map((child, i) => (
            <TreeNode key={i} node={child} depth={depth + 1} />
          ))}
        </div>
      )}
    </div>
  )
}

/**
 * task-023 B-6 — 깊이 한 단계마다 `ml-4`+`pl-3`(28px)씩 들여쓰므로 깊은 트리는 412px를
 * 넘긴다. 트리 자체를 **스크롤 컨테이너 안에 가둬** body가 가로로 스크롤되지 않게 한다.
 * 호출부 3곳(`MindMapPanel`·`AnalysisResultPanel` 고아 마인드맵·`/shared/[token]`)에
 * 각각 다는 대신 여기 한 곳에 두면 새 호출부가 생겨도 빠뜨릴 수 없다.
 *
 * 재귀는 내부 `TreeNode`로 분리했다 — 재귀 호출마다 스크롤 컨테이너가 중첩되면 안 된다.
 * `w-max`는 자식이 컨테이너 폭에 눌려 줄바꿈되는 대신 자연 폭을 갖고 넘치게 해,
 * `overflow-x-auto`가 실제로 스크롤되게 만든다(없으면 트리가 찌그러진다).
 */
export default function MindMapTreeView({ node, depth = 0 }: { node: MindMapTreeNode; depth?: number }) {
  return (
    <div className="overflow-x-auto">
      <div className="w-max min-w-full">
        <TreeNode node={node} depth={depth} />
      </div>
    </div>
  )
}
