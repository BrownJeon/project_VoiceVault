/**
 * KnowledgeSource 파일 업로드 텍스트 추출 — task-006 analyst 산출물3 그대로 구현.
 * 원본 파일은 서버에 저장하지 않는다(텍스트만 추출 후 폐기) — 호출측(`route.ts`)이
 * 반환된 `text`만 DB에 저장하고 업로드 Buffer는 참조를 버린다.
 *
 * 허용 확장자: .txt/.md(동일 처리)/.pdf. 업로드 10MB, 저장 텍스트 500,000자 상한
 * (MediumText 16MB 대비 안전 여유) — 초과분은 절단하고 `truncated:true`로 알린다.
 */
import iconv from 'iconv-lite'
import { getDocumentProxy, extractText } from 'unpdf'

export const MAX_UPLOAD_BYTES = 10 * 1024 * 1024
export const MAX_CONTENT_CHARS = 500_000
const MAX_PDF_PAGES = 300
/** 스캔(이미지) PDF 등 텍스트가 사실상 없는 문서를 걸러내는 하한 — analyst 산출물3. */
const MIN_PDF_TEXT_CHARS = 20

export class FileParseError extends Error {
  status: number
  constructor(message: string, status = 422) {
    super(message)
    this.status = status
  }
}

export type SupportedFileKind = 'txt' | 'md' | 'pdf'

export function detectFileKind(filename: string): SupportedFileKind | null {
  const m = /\.[^./\\]+$/.exec(filename.toLowerCase())
  const ext = m ? m[0] : ''
  if (ext === '.txt') return 'txt'
  if (ext === '.md') return 'md'
  if (ext === '.pdf') return 'pdf'
  return null
}

// ── txt/md 디코딩 (analyst 산출물3 "결정적 규칙" 그대로) ───────────────────────

/**
 * BOM 분기 → BOM 없으면 UTF-8(fatal) 시도 → 실패 시 CP949(EUC-KR) 폴백(iconv-lite).
 * WHATWG `TextDecoder`는 utf-8/utf-16le/utf-16be는 ICU 없이도 네이티브로 지원되므로
 * Node의 small-icu 빌드에서도 안전하다.
 */
export function decodeTextBuffer(buf: Buffer): string {
  if (buf.length >= 3 && buf[0] === 0xef && buf[1] === 0xbb && buf[2] === 0xbf) {
    return new TextDecoder('utf-8').decode(buf.subarray(3))
  }
  if (buf.length >= 2 && buf[0] === 0xff && buf[1] === 0xfe) {
    return new TextDecoder('utf-16le').decode(buf.subarray(2))
  }
  if (buf.length >= 2 && buf[0] === 0xfe && buf[1] === 0xff) {
    return new TextDecoder('utf-16be').decode(buf.subarray(2))
  }

  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(buf)
  } catch {
    return iconv.decode(buf, 'cp949')
  }
}

function parseTextLike(buf: Buffer): string {
  return decodeTextBuffer(buf).replace(/\r\n/g, '\n').trim()
}

// ── pdf 추출 (analyst 산출물3, unpdf 채택) ────────────────────────────────────

async function parsePdf(buf: Buffer): Promise<string> {
  // 매직바이트 검증(확장자 위조 방어) — PDF는 항상 `%PDF-`로 시작한다.
  if (buf.subarray(0, 5).toString('latin1') !== '%PDF-') {
    throw new FileParseError('PDF 파일 형식이 아닙니다', 422)
  }

  let pdf: Awaited<ReturnType<typeof getDocumentProxy>>
  try {
    pdf = await getDocumentProxy(new Uint8Array(buf))
  } catch {
    throw new FileParseError('PDF를 열 수 없습니다 — 손상되었거나 암호화된 파일일 수 있습니다', 422)
  }

  if (pdf.numPages > MAX_PDF_PAGES) {
    throw new FileParseError(`PDF 페이지 수가 너무 많습니다(최대 ${MAX_PDF_PAGES}페이지)`, 422)
  }

  let pages: string[]
  try {
    const result = await extractText(pdf, { mergePages: false })
    pages = result.text
  } catch {
    throw new FileParseError('PDF 텍스트 추출에 실패했습니다', 422)
  }

  let text = pages.join('\n\n')
  text = text.replace(/\r\n/g, '\n')
  text = text.replace(/\n{3,}/g, '\n\n')
  text = text.trim()

  if (text.length < MIN_PDF_TEXT_CHARS) {
    throw new FileParseError('텍스트를 추출하지 못했습니다 — 스캔(이미지) PDF일 수 있습니다', 422)
  }

  return text
}

// ── 공개 API ─────────────────────────────────────────────────────────────────

export interface ParsedFile {
  text: string
  truncated: boolean
}

/** `filename`으로 종류를 판별하고 `buf`에서 텍스트를 추출한다. 확장자 미지원/크기 초과는
 *  400, PDF 파싱 관련 실패는 422로 던진다(호출측이 `FileParseError.status`를 그대로 응답에 사용). */
export async function parseUploadedFile(filename: string, buf: Buffer): Promise<ParsedFile> {
  const kind = detectFileKind(filename)
  if (!kind) {
    throw new FileParseError('지원하지 않는 파일 형식입니다(.txt, .md, .pdf만 가능합니다)', 400)
  }
  if (buf.length > MAX_UPLOAD_BYTES) {
    throw new FileParseError('파일 크기가 10MB를 초과합니다', 400)
  }
  if (buf.length === 0) {
    throw new FileParseError('빈 파일입니다', 400)
  }

  const text = kind === 'pdf' ? await parsePdf(buf) : parseTextLike(buf)

  let truncated = false
  let finalText = text
  if (finalText.length > MAX_CONTENT_CHARS) {
    finalText = finalText.slice(0, MAX_CONTENT_CHARS)
    truncated = true
  }

  return { text: finalText, truncated }
}

/** originRef용 파일명 정제 — 경로 구성요소 제거 + 255자 상한(스키마에 저장 경로 없음,
 *  개인정보 노출면 축소 — analyst 산출물3). */
export function sanitizeOriginRefFilename(filename: string): string {
  const base = filename.replace(/^.*[/\\]/, '').trim()
  const safe = base.length > 0 ? base : 'file'
  return safe.length > 255 ? safe.slice(0, 255) : safe
}
