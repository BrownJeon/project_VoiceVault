/**
 * GET /api/profile/export?audio=1 — 「내 데이터 내려받기」. task-023 라운드 D 사양 §3.
 *
 * ## 왜 동기 스트리밍인가 (§3-3)
 *
 * 다운로드는 **전송 자체가 산출물**이라 비동기(생성→보관→토큰 URL)로 바꾸면 ① 디스크 보관과
 * 만료 청소 ② 보관 파일의 별도 인증(= "URL만 알면 받아지는" 문제를 우리 손으로 만든다)
 * ③ RUNNING 고아 계열 확장이 전부 새로 생긴다. 실측상 서버측 생성이 초 단위(NFS 98.5MB/s,
 * 음성 4건 104MB를 1.36초에 읽음)라 얻는 것도 없다.
 *
 * ## 금지 구현 — ZIP 전체를 Buffer로 조립한 뒤 응답
 *
 * 그 경로 하나가 nginx `proxy_read_timeout` 600초의 **무응답 구간**과 100MB 메모리 스파이크를
 * 동시에 만든다. 여기서는 `zip.outputStream`(Node Readable)을 `Readable.toWeb()`으로 감싸
 * 그대로 흘려보낸다 — 최장 침묵 구간은 "파일 하나 읽기"(실측 0.35초)라 총 소요가 몇 분이어도
 * 타임아웃 조건에 걸리지 않는다. 음성 원본은 반드시 `addFile`(yazl이 지연 스트림으로 읽는다)로
 * 넣고, `addBuffer`는 DB에서 만든 텍스트 산출물에만 쓴다.
 *
 * ## yazl ZIP64 지원 — 설치 후 실측 확인 결과(Leader 조건 §12-R ①)
 *
 * yazl 3.3.1의 `index.js`는 ZIP64를 **자동 적용**한다: 엔트리 단위로
 * `Entry.prototype.useZip64Format()`이 uncompressedSize/compressedSize/localHeaderOffset 중
 * 하나라도 `0xfffffffe`를 넘으면 ZIP64 확장 필드를 붙이고, 중앙 디렉터리 쪽도 엔트리 수
 * `0xffff` 이상 또는 크기·오프셋 `0xffffffff` 이상이면 ZIP64 EOCD 레코드+로케이터를 쓴다
 * (`forceZip64Format` 옵션 없이도 동작). 즉 4GiB 경계는 라이브러리 차원에서 해소돼 있다.
 * **그래도 아래 3.5GiB 가드는 유지한다** — 사양 §3-4의 지시이며, 가드의 실제 목적이 포맷
 * 한계가 아니라 "브라우저·모바일 회선이 감당 못 할 응답을 만들지 않는 것"이기 때문이다
 * (현재 데이터 104MB 기준 여유 34배).
 */
import path from 'node:path'
import fs from 'node:fs/promises'
import { Readable } from 'node:stream'
import { NextResponse } from 'next/server'
import type { NextRequest } from 'next/server'
import yazl from 'yazl'
import { auth } from '@/lib/auth'
import { prisma } from '@/lib/db'
import { getOriginalPath } from '@/lib/storage'
import { getVaultRoot } from '@/lib/vault/paths'
import { assertSafeIdSegment, slugFile } from '@/lib/vault/slug'
import { maskEmail } from '@/lib/auth/oauth/users'
import { buildAnalysisMarkdown, buildExportFilename } from '@/lib/export/analysisExport'
import {
  EXPORT_VAULT_DIR,
  MAX_EXPORT_AUDIO_BYTES,
  buildKnowledgeSourceMarkdown,
  buildManifest,
  buildProfileJson,
  buildTranscriptMarkdown,
  exportDownloadStem,
  exportZipRoot,
} from '@/lib/export/profileExport'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

/** vault 재귀 순회 깊이 상한 — 심볼릭 링크를 건너뛰므로 순환은 불가능하지만, 예상 밖의
 *  깊은 트리에서 응답이 무한정 늘어지지 않도록 바닥을 둔다(현재 vault는 2~3단계). */
const VAULT_MAX_DEPTH = 12

function jsonBuffer(value: unknown): Buffer {
  return Buffer.from(JSON.stringify(value, null, 2), 'utf8')
}

function textBuffer(value: string): Buffer {
  return Buffer.from(value, 'utf8')
}

/**
 * 녹음 원본 파일의 절대경로. `storagePath`의 dirname을 쓰지 않고 **id로 재구성**하는 것은
 * `api/recordings/[id]` DELETE가 확립한 관례다 — 업로드가 중간에 실패한 레코드는
 * `storagePath`가 빈 문자열이라 `dirname('')`이 실행 cwd로 평가된다. 확장자만 가져온다.
 */
function audioPathFor(userId: string, rec: { id: string; storagePath: string }): { abs: string; ext: string } | null {
  const ext = path.extname(rec.storagePath ?? '')
  if (!/^\.[A-Za-z0-9]{1,8}$/.test(ext)) return null
  return { abs: getOriginalPath(userId, rec.id, ext), ext }
}

/** vault 루트 이하의 **일반 파일만** 모은다(디렉터리는 재귀, 심볼릭 링크는 제외 — `Dirent`는
 *  lstat 의미론이라 심볼릭 링크는 `isFile()`이 false다). vault가 아직 없으면 빈 배열. */
async function collectVaultFiles(root: string): Promise<{ abs: string; rel: string }[]> {
  const out: { abs: string; rel: string }[] = []

  async function walk(dir: string, rel: string, depth: number): Promise<void> {
    if (depth > VAULT_MAX_DEPTH) return
    let entries: import('node:fs').Dirent[]
    try {
      entries = await fs.readdir(dir, { withFileTypes: true })
    } catch {
      return
    }
    for (const entry of entries) {
      const abs = path.join(dir, entry.name)
      const nextRel = rel ? `${rel}/${entry.name}` : entry.name
      if (entry.isDirectory()) {
        await walk(abs, nextRel, depth + 1)
      } else if (entry.isFile()) {
        out.push({ abs, rel: nextRel })
      }
    }
  }

  await walk(root, '', 0)
  return out
}

export async function GET(req: NextRequest) {
  const session = await auth()
  if (!session) return NextResponse.json({ ok: false, error: 'unauthorized' }, { status: 401 })

  const userId = session.user.id
  const includeAudio = new URL(req.url).searchParams.get('audio') === '1'

  // 전부 `userId` 스코프. **`$transaction`을 쓰지 않는다** — 대화형 트랜잭션 5초 벽(08-28 ③④)의
  // 재발 경로이고, 읽기 전용 조회에는 원자성이 필요 없다(§3-3).
  const user = await prisma.user.findUnique({
    where: { id: userId },
    select: { email: true, name: true, role: true, plan: true, createdAt: true },
  })
  if (!user) return NextResponse.json({ ok: false, error: 'unauthorized' }, { status: 401 })

  const recordings = await prisma.recording.findMany({
    where: { userId },
    orderBy: { createdAt: 'asc' },
    include: {
      speakers: { orderBy: { label: 'asc' } },
      transcript: { include: { segments: { orderBy: { seq: 'asc' }, include: { speaker: true } } } },
      analyses: {
        orderBy: { createdAt: 'asc' },
        include: { template: { select: { id: true, name: true, category: true } } },
      },
      mindMaps: { orderBy: { createdAt: 'asc' } },
      tags: { include: { tag: true } },
    },
  })
  const knowledgeSources = await prisma.knowledgeSource.findMany({
    where: { userId },
    orderBy: { createdAt: 'asc' },
    include: { notebook: { select: { name: true } }, tags: { include: { tag: true } } },
  })
  const notebooks = await prisma.notebook.findMany({ where: { userId }, orderBy: { createdAt: 'asc' } })
  const tags = await prisma.tag.findMany({ where: { userId }, orderBy: { createdAt: 'asc' } })
  const collections = await prisma.smartCollection.findMany({ where: { userId }, orderBy: { createdAt: 'asc' } })
  const templates = await prisma.template.findMany({ where: { userId, isSystem: false }, orderBy: { createdAt: 'asc' } })
  const qaThreads = await prisma.qaThread.findMany({
    where: { userId },
    orderBy: { createdAt: 'asc' },
    include: { messages: { orderBy: { createdAt: 'asc' } } },
  })
  const shareLogs = await prisma.shareLog.findMany({ where: { userId }, orderBy: { createdAt: 'asc' } })

  // 음성 원본 실측(stat) — 포함 요청일 때만. 파일이 없는 레코드(업로드 실패분)는 건너뛴다.
  const audioFiles: { recordingId: string; abs: string; ext: string }[] = []
  if (includeAudio) {
    let total = 0
    for (const rec of recordings) {
      const located = audioPathFor(userId, rec)
      if (!located) continue
      const stat = await fs.stat(located.abs).catch(() => null)
      if (!stat || !stat.isFile()) continue
      total += stat.size
      if (total > MAX_EXPORT_AUDIO_BYTES) {
        return NextResponse.json(
          {
            ok: false,
            error: 'EXPORT_TOO_LARGE',
            message: "내보내기 용량이 너무 큽니다. '음성 원본 포함'을 해제하고 다시 시도해주세요.",
          },
          { status: 413 },
        )
      }
      audioFiles.push({ recordingId: rec.id, abs: located.abs, ext: located.ext })
    }
  }

  const vaultFiles = await collectVaultFiles(getVaultRoot(userId))

  const now = new Date()

  // ⚠️ **두 값은 서로 다르고, 절대 서로를 대신 쓰면 안 된다**(task-026 R1).
  //
  //   `zipRoot`     ZIP **안**의 최상위 — `users/<userId>`. 서버 레이아웃과 같은 이름이라
  //                 여러 계정 ZIP을 같은 폴더에 풀어도 섞이지 않는다.
  //   `downloadStem` 내려받는 **파일**의 이름 — `voicevault-export-YYYYMMDD-HHmm`.
  //
  // task-026 이전에는 하나(`exportRootName`)가 둘을 겸했고, 그래서 최상위 폴더에 있던
  // 타임스탬프가 "여러 번 받았을 때 덮어쓰기를 막는" 역할을 했다. 최상위가 계정별 고정
  // 이름으로 바뀐 지금, 그 보호는 **파일명 쪽에만 남는다** — `buildExportFilename`에
  // `zipRoot`를 넘기면(슬래시가 `_`로 치환돼 `users_<userId>.zip`이 된다) 매번 같은 이름이
  // 되어 Downloads 폴더에서 조용히 덮어쓰인다. 그래서 인자를 바꿔치기해도 타입 오류가
  // 나지 않는 이 지점을 테스트로 고정해 뒀다(export/__tests__/route.test.ts).
  const zipRoot = exportZipRoot(userId)
  const downloadStem = exportDownloadStem(now)

  const zip = new yazl.ZipFile()

  zip.addBuffer(
    jsonBuffer(
      buildManifest({
        exportedAt: now,
        user: { email: user.email, name: user.name },
        counts: {
          recordings: recordings.length,
          knowledgeSources: knowledgeSources.length,
          notebooks: notebooks.length,
          tags: tags.length,
          collections: collections.length,
          templates: templates.length,
          qaThreads: qaThreads.length,
        },
        includesAudio: includeAudio,
      }),
    ),
    `${zipRoot}/manifest.json`,
  )

  zip.addBuffer(
    jsonBuffer(
      buildProfileJson({
        user,
        notebooks,
        tags,
        collections,
        templates,
        shareLogs,
      }),
    ),
    `${zipRoot}/profile.json`,
  )

  zip.addBuffer(
    jsonBuffer(
      qaThreads.map((t) => ({
        id: t.id,
        title: t.title,
        createdAt: t.createdAt.toISOString(),
        messages: t.messages.map((m) => ({
          id: m.id,
          role: m.role,
          content: m.content,
          citations: m.citations,
          createdAt: m.createdAt.toISOString(),
        })),
      })),
    ),
    `${zipRoot}/qa-threads.json`,
  )

  const audioByRecording = new Map(audioFiles.map((a) => [a.recordingId, a]))

  for (const rec of recordings) {
    // vault 노트 파일명과 같은 규칙(사양 §3-2) — 사람이 읽을 수 있는 제목 + 충돌 없는 id.
    const dir = `${zipRoot}/recordings/${slugFile(rec.title)}-${assertSafeIdSegment(rec.id, 'recordingId')}`
    const segments = rec.transcript?.segments ?? []

    zip.addBuffer(
      jsonBuffer({
        id: rec.id,
        title: rec.title,
        status: rec.status,
        durationSec: rec.durationSec,
        notebookId: rec.notebookId,
        topic: rec.topic,
        purpose: rec.purpose,
        issues: rec.issues,
        createdAt: rec.createdAt.toISOString(),
        tags: rec.tags.map((rt) => ({ id: rt.tag.id, name: rt.tag.name, namespace: rt.tag.namespace })),
        speakers: rec.speakers.map((s) => ({ id: s.id, label: s.label, displayName: s.displayName, colorHex: s.colorHex })),
        transcript: rec.transcript
          ? {
              id: rec.transcript.id,
              language: rec.transcript.language,
              progressPct: rec.transcript.progressPct,
              contentVersion: rec.transcript.contentVersion,
              fullText: rec.transcript.fullText,
              segments: segments.map((seg) => ({
                seq: seg.seq,
                startSec: seg.startSec,
                endSec: seg.endSec,
                text: seg.text,
                editedAt: seg.editedAt?.toISOString() ?? null,
                speakerLabel: seg.speaker?.label ?? null,
                speakerName: seg.speaker?.displayName ?? null,
              })),
            }
          : null,
        analyses: rec.analyses.map((a) => ({
          id: a.id,
          status: a.status,
          templateName: a.template.name,
          templateCategory: a.template.category,
          transcriptVersion: a.transcriptVersion,
          createdAt: a.createdAt.toISOString(),
          resultJson: a.resultJson,
        })),
        mindMaps: rec.mindMaps.map((m) => ({
          id: m.id,
          analysisId: m.analysisId,
          createdAt: m.createdAt.toISOString(),
          dataJson: m.dataJson,
        })),
      }),
      `${dir}/recording.json`,
    )

    if (segments.length > 0) {
      zip.addBuffer(
        textBuffer(
          buildTranscriptMarkdown({
            title: rec.title,
            durationSec: rec.durationSec,
            speakers: rec.speakers.map((s) => ({ label: s.label, displayName: s.displayName })),
            segments: segments.map((seg) => ({
              seq: seg.seq,
              startSec: seg.startSec,
              text: seg.text,
              speaker: seg.speaker ? { label: seg.speaker.label, displayName: seg.speaker.displayName } : null,
            })),
          }),
        ),
        `${dir}/transcript.md`,
      )
    }

    // 시스템 템플릿으로 만든 분석도 포함한다(Leader 판정 §12-R ④) — 템플릿이 시스템 제공이어도
    // **분석 결과는 사용자의 녹음에서 나온 사용자 데이터**다. 빼면 "내 데이터를 받았다"가 거짓이 된다.
    const done = rec.analyses.filter((a) => a.status === 'DONE' && a.resultJson != null)
    done.forEach((a, i) => {
      zip.addBuffer(
        textBuffer(
          buildAnalysisMarkdown(
            { title: rec.title, createdAt: rec.createdAt, topic: rec.topic, purpose: rec.purpose, issues: rec.issues },
            {
              id: a.id,
              templateName: a.template.name,
              templateCategory: a.template.category,
              createdAt: a.createdAt,
              resultJson: a.resultJson,
            },
          ),
        ),
        `${dir}/analysis-${i + 1}-${slugFile(a.template.name)}.md`,
      )
    })

    const audio = audioByRecording.get(rec.id)
    if (audio) {
      // `compress: false` — m4a/wav 원본은 이미 압축돼 있어 deflate가 CPU만 쓰고 크기를 못 줄인다.
      zip.addFile(audio.abs, `${dir}/original${audio.ext}`, { compress: false })
    }
  }

  for (const src of knowledgeSources) {
    zip.addBuffer(
      textBuffer(
        buildKnowledgeSourceMarkdown({
          title: src.title,
          sourceType: src.sourceType,
          originRef: src.originRef,
          createdAt: src.createdAt,
          notebookName: src.notebook?.name ?? null,
          tagNames: src.tags.map((t) => t.tag.name),
          content: src.content,
        }),
      ),
      `${zipRoot}/knowledge-sources/${slugFile(src.title)}-${assertSafeIdSegment(src.id, 'knowledgeSourceId')}.md`,
    )
  }

  // 디렉터리 이름은 서버의 `users/<userId>/knowledge-vault/`와 같다(task-026 R1 — 예전 `vault/`).
  for (const file of vaultFiles) {
    zip.addFile(file.abs, `${zipRoot}/${EXPORT_VAULT_DIR}/${file.rel}`)
  }

  zip.end()

  // yazl의 `outputStream`은 실제로 `PassThrough`(= Readable)이지만 `@types/yazl`이
  // `NodeJS.ReadableStream`으로만 선언해 `Readable.toWeb`의 인자 타입과 맞지 않는다.
  const nodeStream = zip.outputStream as unknown as Readable
  nodeStream.on('error', (e) => {
    // 헤더는 이미 나갔으므로 상태코드를 바꿀 수 없다 — 스트림을 끊어 클라이언트가 잘린
    // 다운로드로 인지하게 하고 로그만 남긴다. 서버 부수효과는 0(산출물을 저장하지 않는다).
    console.error(`[api/profile/export] ZIP 스트림 오류 user=${maskEmail(user.email)}`, e)
    nodeStream.destroy()
  })

  const { asciiFallback, utf8Encoded } = buildExportFilename(downloadStem, 'zip')

  return new Response(Readable.toWeb(nodeStream) as unknown as ReadableStream<Uint8Array>, {
    status: 200,
    headers: {
      'Content-Type': 'application/zip',
      // Content-Length는 없다(청크 전송) — 브라우저 진행률이 불확정으로 보이는 것은 수용하고
      // 화면의 안내 문구가 그 역할을 대신한다(§3-4).
      'Content-Disposition': `attachment; filename="${asciiFallback}"; filename*=UTF-8''${utf8Encoded}`,
      'Cache-Control': 'no-store',
    },
  })
}
