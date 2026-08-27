/**
 * MOC(Map of Content) 빌더 — task-005 analyst 산출물5 "전량 재생성 + 고아 스윕(멱등)" 그대로.
 * 증분 갱신을 기각한 이유(analyst): 마커 파싱·기존 파일 상태 의존은 드리프트·파싱 실패
 * 모드를 만든다. 출력이 DB 상태의 순수 함수가 되어야 같은 DB면 바이트 동일(스냅샷
 * 테스트 가능)하고 멱등성이 구조적으로 보장된다.
 *
 * 순수 렌더러(`buildMocContent`)와 DB 연동 래퍼(`mocBuilder(userId)`)로 나뉜다 —
 * `noteBuilder.ts`와 동일 원칙.
 */
import path from 'node:path'
import fs from 'node:fs/promises'
import { prisma } from '@/lib/db'
import { slugFile, slugTag, resolveSlugCollisions, assertSafeIdSegment } from './slug'
import { resolveVaultPath } from './paths'
import { writeFileIfChanged, listDirFiles } from './fsUtil'
import { formatKstDateOnly } from './kstDate'
import { withUserLock } from './userLock'

function yamlQuote(s: string): string {
  const escaped = s.replace(/\\/g, '\\\\').replace(/"/g, '\\"')
  return `"${escaped}"`
}

export interface MocNoteEntry {
  recordingId: string
  title: string
  createdAt: Date
  /** 최신 DONE 분석의 Template.name — 없으면(이론상 발생 안 함) null. */
  latestTemplateName: string | null
}

export interface MocNotebookInput {
  id: string
  name: string
}

/** 순수 렌더러 — analyst 산출물5 기대 산출과 바이트 단위로 비교하는 단위 테스트 대상. */
export function buildMocContent(notebook: MocNotebookInput, entries: MocNoteEntry[]): string {
  const sorted = [...entries].sort((a, b) => {
    const dt = b.createdAt.getTime() - a.createdAt.getTime()
    if (dt !== 0) return dt
    return a.recordingId < b.recordingId ? -1 : a.recordingId > b.recordingId ? 1 : 0
  })

  const lines: string[] = ['---']
  lines.push(`title: ${yamlQuote(notebook.name)}`)
  lines.push(`notebookId: ${notebook.id}`)
  lines.push('tags:')
  lines.push('  - type/moc')
  const nbTag = slugTag(notebook.name)
  if (nbTag) lines.push(`  - notebook/${nbTag}`)
  lines.push('---')
  lines.push('')
  lines.push(`# ${notebook.name}`)
  lines.push('')
  lines.push('## 녹음')
  lines.push('')

  if (sorted.length === 0) {
    lines.push('_아직 노트가 없습니다._')
  } else {
    for (const e of sorted) {
      // Reviewer REV-005 [MEDIUM] 대응 — id는 slugFile을 거치지 않으므로 별도로 "안전한
      // 경로 세그먼트" 불변식을 검증한다(현재는 항상 Prisma cuid지만, 이 함수는 export된
      // 순수 함수라 향후 다른 호출부가 이 불변식을 깨뜨릴 수 있다는 것이 Reviewer 지적).
      const basename = `${slugFile(e.title)}-${assertSafeIdSegment(e.recordingId, 'recordingId')}`
      const suffix = e.latestTemplateName ? ` · ${e.latestTemplateName}` : ''
      lines.push(`- [[${basename}|${e.title}]] — ${formatKstDateOnly(e.createdAt)}${suffix}`)
    }
  }

  return `${lines.join('\n')}\n`
}

/**
 * 해당 사용자의 모든 노트북 MOC를 재생성하고, 기대 파일명 집합에 없는 `_MOC/*.md`를
 * 삭제한다(고아 스윕 — 노트북 개명 시 옛 slug 파일 자동 정리, analyst 산출물5
 * "developer 별도 방침 불필요"). `_Inbox`는 MOC 없음(v1).
 *
 * Reviewer REV-005 [HIGH] 대응 — 같은 userId에 대한 동시 호출을 `withUserLock`으로
 * 직렬화한다. "조회→전량쓰기→고아스윕" 시퀀스 전체가 한 번에 하나씩만 실행되므로,
 * 늦게 시작한 호출이 stale DB 스냅샷 기준으로 다른 호출이 방금 쓴 정상 파일을 고아로
 * 오판해 지우는 race가 사라진다(`noteBuilder(recordingId)`가 매 Analysis DONE마다
 * 이 함수를 함께 호출하도록 확장해 넓어진 race window 포함).
 */
export async function mocBuilder(userId: string): Promise<void> {
  return withUserLock(`moc:${userId}`, () => mocBuilderUnlocked(userId))
}

async function mocBuilderUnlocked(userId: string): Promise<void> {
  const user = await prisma.user.findUnique({ where: { id: userId }, select: { role: true } })
  if (!user || user.role !== 'OWNER') return

  const notebooks = await prisma.notebook.findMany({ where: { userId }, select: { id: true, name: true } })
  if (notebooks.length === 0) {
    // 노트북이 하나도 없으면 기존 MOC 전부가 고아 — 스윕만 수행하고 종료.
    const mocDir = resolveVaultPath(userId, '_MOC')
    const existing = await listDirFiles(mocDir)
    for (const name of existing) {
      await fs.rm(path.join(mocDir, name), { force: true }).catch(() => {})
    }
    return
  }

  const folderMap = resolveSlugCollisions(notebooks)

  const recordings = await prisma.recording.findMany({
    where: { userId, notebookId: { not: null }, analyses: { some: { status: 'DONE' } } },
    select: {
      id: true,
      title: true,
      createdAt: true,
      notebookId: true,
      analyses: {
        where: { status: 'DONE' },
        orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
        select: { template: { select: { name: true } } },
      },
    },
  })

  const byNotebook = new Map<string, MocNoteEntry[]>()
  for (const r of recordings) {
    if (!r.notebookId) continue
    const latest = r.analyses[r.analyses.length - 1]
    const entry: MocNoteEntry = {
      recordingId: r.id,
      title: r.title,
      createdAt: r.createdAt,
      latestTemplateName: latest ? latest.template.name : null,
    }
    const list = byNotebook.get(r.notebookId)
    if (list) list.push(entry)
    else byNotebook.set(r.notebookId, [entry])
  }

  const expectedFiles = new Set<string>()
  for (const nb of notebooks) {
    const folderName = folderMap.get(nb.id)
    if (!folderName) continue
    const entries = byNotebook.get(nb.id) ?? []
    const content = buildMocContent({ id: nb.id, name: nb.name }, entries)
    const filePath = resolveVaultPath(userId, '_MOC', `${folderName}.md`)
    expectedFiles.add(filePath)
    await writeFileIfChanged(filePath, content)
  }

  const mocDir = resolveVaultPath(userId, '_MOC')
  const existing = await listDirFiles(mocDir)
  for (const name of existing) {
    const full = path.join(mocDir, name)
    if (!expectedFiles.has(full)) await fs.rm(full, { force: true }).catch(() => {})
  }
}
