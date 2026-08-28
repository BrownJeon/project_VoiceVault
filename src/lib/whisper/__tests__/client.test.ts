/**
 * task-018 회귀 테스트 — whisper-service 호출이 5분(undici `headersTimeout` 기본 300초)에
 * 끊기던 결함을 막는다.
 *
 * ## 이 테스트가 막는 결함
 *
 * 원 결함은 "전역 `fetch`(undici)로 호출하면 `AbortSignal` 상한과 무관하게 응답 헤더가
 * 300초 안에 안 오면 `UND_ERR_HEADERS_TIMEOUT`으로 끊긴다"는 것이다. 실제로 5분을
 * 기다려 증명할 수는 없으므로 아래 두 가지를 대신 단언한다.
 *
 * 1. **전역 `fetch`가 단 한 번도 호출되지 않는다** — 이 스위트는 `globalThis.fetch`를
 *    "호출되면 즉시 던지는" 스텁으로 통째로 갈아끼운 채 돌아간다. 따라서 구현이
 *    `fetch`로 되돌아가는 순간 아래 모든 동작 테스트가 실패한다. `headersTimeout`은
 *    per-call로 끌 방법이 없으므로(undici `Dispatcher` 주입 필요), "fetch를 안 쓴다"가
 *    곧 "300초 벽이 없다"와 동치다.
 * 2. **응답 헤더가 늦게 와도 기다린다** — 서버가 헤더를 늦게 보내는 실제 HTTP 서버를
 *    띄워 왕복이 정상 완료되는지 본다(지연은 테스트 시간 예산상 수백 ms).
 *
 * 그리고 R1의 "기존 `AbortController` 상한은 유지" 요구를 위해, 짧은 상한을 준
 * `postMultipart`가 실제로 중단되는지와 상한 상수값 자체를 함께 단언한다.
 */
import http from 'node:http'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import {
  transcribeChunk,
  diarize,
  postMultipart,
  resolveDiarizeTimeoutMs,
  CHUNK_TIMEOUT_MS,
  DIARIZE_MIN_TIMEOUT_MS,
} from '@/lib/whisper/client'

/** `http.request`의 우리가 쓰는 오버로드 한 갈래 — spy 타이핑에만 쓴다. */
type HttpRequestArgs = [url: URL, options: http.RequestOptions, callback?: (res: http.IncomingMessage) => void]

interface CapturedRequest {
  method: string
  url: string
  contentType: string
  contentLength: string
  raw: Buffer
}

interface TestServer {
  origin: string
  captured: CapturedRequest[]
  close: () => Promise<void>
}

// 테스트가 타임아웃으로 중단돼도 서버가 남지 않도록 등록해두고 afterEach에서 일괄 정리한다
// (남으면 jest가 종료되지 않아 실패 원인이 가려진다).
const openServers: TestServer[] = []

/** 요청 본문을 전부 모은 뒤 `delayMs` 지나 응답하는 로컬 HTTP 서버. */
async function startServer(opts: {
  delayMs?: number
  statusCode?: number
  body?: string
}): Promise<TestServer> {
  const captured: CapturedRequest[] = []
  const timers = new Set<NodeJS.Timeout>()

  const server = http.createServer((req, res) => {
    const chunks: Buffer[] = []
    req.on('data', (c: Buffer) => chunks.push(c))
    req.on('end', () => {
      captured.push({
        method: req.method ?? '',
        url: req.url ?? '',
        contentType: String(req.headers['content-type'] ?? ''),
        contentLength: String(req.headers['content-length'] ?? ''),
        raw: Buffer.concat(chunks),
      })
      const timer = setTimeout(() => {
        timers.delete(timer)
        // 클라이언트가 먼저 중단(abort)한 경우 소켓이 이미 죽어 있다.
        if (res.destroyed || res.writableEnded) return
        res.writeHead(opts.statusCode ?? 200, { 'content-type': 'application/json' })
        res.end(opts.body ?? '{}')
      }, opts.delayMs ?? 0)
      timers.add(timer)
    })
  })

  // 서버 쪽 타임아웃이 테스트 결과에 끼어들지 않게 전부 해제한다.
  server.setTimeout(0)
  server.headersTimeout = 0
  server.requestTimeout = 0

  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  const addr = server.address()
  if (addr === null || typeof addr === 'string') throw new Error('테스트 서버 주소 획득 실패')

  const handle: TestServer = {
    origin: `http://127.0.0.1:${addr.port}`,
    captured,
    close: async () => {
      for (const t of timers) clearTimeout(t)
      timers.clear()
      server.closeAllConnections()
      await new Promise<void>((resolve) => server.close(() => resolve()))
    },
  }
  openServers.push(handle)
  return handle
}

/** latin1은 바이트를 1:1로 보존하므로 바이너리 본문 검색에 안전하다. */
function asBytes(buf: Buffer): string {
  return buf.toString('latin1')
}

function extractFilePart(raw: Buffer, contentType: string): Buffer {
  const boundary = /boundary=(\S+)/.exec(contentType)?.[1]
  if (!boundary) throw new Error(`boundary 없음: ${contentType}`)
  const head = Buffer.from('Content-Type: audio/wav\r\n\r\n')
  const start = raw.indexOf(head)
  if (start < 0) throw new Error('파일 파트 헤더를 찾지 못했습니다')
  const end = raw.indexOf(Buffer.from(`\r\n--${boundary}--\r\n`), start)
  if (end < 0) throw new Error('종료 boundary를 찾지 못했습니다')
  return raw.subarray(start + head.length, end)
}

// wav처럼 CR/LF·널바이트가 섞인 바이너리를 그대로 실어보내는지 보기 위한 픽스처.
const FILE_BYTES = Buffer.from([0x52, 0x49, 0x46, 0x46, 0x00, 0x0d, 0x0a, 0x2d, 0x2d, 0xff, 0xfe, 0x00])

let tmpDir = ''
let wavPath = ''
let envBackup: string | undefined
let fetchSpy: jest.SpyInstance

beforeAll(async () => {
  // 라이브 데이터 루트는 절대 건드리지 않는다 — 픽스처는 os.tmpdir() 아래에만 만든다.
  tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'vv-client-test-'))
  wavPath = path.join(tmpDir, 'fixture.wav')
  await fs.writeFile(wavPath, FILE_BYTES)
  envBackup = process.env.WHISPER_SERVICE_URL
})

afterAll(async () => {
  if (envBackup === undefined) delete process.env.WHISPER_SERVICE_URL
  else process.env.WHISPER_SERVICE_URL = envBackup
  if (tmpDir) await fs.rm(tmpDir, { recursive: true, force: true })
})

beforeEach(() => {
  // task-018 핵심 가드: 전역 fetch(undici)로 되돌아가면 이 스텁이 즉시 던져서
  // 아래 모든 동작 테스트가 실패한다. mock 구현 없는 spy는 원본을 호출하므로 금지.
  fetchSpy = jest.spyOn(globalThis, 'fetch').mockImplementation(() => {
    throw new Error('whisper 클라이언트가 전역 fetch(undici)를 호출했습니다 — headersTimeout 300초 벽 재발')
  })
})

afterEach(async () => {
  fetchSpy.mockRestore()
  // http.request spy 등 개별 테스트가 건 mock도 여기서 전부 되돌린다.
  jest.restoreAllMocks()
  for (const server of openServers.splice(0)) await server.close()
})

describe('task-018 — 전역 fetch(undici) 경로를 쓰지 않는다', () => {
  test('응답 헤더가 늦게 와도 기다렸다가 정상 파싱한다 (fetch 미사용)', async () => {
    const server = await startServer({
      delayMs: 400,
      body: JSON.stringify({ language: 'ko', languageProbability: 0.98, durationSec: 12.5, segments: [] }),
    })
    process.env.WHISPER_SERVICE_URL = server.origin

    const result = await transcribeChunk(wavPath)
    expect(result.language).toBe('ko')
    expect(result.durationSec).toBe(12.5)
    expect(fetchSpy).not.toHaveBeenCalled()
  })

  test('base URL 뒤 슬래시가 있어도 경로가 어긋나지 않는다', async () => {
    const server = await startServer({ body: '{"language":"ko","languageProbability":1,"durationSec":1,"segments":[]}' })
    process.env.WHISPER_SERVICE_URL = `${server.origin}///`

    await transcribeChunk(wavPath)
    expect(server.captured[0].url).toBe('/transcribe-chunk')
  })
})

describe('multipart 본문 — whisper-service(FastAPI) 계약', () => {
  test('transcribeChunk: 파일 바이트를 손상 없이 싣고 language는 있을 때만 붙인다', async () => {
    const server = await startServer({ body: '{"language":"ko","languageProbability":1,"durationSec":1,"segments":[]}' })
    process.env.WHISPER_SERVICE_URL = server.origin

    await transcribeChunk(wavPath)
    await transcribeChunk(wavPath, 'ko')

    const [noLang, withLang] = server.captured
    expect(noLang.method).toBe('POST')
    expect(noLang.contentType).toMatch(/^multipart\/form-data; boundary=----VoiceVaultFormBoundary[0-9a-f]{32}$/)
    // content-length가 실제 본문과 어긋나면 이 왕복 자체가 성립하지 않는다.
    expect(Number(noLang.contentLength)).toBe(noLang.raw.length)

    expect(asBytes(noLang.raw)).toContain('name="file"; filename="chunk.wav"')
    expect(asBytes(noLang.raw)).not.toContain('name="language"')
    expect(extractFilePart(noLang.raw, noLang.contentType).equals(FILE_BYTES)).toBe(true)

    expect(asBytes(withLang.raw)).toContain('name="language"\r\n\r\nko\r\n')
    // boundary는 요청마다 새로 뽑는다(본문과의 우연한 충돌 방지).
    expect(withLang.contentType).not.toBe(noLang.contentType)
  })

  test('diarize: numSpeakers가 있으면 num_speakers만, 없으면 min/max 기본값(1/8)', async () => {
    const server = await startServer({ body: '{"durationSec":1,"labels":[],"turns":[]}' })
    process.env.WHISPER_SERVICE_URL = server.origin

    await diarize(wavPath, { numSpeakers: 3, durationSec: 100 })
    await diarize(wavPath, { durationSec: 100 })

    const [exact, ranged] = server.captured
    expect(asBytes(exact.raw)).toContain('name="num_speakers"\r\n\r\n3\r\n')
    expect(asBytes(exact.raw)).not.toContain('name="min_speakers"')

    expect(asBytes(ranged.raw)).toContain('name="min_speakers"\r\n\r\n1\r\n')
    expect(asBytes(ranged.raw)).toContain('name="max_speakers"\r\n\r\n8\r\n')
    expect(asBytes(ranged.raw)).toContain('name="file"; filename="full.wav"')
  })
})

describe('오류 처리', () => {
  test('2xx가 아니면 상태코드와 본문 일부를 담아 던진다', async () => {
    const server = await startServer({ statusCode: 503, body: 'diarization model not loaded' })
    process.env.WHISPER_SERVICE_URL = server.origin

    await expect(diarize(wavPath, { durationSec: 10 })).rejects.toThrow(
      /whisper-service \/diarize HTTP 503: diarization model not loaded/,
    )
  })

  test('JSON이 아니면 파싱 실패를 명시적으로 알린다', async () => {
    const server = await startServer({ statusCode: 200, body: '<html>proxy error</html>' })
    process.env.WHISPER_SERVICE_URL = server.origin

    await expect(transcribeChunk(wavPath)).rejects.toThrow(/응답 JSON 파싱 실패/)
  })

  test('WHISPER_SERVICE_URL이 없으면 호출 전에 던진다', async () => {
    delete process.env.WHISPER_SERVICE_URL
    await expect(transcribeChunk(wavPath)).rejects.toThrow(/WHISPER_SERVICE_URL/)
  })
})

describe('AbortController 상한 — 무한 대기 방지 안전장치는 그대로', () => {
  test('상한을 넘기면 중단된다(짧은 상한으로 축소 재현)', async () => {
    const server = await startServer({ delayMs: 3000, body: '{}' })
    process.env.WHISPER_SERVICE_URL = server.origin

    const started = Date.now()
    // 메시지에 엔드포인트와 적용된 예산이 드러나야 한다(REV-018 M-3) — 맨몸 AbortError는
    // 어느 호출이 몇 분짜리 상한을 넘겼는지 알려주지 않는다.
    await expect(
      postMultipart('/diarize', {}, { fieldName: 'file', filename: 'x.wav', contentType: 'audio/wav', data: FILE_BYTES }, 250),
    ).rejects.toThrow(/whisper-service \/diarize 250ms 상한 초과로 중단/)
    expect(Date.now() - started).toBeLessThan(2500)
  })

  test('상한 상수는 analyst 확정값(청크 45분 / diarize max(90분, 길이×2))', () => {
    expect(CHUNK_TIMEOUT_MS).toBe(45 * 60 * 1000)
    expect(DIARIZE_MIN_TIMEOUT_MS).toBe(90 * 60 * 1000)
    expect(resolveDiarizeTimeoutMs(60)).toBe(90 * 60 * 1000)
    // 90분보다 긴 경우: 오디오 3600초 → 7200초(=120분)
    expect(resolveDiarizeTimeoutMs(3600)).toBe(7200 * 1000)
  })
})

describe('REV-018 M-1 — 파트 헤더 자리는 fail-closed로 거부한다', () => {
  const file = { fieldName: 'file', filename: 'chunk.wav', contentType: 'audio/wav', data: FILE_BYTES }

  // python-multipart 0.0.20 실파싱 기준: 이 문자들이 헤더 라인에 들어가면 파서가
  // 가짜 파트 헤더를 진짜로 인식한다(REV-018 M-1 evidence).
  test.each([
    ['filename에 CRLF', { ...file, filename: 'a.wav"\r\nX-Injected: yes' }, /multipart filename에/],
    ['filename에 따옴표', { ...file, filename: 'a".wav' }, /multipart filename에/],
    ['fieldName에 CRLF', { ...file, fieldName: 'file"\r\nX-Bad: 1' }, /multipart fieldName에/],
    ['contentType에 CRLF', { ...file, contentType: 'audio/wav\r\nX-Bad: 1' }, /multipart contentType에/],
    ['filename에 제어문자(NUL)', { ...file, filename: 'a\u0000.wav' }, /multipart filename에/],
  ])('%s → 전송하지 않고 던진다', async (_label, badFile, pattern) => {
    process.env.WHISPER_SERVICE_URL = 'http://127.0.0.1:1'
    await expect(postMultipart('/diarize', {}, badFile, 5000)).rejects.toThrow(pattern)
  })

  test('필드 이름에 CRLF → 서버에 아무것도 보내지 않고 던진다', async () => {
    const server = await startServer({ body: '{}' })
    process.env.WHISPER_SERVICE_URL = server.origin

    await expect(postMultipart('/diarize', { 'x"\r\nX-Bad: 1': 'v' }, file, 5000)).rejects.toThrow(/multipart 필드 이름에/)
    // fail-closed: 요청 자체가 나가지 않아야 한다(인코딩 단계에서 막힌다).
    expect(server.captured).toHaveLength(0)
  })

  test('반대로 필드 *값*의 CRLF·가짜 boundary는 막지 않는다(본문 자리라 구조를 못 바꾼다)', async () => {
    const server = await startServer({ body: '{"durationSec":1,"labels":[],"turns":[]}' })
    process.env.WHISPER_SERVICE_URL = server.origin

    const evil = 'ko\r\n--BOGUS\r\nContent-Disposition: form-data; name="x"\r\n\r\n1'
    await postMultipart('/diarize', { language: evil }, file, 5000)

    const raw = server.captured[0].raw
    // 값은 본문에 그대로 실려 나가고, 파트 경계는 난수 boundary만이 만든다.
    expect(asBytes(raw)).toContain(evil)
    expect(Number(server.captured[0].contentLength)).toBe(raw.length)
  })
})

describe('REV-018 M-2 — 전용 Agent(timeout:0)가 실제로 쓰이는지', () => {
  test('요청 옵션의 agent가 globalAgent가 아니고 keepAlive:false·timeout:0이다', async () => {
    const server = await startServer({ body: '{"language":"ko","languageProbability":1,"durationSec":1,"segments":[]}' })
    process.env.WHISPER_SERVICE_URL = server.origin

    // 원본으로 위임하는 명시적 mock 구현 — 구현 없는 spy 금지 제약을 지키면서
    // 실제 왕복은 그대로 일어나게 한다(대상은 이 테스트가 띄운 로컬 서버뿐).
    const realRequest = http.request as (...args: HttpRequestArgs) => http.ClientRequest
    const requestSpy = jest.spyOn(http, 'request') as unknown as jest.SpyInstance<http.ClientRequest, HttpRequestArgs>
    requestSpy.mockImplementation((...args: HttpRequestArgs) => realRequest(...args))

    await transcribeChunk(wavPath)

    expect(requestSpy).toHaveBeenCalledTimes(1)
    // @types/node의 Agent에는 options가 선언돼 있지 않지만 런타임에는 존재한다.
    const agent = requestSpy.mock.calls[0][1].agent as http.Agent & { options: http.AgentOptions }
    // globalAgent는 이 환경에서 timeout:5000이 걸려 있어 in-flight 요청에
    // 'timeout' 이벤트를 쏜다 — 전용 Agent로 그 타이머 자체를 안 걸어야 한다.
    expect(agent).toBeDefined()
    expect(agent).not.toBe(http.globalAgent)
    expect(agent.options.timeout).toBe(0)
    expect(agent.options.keepAlive).toBe(false)
  })
})

describe('REV-018 M-3 — 네트워크 오류에도 엔드포인트가 드러난다', () => {
  test('연결 실패 메시지에 엔드포인트와 상한이 붙는다', async () => {
    // 포트 1은 리스닝하지 않는다 → 즉시 ECONNREFUSED. 실제 서버를 띄우지 않는다.
    process.env.WHISPER_SERVICE_URL = 'http://127.0.0.1:1'
    await expect(
      postMultipart(
        '/transcribe-chunk',
        {},
        { fieldName: 'file', filename: 'x.wav', contentType: 'audio/wav', data: FILE_BYTES },
        5000,
      ),
    ).rejects.toThrow(/whisper-service \/transcribe-chunk 요청 실패\(상한 5000ms\)/)
  })
})
