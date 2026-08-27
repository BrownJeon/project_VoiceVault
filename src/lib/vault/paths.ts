/**
 * Obsidian vault 루트(**계정별**) + 경로 탈출 방지 2차 방어선.
 *
 * `storage.ts`(`FILES_ROOT`)와 동일한 이유로 절대경로를 하드코딩한다 — 실행 cwd는
 * `~/.node-local/voicevault`이지만(top-of-repo CLAUDE.md "빌드/실행" 절) vault는 고정
 * 위치에 있어야 Obsidian이 열 수 있다 — cwd 상대경로에 의존하지 않는다.
 *
 * 2026-08-27 위치 변경 ①(task-016): `VoiceVault/knowledge-vault/`(소스 트리 안) →
 * `files/voicevault/knowledge-vault/`(원본 음성과 같은 데이터 루트). vault는 런타임에
 * 쌓이는 **데이터**이지 소스가 아니라서, 원본 음성(`FILES_ROOT`)과 같은 곳에 둬야
 * 백업·이관·용량 관리가 한 덩어리로 움직인다.
 *
 * 2026-08-27 위치 변경 ②(task-017, 이 파일의 현재 형태): 전 계정 공용 단일 루트 →
 * `files/voicevault/users/<userId>/knowledge-vault/`. 원본 음성이 이미
 * `users/<userId>/recordings/`에 있으므로 vault도 같은 계정 폴더에 넣으면 한 계정의
 * 데이터가 디렉터리 하나로 모인다(계정 삭제·이관·용량 산정이 그 하나로 끝난다).
 * task-005 analyst 전제 ①이 예고한 "루트만 한 단계 추가" 확장이며, 모든 경로가 이미
 * vault 루트 기준 상대경로라 루트 계산 지점만 바뀐다.
 *
 * ⚠️ **이 변경으로 경로에 처음으로 변수(`userId`)가 들어왔다.** 이전까지 루트는 고정
 * 상수라 `resolveVaultPath`의 prefix 검사만으로 충분했지만, 이제 `userId`가 경로
 * 구성요소이므로 루트를 **계산하기 전에** 반드시 검증해야 한다 — `path.resolve`/
 * `path.join`은 `..`를 정규화해 상위로 올라가고, 특히 `path.resolve`는 절대경로
 * 세그먼트를 만나면 앞선 인자를 통째로 **버린다**. 검증을 사후(resolve 후 prefix 비교)로
 * 미루면 "다른 계정 디렉터리로 이동"은 prefix 검사를 그대로 통과하므로 잡히지 않는다.
 */
import path from 'node:path'
import { USERS_ROOT, isSafePathSegment } from '@/lib/dataPaths'

// REV-017 M-2 — `USERS_ROOT`를 여기서 다시 선언하지 않고 `@/lib/dataPaths`에서 가져온다.
// 예전에는 이 파일과 `storage.ts`가 각자 루트 리터럴을 들고 있어, 한쪽만 옮기면 녹음과
// vault가 조용히 갈라지는데도 아무 테스트가 깨지지 않았다. 이제 루트는 한 곳에만 있다.
export { USERS_ROOT }

/** 계정 폴더 안에서 vault가 차지하는 하위 디렉터리 이름(형제: `recordings/`). */
const VAULT_DIR_NAME = 'knowledge-vault'

/**
 * 경로 구성요소로 쓰기에 안전한 `userId`인지 검증한다. **부적합하면 조용히 통과시키거나
 * 정규화하지 않고 예외를 던진다** — 조용한 폴백은 "엉뚱한 계정 디렉터리에 쓰기"라는
 * 최악의 결과를 만들 수 있어, 실패는 항상 눈에 보이는 쪽(fail-closed)으로 처리한다.
 *
 * REV-017 M-1 — 판정 규칙(`isSafePathSegment`)은 `@/lib/dataPaths`가 단독 소유한다.
 * `storage.ts`(녹음 원본)와 이 파일(vault)이 이제 같은 `users/<userId>/` 부모를 공유하므로
 * 두 곳의 규칙이 갈라지면 한쪽만 완화됐을 때 조용히 약해진다. 함수와 에러 메시지는 vault
 * 문맥을 유지하기 위해 여기 남기되, **판정 자체는 위임**한다.
 *
 * 이 하나로 다음이 전부 거부된다: 빈 문자열, `.`/`..`, 경로 구분자(`/`·`\`), 절대경로,
 * 널바이트·제어문자, 공백, 후행 개행, 비ASCII(유니코드 정규화 변종 포함), 64자 초과.
 */
export function assertSafeUserId(userId: string): string {
  if (!isSafePathSegment(userId)) {
    throw new Error(`[vault] 경로에 사용할 수 없는 userId입니다: ${JSON.stringify(userId)}`)
  }
  return userId
}

/**
 * 해당 계정의 vault 루트 절대경로 — `<USERS_ROOT>/<userId>/knowledge-vault`.
 *
 * `assertSafeUserId`가 이미 경로 구분자·`..`를 배제하므로 `path.join`이 상위로 새어나갈
 * 수 없지만, 루트 계산은 이 파일의 모든 방어가 딛고 서는 바닥이므로 결과가 실제로
 * `USERS_ROOT` 아래인지 한 번 더 확인한다.
 *
 * ⚠️ 이 2차 검사의 실효 범위는 좁다(REV-017 L-1 — Reviewer 실측). 잡아내는 것은
 * `USERS_ROOT` **위로** 올라가는 경우뿐이고, `userA/../victim`(계정 간 횡이동)이나
 * `/etc`(`path.join`은 `path.resolve`와 달리 절대경로 세그먼트를 버리지 않아
 * `users/etc/…`가 된다)는 **이 검사를 통과한다**. 계정 간 횡이동을 실제로 막는 것은
 * `assertSafeUserId` 하나뿐이므로, 검증을 뒤로 미루거나 완화하면 안 된다.
 */
export function getVaultRoot(userId: string): string {
  const root = path.join(USERS_ROOT, assertSafeUserId(userId), VAULT_DIR_NAME)
  if (!root.startsWith(`${USERS_ROOT}${path.sep}`)) {
    throw new Error(`[vault] vault 루트가 사용자 데이터 루트를 벗어났습니다: ${JSON.stringify(userId)}`)
  }
  return root
}

/**
 * 해당 계정의 vault 루트 하위 경로만 만들어내는 방어적 resolver — developer.md 지시
 * ("경로 탈출 방지가 최우선")에 따른 2차 안전장치. `slugFile`(1차 방어)이 이미 세그먼트
 * 안에 경로 구분자·`..`/`.` 단독 세그먼트를 만들 수 없게 하지만, 상위 계층의 실수(예:
 * slug를 거치지 않은 원본 문자열을 실수로 전달)를 가정해 여기서도 최종 절대경로를 검증한다.
 *
 * 검증 순서가 중요하다: `userId`는 `getVaultRoot` 안에서 **먼저** 검증되고, 그 뒤에야
 * `segments`가 resolve된다. 반대 순서라면 `userId`로 다른 계정에 진입한 뒤의 경로도
 * "루트 아래"라서 prefix 검사를 통과해버린다.
 */
export function resolveVaultPath(userId: string, ...segments: string[]): string {
  const root = getVaultRoot(userId)
  const resolved = path.resolve(root, ...segments)
  const rootWithSep = root.endsWith(path.sep) ? root : `${root}${path.sep}`
  if (resolved !== root && !resolved.startsWith(rootWithSep)) {
    throw new Error(`[vault] 경로 탈출 시도 차단: ${segments.join('/')}`)
  }
  return resolved
}
