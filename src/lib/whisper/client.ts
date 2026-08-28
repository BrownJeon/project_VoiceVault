/**
 * whisper-service HTTP 클라이언트 — VoiceVault 전체에서 whisper-service(127.0.0.1:8090,
 * `WHISPER_SERVICE_URL`)를 호출하는 유일한 경로(developer.md "외부 API는 반드시 전용
 * 클라이언트 모듈 경유" 계약). `pipeline.ts`만 이 모듈을 사용한다.
 *
 * 요청/응답 스키마는 task-002 analyst 진행기록 "공통 전제·API 표면"을 그대로 따른다.
 * 타임아웃도 analyst 확정값 그대로: 청크 전사 45분, `/diarize`는 max(90분, 오디오
 * 길이×2) — CPU에서 diarization이 파이프라인 병목이라 청크 타임아웃을 재사용하면 안 된다.
 *
 * ## 왜 전역 `fetch`가 아니라 `node:http`인가 (task-018)
 *
 * Node의 전역 `fetch`(undici)에는 `AbortSignal`과 **무관하게** 동작하는 `headersTimeout`
 * (기본 300초)이 있다. 응답 헤더는 whisper-service가 추론을 끝내야 나오므로, 한 호출이
 * 5분을 넘기면 `AbortController` 상한이 45/90분이든 상관없이 `UND_ERR_HEADERS_TIMEOUT`으로
 * 무조건 끊겼다(35분 녹음 전사 실패의 실제 원인). 이 값은 per-call로는 undici `Dispatcher`를
 * 주입해야만 바꿀 수 있는데, 이 프로젝트는 `undici`를 의존성으로 갖고 있지 않다
 * (`require.resolve`가 성공하는 건 프로젝트 밖 `~/node_modules`에 우연히 있기 때문이다).
 *
 * `node:http`에는 그런 암묵적 헤더/바디 타임아웃이 없다. 단 하나 주의할 게
 * `http.globalAgent`의 `timeout: 5000`(Node 19+ 기본값)인데, 이건 소켓 유휴 타임아웃이라
 * in-flight 요청을 죽이진 않고 `'timeout'` 이벤트만 쏜다("리스너가 없어서 안 죽는다"에
 * 기대는 건 위험하다). 그래서 아래 `timeout: 0` 전용 Agent를 쓴다 — 타이머 자체를 안 건다.
 * 결과적으로 이 모듈의 유일한 시간 상한은 호출부가 지정한 `AbortController` 예산이다.
 */
import { readFile } from 'node:fs/promises'
import { randomBytes } from 'node:crypto'
import { Agent as HttpAgent, request as httpRequest, type ClientRequest, type RequestOptions } from 'node:http'
import { Agent as HttpsAgent, request as httpsRequest } from 'node:https'
import { Readable } from 'node:stream'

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

export const CHUNK_TIMEOUT_MS = 45 * 60 * 1000
export const DIARIZE_MIN_TIMEOUT_MS = 90 * 60 * 1000

/** `/diarize` 상한 — max(90분, 오디오 길이×2). analyst 확정 규칙. */
export function resolveDiarizeTimeoutMs(durationSec: number): number {
  return Math.max(DIARIZE_MIN_TIMEOUT_MS, durationSec * 2 * 1000)
}

// `timeout: 0` = 소켓 유휴 타임아웃을 아예 안 건다(위 모듈 주석 참고). keepAlive도 끈다 —
// 호출 간격이 길고 요청 자체가 수십 분짜리라 커넥션 재사용 이득이 없다.
const httpAgent = new HttpAgent({ keepAlive: false, timeout: 0 })
const httpsAgent = new HttpsAgent({ keepAlive: false, timeout: 0 })

function readBaseUrl(): string {
  const url = process.env.WHISPER_SERVICE_URL?.trim()
  if (!url) throw new Error('WHISPER_SERVICE_URL environment variable is not set')
  return url.replace(/\/+$/, '')
}

interface MultipartFile {
  fieldName: string
  filename: string
  contentType: string
  data: Buffer
}

/**
 * multipart/form-data 본문을 직접 만든다(`FormData`+`fetch`를 못 쓰게 된 대가).
 *
 * 주입 안전성 — 자리에 따라 다르다(REV-018 M-1, python-multipart 0.0.20 실파싱으로 확인).
 * - **파트 헤더 자리**(필드 이름·`fieldName`·`filename`): 여기에 CRLF나 `"`가 들어가면 파서가
 *   가짜 파트 헤더를 진짜로 인식한다(`filename='a.wav"\r\nX-Injected: yes'` → `X-Injected`가
 *   헤더로 잡히고 파일 바이트가 본문으로 밀려남). 오늘은 전부 모듈 내 상수라 도달 불가지만
 *   `postMultipart`를 export 한 이상 그 불변식의 보증 주체가 호출자로 넘어갔다. 그래서
 *   **여기서 fail-closed로 거부한다** — 조용히 이스케이프하지 않고 던진다.
 * - **필드 *값* 자리**: 헤더가 아니라 빈 줄 뒤 본문에 놓이므로 CRLF가 있어도 헤더를 만들 수
 *   없고, 파트를 조기 종료시키려면 매 요청 새로 뽑는 128비트 난수 boundary를 맞혀야 한다
 *   (실파싱으로 확인됨 — 가짜 boundary는 본문에 그대로 남는다). 그래서 값은 가드하지 않는다.
 *
 * 메모리: `Buffer.concat`으로 합치지 않고 조각 배열로 돌려준 뒤 스트림으로 흘린다
 * (35분 녹음의 정규화 wav가 60MB대라 사본을 하나라도 줄인다).
 */
// 파트 헤더 라인에 들어가면 파서에게 구조로 읽히는 문자들. 제어문자 전체를 막는다
// (CR/LF뿐 아니라 NUL 등도 헤더 자리에는 올 이유가 없다).
const UNSAFE_HEADER_VALUE = /[\r\n"\x00-\x1f\x7f]/

function assertSafeHeaderValue(label: string, value: string): void {
  if (UNSAFE_HEADER_VALUE.test(value)) {
    throw new Error(`multipart ${label}에 CRLF·따옴표·제어문자를 쓸 수 없습니다: ${JSON.stringify(value.slice(0, 80))}`)
  }
}

function encodeMultipart(
  fields: Record<string, string>,
  file: MultipartFile,
): { boundary: string; parts: Buffer[]; contentLength: number } {
  assertSafeHeaderValue('fieldName', file.fieldName)
  assertSafeHeaderValue('filename', file.filename)
  assertSafeHeaderValue('contentType', file.contentType)
  for (const name of Object.keys(fields)) assertSafeHeaderValue('필드 이름', name)

  const boundary = `----VoiceVaultFormBoundary${randomBytes(16).toString('hex')}`
  const parts: Buffer[] = []

  for (const [name, value] of Object.entries(fields)) {
    parts.push(Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="${name}"\r\n\r\n${value}\r\n`, 'utf8'))
  }

  parts.push(
    Buffer.from(
      `--${boundary}\r\nContent-Disposition: form-data; name="${file.fieldName}"; filename="${file.filename}"\r\n` +
        `Content-Type: ${file.contentType}\r\n\r\n`,
      'utf8',
    ),
  )
  parts.push(file.data)
  parts.push(Buffer.from(`\r\n--${boundary}--\r\n`, 'utf8'))

  return { boundary, parts, contentLength: parts.reduce((sum, p) => sum + p.length, 0) }
}

function sendRequest(
  url: URL,
  options: RequestOptions,
  parts: Buffer[],
): Promise<{ statusCode: number; body: string }> {
  return new Promise((resolve, reject) => {
    let settled = false
    const fail = (e: Error) => {
      if (settled) return
      settled = true
      reject(e)
    }

    const onResponse = (res: import('node:http').IncomingMessage) => {
      const chunks: Buffer[] = []
      res.on('data', (c: Buffer) => chunks.push(c))
      res.on('error', fail)
      res.on('end', () => {
        if (settled) return
        settled = true
        resolve({ statusCode: res.statusCode ?? 0, body: Buffer.concat(chunks).toString('utf8') })
      })
    }

    let req: ClientRequest
    try {
      req = url.protocol === 'https:' ? httpsRequest(url, options, onResponse) : httpRequest(url, options, onResponse)
    } catch (e) {
      return fail(e as Error)
    }

    req.on('error', fail)

    const source = Readable.from(parts)
    source.on('error', fail)
    source.pipe(req)
  })
}

/**
 * whisper-service에 multipart POST 후 JSON을 파싱해 돌려준다. 이 모듈의 유일한 HTTP
 * 경로다. `timeoutMs`는 `AbortController` 기반 전체 상한(진짜 무한 대기 방지용 안전장치)
 * 이고, 이보다 먼저 끊는 다른 타임아웃은 존재하지 않아야 한다(모듈 주석 참고).
 *
 * 테스트가 짧은 상한으로 직접 호출할 수 있도록 export 한다.
 */
export async function postMultipart<T>(
  path: string,
  fields: Record<string, string>,
  file: MultipartFile,
  timeoutMs: number,
): Promise<T> {
  const url = new URL(`${readBaseUrl()}${path}`)
  const { boundary, parts, contentLength } = encodeMultipart(fields, file)

  const ctrl = new AbortController()
  const timer = setTimeout(() => ctrl.abort(), timeoutMs)

  try {
    let statusCode: number
    let body: string
    try {
      // 중단·네트워크 계열 오류는 맨몸으로 나가면 어느 엔드포인트가 얼마짜리 예산을
      // 넘겼는지 알 수 없다(REV-018 M-3). 이번 결함이 진단된 유일한 근거가
      // `UND_ERR_HEADERS_TIMEOUT`이라는 말해주는 에러였다는 점을 되풀이하지 않는다.
      ;({ statusCode, body } = await sendRequest(
        url,
        {
          method: 'POST',
          signal: ctrl.signal,
          agent: url.protocol === 'https:' ? httpsAgent : httpAgent,
          headers: {
            'content-type': `multipart/form-data; boundary=${boundary}`,
            'content-length': String(contentLength),
            accept: 'application/json',
          },
        },
        parts,
      ))
    } catch (e) {
      const detail = e instanceof Error ? (e.message ?? '') : String(e)
      if (ctrl.signal.aborted) {
        throw new Error(`whisper-service ${path} ${timeoutMs}ms 상한 초과로 중단: ${detail}`, { cause: e })
      }
      throw new Error(`whisper-service ${path} 요청 실패(상한 ${timeoutMs}ms): ${detail}`, { cause: e })
    }

    if (statusCode < 200 || statusCode >= 300) {
      throw new Error(`whisper-service ${path} HTTP ${statusCode}: ${body.slice(0, 300)}`)
    }

    try {
      return JSON.parse(body) as T
    } catch {
      throw new Error(`whisper-service ${path} 응답 JSON 파싱 실패: ${body.slice(0, 300)}`)
    }
  } finally {
    clearTimeout(timer)
  }
}

/** 청크(로컬 wav 파일 경로) 하나를 전사한다. `language` 미지정 시 서비스가 자동 감지한다. */
export async function transcribeChunk(filePath: string, language?: string): Promise<TranscribeChunkResult> {
  const data = await readFile(filePath)
  const fields: Record<string, string> = {}
  if (language) fields.language = language

  return postMultipart<TranscribeChunkResult>(
    '/transcribe-chunk',
    fields,
    { fieldName: 'file', filename: 'chunk.wav', contentType: 'audio/wav', data },
    CHUNK_TIMEOUT_MS,
  )
}

/** 정규화된 전체 오디오 1회로 diarization을 호출한다(청크 단위 금지 — analyst 스펙). */
export async function diarize(filePath: string, opts: DiarizeOptions): Promise<DiarizeResult> {
  const data = await readFile(filePath)
  const fields: Record<string, string> = {}

  if (opts.numSpeakers != null) {
    fields.num_speakers = String(opts.numSpeakers)
  } else {
    fields.min_speakers = String(opts.minSpeakers ?? 1)
    fields.max_speakers = String(opts.maxSpeakers ?? 8)
  }

  return postMultipart<DiarizeResult>(
    '/diarize',
    fields,
    { fieldName: 'file', filename: 'full.wav', contentType: 'audio/wav', data },
    resolveDiarizeTimeoutMs(opts.durationSec),
  )
}
