/**
 * `analysisExport.ts` 순수 함수 단위테스트 — Markdown/JSON 변환 + 다운로드 파일명 안전화.
 */
import { buildAnalysisMarkdown, buildAnalysisJson, buildExportFilename } from '../analysisExport'

const RECORDING = {
  title: '주간 회의',
  createdAt: new Date('2026-08-20T01:00:00Z'),
  topic: '스프린트 리뷰',
  purpose: null,
  issues: null,
}

const ANALYSIS = {
  id: 'analysis-1',
  templateName: '회의록 템플릿',
  templateCategory: 'meeting',
  createdAt: new Date('2026-08-20T02:00:00Z'),
  resultJson: {
    summary: '이번 주 진행 상황 공유',
    actionItems: ['문서 정리', '배포 준비'],
    attendees: [{ name: '홍길동', role: '진행자' }],
  },
}

describe('buildAnalysisMarkdown', () => {
  test('제목·메타 정보·섹션 헤딩을 포함한다', () => {
    const md = buildAnalysisMarkdown(RECORDING, ANALYSIS)
    expect(md).toContain('# 주간 회의')
    expect(md).toContain('회의록 템플릿')
    expect(md).toContain('스프린트 리뷰')
    expect(md).toContain('## 분석 결과')
  })

  test('배열(원시값) 필드는 bullet list로 렌더된다', () => {
    const md = buildAnalysisMarkdown(RECORDING, ANALYSIS)
    expect(md).toContain('- 문서 정리')
    expect(md).toContain('- 배포 준비')
  })

  test('object 배열 필드는 번호 매긴 하위 섹션으로 렌더된다', () => {
    const md = buildAnalysisMarkdown(RECORDING, ANALYSIS)
    expect(md).toMatch(/#+\s*#1/)
    expect(md).toContain('홍길동')
  })

  test('topic/purpose/issues가 없으면 해당 줄 자체가 생략된다', () => {
    const md = buildAnalysisMarkdown({ ...RECORDING, topic: null }, ANALYSIS)
    expect(md).not.toContain('주제:')
  })

  test('빈 resultJson도 예외 없이 처리한다', () => {
    const md = buildAnalysisMarkdown(RECORDING, { ...ANALYSIS, resultJson: {} })
    expect(md).toContain('분석 결과')
  })
})

describe('buildAnalysisJson', () => {
  test('recording/analysis/exportedAt을 포함한 구조를 만든다', () => {
    const json = buildAnalysisJson(RECORDING, ANALYSIS)
    expect(json.recording.title).toBe('주간 회의')
    expect(json.analysis.templateName).toBe('회의록 템플릿')
    expect(json.analysis.resultJson).toEqual(ANALYSIS.resultJson)
    expect(typeof json.exportedAt).toBe('string')
  })

  test('Date는 ISO 문자열로 직렬화된다', () => {
    const json = buildAnalysisJson(RECORDING, ANALYSIS)
    expect(json.recording.createdAt).toBe(RECORDING.createdAt.toISOString())
    expect(json.analysis.createdAt).toBe(ANALYSIS.createdAt.toISOString())
  })
})

describe('buildExportFilename', () => {
  test('일반 제목은 그대로 확장자만 붙는다(utf8Encoded)', () => {
    const { utf8Encoded } = buildExportFilename('주간 회의', 'md')
    expect(utf8Encoded).toBe(`${encodeURIComponent('주간 회의')}.md`)
  })

  test('ASCII 폴백은 비-ASCII 문자를 밑줄로 치환한다', () => {
    const { asciiFallback } = buildExportFilename('주간 회의', 'json')
    expect(asciiFallback).toMatch(/^[\x20-\x7E]+$/)
    expect(asciiFallback.endsWith('.json')).toBe(true)
  })

  test('경로 구분자·따옴표를 제거한다(Content-Disposition 헤더/경로 조작 방지)', () => {
    const { utf8Encoded, asciiFallback } = buildExportFilename('../../etc/passwd"; evil', 'md')
    expect(utf8Encoded).not.toContain('/')
    expect(utf8Encoded).not.toContain('"')
    expect(asciiFallback).not.toContain('/')
    expect(asciiFallback).not.toContain('"')
  })

  test('빈 제목이면 기본값 recording을 쓴다', () => {
    const { asciiFallback } = buildExportFilename('   ', 'md')
    expect(asciiFallback).toBe('recording.md')
  })

  test('과도하게 긴 제목은 잘린다', () => {
    const { utf8Encoded } = buildExportFilename('가'.repeat(300), 'json')
    // 인코딩된 길이가 아니라 원본 자른 길이(80자) 기준으로 인코딩됐는지 확인
    const decoded = decodeURIComponent(utf8Encoded.replace(/\.json$/, ''))
    expect(decoded.length).toBeLessThanOrEqual(80)
  })
})
