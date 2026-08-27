/**
 * `.base`(Obsidian Bases) 빌더 — task-005 analyst 산출물6 "SmartCollection.filterJson →
 * .base 매핑" 그대로. `mocBuilder`와 동일하게 전량 재생성+고아 스윕(userId 스코프).
 *
 * **미검증 문법 주의**(analyst "검증 상태 플래그" — Reviewer/QA 인계 시 반드시 전달):
 * `file.hasTag(...)`·`'note.x == "y"'`·최상위 `filters:`·`views[].order`는 로컬
 * `agent-vault/10-Flow/tasks.base`로 실증됨. 하지만 `or:` 중첩·`date()`·`.contains()`는
 * Obsidian 공식 문법이되 이 워크스페이스에서 실앱으로 확인된 적이 없다 — developer
 * 실행 환경에는 Obsidian이 없어 이번 구현에서도 실앱 검증을 하지 못했다(분석가가 제시한
 * "완전 예시" 기대 출력과 바이트 단위로 일치하도록 구현하는 것까지만 이번 범위). 사용자가
 * 실제 Obsidian에서 `dateFrom`/`dateTo`/`speakerName`/다중 태그(ANY, 2개 이상) 조건의
 * `.base` 파일이 기대대로 필터링되는지 1회 확인해야 한다 — 안 되면 해당 절을 생략하고
 * 상단에 `#` 주석으로 "미반영 조건: …"을 남기는 폴백으로 전환할 것(analyst 산출물6).
 */
import path from 'node:path'
import fs from 'node:fs/promises'
import { prisma } from '@/lib/db'
import { slugTag, resolveSlugCollisions } from './slug'
import { resolveVaultPath } from './paths'
import { writeFileIfChanged, listDirFiles } from './fsUtil'
import { withUserLock } from './userLock'

function dqEscape(s: string): string {
  return s.replace(/\\/g, '\\\\').replace(/"/g, '\\"')
}

/** `filterJson` 저장 형태(`src/app/api/collections/_lib/filter.ts`의 `SmartCollectionFilter`와
 *  동일 shape) — vault 계층이 API 라우트 헬퍼를 직접 import하지 않도록 로컬로 다시 선언한다
 *  (레이어 분리: `src/lib/vault`가 `src/app/api/**`에 의존하지 않게). */
export interface BaseFilterInput {
  tags?: string[]
  tagsMode?: 'ANY' | 'ALL'
  category?: string
  notebookId?: string
  dateFrom?: string
  dateTo?: string
  speakerName?: string
}

function addOneDayDateOnly(dateStr: string): string {
  const [y, m, d] = dateStr.split('-').map(Number)
  const dt = new Date(Date.UTC(y, m - 1, d))
  dt.setUTCDate(dt.getUTCDate() + 1)
  return `${dt.getUTCFullYear()}-${String(dt.getUTCMonth() + 1).padStart(2, '0')}-${String(dt.getUTCDate()).padStart(2, '0')}`
}

/**
 * 순수 렌더러 — analyst 산출물6 "완전 예시"와 바이트 단위로 비교하는 단위 테스트 대상.
 * `resolvedTagStrings`는 이미 `filterJson.tags`(Tag.id 배열)를 DB 조회 후 산출물1 규칙으로
 * 문자열로 변환·삭제된 tagId 생략까지 끝낸 값이어야 한다(호출측 책임 — `baseBuilder`
 * 참고).
 */
export function buildBaseContent(collectionName: string, filter: BaseFilterInput, resolvedTagStrings: string[]): string {
  const and: string[] = ['file.hasTag("type/recording")']

  if (resolvedTagStrings.length === 1) {
    and.push(`file.hasTag("${dqEscape(resolvedTagStrings[0])}")`)
  } else if (resolvedTagStrings.length > 1) {
    if (filter.tagsMode === 'ALL') {
      for (const t of resolvedTagStrings) and.push(`file.hasTag("${dqEscape(t)}")`)
    } else {
      // ANY + 2개 이상 — analyst 산출물6 "or: 블록에 나열"(미실증, 파일 상단 docstring 참고).
      const orLines = resolvedTagStrings.map((t) => `        - file.hasTag("${dqEscape(t)}")`).join('\n')
      and.push(`or:\n${orLines}`)
    }
  }

  if (filter.category) {
    and.push(`file.hasTag("template/${dqEscape(filter.category)}")`)
  }
  if (filter.notebookId) {
    and.push(`'note.notebookId == "${dqEscape(filter.notebookId)}"'`)
  }
  if (filter.dateFrom) {
    and.push(`'note.created >= date("${filter.dateFrom}")'`)
  }
  if (filter.dateTo) {
    and.push(`'note.created < date("${addOneDayDateOnly(filter.dateTo)}")'`)
  }
  if (filter.speakerName) {
    and.push(`'note.speakers.contains("${dqEscape(filter.speakerName)}")'`)
  }

  const lines: string[] = []
  lines.push('filters:')
  lines.push('  and:')
  for (const clause of and) lines.push(`    - ${clause}`)

  lines.push('properties:')
  lines.push('  note.created:')
  lines.push('    displayName: 생성일')
  lines.push('  note.templates:')
  lines.push('    displayName: 템플릿')
  lines.push('  note.speakers:')
  lines.push('    displayName: 화자')

  lines.push('views:')
  lines.push('  - type: table')
  lines.push(`    name: "${dqEscape(collectionName)}"`)
  lines.push('    order:')
  lines.push('      - file.name')
  lines.push('      - note.created')
  lines.push('      - note.templates')
  lines.push('      - note.speakers')

  return `${lines.join('\n')}\n`
}

function tagIdsToStrings(tagIds: string[], tagById: Map<string, { name: string; namespace: string | null }>): string[] {
  const out: string[] = []
  for (const id of tagIds) {
    const tag = tagById.get(id)
    if (!tag) continue // 삭제된 tagId는 생략(analyst 산출물6)
    const nameSlug = slugTag(tag.name)
    if (!nameSlug) continue
    const nsSlug = tag.namespace ? slugTag(tag.namespace) : ''
    out.push(nsSlug ? `${nsSlug}/${nameSlug}` : nameSlug)
  }
  return out
}

/**
 * 해당 사용자의 모든 SmartCollection에 대해 `_Collections/*.base`를 재생성하고, 기대
 * 파일명 집합에 없는 파일을 삭제한다(고아 스윕 — 컬렉션 삭제/이름변경 시 자동 정리).
 *
 * Reviewer REV-005 [HIGH] 대응 — `mocBuilder`와 동일하게 같은 userId에 대한 동시 호출을
 * `withUserLock`으로 직렬화한다(`/api/collections`의 POST/PATCH/DELETE 세 경로 모두
 * 이 함수를 fire-and-forget으로 트리거하므로 짧은 시간에 겹칠 수 있다).
 */
export async function baseBuilder(userId: string): Promise<void> {
  return withUserLock(`base:${userId}`, () => baseBuilderUnlocked(userId))
}

async function baseBuilderUnlocked(userId: string): Promise<void> {
  const user = await prisma.user.findUnique({ where: { id: userId }, select: { role: true } })
  if (!user || user.role !== 'OWNER') return

  const collections = await prisma.smartCollection.findMany({
    where: { userId },
    select: { id: true, name: true, filterJson: true },
  })

  const dir = resolveVaultPath(userId, '_Collections')

  if (collections.length === 0) {
    const existing = await listDirFiles(dir)
    for (const name of existing) await fs.rm(path.join(dir, name), { force: true }).catch(() => {})
    return
  }

  const nameMap = resolveSlugCollisions(collections.map((c) => ({ id: c.id, name: c.name })))

  const allTagIds = new Set<string>()
  for (const c of collections) {
    const f = (c.filterJson ?? {}) as BaseFilterInput
    for (const t of f.tags ?? []) allTagIds.add(t)
  }
  const tagRows =
    allTagIds.size > 0
      ? await prisma.tag.findMany({ where: { id: { in: [...allTagIds] } }, select: { id: true, name: true, namespace: true } })
      : []
  const tagById = new Map(tagRows.map((t) => [t.id, { name: t.name, namespace: t.namespace }]))

  const expectedFiles = new Set<string>()
  for (const c of collections) {
    const fileName = nameMap.get(c.id)
    if (!fileName) continue
    const filter = (c.filterJson ?? {}) as BaseFilterInput
    const resolvedTagStrings = tagIdsToStrings(filter.tags ?? [], tagById)

    const content = buildBaseContent(c.name, filter, resolvedTagStrings)
    const filePath = resolveVaultPath(userId, '_Collections', `${fileName}.base`)
    expectedFiles.add(filePath)
    await writeFileIfChanged(filePath, content)
  }

  const existing = await listDirFiles(dir)
  for (const name of existing) {
    const full = path.join(dir, name)
    if (!expectedFiles.has(full)) await fs.rm(full, { force: true }).catch(() => {})
  }
}
