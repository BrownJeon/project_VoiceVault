/**
 * task-027 — `docs.voicevault` KB(Qdrant) **재색인**. A-4 완화책의 실체다.
 *
 * ## 왜 이 파일이 존재하는가
 *
 * Qdrant는 파생 저장소다 — 원본은 MariaDB(전사·KnowledgeSource 본문)와 파일시스템(음성)에
 * 있다. 따라서 벡터가 통째로 사라져도 DB에서 다시 만들 수 있고, 그 "다시 만들기"를 실제로
 * 실행 가능한 형태로 갖고 있는 것이 백업 cron 부재(2026-09-01 M4 crontab 실측: 관련 항목
 * 0건)에 대한 VoiceVault 측 완화책이다.
 *
 * ## 청킹·포인트 ID를 여기서 다시 구현하지 않는 이유
 *
 * 규칙이 두 벌이 되는 순간 재색인 결과가 평상시 동기화(`kbSync.ts`)와 어긋나고, 어긋난
 * 복구본은 백업으로서 무가치하다. 그래서 이 모듈은 **대상 열거 + 순회 + 실패 격리·집계**만
 * 담당하고, 한 건의 색인은 전부 `syncRecordingToKb` / `syncKnowledgeSourceToKb`에 위임한다.
 *
 * ## 색인 대상 판정 근거 (추측 아님 — `kbSync.ts` 코드에서 직접 읽어낸 조건)
 *
 * - `syncRecordingToKb`: `!recording` → no-op, `recording.user.role !== 'OWNER'` → no-op,
 *   `!recording.transcript || recording.transcript.segments.length === 0` → no-op.
 *   → **분석(Analysis) 존재 여부는 조건이 아니다.** 전사 세그먼트가 1개 이상 있고 소유자가
 *   OWNER면 대상이다.
 * - `syncKnowledgeSourceToKb`: `!ks` → no-op, `ks.user.role !== 'OWNER'` → no-op. 그 외엔
 *   전부 대상(단, `content`가 문장 0개로 분해되면 청크가 0개라 업서트 자체가 생략된다 —
 *   오류가 아니라 정상 no-op).
 *
 * 아래 `recordingWhere()`/`knowledgeWhere()`는 이 조건을 **그대로 미러링**한 사전 필터다.
 * 미러링이 필요한 이유는 dry-run이 "몇 건을 색인할지"를 정확히 말해야 하기 때문이다
 * (전체 Recording을 세면 전사 없는 건까지 세어 숫자가 거짓이 된다). 필터가 kbSync보다
 * 넓어도 kbSync가 스스로 no-op 하므로 안전하지만, **좁아지면 누락**이 생긴다 —
 * `kbSync.ts`의 가드가 바뀌면 이 두 함수도 같이 바꿔야 하고, 그 커플링은
 * `__tests__/kbReindex.test.ts`가 고정하고 있다.
 *
 * ## 멱등성 (R3 — 코드로 확인한 결론: **결정적이다**)
 *
 * `makeKbPointId(sourceType, sourceId, chunkIndex)` = `sha256("type:id:index")`의 앞 32 hex를
 * UUID로 포맷(`kbClient.ts`). 난수·타임스탬프·텍스트 해시가 전혀 섞이지 않으므로 같은
 * (종류, id, 청크 순번)이면 항상 같은 point id다. 청크 경계도 결정적이다 — Recording은
 * `(seq, startSec, endSec)`만으로(`kbChunk.ts` `groupSegmentsIntoWindows`), KnowledgeSource는
 * `content`만으로 정해진다. 그리고 home-m4-api `upsert_items()`는 클라이언트가 준 id를
 * 그대로 `PointStruct(id=pid, ...)`에 넣어 Qdrant `upsert`를 호출하므로(`app/kb.py`) 같은
 * id는 덮어쓰기다. → **같은 스크립트를 두 번 돌려도 point가 중복되지 않는다. 재색인 전
 * 삭제가 필요하지 않다.**
 *
 * ⚠️ 다만 "중복 없음"과 "완전 동기화"는 다르다. 재색인은 **덮어쓰기만** 하고 지우지
 * 않는다. 살아 있는 컬렉션에 대해 돌릴 때, DB 쪽 청크 수가 이전보다 **줄어든** 소스가
 * 있으면 줄어든 만큼의 높은 chunkIndex point가 orphan으로 남는다(`syncKnowledgeSourceToKb`의
 * 정리는 호출측이 "이전 content"를 넘겨줄 때만 동작하는데, 재색인은 이전 상태를 알 방법이
 * 없다). 정확한 이전 청크 수를 모르는 상태에서 어림값으로 지우는 방식은 Reviewer REV-008
 * [HIGH]가 이미 기각한 접근이라 여기서도 하지 않는다. 재해 복구(컬렉션이 비어 있음)에서는
 * 애초에 발생하지 않는 문제이고, 그 외 상황에서 완전 재구축이 필요하면 운영자가 컬렉션을
 * 지우고 다시 만든 뒤 이 스크립트를 돌려야 한다.
 */
import { prisma } from '@/lib/db'
import { ASK_KB_COLLECTION, KbHttpError, kbCollectionStats } from './kbClient'
import { syncKnowledgeSourceToKb, syncRecordingToKb } from './kbSync'

export type ReindexKind = 'recording' | 'knowledge'

export interface ReindexOptions {
  /** 이번 실행에서 훑을 대상 종류. */
  kinds: ReindexKind[]
  /** false면 dry-run — DB 조회만 하고 home-m4-api를 단 한 번도 부르지 않는다. */
  apply: boolean
  /** 특정 사용자 소유만(부분 복구). null이면 전체. */
  userIds: string[] | null
  recordingIds: string[] | null
  knowledgeIds: string[] | null
  /** 종류별 상한. **명시적 id 목록이 주어진 종류에는 적용하지 않는다** — 적용하면 잘려나간
   *  id가 "대상 아님"으로 잘못 보고된다. */
  limit: number | null
  /** 연속 실패가 이 수에 도달하면 중단(0이면 비활성). 개별 실패는 R2대로 격리하되,
   *  컬렉션 삭제·인증 만료·서버 다운처럼 **모든 건이 같은 이유로 실패하는** 상황에서
   *  수백 줄의 동일 오류를 남기며 공유 서버를 두드리는 것을 막는다(R4의 취지). */
  maxConsecutiveFailures: number
  /** 컬렉션 존재 사전 점검 생략. */
  skipPreflight: boolean
  /** 건별 진행 로그. */
  verbose: boolean
}

export interface ReindexFailure {
  kind: ReindexKind
  id: string
  message: string
}

export type ReindexOutcome =
  /** dry-run으로 계획만 출력하고 끝남(쓰기 없음). */
  | 'DRY_RUN'
  /** 대상을 끝까지 순회함(실패 건이 섞여 있을 수 있음 — `failed` 확인). */
  | 'COMPLETED'
  /** `docs.voicevault` 컬렉션이 없음 — 운영자 조치 필요, 아무것도 쓰지 않음. */
  | 'COLLECTION_MISSING'
  /** 컬렉션 부재 외의 사전 점검 실패(인증·네트워크·502 등) — 아무것도 쓰지 않음. */
  | 'PREFLIGHT_FAILED'
  /** 연속 실패 임계치 도달로 중단. */
  | 'ABORTED_CONSECUTIVE_FAILURES'

export interface ReindexSummary {
  outcome: ReindexOutcome
  targets: Record<ReindexKind, number>
  processed: Record<ReindexKind, number>
  succeeded: number
  failed: number
  failures: ReindexFailure[]
  /** `--recording`/`--knowledge`로 지정했지만 색인 대상 집합에 없던 id(미존재이거나
   *  OWNER 소유가 아니거나 전사가 없음). */
  notFoundIds: Record<ReindexKind, string[]>
  /** preflight로 읽은 재색인 **직전** point 수(컬렉션이 살아 있을 때만). */
  pointsBefore?: number | null
  pointsAfter?: number | null
  /** 사람이 읽을 종료 사유 한 줄(비정상 종료 시). */
  message?: string
}

export interface ReindexLogger {
  info(message: string): void
  warn(message: string): void
  error(message: string): void
}

const DEFAULT_MAX_CONSECUTIVE_FAILURES = 10
const PROGRESS_EVERY = 10
const DRY_RUN_SAMPLE = 5

export const DEFAULT_REINDEX_OPTIONS: ReindexOptions = {
  kinds: ['recording', 'knowledge'],
  apply: false,
  userIds: null,
  recordingIds: null,
  knowledgeIds: null,
  limit: null,
  maxConsecutiveFailures: DEFAULT_MAX_CONSECUTIVE_FAILURES,
  skipPreflight: false,
  verbose: false,
}

// ── 인자 파싱 ────────────────────────────────────────────────────────────────

export type ParseArgsResult =
  | { kind: 'options'; options: ReindexOptions }
  | { kind: 'help'; text: string }
  | { kind: 'error'; message: string }

export const REINDEX_USAGE = `KB 재색인 — docs.voicevault 컬렉션을 MariaDB 원본으로 재구성한다.

사용법:
  node ./node_modules/.bin/tsx --env-file=.env scripts/reindex-kb.ts [옵션]

옵션:
  --apply                        실제로 색인한다. 없으면 dry-run(대상 건수만 출력, 네트워크 호출 0회).
  --only <all|recordings|knowledge>
                                 대상 종류(기본 all). --recording/--knowledge와 함께 쓸 수 없다.
  --user <id[,id...]>            해당 사용자 소유만(반복 지정 가능).
  --recording <id[,id...]>       특정 녹음만. 지정하면 대상 종류가 이 종류로 한정된다.
  --knowledge <id[,id...]>       특정 지식소스만. 위와 동일.
  --limit <n>                    종류별 상한(명시적 id 목록에는 적용되지 않음).
  --max-consecutive-failures <n> 연속 실패 중단 임계치(기본 ${DEFAULT_MAX_CONSECUTIVE_FAILURES}, 0이면 비활성).
  --skip-preflight               컬렉션 존재 사전 점검 생략.
  --verbose                      건별 진행 로그.
  -h, --help                     이 도움말.

종료 코드:
  0 성공(또는 dry-run)   1 순회는 끝났으나 실패 건 있음   2 컬렉션 없음(운영자 조치 필요)
  3 사전 점검 실패        4 연속 실패로 중단              64 인자 오류`

function splitIds(raw: string): string[] {
  return raw
    .split(',')
    .map((s) => s.trim())
    .filter((s) => s.length > 0)
}

/** `--flag value` / `--flag=value` 둘 다 받는다. */
export function parseReindexArgs(argv: string[]): ParseArgsResult {
  const options: ReindexOptions = { ...DEFAULT_REINDEX_OPTIONS }
  let only: string | null = null
  const users: string[] = []
  const recordings: string[] = []
  const knowledge: string[] = []
  let sawRecordingFlag = false
  let sawKnowledgeFlag = false

  for (let i = 0; i < argv.length; i++) {
    const token = argv[i]
    const eq = token.indexOf('=')
    const name = token.startsWith('--') && eq > 0 ? token.slice(0, eq) : token
    const inlineValue = token.startsWith('--') && eq > 0 ? token.slice(eq + 1) : null

    const takeValue = (): string | null => {
      if (inlineValue !== null) return inlineValue
      const next = argv[i + 1]
      if (next === undefined || next.startsWith('--')) return null
      i++
      return next
    }

    switch (name) {
      case '-h':
      case '--help':
        return { kind: 'help', text: REINDEX_USAGE }
      case '--apply':
        options.apply = true
        break
      case '--skip-preflight':
        options.skipPreflight = true
        break
      case '--verbose':
        options.verbose = true
        break
      case '--only': {
        const v = takeValue()
        if (v === null) return { kind: 'error', message: '--only 값이 없습니다(all|recordings|knowledge)' }
        only = v
        break
      }
      case '--user': {
        const v = takeValue()
        if (v === null) return { kind: 'error', message: '--user 값이 없습니다' }
        users.push(...splitIds(v))
        break
      }
      case '--recording': {
        const v = takeValue()
        if (v === null) return { kind: 'error', message: '--recording 값이 없습니다' }
        sawRecordingFlag = true
        recordings.push(...splitIds(v))
        break
      }
      case '--knowledge': {
        const v = takeValue()
        if (v === null) return { kind: 'error', message: '--knowledge 값이 없습니다' }
        sawKnowledgeFlag = true
        knowledge.push(...splitIds(v))
        break
      }
      case '--limit': {
        const v = takeValue()
        const n = Number(v)
        if (v === null || !Number.isInteger(n) || n <= 0) return { kind: 'error', message: `--limit 은 1 이상의 정수여야 합니다(받은 값: ${v ?? '없음'})` }
        options.limit = n
        break
      }
      case '--max-consecutive-failures': {
        const v = takeValue()
        const n = Number(v)
        if (v === null || !Number.isInteger(n) || n < 0) return { kind: 'error', message: `--max-consecutive-failures 는 0 이상의 정수여야 합니다(받은 값: ${v ?? '없음'})` }
        options.maxConsecutiveFailures = n
        break
      }
      default:
        return { kind: 'error', message: `알 수 없는 인자: ${token}` }
    }
  }

  if (only !== null && (sawRecordingFlag || sawKnowledgeFlag)) {
    return { kind: 'error', message: '--only 와 --recording/--knowledge 는 함께 쓸 수 없습니다(명시적 id 목록이 이미 대상 종류를 정합니다)' }
  }

  if (sawRecordingFlag || sawKnowledgeFlag) {
    const kinds: ReindexKind[] = []
    if (sawRecordingFlag) kinds.push('recording')
    if (sawKnowledgeFlag) kinds.push('knowledge')
    options.kinds = kinds
    // 값이 하나도 없는 목록(예: `--recording ,,`)은 "전체"로 조용히 확대되면 위험하므로 오류.
    if (sawRecordingFlag && recordings.length === 0) return { kind: 'error', message: '--recording 에 유효한 id가 없습니다' }
    if (sawKnowledgeFlag && knowledge.length === 0) return { kind: 'error', message: '--knowledge 에 유효한 id가 없습니다' }
    options.recordingIds = sawRecordingFlag ? [...new Set(recordings)] : null
    options.knowledgeIds = sawKnowledgeFlag ? [...new Set(knowledge)] : null
  } else if (only !== null) {
    if (only === 'all') options.kinds = ['recording', 'knowledge']
    else if (only === 'recordings' || only === 'recording') options.kinds = ['recording']
    else if (only === 'knowledge') options.kinds = ['knowledge']
    else return { kind: 'error', message: `--only 값이 올바르지 않습니다: ${only} (all|recordings|knowledge)` }
  }

  if (users.length > 0) options.userIds = [...new Set(users)]

  return { kind: 'options', options }
}

// ── 대상 열거 (kbSync 가드 미러링 — 파일 상단 "색인 대상 판정 근거" 참조) ────────

function recordingWhere(o: ReindexOptions) {
  return {
    // syncRecordingToKb: `recording.user.role !== 'OWNER'` → no-op
    user: { is: { role: 'OWNER' } },
    // syncRecordingToKb: `!recording.transcript || segments.length === 0` → no-op
    transcript: { is: { segments: { some: {} } } },
    ...(o.userIds ? { userId: { in: o.userIds } } : {}),
    ...(o.recordingIds ? { id: { in: o.recordingIds } } : {}),
  }
}

function knowledgeWhere(o: ReindexOptions) {
  return {
    // syncKnowledgeSourceToKb: `ks.user.role !== 'OWNER'` → no-op
    user: { is: { role: 'OWNER' } },
    ...(o.userIds ? { userId: { in: o.userIds } } : {}),
    ...(o.knowledgeIds ? { id: { in: o.knowledgeIds } } : {}),
  }
}

async function listRecordingTargets(o: ReindexOptions): Promise<string[]> {
  const rows = await prisma.recording.findMany({
    where: recordingWhere(o),
    select: { id: true },
    orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
    ...(o.limit != null && o.recordingIds == null ? { take: o.limit } : {}),
  })
  return rows.map((r) => r.id)
}

async function listKnowledgeTargets(o: ReindexOptions): Promise<string[]> {
  const rows = await prisma.knowledgeSource.findMany({
    where: knowledgeWhere(o),
    select: { id: true },
    orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
    ...(o.limit != null && o.knowledgeIds == null ? { take: o.limit } : {}),
  })
  return rows.map((r) => r.id)
}

// ── 실행 ─────────────────────────────────────────────────────────────────────

function describeError(e: unknown): string {
  return e instanceof Error ? e.message : String(e)
}

function missing(requested: string[] | null, found: string[]): string[] {
  if (!requested) return []
  const set = new Set(found)
  return requested.filter((id) => !set.has(id))
}

/** 실패 건을 그대로 재시도할 수 있는 명령 조각. 수백 건을 다시 도는 대신 실패분만 다시
 *  돌리게 하는 것이 R2("실패 건은 id와 사유를 남겨 재시도할 수 있어야 한다")의 목적. */
function retryHint(failures: ReindexFailure[]): string[] {
  const hints: string[] = []
  const rec = failures.filter((f) => f.kind === 'recording').map((f) => f.id)
  const know = failures.filter((f) => f.kind === 'knowledge').map((f) => f.id)
  if (rec.length > 0) hints.push(`--apply --recording ${rec.join(',')}`)
  if (know.length > 0) hints.push(`--apply --knowledge ${know.join(',')}`)
  return hints
}

export async function runReindex(options: ReindexOptions, logger: ReindexLogger = console): Promise<ReindexSummary> {
  const wantRecording = options.kinds.includes('recording')
  const wantKnowledge = options.kinds.includes('knowledge')

  const recordingIds = wantRecording ? await listRecordingTargets(options) : []
  const knowledgeIds = wantKnowledge ? await listKnowledgeTargets(options) : []

  const summary: ReindexSummary = {
    outcome: 'COMPLETED',
    targets: { recording: recordingIds.length, knowledge: knowledgeIds.length },
    processed: { recording: 0, knowledge: 0 },
    succeeded: 0,
    failed: 0,
    failures: [],
    notFoundIds: {
      recording: wantRecording ? missing(options.recordingIds, recordingIds) : [],
      knowledge: wantKnowledge ? missing(options.knowledgeIds, knowledgeIds) : [],
    },
  }

  logger.info(`[reindex] 컬렉션=${ASK_KB_COLLECTION} 대상: recording ${recordingIds.length}건, knowledge ${knowledgeIds.length}건`)
  for (const kind of ['recording', 'knowledge'] as const) {
    const nf = summary.notFoundIds[kind]
    if (nf.length > 0) {
      logger.warn(`[reindex] 지정한 ${kind} id 중 색인 대상이 아닌 것 ${nf.length}건(미존재 / OWNER 소유 아님 / 전사 없음): ${nf.join(', ')}`)
    }
  }

  if (!options.apply) {
    summary.outcome = 'DRY_RUN'
    const sample = (ids: string[]) => (ids.length === 0 ? '(없음)' : ids.slice(0, DRY_RUN_SAMPLE).join(', ') + (ids.length > DRY_RUN_SAMPLE ? ` … 외 ${ids.length - DRY_RUN_SAMPLE}건` : ''))
    if (wantRecording) logger.info(`[reindex] (dry-run) recording 예시: ${sample(recordingIds)}`)
    if (wantKnowledge) logger.info(`[reindex] (dry-run) knowledge 예시: ${sample(knowledgeIds)}`)
    logger.info('[reindex] dry-run — 아무것도 쓰지 않았습니다. 실제 색인은 --apply 를 붙여 다시 실행하세요.')
    return summary
  }

  // ── R4: 컬렉션 부재를 수백 건의 404가 아니라 한 줄의 안내로 끝낸다 ──
  if (!options.skipPreflight) {
    try {
      const stats = await kbCollectionStats(ASK_KB_COLLECTION)
      summary.pointsBefore = stats.points_count ?? null
      logger.info(`[reindex] 사전 점검 OK — status=${stats.status} points=${stats.points_count ?? '?'} model=${stats.model ?? '?'}`)
    } catch (e) {
      if (e instanceof KbHttpError && e.status === 404) {
        summary.outcome = 'COLLECTION_MISSING'
        summary.message =
          `[reindex] 중단: KB 컬렉션 '${ASK_KB_COLLECTION}' 이 존재하지 않습니다.\n` +
          `  컬렉션 생성은 이 스크립트가 할 수 없습니다 — home-m4-api의 POST /v1/kb/collections 는 X-Admin-Token 전용입니다.\n` +
          `  M4 운영자가 '${ASK_KB_COLLECTION}'(model: bge-m3) 컬렉션을 먼저 만든 뒤 다시 실행하세요.`
        logger.error(summary.message)
        return summary
      }
      summary.outcome = 'PREFLIGHT_FAILED'
      summary.message =
        `[reindex] 중단: KB 사전 점검 실패 — ${describeError(e)}\n` +
        `  컬렉션 부재(404)가 아닌 장애입니다(인증/네트워크/서버). 아무것도 쓰지 않았습니다.`
      logger.error(summary.message)
      return summary
    }
  }

  // ── REV-027-001: "덮어쓰기만 하고 지우지 않는다"는 한계를 파일 상단 주석뿐 아니라
  //    **실행 시점**에도 운영자에게 알린다. 이 한계는 비어 있지 않은 컬렉션에서만 의미가
  //    있으므로 판정에 preflight가 이미 읽은 pointsBefore를 재사용한다(새 네트워크 호출 없음).
  //    경고일 뿐 실패가 아니다 — outcome·종료 코드에 영향을 주지 않는다.
  if (summary.pointsBefore != null) {
    if (summary.pointsBefore > 0) {
      logger.warn(
        `[reindex] 주의: 이 컬렉션에는 이미 ${summary.pointsBefore}개의 포인트가 있습니다. 재색인은 덮어쓰기만 하고 삭제하지 않으므로 완전 동기화가 아닙니다 — 내용이 줄어든 소스의 남는 청크는 orphan으로 남아 Ask 검색에 계속 나올 수 있습니다. 완전 재구축이 필요하면 M4 운영자가 컬렉션을 비우고 다시 만든 뒤 실행하세요.`,
      )
    }
    // pointsBefore === 0 → 빈 컬렉션. orphan이 애초에 존재할 수 없으므로 경고하지 않는다.
  } else {
    logger.warn(
      `[reindex] 주의: 기존 포인트 수를 확인하지 못했습니다(--skip-preflight 이거나 stats가 points_count를 주지 않음). 재색인은 덮어쓰기만 하고 삭제하지 않으므로, 컬렉션이 비어 있지 않다면 완전 동기화가 아닙니다 — 내용이 줄어든 소스의 남는 청크는 orphan으로 남아 Ask 검색에 계속 나올 수 있습니다. 완전 재구축이 필요하면 M4 운영자가 컬렉션을 비우고 다시 만든 뒤 실행하세요.`,
    )
  }

  const total = recordingIds.length + knowledgeIds.length
  let done = 0
  let consecutiveFailures = 0
  let aborted = false

  // R1 — 청킹·포인트 ID 규칙은 재구현하지 않고 평상시 동기화 경로를 그대로 호출한다.
  const runOne = async (kind: ReindexKind, id: string): Promise<void> => {
    if (kind === 'recording') await syncRecordingToKb(id)
    else await syncKnowledgeSourceToKb(id)
  }

  for (const [kind, ids] of [
    ['recording', recordingIds],
    ['knowledge', knowledgeIds],
  ] as Array<[ReindexKind, string[]]>) {
    if (aborted) break
    for (const id of ids) {
      try {
        await runOne(kind, id)
        summary.succeeded++
        consecutiveFailures = 0
        if (options.verbose) logger.info(`[reindex]   OK ${kind} ${id}`)
      } catch (e) {
        // R2 — 한 건의 실패가 전체를 중단시키지 않는다. id와 사유를 남기고 계속 진행한다.
        const message = describeError(e)
        summary.failures.push({ kind, id, message })
        summary.failed++
        consecutiveFailures++
        logger.error(`[reindex]   FAIL ${kind} ${id} — ${message}`)
      }
      summary.processed[kind]++
      done++
      if (!options.verbose && done % PROGRESS_EVERY === 0) {
        logger.info(`[reindex] 진행 ${done}/${total} (성공 ${summary.succeeded} / 실패 ${summary.failed})`)
      }
      if (options.maxConsecutiveFailures > 0 && consecutiveFailures >= options.maxConsecutiveFailures) {
        aborted = true
        summary.outcome = 'ABORTED_CONSECUTIVE_FAILURES'
        summary.message =
          `[reindex] 중단: ${consecutiveFailures}건 연속 실패. 개별 데이터 문제가 아니라 공통 원인(컬렉션 삭제·인증 만료·서버 장애)일 가능성이 높습니다.\n` +
          `  남은 대상 ${total - done}건은 시도하지 않았습니다. 원인 해소 후 다시 실행하세요(--max-consecutive-failures 0 으로 비활성화 가능).`
        logger.error(summary.message)
        break
      }
    }
  }

  if (!aborted && summary.succeeded > 0 && !options.skipPreflight) {
    // 쓰기가 실제로 반영됐는지 운영자가 한눈에 보게 한다(GET 1회, 실패해도 무해).
    try {
      const after = await kbCollectionStats(ASK_KB_COLLECTION)
      summary.pointsAfter = after.points_count ?? null
    } catch (e) {
      logger.warn(`[reindex] 사후 point 수 조회 실패(색인 결과와는 무관): ${describeError(e)}`)
    }
  }

  logger.info(
    `[reindex] 완료 — 처리 ${done}/${total} (성공 ${summary.succeeded} / 실패 ${summary.failed})` +
      (summary.pointsBefore != null || summary.pointsAfter != null
        ? `, points ${summary.pointsBefore ?? '?'} → ${summary.pointsAfter ?? '?'}`
        : ''),
  )
  if (summary.failures.length > 0) {
    logger.error(`[reindex] 실패 ${summary.failures.length}건:`)
    for (const f of summary.failures) logger.error(`[reindex]   - ${f.kind} ${f.id}: ${f.message}`)
    for (const hint of retryHint(summary.failures)) logger.error(`[reindex] 재시도: ${hint}`)
  }

  return summary
}

/** 종료 코드 매핑 — `scripts/reindex-kb.ts`와 테스트가 공유한다(REINDEX_USAGE의 표와 동일). */
export function exitCodeFor(summary: ReindexSummary): number {
  switch (summary.outcome) {
    case 'DRY_RUN':
      return 0
    case 'COMPLETED':
      return summary.failed > 0 ? 1 : 0
    case 'COLLECTION_MISSING':
      return 2
    case 'PREFLIGHT_FAILED':
      return 3
    case 'ABORTED_CONSECUTIVE_FAILURES':
      return 4
  }
}
