/**
 * DELETE /api/profile/data — 「전체 데이터 삭제」. task-023 라운드 D 사양 §4.
 *
 * ## 지우는 것 / 남기는 것 (§4-1)
 *
 * 지운다: Recording(+CASCADE로 Speaker/Transcript/Segment/Analysis/MindMap/RecordingTag/
 * **ShareLink**) · KnowledgeSource(+CASCADE) · 사용자 Template(`isSystem:false`) · Tag ·
 * Notebook · SmartCollection · QaThread(+QaMessage) · `users/<userId>/` 파일 전체 ·
 * Qdrant 청크.
 * 남긴다: `User` 행(탈퇴가 아니라 데이터 삭제다) · `Subscription`/`TokenLedgerEntry`/
 * `UsageEvent`/`PaymentOrder`/`BillingEvent`(금전·감사 기록) · 시스템 템플릿(`userId:null`,
 * 공용 자산) · `ShareLog`(발송 감사 로그 — 기존 단건 DELETE와 같은 정책) · `ExternalApiKey`
 * (데이터가 아니라 설정. 대상이 비어도 deny로 수렴해 무해).
 *
 * ## Qdrant 일관성 — 선독(先讀) 순서가 계약이다
 *
 * 청크 수는 세그먼트·content로 계산하는데 CASCADE 후에는 계산할 수 없다. 그래서 **DB를 지우기
 * 전에** 읽어둔다(REV-008 [HIGH]와 같은 근거, 기존 단건 DELETE 계약 그대로). 이걸 놓치면
 * DB·파일은 지워졌는데 Ask 검색에는 삭제된 내용이 계속 나온다.
 *
 * ## `$transaction`으로 묶지 않는 이유 (§4-2)
 *
 * 08-28에 대화형 트랜잭션 5초 벽에 두 번 걸린 프로젝트다. 524세그먼트 CASCADE처럼 소요를
 * 예측할 수 없는 작업을 한 트랜잭션에 넣으면 같은 벽이 세 번째로 재발한다. 대신 **모든 단계가
 * 멱등**이라 중간 실패 후 재실행하면 남은 것부터 이어서 정리된다(§7 실패 문구가 그것을 안내).
 */
import path from 'node:path'
import fs from 'node:fs/promises'
import { NextResponse } from 'next/server'
import type { NextRequest } from 'next/server'
import { auth } from '@/lib/auth'
import { prisma } from '@/lib/db'
import { USERS_ROOT, assertSafePathSegment } from '@/lib/dataPaths'
import { deleteKnowledgeSourceFromKb, deleteRecordingFromKb } from '@/lib/ai/kbSync'
import { maskEmail } from '@/lib/auth/oauth/users'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

/** 클라이언트 입력 확인과 **이중 방어**로 서버가 다시 검사하는 확인 문자열(§4-2). */
const CONFIRM_PHRASE = '전체삭제'

export async function DELETE(req: NextRequest) {
  const session = await auth()
  if (!session) return NextResponse.json({ ok: false, error: 'unauthorized' }, { status: 401 })

  const body = (await req.json().catch(() => null)) as { confirm?: unknown } | null
  if (body?.confirm !== CONFIRM_PHRASE) {
    return NextResponse.json({ ok: false, error: 'CONFIRM_MISMATCH' }, { status: 400 })
  }

  const userId = session.user.id

  // ① 선독 — 삭제 후에는 계산 불가한 Qdrant 청크 근거만 최소로 읽는다.
  const recordings = await prisma.recording.findMany({
    where: { userId },
    select: {
      id: true,
      transcript: { select: { segments: { select: { seq: true, startSec: true, endSec: true } } } },
    },
  })
  const knowledgeSources = await prisma.knowledgeSource.findMany({
    where: { userId },
    select: { id: true, content: true },
  })

  // ② 순차 deleteMany. 순서가 의미 있는 곳은 하나뿐이다 — `Analysis.templateId`가
  //    `onDelete: Restrict`라 Recording(→Analysis CASCADE)을 먼저 지워야 Template이 지워진다.
  let deleted: {
    recordings: number
    knowledgeSources: number
    templates: number
    tags: number
    notebooks: number
    collections: number
    qaThreads: number
  }
  try {
    const recordingsDeleted = await prisma.recording.deleteMany({ where: { userId } })
    const knowledgeSourcesDeleted = await prisma.knowledgeSource.deleteMany({ where: { userId } })
    const templatesDeleted = await prisma.template.deleteMany({ where: { userId, isSystem: false } })
    const tagsDeleted = await prisma.tag.deleteMany({ where: { userId } })
    const notebooksDeleted = await prisma.notebook.deleteMany({ where: { userId } })
    const collectionsDeleted = await prisma.smartCollection.deleteMany({ where: { userId } })
    const qaThreadsDeleted = await prisma.qaThread.deleteMany({ where: { userId } })
    deleted = {
      recordings: recordingsDeleted.count,
      knowledgeSources: knowledgeSourcesDeleted.count,
      templates: templatesDeleted.count,
      tags: tagsDeleted.count,
      notebooks: notebooksDeleted.count,
      collections: collectionsDeleted.count,
      qaThreads: qaThreadsDeleted.count,
    }
  } catch (e) {
    console.error(`[api/profile/data] DB 삭제 실패 user=${maskEmail(session.user.email)}`, e)
    return NextResponse.json({ ok: false, error: 'DELETE_FAILED' }, { status: 500 })
  }

  // ③ 파일 — 녹음 원본과 knowledge-vault가 같은 계정 폴더 아래에 있으므로 통째로 지운다.
  //    vault는 DB에서 파생된 뷰라 노트·MOC·`.base`를 개별 정리할 필요가 없다.
  //    `.catch()`가 아니라 try/catch인 이유: `assertSafePathSegment`가 **인자 평가 시점에**
  //    동기 throw할 수 있어 프라미스 체인의 `.catch`가 잡지 못한다(REV-017 L-1과 동일).
  try {
    await fs.rm(path.join(USERS_ROOT, assertSafePathSegment(userId, 'userId')), { recursive: true, force: true })
  } catch (e) {
    console.error(`[api/profile/data] 사용자 파일 정리 실패 user=${maskEmail(session.user.email)}`, e)
  }

  // ④ Qdrant — fire-and-forget. 응답을 막지 않고, 실패해도 되돌리지 않는다(이미 사라진 DB를
  //    되살리는 것이 더 나쁘다는 기존 계약 승계). 두 헬퍼 모두 멱등이라 재실행으로 수렴한다.
  for (const rec of recordings) {
    deleteRecordingFromKb(rec.id, rec.transcript?.segments ?? []).catch((e) => {
      console.error(`[api/profile/data] KB 정리 실패 recording=${rec.id}`, e)
    })
  }
  for (const src of knowledgeSources) {
    deleteKnowledgeSourceFromKb(src.id, src.content).catch((e) => {
      console.error(`[api/profile/data] KB 정리 실패 knowledgeSource=${src.id}`, e)
    })
  }

  return NextResponse.json({ ok: true, deleted })
}
