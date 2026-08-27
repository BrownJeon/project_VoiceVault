/**
 * 사용자 데이터의 **파일시스템 레이아웃 계약** — 데이터 루트 상수와 경로 세그먼트 안전
 * 규칙을 한 곳에서 소유한다. `node:path` 외에는 아무것도 import하지 않는 잎(leaf) 모듈이라
 * 어느 계층에서든 순환 없이 참조할 수 있다.
 *
 * 왜 이 모듈이 생겼는가(REV-017 M-1·M-2):
 *
 * - **M-2**: task-017로 vault가 `users/<userId>/knowledge-vault/`로 옮겨오면서 녹음 원본과
 *   vault가 **같은 계정 폴더를 공유**하게 됐다("한 계정 = 한 디렉터리"). 그런데 데이터
 *   루트가 `storage.ts`와 `vault/paths.ts`에 각각 하드코딩돼 있어, 한쪽만 옮기면 두 데이터가
 *   조용히 갈라지는데도 아무 테스트가 깨지지 않았다. 이제 루트는 **여기 한 곳**에만 있고
 *   `USERS_ROOT`는 `FILES_ROOT`에서 파생되므로 어긋남 자체가 구조적으로 불가능하다.
 *
 * - **M-1**: 같은 부모를 공유하게 된 이상 한쪽만 경로 세그먼트를 검증하면 방어가 비대칭이
 *   된다(`vault/paths.ts`는 fail-closed, `storage.ts`는 fail-open이었다). 규칙을 여기 한 곳에
 *   두어 "한쪽만 완화돼 조용히 약해지는" 경로를 없앤다.
 */
import path from 'node:path'

/**
 * VoiceVault 데이터 루트. `storage.ts`가 절대경로를 하드코딩했던 이유 그대로다 — 실행 cwd는
 * `~/.node-local/voicevault`이지만(top-of-repo CLAUDE.md "빌드/실행" 절) 데이터는 고정
 * 위치에 있어야 한다(Obsidian이 vault를 열 수 있어야 하고, 백업·이관도 이 경로 기준).
 */
export const FILES_ROOT = '/home/brownjeon/NFS/homes/brownjeon/project/files/voicevault'

/**
 * 계정별 데이터 루트. 이 아래 `<userId>/`가 한 계정의 모든 파일을 담는다:
 *
 * ```
 * <USERS_ROOT>/<userId>/
 * ├── recordings/<recordingId>/original.*   ← storage.ts
 * └── knowledge-vault/                      ← vault/paths.ts
 * ```
 *
 * `FILES_ROOT`에서 **파생**시키는 것이 핵심이다 — 두 모듈이 각자 리터럴을 들고 있으면
 * 어긋날 수 있지만, 파생이면 루트를 옮길 때 둘이 항상 함께 움직인다.
 */
export const USERS_ROOT = path.join(FILES_ROOT, 'users')

/**
 * 경로 세그먼트(디렉터리·파일명 구성요소)로 쓰기에 안전한 문자열인지 판정하는 **단일 규칙**.
 *
 * 화이트리스트 방식이다 — 블랙리스트(`..`·`/` 등을 골라 막기)는 새 우회가 계속 생긴다.
 * 이 하나로 다음이 전부 거부된다: 빈 문자열, `.`/`..`, 경로 구분자(`/`·`\`), 절대경로,
 * 널바이트·제어문자, 공백, 후행 개행, 비ASCII(유니코드 정규화 변종 포함), 64자 초과.
 *
 * 근거: 경로에 들어가는 값은 전부 Prisma가 발급한 id다(`prisma/schema.prisma`의
 * `@id @default(cuid())` — `User.id`·`Recording.id`·`KnowledgeSource.id` 등). 운영 데이터의
 * 실제 값도 `cmtapzra80000w175bboprajx` 형태(소문자+숫자 25자)임을 직접 확인했다. cuid·cuid2·
 * uuid 어느 쪽이든 `[A-Za-z0-9_-]` 안에 들어간다. **다만 그 사실에만 의존하지 않는다** —
 * 이 규칙의 목적은 id 생성 방식이 무엇으로 바뀌든 경로로 쓰기 전에 형태를 독립적으로
 * 강제하는 것이다.
 *
 * 길이 상한 64: cuid 25자·uuid 36자를 넉넉히 덮으면서 비정상 입력이 ENAMETOOLONG 같은
 * 모호한 실패로 번지는 것을 막는다.
 *
 * 정규식 주의: JS의 `$`는 (`m` 플래그가 없으면) 문자열 끝에서만 매치하므로 Python과 달리
 * 후행 개행(`"abc\n"`)을 통과시키지 않는다 — 테스트가 이를 회귀 고정한다.
 */
const SAFE_PATH_SEGMENT_PATTERN = /^[A-Za-z0-9_-]{1,64}$/

export function isSafePathSegment(value: unknown): value is string {
  return typeof value === 'string' && SAFE_PATH_SEGMENT_PATTERN.test(value)
}

/**
 * 경로 세그먼트를 검증한다. **부적합하면 조용히 통과시키거나 정규화하지 않고 예외를 던진다**
 * — 조용한 폴백은 "엉뚱한 계정 디렉터리에 쓰기/지우기"라는 최악의 결과를 만들 수 있어,
 * 실패는 항상 눈에 보이는 쪽(fail-closed)으로 처리한다.
 */
export function assertSafePathSegment(value: string, label: string): string {
  if (!isSafePathSegment(value)) {
    throw new Error(`[dataPaths] 경로에 사용할 수 없는 ${label}입니다: ${JSON.stringify(value)}`)
  }
  return value
}
