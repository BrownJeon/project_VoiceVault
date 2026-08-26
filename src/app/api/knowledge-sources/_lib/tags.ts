/**
 * KnowledgeSource 태그 입력 파싱/부착 공용 헬퍼 — `route.ts`(POST)와 `[id]/route.ts`
 * (PATCH)가 공유한다. `/api/recordings/[id]/tags` POST의 "새 태그는 upsert로 생성"
 * 원칙(task-004)을 그대로 따른다 — Tag 자동 생성은 사용자가 명시적으로 입력한 태그
 * 이름에 한해서만 일어난다(자동 매칭 단계에서는 생성하지 않는다는 원칙과는 별개로,
 * 여기는 사용자가 폼에 직접 입력한 값이라 그 원칙의 적용 대상이 아니다).
 */
import { prisma } from '@/lib/db'

/** JSON 배열(`tagNames: string[]`) 또는 콤마/개행 구분 문자열(멀티파트 폼 필드) 둘 다
 *  받아 trim·NFC 정규화·빈값 제거·중복 제거한 태그 이름 배열로 통일한다. */
export function parseTagNamesInput(raw: unknown): string[] {
  const list = Array.isArray(raw)
    ? raw.filter((v): v is string => typeof v === 'string')
    : typeof raw === 'string'
      ? raw.split(/[,\n]/)
      : []

  const out: string[] = []
  const seen = new Set<string>()
  for (const item of list) {
    const t = item.trim().normalize('NFC')
    if (!t || seen.has(t)) continue
    seen.add(t)
    out.push(t)
  }
  return out
}

/** `tagNames`를 전부 upsert한 뒤 `knowledgeSourceId`에 부착한다(기존 부착은 유지 —
 *  생성 시 호출용). */
export async function attachTagNames(userId: string, knowledgeSourceId: string, tagNames: string[]): Promise<void> {
  if (tagNames.length === 0) return

  const tags = await Promise.all(
    tagNames.map((name) =>
      prisma.tag.upsert({
        where: { userId_name: { userId, name } },
        update: {},
        create: { userId, name },
      }),
    ),
  )

  await prisma.$transaction(
    tags.map((tag) =>
      prisma.knowledgeSourceTag.upsert({
        where: { knowledgeSourceId_tagId: { knowledgeSourceId, tagId: tag.id } },
        update: {},
        create: { knowledgeSourceId, tagId: tag.id },
      }),
    ),
  )
}

/** `tagNames`로 부착 태그 집합을 완전히 대체한다(수정 시 호출용 — 빈 배열을 주면
 *  전체 해제). */
export async function replaceTagNames(userId: string, knowledgeSourceId: string, tagNames: string[]): Promise<void> {
  const tags = await Promise.all(
    tagNames.map((name) =>
      prisma.tag.upsert({
        where: { userId_name: { userId, name } },
        update: {},
        create: { userId, name },
      }),
    ),
  )
  const tagIds = tags.map((t) => t.id)

  await prisma.$transaction([
    prisma.knowledgeSourceTag.deleteMany({ where: { knowledgeSourceId, tagId: { notIn: tagIds } } }),
    ...tags.map((tag) =>
      prisma.knowledgeSourceTag.upsert({
        where: { knowledgeSourceId_tagId: { knowledgeSourceId, tagId: tag.id } },
        update: {},
        create: { knowledgeSourceId, tagId: tag.id },
      }),
    ),
  ])
}
