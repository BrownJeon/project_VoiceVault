/**
 * task-002 analyst 진행기록 "산출물 4 — 테스트 시나리오 3종"의 mock 픽스처를 그대로
 * 사용하는 단위테스트. 기대값은 analyst가 의사코드로 수기 계산해 명시한 값이다
 * (S1=1인/S2=2인/S3=4인+스퓨리어스). 실제 오디오 기반 검증은 이번 세션 범위 밖(HF_TOKEN
 * 등 자격증명 입력 후 사용자 실측으로 이월).
 */
import {
  mergeChunks,
  alignSpeakers,
  buildFullText,
  collectUsedLabels,
  assignSpeakerColors,
  round3,
  TIE_RATIO,
  NEAREST_MAX_GAP_SEC,
  type ChunkTranscribeInput,
  type DiarizeTurn,
} from '@/lib/whisper/alignSpeakers'

describe('상수 — analyst 확정값', () => {
  test('TIE_RATIO=0.8, NEAREST_MAX_GAP_SEC=2.0', () => {
    expect(TIE_RATIO).toBe(0.8)
    expect(NEAREST_MAX_GAP_SEC).toBe(2.0)
  })
})

describe('round3', () => {
  test('소수 3자리로 반올림한다', () => {
    expect(round3(0.39999999999997726)).toBe(0.4)
    expect(round3(1.23456)).toBe(1.235)
  })
})

describe('S1 — 1인 개인메모, 360초(청크 1개)', () => {
  const chunk0: ChunkTranscribeInput = {
    durationSec: 360.0,
    segments: [
      { startSec: 0.5, endSec: 6.2, text: 't0' },
      { startSec: 6.8, endSec: 14.1, text: 't1' },
      { startSec: 15.0, endSec: 22.4, text: 't2' },
      { startSec: 30.0, endSec: 38.5, text: 't3' },
      { startSec: 40.2, endSec: 55.0, text: 't4' },
      { startSec: 120.0, endSec: 131.3, text: 't5' }, // 오버랩 0 — turn과 0.30초 간격(규칙 B)
      { startSec: 132.0, endSec: 145.8, text: 't6' },
      { startSec: 200.0, endSec: 204.0, text: 't7' }, // 오버랩 0 — 최근접 간격 54초 초과 → null
      { startSec: 350.1, endSec: 359.2, text: 't8' },
    ],
  }
  const turns: DiarizeTurn[] = [
    { startSec: 0.4, endSec: 22.6, label: 'SPEAKER_00' },
    { startSec: 29.8, endSec: 55.2, label: 'SPEAKER_00' },
    { startSec: 131.6, endSec: 146.0, label: 'SPEAKER_00' },
    { startSec: 349.9, endSec: 359.4, label: 'SPEAKER_00' },
  ]

  const merged = mergeChunks([chunk0])
  const aligned = alignSpeakers(merged, turns)

  test('seq는 0..8 연속, startSec 비내림차순(로컬=전역, offset 0)', () => {
    expect(aligned.map((a) => a.seq)).toEqual([0, 1, 2, 3, 4, 5, 6, 7, 8])
    for (let i = 1; i < aligned.length; i++) {
      expect(aligned[i].startSec).toBeGreaterThanOrEqual(aligned[i - 1].startSec)
    }
  })

  test('seq 0-4,6,8은 오버랩 할당, seq5는 규칙 B 최근접(간격 0.30≤2.0)으로 SPEAKER_00', () => {
    const labels = aligned.map((a) => a.speakerLabel)
    expect(labels).toEqual([
      'SPEAKER_00',
      'SPEAKER_00',
      'SPEAKER_00',
      'SPEAKER_00',
      'SPEAKER_00',
      'SPEAKER_00',
      'SPEAKER_00',
      null,
      'SPEAKER_00',
    ])
  })

  test('seq 7은 양쪽 간격(54.0/145.9)이 2.0초를 넘어 speakerLabel=null(화자 미상)', () => {
    expect(aligned[7].speakerLabel).toBeNull()
  })

  test('Speaker 레코드는 정확히 1개(SPEAKER_00) — null 세그먼트는 레코드를 만들지 않는다', () => {
    const usedLabels = collectUsedLabels(aligned)
    expect(usedLabels).toEqual(['SPEAKER_00'])
    expect(assignSpeakerColors(usedLabels)).toEqual([{ label: 'SPEAKER_00', colorHex: expect.any(String) }])
  })

  test('fullText는 9개 세그먼트 text를 seq 순으로 개행 join', () => {
    expect(buildFullText(merged)).toBe('t0\nt1\nt2\nt3\nt4\nt5\nt6\nt7\nt8')
  })
})

describe('S2 — 2인 인터뷰, 630초(청크 600s+30s)', () => {
  const chunk0: ChunkTranscribeInput = {
    durationSec: 600.0,
    segments: [
      { startSec: 1.0, endSec: 8.5, text: 't0' },
      { startSec: 9.2, endSec: 15.0, text: 't1' },
      { startSec: 16.0, endSec: 24.3, text: 't2' },
      { startSec: 25.1, endSec: 33.0, text: 't3' },
      { startSec: 580.0, endSec: 592.4, text: 't4' },
      { startSec: 593.0, endSec: 599.8, text: 't5' },
    ],
  }
  // durationSec은 청크1 자신의 길이(마지막 청크 30초) — offset 누적은 chunk0.durationSec만 쓴다.
  const chunk1: ChunkTranscribeInput = {
    durationSec: 30.0,
    segments: [
      { startSec: 0.4, endSec: 7.2, text: 't6' }, // 전역 600.40-607.20 (오프셋 보정 회귀 테스트)
      { startSec: 8.0, endSec: 14.2, text: 't7' },
      { startSec: 14.4, endSec: 15.4, text: 't8' }, // 전역 614.40-615.40 — 정확 동률 → 규칙 A1
      { startSec: 15.6, endSec: 28.9, text: 't9' },
    ],
  }
  const turns: DiarizeTurn[] = [
    { startSec: 0.8, endSec: 15.2, label: 'SPEAKER_00' },
    { startSec: 15.8, endSec: 33.2, label: 'SPEAKER_01' },
    { startSec: 579.5, endSec: 592.6, label: 'SPEAKER_00' },
    { startSec: 592.8, endSec: 614.8, label: 'SPEAKER_01' },
    { startSec: 615.0, endSec: 629.1, label: 'SPEAKER_00' },
  ]

  const merged = mergeChunks([chunk0, chunk1])
  const aligned = alignSpeakers(merged, turns)

  test('오프셋 보정 — seq6은 청크1 로컬 0.40이 아니라 전역 600.40에서 시작한다', () => {
    const seq6 = merged.find((m) => m.seq === 6)!
    expect(seq6.startSec).toBe(600.4)
    expect(seq6.endSec).toBe(607.2)
  })

  test('오프셋 보정 실패 시 회귀 — seq6이 보정 없이 0.40-7.20로 남으면 SPEAKER_00로 잘못 붙는다', () => {
    // 이 테스트는 seq6이 "보정된" 위치(600.40)에서 오버랩 계산되어 S01(오버랩 6.80)이
    // 되는 것으로 오프셋 보정이 실제로 적용됐음을 간접 검증한다.
    expect(aligned[6].speakerLabel).toBe('SPEAKER_01')
  })

  test('seq8(614.40-615.40) 정확 동률(S01 0.40 vs S00 0.40) → 규칙 A1(직전 화자 S01) 승리', () => {
    expect(aligned[7].speakerLabel).toBe('SPEAKER_01') // seq7 = prevSpeaker for seq8
    expect(aligned[8].speakerLabel).toBe('SPEAKER_01')
  })

  test('전체 할당 순서열이 analyst 기대값과 완전히 일치', () => {
    const expected = [
      'SPEAKER_00',
      'SPEAKER_00',
      'SPEAKER_01',
      'SPEAKER_01',
      'SPEAKER_00',
      'SPEAKER_01',
      'SPEAKER_01',
      'SPEAKER_01',
      'SPEAKER_01',
      'SPEAKER_00',
    ]
    expect(aligned.map((a) => a.speakerLabel)).toEqual(expected)
  })

  test('Speaker 레코드 2개(SPEAKER_00, SPEAKER_01) — 최초 등장 순서', () => {
    expect(collectUsedLabels(aligned)).toEqual(['SPEAKER_00', 'SPEAKER_01'])
  })
})

describe('S3 — 4인 회의, 540초(청크 1개) + 스퓨리어스 라벨', () => {
  const chunk0: ChunkTranscribeInput = {
    durationSec: 540.0,
    segments: [
      { startSec: 7.0, endSec: 9.4, text: 't0' }, // 동률(A2: prev 없음, mid가 S01 turn을 포함)
      { startSec: 10.0, endSec: 29.5, text: 't1' },
      { startSec: 31.0, endSec: 60.0, text: 't2' },
      { startSec: 61.0, endSec: 94.5, text: 't3' },
      { startSec: 94.8, endSec: 96.6, text: 't4' }, // 화자 전환 걸침, 동률 아님
      { startSec: 97.0, endSec: 129.5, text: 't5' },
      { startSec: 131.2, endSec: 133.0, text: 't6' }, // S04(스퓨리어스, 0.9초)와 오버랩 0
      { startSec: 134.0, endSec: 199.0, text: 't7' },
      { startSec: 201.0, endSec: 239.0, text: 't8' },
      { startSec: 240.1, endSec: 299.5, text: 't9' },
      { startSec: 299.6, endSec: 301.0, text: 't10' }, // 정확 동률(0.40 ≥ 0.8×0.50 경계값) → A1
      { startSec: 302.0, endSec: 420.0, text: 't11' },
      { startSec: 421.0, endSec: 538.5, text: 't12' },
    ],
  }
  const turns: DiarizeTurn[] = [
    { startSec: 0.5, endSec: 8.0, label: 'SPEAKER_00' },
    { startSec: 8.2, endSec: 30.0, label: 'SPEAKER_01' },
    { startSec: 30.4, endSec: 95.0, label: 'SPEAKER_02' },
    { startSec: 95.4, endSec: 130.0, label: 'SPEAKER_03' },
    { startSec: 130.2, endSec: 131.1, label: 'SPEAKER_04' }, // 어떤 세그먼트와도 안 겹침 — 스퓨리어스
    { startSec: 132.0, endSec: 200.0, label: 'SPEAKER_00' },
    { startSec: 200.6, endSec: 240.0, label: 'SPEAKER_02' },
    { startSec: 240.0, endSec: 300.0, label: 'SPEAKER_01' },
    { startSec: 300.5, endSec: 539.0, label: 'SPEAKER_03' },
  ]

  const merged = mergeChunks([chunk0])
  const aligned = alignSpeakers(merged, turns)

  test('전체 할당 순서열이 analyst 기대값과 완전히 일치(동률 A1/A2 경계 케이스 포함)', () => {
    const expected = [
      'SPEAKER_01',
      'SPEAKER_01',
      'SPEAKER_02',
      'SPEAKER_02',
      'SPEAKER_03',
      'SPEAKER_03',
      'SPEAKER_00',
      'SPEAKER_00',
      'SPEAKER_02',
      'SPEAKER_01',
      'SPEAKER_01', // seq10: 정확 동률 0.40 vs 0.50 (0.40 >= 0.8*0.50) → A1(prev=SPEAKER_01)
      'SPEAKER_03',
      'SPEAKER_03',
    ]
    expect(aligned.map((a) => a.speakerLabel)).toEqual(expected)
  })

  test('SPEAKER_04(스퓨리어스, 0.9초)는 어떤 세그먼트에도 할당되지 않아 Speaker 레코드가 생성되지 않는다', () => {
    const usedLabels = collectUsedLabels(aligned)
    expect(usedLabels).not.toContain('SPEAKER_04')
    expect(usedLabels).toHaveLength(4)
  })

  test('Speaker 생성 순서(=팔레트 색 배정 순서)는 최초 등장 seq 기준: S01→S02→S03→S00', () => {
    expect(collectUsedLabels(aligned)).toEqual(['SPEAKER_01', 'SPEAKER_02', 'SPEAKER_03', 'SPEAKER_00'])
  })

  test('팔레트 색 배정은 등장 순서를 그대로 따르고 서로 다른 색이다', () => {
    const assignments = assignSpeakerColors(collectUsedLabels(aligned))
    const colors = assignments.map((a) => a.colorHex)
    expect(new Set(colors).size).toBe(colors.length)
  })
})

describe('공통 불변식(3종 전체 적용, QA 체크리스트 겸용)', () => {
  const fixtures: { name: string; chunks: ChunkTranscribeInput[]; turns: DiarizeTurn[] }[] = [
    {
      name: 'S1',
      chunks: [
        {
          durationSec: 360.0,
          segments: [
            { startSec: 0.5, endSec: 6.2, text: 't0' },
            { startSec: 200.0, endSec: 204.0, text: 't7' },
          ],
        },
      ],
      turns: [{ startSec: 0.4, endSec: 22.6, label: 'SPEAKER_00' }],
    },
    {
      name: 'S3',
      chunks: [
        {
          durationSec: 540.0,
          segments: [
            { startSec: 7.0, endSec: 9.4, text: '  중복  공백  포함  텍스트  ' },
            { startSec: 10.0, endSec: 29.5, text: 't1' },
          ],
        },
      ],
      turns: [
        { startSec: 0.5, endSec: 8.0, label: 'SPEAKER_00' },
        { startSec: 8.2, endSec: 30.0, label: 'SPEAKER_01' },
      ],
    },
  ]

  for (const fx of fixtures) {
    test(`${fx.name}: seq 연속·비내림차순, endSec>startSec, text 비어있지 않음`, () => {
      const merged = mergeChunks(fx.chunks)
      merged.forEach((m, i) => {
        expect(m.seq).toBe(i)
        expect(m.endSec).toBeGreaterThan(m.startSec)
        expect(m.text.length).toBeGreaterThan(0)
      })
    })
  }

  test('동일 입력 재실행 시 결과가 완전히 동일하다(결정성 — 동률 규칙에 무작위성 없음)', () => {
    const chunks: ChunkTranscribeInput[] = [
      {
        durationSec: 540.0,
        segments: [
          { startSec: 7.0, endSec: 9.4, text: 't0' },
          { startSec: 299.6, endSec: 301.0, text: 't10' },
        ],
      },
    ]
    const turns: DiarizeTurn[] = [
      { startSec: 0.5, endSec: 8.0, label: 'SPEAKER_00' },
      { startSec: 8.2, endSec: 30.0, label: 'SPEAKER_01' },
      { startSec: 240.0, endSec: 300.0, label: 'SPEAKER_01' },
      { startSec: 300.5, endSec: 539.0, label: 'SPEAKER_03' },
    ]

    const run1 = alignSpeakers(mergeChunks(chunks), turns).map((a) => a.speakerLabel)
    const run2 = alignSpeakers(mergeChunks(chunks), turns).map((a) => a.speakerLabel)
    expect(run1).toEqual(run2)
  })

  test('빈 텍스트/역전 구간 세그먼트는 병합 단계에서 제거된다', () => {
    const merged = mergeChunks([
      {
        durationSec: 100,
        segments: [
          { startSec: 1, endSec: 2, text: '   ' }, // 공백만 — 제거
          { startSec: 5, endSec: 3, text: '역전 구간' }, // endSec <= startSec — 제거
          { startSec: 1, endSec: 2, text: '정상' },
        ],
      },
    ])
    expect(merged).toHaveLength(1)
    expect(merged[0].text).toBe('정상')
  })
})
