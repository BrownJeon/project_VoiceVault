/**
 * `sanitizeShareHtml` — task-009 REV-009 MEDIUM 지적("formatter.ts가 생성하는 이메일
 * HTML에 sanitizer가 없음") 회귀 방어. 위험 태그/속성이 실제로 제거되는지와, 허용
 * 태그(h2/h3/p/ul/li/a[href])는 그대로 통과하는지를 함께 검증한다.
 */
import { sanitizeShareHtml } from '../htmlSanitize'

describe('sanitizeShareHtml — 허용 태그는 그대로 통과', () => {
  test('h2/h3/p/ul/li는 속성 없이 그대로 남는다', () => {
    const html = '<h2>제목</h2><h3>소제목</h3><p>본문</p><ul><li>항목1</li><li>항목2</li></ul>'
    expect(sanitizeShareHtml(html)).toBe(html)
  })

  test('🔒 한 줄짜리 단일 태그 html도 그대로 통과한다(formatter.test.ts 회귀 케이스와 동일 입력)', () => {
    expect(sanitizeShareHtml('<p>한 줄짜리 본문입니다</p>')).toBe('<p>한 줄짜리 본문입니다</p>')
  })

  test('a[href]는 http(s)/mailto 스킴이면 href를 보존한다', () => {
    expect(sanitizeShareHtml('<a href="https://voicevault.example.com/shared/abc">자세히 보기</a>')).toBe(
      '<a href="https://voicevault.example.com/shared/abc">자세히 보기</a>',
    )
    expect(sanitizeShareHtml('<a href="mailto:a@b.com">메일</a>')).toBe('<a href="mailto:a@b.com">메일</a>')
  })

  test('a에 class/style/target 등 허용 외 속성이 있어도 href만 남기고 나머지는 버린다', () => {
    const html = '<a href="https://x.com" target="_blank" class="link" style="color:red">링크</a>'
    expect(sanitizeShareHtml(html)).toBe('<a href="https://x.com">링크</a>')
  })

  test('h2/p 등 비-a 태그에 붙은 임의 속성(class 등)은 전부 제거된다', () => {
    expect(sanitizeShareHtml('<p class="foo" style="color:red">본문</p>')).toBe('<p>본문</p>')
  })
})

describe('sanitizeShareHtml — 위험 태그/속성 제거', () => {
  test('<script>는 내용째 제거된다(태그만 벗기지 않는다)', () => {
    expect(sanitizeShareHtml('<p>안전</p><script>alert(1)</script><p>본문</p>')).toBe('<p>안전</p><p>본문</p>')
  })

  test('<style>도 내용째 제거된다', () => {
    expect(sanitizeShareHtml('<style>body{color:red}</style><p>본문</p>')).toBe('<p>본문</p>')
  })

  test('<iframe>은 태그가 제거되고(속성·src 포함) 내용은 텍스트로 남는다(위험한 실행 표면 없음)', () => {
    expect(sanitizeShareHtml('<iframe src="https://evil.example.com"></iframe><p>본문</p>')).toBe('<p>본문</p>')
  })

  test('<img onerror=...>는 태그 전체(속성 포함)가 제거된다', () => {
    expect(sanitizeShareHtml('<p>본문</p><img src=x onerror="alert(1)">')).toBe('<p>본문</p>')
  })

  test('a에 onclick/onmouseover 같은 이벤트 핸들러가 있어도 재생성 과정에서 통째로 사라진다', () => {
    const html = '<a href="https://x.com" onclick="alert(1)" onmouseover="steal()">클릭</a>'
    expect(sanitizeShareHtml(html)).toBe('<a href="https://x.com">클릭</a>')
  })

  test('javascript: href는 거부되고 href 없는 <a>만 남는다', () => {
    expect(sanitizeShareHtml('<a href="javascript:alert(1)">클릭</a>')).toBe('<a>클릭</a>')
  })

  test('data:/vbscript: href도 동일하게 거부된다', () => {
    expect(sanitizeShareHtml('<a href="data:text/html,<script>alert(1)</script>">클릭</a>')).not.toContain(
      'data:',
    )
    expect(sanitizeShareHtml('<a href="vbscript:msgbox(1)">클릭</a>')).toBe('<a>클릭</a>')
  })

  test('HTML 주석은 제거된다(조건부 주석 등 우회 시도 방지)', () => {
    expect(sanitizeShareHtml('<p>본문</p><!--[if IE]><script>evil()</script><![endif]-->')).toBe('<p>본문</p>')
  })

  test('div/span/table 등 화이트리스트 밖 태그는 벗겨지고 내용 텍스트는 보존된다', () => {
    expect(sanitizeShareHtml('<div><span>본문</span></div>')).toBe('본문')
  })
})

describe('sanitizeShareHtml — 경계 입력', () => {
  test('문자열이 아닌 입력은 빈 문자열을 반환한다', () => {
    expect(sanitizeShareHtml(null)).toBe('')
    expect(sanitizeShareHtml(undefined)).toBe('')
    expect(sanitizeShareHtml(123)).toBe('')
  })

  test('빈 문자열은 그대로 빈 문자열', () => {
    expect(sanitizeShareHtml('')).toBe('')
  })

  test('태그가 전혀 없는 순수 텍스트는 그대로 통과한다', () => {
    expect(sanitizeShareHtml('그냥 텍스트입니다')).toBe('그냥 텍스트입니다')
  })
})

describe('sanitizeShareHtml — 성능(알고리즘 복잡도) 회귀 방어', () => {
  // QA 결함 #1(2026-08-26): 닫는 `>`가 전혀 없는 반복 입력에서 원래의 정규식 기반
  // (`[^>]*` 무제한 수량자) STRIP_BLOCK_RE/TAG_RE/COMMENT_RE가 O(n²)로 동작해 단일
  // 인스턴스가 56초+ 동기 블로킹됐다(실측).
  //
  // 1차 수정(폐기됨)은 `[^>]{0,N}`처럼 유한한 상한을 둬 O(n²)를 O(n)으로 낮췄지만, 독립
  // 재검증 결과 QA의 정확한 재현 입력(400KB)이 여전히 ~1.2초 걸려 "1초 이내" 기준을
  // 충족하지 못했고, 상수를 더 낮추자(reviewer가 지적) 이번엔 "속성이 N자를 넘는 태그가
  // 통째로 안 걸러지고 그대로 출력에 남는" 별개의 보안 우회가 발견됐다(상한이 있는 한
  // 근본적으로 피할 수 없는 트레이드오프).
  //
  // 2차 수정(현재 코드) — `htmlSanitize.ts`를 정규식 `.replace()`에서 `indexOf` 기반
  // 수동 선형 스캔으로 전면 교체했다. 길이 상한이 전혀 없는데도(그래서 위 우회가
  // 구조적으로 불가능한데도) 포인터가 단조증가하므로 O(n)이 보장된다(상세 원리는
  // `htmlSanitize.ts` 파일 헤더 "## 알고리즘 설계" 참고). 아래 임계값은 실측(400KB
  // 이하 전부 1ms 미만, 1.6MB도 수 ms대)에 수십~수백 배의 여유를 둔 것이다 — 이
  // 정도로 타이트해야 알고리즘이 다시 O(n²)(또는 O(n·상수)로 후퇴)로 회귀하면 확실히
  // 잡아낸다.

  function timeIt(fn: () => void): number {
    const start = Date.now()
    fn()
    return Date.now() - start
  }

  test('🔒 QA가 실제 재현한 것과 동일한 공격(400KB, n=50000) — 200ms 이내에 끝난다 ' +
    '(실측 1ms 미만 — 1차/2차 수정 당시의 ~1.2초 대비 3자리수 개선, 임계값은 CI 지터 여유분 포함)', () => {
    const input = '<script '.repeat(50000) // 정확히 400,000자, QA 재현 입력과 동일
    expect(input.length).toBe(400_000)
    const ms = timeIt(() => sanitizeShareHtml(input))
    expect(ms).toBeLessThan(200)
  })

  test('닫는 태그가 없는 <script 반복(160KB, n=20000)도 200ms 내에 끝난다', () => {
    const input = '<script '.repeat(20000)
    const ms = timeIt(() => sanitizeShareHtml(input))
    expect(ms).toBeLessThan(200)
  })

  test('닫는 -->가 없는 <!-- 반복(400KB, n=100000)도 200ms 내에 끝난다 ' +
    '— 주석 제거 경로(indexOf(\'-->\', ...))도 동일하게 선형인지 확인', () => {
    const input = '<!--'.repeat(100000)
    const ms = timeIt(() => sanitizeShareHtml(input))
    expect(ms).toBeLessThan(200)
  })

  test('formatter.ts의 FORMAT_HTML_MAX_LENGTH(40,000자) 크기의 최악 입력도 200ms 내에 끝난다 ' +
    '— 실제 서비스에서 sanitizeShareHtml에 도달 가능한 최대 크기를 반영한 현실적 상한 검증', () => {
    const input = '<script '.repeat(5000) // 정확히 40,000자
    const ms = timeIt(() => sanitizeShareHtml(input))
    expect(ms).toBeLessThan(200)
  })

  test('jest 기본 타임아웃(5초)보다 훨씬 짧게 끝남을 명시적으로 확인 — 1.6MB(n=200000, ' +
    'FORMAT_HTML_MAX_LENGTH의 40배) 극단적 입력도 500ms 내에 끝난다(defense-in-depth 여유 확인용, ' +
    '실제 서비스에서 이 크기는 ajv maxLength에 의해 애초에 도달 불가능)', () => {
    const input = '<script '.repeat(200000)
    const ms = timeIt(() => sanitizeShareHtml(input))
    expect(ms).toBeLessThan(500)
    expect(ms).toBeLessThan(5000) // jest 기본 타임아웃보다 짧음을 명시적으로 검증
  })

  test('🔒 속성/내용이 아무리 길어도(구 MAX_ATTRS_SCAN 상한 우회 재현) 위험 태그는 빠짐없이 ' +
    '제거된다 — reviewer가 실제로 발견한 "상한을 넘는 속성을 가진 태그가 그대로 통과하는" ' +
    '보안 우회의 회귀 방지 테스트', () => {
    const padding = 'A'.repeat(50_000) // 구 상한(2000/500) 어느 쪽으로도 훌쩍 넘는 길이
    const imgInput = `<img src=x onerror="alert(1)" data-pad="${padding}"><p>본문</p>`
    const scriptInput = `<script ${padding}>alert(1)</script><p>본문</p>`

    const imgOut = sanitizeShareHtml(imgInput)
    expect(imgOut).toBe('<p>본문</p>')
    expect(imgOut).not.toContain('onerror')

    const scriptOut = sanitizeShareHtml(scriptInput)
    expect(scriptOut).not.toContain('alert(1)')
    expect(scriptOut).not.toContain('<script')
  })

  test('무거운 노이즈 뒤에 실제로 닫힌 <script> 페이로드가 와도 여전히 제거되고, 뒤이은 정상 ' +
    '태그도 보존된다(성능 픽스가 보안 속성을 깨지 않았는지 확인)', () => {
    // 앞부분은 닫는 '>'가 전혀 없는 순수 노이즈(20000회 반복)다. 상한이 없는 현재 구현은
    // 노이즈 뒤에 실제로 있는 '>' 를 정확히 찾아내 노이즈+실제 <script> 블록 전체를 하나의
    // 위험 블록으로 통째로 제거한다(구 버전처럼 노이즈가 리터럴로 남지 않고 더 적극적으로
    // 제거되지만, 이 테스트가 검증하는 핵심 — "실제 위험 페이로드 제거 + 이후 정상 태그
    // 보존" — 은 동일하게 성립한다).
    const input = '<script '.repeat(20000) + ' '.repeat(600) + '<script>alert(1)</script>' + '<p>본문</p>'
    const start = Date.now()
    const result = sanitizeShareHtml(input)
    expect(Date.now() - start).toBeLessThan(200)
    expect(result).not.toContain('alert(1)') // 실제 공격 페이로드는 제거됨
    expect(result).toContain('<p>본문</p>') // 뒤이은 정상 콘텐츠는 보존됨
  })
})
