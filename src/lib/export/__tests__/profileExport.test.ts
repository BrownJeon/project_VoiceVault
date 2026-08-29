/**
 * task-023 라운드 D — 순수 빌더 함수 검증 (T1, T6).
 *
 * `profileExport.ts`의 순수 함수들은 DB·파일 의존이 없으므로 단위테스트만으로
 * 동작을 고정할 수 있다. 특히 T5 "선독 순서"를 고정할 때 뮤테이션 테스트
 * (로직을 일부러 틀리게 바꿔 실패하는지 확인)를 반드시 수행한다.
 */

import {
  buildTranscriptMarkdown,
  subscriptionStateLabel,
  formatBytes,
  exportRootName,
  type ExportTranscriptInput,
} from '../profileExport'

describe('profileExport — 순수 함수', () => {
  describe('T1 — buildTranscriptMarkdown', () => {
    test('정상 입력: 녹음 제목·길이·화자·세그먼트 메타 포함, 화자명 우선순위 준수', () => {
      const input: ExportTranscriptInput = {
        title: '주짓수수업',
        durationSec: 2111,
        speakers: [
          { label: 'SPEAKER_00', displayName: '코치' },
          { label: 'SPEAKER_01', displayName: null },
        ],
        segments: [
          { seq: 0, startSec: 3.2, text: '안녕하세요', speaker: { label: 'SPEAKER_00', displayName: '코치' } },
          { seq: 1, startSec: 5.4, text: '네 반갑습니다', speaker: { label: 'SPEAKER_01', displayName: null } },
        ],
      }

      const md = buildTranscriptMarkdown(input)

      // 헤더
      expect(md).toContain('# 주짓수수업 — 전사')

      // 메타줄
      expect(md).toContain('화자 2명 · 세그먼트 2개')

      // durationSec이 2111(초)라면 formatDurationClock 결과는 35:11
      expect(md).toContain('길이:')
      expect(md).toContain('35:11') // 2111초 = 35분 11초

      // 화자명 우선순위: displayName이 있으면 그걸 쓴다
      expect(md).toContain('[00:03] 코치: 안녕하세요')

      // displayName이 null이면 label을 쓴다
      expect(md).toContain('[00:05] SPEAKER_01: 네 반갑습니다')
    })

    test('durationSec이 null이면 "00:00"이 아니라 "알 수 없음"을 표시', () => {
      const input: ExportTranscriptInput = {
        title: 'test',
        durationSec: null,
        speakers: [],
        segments: [],
      }

      const md = buildTranscriptMarkdown(input)
      expect(md).toContain('길이: 알 수 없음')
      // "00:00"이 없는지 확인
      expect(md).not.toContain('길이: 00:00')
    })

    test('화자가 없는 세그먼트는 "화자 미상"으로 표시', () => {
      const input: ExportTranscriptInput = {
        title: 'test',
        durationSec: 60,
        speakers: [],
        segments: [
          { seq: 0, startSec: 0, text: '음성 인식 실패', speaker: null },
        ],
      }

      const md = buildTranscriptMarkdown(input)
      expect(md).toContain('[00:00] 화자 미상: 음성 인식 실패')
    })

    test('세그먼트 시각 포맷은 formatSegmentTime 결과를 따른다', () => {
      const input: ExportTranscriptInput = {
        title: 'test',
        durationSec: 120,
        speakers: [],
        segments: [
          { seq: 0, startSec: 3600.5, text: 'test1', speaker: null },
          { seq: 1, startSec: 0.123, text: 'test2', speaker: null },
        ],
      }

      const md = buildTranscriptMarkdown(input)
      // formatSegmentTime의 실제 반환값 (3600.5초 = 1시간 0분 0초, 패딩 없음 h:mm:ss)
      expect(md).toContain('[1:00:00] 화자 미상: test1')
      // 0.123초 = 0분 0초 (mm:ss 포맷)
      expect(md).toContain('[00:00] 화자 미상: test2')
    })
  })

  describe('T6 — subscriptionStateLabel (§2-3 매핑표)', () => {
    test('ACTIVE && cancelAtPeriodEnd:true → "해지 예약됨"', () => {
      expect(subscriptionStateLabel('ACTIVE', true)).toBe('해지 예약됨')
    })

    test('ACTIVE && cancelAtPeriodEnd:false → "이용 중"', () => {
      expect(subscriptionStateLabel('ACTIVE', false)).toBe('이용 중')
    })

    test('PAST_DUE → "결제 지연 — 유예 기간" (cancelAtPeriodEnd 무관)', () => {
      expect(subscriptionStateLabel('PAST_DUE', false)).toBe('결제 지연 — 유예 기간')
      expect(subscriptionStateLabel('PAST_DUE', true)).toBe('결제 지연 — 유예 기간')
    })

    test('CANCELED → "해지됨" (cancelAtPeriodEnd 무관)', () => {
      expect(subscriptionStateLabel('CANCELED', false)).toBe('해지됨')
      expect(subscriptionStateLabel('CANCELED', true)).toBe('해지됨')
    })

    test('NONE → "미가입" (cancelAtPeriodEnd 무관)', () => {
      expect(subscriptionStateLabel('NONE', false)).toBe('미가입')
      expect(subscriptionStateLabel('NONE', true)).toBe('미가입')
    })

    test('순수 함수임을 검증 — 동일한 입력에 항상 동일한 출력', () => {
      const inputs = [
        ['ACTIVE', true],
        ['ACTIVE', false],
        ['PAST_DUE', false],
        ['CANCELED', false],
        ['NONE', false],
      ] as const

      for (const input of inputs) {
        const result1 = subscriptionStateLabel(input[0], input[1])
        const result2 = subscriptionStateLabel(input[0], input[1])
        expect(result1).toBe(result2)
      }
    })
  })

  describe('formatBytes — 사람이 읽는 용량 표기', () => {
    test('0 바이트 → "0 B"', () => {
      expect(formatBytes(0)).toBe('0 B')
      expect(formatBytes(-1)).toBe('0 B')
      expect(formatBytes(NaN)).toBe('0 B')
    })

    test('1바이트 ~ 1023바이트 → "N B"', () => {
      expect(formatBytes(1)).toBe('1 B')
      expect(formatBytes(512)).toBe('512 B')
      expect(formatBytes(1023)).toBe('1023 B')
    })

    test('1KB 이상 10KB 미만 → 소수 첫째 자리', () => {
      expect(formatBytes(1024)).toBe('1.0 KB')
      expect(formatBytes(5120)).toBe('5.0 KB')
      expect(formatBytes(1024 * 9)).toBe('9.0 KB')
    })

    test('10 이상일 때는 소수점 제거 (정수로 반올림)', () => {
      expect(formatBytes(10240)).toBe('10 KB') // 10.0 → 10 (소수점 제거)
      expect(formatBytes(1024 * 100)).toBe('100 KB')
    })

    test('1MB 이상 → MB 단위', () => {
      expect(formatBytes(1024 * 1024)).toBe('1.0 MB')
      expect(formatBytes(1024 * 1024 * 32)).toBe('32 MB') // 32.0 → 32
    })

    test('1GB 이상 → GB 단위', () => {
      expect(formatBytes(1024 * 1024 * 1024)).toBe('1.0 GB')
      expect(formatBytes(3.5 * 1024 * 1024 * 1024)).toBe('3.5 GB')
    })

    test('실측: 104MB (사양 §3-1)', () => {
      expect(formatBytes(104 * 1024 * 1024)).toBe('104 MB')
    })

    test('실측: 3.5GB (사양 §3-4 가드 경계)', () => {
      const bytes = 3.5 * 1024 * 1024 * 1024
      expect(formatBytes(bytes)).toBe('3.5 GB')
    })
  })

  describe('exportRootName — ZIP 최상위 폴더명 (YYYYMMDD-HHmm)', () => {
    test('2026-08-29T15:30 → "voicevault-export-20260829-1530"', () => {
      const now = new Date('2026-08-29T15:30:00+09:00') // KST
      const name = exportRootName(now)
      expect(name).toBe('voicevault-export-20260829-1530')
    })

    test('결과는 항상 ASCII [a-z0-9-]만 포함 (파일명·헤더 안전)', () => {
      const now = new Date()
      const name = exportRootName(now)
      expect(name).toMatch(/^voicevault-export-\d{8}-\d{4}$/)
      expect(/^[a-z0-9-]+$/.test(name)).toBe(true)
    })
  })
})
