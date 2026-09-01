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
  exportDownloadStem,
  exportZipRoot,
  EXPORT_VAULT_DIR,
  type ExportTranscriptInput,
} from '../profileExport'
import { buildExportFilename } from '../analysisExport'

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

  // task-026 R1로 `exportRootName` → `exportDownloadStem` 개명(ZIP 최상위 폴더명이 아니라
  // 다운로드 **파일명**의 stem이 됐다). 검증 의도·단언은 그대로 두고 이름만 갱신했다.
  describe('exportDownloadStem — 다운로드 파일명 stem (YYYYMMDD-HHmm)', () => {
    test('2026-08-29T15:30 → "voicevault-export-20260829-1530"', () => {
      const now = new Date('2026-08-29T15:30:00+09:00') // KST
      const name = exportDownloadStem(now)
      expect(name).toBe('voicevault-export-20260829-1530')
    })

    test('결과는 항상 ASCII [a-z0-9-]만 포함 (파일명·헤더 안전)', () => {
      const now = new Date()
      const name = exportDownloadStem(now)
      expect(name).toMatch(/^voicevault-export-\d{8}-\d{4}$/)
      expect(/^[a-z0-9-]+$/.test(name)).toBe(true)
    })
  })

  // ── task-026 R1 ───────────────────────────────────────────────────────────
  describe('exportZipRoot — ZIP 내부 최상위 (users/<userId>)', () => {
    test('서버 레이아웃과 같은 `users/<userId>` 형태', () => {
      expect(exportZipRoot('cmtapzra80000w175bboprajx')).toBe('users/cmtapzra80000w175bboprajx')
    })

    test('userId가 다르면 최상위도 다르다 — 같은 폴더에 풀어도 섞이지 않는 근거', () => {
      const a = exportZipRoot('user-aaa')
      const b = exportZipRoot('user-bbb')
      expect(a).not.toBe(b)
      expect(a.startsWith('users/')).toBe(true)
      expect(b.startsWith('users/')).toBe(true)
    })

    test.each([
      ['경로 탈출', '../../etc'],
      ['경로 구분자', 'a/b'],
      ['빈 문자열', ''],
      ['상대 세그먼트', '..'],
      ['공백', 'user 1'],
      ['65자 초과', 'a'.repeat(65)],
    ])('안전하지 않은 userId(%s)는 조용히 통과하지 않고 예외로 막는다', (_label, bad) => {
      expect(() => exportZipRoot(bad)).toThrow()
    })
  })

  describe('EXPORT_VAULT_DIR — 서버와 같은 디렉터리 이름', () => {
    test("`knowledge-vault` (구 `vault`가 아니다)", () => {
      expect(EXPORT_VAULT_DIR).toBe('knowledge-vault')
    })
  })

  describe('덮어쓰기 방지 — ZIP 최상위가 계정별 고정 이름이 된 뒤 남은 유일한 장치', () => {
    test('다운로드 파일명에는 날짜·시각이 들어간다', () => {
      const now = new Date('2026-09-01T09:05:00+09:00')
      const { asciiFallback, utf8Encoded } = buildExportFilename(exportDownloadStem(now), 'zip')
      expect(asciiFallback).toBe('voicevault-export-20260901-0905.zip')
      expect(utf8Encoded).toBe('voicevault-export-20260901-0905.zip')
    })

    test('시각이 다르면 파일명도 다르다 — 두 번 받아도 Downloads에서 덮어쓰지 않는다', () => {
      const first = buildExportFilename(exportDownloadStem(new Date('2026-09-01T09:05:00+09:00')), 'zip')
      const second = buildExportFilename(exportDownloadStem(new Date('2026-09-01T09:06:00+09:00')), 'zip')
      expect(first.asciiFallback).not.toBe(second.asciiFallback)
    })

    test('zipRoot를 파일명으로 잘못 쓰면 날짜를 잃는다 — 두 값을 바꿔치기하면 안 되는 이유', () => {
      // 이 단언은 "이렇게 하라"가 아니라 **왜 route.ts가 두 값을 분리해 들고 있는지**를
      // 고정한다. 슬래시가 `_`로 치환돼 매번 같은 이름이 되고, 덮어쓰기 방지가 사라진다.
      const { asciiFallback } = buildExportFilename(exportZipRoot('user-aaa'), 'zip')
      expect(asciiFallback).toBe('users_user-aaa.zip')
      expect(asciiFallback).not.toMatch(/\d{8}-\d{4}/)
    })
  })
})
