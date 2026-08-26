/**
 * `ShareLink.token` 생성 — developer.md 금기 "예측 가능한 방식 생성 금지" 검증.
 * 완전한 "예측 불가능성"은 단위테스트로 증명할 수 없지만, 최소한 다음은 보장돼야 한다:
 *  1. 24바이트(base64url 32자) 엔트로피를 그대로 쓴다(잘리거나 축약되지 않음)
 *  2. 연속 호출 결과가 서로 다르다(고정값·카운터 기반이 아님)
 *  3. URL 경로에 그대로 들어가도 안전한 문자만 쓴다(base64url — `+`/`/` 없음)
 */
import { generateShareToken } from '../token'

describe('generateShareToken', () => {
  test('base64url 32자(24바이트) 길이다', () => {
    expect(generateShareToken()).toHaveLength(32)
  })

  test('URL-safe 문자만 포함한다(+, /, = 없음)', () => {
    const token = generateShareToken()
    expect(token).toMatch(/^[A-Za-z0-9_-]+$/)
  })

  test('호출마다 다른 값을 반환한다(순번 등 예측 가능한 방식이 아님)', () => {
    const tokens = new Set(Array.from({ length: 200 }, () => generateShareToken()))
    expect(tokens.size).toBe(200)
  })

  test('연속 호출 결과가 공통 접두사를 갖지 않는다(카운터 기반이면 접두사가 겹치기 쉽다)', () => {
    const a = generateShareToken()
    const b = generateShareToken()
    let commonPrefix = 0
    while (commonPrefix < a.length && a[commonPrefix] === b[commonPrefix]) commonPrefix++
    expect(commonPrefix).toBeLessThan(4)
  })
})
