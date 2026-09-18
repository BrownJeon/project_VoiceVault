/**
 * 전사 세그먼트 **수정 가능 조건**의 단일 출처 — task-038 P0에서 기존 두 벌을 여기로 모았다.
 *
 * 이전에는 `MAX_SEGMENT_TEXT_CHARS`가 PATCH 라우트와 `TranscriptEditor`에 각각 하드코딩돼
 * 있었고, 상태 게이트(`EDITABLE_STATUSES`)는 라우트에만 있었다. 교정 일괄 적용 라우트가
 * **세 번째 복사본**이 되는 것을 막는 것이 이 모듈의 목적이다. 특히 상태 게이트는 검출
 * 시작 라우트와 적용 라우트가 같은 규칙을 공유해야 한다 — 두 게이트가 어긋나면
 * *검출은 되는데 적용이 409* 라는 조합이 조용히 생긴다.
 *
 * 순수 모듈이다(DB·React·node 내장 없음) — 클라이언트 컴포넌트가 import해도 안전하다.
 */

/** `TranscriptSegment.text`는 `@db.Text`(65,535 **바이트** — 한글 UTF-8 3바이트 기준 약
 *  21,800자)라 상한 없이 받으면 strict MySQL에서 500이 난다(task-011 [MEDIUM] 항목5 전례).
 *  세그먼트 하나는 원래 한 발화 단위라 5,000자면 정정 용도로 충분하고도 남는다. */
export const MAX_SEGMENT_TEXT_CHARS = 5_000

/**
 * 세그먼트 수정을 허용하는 녹음 상태.
 *
 * ⚠️ **이 집합은 설계 문서와 글자 그대로 일치하지 않는다 — 되돌리기 전에 이 주석을 읽을 것.**
 * task-015 analyst 설계의 §4-2는 게이트를 "`status ∈ {TRANSCRIBED, ANALYZED}`가 아니면 409"로
 * 적었지만, 같은 문서 §4-3은 "분석 실행 중 수정은 차단하지 않는다(`status === 'ANALYZING'`이면
 * UI 안내만)"고 명시한다. 두 조항을 동시에 구현할 수 없어, **제3의 근거인 AC-10**으로 재정했다 —
 * AC-10이 409 대상으로 열거한 것은 `TRANSCRIBING`/`UPLOADED`/`progressPct<100`뿐이고 `ANALYZING`은
 * 없다. 즉 §4-2의 열거가 오기(誤記)이고 §4-3+AC-10이 실제 의도라는 결론이다(Leader 승인,
 * 2026-08-27 — task-015 "Developer 진행 기록 — IMP-002/002b" 및 Analyst §4-2 정정 주석 참조).
 *
 *  - `UPLOADED`/`TRANSCRIBING`: 파이프라인이 세그먼트를 쓰는 중이라 경합 금지(§4-2·AC-10).
 *  - `FAILED`: 전사가 완결되지 않았다 — 고칠 대상 자체가 신뢰할 수 없는 중간 산출물이라
 *    보수적으로 막는다(두 문서 모두 언급이 없어 developer가 정하고 Leader가 승인한 부분).
 *  - `ANALYZING`: **허용한다**(§4-3). 분석 라우트는 시작 시점에 세그먼트를 이미 메모리로
 *    읽었고 그때의 `contentVersion`을 스탬프하므로, 도중에 수정이 커밋되면 완료된 분석이
 *    정의상 stale로 판정된다 — 락으로 막지 않아도 정합성이 성립한다.
 */
export const EDITABLE_STATUSES = new Set(['TRANSCRIBED', 'ANALYZING', 'ANALYZED'])

/**
 * 저장 직전 정규화 — NFC 정규화 후 양끝 공백 제거.
 *
 * NFC는 `context/route.ts`의 `nfcOrNull` 전례를 따라 저장 시점에 적용한다 — 같은 한글이
 * 자모 분리형(NFD)으로 들어오면 이후 검색·매칭에서 다른 문자열이 된다. 교정 경로에서는
 * 이것이 특히 중요하다: `resolveSpan`이 NFC 기준으로 위치를 찾으므로 저장본이 NFD면
 * 검출된 `original`을 영원히 못 찾는다.
 */
export function normalizeSegmentText(raw: string): string {
  return raw.normalize('NFC').trim()
}
