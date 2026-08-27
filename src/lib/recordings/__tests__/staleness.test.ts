/**
 * task-015 IMP-002 — stale 판정 규칙(analyst §2) 단위 테스트.
 *
 * 이 규칙은 라우트 응답(stale 개수)·화면 배지·마인드맵 전파 세 곳이 공유하므로, 규칙이
 * 흔들리면 "화면은 stale인데 응답은 fresh" 같은 어긋남이 조용히 생긴다.
 */
import { analysisTranscriptVersion, isAnalysisStale } from '../staleness'

describe('isAnalysisStale (AC-5)', () => {
  test('버전이 같으면 fresh', () => {
    expect(isAnalysisStale({ transcriptVersion: 3 }, 3)).toBe(false)
  })

  test('전사가 수정돼 버전이 앞서면 stale', () => {
    expect(isAnalysisStale({ transcriptVersion: 3 }, 4)).toBe(true)
  })

  test('레거시 행(transcriptVersion=null)은 0으로 폴백 — 첫 수정 전에는 fresh', () => {
    expect(analysisTranscriptVersion({ transcriptVersion: null })).toBe(0)
    expect(isAnalysisStale({ transcriptVersion: null }, 0)).toBe(false)
  })

  test('레거시 행은 첫 수정(0→1) 이후 stale로 바뀐다', () => {
    expect(isAnalysisStale({ transcriptVersion: null }, 1)).toBe(true)
  })

  test('재분석으로 최신 버전을 스탬프하면 다시 fresh가 된다', () => {
    const contentVersion = 5
    expect(isAnalysisStale({ transcriptVersion: 4 }, contentVersion)).toBe(true)
    expect(isAnalysisStale({ transcriptVersion: 5 }, contentVersion)).toBe(false)
  })

  test('전사가 없는 녹음(contentVersion=null)은 판정 불가 — stale로 표시하지 않는다', () => {
    // 존재하지 않는 수정을 알리는 오탐을 막는다.
    expect(isAnalysisStale({ transcriptVersion: null }, null)).toBe(false)
    expect(isAnalysisStale({ transcriptVersion: 2 }, undefined)).toBe(false)
  })
})
