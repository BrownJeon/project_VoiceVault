/**
 * pdf 방어 분기(페이지 수 초과/손상·암호화/스캔본 추정) 전용 테스트 — 실제 300페이지
 * PDF·암호화 PDF를 만드는 대신 `unpdf`를 mock해 `fileParse.ts`의 제어 흐름만
 * 검증한다(analyst 산출물3 가드 규칙 그대로).
 */
jest.mock('unpdf', () => ({
  getDocumentProxy: jest.fn(),
  extractText: jest.fn(),
}))

import { getDocumentProxy, extractText } from 'unpdf'
import { parseUploadedFile } from '../fileParse'

const mockedGetDocumentProxy = getDocumentProxy as jest.Mock
const mockedExtractText = extractText as jest.Mock

// parsePdf 내부의 매직바이트 검사(`%PDF-`)를 통과해야 mock된 getDocumentProxy까지 도달한다.
const PDF_MAGIC_BUF = Buffer.from('%PDF-1.4\n%%EOF')

beforeEach(() => {
  mockedGetDocumentProxy.mockReset()
  mockedExtractText.mockReset()
})

test('총 페이지 수가 300을 초과하면 텍스트 추출을 시도하지 않고 422', async () => {
  mockedGetDocumentProxy.mockResolvedValue({ numPages: 301 })

  await expect(parseUploadedFile('big.pdf', PDF_MAGIC_BUF)).rejects.toMatchObject({ status: 422 })
  expect(mockedExtractText).not.toHaveBeenCalled()
})

test('getDocumentProxy가 실패하면(손상·암호화 PDF) 422', async () => {
  mockedGetDocumentProxy.mockRejectedValue(new Error('bad pdf'))

  await expect(parseUploadedFile('broken.pdf', PDF_MAGIC_BUF)).rejects.toMatchObject({ status: 422 })
})

test('추출된 텍스트가 20자 미만이면(스캔 PDF 추정) 422', async () => {
  mockedGetDocumentProxy.mockResolvedValue({ numPages: 1 })
  mockedExtractText.mockResolvedValue({ totalPages: 1, text: ['ab'] })

  await expect(parseUploadedFile('scan.pdf', PDF_MAGIC_BUF)).rejects.toMatchObject({ status: 422 })
})

test('extractText 자체가 실패해도 422(500 아님)', async () => {
  mockedGetDocumentProxy.mockResolvedValue({ numPages: 1 })
  mockedExtractText.mockRejectedValue(new Error('extract failed'))

  await expect(parseUploadedFile('weird.pdf', PDF_MAGIC_BUF)).rejects.toMatchObject({ status: 422 })
})

test('여러 페이지 텍스트를 \\n\\n으로 join하고 연속 개행 3개 이상은 2개로 축약한다', async () => {
  mockedGetDocumentProxy.mockResolvedValue({ numPages: 2 })
  mockedExtractText.mockResolvedValue({
    totalPages: 2,
    text: ['첫 페이지 내용입니다.\n\n\n\n', '둘째 페이지 내용입니다.'],
  })

  const { text, truncated } = await parseUploadedFile('multi.pdf', PDF_MAGIC_BUF)
  expect(text).toBe('첫 페이지 내용입니다.\n\n둘째 페이지 내용입니다.')
  expect(truncated).toBe(false)
})
