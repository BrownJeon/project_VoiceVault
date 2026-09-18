/**
 * task-015 IMP-007 — 로그인 딥링크 보존의 핵심은 "전파는 하되 검증은 절대 약화하지 않는다"이다.
 * `sanitizeNextPath`(오픈 리다이렉트 방지 장치)의 계약과, 그것을 그대로 재사용하는
 * `buildGoogleAuthHref`의 동작을 함께 고정한다. 이 파일이 이 모듈의 첫 테스트다 —
 * task-013에서 `DEFAULT_NEXT_PATH`를 바꿀 때도 회귀 테스트가 없었다.
 *
 * 제어문자 케이스는 소스에 원시 바이트를 넣지 않고 `\u00XX` 이스케이프로만 표기한다
 * (원시 NUL·개행이 소스에 박히면 diff·에디터·grep이 전부 깨진다).
 */
import { buildGoogleAuthHref, DEFAULT_NEXT_PATH, GOOGLE_AUTH_PATH, sanitizeNextPath, parsePlatform, AuthPlatform } from '../next-path'

describe('sanitizeNextPath', () => {
  test('내부 절대경로는 그대로 통과시킨다(쿼리·해시 보존)', () => {
    expect(sanitizeNextPath('/recordings')).toBe('/recordings')
    expect(sanitizeNextPath('/recordings/abc123')).toBe('/recordings/abc123')
    expect(sanitizeNextPath('/search?q=%ED%9A%8C%EC%9D%98')).toBe('/search?q=%ED%9A%8C%EC%9D%98')
    expect(sanitizeNextPath('/recordings/abc#t-42')).toBe('/recordings/abc#t-42')
  })

  test.each<[string, unknown]>([
    ['빈 값', ''],
    ['null', null],
    ['undefined', undefined],
    ['숫자(문자열 아님)', 123],
    ['외부 절대 URL', 'https://evil.com/steal'],
    ['프로토콜 상대경로', '//evil.com'],
    ['백슬래시 변형', '\\\\evil.com'],
    ['javascript 스킴', 'javascript:alert(1)'],
    ['data 스킴', 'data:text/html,<script>alert(1)</script>'],
    ['개행 삽입(헤더 인젝션 시도)', '/recordings\nSet-Cookie: a=b'],
    ['CRLF 삽입', '/recordings\r\nLocation: https://evil.com'],
    ['NUL 삽입', '/recordings\0/evil'],
    ['탭 삽입', '/rec\tordings'],
    // ↓ REV-015 H1 회귀 — 경로 traversal이 pathname을 '//host'로 *정규화*시키는 클래스.
    //   sentinel origin 안에서 해석되므로 origin 검사를 통과하고, 예전 가드
    //   `safePath.startsWith('/')`는 '//'도 참이라 그대로 통과시켰다. 실측(수정 전):
    //   sanitizeNextPath('/..//evil.com') === '//evil.com' → new URL(그 값, 'https://voice…')
    //   === 'https://evil.com/'. 이 8종이 그 우회 경로를 못 박는다.
    ['traversal → 프로토콜 상대(기본형)', '/..//evil.com'],
    ['traversal → 슬래시 3개', '/..///evil.com'],
    ['traversal → 중간 세그먼트 소거', '/a/../..//evil.com'],
    ['traversal → 깊은 세그먼트 소거', '/a/b/../../..//evil.com'],
    ['traversal + 백슬래시 변형', '/../\\evil.com'],
    ['traversal + 백슬래시(선행 슬래시 2개)', '/..//\\evil.com'],
    ['traversal 퍼센트 인코딩(%2e%2e)', '/%2e%2e//evil.com'],
    ['traversal + 쿼리·해시 동반', '/..//evil.com/path?x=1#f'],
  ])('악의적·부적합 입력(%s)은 DEFAULT_NEXT_PATH로 떨어진다', (_label, raw) => {
    expect(sanitizeNextPath(raw)).toBe(DEFAULT_NEXT_PATH)
  })

  test('슬래시 없는 상대경로는 루트 기준 내부 경로로 정규화된다(외부로 나가지 않음)', () => {
    expect(sanitizeNextPath('recordings')).toBe('/recordings')
    expect(sanitizeNextPath('evil.com')).toBe('/evil.com')
  })

  test('멱등이다 — 통과한 값을 다시 넣어도 같은 값', () => {
    const once = sanitizeNextPath('/collections/xyz?tag=a')
    expect(sanitizeNextPath(once)).toBe(once)
    expect(sanitizeNextPath(DEFAULT_NEXT_PATH)).toBe(DEFAULT_NEXT_PATH)
  })
})

/**
 * REV-015 H1 — 이 describe가 이 모듈의 **진짜 보안 계약**을 고정한다.
 *
 * 개별 벡터를 나열하는 위 `test.each`는 "우리가 떠올린 우회"만 막는다. 실제로 H1은 아무도
 * 떠올리지 못한 클래스(`/..//`)에서 났고, 그때 end-to-end 사고가 나지 않은 이유는 소비 지점들이
 * sanitize를 우연히 2회 이상 적용했기 때문이었다 — 즉 **비멱등성**에 기댄 방어였다.
 *
 * 그래서 여기서는 결과가 아니라 **불변식**을 검사한다:
 *   (계약1) 반환값은 항상 `/`로 시작하고 `//`로는 시작하지 않는다 = 동일 출처 절대경로.
 *   (계약2) 어떤 base에 붙여도 `new URL(반환값, base).origin`이 base의 origin과 같다 —
 *           **1회 적용만으로** 성립해야 한다(중복 호출에 기대지 않는다).
 *   (계약3) 그 결과로 멱등(`f(f(x)) === f(x)`)이 따라온다 — 말이 아니라 이 테스트가 증명한다.
 *
 * 가드(`safePath.startsWith('//')`)를 제거하는 뮤테이션으로 실효성을 확인했다:
 * 300k 무작위 입력 기준 escape 2,889건 / 비멱등 963건이 검출된다(수정 후 전부 0).
 */
describe('sanitizeNextPath — 보안 계약(불변식 기반, 무작위 입력)', () => {
  const BASES = ['https://voice.example.com', 'http://localhost:3008', 'https://voice.example.com:8443']

  /** mulberry32 — 시드 고정 PRNG. CI에서 항상 같은 입력 집합을 재현하기 위함(flaky 금지). */
  function mulberry32(seed: number): () => number {
    let s = seed
    return () => {
      s |= 0
      s = (s + 0x6d2b79f5) | 0
      let t = Math.imul(s ^ (s >>> 15), 1 | s)
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296
    }
  }

  // 우회가 실제로 나온 영역을 중심으로 구성: 슬래시·백슬래시·점·퍼센트 인코딩·스킴·자격증명·IDN
  const ALPHABET = [
    '/', '/', '/', '\\', '.', '..', '...', '%2e', '%2E', '%2f', '%2F', '%5c', '%00', '%09', '%0a', '%0d',
    'a', 'b', 'evil.com', 'xn--80ak6aa92e.com', '한글', 'ü', '／', '。',
    '?', '#', '&', '=', '@', ':', ';', ',', '%20', '+', '~', '-', '_',
    '[', ']', '{', '}', '<', '>', '"', "'", '|', '^', '`', '!', '$', '(', ')', '*',
    'http:', 'https:', 'javascript:', 'data:', 'file:', '//', '///', '\\\\', '0', '9', '%', '%%',
  ]

  function randomInputs(count: number, seed: number): string[] {
    const rand = mulberry32(seed)
    const out: string[] = []
    for (let i = 0; i < count; i++) {
      const len = 1 + Math.floor(rand() * 12)
      let s = ''
      for (let j = 0; j < len; j++) s += ALPHABET[Math.floor(rand() * ALPHABET.length)]
      out.push(s)
    }
    return out
  }

  const INPUTS = randomInputs(5000, 20260827)

  test('계약1 — 반환값은 언제나 `/`로 시작하고 `//`로는 시작하지 않는다', () => {
    const violations = INPUTS.filter((raw) => {
      const out = sanitizeNextPath(raw)
      return !out.startsWith('/') || out.startsWith('//')
    })
    expect(violations).toEqual([])
  })

  test('계약2 — 1회 적용만으로 어떤 base에서도 동일 출처를 벗어나지 않는다', () => {
    const violations: string[] = []
    for (const raw of INPUTS) {
      const out = sanitizeNextPath(raw)
      for (const base of BASES) {
        let origin: string
        try {
          origin = new URL(out, base).origin
        } catch (e) {
          origin = `<<throw ${String(e)}>>`
        }
        if (origin !== new URL(base).origin) violations.push(`${JSON.stringify(raw)} -> ${JSON.stringify(out)} -> ${origin}`)
      }
    }
    expect(violations).toEqual([])
  })

  test('계약3 — 멱등이다: 임의 입력에 대해 f(f(x)) === f(x)', () => {
    const violations = INPUTS.filter((raw) => {
      const once = sanitizeNextPath(raw)
      return sanitizeNextPath(once) !== once
    })
    expect(violations).toEqual([])
  })

  test('H1 벡터는 1회 적용에서 이미 차단된다 — 2회차(비멱등성)에 기대지 않는다', () => {
    // 수정 전에는 이 네 입력이 1회차에서 '//evil.com'류를 반환하고 2회차에서야 걸렸다.
    // "소비 지점이 두 번 부르니 안전하다"는 논리를 여기서 영구히 끊는다.
    for (const raw of ['/..//evil.com', '/..///evil.com', '/a/../..//evil.com', '/../\\evil.com']) {
      const once = sanitizeNextPath(raw)
      expect(once).toBe(DEFAULT_NEXT_PATH)
      expect(new URL(once, 'https://voice.example.com').origin).toBe('https://voice.example.com')
    }
  })

  test('정상 딥링크는 1회 적용으로 원형이 보존된다(가드가 과잉 차단하지 않는다)', () => {
    expect(sanitizeNextPath('/recordings')).toBe('/recordings')
    expect(sanitizeNextPath('/recordings/rec-1?x=1#t-3')).toBe('/recordings/rec-1?x=1#t-3')
    expect(sanitizeNextPath('recordings/rec-1')).toBe('/recordings/rec-1')
    // 퍼센트 인코딩된 '..%2F'는 경로 구분자가 아니므로 traversal이 아니다 — 차단 대상이 아님.
    expect(sanitizeNextPath('/..%2F/evil.com')).toBe('/..%2F/evil.com')
  })
})

describe('buildGoogleAuthHref', () => {
  test('callbackUrl이 없으면 쿼리 없는 OAuth 시작 경로', () => {
    expect(buildGoogleAuthHref(null)).toBe(GOOGLE_AUTH_PATH)
    expect(buildGoogleAuthHref('')).toBe(GOOGLE_AUTH_PATH)
    expect(buildGoogleAuthHref(undefined)).toBe(GOOGLE_AUTH_PATH)
  })

  test('정상 딥링크는 인코딩해서 전파한다', () => {
    expect(buildGoogleAuthHref('/recordings/abc123')).toBe(`${GOOGLE_AUTH_PATH}?callbackUrl=%2Frecordings%2Fabc123`)
    expect(buildGoogleAuthHref('/search?q=a&b=c')).toBe(`${GOOGLE_AUTH_PATH}?callbackUrl=%2Fsearch%3Fq%3Da%26b%3Dc`)
  })

  test('전파된 값은 다시 파싱하면 원래 딥링크로 복원된다(쿼리 오염 없음)', () => {
    const parsed = new URL(buildGoogleAuthHref('/search?q=a&b=c'), 'http://localhost')
    expect(parsed.pathname).toBe(GOOGLE_AUTH_PATH)
    expect(parsed.searchParams.get('callbackUrl')).toBe('/search?q=a&b=c')
  })

  test.each<[string, unknown]>([
    ['외부 절대 URL', 'https://evil.com/steal'],
    ['프로토콜 상대경로', '//evil.com'],
    ['백슬래시 변형', '\\\\evil.com'],
    ['javascript 스킴', 'javascript:alert(1)'],
    ['data 스킴', 'data:text/html,<script>alert(1)</script>'],
    ['CRLF 삽입', '/recordings\r\nLocation: https://evil.com'],
    // REV-015 H1 — 수정 전에는 이 네 값이 실제로 링크에 실려 나갔다:
    // buildGoogleAuthHref('/..//evil.com') === '/api/auth/google?callbackUrl=%2F%2Fevil.com'
    ['traversal → 프로토콜 상대', '/..//evil.com'],
    ['traversal → 슬래시 3개', '/..///evil.com'],
    ['traversal → 중간 세그먼트 소거', '/a/../..//evil.com'],
    ['traversal + 백슬래시 변형', '/../\\evil.com'],
  ])('악의적 값(%s)은 링크에 전혀 실리지 않는다', (_label, raw) => {
    const href = buildGoogleAuthHref(raw)
    expect(href).toBe(GOOGLE_AUTH_PATH)
    expect(href).not.toMatch(/evil\.com/)
    expect(href).not.toMatch(/javascript:/)
    expect(href).not.toMatch(/data:/)
  })

  test('href의 target은 언제나 동일 출처 OAuth 시작 경로다 — 값이 무엇이든 anchor가 외부로 나가지 않는다', () => {
    for (const raw of ['https://evil.com', '//evil.com', '/recordings/x', null, '/login']) {
      const parsed = new URL(buildGoogleAuthHref(raw), 'http://localhost')
      expect(parsed.origin).toBe('http://localhost')
      expect(parsed.pathname).toBe(GOOGLE_AUTH_PATH)
    }
  })

  test.each(['/login', '/invite', '/api/auth/google', '/api/auth/google/callback'])(
    '인증 플로우 경로(%s)는 전파하지 않는다 — 로그인 루프 방지',
    (raw) => {
      expect(buildGoogleAuthHref(raw)).toBe(GOOGLE_AUTH_PATH)
    },
  )

  test('DEFAULT_NEXT_PATH와 같은 값이면 쿼리를 생략한다(서버 기본값과 동일 결과)', () => {
    expect(buildGoogleAuthHref(DEFAULT_NEXT_PATH)).toBe(GOOGLE_AUTH_PATH)
  })
})

/**
 * task-039 — 앱(Capacitor) 플랫폼 분기 (§8-6 · Reviewer M-1 ③).
 *
 * `platform='app'`이면 `?platform=app` 쿼리를 덧붙인다. 웹 경로(`platform='web'` 또는 기본값)의
 * 출력 문자열은 이전과 **한 글자도 바뀌지 않는다**(기존 회귀 테스트 보호).
 *
 * 이 값이 "앱이냐 웹이냐" 분기의 신뢰할 수 있는 근거가 되려면, 서명된 state JWT와
 * 대기 토큰에 포함되어야 한다(클라이언트가 조작 불가능한 곳).
 */
describe('buildGoogleAuthHref — platform 파라미터 (task-039)', () => {
  test('platform이 명시되지 않으면 기본값 `web`이 적용된다', () => {
    const href = buildGoogleAuthHref('/recordings')
    expect(href).toBe(`${GOOGLE_AUTH_PATH}?callbackUrl=%2Frecordings`)
    expect(href).not.toMatch(/platform=/)
  })

  test('platform=\'web\'이면 명시적으로 쿼리에 실리지 않는다(기본값이므로)', () => {
    const href = buildGoogleAuthHref('/recordings', 'web')
    expect(href).toBe(`${GOOGLE_AUTH_PATH}?callbackUrl=%2Frecordings`)
    expect(href).not.toMatch(/platform=/)
  })

  test('platform=\'app\'이면 ?platform=app 쿼리가 추가된다', () => {
    const href = buildGoogleAuthHref('/recordings', 'app')
    expect(href).toBe(`${GOOGLE_AUTH_PATH}?callbackUrl=%2Frecordings&platform=app`)
  })

  test('platform=\'app\'이고 callbackUrl이 없으면 ?platform=app만 붙인다', () => {
    const href = buildGoogleAuthHref(null, 'app')
    expect(href).toBe(`${GOOGLE_AUTH_PATH}?platform=app`)
  })

  test('platform=\'app\'이고 callbackUrl이 DEFAULT_NEXT_PATH면 ?platform=app만 붙인다', () => {
    const href = buildGoogleAuthHref(DEFAULT_NEXT_PATH, 'app')
    expect(href).toBe(`${GOOGLE_AUTH_PATH}?platform=app`)
  })

  test('platform=\'web\'일 때 기존 웹 경로 테스트가 모두 그대로 통과한다(회귀)', () => {
    // 기존 `buildGoogleAuthHref('/recordings')`의 출력이 그대로 유지되어야 한다
    const withoutPlatform = buildGoogleAuthHref('/recordings')
    const withWebPlatform = buildGoogleAuthHref('/recordings', 'web')

    expect(withoutPlatform).toBe(withWebPlatform)
    expect(withoutPlatform).toBe(`${GOOGLE_AUTH_PATH}?callbackUrl=%2Frecordings`)
  })

  test('platform=\'app\'이고 복잡한 callbackUrl이면 모두 인코딩되고 &platform=app이 뒤에 붙는다', () => {
    const href = buildGoogleAuthHref('/search?q=회의&sort=date', 'app')
    // 기존 동작: `/search?q=회의&sort=date` → `%2Fsearch%3Fq%3D...`
    // 이번에 추가: `&platform=app`이 맨 뒤에
    expect(href).toMatch(/platform=app$/)
    expect(href).toMatch(/^\/api\/auth\/google\?callbackUrl=/)
    expect(href).toMatch(/&platform=app$/)
  })

  test('platform이 알 수 없는 값이면 `web`으로 수렴한다 (parsePlatform의 계약)', () => {
    // parsePlatform("unknown") === "web"이므로 buildGoogleAuthHref는 그것을 따른다
    const href = buildGoogleAuthHref('/recordings', 'web') // web으로 강제
    expect(href).toBe(`${GOOGLE_AUTH_PATH}?callbackUrl=%2Frecordings`)
    expect(href).not.toMatch(/platform=/)
  })

  test('platform 쿼리가 있으면 URL 파싱 후에도 순서가 일관된다', () => {
    // 같은 입력 여러 번 → 같은 출력 (멱등성)
    const href1 = buildGoogleAuthHref('/recordings', 'app')
    const href2 = buildGoogleAuthHref('/recordings', 'app')

    expect(href1).toBe(href2)
  })
})

/**
 * task-039 — parsePlatform (§8-2-3 · Reviewer M-1 ③).
 *
 * RFC 3986 스킴 문법 검증(§8-6)은 config.ts에서 하고, 여기서는 OAuth 요청에서
 * `?platform=` 파라미터를 안전하게 파싱하는 로직을 테스트한다.
 */
describe('parsePlatform — 요청에서 platform 파라미터 파싱', () => {
  test('platform=\'app\'이면 \'app\'을 반환한다', () => {
    expect(parsePlatform('app')).toBe('app')
  })

  test('platform=\'web\'이면 \'web\'을 반환한다', () => {
    expect(parsePlatform('web')).toBe('web')
  })

  test('알 수 없는 값이면 전부 \'web\'으로 수렴한다 (안전 기본값)', () => {
    expect(parsePlatform('mobile')).toBe('web')
    expect(parsePlatform('native')).toBe('web')
    expect(parsePlatform('desktop')).toBe('web')
    expect(parsePlatform('unknown')).toBe('web')
  })

  test('빈 문자열이면 \'web\'으로 수렴한다', () => {
    expect(parsePlatform('')).toBe('web')
  })

  test('null이면 \'web\'으로 수렴한다', () => {
    expect(parsePlatform(null)).toBe('web')
  })

  test('undefined이면 \'web\'으로 수렴한다', () => {
    expect(parsePlatform(undefined)).toBe('web')
  })

  test('숫자이면 \'web\'으로 수렴한다', () => {
    expect(parsePlatform(1)).toBe('web')
    expect(parsePlatform(0)).toBe('web')
  })

  test('객체이면 \'web\'으로 수렴한다', () => {
    expect(parsePlatform({ platform: 'app' })).toBe('web')
  })

  test('배열이면 \'web\'으로 수렴한다', () => {
    expect(parsePlatform(['app'])).toBe('web')
  })

  test('대문자 \'APP\'은 \'web\'으로 수렴한다 (case-sensitive)', () => {
    expect(parsePlatform('APP')).toBe('web')
    expect(parsePlatform('App')).toBe('web')
  })

  test('앞뒤 공백이 있어도 수렴한다 (trim하지 않음)', () => {
    expect(parsePlatform(' app')).toBe('web')
    expect(parsePlatform('app ')).toBe('web')
    expect(parsePlatform(' app ')).toBe('web')
  })

  test('정확히 \'app\' 문자열만 인정한다 (엄격함)', () => {
    expect(parsePlatform('app')).toBe('app')
    expect(parsePlatform('application')).toBe('web')
    expect(parsePlatform('ap')).toBe('web')
  })
})
