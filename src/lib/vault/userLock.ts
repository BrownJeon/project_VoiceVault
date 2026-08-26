/**
 * 사용자(또는 임의 키) 단위 async 직렬화 큐 — Reviewer REV-005 [HIGH] 대응.
 *
 * `mocBuilder`/`baseBuilder`의 "조회(DB 스냅샷) → 전량 쓰기 → 디렉터리 스윕" 시퀀스는
 * `writeFileIfChanged`의 tmp+rename 덕에 파일 하나 단위로는 원자적이지만, 시퀀스
 * 전체를 감싸는 락이 없으면 같은 userId에 대한 두 호출이 겹칠 때 늦게 끝난 호출이
 * stale 스냅샷 기준으로 "고아 파일"을 오판해, 다른 호출이 그 사이 막 써놓은 정상
 * 파일을 삭제할 수 있다(예: 노트북 X 생성 직후 노트북 Y 생성 — Y의 MOC가 삭제될 수
 * 있음). `noteBuilder(recordingId)`가 매 Analysis DONE마다 `mocBuilder(userId)`를
 * 함께 호출하도록 확장한 뒤로 이 race window가 더 넓어졌다는 것이 Reviewer 지적.
 *
 * 여기서는 같은 key에 대한 호출을 프로세스 안에서 순차 실행되도록 프라미스 체이닝으로
 * 직렬화한다 — `mocBuilder`/`baseBuilder` 본문 전체를 이 락으로 감싸면, 어떤 경로로
 * 호출되든(라우트 직접 호출이든 `noteBuilder()` 내부 호출이든) 같은 userId에 대해서는
 * 항상 한 번에 하나만 "조회→쓰기→스윕"을 수행하게 되어 stale 스냅샷 문제가 구조적으로
 * 사라진다.
 *
 * **프로세스 로컬 한계**: `ecosystem.config.js`가 Next.js를 `instances: 1`(클러스터
 * 아님)로 기동하므로 이 in-memory 큐만으로 현재 배포 토폴로지에서는 충분하다. 향후
 * 다중 인스턴스로 스케일아웃하면 이 락은 인스턴스 간 공유되지 않으므로 파일 락
 * (`proper-lockfile` 등) 또는 DB 기반 락으로 교체해야 한다 — Reviewer가 남긴 장기 과제.
 */

const queues = new Map<string, Promise<unknown>>()

/** 같은 `key`에 대한 `fn` 호출들을 순차 실행한다. 서로 다른 key는 완전히 독립적으로
 *  동시 실행된다(예: `moc:userA`와 `moc:userB`는 서로 기다리지 않음). 앞선 호출이
 *  실패(reject)해도 뒤 호출은 정상적으로 자기 차례에 실행된다 — 한 사용자의 일시적
 *  오류가 다른 대기 작업을 영구히 막지 않게 하기 위함. */
export function withUserLock<T>(key: string, fn: () => Promise<T>): Promise<T> {
  const previousTail = queues.get(key) ?? Promise.resolve()
  const result = previousTail.catch(() => undefined).then(fn)

  // 맵에 남기는 tail은 실패를 삼켜야 한다 — 그렇지 않으면 아무도 await하지 않는
  // 프라미스가 거부돼 Node의 unhandledRejection 경고를 유발한다. 호출자에게는
  // 원본 `result`를 그대로 반환해 실제 에러가 정상적으로 전파되도록 한다.
  const tail = result.catch(() => undefined)
  queues.set(key, tail)

  // 메모리 누수 방지 — 이 호출이 큐의 마지막 항목인 채로 끝났으면 정리한다(그 사이
  // 다른 호출이 같은 key로 새 tail을 심어놨으면 그건 건드리지 않는다).
  tail.finally(() => {
    if (queues.get(key) === tail) queues.delete(key)
  })

  return result
}
