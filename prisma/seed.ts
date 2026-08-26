/**
 * Owner 계정 시딩(Phase 0) + 시스템 기본 템플릿 6종 시딩(Phase 2, task-003).
 *
 * 계획서 "인증 & 가입 게이트" 절: Owner 계정은 초대코드 검증 없이 최초 로그인 시
 * 매칭된다. 그러려면 로그인 전에 이미 `role: "OWNER"` 행이 email로 존재해야 한다 —
 * OAuth 콜백의 "이메일로 기존 계정 찾기" 분기가 이 행을 찾아 provider/oauthId만
 * 채워 넣고(link_and_login), 신규 가입(초대코드 필요) 경로를 타지 않게 한다.
 *
 * `OWNER_EMAIL`이 비어 있으면 아무것도 만들지 않고 경고만 남긴다 — 실수로 빈 이메일
 * 행을 만들면 `email` unique 제약과 향후 실제 가입자가 충돌할 여지가 있어 fail-safe로
 * 스킵한다.
 *
 * 템플릿 시딩은 `src/lib/ai/systemTemplates.ts`(analyst §1-D 산출물)를 소스 오브 트루스로
 * 삼아 고정 id로 upsert한다(멱등) — `isSystem: true`, `userId: null`.
 */
import { PrismaClient, Prisma } from '@prisma/client'
import { SYSTEM_TEMPLATES } from '../src/lib/ai/systemTemplates'

const prisma = new PrismaClient()

async function main() {
  const ownerEmail = process.env.OWNER_EMAIL?.trim().toLowerCase()
  if (!ownerEmail) {
    console.warn('[seed] OWNER_EMAIL 미설정 — Owner 계정 시딩을 건너뜁니다')
  } else {
    const owner = await prisma.user.upsert({
      where: { email: ownerEmail },
      update: { role: 'OWNER' },
      create: {
        email: ownerEmail,
        name: process.env.OWNER_NAME?.trim() || 'Owner',
        role: 'OWNER',
        provider: 'google',
        // oauthId는 아직 모른다 — 최초 Google 로그인 시 OAuth 콜백의 byEmail 링크 분기가 채운다.
        oauthId: null,
      },
      select: { id: true, email: true, role: true },
    })

    console.log(`[seed] Owner 계정 준비 완료: ${owner.email} (id=${owner.id}, role=${owner.role})`)
  }

  for (const t of SYSTEM_TEMPLATES) {
    await prisma.template.upsert({
      where: { id: t.id },
      update: {
        name: t.name,
        category: t.category,
        description: t.description,
        promptTemplate: t.promptTemplate,
        outputSchema: t.outputSchema as Prisma.InputJsonValue,
        isSystem: true,
        userId: null,
      },
      create: {
        id: t.id,
        name: t.name,
        category: t.category,
        description: t.description,
        promptTemplate: t.promptTemplate,
        outputSchema: t.outputSchema as Prisma.InputJsonValue,
        isSystem: true,
        userId: null,
      },
    })
  }
  console.log(`[seed] 시스템 템플릿 ${SYSTEM_TEMPLATES.length}종 준비 완료`)
}

main()
  .catch((e) => {
    console.error('[seed] 실패:', e)
    process.exitCode = 1
  })
  .finally(async () => {
    await prisma.$disconnect()
  })
