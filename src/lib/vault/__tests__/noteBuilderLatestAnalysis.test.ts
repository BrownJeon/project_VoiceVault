/**
 * task-015 IMP-002 — **AC-14(렌더 개정)** + **AC-4(vault 재생성)** + **AC-B1/B2(화자명·부가정보
 * 전파)** 회귀 테스트.
 *
 * 개정 내용: 노트에 "DONE 분석 전부"를 렌더하던 것을 **templateId당 최신 1건**으로 바꿨다
 * ([[task-005-phase4-obsidian-vault]] 산출물 스펙의 해당 조항 개정). 전사 수정 후 [다시 분석]이
 * 일상 동작이 되면서, 같은 템플릿 분석 섹션이 노트에 계속 쌓이는 것이 실질 문제가 됐기 때문이다.
 * **DB의 Analysis row는 하나도 지우지 않는다** — 렌더에서만 빠진다(이력·감사 원본 보존,
 * `MindMap.analysisId` 고아화 없음). 그 비파괴성도 여기서 함께 고정한다.
 *
 * `recordingNoteConcurrency.test.ts`와 같은 구조: `@/lib/db`만 mock하고 vault 루트를 임시
 * 디렉터리로 돌린 뒤, 렌더·파일 쓰기는 실제 구현 그대로 실행해 **디스크에 쓰인 내용**을 본다.
 */
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'

jest.mock('@/lib/db', () => ({
  prisma: {
    recording: { findUnique: jest.fn(), findMany: jest.fn() },
    notebook: { findMany: jest.fn() },
    user: { findUnique: jest.fn() },
    analysis: { delete: jest.fn(), deleteMany: jest.fn(), update: jest.fn() },
  },
}))

// task-017 — vault 루트가 계정별이 되면서 mock도 임시 루트 아래 userId 폴더를 한 단계 더
// 만든다. 빌더가 userId 전달을 빠뜨리면 `path.join(root, undefined)`가 즉시 터지므로,
// 계정 간 누수가 테스트를 조용히 통과할 수 없다.
jest.mock('../paths', () => {
  const actualPath = jest.requireActual<typeof import('node:path')>('node:path')
  const tmpRoot = (): string =>
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    (global as any).__VV_TMP_VAULT_ROOT__ as string
  return {
    getVaultRoot: (userId: string) => actualPath.join(tmpRoot(), userId),
    resolveVaultPath: (userId: string, ...segments: string[]) => actualPath.join(tmpRoot(), userId, ...segments),
  }
})

import { prisma } from '@/lib/db'
import { noteBuilder, selectLatestDoneAnalyses } from '../noteBuilder'

const SCHEMA = { type: 'object', properties: { summary: { type: 'string' } } }

function analysisRow(over: Partial<{
  id: string
  templateId: string
  transcriptVersion: number | null
  createdAt: Date
  updatedAt: Date
  summary: string
  templateName: string
  category: string
}> = {}) {
  const at = over.createdAt ?? new Date('2026-08-27T09:00:00+09:00')
  return {
    id: over.id ?? 'an-1',
    templateId: over.templateId ?? 'tpl-meeting',
    status: 'DONE',
    transcriptVersion: over.transcriptVersion !== undefined ? over.transcriptVersion : 0,
    createdAt: at,
    updatedAt: over.updatedAt ?? at,
    resultJson: { summary: over.summary ?? '요약문' },
    template: {
      name: over.templateName ?? '회의록',
      category: over.category ?? 'meeting',
      outputSchema: SCHEMA,
    },
  }
}

describe('selectLatestDoneAnalyses (AC-14 판정 기준)', () => {
  const t0 = new Date('2026-08-27T09:00:00Z')
  const t1 = new Date('2026-08-27T10:00:00Z')

  test('templateId당 1건만 남는다', () => {
    const picked = selectLatestDoneAnalyses([
      { id: 'a', templateId: 'T1', transcriptVersion: 0, createdAt: t0 },
      { id: 'b', templateId: 'T1', transcriptVersion: 1, createdAt: t0 },
      { id: 'c', templateId: 'T2', transcriptVersion: 0, createdAt: t0 },
    ])
    expect(picked.map((a) => a.id)).toEqual(['b', 'c'])
  })

  test('1순위는 transcriptVersion 내림차순 — createdAt이 더 늦어도 구버전 분석은 진다', () => {
    // analyze는 세그먼트를 읽은 뒤 과금을 거쳐 row를 만들기 때문에 "구버전을 읽었는데 row는
    // 나중에 생성"되는 역전이 실제로 가능하다. 그때도 최신 전사 기준 분석이 이겨야 한다.
    const picked = selectLatestDoneAnalyses([
      { id: 'new-version-old-row', templateId: 'T1', transcriptVersion: 5, createdAt: t0 },
      { id: 'old-version-new-row', templateId: 'T1', transcriptVersion: 4, createdAt: t1 },
    ])
    expect(picked.map((a) => a.id)).toEqual(['new-version-old-row'])
  })

  test('null transcriptVersion(레거시)은 0으로 간주돼 스탬프된 분석에 진다', () => {
    const picked = selectLatestDoneAnalyses([
      { id: 'legacy', templateId: 'T1', transcriptVersion: null, createdAt: t1 },
      { id: 'stamped', templateId: 'T1', transcriptVersion: 1, createdAt: t0 },
    ])
    expect(picked.map((a) => a.id)).toEqual(['stamped'])
  })

  test('버전 동률이면 createdAt 내림차순', () => {
    const picked = selectLatestDoneAnalyses([
      { id: 'older', templateId: 'T1', transcriptVersion: 2, createdAt: t0 },
      { id: 'newer', templateId: 'T1', transcriptVersion: 2, createdAt: t1 },
    ])
    expect(picked.map((a) => a.id)).toEqual(['newer'])
  })

  test('버전·createdAt까지 동률이면 id 사전순 내림차순(결정적 tie-break)', () => {
    const picked = selectLatestDoneAnalyses([
      { id: 'aaa', templateId: 'T1', transcriptVersion: 2, createdAt: t0 },
      { id: 'zzz', templateId: 'T1', transcriptVersion: 2, createdAt: t0 },
    ])
    expect(picked.map((a) => a.id)).toEqual(['zzz'])
    // 입력 순서를 뒤집어도 같은 승자 — 순서에 따라 결과가 달라지면 tie-break가 아니다.
    const reversed = selectLatestDoneAnalyses([
      { id: 'zzz', templateId: 'T1', transcriptVersion: 2, createdAt: t0 },
      { id: 'aaa', templateId: 'T1', transcriptVersion: 2, createdAt: t0 },
    ])
    expect(reversed.map((a) => a.id)).toEqual(['zzz'])
  })

  test('반환 순서는 입력 순서를 보존한다(렌더 순서가 흔들리지 않게)', () => {
    const picked = selectLatestDoneAnalyses([
      { id: 'first', templateId: 'T1', transcriptVersion: 1, createdAt: t0 },
      { id: 'second', templateId: 'T2', transcriptVersion: 1, createdAt: t0 },
      { id: 'third', templateId: 'T3', transcriptVersion: 1, createdAt: t0 },
    ])
    expect(picked.map((a) => a.id)).toEqual(['first', 'second', 'third'])
  })

  test('빈 입력은 빈 배열', () => {
    expect(selectLatestDoneAnalyses([])).toEqual([])
  })
})

describe('noteBuilder — 렌더 개정과 파생물 재생성(AC-14 / AC-4 / AC-B1·B2)', () => {
  let tmpRoot: string
  let inboxDir: string

  function seedRecording(over: Record<string, unknown> = {}) {
    ;(prisma.recording.findUnique as jest.Mock).mockResolvedValue({
      id: 'rec1',
      userId: 'user-1',
      title: '주간 회의',
      createdAt: new Date('2026-08-27T09:00:00+09:00'),
      durationSec: 120,
      topic: null,
      purpose: null,
      issues: null,
      notebookId: null,
      notebook: null,
      user: { id: 'user-1', role: 'OWNER' },
      speakers: [{ id: 'spk-1', label: 'SPEAKER_00', displayName: null }],
      transcript: null,
      tags: [],
      analyses: [analysisRow()],
      ...over,
    })
  }

  async function readNote(): Promise<string> {
    const files = await fs.readdir(inboxDir)
    return fs.readFile(path.join(inboxDir, files[0]), 'utf8')
  }

  beforeEach(async () => {
    tmpRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'vv-latest-'))
    inboxDir = path.join(tmpRoot, 'user-1', '_Inbox')
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    ;(global as any).__VV_TMP_VAULT_ROOT__ = tmpRoot
    jest.clearAllMocks()
    ;(prisma.user.findUnique as jest.Mock).mockResolvedValue({ role: 'OWNER' })
    ;(prisma.recording.findMany as jest.Mock).mockResolvedValue([])
    ;(prisma.notebook.findMany as jest.Mock).mockResolvedValue([])
  })

  afterEach(async () => {
    await fs.rm(tmpRoot, { recursive: true, force: true })
  })

  test('AC-14 같은 템플릿의 옛 분석은 노트에서 빠지고 최신 1건만 렌더된다', async () => {
    seedRecording({
      analyses: [
        analysisRow({ id: 'an-old', transcriptVersion: 0, summary: '수정 전 요약' }),
        analysisRow({ id: 'an-new', transcriptVersion: 1, summary: '수정 후 요약' }),
      ],
    })

    await noteBuilder('rec1')

    const content = await readNote()
    expect(content).toContain('수정 후 요약')
    expect(content).not.toContain('수정 전 요약')
    // `## 회의록` 섹션이 두 벌 쌓이지 않는다.
    expect(content.match(/^## 회의록$/gm)?.length).toBe(1)
  })

  test('AC-14 DB의 Analysis row는 하나도 지우지 않는다(비파괴 — 이력·MindMap 참조 보존)', async () => {
    seedRecording({
      analyses: [
        analysisRow({ id: 'an-old', transcriptVersion: 0, summary: '옛 요약' }),
        analysisRow({ id: 'an-new', transcriptVersion: 1, summary: '새 요약' }),
      ],
    })

    await noteBuilder('rec1')

    expect(prisma.analysis.delete).not.toHaveBeenCalled()
    expect(prisma.analysis.deleteMany).not.toHaveBeenCalled()
    expect(prisma.analysis.update).not.toHaveBeenCalled()
  })

  test('AC-14 서로 다른 템플릿의 분석은 둘 다 남는다', async () => {
    seedRecording({
      analyses: [
        analysisRow({ id: 'an-1', templateId: 'tpl-meeting', templateName: '회의록', summary: '회의 요약' }),
        analysisRow({ id: 'an-2', templateId: 'tpl-lecture', templateName: '강의노트', category: 'lecture', summary: '강의 요약' }),
      ],
    })

    await noteBuilder('rec1')

    const content = await readNote()
    expect(content).toContain('회의 요약')
    expect(content).toContain('강의 요약')
  })

  test('AC-4 "## 전사 원문" 블록은 실행 시점의 DB 세그먼트를 그대로 담는다(수정문 반영)', async () => {
    seedRecording({
      transcript: {
        segments: [
          { seq: 0, startSec: 0, endSec: 3, text: '정정된 첫 문장', speaker: { displayName: null, label: 'SPEAKER_00' } },
        ],
      },
    })

    await noteBuilder('rec1')

    const content = await readNote()
    expect(content).toContain('## 전사 원문')
    expect(content).toContain('정정된 첫 문장')
  })

  test('AC-4 DONE 분석이 없는 녹음은 no-op — 노트를 만들지 않는다', async () => {
    seedRecording({ analyses: [] })

    await noteBuilder('rec1')

    await expect(fs.readdir(inboxDir)).rejects.toMatchObject({ code: 'ENOENT' })
  })

  test('AC-B1 화자 표시명이 프론트매터와 전사 원문 블록에 반영된다', async () => {
    seedRecording({
      speakers: [{ id: 'spk-1', label: 'SPEAKER_00', displayName: '김팀장' }],
      transcript: {
        segments: [
          { seq: 0, startSec: 0, endSec: 3, text: '안녕하세요', speaker: { displayName: '김팀장', label: 'SPEAKER_00' } },
        ],
      },
    })

    await noteBuilder('rec1')

    const content = await readNote()
    expect(content).toContain('speakers:\n  - "김팀장"')
    expect(content).toContain('**김팀장**')
    expect(content).not.toContain('SPEAKER_00')
  })

  test('AC-B2 topic/purpose가 프론트매터와 info 콜아웃에 반영된다', async () => {
    seedRecording({ topic: '분기 계획', purpose: '우선순위 확정', issues: '예산 미정' })

    await noteBuilder('rec1')

    const content = await readNote()
    expect(content).toContain('topic: "분기 계획"')
    expect(content).toContain('purpose: "우선순위 확정"')
    expect(content).toContain('주제: 분기 계획 · 목적: 우선순위 확정 · 이슈: 예산 미정')
  })

  // ── task-015 REV-015-2R M-3 — vault 노트의 stale 콜아웃 ──────────────────────
  //
  // 고정 대상: "전사를 수정하면 노트의 `## 전사 원문`은 **새 텍스트**로 갱신되는데 같은 노트의
  // 분석 섹션은 **수정 전 전사 기준** 결과를 아무 표식 없이 싣는다"는 상태. 화면
  // (`AnalysisResultPanel`)에만 배지가 있어 이 제품의 주요 소비면인 Obsidian 사용자는
  // 어긋남을 알 수 없었다. 판정 규칙은 화면과 같은 단일 출처(`isAnalysisStale`)를 쓴다.

  const STALE_HEAD = '> [!warning] 수정 전 전사 기준'

  test('M-3 전사 수정 후 재분석하지 않은 분석 섹션에 경고 콜아웃이 붙는다', async () => {
    seedRecording({
      analyses: [analysisRow({ transcriptVersion: 1, summary: '수정 전 요약' })],
      transcript: {
        contentVersion: 2,
        segments: [
          { seq: 0, startSec: 0, endSec: 3, text: '정정된 첫 문장', speaker: { displayName: null, label: 'SPEAKER_00' } },
        ],
      },
    })

    await noteBuilder('rec1')

    const content = await readNote()
    expect(content).toContain(`${STALE_HEAD} (분석 v1 → 현재 v2)`)
    // 콜아웃은 해당 분석 섹션 **머리**에 온다 — 노트를 위에서 읽는 사람이 결과보다 먼저 본다.
    expect(content).toContain(`## 회의록\n\n${STALE_HEAD}`)
    // 갱신된 전사 원문과 구버전 분석이 같은 노트에 공존하는 상황 자체는 그대로다(자동 재분석 없음).
    expect(content).toContain('정정된 첫 문장')
    expect(content).toContain('수정 전 요약')
  })

  test('M-3 최신 전사 기준 분석에는 콜아웃이 붙지 않는다', async () => {
    seedRecording({
      analyses: [analysisRow({ transcriptVersion: 2 })],
      transcript: {
        contentVersion: 2,
        segments: [{ seq: 0, startSec: 0, endSec: 3, text: '문장', speaker: { displayName: null, label: 'SPEAKER_00' } }],
      },
    })

    await noteBuilder('rec1')

    expect(await readNote()).not.toContain(STALE_HEAD)
  })

  test('M-3 레거시 분석(transcriptVersion null)은 0으로 간주돼, 한 번이라도 수정된 전사에서는 stale로 표시된다', async () => {
    seedRecording({
      analyses: [analysisRow({ transcriptVersion: null })],
      transcript: {
        contentVersion: 1,
        segments: [{ seq: 0, startSec: 0, endSec: 3, text: '문장', speaker: { displayName: null, label: 'SPEAKER_00' } }],
      },
    })

    await noteBuilder('rec1')

    expect(await readNote()).toContain(`${STALE_HEAD} (분석 v0 → 현재 v1)`)
  })

  test('M-3 전사가 없는 녹음은 비교 기준이 없어 콜아웃을 붙이지 않는다(오탐 방지)', async () => {
    seedRecording({ analyses: [analysisRow({ transcriptVersion: 1 })], transcript: null })

    await noteBuilder('rec1')

    expect(await readNote()).not.toContain(STALE_HEAD)
  })

  test('M-3 같은 노트에서 stale 분석에만 콜아웃이 붙는다(템플릿별 독립 판정)', async () => {
    seedRecording({
      analyses: [
        analysisRow({ id: 'an-1', templateId: 'tpl-meeting', templateName: '회의록', transcriptVersion: 1, summary: '옛 기준' }),
        analysisRow({ id: 'an-2', templateId: 'tpl-lecture', templateName: '강의노트', category: 'lecture', transcriptVersion: 2, summary: '새 기준' }),
      ],
      transcript: {
        contentVersion: 2,
        segments: [{ seq: 0, startSec: 0, endSec: 3, text: '문장', speaker: { displayName: null, label: 'SPEAKER_00' } }],
      },
    })

    await noteBuilder('rec1')

    const content = await readNote()
    expect(content.split(STALE_HEAD).length - 1).toBe(1)
    expect(content).toContain(`## 회의록\n\n${STALE_HEAD}`)
    expect(content).toContain('## 강의노트\n\n### 요약')
  })
})
