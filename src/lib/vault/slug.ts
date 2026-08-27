/**
 * Obsidian vault 파일명/태그 안전화 공용 유틸 — task-005 analyst 산출물1(`slugTag`)·
 * 산출물4(`slugFile`) 스펙 그대로. 노트(`noteBuilder.ts`)·MOC(`mocBuilder.ts`)·
 * `.base`(`baseBuilder.ts`)·연결 링크가 전부 이 모듈을 공유해야 basename이 일치한다
 * (analyst "Developer 인계 요점 ①" — 불일치 시 위키링크가 끊긴다).
 *
 * `slugFile`은 경로 탈출 방지의 1차 방어선이기도 하다: 경로 구분자를 공백으로 치환하므로
 * 결과 문자열은 절대 경로 구분자를 포함할 수 없고, 양끝 마침표 제거로 순수 `..`/`.`
 * 세그먼트도 만들어낼 수 없다(둘 다 제거 후 빈 문자열이 되어 `untitled`로 폴백). 2차
 * 방어선은 `paths.ts`의 `resolveVaultPath`(path.resolve 후 prefix 검증) — developer.md
 * 지시대로 이중 안전장치를 둔다.
 */
import { isSafePathSegment } from '@/lib/dataPaths'


/**
 * Obsidian 태그 세그먼트 안전화. 허용 문자: 유니코드 문자·숫자·언더스코어·하이픈.
 * 네임스페이스 구분자(슬래시)는 호출측이 `slugTag(namespace)/slugTag(name)`처럼
 * 세그먼트별로 조합하므로 이 함수 자체는 처리하지 않는다.
 *
 * 알고리즘(analyst 산출물1 그대로): NFC 정규화 → trim → 내부 공백 연속을 하이픈 1개로 →
 * 문자·숫자·언더스코어·하이픈 외 문자 제거 → 하이픈 연속 축약 → 양끝 하이픈 제거 →
 * ASCII 대문자만 소문자화(한글 무관) → 결과가 빈 문자열이면 `''`(호출측이 태그 생략) →
 * 전부 숫자면 `t-` 접두.
 */
export function slugTag(input: string): string {
  let s = input.normalize('NFC').trim()
  s = s.replace(/\s+/g, '-')
  s = s.replace(/[^\p{L}\p{N}_-]/gu, '')
  s = s.replace(/-+/g, '-')
  s = s.replace(/^-+|-+$/g, '')
  s = s.replace(/[A-Z]/g, (c) => c.toLowerCase())
  if (s.length === 0) return ''
  if (/^[0-9]+$/.test(s)) return `t-${s}`
  return s
}

// 금지문자(파일시스템 공용): 슬래시·역슬래시·콜론·별표·물음표·큰따옴표·꺾쇠·파이프.
const FORBIDDEN_PUNCTUATION = ['/', '\\', ':', '*', '?', '"', '<', '>', '|']
// Obsidian 링크를 깨뜨리는 문자: 샵·캐럿·대괄호.
const FORBIDDEN_OBSIDIAN = ['#', '^', '[', ']']
const FORBIDDEN_SET = new Set([...FORBIDDEN_PUNCTUATION, ...FORBIDDEN_OBSIDIAN])
const MAX_SLUG_FILE_CODEPOINTS = 60

/** 금지문자·제어문자(코드포인트 31 이하)를 공백으로 치환한다 — 정규식 이스케이프 실수로
 *  제어문자가 리터럴로 섞여 들어가는 사고를 피하기 위해 코드포인트 순회로 구현한다. */
function blankForbiddenChars(input: string): string {
  let out = ''
  for (const ch of input) {
    const cp = ch.codePointAt(0) ?? 0
    if (cp <= 31 || FORBIDDEN_SET.has(ch)) {
      out += ' '
    } else {
      out += ch
    }
  }
  return out
}

/**
 * 파일/폴더명 안전화(analyst 산출물4). 금지문자(`/ \ : * ? " < > |` + Obsidian 링크 파괴
 * 문자 `# ^ [ ]` + 제어문자)를 공백으로 치환 → 공백 연속 축약 → trim → 양끝 `.` 제거
 * (숨김파일·Windows 호환, 이 단계에서 `..`/`.` 전용 세그먼트가 제거됨) → 60 코드포인트
 * 초과 시 절단 후 재trim → 빈 문자열이면 `untitled`.
 */
export function slugFile(input: string): string {
  let s = input.normalize('NFC')
  s = blankForbiddenChars(s)
  s = s.replace(/\s+/g, ' ')
  s = s.trim()
  s = s.replace(/^\.+|\.+$/g, '')

  const chars = Array.from(s)
  if (chars.length > MAX_SLUG_FILE_CODEPOINTS) {
    s = chars.slice(0, MAX_SLUG_FILE_CODEPOINTS).join('')
    s = s.trim()
    s = s.replace(/^\.+|\.+$/g, '')
  }

  return s.length === 0 ? 'untitled' : s
}

/**
 * DB가 발급한 id(cuid 등)를 파일 경로 세그먼트에 직접 이어붙이기 전에 검증한다 —
 * Reviewer REV-005 [MEDIUM] 대응. `title`/`name` 같은 사람이 입력한 값은 `slugFile`이
 * 안전화하지만, `recordingId`/`knowledgeSourceId`/`notebookId`처럼 "값 자체가 이미
 * 안전한 문자만으로 구성된다"는 불변식에 기대어 그대로 붙이는 id들은 그 불변식이
 * 깨지는 순간 방어가 0중이 된다(현재는 Prisma `@default(cuid())`뿐이라 실공격 경로가
 * 없지만, `buildRecordingNote`/`buildMocContent` 등은 export된 순수 함수라 향후 다른
 * 호출부·외부 연동(Phase 5 KnowledgeSource 등)에서 이 전제가 깨질 수 있다는 것이
 * Reviewer 지적). 위반 시 조용히 잘라내지 않고 예외를 던져 호출측이 잘못된 id로 파일을
 * 쓰는 일을 막는다.
 *
 * REV-017 M-1 — 판정 규칙은 `@/lib/dataPaths`의 `isSafePathSegment`가 단독 소유한다(예전에는
 * 같은 정규식이 이 파일·`vault/paths.ts`·(무검증이던) `storage.ts` 세 곳에 흩어져 있었다).
 * 이 방향의 의존(slug → dataPaths)이 중요하다: 반대로 `paths.ts`가 `slug.ts`를 참조했다면
 * "파일명 미화가 목적인 모듈의 규칙이 완화되면 루트 방어까지 약해진다"는 우려가 성립했지만,
 * 규칙을 **경로 세그먼트 안전성만 담당하는 잎 모듈**로 끌어올렸으므로 그 우려는 해소된다.
 * 부수 효과로 64자 상한이 이 함수에도 적용된다 — 대상 id는 전부 cuid(25자)라 영향 없다.
 */
export function assertSafeIdSegment(id: string, label = 'id'): string {
  if (!isSafePathSegment(id)) {
    throw new Error(`[vault] 안전하지 않은 ${label} 값이라 경로에 사용할 수 없습니다: ${JSON.stringify(id)}`)
  }
  return id
}

/**
 * 같은 부모 스코프(사용자의 전체 노트북, 또는 전체 SmartCollection) 안에서 `slugFile(name)`이
 * 충돌하는 항목들을 결정적으로 개명한다(analyst 산출물4 "노트북 폴더 slug 충돌" — 전체
 * slug 집합을 계산해 판정하므로 입력이 같으면 결과가 항상 같다). 충돌한 항목만
 * `<slug>-<id 앞 6자>`로 바뀌고, 나머지는 원래 slug를 그대로 쓴다.
 *
 * `mocBuilder`(노트북 폴더명 = MOC 파일명)와 `baseBuilder`(`.base` 파일명)가 공유한다.
 */
export function resolveSlugCollisions<T extends { id: string; name: string }>(items: T[]): Map<string, string> {
  const bySlug = new Map<string, T[]>()
  for (const item of items) {
    const slug = slugFile(item.name)
    const group = bySlug.get(slug)
    if (group) group.push(item)
    else bySlug.set(slug, [item])
  }

  const result = new Map<string, string>()
  for (const [slug, group] of bySlug) {
    if (group.length === 1) {
      result.set(group[0].id, slug)
      continue
    }
    for (const item of group) {
      // id는 slugFile을 거치지 않으므로(사람이 읽는 이름이 아니라 DB cuid) 별도로 안전한
      // 경로 세그먼트인지 검증한다 — Reviewer REV-005 [MEDIUM].
      result.set(item.id, `${slug}-${assertSafeIdSegment(item.id, 'id').slice(0, 6)}`)
    }
  }
  return result
}
