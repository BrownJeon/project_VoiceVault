/**
 * Export 버튼 — task-009 "Export: Recording 분석 결과를 Markdown/JSON으로 다운로드하는
 * API+버튼". 순수 `<a href>` 다운로드 링크다(같은 오리진 GET 네비게이션이라 세션 쿠키가
 * 자동으로 실리고, 서버가 `Content-Disposition: attachment`를 내려보내 브라우저가 SPA
 * 화면 이탈 없이 다운로드만 수행한다 — 별도 fetch+blob 처리가 필요 없다). 상태가 없는
 * 프레젠테이션 컴포넌트라 `'use client'`가 필요 없다.
 */
export default function ExportButtons({ recordingId, analysisId }: { recordingId: string; analysisId: string }) {
  const base = `/api/recordings/${recordingId}/export?analysisId=${encodeURIComponent(analysisId)}`
  return (
    <div className="flex items-center gap-2">
      <a
        href={`${base}&format=markdown`}
        className="rounded-md border border-neutral-300 bg-white px-2 py-1 text-xs font-medium text-neutral-700 hover:bg-neutral-50"
      >
        Markdown 내보내기
      </a>
      <a
        href={`${base}&format=json`}
        className="rounded-md border border-neutral-300 bg-white px-2 py-1 text-xs font-medium text-neutral-700 hover:bg-neutral-50"
      >
        JSON 내보내기
      </a>
    </div>
  )
}
