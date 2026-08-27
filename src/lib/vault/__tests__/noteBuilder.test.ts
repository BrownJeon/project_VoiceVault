/**
 * `noteBuilder.ts` 순수 렌더러 단위 테스트 — task-005 analyst 산출물7 "테스트 데이터셋
 * 3종 + 기대 산출 전문"을 실제 파일시스템 없이 반환 문자열 스냅샷으로 검증한다.
 *
 * 실제 시스템 템플릿(`SYSTEM_TEMPLATES`)의 outputSchema를 그대로 가져와 쓴다 — 시드
 * 데이터와 분리된 임의 스키마를 test에서 새로 만들면 실제 노트 생성 경로(`noteBuilder()`
 * → analyze 라우트가 넘기는 실제 `Template.outputSchema`)와의 괴리가 생기기 때문이다.
 */
import { SYSTEM_TEMPLATES } from '@/lib/ai/systemTemplates'
import type { JsonSchemaNode } from '@/lib/ai/promptBuilder'
import {
  buildRecordingNote,
  selectRelatedRecordings,
  type RecordingNoteInput,
  type RecordingNoteAnalysisInput,
  type RelatedCandidate,
} from '../noteBuilder'
import { resolveVaultPath } from '../paths'

function templateFor(id: string): { name: string; category: string; outputSchema: JsonSchemaNode } {
  const tpl = SYSTEM_TEMPLATES.find((t) => t.id === id)
  if (!tpl) throw new Error(`fixture 오류: ${id} 템플릿을 찾을 수 없음`)
  return { name: tpl.name, category: tpl.category, outputSchema: tpl.outputSchema }
}

function kst(iso: string): Date {
  // 입력은 항상 "+09:00" 오프셋을 명시한 KST 시각 문자열(mock 데이터셋 표기 그대로).
  return new Date(iso)
}

function analysisInput(templateId: string, resultJson: Record<string, unknown>): RecordingNoteAnalysisInput {
  const tpl = templateFor(templateId)
  // `staleNotice: null` = "수정 전 전사 기준" 경고 콜아웃 미표시(task-015 REV-015-2R M-3).
  // 판정은 DB 래퍼가 끝내고 순수 렌더러는 결과만 받으므로, 스냅샷 fixture는 여기서 결론만 준다.
  return { templateName: tpl.name, templateCategory: tpl.category, resultJson, outputSchema: tpl.outputSchema, staleNotice: null }
}

// ── 공용 mock 태그 (analyst 산출물7 "공통 mock") ──────────────────────────────

const TAG_DEV = { id: 'tagmockdev01', name: '개발', namespace: null as string | null }
const TAG_PRD = { id: 'tagmockprd01', name: '제품', namespace: 'domain' as string | null }

// ── mock 1 — meeting, 풀옵션 ──────────────────────────────────────────────────

const MOCK1_RECORDING_ID = 'cmock1meeting0001'
const MOCK1_TITLE = '주간 제품 회의: 8월 4주차'

const mock1Analyses: RecordingNoteAnalysisInput[] = [
  analysisInput('tpl-meeting', {
    summary:
      'V2 출시 일정을 확정하기 위해 QA 진행 상황과 배포 준비를 점검했다. QA 인력 부족으로 일정 지연 우려가 제기됐으나 회귀 범위를 축소해 대응하기로 했다. 출시일은 9월 12일로 확정됐다.',
    participants: ['김부장', '이대리'],
    agenda: ['QA 진행 상황 점검', '출시일 확정'],
    decisions: ['출시일을 9월 12일로 확정', '회귀 테스트 범위를 핵심 시나리오로 축소'],
    actionItems: [
      { task: 'QA 일정 재산정', assignee: '이대리', dueDate: '금요일까지' },
      { task: '배포 리허설 일정 공지', assignee: null, dueDate: null },
    ],
    keyPoints: ['QA 인력 충원은 다음 분기에 재논의'],
    openIssues: ['배포 리스크 점검 체크리스트 미완성'],
  }),
]

const mock1Segments = [
  { seq: 0, startSec: 0.0, endSec: 14.2, text: '그럼 주간 제품 회의 시작하겠습니다. 오늘 안건은 QA 진행 상황하고 출시일 확정입니다.', speakerLabel: '김부장' },
  { seq: 1, startSec: 14.2, endSec: 41.8, text: 'QA는 현재 60% 진행됐는데 인력이 부족해서 일정이 빠듯합니다.', speakerLabel: '이대리' },
  { seq: 2, startSec: 41.8, endSec: 70.5, text: '그러면 회귀 범위를 핵심 시나리오로 줄이고, 출시일은 9월 12일로 확정하죠.', speakerLabel: '김부장' },
  { seq: 3, startSec: 70.5, endSec: 92.0, text: '네, 제가 금요일까지 QA 일정 다시 산정해서 공유드리겠습니다.', speakerLabel: '이대리' },
]

// ── mock 2 — personal, 최소 조합 ──────────────────────────────────────────────

const MOCK2_RECORDING_ID = 'cmock2personal001'
const MOCK2_TITLE = '아이디어 메모 #3 (출근길)'

const mock2Analyses: RecordingNoteAnalysisInput[] = [
  analysisInput('tpl-personal', {
    summary: '출근길에 떠올린 녹음 검색 개선 아이디어와 이번 주 할 일을 정리했다.',
    thoughts: ['녹음이 쌓일수록 검색이 안 되면 쓸모가 없어진다', '태그를 손으로 다는 건 오래 못 간다'],
    todos: [{ task: '검색 개선 관련 자료 조사하기', priority: 'MEDIUM' }],
    ideas: ['전사 키워드로 태그 후보를 자동 추천'],
    mood: null,
  }),
]

// speakerLabel은 `displayName ?? label`이다 — mock2는 Speaker 행 자체는 존재하고
// (label:"SPEAKER_00") displayName만 null인 경우라 "SPEAKER_00"으로 해석된다.
// "(화자 미상)" 폴백은 세그먼트에 연결된 Speaker가 아예 없을 때(speakerId null)만 쓰인다.
const mock2Segments = [
  { seq: 0, startSec: 0.0, endSec: 35.0, text: '메모. 녹음이 쌓일수록 검색이 안 되면 쓸모가 없어지니까, 태그 자동 추천을 알아보자.', speakerLabel: 'SPEAKER_00' },
]

// ── mock 3 — brainstorm, object[] 표·빈 배열 ──────────────────────────────────

const MOCK3_RECORDING_ID = 'cmock3brainstorm1'
const MOCK3_TITLE = '신규 기능 브레인스토밍'

const mock3Analyses: RecordingNoteAnalysisInput[] = [
  analysisInput('tpl-brainstorm', {
    summary: 'V2 이후 신규 기능 후보를 발산했다. 검색 강화와 공유 기능이 반응이 좋았고, 위젯은 근거 부족으로 보류 성격이다.',
    ideas: [
      { idea: '전사 본문 검색 강화', detail: '화자·기간 필터 결합', proposedBy: null },
      { idea: '분석 결과 이메일 공유', detail: null, proposedBy: null },
      { idea: '모바일 위젯', detail: '주제 밖 — 녹음 바로가기 용도', proposedBy: null },
    ],
    themes: ['기존 녹음 자산의 재활용', '결과물 유통'],
    topPicks: [
      { idea: '전사 본문 검색 강화', reason: '세션 내 언급 빈도가 가장 높고 구체적 필터 요구까지 나옴' },
      { idea: '분석 결과 이메일 공유', reason: '바로 쓰겠다는 반응이 있었음' },
    ],
    openQuestions: [],
    nextActions: ['검색 강화 요구사항 1장 정리'],
  }),
]

const mock3Segments = [
  { seq: 0, startSec: 0.0, endSec: 120.0, text: '오늘은 V2 다음에 뭘 할지 자유롭게 던져보겠습니다. 우선 검색이 약하다는 얘기가 많았죠.', speakerLabel: '박팀장' },
  { seq: 1, startSec: 120.0, endSec: 300.0, text: '분석 결과를 이메일로 바로 공유하는 것도 후보고, 모바일 위젯은 일단 적어만 둡니다.', speakerLabel: '박팀장' },
]

// ── 관련 녹음 선정 — 3종 mock을 하나의 사용자 코퍼스로 취급해 상호성을 검증 ───────

const RELATED_CANDIDATES: RelatedCandidate[] = [
  { recordingId: MOCK1_RECORDING_ID, title: MOCK1_TITLE, createdAt: kst('2026-08-24T10:00:00+09:00'), tagIds: new Set([TAG_DEV.id, TAG_PRD.id]) },
  { recordingId: MOCK2_RECORDING_ID, title: MOCK2_TITLE, createdAt: kst('2026-08-25T08:12:00+09:00'), tagIds: new Set() },
  { recordingId: MOCK3_RECORDING_ID, title: MOCK3_TITLE, createdAt: kst('2026-08-25T16:40:00+09:00'), tagIds: new Set([TAG_PRD.id]) },
]

describe('selectRelatedRecordings — analyst 산출물3 "관련 녹음 선정 기준"', () => {
  test('mock1(개발+domain/제품 공유) → mock3만 선정(태그 미공유 mock2 제외)', () => {
    const result = selectRelatedRecordings(MOCK1_RECORDING_ID, new Set([TAG_DEV.id, TAG_PRD.id]), RELATED_CANDIDATES)
    expect(result).toEqual([{ recordingId: MOCK3_RECORDING_ID, title: MOCK3_TITLE }])
  })

  test('mock3(domain/제품 공유) → mock1만 선정', () => {
    const result = selectRelatedRecordings(MOCK3_RECORDING_ID, new Set([TAG_PRD.id]), RELATED_CANDIDATES)
    expect(result).toEqual([{ recordingId: MOCK1_RECORDING_ID, title: MOCK1_TITLE }])
  })

  test('mock2(태그 없음) → 후보 유무와 무관하게 빈 배열(자기 태그가 없으면 즉시 종료)', () => {
    const result = selectRelatedRecordings(MOCK2_RECORDING_ID, new Set(), RELATED_CANDIDATES)
    expect(result).toEqual([])
  })

  test('공유 태그 수 desc → createdAt desc → id asc 정렬 + 5건 상한', () => {
    const target = new Set(['t1', 't2', 't3'])
    const candidates: RelatedCandidate[] = [
      { recordingId: 'r1', title: 'r1', createdAt: kst('2026-01-01T00:00:00+09:00'), tagIds: new Set(['t1']) }, // shared 1
      { recordingId: 'r2', title: 'r2', createdAt: kst('2026-01-02T00:00:00+09:00'), tagIds: new Set(['t1', 't2']) }, // shared 2, 더 최근
      { recordingId: 'r3', title: 'r3', createdAt: kst('2026-01-01T00:00:00+09:00'), tagIds: new Set(['t1', 't2']) }, // shared 2, 더 오래됨
      { recordingId: 'r4', title: 'r4', createdAt: kst('2026-01-03T00:00:00+09:00'), tagIds: new Set(['t1', 't2', 't3']) }, // shared 3(최다)
      { recordingId: 'r5', title: 'r5', createdAt: kst('2026-01-04T00:00:00+09:00'), tagIds: new Set(['t1']) },
      { recordingId: 'r6', title: 'r6', createdAt: kst('2026-01-05T00:00:00+09:00'), tagIds: new Set(['t1']) },
      { recordingId: 'r7', title: 'r7', createdAt: kst('2026-01-06T00:00:00+09:00'), tagIds: new Set(['t1']) },
    ]
    const result = selectRelatedRecordings('self', target, candidates)
    expect(result.map((r) => r.recordingId)).toEqual(['r4', 'r2', 'r3', 'r7', 'r6'])
    expect(result).toHaveLength(5) // 상한 5건 — r5는 shared 1 그룹에서 잘려나간다
  })
})

// ── buildRecordingNote 스냅샷 — analyst 산출물7 기대 전문과 바이트 단위 비교 ────

describe('buildRecordingNote — analyst 산출물7 스냅샷', () => {
  test('mock1 — meeting, 풀옵션', () => {
    const input: RecordingNoteInput = {
      recordingId: MOCK1_RECORDING_ID,
      title: MOCK1_TITLE,
      createdAt: kst('2026-08-24T10:00:00+09:00'),
      updatedAt: kst('2026-08-24T10:05:00+09:00'),
      durationSec: 1845,
      topic: 'V2 출시 일정',
      purpose: '출시일 확정',
      issues: 'QA 인력 부족, 배포 리스크',
      speakerDisplayNames: ['김부장', '이대리'],
      templateCategories: ['meeting'],
      analyses: mock1Analyses,
      segments: mock1Segments,
      userTags: ['개발', 'domain/제품'],
      notebookId: 'nbmock0001',
      notebookName: '제품 회의',
      notebookFolderName: '제품 회의',
      relatedRecordings: [{ recordingId: MOCK3_RECORDING_ID, title: MOCK3_TITLE }],
    }

    const { relPath, content } = buildRecordingNote(input)

    expect(relPath).toBe('제품 회의/주간 제품 회의 8월 4주차-cmock1meeting0001.md')
    expect(content).toBe(
      `---
title: "주간 제품 회의: 8월 4주차"
recordingId: cmock1meeting0001
notebookId: nbmock0001
created: 2026-08-24T10:00
updated: 2026-08-24T10:05
durationSec: 1845
topic: "V2 출시 일정"
purpose: "출시일 확정"
templates:
  - meeting
speakers:
  - "김부장"
  - "이대리"
tags:
  - type/recording
  - template/meeting
  - notebook/제품-회의
  - 개발
  - domain/제품
aliases:
  - "주간 제품 회의: 8월 4주차"
---

> [!info] 회의록 · 2026-08-24 10:00 · 30:45 · 화자 2명 (김부장, 이대리)
> 주제: V2 출시 일정 · 목적: 출시일 확정 · 이슈: QA 인력 부족, 배포 리스크

## 회의록

### 요약

V2 출시 일정을 확정하기 위해 QA 진행 상황과 배포 준비를 점검했다. QA 인력 부족으로 일정 지연 우려가 제기됐으나 회귀 범위를 축소해 대응하기로 했다. 출시일은 9월 12일로 확정됐다.

### 참석자

- 김부장
- 이대리

### 안건

- QA 진행 상황 점검
- 출시일 확정

### 결정사항

- 출시일을 9월 12일로 확정
- 회귀 테스트 범위를 핵심 시나리오로 축소

### 액션아이템

- [ ] QA 일정 재산정 — 담당: 이대리 · 기한: 금요일까지
- [ ] 배포 리허설 일정 공지

### 핵심 논의

- QA 인력 충원은 다음 분기에 재논의

### 미해결 이슈

- 배포 리스크 점검 체크리스트 미완성

## 연결

- 노트북: [[제품 회의|📁 제품 회의]]
- 태그: [[tag-개발|#개발]] · [[tag-domain-제품|#domain/제품]]
- 관련 녹음:
  - [[신규 기능 브레인스토밍-cmock3brainstorm1|신규 기능 브레인스토밍]]

## 전사 원문

> [!quote]- 전체 전사 (4개 세그먼트)
> **김부장** [00:00-00:14] 그럼 주간 제품 회의 시작하겠습니다. 오늘 안건은 QA 진행 상황하고 출시일 확정입니다.
> **이대리** [00:14-00:41] QA는 현재 60% 진행됐는데 인력이 부족해서 일정이 빠듯합니다.
> **김부장** [00:41-01:10] 그러면 회귀 범위를 핵심 시나리오로 줄이고, 출시일은 9월 12일로 확정하죠.
> **이대리** [01:10-01:32] 네, 제가 금요일까지 QA 일정 다시 산정해서 공유드리겠습니다.
`,
    )
  })

  test('mock2 — personal, 최소 조합', () => {
    const input: RecordingNoteInput = {
      recordingId: MOCK2_RECORDING_ID,
      title: MOCK2_TITLE,
      createdAt: kst('2026-08-25T08:12:00+09:00'),
      updatedAt: kst('2026-08-25T08:20:00+09:00'),
      durationSec: 312,
      topic: null,
      purpose: null,
      issues: null,
      speakerDisplayNames: ['SPEAKER_00'],
      templateCategories: ['personal'],
      analyses: mock2Analyses,
      segments: mock2Segments,
      userTags: [],
      notebookId: null,
      notebookName: null,
      notebookFolderName: null,
      relatedRecordings: [],
    }

    const { relPath, content } = buildRecordingNote(input)

    expect(relPath).toBe('_Inbox/아이디어 메모 3 (출근길)-cmock2personal001.md')
    expect(content).toBe(
      `---
title: "아이디어 메모 #3 (출근길)"
recordingId: cmock2personal001
created: 2026-08-25T08:12
updated: 2026-08-25T08:20
durationSec: 312
templates:
  - personal
speakers:
  - "SPEAKER_00"
tags:
  - type/recording
  - template/personal
aliases:
  - "아이디어 메모 #3 (출근길)"
---

> [!info] 개인메모 · 2026-08-25 08:12 · 05:12 · 화자 1명 (SPEAKER_00)

## 개인메모

### 요약

출근길에 떠올린 녹음 검색 개선 아이디어와 이번 주 할 일을 정리했다.

### 생각

- 녹음이 쌓일수록 검색이 안 되면 쓸모가 없어진다
- 태그를 손으로 다는 건 오래 못 간다

### 할 일

- [ ] 검색 개선 관련 자료 조사하기 (우선순위: MEDIUM)

### 아이디어

- 전사 키워드로 태그 후보를 자동 추천

## 전사 원문

> [!quote]- 전체 전사 (1개 세그먼트)
> **SPEAKER_00** [00:00-00:35] 메모. 녹음이 쌓일수록 검색이 안 되면 쓸모가 없어지니까, 태그 자동 추천을 알아보자.
`,
    )
  })

  test('mock3 — brainstorm, object[] 표·빈 배열', () => {
    const input: RecordingNoteInput = {
      recordingId: MOCK3_RECORDING_ID,
      title: MOCK3_TITLE,
      createdAt: kst('2026-08-25T16:40:00+09:00'),
      updatedAt: kst('2026-08-25T16:47:00+09:00'),
      durationSec: 905,
      topic: '신규 기능 후보',
      purpose: null,
      issues: null,
      speakerDisplayNames: ['박팀장'],
      templateCategories: ['brainstorm'],
      analyses: mock3Analyses,
      segments: mock3Segments,
      userTags: ['domain/제품'],
      notebookId: 'nbmock0001',
      notebookName: '제품 회의',
      notebookFolderName: '제품 회의',
      relatedRecordings: [{ recordingId: MOCK1_RECORDING_ID, title: MOCK1_TITLE }],
    }

    const { relPath, content } = buildRecordingNote(input)

    expect(relPath).toBe('제품 회의/신규 기능 브레인스토밍-cmock3brainstorm1.md')
    expect(content).toBe(
      `---
title: "신규 기능 브레인스토밍"
recordingId: cmock3brainstorm1
notebookId: nbmock0001
created: 2026-08-25T16:40
updated: 2026-08-25T16:47
durationSec: 905
topic: "신규 기능 후보"
templates:
  - brainstorm
speakers:
  - "박팀장"
tags:
  - type/recording
  - template/brainstorm
  - notebook/제품-회의
  - domain/제품
---

> [!info] 브레인스토밍 · 2026-08-25 16:40 · 15:05 · 화자 1명 (박팀장)
> 주제: 신규 기능 후보

## 브레인스토밍

### 요약

V2 이후 신규 기능 후보를 발산했다. 검색 강화와 공유 기능이 반응이 좋았고, 위젯은 근거 부족으로 보류 성격이다.

### 아이디어

| 아이디어 | 부연 | 제안자 |
| --- | --- | --- |
| 전사 본문 검색 강화 | 화자·기간 필터 결합 | — |
| 분석 결과 이메일 공유 | — | — |
| 모바일 위젯 | 주제 밖 — 녹음 바로가기 용도 | — |

### 공통 주제

- 기존 녹음 자산의 재활용
- 결과물 유통

### 유망 아이디어

| 아이디어 | 근거 |
| --- | --- |
| 전사 본문 검색 강화 | 세션 내 언급 빈도가 가장 높고 구체적 필터 요구까지 나옴 |
| 분석 결과 이메일 공유 | 바로 쓰겠다는 반응이 있었음 |

### 다음 액션

- 검색 강화 요구사항 1장 정리

## 연결

- 노트북: [[제품 회의|📁 제품 회의]]
- 태그: [[tag-domain-제품|#domain/제품]]
- 관련 녹음:
  - [[주간 제품 회의 8월 4주차-cmock1meeting0001|주간 제품 회의: 8월 4주차]]

## 전사 원문

> [!quote]- 전체 전사 (2개 세그먼트)
> **박팀장** [00:00-02:00] 오늘은 V2 다음에 뭘 할지 자유롭게 던져보겠습니다. 우선 검색이 약하다는 얘기가 많았죠.
> **박팀장** [02:00-05:00] 분석 결과를 이메일로 바로 공유하는 것도 후보고, 모바일 위젯은 일단 적어만 둡니다.
`,
    )
  })
})

// ── 경로 탈출 방지 — 제목에 악의적인 문자열이 들어와도 노트 경로가 vault 밖으로
//    나가지 않는지 buildRecordingNote 레벨에서 검증(Reviewer 중점 감사 항목) ────────

describe('buildRecordingNote — 경로 탈출 방지', () => {
  function minimalInput(overrides: Partial<RecordingNoteInput>): RecordingNoteInput {
    return {
      recordingId: 'crecabc123',
      title: '제목',
      createdAt: kst('2026-08-25T00:00:00+09:00'),
      updatedAt: kst('2026-08-25T00:00:00+09:00'),
      durationSec: null,
      topic: null,
      purpose: null,
      issues: null,
      speakerDisplayNames: [],
      templateCategories: ['meeting'],
      analyses: [analysisInput('tpl-meeting', {
        summary: 'x', participants: [], agenda: [], decisions: [], actionItems: [], keyPoints: [], openIssues: [],
      })],
      segments: null,
      userTags: [],
      notebookId: null,
      notebookName: null,
      notebookFolderName: null,
      relatedRecordings: [],
      ...overrides,
    }
  }

  test('title에 "../../etc/passwd"가 들어와도 relPath는 vault 안에 머무는 단일 파일명이 된다', () => {
    const { relPath } = buildRecordingNote(minimalInput({ title: '../../etc/passwd' }))
    // relPath는 항상 "<폴더>/<파일명>.md" 형태여야 하고, 파일명 세그먼트 자체에
    // 경로 구분자나 ".." 단독 세그먼트가 있으면 안 된다.
    const segments = relPath.split('/')
    for (const seg of segments) {
      expect(seg).not.toBe('..')
      expect(seg).not.toBe('.')
    }
    expect(relPath.endsWith('.md')).toBe(true)
  })

  test('상위 계층이 실수로 sanitize 안 된 notebookFolderName("..")을 넘겨도(전제 위반 시나리오) 2차 방어선(resolveVaultPath)이 최종 쓰기를 차단한다', () => {
    // `notebookFolderName`은 항상 `resolveSlugCollisions`(내부적으로 slugFile)를 거친
    // 값이어야 한다는 것이 `RecordingNoteInput`의 전제(JSDoc)다 — buildRecordingNote
    // 자체는 이 전제를 재검증하지 않는 순수 포맷터이므로, 전제가 깨지면 relPath에 ".."가
    // 그대로 남을 수 있다. 그래도 실제 파일 쓰기 직전에는 `noteBuilder()`가 항상
    // `resolveVaultPath(userId, relPath)`를 거치므로(2차 방어선), 그 시점에 반드시 예외가
    // 나야 vault 밖 쓰기가 막힌다 — "이중 안전장치"가 실제로 이중으로 동작하는지 확인.
    // task-017 이후 루트가 계정별이므로 정상 userId를 함께 넘겨, 차단 사유가 userId 검증이
    // 아니라 **segments 탈출**임을 분명히 한다.
    const { relPath } = buildRecordingNote(minimalInput({ notebookFolderName: '..' }))
    expect(() => resolveVaultPath('user-1', relPath)).toThrow(/경로 탈출/)
  })
})
