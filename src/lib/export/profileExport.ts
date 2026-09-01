/**
 * 「내 데이터 내려받기」 ZIP의 **순수 빌더** — task-023 라운드 D 사양 §9-1/§3-2.
 *
 * `analysisExport.ts`와 같은 관례로 DB·파일시스템에 접근하지 않는다. 조회와 스트리밍은
 * 호출부(`api/profile/export/route.ts`)가 담당하고, 여기서는 "무엇을 어떤 문자열/객체로
 * 담을지"만 결정한다 — 그래야 ZIP을 실제로 만들지 않고도 내용물을 단위 테스트할 수 있다.
 *
 * KST 포맷·재생시간·세그먼트 시각은 전부 `vault/kstDate.ts`를 재사용한다(사양 §8
 * "재사용(수정 금지)" 목록). 이 파일이 자체 포맷을 들고 있으면 vault 노트와 내보내기가
 * 서로 다른 시각 표기를 갖게 된다.
 */
import { assertSafePathSegment } from '@/lib/dataPaths'
import { formatDurationClock, formatKstFrontmatterDatetime, formatSegmentTime } from '@/lib/vault/kstDate'

/**
 * 「음성 원본 포함」 내보내기 용량 가드(§3-4). **라우트와 화면이 이 상수 하나를 공유해야 한다** —
 * 두 벌이 되면 "받을 수 있다고 안내해놓고 413"이라는 어긋남이 조용히 생긴다.
 *
 * 근거: yazl 3.3.1은 ZIP64를 자동 적용하므로 4GiB 포맷 경계는 이미 해소돼 있다(export 라우트
 * 상단 주석에 실측 확인 결과 기록). 그럼에도 가드를 유지하는 이유는 포맷 한계가 아니라
 * "모바일 회선이 감당 못 할 응답을 만들지 않는다"는 운영 판단이다(현재 데이터 104MB 기준 34배 여유).
 */
export const MAX_EXPORT_AUDIO_BYTES = 3.5 * 1024 * 1024 * 1024

/**
 * **다운로드 파일명의 stem** — `voicevault-export-YYYYMMDD-HHmm`(KST). `.zip`은
 * `buildExportFilename`이 붙인다.
 *
 * `formatKstFrontmatterDatetime`(`YYYY-MM-DDTHH:mm`)에서 구분자만 걷어내 파생시킨다.
 * KST 변환 로직을 여기서 다시 쓰지 않기 위한 것 — 두 벌이 되면 한쪽만 고쳐지는 날이 온다.
 * 결과는 항상 ASCII `[a-z0-9-]`뿐이라 파일명·헤더 어디에 넣어도 안전하다.
 *
 * ⚠️ **task-026 R1 이전에는 이 값이 ZIP 최상위 폴더명까지 겸했다**(이름도 `exportRootName`
 * 이었다). 최상위가 `users/<userId>/`(→ `exportZipRoot`)로 바뀌면서 두 용도가 갈라졌고,
 * **여러 번 내려받았을 때 덮어쓰기를 막는 장치는 이제 이 파일명 하나에만 남는다.**
 * 그래서 이름을 "root"에서 "download stem"으로 바꿨다 — 한쪽 이름을 그대로 둔 채
 * `buildExportFilename(zipRoot, 'zip')`로 잘못 이어붙이면 파일명이 날짜를 잃고
 * `users_<userId>.zip`(슬래시가 `_`로 치환된다)이 되어 매번 같은 이름으로 덮어쓴다.
 */
export function exportDownloadStem(now: Date): string {
  const [date, time] = formatKstFrontmatterDatetime(now).split('T')
  return `voicevault-export-${date.replace(/-/g, '')}-${time.replace(':', '')}`
}

/**
 * ZIP **내부** 최상위 경로 — `users/<userId>`(task-026 R1).
 *
 * 서버 실제 레이아웃(`files/voicevault/users/<userId>/`, `dataPaths.USERS_ROOT`)과 같은
 * 이름을 쓴다. 목적은 두 가지다: ① 여러 계정의 ZIP을 같은 폴더에 풀어도 서로 섞이지 않는다
 * ② 서버와 로컬 사본의 폴더 구조를 눈으로 대조할 수 있다.
 *
 * `userId`는 ZIP 엔트리 경로 구성요소가 되므로 `dataPaths`의 단일 규칙으로 검증한다
 * (`[A-Za-z0-9_-]{1,64}`). 검증 없이 넣으면 `..`가 섞인 값이 압축 해제 도구에 따라
 * ZIP 밖으로 쓰이는 zip-slip이 된다 — 값의 출처가 세션이라 현재 도달 불가하지만,
 * 파일시스템 경로와 같은 fail-closed 규칙을 여기에도 둔다.
 */
export function exportZipRoot(userId: string): string {
  return `users/${assertSafePathSegment(userId, 'userId')}`
}

/**
 * ZIP 안에서 Obsidian 노트가 들어가는 디렉터리 이름. 서버의
 * `users/<userId>/knowledge-vault/`와 **같은 이름**이어야 한다(task-026 R1 — 예전에는
 * `vault/`였다). 라우트와 테스트가 이 상수를 공유해 이름이 두 벌로 갈라지지 않게 한다.
 */
export const EXPORT_VAULT_DIR = 'knowledge-vault'

/**
 * 사람이 읽는 용량 표기 — §7 「음성 원본 포함 (약 {size})」에 들어간다.
 *
 * 1024 기반(KiB/MiB/GiB)으로 계산하되 라벨은 관용 표기(KB/MB/GB)를 쓴다. 10 미만일 때만
 * 소수 첫째 자리를 남기는 이유는 "0 MB"처럼 0으로 반올림되어 **데이터가 없는 것처럼 보이는**
 * 표시를 막기 위해서다.
 */
export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B'
  if (bytes < 1024) return `${Math.round(bytes)} B`

  const units = ['KB', 'MB', 'GB', 'TB'] as const
  let value = bytes / 1024
  let unitIndex = 0
  while (value >= 1024 && unitIndex < units.length - 1) {
    value /= 1024
    unitIndex += 1
  }
  const rendered = value < 10 ? value.toFixed(1) : String(Math.round(value))
  return `${rendered} ${units[unitIndex]}`
}

// ─── transcript.md (§9-1) ────────────────────────────────────────────────────

export interface ExportSpeakerRef {
  label: string
  displayName: string | null
}

export interface ExportSegmentInput {
  seq: number
  startSec: number
  text: string
  speaker: ExportSpeakerRef | null
}

export interface ExportTranscriptInput {
  title: string
  durationSec: number | null
  speakers: ExportSpeakerRef[]
  segments: ExportSegmentInput[]
}

/** 화자 표기 우선순위 — 표시명 → STT 원본 라벨 → 화자 미상(화자분리 실패/미할당 세그먼트). */
function speakerName(speaker: ExportSpeakerRef | null): string {
  if (!speaker) return '화자 미상'
  const displayName = speaker.displayName?.trim()
  if (displayName) return displayName
  const label = speaker.label?.trim()
  return label || '화자 미상'
}

/**
 * 전사 전문을 사람이 읽을 수 있는 Markdown 한 장으로 만든다(§9-1 의사코드 그대로).
 *
 * `durationSec`이 null인 경우(ffprobe 실패로 길이를 못 잰 녹음)는 `00:00`으로 찍지 않는다 —
 * 0초짜리 녹음이라는 **없는 사실**을 만들어내기 때문이다.
 */
export function buildTranscriptMarkdown(rec: ExportTranscriptInput): string {
  const duration = rec.durationSec != null ? formatDurationClock(rec.durationSec) : '알 수 없음'
  const lines: string[] = [
    `# ${rec.title} — 전사`,
    '',
    `- 길이: ${duration} · 화자 ${rec.speakers.length}명 · 세그먼트 ${rec.segments.length}개`,
    '',
  ]
  for (const seg of rec.segments) {
    lines.push(`[${formatSegmentTime(seg.startSec)}] ${speakerName(seg.speaker)}: ${seg.text}`)
  }
  lines.push('')
  return lines.join('\n')
}

// ─── knowledge-sources/*.md ──────────────────────────────────────────────────

export interface ExportKnowledgeSourceInput {
  title: string
  sourceType: string
  originRef: string | null
  createdAt: Date
  notebookName: string | null
  tagNames: string[]
  content: string
}

/** 외부 지식 소스 1건을 Markdown으로. 본문은 사용자가 넣은 원문 그대로 보존한다. */
export function buildKnowledgeSourceMarkdown(src: ExportKnowledgeSourceInput): string {
  const lines: string[] = [`# ${src.title}`, '', `- 등록 시각: ${formatKstFrontmatterDatetime(src.createdAt)}`, `- 출처 유형: ${src.sourceType}`]
  if (src.originRef) lines.push(`- 출처: ${src.originRef}`)
  if (src.notebookName) lines.push(`- 노트북: ${src.notebookName}`)
  if (src.tagNames.length > 0) lines.push(`- 태그: ${src.tagNames.join(', ')}`)
  lines.push('', '## 본문', '', src.content, '')
  return lines.join('\n')
}

// ─── manifest.json / profile.json ────────────────────────────────────────────

export interface ExportCounts {
  recordings: number
  knowledgeSources: number
  notebooks: number
  tags: number
  collections: number
  templates: number
  qaThreads: number
}

export interface ExportManifest {
  exportVersion: 1
  exportedAt: string
  user: { email: string; name: string | null }
  counts: ExportCounts
  includesAudio: boolean
}

export function buildManifest(params: {
  exportedAt: Date
  user: { email: string; name: string | null }
  counts: ExportCounts
  includesAudio: boolean
}): ExportManifest {
  return {
    exportVersion: 1,
    exportedAt: params.exportedAt.toISOString(),
    user: { email: params.user.email, name: params.user.name },
    counts: params.counts,
    includesAudio: params.includesAudio,
  }
}

export interface ExportProfileJsonInput {
  user: { email: string; name: string | null; role: string; plan: string | null; createdAt: Date }
  notebooks: { id: string; name: string; createdAt: Date }[]
  tags: { id: string; name: string; namespace: string | null; createdAt: Date }[]
  collections: { id: string; name: string; filterJson: unknown; createdAt: Date }[]
  templates: { id: string; name: string; category: string; description: string | null; promptTemplate: string; outputSchema: unknown; createdAt: Date }[]
  shareLogs: { id: string; recordingId: string; channel: string; recipientRef: string; status: string; createdAt: Date }[]
}

/**
 * 계정 메타 묶음. **이메일 전문이 들어간다** — 사양 §5: 내보내기 산출물은 본인에게만
 * 스트리밍되는 본인 데이터이므로 `maskEmail`을 쓰지 않는다(마스킹 대상은 서버 로그 쪽).
 */
export function buildProfileJson(input: ExportProfileJsonInput) {
  return {
    user: {
      email: input.user.email,
      name: input.user.name,
      role: input.user.role,
      plan: input.user.plan,
      createdAt: input.user.createdAt.toISOString(),
    },
    notebooks: input.notebooks.map((n) => ({ id: n.id, name: n.name, createdAt: n.createdAt.toISOString() })),
    tags: input.tags.map((t) => ({ id: t.id, name: t.name, namespace: t.namespace, createdAt: t.createdAt.toISOString() })),
    smartCollections: input.collections.map((c) => ({
      id: c.id,
      name: c.name,
      filterJson: c.filterJson,
      createdAt: c.createdAt.toISOString(),
    })),
    templates: input.templates.map((t) => ({
      id: t.id,
      name: t.name,
      category: t.category,
      description: t.description,
      promptTemplate: t.promptTemplate,
      outputSchema: t.outputSchema,
      createdAt: t.createdAt.toISOString(),
    })),
    shareLogs: input.shareLogs.map((l) => ({
      id: l.id,
      recordingId: l.recordingId,
      channel: l.channel,
      recipientRef: l.recipientRef,
      status: l.status,
      createdAt: l.createdAt.toISOString(),
    })),
  }
}

// ─── 구독 상태 → 화면 문구 (§2-3 매핑표) ──────────────────────────────────────

/**
 * §2-3 우선순위 순 매핑. `computeEffectiveState`(순수)의 결과 + `cancelAtPeriodEnd`만으로
 * 결정되므로 여기도 순수 함수다 — 화면과 테스트가 같은 문자열을 공유한다.
 */
export function subscriptionStateLabel(
  state: 'NONE' | 'ACTIVE' | 'PAST_DUE' | 'CANCELED',
  cancelAtPeriodEnd: boolean,
): string {
  if (state === 'ACTIVE' && cancelAtPeriodEnd) return '해지 예약됨'
  if (state === 'ACTIVE') return '이용 중'
  if (state === 'PAST_DUE') return '결제 지연 — 유예 기간'
  if (state === 'CANCELED') return '해지됨'
  return '미가입'
}
