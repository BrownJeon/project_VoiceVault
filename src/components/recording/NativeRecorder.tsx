'use client'

/**
 * 앱 안에서 바로 녹음하기 — task-039 §8-1 ~ §8-4.
 *
 * ── 어디에 붙는가 ───────────────────────────────────────────────────────────
 * `/recordings/upload` 페이지 **안에** 둔다(별도 라우트를 만들지 않는다). 제목·노트북·
 * 화자 수 입력과 제출 로직을 그대로 쓰기 위해서다. 녹음이 끝나면 `File` 하나를 만들어
 * `onRecorded`로 넘기고, 그 뒤는 기존 업로드 경로(`POST /api/recordings`)가 그대로 처리한다 —
 * **서버·스키마·전사 파이프라인 변경 0건**이다(파이프라인은 어떤 입력이든 16kHz mono WAV로
 * 정규화하므로 녹음 출처를 알 필요가 없다).
 *
 * ── 웹 브라우저에는 나가지 않는다 ───────────────────────────────────────────
 * 이 컴포넌트는 네이티브에서만 마운트된다(부모가 `isNativeApp()`으로 판정). 네이티브
 * 접근은 전부 `src/lib/native/bridge.ts` 경유라 `@capacitor/*`·`@capgo/*` import가 0건이고,
 * 따라서 PC 브라우저 사용자에게는 권한 요청이 발생할 수 없다.
 *
 * ── 왜 화면을 켜 두는가 ─────────────────────────────────────────────────────
 * Android 9부터 **백그라운드 앱은 마이크에 접근할 수 없다**(foreground service를 띄우지
 * 않는 한). 이 플러그인에는 FGS가 없으므로 화면이 꺼지면(=Activity 정지) 마이크가 끊길
 * 것으로 예상된다. 시스템 화면 꺼짐이 보통 30초~2분이라 아무 조치가 없으면 긴 회의 녹음이
 * 아예 성립하지 않는다 — 그래서 녹음 중에는 `KeepAwake`로 화면을 유지하고, 그래도 사용자가
 * 앱을 벗어나면 복귀 시 배너로 알린다(자동 중단은 하지 않는다 — 판단은 사용자 몫).
 */
import { useCallback, useEffect, useRef, useState } from 'react'
import {
  getKeepAwake,
  getRecorder,
  toWebFileSrc,
  type RecorderPermission,
  type RecorderStatus,
} from '@/lib/native/bridge'
import { TOUCH_TARGET } from '@/components/nav/touchTarget'

/** 음성 STT용. 기본 192k면 60분에 ≈86MB — 파이프라인이 16kHz mono로 재인코딩하므로 낭비다. */
const BIT_RATE = 64000
/** 세 후보 플러그인 공통 기본값(하드웨어 인코더 호환이 검증된 값). */
const SAMPLE_RATE = 44100

/**
 * 클라이언트 자동 정지 — **59분 00초**.
 * 서버는 3600초를 넘으면 400과 함께 **파일을 지운다**(`api/recordings/route.ts`). 60분 녹음이
 * 3600.02초로 프로브되면 한 시간짜리 녹음을 통째로 잃는다. 60초 여유를 둔다.
 */
const AUTO_STOP_MS = 59 * 60 * 1000
/** 자동 정지 30초 전부터 카운트다운을 보여 준다. */
const COUNTDOWN_MS = 30 * 1000

/** 녹음 중 상태 폴링 주기 — 전화 수신 등으로 OS가 마이크를 가져가면 INACTIVE로 바뀐다. */
const STATUS_POLL_MS = 2000

/** 이보다 짧게 화면을 벗어난 것은 알리지 않는다(알림 내리기 등 순간 전환). */
const AWAY_NOTICE_MS = 2000

function formatClock(ms: number): string {
  const total = Math.max(0, Math.floor(ms / 1000))
  const mm = String(Math.floor(total / 60)).padStart(2, '0')
  const ss = String(total % 60).padStart(2, '0')
  return `${mm}:${ss}`
}

/** `녹음 2026-09-18 14-30.m4a` — 제목 미입력 시 서버가 이 이름을 제목으로 쓴다. */
function defaultFileName(now: Date): string {
  const p = (n: number) => String(n).padStart(2, '0')
  return `녹음 ${now.getFullYear()}-${p(now.getMonth() + 1)}-${p(now.getDate())} ${p(now.getHours())}-${p(now.getMinutes())}.m4a`
}

type Phase = 'idle' | 'preparing' | 'recording' | 'paused' | 'processing' | 'denied' | 'orphan'

export default function NativeRecorder({ onRecorded }: { onRecorded: (file: File) => void }) {
  const [phase, setPhase] = useState<Phase>('idle')
  const [elapsedMs, setElapsedMs] = useState(0)
  const [error, setError] = useState<string | null>(null)
  const [notice, setNotice] = useState<string | null>(null)
  const [awayNotice, setAwayNotice] = useState<string | null>(null)

  /** 누적 경과(일시정지로 끊긴 구간을 뺀 값)와 현재 구간 시작 시각. */
  const accumulatedRef = useRef(0)
  const segmentStartRef = useRef<number | null>(null)
  /** 우리가 stop을 호출한 뒤 들어오는 INACTIVE 폴링 결과를 "중단됨"으로 오해하지 않기 위한 플래그. */
  const stoppingRef = useRef(false)

  const awake = useCallback(async (on: boolean) => {
    const ka = getKeepAwake()
    if (ka === null) return
    try {
      if (on) await ka.keepAwake?.()
      else await ka.allowSleep?.()
    } catch {
      // 화면 유지는 부가 기능이다 — 실패해도 녹음 자체는 계속돼야 한다.
    }
  }, [])

  /** 녹음을 끝내고 파일을 만들어 부모에게 넘긴다. `discard`면 파일을 버린다. */
  const finish = useCallback(
    async (discard: boolean) => {
      const rec = getRecorder()
      if (rec === null) return
      // 자동 정지 타이머와 사용자의 정지 버튼이 겹칠 수 있다. `phase` 갱신은 비동기라
      // 다음 렌더 전까지 타이머가 한 번 더 돌 수 있으므로 ref로 동기 차단한다 —
      // stop을 두 번 부르면 두 번째는 예외로 떨어져 정상 종료가 오류로 보인다.
      if (stoppingRef.current) return
      stoppingRef.current = true
      setPhase('processing')
      setError(null)
      try {
        if (discard) {
          await rec.cancelRecording?.()
          setNotice('녹음을 버렸습니다.')
          setPhase('idle')
          return
        }

        const result = await rec.stopRecording!()
        const uri = typeof result?.uri === 'string' ? result.uri : null
        if (uri === null) {
          setError('녹음 파일을 찾지 못했습니다. 다시 시도해 주세요.')
          setPhase('idle')
          return
        }

        // `file://…`를 WebView가 읽을 수 있는 **동일 출처** 주소로 바꾼 뒤 그대로 읽는다.
        // 동일 출처라 CORS가 개입하지 않고, 파일 전체가 base64 문자열로 브리지를 건너지도 않는다.
        const res = await fetch(toWebFileSrc(uri))
        if (!res.ok) {
          setError(`녹음 파일을 읽지 못했습니다 (HTTP ${res.status})`)
          setPhase('idle')
          return
        }
        const blob = await res.blob()
        if (blob.size === 0) {
          setError('녹음 파일이 비어 있습니다. 마이크 권한과 저장 공간을 확인해 주세요.')
          setPhase('idle')
          return
        }

        const file = new File([blob], defaultFileName(new Date()), { type: 'audio/mp4' })
        onRecorded(file)

        const durationMs = typeof result?.duration === 'number' ? result.duration : accumulatedRef.current
        setNotice(`녹음 완료 — ${formatClock(durationMs)} · ${(blob.size / (1024 * 1024)).toFixed(1)}MB`)
        setPhase('idle')
      } catch (e) {
        setError(e instanceof Error ? e.message : '녹음을 마치지 못했습니다')
        setPhase('idle')
      } finally {
        stoppingRef.current = false
        accumulatedRef.current = 0
        segmentStartRef.current = null
        setElapsedMs(0)
        void awake(false)
      }
    },
    [awake, onRecorded],
  )

  /**
   * 마운트 시 **남아 있는 녹음**을 확인한다. 이 화면을 벗어났다 돌아오면 JS 상태는 사라지지만
   * 네이티브 레코더는 계속 돌고 있다(마이크가 켜진 채로). 조용히 두지 않고 사용자에게
   * 정지/버리기를 고르게 한다.
   */
  useEffect(() => {
    const rec = getRecorder()
    if (rec === null || typeof rec.getRecordingStatus !== 'function') return
    let alive = true
    void rec
      .getRecordingStatus()
      .then((s) => {
        if (!alive) return
        if (s?.status === 'RECORDING' || s?.status === 'PAUSED') setPhase('orphan')
      })
      .catch(() => {})
    return () => {
      alive = false
    }
  }, [])

  /** 경과 시간 표시 + 59:00 자동 정지. */
  useEffect(() => {
    if (phase !== 'recording') return
    const id = window.setInterval(() => {
      if (stoppingRef.current) return
      const started = segmentStartRef.current
      const now = accumulatedRef.current + (started === null ? 0 : Date.now() - started)
      setElapsedMs(now)
      if (now >= AUTO_STOP_MS) void finish(false)
    }, 250)
    return () => window.clearInterval(id)
  }, [phase, finish])

  /** 전화 수신 등으로 OS가 마이크를 가져가면 상태가 INACTIVE로 바뀐다 — 이벤트가 없어 폴링한다. */
  useEffect(() => {
    if (phase !== 'recording' && phase !== 'paused') return
    const rec = getRecorder()
    if (rec === null || typeof rec.getRecordingStatus !== 'function') return
    const id = window.setInterval(() => {
      void rec
        .getRecordingStatus!()
        .then((s) => {
          if (stoppingRef.current) return
          const status: RecorderStatus | undefined = s?.status
          if (status === 'INACTIVE') {
            setPhase('idle')
            segmentStartRef.current = null
            accumulatedRef.current = 0
            setElapsedMs(0)
            void awake(false)
            setError('녹음이 중단되었습니다(전화 수신 등). 다시 시작해 주세요.')
          }
        })
        .catch(() => {})
    }, STATUS_POLL_MS)
    return () => window.clearInterval(id)
  }, [phase, awake])

  /** 화면을 벗어난 구간을 기록해 복귀 시 알린다(그 구간은 녹음되지 않았을 수 있다). */
  useEffect(() => {
    if (phase !== 'recording' && phase !== 'paused') return
    let hiddenAt: number | null = null
    function onVisibility() {
      if (document.visibilityState === 'hidden') {
        hiddenAt = Date.now()
        return
      }
      if (hiddenAt === null) return
      const awayMs = Date.now() - hiddenAt
      hiddenAt = null
      if (awayMs >= AWAY_NOTICE_MS) {
        setAwayNotice(`${formatClock(awayMs)} 동안 화면을 벗어났습니다 — 그 구간은 녹음되지 않았을 수 있습니다.`)
      }
    }
    document.addEventListener('visibilitychange', onVisibility)
    return () => document.removeEventListener('visibilitychange', onVisibility)
  }, [phase])

  /** 언마운트 시 화면 유지는 반드시 푼다(녹음 자체는 위 orphan 감지가 이어받는다). */
  useEffect(() => {
    return () => {
      void awake(false)
    }
  }, [awake])

  async function start() {
    const rec = getRecorder()
    if (rec === null) {
      setError('이 기기에서는 앱 내 녹음을 쓸 수 없습니다. 파일을 선택해 업로드해 주세요.')
      return
    }

    setError(null)
    setNotice(null)
    setAwayNotice(null)
    setPhase('preparing')

    try {
      let state: RecorderPermission | undefined = (await rec.checkPermissions!())?.recordAudio

      if (state === 'prompt' || state === 'prompt-with-rationale') {
        setNotice('회의를 녹음하려면 마이크 권한이 필요합니다.')
        state = (await rec.requestPermissions?.())?.recordAudio
      }

      if (state !== 'granted') {
        // Android 11+는 두 번 거부하면 시스템 다이얼로그가 더 이상 뜨지 않는다 —
        // 재요청 버튼을 띄우면 "눌러도 아무 일이 없는" 버튼이 된다. 설정 경로를 안내한다.
        setNotice(null)
        setPhase('denied')
        return
      }

      await rec.startRecording!({ bitRate: BIT_RATE, sampleRate: SAMPLE_RATE })
      accumulatedRef.current = 0
      segmentStartRef.current = Date.now()
      setElapsedMs(0)
      setNotice(null)
      setPhase('recording')
      void awake(true)
    } catch (e) {
      setError(e instanceof Error ? e.message : '녹음을 시작하지 못했습니다')
      setPhase('idle')
    }
  }

  async function pause() {
    const rec = getRecorder()
    if (rec === null) return
    try {
      await rec.pauseRecording?.()
      const started = segmentStartRef.current
      if (started !== null) accumulatedRef.current += Date.now() - started
      segmentStartRef.current = null
      setPhase('paused')
    } catch {
      // Android 6(API 23)은 MediaRecorder.pause()가 없다 — 실패를 UI 오류로 흡수한다.
      setError('이 기기에서는 일시정지를 쓸 수 없습니다. 정지 후 다시 녹음해 주세요.')
    }
  }

  async function resume() {
    const rec = getRecorder()
    if (rec === null) return
    try {
      await rec.resumeRecording?.()
      segmentStartRef.current = Date.now()
      setPhase('recording')
    } catch (e) {
      setError(e instanceof Error ? e.message : '녹음을 재개하지 못했습니다')
    }
  }

  const remainingMs = AUTO_STOP_MS - elapsedMs
  const isBusy = phase === 'preparing' || phase === 'processing'
  const isActive = phase === 'recording' || phase === 'paused'

  return (
    <section className="flex flex-col gap-3 rounded-lg border border-border bg-surface p-5">
      <div className="flex items-center justify-between">
        <h2 className="text-sm font-semibold text-fg">앱에서 바로 녹음</h2>
        {isActive && (
          <span className="font-mono text-lg tabular-nums text-fg" aria-live="off">
            {formatClock(elapsedMs)}
          </span>
        )}
      </div>

      {phase === 'orphan' && (
        <div role="alert" className="flex flex-col gap-2 rounded-md border border-amber-300 bg-amber-50 px-3 py-2 text-sm text-amber-800 dark:border-amber-800 dark:bg-amber-950 dark:text-amber-200">
          <span>이전 녹음이 아직 진행 중입니다. 정지해서 파일로 가져오거나 버릴 수 있습니다.</span>
          <div className="flex gap-2">
            <button
              type="button"
              onClick={() => void finish(false)}
              className={`${TOUCH_TARGET} flex-1 rounded-md bg-accent px-3 text-sm font-medium text-accent-fg`}
            >
              정지하고 가져오기
            </button>
            <button
              type="button"
              onClick={() => void finish(true)}
              className={`${TOUCH_TARGET} flex-1 rounded-md border border-border px-3 text-sm text-fg-muted`}
            >
              버리기
            </button>
          </div>
        </div>
      )}

      {phase === 'denied' && (
        <div role="alert" className="rounded-md border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700 dark:border-red-800 dark:bg-red-950 dark:text-red-300">
          마이크 권한이 거부되어 있습니다. <b>설정 &gt; 애플리케이션 &gt; 보이스저장소 &gt; 권한 &gt; 마이크</b>에서
          허용한 뒤 다시 시도해 주세요.
        </div>
      )}

      {error !== null && (
        <p role="alert" className="text-sm text-red-600 dark:text-red-400">
          {error}
        </p>
      )}
      {notice !== null && <p className="text-sm text-fg-muted">{notice}</p>}
      {awayNotice !== null && (
        <p role="status" className="rounded-md bg-surface-muted px-3 py-2 text-sm text-fg-muted">
          {awayNotice}
        </p>
      )}

      {isActive && remainingMs <= COUNTDOWN_MS && (
        <p role="status" className="text-sm font-medium text-amber-700 dark:text-amber-300">
          {formatClock(remainingMs)} 뒤 자동으로 정지합니다(최대 59분).
        </p>
      )}

      {phase !== 'orphan' && (
        <div className="flex gap-2">
          {!isActive ? (
            <button
              type="button"
              onClick={() => void start()}
              disabled={isBusy}
              className={`${TOUCH_TARGET} flex-1 rounded-md bg-accent px-4 text-sm font-medium text-accent-fg disabled:opacity-50`}
            >
              {phase === 'preparing' ? '준비 중…' : phase === 'processing' ? '처리 중…' : '녹음 시작'}
            </button>
          ) : (
            <>
              <button
                type="button"
                onClick={() => void (phase === 'paused' ? resume() : pause())}
                className={`${TOUCH_TARGET} flex-1 rounded-md border border-border px-4 text-sm font-medium text-fg`}
              >
                {phase === 'paused' ? '재개' : '일시정지'}
              </button>
              <button
                type="button"
                onClick={() => void finish(false)}
                className={`${TOUCH_TARGET} flex-1 rounded-md bg-accent px-4 text-sm font-medium text-accent-fg`}
              >
                정지하고 사용
              </button>
              <button
                type="button"
                onClick={() => void finish(true)}
                className={`${TOUCH_TARGET} rounded-md border border-border px-3 text-sm text-fg-muted`}
              >
                버리기
              </button>
            </>
          )}
        </div>
      )}

      <p className="text-xs leading-relaxed text-fg-subtle">
        녹음 중에는 화면을 끄거나 다른 앱으로 이동하지 마세요 — 마이크가 끊깁니다(녹음 중에는 화면이 자동으로 켜져
        있습니다). 녹음 중 앱을 강제 종료하면 그 녹음은 복구할 수 없습니다.
      </p>
    </section>
  )
}
