/**
 * task-037 검증 하네스 — 동기 LLM 경로(`mindmap` / `share:preview`)의 **실패율**을 실데이터로 재실측한다.
 *
 * 무엇을 재는가
 * -------------
 * task-036이 실데이터에서 4회 502(마인드맵 성공 2/4, 공유 미리보기 성공 1/4 — 짧은 검증녹음은 각 3/3)를 실측했고, 원인을
 * (a) `SYSTEM_MINDMAP`·`SYSTEM_FORMAT`에 "JSON 객체 하나만" 지시문 부재, (b) `MINDMAP_SCHEMA.required`가
 * 재귀 스키마 전 깊이에 `children`을 강제하는 것 두 가지로 특정했다. 이 스크립트는 그 수정 **이후**
 * 같은 방식으로 다시 돌려 실패율이 0으로 떨어지는지 확인한다. 함께 찍는 **LLM 호출 횟수**가 핵심
 * 부수 지표다 — task-036에서는 호출이 **항상 2회**(1차 스키마 실패 → 재시도)였으므로, 수정이
 * 유효하면 대부분 1회로 떨어지고 소요시간도 같이 준다.
 *
 * 반복 조건은 task-036 측정표와 동일하게 맞췄다 — 긴 표본 4회 · 짧은 표본 3회 × 2경로 = 총 14회
 * (`RUNS_LONG`/`RUNS_SHORT` 주석에 기준값을 그대로 적어뒀다).
 *
 * 왜 HTTP가 아니라 프로덕션 함수 직접 호출인가
 * ------------------------------------------
 * 세션 JWT를 스크립트로 임의 발급하는 것은 task-036에서 이미 차단된 접근이라(인증 토큰 임의 생성)
 * 우회하지 않는다. 대신 이 프로젝트가 이미 확립한 관례 — `tsx`로 프로덕션 모듈을 직접 호출 — 을 쓴다
 * (task-009/010/011 QA 전례, task-036 "방법" 절). 이 경로들의 소요는 LLM 왕복이 지배하므로(초 단위)
 * HTTP·인증 계층 오버헤드(밀리초)는 판단 근거를 바꾸지 않는다.
 * **이 측정이 덮지 못하는 것**: nginx 타임아웃, 쿠키/세션, 브라우저 폴링 → task-014(B-2)의 몫.
 *
 * 프로덕션 함수와의 동치성
 * ----------------------
 * - 마인드맵: `mindmap/route.ts:53`이 부르는 `generateMindMapTree`를 그대로 호출한다.
 * - 공유 미리보기: `previewEmail(source)`는 `formatForEmail(source)`를 인자 없이 호출하는 얇은
 *   래퍼라 `chatFn` 주입 지점이 없다. 호출 횟수를 세려면 주입이 필요하므로 여기서는
 *   `formatForEmail(source, countingChatFn)`을 부른다 — `previewEmail`의 기본 인자와 동일한
 *   `chatMessages`를 감싼 래퍼이므로 포맷팅·검증·재시도·sanitize 경로는 전부 같다.
 *   `ShareSourceData`도 `share/route.ts` preview 분기가 만드는 것과 같은 모양으로 맞췄다
 *   (`shareUrl`은 실제 링크가 아니라 라우트가 넣는 한국어 자리표시자 — `shareSourceOf` 주석 참고).
 *   **남는 차이는 LLM 경로 밖뿐이다**: 세션 인증, `checkAndRecordPreviewAttempt` 레이트리밋,
 *   `loadShareableAnalysis` DB 조회, 예외 → 502 매핑. 실패율·소요 측정에는 영향이 없다.
 *
 * 과금: OWNER는 `usageMeter.ts:106`에서 `cost: 0`이라 이 실측은 토큰을 소모하지 않는다.
 *
 * 실행 — `node_modules`는 node-local 미러에만 있고(NFS noexec), `sync-local.sh`는 `src/`·`public/`·
 * 설정 파일만 미러링하고 `scripts/`는 옮기지 않는다. 그래서 이 스크립트는 미러로 한 번 복사해서 돌린다:
 *
 *   cd <NFS>/VoiceVault
 *   bash scripts/sync-local.sh
 *   mkdir -p "$HOME/.node-local/voicevault/scripts"
 *   cp scripts/_measure-sync-paths.ts "$HOME/.node-local/voicevault/scripts/"
 *   cd "$HOME/.node-local/voicevault"
 *   node ./node_modules/.bin/tsx --env-file=.env scripts/_measure-sync-paths.ts
 *
 * 환경변수(전부 선택):
 *   MEASURE_USER_EMAIL  표본을 이 계정의 녹음으로 한정(기본: `User.role === 'OWNER'` 계정)
 *   MEASURE_LONG_ID     긴 표본으로 쓸 `Analysis.id` 고정(기본: 스코프 안에서 resultJson 최장)
 *   MEASURE_SHORT_ID    짧은 표본으로 쓸 `Analysis.id` 고정(기본: 스코프 안에서 최단)
 * 수정 전후를 비교할 때는 첫 실행이 출력한 analysisId를 위 두 변수에 넣어 **같은 입력**으로 재라.
 *
 * (`@/` alias는 미러에 함께 복사되는 `tsconfig.json`의 `paths`로 tsx가 해석한다 — 그래서 미러 안에
 * 두고 돌려야 한다. NFS 쪽에서 직접 돌리면 `node_modules`가 없어 즉시 실패한다.)
 *
 * `--env-file`이 필요한 이유는 `scripts/reindex-kb.ts`와 같다 — Next.js 런타임 밖의 단독
 * 프로세스라 `.env`(DATABASE_URL·AI_API_BASE·AI_API_KEY)가 자동 주입되지 않는다.
 * `.env`는 sync-local.sh가 미러에 심볼릭 링크해 둔다.
 *
 * 종료 코드: 전부 성공 0 · 한 건이라도 실패 1 · 예기치 못한 오류 70.
 */
import { prisma } from '@/lib/db'
import { chatMessages, type LlmMessage, type LlmCallOptions } from '@/lib/ai/llmClient'
import { generateMindMapTree } from '@/lib/ai/mindmapPrompt'
import { formatForEmail } from '@/lib/share/formatter'
import type { ShareSourceData } from '@/lib/share/types'

/** 경로별 반복 횟수 — task-036 측정표와 **정확히 같은 조건**으로 맞춘다(긴 표본 4회 · 짧은 표본 3회).
 *  × 2경로 = 총 14회. 전후 비교가 성립하려면 반복 수가 같아야 한다.
 *
 *  task-036 기준값(수정 전):
 *    mindmap       long  성공 2/4  ·  short 성공 3/3
 *    share:preview long  성공 1/4  ·  short 성공 3/3
 *    → 전체 실패 4/14, 그리고 **1차 통과는 0회**(모든 호출이 재시도까지 2회 나갔다). */
const RUNS_LONG = 4
const RUNS_SHORT = 3

type Sample = {
  label: string
  analysisId: string
  recordingTitle: string
  recordingCreatedAt: Date
  templateName: string
  resultJson: unknown
  jsonChars: number
}

type Row = {
  path: 'mindmap' | 'share:preview'
  sample: string
  analysisId: string
  jsonChars: number
  attempt: number
  elapsedMs: number
  llmCalls: number
  ok: boolean
  detail: string
}

/** `chatMessages`를 감싼 카운팅 래퍼. `generateMindMapTree`/`formatForEmail` 둘 다
 *  `chatFn` 인자로 이것을 받으므로 1차 통과인지 재시도인지가 호출 횟수로 드러난다. */
function countingChatFn(): { fn: typeof chatMessages; calls: () => number } {
  let calls = 0
  const fn = async (messages: LlmMessage[], opts?: LlmCallOptions): Promise<string> => {
    calls++
    return chatMessages(messages, opts)
  }
  return { fn, calls: () => calls }
}

/** 콘솔 표시용 제목 축약 — 프롬프트에는 원문 그대로 들어가지만(실측 충실도) **화면에는** 줄여
 *  찍는다. 실측 로그가 남는 자리에 녹음 제목 원문을 그대로 흘리지 않기 위함(REV MEDIUM 3). */
function maskTitle(title: string): string {
  return title.length > 12 ? `${title.slice(0, 12)}…` : title
}

/** 표본 선택.
 *
 *  **스코프(REV MEDIUM 3)**: 전체 사용자의 Analysis를 훑지 않는다. 기본은 `User.role === 'OWNER'`
 *  계정의 녹음에 속한 Analysis만 보고, `MEASURE_USER_EMAIL`이 있으면 그 계정으로 한정한다.
 *  (실측은 OWNER 계정 기준이고 `usageMeter.ts:106`에서 `cost: 0`이라 과금도 발생하지 않는다.)
 *
 *  **고정 가능성(REV MEDIUM 2)**: 기본은 `resultJson` 길이 기준 최장/최단 자동 선택이지만,
 *  `MEASURE_LONG_ID`/`MEASURE_SHORT_ID`를 주면 그 `Analysis.id`를 쓴다 — 수정 전후를 **같은 입력**으로
 *  비교해야 실패율 변화가 근거가 되기 때문. 어느 쪽이든 선택 결과(analysisId·글자수·축약 제목)를
 *  실행 시작 시 출력하고 집계에도 다시 찍는다. */
async function pickSamples(): Promise<Sample[]> {
  const scopeEmail = process.env.MEASURE_USER_EMAIL?.trim()
  const ownerFilter = scopeEmail ? { email: scopeEmail } : { role: 'OWNER' }

  // 타입은 Prisma 생성 타입 추론에 그대로 맡긴다 — `include`가 붙은 반환 타입을 손으로
  // 다시 적으면(수동 인터페이스 주석) 생성 타입과 충돌한다.
  // `resultJson`은 nullable Json이라 `NOT: { resultJson: null }`이 where 필터로 성립하지
  // 않는다(JsonNullableFilter). 이 스크립트는 성능 요구가 없으므로 DB 필터 대신 아래
  // `.filter`에서 JS로 거른다 — Json null 표현(DbNull/JsonNull) 구분에 의존하지 않는 쪽이 안전하다.
  const analyses = await prisma.analysis.findMany({
    where: { status: 'DONE', recording: { user: ownerFilter } },
    include: { recording: { select: { title: true, createdAt: true } }, template: { select: { name: true } } },
  })

  const sized = analyses
    .filter((a) => a.resultJson != null)
    .map((a) => ({
      analysisId: a.id,
      recordingTitle: a.recording.title,
      recordingCreatedAt: a.recording.createdAt,
      templateName: a.template.name,
      resultJson: a.resultJson as unknown,
      jsonChars: JSON.stringify(a.resultJson ?? {}).length,
    }))
    .filter((a) => a.jsonChars > 2)
    .sort((a, b) => b.jsonChars - a.jsonChars)

  const scopeLabel = scopeEmail ? `email=${scopeEmail}` : 'role=OWNER'
  if (sized.length === 0) {
    throw new Error(`resultJson이 있는 DONE 분석이 없다(${scopeLabel}) — 실측 불가`)
  }

  type Sized = (typeof sized)[number]
  const pick = (envName: string, fallback: Sized): { row: Sized; fixed: boolean } => {
    const wanted = process.env[envName]?.trim()
    if (!wanted) return { row: fallback, fixed: false }
    const found = sized.find((a) => a.analysisId === wanted)
    if (!found) {
      throw new Error(`${envName}=${wanted} 에 해당하는 분석을 스코프(${scopeLabel}) 안에서 찾지 못했다`)
    }
    return { row: found, fixed: true }
  }

  const long = pick('MEASURE_LONG_ID', sized[0])
  const short = pick('MEASURE_SHORT_ID', sized[sized.length - 1])

  const samples: Sample[] = [{ label: `long${long.fixed ? '(고정)' : '(자동)'}`, ...long.row }]
  if (short.row.analysisId !== long.row.analysisId) {
    samples.push({ label: `short${short.fixed ? '(고정)' : '(자동)'}`, ...short.row })
  } else {
    console.warn('⚠️ long/short가 같은 행이다(분석이 1건뿐이거나 두 env가 같은 id) — short 경로는 건너뛴다')
  }
  console.log(`표본 스코프: ${scopeLabel} · 후보 ${sized.length}건`)
  return samples
}

/** `share/route.ts`의 preview 분기(163행 부근)가 만드는 `ShareSourceData`와 같은 모양으로 맞춘다 —
 *  특히 `shareUrl`은 실제 링크가 아니라 **발송 시 대체된다는 한국어 자리표시자**가 들어가고, 그
 *  문자열이 그대로 프롬프트에 실려 모델이 `<a href>`로 감싸야 하는 입력이 된다. 여기서 깔끔한
 *  URL을 쓰면 실제보다 쉬운 입력을 재게 되므로 라우트와 같은 값을 쓴다. */
function shareSourceOf(s: Sample): ShareSourceData {
  return {
    recordingTitle: s.recordingTitle,
    recordingCreatedAt: s.recordingCreatedAt,
    templateName: s.templateName,
    resultJson: s.resultJson,
    shareUrl: 'https://voice.미라클펭귄.com/shared/(발송 시 발급되는 실제 링크로 대체됩니다)',
  }
}

async function runOnce(path: Row['path'], sample: Sample, attempt: number): Promise<Row> {
  const counter = countingChatFn()
  const started = Date.now()
  let ok = false
  let detail = ''
  try {
    if (path === 'mindmap') {
      const tree = await generateMindMapTree(sample.recordingTitle, sample.templateName, sample.resultJson, counter.fn)
      detail = `root="${maskTitle(tree.title)}" children=${tree.children.length}`
    } else {
      const content = await formatForEmail(shareSourceOf(sample), counter.fn)
      detail = `subject="${maskTitle(content.subject)}" html=${content.html.length}자`
    }
    ok = true
  } catch (e) {
    detail = e instanceof Error ? `${e.name}: ${e.message.slice(0, 160)}` : String(e)
  }
  return {
    path,
    sample: sample.label,
    analysisId: sample.analysisId,
    jsonChars: sample.jsonChars,
    attempt,
    elapsedMs: Date.now() - started,
    llmCalls: counter.calls(),
    ok,
    detail,
  }
}

function printTable(rows: Row[]): void {
  const head = ['경로', '데이터', 'analysisId', 'json자', '회차', '소요(ms)', 'LLM호출', '결과', '비고']
  const body = rows.map((r) => [
    r.path,
    r.sample,
    r.analysisId,
    String(r.jsonChars),
    String(r.attempt),
    String(r.elapsedMs),
    String(r.llmCalls),
    r.ok ? 'OK' : 'FAIL',
    r.detail,
  ])
  const widths = head.map((h, i) => Math.max(h.length, ...body.map((b) => b[i].length)))
  const line = (cells: string[]) => cells.map((c, i) => c.padEnd(widths[i])).join('  ')
  console.log(line(head))
  console.log(widths.map((w) => '─'.repeat(w)).join('  '))
  body.forEach((b) => console.log(line(b)))
}

function printSummary(rows: Row[]): void {
  const groups = new Map<string, Row[]>()
  for (const r of rows) {
    const key = `${r.path} · ${r.sample}`
    groups.set(key, [...(groups.get(key) ?? []), r])
  }
  console.log('\n── 집계 ─────────────────────────────────────────────')
  for (const [key, rs] of groups) {
    const fails = rs.filter((r) => !r.ok).length
    const okRows = rs.filter((r) => r.ok)
    const avg = okRows.length ? Math.round(okRows.reduce((s, r) => s + r.elapsedMs, 0) / okRows.length) : 0
    const firstPass = rs.filter((r) => r.llmCalls === 1).length
    console.log(
      `${key} (analysis=${rs[0].analysisId}): 실패 ${fails}/${rs.length} · 성공평균 ${avg}ms · 1차통과 ${firstPass}/${rs.length}`,
    )
  }
  const totalFail = rows.filter((r) => !r.ok).length
  const totalFirstPass = rows.filter((r) => r.llmCalls === 1).length
  console.log('─────────────────────────────────────────────────────')
  console.log(`전체 실패율: ${totalFail}/${rows.length} (${((totalFail / rows.length) * 100).toFixed(1)}%)`)
  console.log(`전체 1차 통과율: ${totalFirstPass}/${rows.length}`)
  console.log('── task-036 기준값(수정 전, 같은 반복 조건) ───────────')
  console.log('  mindmap       long 성공 2/4 · short 성공 3/3')
  console.log('  share:preview long 성공 1/4 · short 성공 3/3')
  console.log('  → 전체 실패 4/14 · 1차 통과 0/14(모든 호출이 재시도까지 2회)')
}

async function main(): Promise<number> {
  const samples = await pickSamples()
  console.log('── 선택된 실데이터(전후 비교 시 이 analysisId가 같아야 한다) ──')
  samples.forEach((s) =>
    console.log(`  - ${s.label}: analysis=${s.analysisId} resultJson=${s.jsonChars}자 title="${maskTitle(s.recordingTitle)}"`),
  )
  console.log(`  (고정하려면 MEASURE_LONG_ID / MEASURE_SHORT_ID 에 위 analysisId를 넣어라)`)
  console.log(`  반복: long ${RUNS_LONG}회 · short ${RUNS_SHORT}회 × 2경로 — task-036과 동일 조건\n`)

  const rows: Row[] = []
  for (const path of ['mindmap', 'share:preview'] as const) {
    for (const sample of samples) {
      const runs = sample.label.startsWith('long') ? RUNS_LONG : RUNS_SHORT
      for (let i = 1; i <= runs; i++) {
        const row = await runOnce(path, sample, i)
        console.log(`[${row.path}/${row.sample} #${i}] ${row.ok ? 'OK' : 'FAIL'} ${row.elapsedMs}ms calls=${row.llmCalls} ${row.detail}`)
        rows.push(row)
      }
    }
  }

  console.log('\n── 전체 결과 ────────────────────────────────────────')
  printTable(rows)
  printSummary(rows)
  return rows.some((r) => !r.ok) ? 1 : 0
}

async function disconnectQuietly(): Promise<void> {
  try {
    await prisma.$disconnect()
  } catch {
    // 종료 직전의 커넥션 정리 실패는 실측 결과에 영향을 주지 않는다 — 종료 코드를 덮지 않는다.
  }
}

main()
  .then(async (code) => {
    await disconnectQuietly()
    process.exit(code)
  })
  .catch(async (e) => {
    console.error('[measure] 예기치 못한 오류:', e)
    await disconnectQuietly()
    process.exit(70)
  })
