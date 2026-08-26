/**
 * whisper-service HTTP 클라이언트 — VoiceVault 전체에서 whisper-service(127.0.0.1:8090,
 * `WHISPER_SERVICE_URL`)를 호출하는 유일한 경로(developer.md "외부 API는 반드시 전용
 * 클라이언트 모듈 경유" 계약). `pipeline.ts`만 이 모듈을 사용한다.
 *
 * 요청/응답 스키마는 task-002 analyst 진행기록 "공통 전제·API 표면"을 그대로 따른다.
 * 타임아웃도 analyst 확정값 그대로: 청크 전사 45분, `/diarize`는 max(90분, 오디오
 * 길이×2) — CPU에서 diarization이 파이프라인 병목이라 청크 타임아웃을 재사용하면 안 된다.
 */
import { readFile } from 'node:fs/promises'

export interface TranscribeSegment {
  startSec: number
  endSec: number
  text: string
}

export interface TranscribeChunkResult {
  language: string
  languageProbability: number
  durationSec: number
  segments: TranscribeSegment[]
}

export interface DiarizeTurn {
  startSec: number
  endSec: number
  label: string
}

export interface DiarizeResult {
  durationSec: number
  labels: string[]
  turns: DiarizeTurn[]
}

export interface DiarizeOptions {
  /** 정확히 알 때 최우선 — 있으면 min/max는 무시된다(analyst 스펙). */
  numSpeakers?: number
  /** 기본 1(analyst 확정값) — 파이프라인이 채워서 넘긴다. */
  minSpeakers?: number
  /** 기본 8(analyst 확정값). */
  maxSpeakers?: number
  /** 타임아웃 계산용 — 정규화된 전체 오디오 길이(초). */
  durationSec: number
}

const CHUNK_TIMEOUT_MS = 45 * 60 * 1000
const DIARIZE_MIN_TIMEOUT_MS = 90 * 60 * 1000

function readBaseUrl(): string {
  const url = process.env.WHISPER_SERVICE_URL?.trim()
  if (!url) throw new Error('WHISPER_SERVICE_URL environment variable is not set')
  return url.replace(/\/+$/, '')
}

async function postMultipart<T>(path: string, form: FormData, timeoutMs: number): Promise<T> {
  const base = readBaseUrl()
  const ctrl = new AbortController()
  const timer = setTimeout(() => ctrl.abort(), timeoutMs)

  try {
    const res = await fetch(`${base}${path}`, {
      method: 'POST',
      body: form,
      signal: ctrl.signal,
      cache: 'no-store',
    })

    if (!res.ok) {
      const body = await res.text().catch(() => '')
      throw new Error(`whisper-service ${path} HTTP ${res.status}: ${body.slice(0, 300)}`)
    }

    return (await res.json()) as T
  } finally {
    clearTimeout(timer)
  }
}

/** 청크(로컬 wav 파일 경로) 하나를 전사한다. `language` 미지정 시 서비스가 자동 감지한다. */
export async function transcribeChunk(filePath: string, language?: string): Promise<TranscribeChunkResult> {
  const buf = await readFile(filePath)
  const form = new FormData()
  form.append('file', new Blob([new Uint8Array(buf)]), 'chunk.wav')
  if (language) form.append('language', language)

  return postMultipart<TranscribeChunkResult>('/transcribe-chunk', form, CHUNK_TIMEOUT_MS)
}

/** 정규화된 전체 오디오 1회로 diarization을 호출한다(청크 단위 금지 — analyst 스펙). */
export async function diarize(filePath: string, opts: DiarizeOptions): Promise<DiarizeResult> {
  const buf = await readFile(filePath)
  const form = new FormData()
  form.append('file', new Blob([new Uint8Array(buf)]), 'full.wav')

  if (opts.numSpeakers != null) {
    form.append('num_speakers', String(opts.numSpeakers))
  } else {
    form.append('min_speakers', String(opts.minSpeakers ?? 1))
    form.append('max_speakers', String(opts.maxSpeakers ?? 8))
  }

  const timeoutMs = Math.max(DIARIZE_MIN_TIMEOUT_MS, opts.durationSec * 2 * 1000)
  return postMultipart<DiarizeResult>('/diarize', form, timeoutMs)
}
