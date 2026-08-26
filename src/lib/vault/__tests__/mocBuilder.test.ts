/**
 * `buildMocContent` 순수 렌더러 단위 테스트 — task-005 analyst 산출물5/7 "mocBuilder
 * 기대 산출"을 mock1+mock3 데이터로 재현해 바이트 단위로 비교한다.
 */
import { buildMocContent, type MocNoteEntry } from '../mocBuilder'

describe('buildMocContent — analyst 산출물7 "mocBuilder 기대 산출"', () => {
  test('_MOC/제품 회의.md — mock1+mock3, createdAt desc 정렬', () => {
    const entries: MocNoteEntry[] = [
      {
        recordingId: 'cmock1meeting0001',
        title: '주간 제품 회의: 8월 4주차',
        createdAt: new Date('2026-08-24T10:00:00+09:00'),
        latestTemplateName: '회의록',
      },
      {
        recordingId: 'cmock3brainstorm1',
        title: '신규 기능 브레인스토밍',
        createdAt: new Date('2026-08-25T16:40:00+09:00'),
        latestTemplateName: '브레인스토밍',
      },
    ]

    const content = buildMocContent({ id: 'nbmock0001', name: '제품 회의' }, entries)

    expect(content).toBe(
      `---
title: "제품 회의"
notebookId: nbmock0001
tags:
  - type/moc
  - notebook/제품-회의
---

# 제품 회의

## 녹음

- [[신규 기능 브레인스토밍-cmock3brainstorm1|신규 기능 브레인스토밍]] — 2026-08-25 · 브레인스토밍
- [[주간 제품 회의 8월 4주차-cmock1meeting0001|주간 제품 회의: 8월 4주차]] — 2026-08-24 · 회의록
`,
    )
  })

  test('노트가 0건이면 목록 대신 안내 문구(analyst 산출물5)', () => {
    const content = buildMocContent({ id: 'nbEmpty', name: '빈 노트북' }, [])
    expect(content).toBe(
      `---
title: "빈 노트북"
notebookId: nbEmpty
tags:
  - type/moc
  - notebook/빈-노트북
---

# 빈 노트북

## 녹음

_아직 노트가 없습니다._
`,
    )
  })

  test('createdAt이 같으면 recordingId asc로 타이브레이크', () => {
    const sameDate = new Date('2026-08-24T10:00:00+09:00')
    const entries: MocNoteEntry[] = [
      { recordingId: 'zzz', title: 'Z', createdAt: sameDate, latestTemplateName: null },
      { recordingId: 'aaa', title: 'A', createdAt: sameDate, latestTemplateName: null },
    ]
    const content = buildMocContent({ id: 'nb1', name: '노트북' }, entries)
    const lines = content.split('\n').filter((l) => l.startsWith('- [['))
    expect(lines[0]).toContain('aaa')
    expect(lines[1]).toContain('zzz')
  })
})
