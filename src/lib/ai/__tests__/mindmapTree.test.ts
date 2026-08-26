/**
 * `capMindMapTree` — 깊이·형제 수·전체 노드 수 상한 강제 검증(task-009 "안전성" 절,
 * `mindmapTree.ts` 헤더 주석 참고).
 */
import { capMindMapTree, MINDMAP_MAX_DEPTH, MINDMAP_MAX_CHILDREN, MINDMAP_MAX_NODES, type MindMapNode } from '../mindmapTree'

function chain(depth: number): MindMapNode {
  let node: MindMapNode = { title: `leaf`, children: [] }
  for (let i = depth - 1; i >= 0; i--) {
    node = { title: `level-${i}`, children: [node] }
  }
  return node
}

function depthOf(node: MindMapNode): number {
  if (node.children.length === 0) return 1
  return 1 + Math.max(...node.children.map(depthOf))
}

function countNodes(node: MindMapNode): number {
  return 1 + node.children.reduce((sum, c) => sum + countNodes(c), 0)
}

describe('capMindMapTree — 정상 트리는 그대로 통과', () => {
  test('작은 트리는 변형 없이 그대로 반환한다', () => {
    const tree: MindMapNode = {
      title: '루트',
      children: [
        { title: '자식1', children: [{ title: '손자1', children: [] }] },
        { title: '자식2', children: [] },
      ],
    }
    expect(capMindMapTree(tree)).toEqual(tree)
  })
})

describe('capMindMapTree — 깊이 상한', () => {
  test(`${MINDMAP_MAX_DEPTH}단계를 초과하는 체인은 잘린다`, () => {
    const deep = chain(MINDMAP_MAX_DEPTH + 10)
    const capped = capMindMapTree(deep)
    expect(depthOf(capped)).toBeLessThanOrEqual(MINDMAP_MAX_DEPTH)
  })
})

describe('capMindMapTree — 형제 수 상한', () => {
  test(`한 노드의 자식이 ${MINDMAP_MAX_CHILDREN}개를 초과하면 잘린다`, () => {
    const wide: MindMapNode = {
      title: '루트',
      children: Array.from({ length: MINDMAP_MAX_CHILDREN + 20 }, (_, i) => ({ title: `자식${i}`, children: [] })),
    }
    const capped = capMindMapTree(wide)
    expect(capped.children.length).toBe(MINDMAP_MAX_CHILDREN)
  })
})

describe('capMindMapTree — 전체 노드 수 상한', () => {
  test(`폭·깊이가 모두 큰 트리도 전체 노드 수가 ${MINDMAP_MAX_NODES}개를 넘지 않는다`, () => {
    // 각 레벨마다 MINDMAP_MAX_CHILDREN개씩 자식을 두는 균형 트리 — 상한 없이는
    // 수백~수천 개 노드가 될 수 있다.
    function makeWideDeep(depth: number): MindMapNode {
      if (depth <= 0) return { title: 'leaf', children: [] }
      return {
        title: `node-${depth}`,
        children: Array.from({ length: MINDMAP_MAX_CHILDREN }, () => makeWideDeep(depth - 1)),
      }
    }
    const huge = makeWideDeep(MINDMAP_MAX_DEPTH + 2)
    const capped = capMindMapTree(huge)
    expect(countNodes(capped)).toBeLessThanOrEqual(MINDMAP_MAX_NODES)
  })
})

describe('capMindMapTree — 방어적 정규화', () => {
  test('title이 없거나 문자열이 아니면 대체 문구를 넣는다', () => {
    const node = { title: undefined, children: [] } as unknown as MindMapNode
    expect(capMindMapTree(node).title).toBe('(제목 없음)')
  })

  test('title 공백만 있으면 대체 문구를 넣는다', () => {
    expect(capMindMapTree({ title: '   ', children: [] }).title).toBe('(제목 없음)')
  })

  test('title은 앞뒤 공백을 다듬는다', () => {
    expect(capMindMapTree({ title: '  제목  ', children: [] }).title).toBe('제목')
  })

  test('children이 배열이 아니면 빈 배열로 취급한다', () => {
    const node = { title: 'x', children: null } as unknown as MindMapNode
    expect(capMindMapTree(node).children).toEqual([])
  })

  test('원본 객체를 변형하지 않는다', () => {
    const original: MindMapNode = { title: '  x  ', children: [] }
    capMindMapTree(original)
    expect(original.title).toBe('  x  ')
  })
})
