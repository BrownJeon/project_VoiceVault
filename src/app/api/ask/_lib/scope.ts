/**
 * Ask Q&A 검색 범위(scope) 파싱 + KB search `filter` 변환 — `src/app/api/ask/**` 라우트
 * 끼리만 쓰는 헬퍼라 `_lib/`에 둔다(`collections/_lib/filter.ts`와 동일 관례).
 *
 * scope는 세 종류: ALL(제한 없음) / NOTEBOOK(해당 노트북 소속만) / RECORDING(해당 녹음만).
 * NOTEBOOK·RECORDING은 요청자 소유가 맞는지 항상 DB로 재확인한다(다른 사용자의 id를
 * 넣어 scope를 넓히는 시도 방지 — `knowledge/search`의 §A/§B scope 검증과 같은 원칙).
 */
import { prisma } from '@/lib/db'

export type AskScope = { type: 'ALL' } | { type: 'NOTEBOOK'; id: string } | { type: 'RECORDING'; id: string }

export type ResolveScopeResult = { ok: true; scope: AskScope } | { ok: false; error: string }

export async function resolveAskScope(raw: unknown, userId: string): Promise<ResolveScopeResult> {
  if (raw === undefined || raw === null) return { ok: true, scope: { type: 'ALL' } }
  if (typeof raw !== 'object' || Array.isArray(raw)) {
    return { ok: false, error: 'scope는 object여야 합니다' }
  }

  const type = (raw as Record<string, unknown>).type
  const idRaw = (raw as Record<string, unknown>).id

  if (type === 'ALL') return { ok: true, scope: { type: 'ALL' } }

  if (type === 'NOTEBOOK') {
    const id = typeof idRaw === 'string' ? idRaw.trim() : ''
    if (!id) return { ok: false, error: 'scope.id가 필요합니다' }
    const notebook = await prisma.notebook.findUnique({ where: { id } })
    if (!notebook || notebook.userId !== userId) return { ok: false, error: 'scope.id가 올바르지 않습니다' }
    return { ok: true, scope: { type: 'NOTEBOOK', id } }
  }

  if (type === 'RECORDING') {
    const id = typeof idRaw === 'string' ? idRaw.trim() : ''
    if (!id) return { ok: false, error: 'scope.id가 필요합니다' }
    const recording = await prisma.recording.findUnique({ where: { id } })
    if (!recording || recording.userId !== userId) return { ok: false, error: 'scope.id가 올바르지 않습니다' }
    return { ok: true, scope: { type: 'RECORDING', id } }
  }

  return { ok: false, error: "scope.type은 'ALL'|'NOTEBOOK'|'RECORDING'이어야 합니다" }
}

/** `kbClient.kbSearch()`의 `filter`로 그대로 전달 — `kbChunk.ts`가 업서트 시 심어둔
 *  metadata 필드(`notebookId`/`recordingId`)와 정확히 매칭돼야 한다. NOTEBOOK scope는
 *  KnowledgeSource 청크(metadata.notebookId도 갖고 있음)와 Recording 청크 양쪽에 모두
 *  매치되고, RECORDING scope는 Recording 청크에만 매치된다(KnowledgeSource 청크에는
 *  `recordingId` 필드 자체가 없으므로 자연히 제외됨). */
export function scopeToKbFilter(scope: AskScope): Record<string, unknown> | undefined {
  if (scope.type === 'ALL') return undefined
  if (scope.type === 'NOTEBOOK') return { notebookId: scope.id }
  return { recordingId: scope.id }
}
