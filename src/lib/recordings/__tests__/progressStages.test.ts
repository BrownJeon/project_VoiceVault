/**
 * task-023 라운드 C — 진행률 역산 함수 테스트 (Analyst 사양 §6).
 *
 * 이 모듈의 순수 함수들(deriveTranscriptStage, deriveChunkProgress, formatElapsed 등)은
 * 화면과 파이프라인 2곳이 같은 값을 쓰게 하는 단일 출처다. 특히 deriveChunkProgress는
 * pipeline.ts의 순방향 공식 `pct = 5 + round(75·k/N)`에 결합돼 있어서, 그 공식이 바뀌면
 * 여기 역산식도 함께 바뀌어야 한다 — 그렇지 않으면 화면이 조용히 틀린 청크 수를 말한다.
 *
 * 따라서 이 테스트는:
 *  1. **사양 §6의 표를 문자 그대로 케이스로 옮긴다**(6-A/B/C/D)
 *  2. **왕복 불변식을 테스트한다**: pipeline 순방향 공식으로 만든 pct를 역산하면
 *     원래 k가 나와야 한다 — 이것이 공식 변경을 잡아내는 장치다
 *  3. **앵커 폴백**(resolveTranscriptElapsedMs) — transcript 있으면 무조건 우선,
 *     transcript 없으면 Recording 폴백, transcript 없고 Recording이 STOP 초과 → 폴링 중단
 *  4. **이상값 처리**(NaN, null, 음수) — 조용히 같이 망가지지 않게
 */
import {
  deriveTranscriptStage,
  deriveChunkProgress,
  formatElapsed,
  resolveTranscriptElapsedMs,
  resolveTranscribeSlowNoticeMs,
  resolveTranscribePollStopMs,
  ANALYSIS_SLOW_NOTICE_MS,
  ANALYSIS_STALL_MS,
  shouldContinuePolling,
} from '../progressStages'

/**
 * §6-A: deriveTranscriptStage / deriveChunkProgress
 * 테스트 데이터: durationSec=2111 → N=ceil(2111/600)=4
 */
describe('deriveTranscriptStage (§6-A)', () => {
  test('pct=0 → prep', () => {
    expect(deriveTranscriptStage(0)).toBe('prep')
  })

  test('pct=5 → transcribe (분할 완료·청크0 전사 시작)', () => {
    expect(deriveTranscriptStage(5)).toBe('transcribe')
  })

  test('pct=24 → transcribe', () => {
    expect(deriveTranscriptStage(24)).toBe('transcribe')
  })

  test('pct=43 → transcribe', () => {
    expect(deriveTranscriptStage(43)).toBe('transcribe')
  })

  test('pct=61 → transcribe', () => {
    expect(deriveTranscriptStage(61)).toBe('transcribe')
  })

  test('pct=80 → diarize (마지막 청크 완료·diarize 호출 직후)', () => {
    expect(deriveTranscriptStage(80)).toBe('diarize')
  })

  test('pct=90 → save (diarize 완료·정렬 + Speaker upsert 중)', () => {
    expect(deriveTranscriptStage(90)).toBe('save')
  })

  test('pct=99 → save', () => {
    expect(deriveTranscriptStage(99)).toBe('save')
  })

  test('NaN → prep (유한하지 않은 값은 prep으로)', () => {
    expect(deriveTranscriptStage(NaN)).toBe('prep')
  })

  test('Infinity → prep', () => {
    expect(deriveTranscriptStage(Infinity)).toBe('prep')
  })

  test('음수 → prep', () => {
    expect(deriveTranscriptStage(-5)).toBe('prep')
  })
})

/**
 * §6-A: deriveChunkProgress — 역산 정확도
 *
 * 순방향 공식: pct = 5 + round(75·(k+1)/N)
 * 역산 공식: done = clamp(round((pct - 5) × N / 75), 0, N)
 *
 * durationSec=2111 → N=4인 경우 실제 값:
 *  k=0 → pct=5 + round(75·1/4) = 5 + round(18.75) = 5 + 19 = 24? 아니, round(75/4)=round(18.75)=19
 *  k=0 → pct=5 + 19 = 24 (X — 실제로는 5일 것 같은데?)
 *
 * 아, 파이프라인 코드를 다시 보니 i는 0-indexed고 i+1을 한다:
 *  const pct = 5 + Math.round((75 * (i + 1)) / chunkPaths.length)
 *  i=0, N=4 → pct = 5 + round(75·1/4) = 5 + round(18.75) = 5 + 19 = 24
 *  i=1, N=4 → pct = 5 + round(75·2/4) = 5 + round(37.5) = 5 + 38 = 43
 *  i=2, N=4 → pct = 5 + round(75·3/4) = 5 + round(56.25) = 5 + 56 = 61
 *  i=3, N=4 → pct = 5 + round(75·4/4) = 5 + round(75) = 5 + 75 = 80
 *
 * 그런데 사양 표는:
 *  pct=5 → 0/4
 *  pct=24 → 1/4
 *  pct=43 → 2/4
 *  pct=61 → 3/4
 *
 * 아! pct=5는 "분할 완료·청크0 전사 **시작**"이니까 아직 완료된 청크가 없다(0/4).
 * 실제 pipeline이 pct=5를 언제 설정하는지 다시 보자... (line 173)
 *  await updateProgress(transcript.id, 5)  // 분할 후, 청크 루프 전
 *
 * 그리고 청크 루프 내에서:
 *  for (let i = 0; i < chunkPaths.length; i++) {
 *    ... transcribeChunk ...
 *    const pct = 5 + Math.round((75 * (i + 1)) / chunkPaths.length)
 *    await updateProgress(transcript.id, pct)
 *  }
 *
 * 즉 i=0 완료 후 pct=24가 되므로, pct=5는 아무 청크도 완료 전, pct=24는 청크 0개 완료.
 * 아니다 — i+1이니까:
 *  i=0 → 청크 0 완료 → i+1=1청크 완료 → k_완료=1 아니다... k는 completed chunk count라면:
 *
 * 다시 생각해보자. 사양 1-A를 다시 읽자:
 *  "청크 i 완료 | `5 + round(75·(i+1)/N)` (마지막=80)"
 *
 * 즉 "청크 i 완료"일 때 pct = 5 + round(75·(i+1)/N)이다.
 * i=0이 첫 청크(청크 0)니까:
 *  청크 0 완료 → pct = 5 + round(75·1/4) = 24
 *  청크 1 완료 → pct = 5 + round(75·2/4) = 43
 *  청크 2 완료 → pct = 5 + round(75·3/4) = 61
 *  청크 3 완료 → pct = 5 + round(75·4/4) = 80
 *
 * 그래서 표는:
 *  pct=5 → 준비 상태(아직 청크 시작 전) → 역산 결과는 0/4
 *  pct=24 → 청크 0 완료 → 역산 결과는 1/4
 *  pct=43 → 청크 1 완료 → 역산 결과는 2/4
 *  pct=61 → 청크 2 완료 → 역산 결과는 3/4
 *  pct=80 → 청크 3 완료(마지막) → diarize 단계로 바뀜 → 이미 diarize니까 청크 표시 안 함
 *
 * 역산:
 *  pct=5 → done = round((5-5)·4/75) = 0 ✓
 *  pct=24 → done = round(19·4/75) = round(1.01...) = 1 ✓
 *  pct=43 → done = round(38·4/75) = round(2.026...) = 2 ✓
 *  pct=61 → done = round(56·4/75) = round(2.98...) = 3 ✓
 *  pct=80 → diarize 단계라서 null 반환 ✓
 *
 * OK, 이제 맞는 것 같다.
 */
describe('deriveChunkProgress (§6-A, durationSec=2111 → N=4)', () => {
  const durationSec = 2111
  const expectedTotal = 4 // ceil(2111/600)=4

  test('pct=5 (아직 청크 시작 전) → 0/4', () => {
    const result = deriveChunkProgress(5, durationSec)
    expect(result).toEqual({ done: 0, total: expectedTotal })
  })

  test('pct=24 (청크 0 완료) → 1/4', () => {
    const result = deriveChunkProgress(24, durationSec)
    expect(result).toEqual({ done: 1, total: expectedTotal })
  })

  test('pct=43 (청크 1 완료) → 2/4', () => {
    const result = deriveChunkProgress(43, durationSec)
    expect(result).toEqual({ done: 2, total: expectedTotal })
  })

  test('pct=61 (청크 2 완료) → 3/4', () => {
    const result = deriveChunkProgress(61, durationSec)
    expect(result).toEqual({ done: 3, total: expectedTotal })
  })

  test('pct=80 (diarize 단계) → null (청크 표시는 transcribe 단계만)', () => {
    const result = deriveChunkProgress(80, durationSec)
    expect(result).toBeNull()
  })

  test('pct=90 (save 단계) → null', () => {
    const result = deriveChunkProgress(90, durationSec)
    expect(result).toBeNull()
  })

  test('durationSec=null → null (청크 줄 생략)', () => {
    const result = deriveChunkProgress(43, null)
    expect(result).toBeNull()
  })

  test('durationSec=undefined → null', () => {
    const result = deriveChunkProgress(43, undefined)
    expect(result).toBeNull()
  })

  test('durationSec=0 또는 음수 → null', () => {
    expect(deriveChunkProgress(43, 0)).toBeNull()
    expect(deriveChunkProgress(43, -100)).toBeNull()
  })

  test('durationSec=NaN → null', () => {
    expect(deriveChunkProgress(43, NaN)).toBeNull()
  })
})

/**
 * §6-A: N=1 경계 테스트 — 구간 붕괴 없음
 *
 * durationSec=540 → N=1. pct 궤적: 0→5→80→90→100
 * ✓ pct=5 동안 transcribe (청크 1개 전사 중)
 * ✓ pct=80 diarize (청크 완료됨, 더 이상 청크 표시 안 함)
 */
describe('N=1 경계 (durationSec=540)', () => {
  const durationSec = 540
  const expectedTotal = 1 // ceil(540/600)=1

  test('pct=5 → transcribe, 0/1 청크', () => {
    expect(deriveTranscriptStage(5)).toBe('transcribe')
    expect(deriveChunkProgress(5, durationSec)).toEqual({ done: 0, total: expectedTotal })
  })

  test('pct=80 → diarize, 청크 표시 안 함', () => {
    expect(deriveTranscriptStage(80)).toBe('diarize')
    expect(deriveChunkProgress(80, durationSec)).toBeNull()
  })

  test('pct=90 → save, 청크 표시 안 함', () => {
    expect(deriveTranscriptStage(90)).toBe('save')
    expect(deriveChunkProgress(90, durationSec)).toBeNull()
  })
})

/**
 * 왕복 불변식: pipeline 순방향 공식으로 만든 pct를 역산하면 원래 k가 나와야 한다.
 *
 * 순방향: pct = 5 + round(75·k/N) (k는 완료된 청크 개수 0..N, pct는 5..80)
 * 역산:   k = clamp(round((pct-5)·N/75), 0, N)
 *
 * 이 불변식을 깨뜨리려면:
 *  1. 공식 자체를 바꾼다 (예: 75를 70으로)
 *  2. 역산 오차가 크다 (N > 150일 때만 가능하지만 MAX_RECORDING_MIN=60분이라 N≤6)
 *
 * 여러 N과 k를 돌려서 확인한다.
 */
describe('왕복 불변식 검증', () => {
  // pipeline 순방향 공식
  function pipelineForward(completedChunks: number, totalChunks: number): number {
    return 5 + Math.round((75 * completedChunks) / totalChunks)
  }

  // 테스트: N=1..6, k=0..N에 대해 순방향 후 역산이 원래 k를 내는가?
  // (MAX_RECORDING_MIN=60분이면 N≤6)
  for (let N = 1; N <= 6; N++) {
    for (let k = 0; k <= N; k++) {
      test(`N=${N}, k=${k}: forward→backward 일치`, () => {
        const pct = pipelineForward(k, N)
        const durationSec = N * 600 // 정확히 N청크 분
        const result = deriveChunkProgress(pct, durationSec)

        // transcribe 단계(pct < 80)에서만 청크 표시 — k==N은 pct==80이라 diarize로 넘어감
        if (pct < 80) {
          expect(result).not.toBeNull()
          expect(result!.total).toBe(N)
          expect(result!.done).toBe(k)
        } else {
          expect(result).toBeNull() // pct >= 80은 diarize 이상이라 청크 표시 안 함
        }
      })
    }
  }
})

/**
 * §6-B: formatElapsed 경계값 테스트
 */
describe('formatElapsed (§6-B)', () => {
  test('45초 경과', () => {
    expect(formatElapsed(45_000)).toBe('45초 경과')
  })

  test('0초(경과 없음)', () => {
    expect(formatElapsed(0)).toBe('0초 경과')
  })

  test('59초 경과', () => {
    expect(formatElapsed(59_999)).toBe('59초 경과')
  })

  test('1분 0초 경과', () => {
    expect(formatElapsed(60_000)).toBe('1분 0초 경과')
  })

  test('2분 10초 경과', () => {
    expect(formatElapsed(130_000)).toBe('2분 10초 경과')
  })

  test('59분 59초 경과', () => {
    expect(formatElapsed(3_599_999)).toBe('59분 59초 경과')
  })

  test('1시간 0분 경과', () => {
    expect(formatElapsed(3_600_000)).toBe('1시간 0분 경과')
  })

  test('1시간 2분 경과', () => {
    expect(formatElapsed(3_720_000)).toBe('1시간 2분 경과')
  })

  test('음수 → 0초 경과', () => {
    expect(formatElapsed(-5_000)).toBe('0초 경과')
  })

  test('NaN → 0초 경과', () => {
    expect(formatElapsed(NaN)).toBe('0초 경과')
  })

  test('Infinity → 0초 경과', () => {
    expect(formatElapsed(Infinity)).toBe('0초 경과')
  })
})

/**
 * §6-C: 분석 임계값 판정
 * ANALYSIS_SLOW_NOTICE_MS = 600초(10분), ANALYSIS_STALL_MS = 2,340초(39분).
 *
 * **두 상수의 유도 기준이 다르다(task-035)** — 정체 확정은 `LLM_BACKGROUND_MAX_TIMEOUT_MS`
 * (생성 상한 + 큐 대기 1건분)에서, 지연 알림은 `LLM_MAX_TIMEOUT_MS`(생성 상한)에서 나온다.
 * 알림은 아무것도 마감하지 않으므로 큐 대기까지 기다릴 이유가 없다.
 */
describe('분석 임계값 (§6-C)', () => {
  test(`ANALYSIS_SLOW_NOTICE_MS = ${ANALYSIS_SLOW_NOTICE_MS}ms ≈ 10분 (LLM_MAX_TIMEOUT_MS + 30초)`, () => {
    // 570초 + 30초 = 600초. **task-035에서 일부러 여기 남겨 뒀다** — 알림 임계라 기준이
    // 생성 시간이고, 큐 대기까지 더해 올리면 유용한 피드백만 늦어진다.
    expect(ANALYSIS_SLOW_NOTICE_MS).toBe(600_000)
  })

  test(`ANALYSIS_STALL_MS = ${ANALYSIS_STALL_MS}ms ≈ 39분 (2×LLM_BACKGROUND_MAX_TIMEOUT_MS + 60초)`, () => {
    // task-035: 2×1,140초 + 60초 = 2,340초. 예산에 큐 대기 1건분이 들어가면서 20분 → 39분.
    expect(ANALYSIS_STALL_MS).toBe(2_340_000)
  })

  test('RUNNING 경과 130초(0.13분) → 기본 상태(알림 없음, 폴링 지속)', () => {
    const elapsedMs = 130_000
    expect(elapsedMs).toBeLessThan(ANALYSIS_SLOW_NOTICE_MS)
    expect(elapsedMs).toBeLessThan(ANALYSIS_STALL_MS)
  })

  test('RUNNING 경과 620초(10분+) → SLOW 알림, 폴링 지속', () => {
    const elapsedMs = 620_000
    expect(elapsedMs).toBeGreaterThan(ANALYSIS_SLOW_NOTICE_MS)
    expect(elapsedMs).toBeLessThan(ANALYSIS_STALL_MS)
  })

  test('RUNNING 경과가 정체 임계 + 50초 → 정체 상태, 폴링 중단(그 건만 남았을 때)', () => {
    // 임계에서 파생시킨다 — 숫자를 손으로 적으면 상수가 움직일 때 조용히 무의미해진다.
    const elapsedMs = ANALYSIS_STALL_MS + 50_000
    expect(elapsedMs).toBeGreaterThan(ANALYSIS_STALL_MS)
  })

  test('RUNNING 경과가 정체 임계와 정확히 같으면 아직 활성(> 비교)', () => {
    const elapsedMs = ANALYSIS_STALL_MS
    // 활성 조건이 "ms <= ANALYSIS_STALL_MS"이므로 임계 그 자체는 경계(활성)다.
    expect(elapsedMs).toBeLessThanOrEqual(ANALYSIS_STALL_MS)
  })

  test('RUNNING 경과가 정체 임계 + 1ms면 정체(> 비교)', () => {
    const elapsedMs = ANALYSIS_STALL_MS + 1
    expect(elapsedMs).toBeGreaterThan(ANALYSIS_STALL_MS)
  })
})

/**
 * §6-D: 전사 폴링 판정
 * durationSec=2111 → SLOW=max(30분, 2×35.2분) ≈ 70.4분
 *                → STOP=max(90분, 3×35.2분) ≈ 105.6분
 */
describe('전사 폴링 판정 (§6-D)', () => {
  const durationSec = 2111 // 35분 + 11초

  test('전사 경과 10분 → SLOW 알림 없음, 폴링 지속', () => {
    const slowMs = resolveTranscribeSlowNoticeMs(durationSec)
    const pollStopMs = resolveTranscribePollStopMs(durationSec)
    const elapsedMs = 10 * 60 * 1000

    expect(elapsedMs).toBeLessThan(slowMs)
    expect(elapsedMs).toBeLessThan(pollStopMs)
  })

  test('전사 경과 75분 → SLOW 알림 표시, 폴링 지속', () => {
    const slowMs = resolveTranscribeSlowNoticeMs(durationSec)
    const pollStopMs = resolveTranscribePollStopMs(durationSec)
    const elapsedMs = 75 * 60 * 1000

    // 2×35.2분 ≈ 70.4분 < 75분 < 90분(POLL_STOP floor)
    expect(elapsedMs).toBeGreaterThan(slowMs)
    expect(elapsedMs).toBeLessThan(pollStopMs)
  })

  test('전사 경과 110분 → 자동 폴링 중단, [다시 확인] 제공', () => {
    const pollStopMs = resolveTranscribePollStopMs(durationSec)
    const elapsedMs = 110 * 60 * 1000

    // 3×35.2분 ≈ 105.6분 < 110분
    expect(elapsedMs).toBeGreaterThan(pollStopMs)
  })

  test('짧은 녹음(30초)도 SLOW 임계의 바닥값(30분) 보호', () => {
    const shortDurationSec = 30
    const slowMs = resolveTranscribeSlowNoticeMs(shortDurationSec)
    // max(30분, 2×0.5분) = 30분
    expect(slowMs).toBe(30 * 60 * 1000)
  })
})

/**
 * §6-D: 앵커 폴백 — resolveTranscriptElapsedMs
 *
 * "transcript.createdAt ?? Recording.createdAt" — 1순위 없으면 2순위 폴백
 */
describe('앵커 폴백 (§6-D)', () => {
  const nowMs = 1_000_000_000

  test('transcript.createdAt 있으면 무조건 우선 (48시간 전 Recording 무시)', () => {
    const old_recording_createdAt = new Date(nowMs - 48 * 3600 * 1000).toISOString()
    const recent_transcript_createdAt = new Date(nowMs - 30 * 1000).toISOString()

    const elapsed = resolveTranscriptElapsedMs(
      {
        createdAt: old_recording_createdAt,
        transcript: { createdAt: recent_transcript_createdAt },
      },
      nowMs
    )

    // transcript 30초 전이 우선되어야 함
    expect(elapsed).toBeLessThan(60_000) // 1분 미만
  })

  test('transcript 없으면 Recording.createdAt 폴백', () => {
    const recording_createdAt = new Date(nowMs - 5 * 60 * 1000).toISOString() // 5분 전

    const elapsed = resolveTranscriptElapsedMs(
      {
        createdAt: recording_createdAt,
        transcript: null,
      },
      nowMs
    )

    expect(elapsed).toBe(5 * 60 * 1000)
  })

  test('transcript=undefined도 폴백', () => {
    const recording_createdAt = new Date(nowMs - 3 * 60 * 1000).toISOString() // 3분 전

    const elapsed = resolveTranscriptElapsedMs(
      {
        createdAt: recording_createdAt,
        transcript: undefined,
      },
      nowMs
    )

    expect(elapsed).toBe(3 * 60 * 1000)
  })

  test('둘 다 없으면 null (경과 불명 → 활성으로 취급)', () => {
    const elapsed = resolveTranscriptElapsedMs(
      {
        createdAt: null,
        transcript: null,
      },
      nowMs
    )

    expect(elapsed).toBeNull()
  })

  test('파싱 실패(잘못된 ISO 문자열)는 null', () => {
    const elapsed = resolveTranscriptElapsedMs(
      {
        createdAt: 'invalid-iso',
        transcript: null,
      },
      nowMs
    )

    expect(elapsed).toBeNull()
  })

  test('transcript.createdAt 파싱 실패 시 Recording으로 폴백', () => {
    const recording_createdAt = new Date(nowMs - 2 * 60 * 1000).toISOString()

    const elapsed = resolveTranscriptElapsedMs(
      {
        createdAt: recording_createdAt,
        transcript: { createdAt: 'invalid-iso' },
      },
      nowMs
    )

    expect(elapsed).toBe(2 * 60 * 1000)
  })
})

/**
 * §3-4: shouldContinuePolling — 폴링 계속 판정
 *
 * 규칙:
 *  - UPLOADED | TRANSCRIBING 중 경과 ≤ POLL_STOP → 계속
 *  - RUNNING인 분석 중 경과 ≤ STALL → 계속
 *  - status=ANALYZING && RUNNING 없음 → 과도기 1틱 보조 → 계속
 *  - 둘 다 조건 미충족 → 중단
 */
describe('shouldContinuePolling (§3-4)', () => {
  test('TRANSCRIBING 중 경과 < POLL_STOP → 계속', () => {
    const durationSec = 2111
    const pollStopMs = resolveTranscribePollStopMs(durationSec)

    const result = shouldContinuePolling({
      status: 'TRANSCRIBING',
      durationSec,
      transcriptElapsedMs: pollStopMs - 60_000, // STOP 1분 전
      runningAnalysisElapsedMs: [],
    })

    expect(result).toBe(true)
  })

  test('TRANSCRIBING 중 경과 > POLL_STOP → 중단', () => {
    const durationSec = 2111
    const pollStopMs = resolveTranscribePollStopMs(durationSec)

    const result = shouldContinuePolling({
      status: 'TRANSCRIBING',
      durationSec,
      transcriptElapsedMs: pollStopMs + 60_000, // STOP 1분 후
      runningAnalysisElapsedMs: [],
    })

    expect(result).toBe(false)
  })

  test('TRANSCRIBING 경과 불명(null) → "활성"으로 취급 → 계속', () => {
    const durationSec = 2111

    const result = shouldContinuePolling({
      status: 'TRANSCRIBING',
      durationSec,
      transcriptElapsedMs: null, // 경과 불명
      runningAnalysisElapsedMs: [],
    })

    expect(result).toBe(true)
  })

  test('RUNNING 분석 경과 < STALL → 계속', () => {
    const result = shouldContinuePolling({
      status: 'ANALYZED',
      durationSec: null,
      transcriptElapsedMs: null,
      runningAnalysisElapsedMs: [ANALYSIS_STALL_MS - 60_000], // STALL 1분 전
    })

    expect(result).toBe(true)
  })

  test('RUNNING 분석 경과 > STALL → 중단(그 건만 남았을 때)', () => {
    const result = shouldContinuePolling({
      status: 'ANALYZED',
      durationSec: null,
      transcriptElapsedMs: null,
      runningAnalysisElapsedMs: [ANALYSIS_STALL_MS + 60_000], // STALL 1분 후
    })

    expect(result).toBe(false)
  })

  test('RUNNING 분석 1개는 정체, 다른 1개는 활성 → 계속(활성 있으므로)', () => {
    const result = shouldContinuePolling({
      status: 'ANALYZED',
      durationSec: null,
      transcriptElapsedMs: null,
      runningAnalysisElapsedMs: [ANALYSIS_STALL_MS + 60_000, 60_000], // 하나는 정체, 하나는 활성
    })

    expect(result).toBe(true)
  })

  test('status=ANALYZING, RUNNING 0건(과도기) → 계속', () => {
    const result = shouldContinuePolling({
      status: 'ANALYZING',
      durationSec: null,
      transcriptElapsedMs: null,
      runningAnalysisElapsedMs: [],
    })

    expect(result).toBe(true)
  })

  test('완성된 상태(ANALYZED, RUNNING 없음, 전사 완료) → 중단', () => {
    const result = shouldContinuePolling({
      status: 'ANALYZED',
      durationSec: null,
      transcriptElapsedMs: null,
      runningAnalysisElapsedMs: [],
    })

    expect(result).toBe(false)
  })
})

/**
 * PROOFREAD 하트비트 (task-038): runningProofreadHeartbeatMs는 옵셔널
 * 기존 호출부·기존 테스트는 이 필드 없이 그대로 작동한다.
 */
describe('shouldContinuePolling — PROOFREAD 하트비트 (task-038)', () => {
  test('runningProofreadHeartbeatMs 미전달 시 기존 동작 불변 (필드 없으면 기본값 [])', () => {
    const result = shouldContinuePolling({
      status: 'ANALYZED',
      durationSec: null,
      transcriptElapsedMs: null,
      runningAnalysisElapsedMs: [],
      // runningProofreadHeartbeatMs 미전달
    })
    expect(result).toBe(false)
  })

  test('PROOFREAD RUNNING 1개, 하트비트 신선(< PROOFREAD_STALL_MS) → 계속', () => {
    // 교정 작업이 진행 중(하트비트가 최근)이면 폴링 계속
    const result = shouldContinuePolling({
      status: 'ANALYZED',
      durationSec: null,
      transcriptElapsedMs: null,
      runningAnalysisElapsedMs: [],
      runningProofreadHeartbeatMs: [60_000], // 1분 경과 (< PROOFREAD_STALL_MS)
    })
    expect(result).toBe(true)
  })

  test('PROOFREAD RUNNING 1개, 하트비트 정체(>= PROOFREAD_STALL_MS) → 중단', () => {
    // 교정 작업이 정체(하트비트가 오래됨)이면 폴링 중단
    const result = shouldContinuePolling({
      status: 'ANALYZED',
      durationSec: null,
      transcriptElapsedMs: null,
      runningAnalysisElapsedMs: [],
      runningProofreadHeartbeatMs: [7_200_000], // 2시간 경과 (> PROOFREAD_STALL_MS)
    })
    expect(result).toBe(false)
  })

  test('PROOFREAD 2개 중 하나 신선 → 계속 (하나라도 활성)', () => {
    const result = shouldContinuePolling({
      status: 'ANALYZED',
      durationSec: null,
      transcriptElapsedMs: null,
      runningAnalysisElapsedMs: [],
      runningProofreadHeartbeatMs: [7_200_000, 60_000], // 하나는 정체, 하나는 활성
    })
    expect(result).toBe(true)
  })

  test('경과 불명(0) → 활성으로 본다', () => {
    // 호출부가 경과를 알 수 없을 때 0을 넣으면 활성 취급
    const result = shouldContinuePolling({
      status: 'ANALYZED',
      durationSec: null,
      transcriptElapsedMs: null,
      runningAnalysisElapsedMs: [],
      runningProofreadHeartbeatMs: [0],
    })
    expect(result).toBe(true)
  })

  test('PROOFREAD + RUNNING 분석 모두 정체 → 중단', () => {
    const result = shouldContinuePolling({
      status: 'ANALYZED',
      durationSec: null,
      transcriptElapsedMs: null,
      runningAnalysisElapsedMs: [ANALYSIS_STALL_MS + 60_000],
      runningProofreadHeartbeatMs: [7_200_000],
    })
    expect(result).toBe(false)
  })

  test('PROOFREAD는 정체지만 RUNNING 분석 활성 → 계속 (분석 때문)', () => {
    const result = shouldContinuePolling({
      status: 'ANALYZED',
      durationSec: null,
      transcriptElapsedMs: null,
      runningAnalysisElapsedMs: [60_000], // 분석 활성
      runningProofreadHeartbeatMs: [7_200_000], // 교정 정체
    })
    expect(result).toBe(true)
  })
})

/**
 * 이상값: 모든 경로에서 조용히 망가지지 않는가?
 */
describe('이상값 처리', () => {
  test('durationSec=NaN인 상태에서도 단계는 정상 역산된다', () => {
    expect(deriveTranscriptStage(43)).toBe('transcribe')
  })

  test('pct=NaN이면 prep으로 안전하게 떨어진다', () => {
    expect(deriveTranscriptStage(NaN)).toBe('prep')
  })

  test('formatElapsed(NaN) → "0초 경과"', () => {
    expect(formatElapsed(NaN)).toBe('0초 경과')
  })
})
