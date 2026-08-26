/**
 * 메일 헤더 인젝션 방어 — `StockInvest/src/lib/mail/__tests__/header-safe.test.ts`(T-010)와
 * 동일 함수를 그대로 이식했으므로 테스트도 동일 케이스를 이식한다(task-009 완료 기준
 * "이메일 헤더 인젝션 방지가 실제로 걸려 있는지").
 *
 * 회귀 방어 포인트:
 *  1. CRLF가 헤더 텍스트에 남으면 `Bcc:`를 새로 만들어 임의 수신자를 추가할 수 있다
 *  2. 주소 검사가 느슨하면 `a@b.com, evil@x.com` 같은 값이 수신자 목록으로 해석된다
 *  3. HTML 이스케이프가 빠지면 메일 본문에 요청자(혹은 AI 포맷팅 결과)가 마크업을 주입할 수 있다
 */
import { escapeHtml, isSafeHeaderAddress, sanitizeHeaderText } from '../header-safe'

describe('sanitizeHeaderText — 헤더 인젝션 차단', () => {
  test('CRLF를 제거한다 (치환이 아니라 삭제)', () => {
    const out = sanitizeHeaderText('공유합니다\r\nBcc: attacker@evil.com', 100)
    expect(out).not.toMatch(/[\r\n]/)
    expect(out).toBe('공유합니다Bcc: attacker@evil.com')
  })

  test('LF 단독·CR 단독도 제거한다', () => {
    expect(sanitizeHeaderText('a\nb', 100)).toBe('ab')
    expect(sanitizeHeaderText('a\rb', 100)).toBe('ab')
  })

  test('NUL·기타 제어문자를 제거한다', () => {
    expect(sanitizeHeaderText(`a${String.fromCharCode(0)}b${String.fromCharCode(1)}c${String.fromCharCode(127)}d`, 100)).toBe('abcd')
  })

  test('TAB은 공백으로 접혀 헤더에 남지 않는다', () => {
    const out = sanitizeHeaderText('a\tb', 100)
    expect(out).not.toMatch(/\t/)
    expect(out).toBe('ab')
  })

  test('유니코드 줄바꿈(U+2028/U+2029)도 제거한다', () => {
    expect(sanitizeHeaderText(`a${String.fromCharCode(0x2028)}b${String.fromCharCode(0x2029)}c`, 100)).toBe('abc')
  })

  test('연속 공백을 하나로 접고 양끝을 다듬는다', () => {
    expect(sanitizeHeaderText('  녹음   공유  ', 100)).toBe('녹음 공유')
  })

  test('maxLen으로 자른다', () => {
    expect(sanitizeHeaderText('가'.repeat(100), 10)).toHaveLength(10)
  })

  test('문자열이 아니면 빈 문자열', () => {
    expect(sanitizeHeaderText(null, 10)).toBe('')
    expect(sanitizeHeaderText(undefined, 10)).toBe('')
    expect(sanitizeHeaderText(42, 10)).toBe('')
  })

  test('제어문자만으로 이뤄진 입력은 빈 문자열이 된다 (호출부가 대체 문구를 넣는다)', () => {
    expect(sanitizeHeaderText('\r\n\t ', 100)).toBe('')
  })
})

describe('isSafeHeaderAddress — 수신자·발신자 주소 (VoiceVault는 수신자가 사용자 입력이라 더 중요하다)', () => {
  test('정상 주소는 통과', () => {
    expect(isSafeHeaderAddress('friend@example.com')).toBe(true)
    expect(isSafeHeaderAddress('  friend@example.com  ')).toBe(true)
    expect(isSafeHeaderAddress('a.b+tag@sub.example.co.kr')).toBe(true)
  })

  test('CRLF가 섞인 주소는 거부 — 헤더 인젝션 시도(중간에 있어 trim()으로도 제거되지 않는 경우)', () => {
    expect(isSafeHeaderAddress('friend@example.com\r\nBcc: evil@x.com')).toBe(false)
    expect(isSafeHeaderAddress('friend@example.com\nX: y')).toBe(false)
  })

  test('순수 앞뒤 공백만 있는 입력은 trim() 후 안전하면 통과한다(내부에 남는 것과 다름)', () => {
    // trim()이 선행되므로 "끝에만" 공백이 있는 입력은 위험하지 않다(트림된 값에는
    // 개행이 남지 않는다) — 뒤에 실제로 무언가(Bcc: 등)를 이어붙인 케이스만 위 테스트처럼
    // 여전히 거부된다.
    expect(isSafeHeaderAddress('friend@example.com ')).toBe(true)
  })

  test('주소 목록 구분자(쉼표·세미콜론)를 거부 — 수신자가 몰래 늘어나면 안 된다', () => {
    expect(isSafeHeaderAddress('a@b.com, evil@x.com')).toBe(false)
    expect(isSafeHeaderAddress('a@b.com;evil@x.com')).toBe(false)
  })

  test('꺾쇠·따옴표·괄호·공백을 거부', () => {
    expect(isSafeHeaderAddress('Name <a@b.com>')).toBe(false)
    expect(isSafeHeaderAddress('"a"@b.com')).toBe(false)
    expect(isSafeHeaderAddress('a@b.com (comment)')).toBe(false)
    expect(isSafeHeaderAddress('a b@c.com')).toBe(false)
  })

  test('형식이 아닌 값을 거부', () => {
    expect(isSafeHeaderAddress('')).toBe(false)
    expect(isSafeHeaderAddress('   ')).toBe(false)
    expect(isSafeHeaderAddress('nodomain')).toBe(false)
    expect(isSafeHeaderAddress('a@b')).toBe(false)
    expect(isSafeHeaderAddress('a@@b.com')).toBe(false)
    expect(isSafeHeaderAddress(null)).toBe(false)
    expect(isSafeHeaderAddress(123)).toBe(false)
  })

  test('과도하게 긴 주소를 거부', () => {
    expect(isSafeHeaderAddress(`${'a'.repeat(250)}@b.com`)).toBe(false)
  })
})

describe('escapeHtml', () => {
  test('메타문자를 전부 이스케이프한다', () => {
    expect(escapeHtml(`<script>alert("x")&'`)).toBe('&lt;script&gt;alert(&quot;x&quot;)&amp;&#39;')
  })

  test('&를 먼저 처리해 이중 이스케이프가 생기지 않는다', () => {
    expect(escapeHtml('&lt;')).toBe('&amp;lt;')
  })

  test('문자열이 아니면 빈 문자열', () => {
    expect(escapeHtml(null)).toBe('')
    expect(escapeHtml(7)).toBe('')
  })
})
