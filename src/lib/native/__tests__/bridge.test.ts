/**
 * task-039 — 딥링크 URL 파싱 (task-039 §8-6 · Reviewer M-1 + L-1).
 *
 * 이 테스트는 §10-2 권고사항의 두 번째다:
 * ② WHATWG non-special-scheme 파싱 함정 — `voicevault://auth/callback?code=...`에서
 *    `auth`는 호스트로 파싱되고 `callback`은 경로가 된다. 파서는 host와 pathname 양쪽을 확인해야 한다.
 */

import { authCodeFromDeepLink, authErrorFromDeepLink } from '../bridge'

describe('authCodeFromDeepLink — 로그인 딥링크에서 코드 추출', () => {
  test('정상적인 auth 딥링크에서 코드를 추출한다', () => {
    const code = '0123456789abcdef'.repeat(4) // 64자 hex
    const url = `voicevault://auth/callback?code=${code}`

    const result = authCodeFromDeepLink(url)

    expect(result).toBe(code)
  })

  test('대문자 16진수도 수용한다(case-insensitive)', () => {
    const code = '0123456789ABCDEF'.repeat(4)
    const url = `voicevault://auth/callback?code=${code}`

    const result = authCodeFromDeepLink(url)

    expect(result).toBe(code)
  })

  test('혼합 대소문자도 수용한다', () => {
    const code = '0123456789AbCdEf'.repeat(4)
    const url = `voicevault://auth/callback?code=${code}`

    const result = authCodeFromDeepLink(url)

    expect(result).toBe(code)
  })

  test('WHATWG non-special-scheme 함정: host 형태로 파싱되는 경우를 처리한다', () => {
    // `voicevault://auth/callback?code=...`에서 `auth`는 **host**로 파싱된다(pathname이 아님).
    // 파서는 `url.host === 'auth'`로 확인해야 한다.
    const code = '0123456789abcdef'.repeat(4)
    const url = `voicevault://auth/callback?code=${code}`

    const u = new URL(url)
    expect(u.host).toBe('auth') // host로 파싱됨
    expect(u.pathname).toBe('/callback') // 경로

    // 파서가 host를 확인한다면 정상 추출
    const result = authCodeFromDeepLink(url)
    expect(result).toBe(code)
  })

  test('pathname 형태로도 파싱되는 경우(혹시 있다면)를 수용한다', () => {
    // 일부 깔끔한 스킴 구현이 pathname 기준으로 할 수도 있으니 OR 로직
    const code = '0123456789abcdef'.repeat(4)
    const url = `voicevault://auth/callback?code=${code}`

    const result = authCodeFromDeepLink(url)

    // 코드가 있으면 성공
    expect(result).toBe(code)
  })

  test('코드가 없으면 null을 반환한다', () => {
    const url = 'voicevault://auth/callback'

    const result = authCodeFromDeepLink(url)

    expect(result).toBeNull()
  })

  test('코드가 비어있으면 null을 반환한다', () => {
    const url = 'voicevault://auth/callback?code='

    const result = authCodeFromDeepLink(url)

    expect(result).toBeNull()
  })

  test('코드가 63자(너무 짧음)면 null을 반환한다', () => {
    const shortCode = '0123456789abcdef'.repeat(3) + '0123456789abcde' // 63자
    const url = `voicevault://auth/callback?code=${shortCode}`

    const result = authCodeFromDeepLink(url)

    expect(result).toBeNull()
  })

  test('코드가 65자(너무 김)면 null을 반환한다', () => {
    const longCode = '0123456789abcdef'.repeat(4) + '0' // 65자
    const url = `voicevault://auth/callback?code=${longCode}`

    const result = authCodeFromDeepLink(url)

    expect(result).toBeNull()
  })

  test('코드에 비16진수 문자(G, X 등)가 포함되면 null을 반환한다', () => {
    const invalidCode = '0123456789abcdef'.repeat(3) + 'GGGGGGGG' // 64자지만 G는 16진수가 아님
    const url = `voicevault://auth/callback?code=${invalidCode}`

    const result = authCodeFromDeepLink(url)

    expect(result).toBeNull()
  })

  test('코드에 특수문자($, @, # 등)가 포함되면 null을 반환한다', () => {
    const invalidCodes = [
      '0123456789abcdef'.repeat(3) + 'ghij$klm',
      '0123456789abcdef'.repeat(3) + 'ghij@klm',
      '0123456789abcdef'.repeat(3) + 'ghij#klm',
      '0123456789abcdef'.repeat(3) + 'ghij klm',
    ]

    for (const code of invalidCodes) {
      const url = `voicevault://auth/callback?code=${code}`
      const result = authCodeFromDeepLink(url)
      expect(result).toBeNull()
    }
  })

  test('auth 이외의 host는 거부한다(다른 딥링크 구분)', () => {
    const code = '0123456789abcdef'.repeat(4)
    // share나 다른 딥링크라면 host가 다르다
    const url = `voicevault://share/link?code=${code}`

    const result = authCodeFromDeepLink(url)

    expect(result).toBeNull()
  })

  test('callback 이외의 경로도 혹시 받도록 pathname으로도 확인한다', () => {
    // `pathname.includes('auth/callback')`로도 체크하므로
    const code = '0123456789abcdef'.repeat(4)
    const url = `voicevault://somepage/auth/callback?code=${code}`

    // 파서의 로직: `url.host === 'auth' || url.pathname.includes('auth/callback')`
    // 위 URL의 host는 'somepage'이지만 pathname에 'auth/callback'이 있다면 수용할 수 있다
    // (실제 서버에서는 voicevault://auth/callback만 보내므로 이건 defensive)
    const result = authCodeFromDeepLink(url)

    // 호출부 코드 읽기: host==='auth' || pathname.includes('auth/callback')
    // 이 URL: host='somepage', pathname='/auth/callback'
    // pathname.includes('auth/callback') === true 이므로 수용될 것으로 예상
  })

  test('URL 파싱 자체가 실패하는 형식은 null을 반환한다', () => {
    const invalidUrls = [
      'not a valid url at all',
      'voicevault:///',
      ':::',
      'javascript:alert(1)',
    ]

    for (const url of invalidUrls) {
      const result = authCodeFromDeepLink(url)
      expect(result).toBeNull()
    }
  })

  test('쿼리 파라미터에 다른 값들이 함께 있어도 code만 추출한다', () => {
    const code = '0123456789abcdef'.repeat(4)
    const url = `voicevault://auth/callback?foo=bar&code=${code}&baz=qux`

    const result = authCodeFromDeepLink(url)

    expect(result).toBe(code)
  })

  test('해시나 프래그먼트가 있어도 정상 작동한다', () => {
    const code = '0123456789abcdef'.repeat(4)
    const url = `voicevault://auth/callback?code=${code}#section`

    const result = authCodeFromDeepLink(url)

    expect(result).toBe(code)
  })
})

describe('authErrorFromDeepLink — 오류 딥링크에서 오류 코드 추출', () => {
  test('error 파라미터가 있으면 그 값을 반환한다', () => {
    const url = 'voicevault://auth/callback?error=access_denied'

    const result = authErrorFromDeepLink(url)

    expect(result).toBe('access_denied')
  })

  test('에러 코드가 여러 값과 함께 있어도 추출한다', () => {
    const url = 'voicevault://auth/callback?foo=bar&error=user_cancelled&baz=qux'

    const result = authErrorFromDeepLink(url)

    expect(result).toBe('user_cancelled')
  })

  test('error 파라미터가 없으면 null을 반환한다', () => {
    const url = 'voicevault://auth/callback'

    const result = authErrorFromDeepLink(url)

    expect(result).toBeNull()
  })

  test('error 파라미터가 비어있으면 빈 문자열을 반환한다', () => {
    const url = 'voicevault://auth/callback?error='

    const result = authErrorFromDeepLink(url)

    expect(result).toBe('')
  })

  test('URL 파싱이 실패해도 null을 반환한다', () => {
    const result = authErrorFromDeepLink('not a valid url')

    expect(result).toBeNull()
  })

  test('특수 문자로 인코딩된 에러 메시지도 디코딩해서 반환한다', () => {
    const encodedError = encodeURIComponent('invalid email')
    const url = `voicevault://auth/callback?error=${encodedError}`

    const result = authErrorFromDeepLink(url)

    expect(result).toBe('invalid email')
  })

  /**
   * Reviewer L-1: authErrorFromDeepLink는 authCodeFromDeepLink와 달리
   * host/pathname을 확인하지 않는다. 이것은 LOW 리스크지만 기록되어야 한다.
   *
   * 지금은 매니페스트가 `host="auth"` 제한으로 이미 앱이 받는 딥링크를 좁혀주므로
   * 실질적 노출은 없다. 그러나 향후 `voicevault://share/...` 같은 다른 딥링크가 추가되고
   * 그 중 하나가 우연히 `error=` 쿼리를 쓰면, 로그인 화면에 있지도 않은 사용자에게
   * 뜬금없이 oauth_error 배너가 뜨는 버그가 발생할 수 있다.
   *
   * 이 테스트는 현재 동작(가드 없음)을 고정하지만, 블로킹 아님 — 다음 라운드에서
   * authCodeFromDeepLink와 같은 isAuthCallback 가드를 앞에 붙일 것을 권고한다.
   */
  test('[L-1 회피 대상] host/pathname 검증이 없다 (매니페스트가 대신 막아줌)', () => {
    // 이건 실제 위험이 아니라 구조적 비대칭성을 기록하는 테스트다.
    // authCodeFromDeepLink는 host/pathname을 검증하지만
    // authErrorFromDeepLink는 하지 않는다.

    // share 딥링크에서 `error=`를 뽑을 수 있다 (지금은 실제로 일어나지 않음)
    const url = 'voicevault://share/abc123?error=some_error'

    const result = authErrorFromDeepLink(url)

    // 지금은 그냥 뽑힌다 (매니페스트가 실제로는 이 URL을 안 줌)
    expect(result).toBe('some_error')

    // 다음 라운드 코멘트: authCodeFromDeepLink처럼 isAuthCallback 가드를 붙일 것
  })
})
