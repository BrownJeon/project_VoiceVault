/**
 * 분석 결과 문서 뷰 — task-042. `Analysis.resultJson`을 날 JSON(`<pre>`) 대신 제목·글머리표·
 * 라벨로 그린다.
 *
 * 상태·훅이 없는 순수 프레젠테이션 컴포넌트라 `'use client'` 선언이 없다 —
 * `MindMapTreeView.tsx`와 같은 이유·같은 위치: 클라이언트 컴포넌트
 * (`recording/AnalysisResultPanel.tsx`)와 서버 컴포넌트(`/shared/[token]/page.tsx`)
 * 양쪽에서 그대로 재사용할 수 있어야 한다.
 *
 * **HTML 주입 경로가 없다**(task-042 §4-1). 분석 결과는 LLM 산출물이고 그 뿌리는 사용자
 * 전사라 `summary`에 `<img src=x onerror=…>` 같은 문자열이 실릴 수 있다 —
 * `share/htmlSanitize.ts` 헤더가 적어 둔 위험 모델 그대로다. 여기서는 키·값이 전부 JSX
 * **텍스트 자식**으로만 들어가므로 React가 이스케이프하고, 값으로 `href` 같은 속성을
 * 만드는 곳이 없어 스킴 검사도 필요 없다. 이 파일에 innerHTML 주입 API 를 들이면 그 보장이
 * 깨진다 — 앱 전체에서 그 API 의 **실사용처는 `ShareDialog.tsx` 한 곳뿐**이어야 한다.
 *
 * 구조 규칙(무엇이 heading 이고 무엇이 bullet 인가)은 이 파일에 없다 —
 * `lib/export/analysisDoc.ts`의 `buildAnalysisDoc` 한 곳에만 있고, 내보내기 Markdown
 * 파일도 같은 함수를 쓴다. 화면과 파일이 갈라질 수 없는 것은 그 덕분이다.
 */
import { buildAnalysisDoc, type DocNode } from '@/lib/export/analysisDoc'

/** "없음"은 누락이 아니라 값이 없다는 상태다 — 흐린 색으로 그려 구분한다. */
function EmptyMark() {
  return <span className="text-fg-subtle">(없음)</span>
}

function renderNode(node: DocNode, key: number) {
  switch (node.kind) {
    case 'heading': {
      // DocNode level 2~6 → h4~h6. 두 사용처 모두 h3 다음 자리라 h4에서 시작한다
      // (녹음 패널: section h2 → 분석 이력 h3 / `/shared/[token]`: 카드 h2 → "분석 결과" h3).
      // Markdown 과 마찬가지로 6에서 캡되므로 7단계 이상 중첩은 같은 레벨로 평탄해진다.
      // level 은 전 범위를 여기서 받는다 — task-042 2차에서 object 배열 항목이 depth+2 로
      // 내려와 최상위 배열이 level 2 를 쓰게 됐지만, `<= 2` 분기가 그대로 받는다.
      if (node.level <= 2) {
        return (
          <h4 key={key} className="mt-3 text-sm font-semibold break-words text-fg first:mt-0">
            {node.text}
          </h4>
        )
      }
      if (node.level === 3) {
        return (
          <h5 key={key} className="mt-2 text-sm font-medium break-words text-fg">
            {node.text}
          </h5>
        )
      }
      return (
        <h6 key={key} className="mt-2 text-xs font-semibold break-words text-fg-muted">
          {node.text}
        </h6>
      )
    }
    case 'field':
      return (
        <p key={key} className="break-words whitespace-pre-wrap">
          <span className="font-medium">{node.label}</span>: {node.value ?? <EmptyMark />}
        </p>
      )
    case 'bullets':
      return (
        <ul key={key} className="list-disc space-y-0.5 pl-5">
          {node.items.map((item, i) => (
            <li key={i} className="break-words whitespace-pre-wrap">
              {item ?? <EmptyMark />}
            </li>
          ))}
        </ul>
      )
    case 'paragraph':
      return (
        <p key={key} className="break-words whitespace-pre-wrap">
          {node.text}
        </p>
      )
    case 'empty':
      return (
        <p key={key} className="text-fg-subtle">
          (없음)
        </p>
      )
  }
}

/**
 * DocNode 에는 고유 id 가 없고 리스트는 렌더 중 재정렬되지 않는 정적 목록이라 index key 를
 * 쓴다(`MindMapTreeView`와 동일).
 */
export default function AnalysisDocView({ value }: { value: unknown }) {
  const nodes = buildAnalysisDoc(value)
  return (
    <div className="mt-2 flex flex-col gap-1.5 rounded-md bg-surface-muted p-3 text-sm text-fg">
      {nodes.map((node, i) => renderNode(node, i))}
    </div>
  )
}
