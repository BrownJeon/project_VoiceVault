/**
 * 공유 이메일 HTML의 경량 화이트리스트 sanitizer — task-009 REV-009 MEDIUM 대응
 * ("formatter.ts가 생성하는 이메일 HTML에 sanitizer가 없어, 전사 내용에 마크업이 섞이면
 * 그대로 미리보기(`dangerouslySetInnerHTML`)와 실제 발송 메일에 삽입됨").
 *
 * `formatter.ts`의 `html` 필드는 LLM(`formatForEmail`)이 생성한다. 시스템 프롬프트가
 * "h2/h3로 섹션 구분, ul/li로 목록"만 지시하지만, 입력(`resultJson`)은 결국 사용자의 녹음
 * 전사 → 분석 LLM → 이 포맷팅 LLM을 거치므로, 전사 내용에 마크업/스크립트 유사 문자열이
 * 섞이면 포맷팅 LLM이 그걸 "사실"로 착각해 그대로 옮길 가능성을 코드가 원천 차단하지
 * 못한다(REV-009 근거). 이 HTML은 (a) `ShareDialog.tsx`의 미리보기
 * (`dangerouslySetInnerHTML`)와 (b) 실제 발송 이메일 본문(`mail/send.ts` `content.html`)에
 * 그대로 삽입되므로, 특히 (b)는 사용자가 지정한 임의의 제3자에게 나가는 피싱/콘텐츠 인젝션
 * 벡터가 될 수 있다.
 *
 * ## 적용 지점
 *
 * `formatter.ts`의 `evaluateFormatAttempt`(ajv 검증 성공 직후, `formatForEmail`이 값을
 * 반환하기 전) 단 한 곳에서만 호출한다 — `previewEmail`/`sendEmailShare`(`channels/
 * email.ts`)가 둘 다 `formatForEmail`을 거치므로, 미리보기와 실제 발송에 자동으로 동일하게
 * 적용된다(중복 구현 방지).
 *
 * ## 트레이드오프 — 왜 `sanitize-html` 같은 라이브러리를 추가하지 않았나
 *
 * 이 프로젝트는 신규 의존성 추가에 보수적이다(developer.md 관례, 이번 Phase의
 * `nodemailer`도 "이식 대상 계약이 요구해서" 불가피하게만 추가했다). 여기서 sanitize할
 * HTML은 사람이 자유롭게 붙여넣는 임의의 HTML이 아니라, **우리 시스템 프롬프트가 스스로
 * 제한한 소수의 태그**(h2/h3/p/ul/li/a)만 생성하도록 유도된 LLM 출력이다 — 입력 표면이
 * 이미 좁으므로 화이트리스트 후처리 필터만으로도 "방어 심층화"라는 목적은 충분히
 * 달성된다. 다만 아래 "## 알고리즘 설계" 절에서 보듯, 그 필터 자체는 정규식
 * `.replace()`가 아니라 수동 선형 스캔으로 구현한다.
 *
 * 완전한 HTML5 파서는 아니다: 속성값 안에 `>`가 포함된 경우 등 매우 기형적으로 중첩된
 * 입력까지 브라우저와 100% 동일하게 파싱하지는 못한다. 다만 그런 경우에도 실패 방향이
 * 안전하다 — 태그로 인식되지 못한(닫는 `>`를 문서 끝까지 찾지 못한) 조각은 실행되는 게
 * 아니라 리터럴 텍스트로 남을 뿐이고(실제 브라우저도 EOF-in-tag 상태에서는 태그로 완성
 * 처리하지 않으므로 렌더링 관점에서도 안전한 방향과 일치한다), 화이트리스트에 없는
 * 태그는 항상 속성째 통째로 버려진다. 향후 사용자가 직접 임의의 HTML을 입력하는
 * 기능(예: 리치 텍스트 에디터)이 추가되면 그때는 반드시 `sanitize-html` 같은 검증된
 * 라이브러리로 교체해야 한다 — 지금은 LLM이라는 좁은 게이트를 통과한 산출물에 대한
 * defense-in-depth이므로 이 정도 구현으로 충분하다고 판단했다.
 *
 * ## 알고리즘 설계 — 정규식 `.replace()`에서 수동 선형 스캔으로 전환 (2026-08-26, 2차 수정)
 *
 * ### 1차 수정(폐기됨)에서 발견된 실제 보안 우회
 *
 * QA가 `'<script '.repeat(n)`(닫는 `>`가 전혀 없는 입력)로 원래의 `STRIP_BLOCK_RE`/
 * `TAG_RE`(`[^>]*` 사용)가 **O(n²)**로 동작함을 실측했다(단일 인스턴스 pm2에서 56초+
 * 동기 블로킹). 1차 수정은 두 정규식의 속성/내용 매칭 폭을 `[^>]{0,N}` 형태의 유한한
 * 상한(N)으로 제한해 O(n²)를 O(n)으로 낮췄다 — 여기까지는 독립 재검증(개발자 재측정)으로도
 * 확인됐다.
 *
 * 그러나 이 접근 자체에 **구조적 보안 우회**가 있음이 이후(같은 날) reviewer 재감사에서
 * 드러났다(개발자가 직접 재현해 확인): 태그의 속성/내용이 N자를 넘어 진짜 닫는 `>`가
 * N자보다 먼 위치에 있으면, `[^>]{0,N}>` 부분이 그 위치에서 **매치 자체에 실패**한다.
 * `String.replace()`는 매치되지 않은 구간을 그대로 통과시키므로, 이 경우
 * **위험한 속성을 포함한 태그 전체가 전혀 손대지지 않은 채 출력에 그대로 남는다** —
 * "안전하게 리터럴 텍스트로 깨지는" 게 아니라 "위험한 마크업이 그대로 살아남는"
 * 정반대의 실패였다. 재현:
 * ```
 * sanitizeShareHtml(`<img src=x onerror="alert(1)" data-pad="${'A'.repeat(N+100)}">`)
 * // N자 상한 버전에서는 onerror="alert(1)"가 제거되지 않고 그대로 출력에 남음
 * ```
 * N을 줄일수록(성능은 좋아지지만) 오히려 이 우회의 발생 조건(속성 길이 > N)이 더 쉽게
 * 충족돼 취약성이 악화된다 — 즉 "타이밍 안전 vs 우회 안전"이 같은 상수로 서로 반대
 * 방향으로 당기는 트레이드오프였다.
 *
 * ### 2차 수정 — 상수 튜닝이 아니라 알고리즘 자체를 교체
 *
 * 문제의 근본 원인은 "정규식이 매치에 실패하면 원본이 그대로 통과한다"는 `.replace()`의
 * 특성과 "실패를 막으려면 상한을 없애야 하는데, 상한이 없으면 backtracking이 O(n²)가
 * 된다"는 정규식 엔진의 특성이 충돌한다는 데 있다. 그래서 **정규식 backtracking을 아예
 * 쓰지 않는 수동 선형 스캔**으로 바꿨다: `String.indexOf`(그리고 `sticky(y)` 플래그
 * 정규식)로 다음 `<`/`>`/닫는 태그 위치를 찾아가며 포인터를 단조증가시킨다.
 *
 * - **길이 상한이 전혀 없다** — 태그의 속성이 아무리 길어도 `indexOf`가 실제 닫는 `>`를
 *   (문서 끝까지) 정확히 찾아내므로, "N자를 넘으면 매치 실패로 통과"하는 우회 자체가
 *   구조적으로 존재하지 않는다.
 * - **그런데도 O(n²)가 아니다** — 각 `indexOf`/`exec` 호출이 스캔하는 구간은 포인터가
 *   단조증가하며 만들어내는 서로 겹치지 않는 구간이다(한 번 지나간 위치는 다시 스캔하지
 *   않는다). 따라서 모든 호출의 스캔 길이를 합산해도 문자열 전체 길이(n)를 넘지 않는다 —
 *   **항상 O(n)**. 이것이 정규식 backtracking으로는 얻을 수 없던, "상한 없이도 선형"인
 *   조합이다.
 * - 진짜 닫는 `>`를 문서 끝까지 못 찾는 경우(`'<script '.repeat(n)`처럼 완전히 안
 *   닫히는 입력)는 그 자체가 한 번의 `indexOf` 실패(문자열 끝까지 한 번 스캔하고 -1)로
 *   확정되고, 그 즉시 나머지 전체를 리터럴 텍스트로 처리하고 스캔을 끝낸다(더 이상 `<`를
 *   찾을 필요가 없다 — 남은 구간에 `>`가 없다는 게 이미 증명됐으므로) — 역시 O(n)이며,
 *   가장 짧게 끝나는 경로이기도 하다.
 * - `<script>`/`<style>`은 여는 태그의 `>`는 찾았지만 **닫는 태그(`</script>` 등)를
 *   문서 끝까지 못 찾은 경우** 예외적으로 나머지 전체를 리터럴로 남기지 않고 통째로
 *   버린다(일반 태그와 다른 처리) — 실제 브라우저는 `<script>` 시작 태그가 일단 완성되면
 *   "script data" 상태로 들어가 EOF까지의 내용을 스크립트 텍스트로 축적하고 실행을 시도할
 *   수 있어(시작 태그 자체가 미완성인 경우와 달리) 리터럴로 남기는 게 안전하지 않다고
 *   판단했다.
 *
 * **실측(2026-08-26, 이 알고리즘으로 교체 후)**: QA가 재현한 정확한 시나리오
 * (`'<script '.repeat(50000)`, 400KB, 닫는 `>` 전혀 없음)가 **1ms 미만**(네이티브
 * `String.indexOf`의 단일 선형 스캔이라 정규식 buffer 방식보다도 훨씬 빠르다).
 * 1.6MB(n=200000)도 수 ms대. `<!--` 반복형 공격도 동일 메커니즘(indexOf('-->', ...))으로
 * 동일하게 빠르다. 상세 수치는 `htmlSanitize.test.ts`의 성능 회귀 테스트 참고. 이전 두
 * 차례의 상수 조정(2000/20000 → 500/2000)에서 남아있던 "1초 근접" 문제와 그 조정이 낳은
 * 보안 우회 모두 이 알고리즘 교체로 함께 해소된다.
 */
import { escapeHtml } from '@/lib/mail/header-safe'

/** 허용 태그. REV-009 권고("h2/h3/p/ul/li/a[href] 정도")와 동일 — 속성은 `a`의 `href`만
 *  허용하고 나머지는 전부 버린다(class/style/on* 등 재생성 과정에서 자동 제거). */
const ALLOWED_TAGS = new Set(['h2', 'h3', 'p', 'ul', 'li', 'a'])

/** href에 허용하는 URL 스킴 — 화이트리스트 방식(fail-closed). `javascript:`/`data:`/
 *  `vbscript:` 등은 이 목록에 없으므로 전부 거부되고, href 자체가 버려져 `<a>`만 남는다. */
const SAFE_HREF_RE = /^(https?:|mailto:)/i

/** href 속성값 추출용 — 태그 하나의 attrs 문자열(이미 `indexOf`로 정확한 길이를 알고
 *  잘라낸 값)에서만 쓰이므로 길이 상한이 없어도 안전하다(중첩 수량자가 없는 단순
 *  대안(alternation) 패턴이라 backtracking 폭발 위험도 없다). */
const HREF_RE = /href\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'>]+))/i

/** 태그 이름 하나(`[a-zA-Z][a-zA-Z0-9]*`)를 정확히 `lastIndex` 위치에서만 매치하는
 *  sticky 정규식 — `<`/`</` 바로 다음이 유효한 태그 이름 시작인지 판정한다. */
const TAG_NAME_RE = /[a-zA-Z][a-zA-Z0-9]*/y

/** `<script`/`<style`(대소문자 무관, 단어 경계)를 정확히 `lastIndex` 위치에서만 매치하는
 *  sticky 정규식. */
const SCRIPT_STYLE_OPEN_RE = /<(script|style)\b/iy

/** `</script ...>`/`</style ...>` 닫는 태그를 `lastIndex` 이후에서 찾는다(대소문자
 *  무관). 항상 `lastIndex`를 명시적으로 설정한 뒤에만 호출하므로 `g` 플래그의 상태
 *  누적을 신경 쓸 필요가 없다. */
const CLOSE_SCRIPT_RE = /<\/script\s*>/gi
const CLOSE_STYLE_RE = /<\/style\s*>/gi

function extractSafeHref(attrs: string): string | null {
  const m = attrs.match(HREF_RE)
  if (!m) return null
  const raw = (m[1] ?? m[2] ?? m[3] ?? '').trim()
  if (!raw || !SAFE_HREF_RE.test(raw)) return null
  return raw
}

/** `from` 위치 이후에서 `</script>` 또는 `</style>`를 찾아, 그 태그가 끝나는 바로 다음
 *  인덱스를 반환한다(못 찾으면 -1). */
function findCloseTag(raw: string, from: number, tagName: 'script' | 'style'): number {
  const re = tagName === 'script' ? CLOSE_SCRIPT_RE : CLOSE_STYLE_RE
  re.lastIndex = from
  const m = re.exec(raw)
  return m ? m.index + m[0].length : -1
}

/**
 * LLM이 생성한 이메일 HTML을 화이트리스트 태그(`ALLOWED_TAGS`)만 남기고 나머지는
 * 벗겨낸다(태그 마크업만 제거 — 안의 텍스트는 보존한다. `script`/`style`만 예외로 내용째
 * 제거). 화이트리스트가 아닌 태그는 `on*=` 이벤트 핸들러를 포함한 속성 전부와 함께
 * 사라진다(속성 문자열을 복사하지 않고 태그를 완전히 새로 만들기 때문). `<a>`만 `href`
 * 속성을 살리되 http(s)/mailto 스킴만 허용하고, 그 외 속성은 전부 버린다.
 *
 * 정규식 `.replace()`가 아니라 포인터를 단조증가시키는 수동 선형 스캔이다 — 이유는 위
 * 파일 헤더 "## 알고리즘 설계" 참고(길이 상한 없이도 O(n) 보장 + 상한으로 인한 보안
 * 우회 원천 차단).
 */
export function sanitizeShareHtml(raw: unknown): string {
  if (typeof raw !== 'string') return ''

  const n = raw.length
  let out = ''
  let i = 0

  while (i < n) {
    const lt = raw.indexOf('<', i)
    if (lt === -1) {
      out += raw.slice(i)
      break
    }
    out += raw.slice(i, lt)

    // HTML 주석: 닫는 `-->`를 찾지 못하면(문서 끝까지 안 닫힘) 나머지 전체를 버린다 —
    // 주석은 어차피 실행되지 않으므로 리터럴로 남기든 버리든 안전하지만, 버리는 쪽이
    // 출력이 더 깔끔하고 원래 구현의 "주석은 항상 제거" 의도와도 일치한다.
    if (raw.startsWith('<!--', lt)) {
      const close = raw.indexOf('-->', lt + 4)
      if (close === -1) {
        i = n
        break
      }
      i = close + 3
      continue
    }

    // <script>/<style> 블록 — 여는 태그 자체가 안 닫히면(=> 문서 끝까지 시작 태그
    // 조차 완성되지 않음) 실제 브라우저도 script data 상태로 진입하지 못하므로
    // 일반 태그와 동일하게 리터럴로 안전하다. 반면 여는 태그는 완성됐는데 닫는
    // </script>/</style>를 끝까지 못 찾으면(브라우저가 EOF까지를 스크립트 내용으로
    // 축적·실행할 수 있어) 나머지 전체를 버린다.
    SCRIPT_STYLE_OPEN_RE.lastIndex = lt
    const openMatch = SCRIPT_STYLE_OPEN_RE.exec(raw)
    if (openMatch) {
      const tagName = openMatch[1].toLowerCase() as 'script' | 'style'
      const gt = raw.indexOf('>', lt + openMatch[0].length)
      if (gt === -1) {
        out += raw.slice(lt)
        i = n
        break
      }
      const closeEnd = findCloseTag(raw, gt + 1, tagName)
      if (closeEnd === -1) {
        i = n
        break
      }
      i = closeEnd
      continue
    }

    // 일반 태그: `<`/`</` 다음이 유효한 태그 이름으로 시작하지 않으면(예: `<3`, `<!doctype`,
    // `<>`) 태그로 취급하지 않고 `<` 한 글자만 리터럴로 남긴 뒤 바로 다음 위치부터 다시
    // 스캔한다(원래 정규식 버전이 이 위치에서 매치 실패 후 다음 위치로 넘어가던 것과
    // 동일한 동작).
    const isClosing = raw[lt + 1] === '/'
    const nameStart = isClosing ? lt + 2 : lt + 1
    TAG_NAME_RE.lastIndex = nameStart
    const nameMatch = TAG_NAME_RE.exec(raw)
    if (!nameMatch) {
      out += '<'
      i = lt + 1
      continue
    }

    const tagName = nameMatch[0].toLowerCase()
    const attrsStart = nameStart + nameMatch[0].length
    const gt = raw.indexOf('>', attrsStart)
    if (gt === -1) {
      // 문서 끝까지 닫는 `>`가 없다 — 어떤 파서도 이걸 완성된 태그로 인식할 수 없으므로
      // (EOF-in-tag) 나머지 전체를 리터럴 텍스트로 남기는 게 안전하다.
      out += raw.slice(lt)
      i = n
      break
    }

    if (!ALLOWED_TAGS.has(tagName)) {
      // 화이트리스트 밖 태그: 마크업만 제거(속성 포함 통째로 버림), 내용은 이어지는
      // 스캔에서 평문/다른 태그로 자연스럽게 처리된다.
      i = gt + 1
      continue
    }

    if (isClosing) {
      out += `</${tagName}>`
      i = gt + 1
      continue
    }

    if (tagName === 'a') {
      const attrs = raw.slice(attrsStart, gt)
      const href = extractSafeHref(attrs)
      out += href ? `<a href="${escapeHtml(href)}">` : '<a>'
    } else {
      out += `<${tagName}>`
    }
    i = gt + 1
  }

  return out
}
