/**
 * 마인드맵 트리 자료구조 + 안전 상한 적용 — task-009 "Mind Map + Export" 절.
 *
 * `mindmapPrompt.ts`가 LLM 응답을 ajv 스키마(재귀 `$ref: '#'`)로 구조 검증한 뒤에도, 스키마의
 * `maxItems`(형제 수)만으로는 **깊이**를 제한할 수 없다(연속 단일 자식 체인은 폭 검사를
 * 통과한다). 작은 로컬 모델(Ollama)이 폭주해 비정상적으로 깊거나 큰 트리를 만들면 렌더링
 * 컴포넌트(`MindMapPanel.tsx`)가 느려지고 `MindMap.dataJson`에 불필요하게 큰 blob이 쌓이므로,
 * 검증 통과 후 이 순수 함수로 한 번 더 깊이·형제 수·전체 노드 수를 강제로 잘라낸다
 * (developer.md 우선순위 "안정성").
 */

export interface MindMapNode {
  title: string
  children: MindMapNode[]
}

export const MINDMAP_MAX_DEPTH = 5
export const MINDMAP_MAX_CHILDREN = 10
export const MINDMAP_MAX_NODES = 200
export const MINDMAP_TITLE_MAX_LEN = 200

/** 깊이·형제 수·전체 노드 수 상한을 적용한 새 트리를 반환한다(원본을 변형하지 않음).
 *  상한을 넘는 자식은 조용히 잘라낸다 — 사용자에게 에러를 보이기보다 잘린 트리를
 *  그대로 보여주는 편이 (재생성 대비) 낫다는 판단(analyst 부재로 developer 판단,
 *  Reviewer 확인 필요). */
export function capMindMapTree(root: MindMapNode): MindMapNode {
  let nodeCount = 0

  function walk(node: MindMapNode, depth: number): MindMapNode {
    nodeCount++
    const rawTitle = typeof node?.title === 'string' ? node.title.trim() : ''
    const title = (rawTitle || '(제목 없음)').slice(0, MINDMAP_TITLE_MAX_LEN)

    // depth는 0-indexed(루트=0)이고 MINDMAP_MAX_DEPTH는 "전체 레벨 수" 기준이다 —
    // depth가 MINDMAP_MAX_DEPTH - 1(= 허용되는 마지막 레벨)에 도달한 노드는 자식을
    // 더 갖지 못하게 여기서 끊어야 총 레벨 수가 정확히 MINDMAP_MAX_DEPTH를 넘지
    // 않는다(`depth >= MINDMAP_MAX_DEPTH`로 늦게 끊으면 그 노드 자신이 이미 한 레벨
    // 더 내려간 뒤라 총 레벨이 1개 초과한다 — 단위테스트로 실측한 off-by-one).
    if (depth >= MINDMAP_MAX_DEPTH - 1 || nodeCount >= MINDMAP_MAX_NODES) {
      return { title, children: [] }
    }

    const rawChildren = Array.isArray(node?.children) ? node.children : []
    const children: MindMapNode[] = []
    for (const child of rawChildren.slice(0, MINDMAP_MAX_CHILDREN)) {
      if (nodeCount >= MINDMAP_MAX_NODES) break
      children.push(walk(child, depth + 1))
    }
    return { title, children }
  }

  return walk(root, 0)
}
