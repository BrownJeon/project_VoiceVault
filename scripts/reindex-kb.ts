/**
 * task-027 — `docs.voicevault` KB 재색인 CLI. 실제 로직은 전부 `src/lib/ai/kbReindex.ts`에
 * 있고 이 파일은 인자 파싱 결과를 넘기고 종료 코드를 매핑하는 얇은 껍데기다 — jest의
 * `roots`가 `<rootDir>/src`라 `scripts/` 아래 코드는 테스트로 고정할 수 없기 때문에,
 * 테스트 가능한 부분은 전부 `src/` 쪽에 두고 여기에는 로직을 남기지 않는다.
 *
 * 실행(프로젝트 루트에서):
 *   node ./node_modules/.bin/tsx --env-file=.env scripts/reindex-kb.ts            # dry-run
 *   node ./node_modules/.bin/tsx --env-file=.env scripts/reindex-kb.ts --apply    # 실제 색인
 *   node ./node_modules/.bin/tsx --env-file=.env scripts/reindex-kb.ts --help
 *
 * `--env-file`이 필요한 이유: 이 스크립트는 Next.js 런타임 밖에서 도는 단독 프로세스라
 * `.env`가 자동 주입되지 않는다(DATABASE_URL·AI_API_BASE·AI_API_KEY 전부 필요). Node
 * 20.6+ 내장 플래그라 새 의존성은 필요 없다(실측: 이 서버 node v20.20.2).
 */
import { prisma } from '@/lib/db'
import { REINDEX_USAGE, exitCodeFor, parseReindexArgs, runReindex } from '@/lib/ai/kbReindex'

async function main(): Promise<number> {
  const parsed = parseReindexArgs(process.argv.slice(2))

  if (parsed.kind === 'help') {
    console.log(parsed.text)
    return 0
  }
  if (parsed.kind === 'error') {
    console.error(`[reindex] 인자 오류: ${parsed.message}\n`)
    console.error(REINDEX_USAGE)
    return 64
  }

  const summary = await runReindex(parsed.options)
  return exitCodeFor(summary)
}

async function disconnectQuietly(): Promise<void> {
  try {
    await prisma.$disconnect()
  } catch {
    // 종료 직전의 커넥션 정리 실패는 재색인 결과에 영향을 주지 않는다 — 종료 코드를 덮지 않는다.
  }
}

main()
  .then(async (code) => {
    await disconnectQuietly()
    process.exit(code)
  })
  .catch(async (e) => {
    console.error('[reindex] 예기치 못한 오류:', e)
    await disconnectQuietly()
    process.exit(70)
  })
