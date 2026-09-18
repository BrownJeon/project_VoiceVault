/**
 * 교정 항목의 **위치 판정 단일 출처**(task-038 P0).
 *
 * `ProofreadSuggestion`은 위치를 `(segmentId, charOffset, original)`로 들고 있는데,
 * 검출 시점과 적용 시점 사이에 사용자가 같은 세그먼트를 직접 고칠 수 있다. 그래서
 * "이 항목을 지금 적용할 수 있는가"의 판정이 **세 곳**에서 필요하다:
 *
 *  · **러너**(검출 시) — LLM이 준 `original`이 실제로 그 세그먼트에 있는지. 없으면 환각이라 폐기.
 *  · **일괄 적용 라우트**(적용 시) — 재검증. `ok:false`면 그 항목을 건너뛰고 사유를 응답에 싣는다.
 *  · **패널**(표시 시) — 적용 불가 항목을 흐리게 하고 선택 불가로 둔다.
 *
 * 이 판정이 두 벌이 되면 **화면에서는 적용 가능한데 서버는 조용히 건너뛰는** 상태가 생긴다
 * (`refundReasonFor` 단일 출처와 같은 계열의 결합이다). 그래서 순수 함수 하나로 고정한다.
 */

export type SpanResolution = { ok: true; start: number } | { ok: false; reason: 'NOT_FOUND' | 'AMBIGUOUS' }

/**
 * `segmentText` 안에서 `original`의 실제 시작 오프셋을 판정한다.
 *
 * ① `charOffset` 위치가 정확히 일치하면 그 자리를 쓴다(가장 흔한 경로).
 * ② 아니면 전체 출현 횟수를 센다 — **정확히 1회**면 그 위치로 이동한다. 사용자가 같은
 *    세그먼트의 **앞쪽**을 고쳐 오프셋만 밀린 흔한 경우를 살려내기 위한 것이다. 0회면
 *    `NOT_FOUND`(대상이 사라졌다), 2회 이상이면 `AMBIGUOUS`(어느 것인지 단정할 수 없다 —
 *    잘못 고르면 사용자가 지목하지 않은 자리를 조용히 바꾼다).
 *
 * 비교 전 양쪽을 **NFC 정규화**한다. 저장 경로(`normalizeSegmentText`)가 NFC를 쓰므로
 * 정상 데이터는 이미 NFC지만, LLM 응답과 레거시 행은 NFD일 수 있다 — 같은 한글이
 * 자모 분리형으로 들어오면 `indexOf`가 영원히 못 찾는다.
 *
 * **오프셋은 NFC 정규화된 문자열 기준이다.** 적용 라우트도 같은 정규화를 거친 텍스트에
 * splice하므로 두 좌표계가 어긋나지 않는다.
 */
export function resolveSpan(segmentText: string, original: string, charOffset: number): SpanResolution {
  const text = typeof segmentText === 'string' ? segmentText.normalize('NFC') : ''
  const needle = typeof original === 'string' ? original.normalize('NFC') : ''
  if (needle.length === 0) return { ok: false, reason: 'NOT_FOUND' }

  // ① 주어진 오프셋이 그대로 맞는가.
  if (Number.isInteger(charOffset) && charOffset >= 0 && text.startsWith(needle, charOffset)) {
    return { ok: true, start: charOffset }
  }

  // ② 유일 출현이면 그 자리로 이동. 겹치는 출현(예: "aa" in "aaa")도 각각 센다 — 유일성
  //    판정이 목적이므로 겹침을 건너뛰면 실제보다 적게 세어 AMBIGUOUS를 놓친다.
  const first = text.indexOf(needle)
  if (first === -1) return { ok: false, reason: 'NOT_FOUND' }
  if (text.indexOf(needle, first + 1) !== -1) return { ok: false, reason: 'AMBIGUOUS' }
  return { ok: true, start: first }
}
