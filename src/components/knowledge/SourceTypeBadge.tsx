/**
 * KnowledgeSource 출처 신뢰도 배지 — task-006 analyst 산출물2 표 그대로.
 * 신뢰도 = "출처 추적 가능성(traceability)"이지 내용 진위 판정이 아니다(analyst
 * 원칙 — 시스템은 내용을 판정하지 않고 표기만 한다). 4종 전부 방어적으로 처리하되,
 * Phase 5 생성 경로는 MANUAL/FILE_UPLOAD 2종만 실제로 노출된다(URL/EXTERNAL_PUBLISH는
 * 각각 Phase 5 스키마 forward-compat/Phase 6 범위).
 */

interface Props {
  sourceType: string
  originRef?: string | null
}

const STYLE_BY_TYPE: Record<string, { label: string; className: string }> = {
  MANUAL: { label: '직접 입력', className: 'bg-gray-100 text-gray-600' },
  FILE_UPLOAD: { label: '파일', className: 'bg-sky-100 text-sky-700' },
  URL: { label: '웹', className: 'bg-emerald-100 text-emerald-700' },
  EXTERNAL_PUBLISH: { label: '연동', className: 'bg-violet-100 text-violet-700' },
}

function urlHostname(url: string): string {
  try {
    return new URL(url).hostname
  } catch {
    return url
  }
}

export default function SourceTypeBadge({ sourceType, originRef }: Props) {
  const style = STYLE_BY_TYPE[sourceType] ?? { label: sourceType, className: 'bg-gray-100 text-gray-600' }

  return (
    <span className="inline-flex items-center gap-1.5">
      <span className={`rounded-full px-2 py-0.5 text-xs font-medium ${style.className}`}>{style.label}</span>
      {originRef && sourceType === 'URL' && (
        <a
          href={originRef}
          target="_blank"
          rel="noopener noreferrer"
          className="text-xs text-neutral-500 hover:underline"
        >
          {urlHostname(originRef)}
        </a>
      )}
      {originRef && sourceType !== 'URL' && <span className="text-xs text-neutral-500">{originRef}</span>}
    </span>
  )
}
