/**
 * 교정 묶음 계획 — task-038 P0. 전사를 **글자 예산 + 세그먼트 개수 상한**으로 쪼개고, 각
 * 묶음의 앞뒤에 *보고 대상이 아닌* 문맥 세그먼트를 덧붙인다.
 *
 * ## 왜 겹치지 않게 쪼개고 문맥을 따로 두는가
 *
 * 묶음을 겹치게 만들면(sliding window) 같은 오인식이 두 묶음에서 보고되어 중복 제거 로직이
 * 필요해진다. 대신 **보고 대상은 전 구간에서 정확히 한 번씩만** 등장하게 하고, 판단에 필요한
 * 앞뒤 문맥은 `(문맥)` 접두어를 붙여 "판단에만 쓰고 보고하지 말라"고 프롬프트가 지시한다
 * → 중복 제거 로직 자체가 필요 없어진다. 문맥 줄을 물고 온 항목은 서버가 `seg` 범위 검증으로
 * 폐기한다(번호가 붙지 않으므로 애초에 참조할 번호가 없다).
 *
 * ## 왜 순수 모듈인가
 *
 * **시작 라우트가 과금 `quantity`(=묶음 수)를, 러너가 실제 호출 계획을 각각 만들어야 한다.**
 * 두 벌이 되면 청구한 묶음 수와 실제 호출 수가 **조용히** 어긋난다(예외도 타입 오류도 나지
 * 않는다). 그래서 같은 함수를 두 번 호출해 같은 결과를 얻는 것이 이 모듈의 존재 이유다.
 *
 * 줄 렌더 함수(`renderTargetLine`/`renderContextLine`)도 여기 있다 — 글자 예산의 정의가
 * "렌더된 줄의 길이"이므로(아래 상수 주석) 예산과 렌더가 분리되면 예산이 프롬프트 크기를
 * 대변하지 못한다. `proofreadPrompt.ts`가 이 함수를 import한다(반대 방향이면 순환이 된다).
 */
import { formatTimestamp } from '@/lib/ai/promptBuilder'

/**
 * 한 묶음의 **보고 대상 줄 렌더 길이 합** 상한(자).
 *
 * "무엇의 3,000자인가"가 중요하다 — **원문이 아니라 렌더된 줄**(`N| [HH:MM:SS] 화자: text` +
 * 개행)의 합이다(analyst §8-B-1). 예산의 목적은 *프롬프트 크기 → 타임아웃 예산*을 묶는 것이고
 * 모델이 읽는 것은 원문이 아니라 렌더된 줄이다. 원문 기준으로 재면 주짓수 수업처럼 세그먼트
 * 원문이 12자인 전사에서 원문 3,000자 = 렌더 ≈ 8,500자가 되어 예산이 프롬프트 크기를
 * 대변하지 못한다.
 *
 * 실측: 세그먼트가 짧은 대화형에서는 아래 개수 상한이 늘 먼저 걸려 이 예산이 발동하지 않고,
 * 세그먼트가 긴 강의형(p50 19~30자)에서만 발동한다. 그때 묶음 본문 최대 ≈ 3,190자 →
 * 프롬프트 ≈ 5,560자가 **전 녹음의 프롬프트 상한**이다(1차 예산 759초, 천장 1,140초 아래).
 */
export const PROOFREAD_BATCH_CHAR_BUDGET = 3_000

/**
 * 한 묶음의 보고 대상 세그먼트 개수 상한.
 *
 * **계획서 초안은 40이었고 Leader가 64로 판정했다**(task-038 §7). 근거:
 *  · 사용자가 확정한 표는 단가를 "묶음당 1 VVT"로 못 박으면서 같은 줄에 **"35분 녹음 ≈ 8 VVT"**
 *    를 적었다. 실측(488·524·536세그먼트 3건)에서 40은 13~14 VVT로 그 기대의 1.6~1.75배다 —
 *    40을 유지하는 것이 오히려 사용자가 승인한 숫자를 배신한다. **64에서 8~9 VVT로 기대치에
 *    놓인다**(35분 ≈ 8~9 VVT).
 *  · 계획서가 스스로 적은 "묶음당 프롬프트 ≈ 5k자"도 64에서만 실현된다. 40에서는 고정
 *    오버헤드 2,374자가 프롬프트의 50~85%를 차지해 호출 한 번이 "지시문만 읽고 12줄 검사"가
 *    된다. 같은 35분에 M4가 읽는 총 글자수가 64에서 23~27% 적다.
 *  · 40의 원래 목적("수백 줄이 들어와 번호 매핑이 흐려지는 것 방지")은 64에서도 지켜진다 —
 *    64줄은 "수백 줄"이 아니고, 서버의 `seg` 범위 검증과 `resolveSpan` 폐기가 환각 번호를 막는다.
 */
export const PROOFREAD_BATCH_MAX_SEGMENTS = 64

/**
 * 묶음당 항목 수 상한. 스키마(`PROOFREAD_SCHEMA.items.maxItems`)와 서버 절단이 **같은 상수를
 * 공유**한다 — 값이 갈라지면 ajv가 먼저 거부해 헛재시도가 난다(`mindmapPrompt.ts` 관례).
 *
 * 계획서 초안은 8이었으나 Analyst 실측으로 10을 채택했다: 오인식 후보를 표시하며 정독한 결과
 * 64세그 창당 평균 6.1~6.6건, **최대 9~13건**(기술 설명 구간에 군집)이다. 8로 두면 세 건 중
 * 두 건에서 군집 묶음이 잘려 **진짜 오인식이 조용히 누락**되고, 재검사해도 같은 텍스트라
 * 같은 자리에서 또 잘린다.
 */
export const PROOFREAD_MAX_ITEMS_PER_BATCH = 10

/** 묶음 앞뒤에 덧붙이는 문맥 세그먼트 수(보고 대상 아님). 실측 근거: 영향 범위가 묶음의
 *  양끝 2줄씩(64줄 중 4줄, 6%)뿐이고 오인식 판단은 절 단위라 1~2줄로 충분했다. 올려야 할
 *  실측 근거가 없어 계획값 그대로 유지한다. */
export const PROOFREAD_CONTEXT_SEGMENTS = 2

/**
 * 한 job이 저장하는 항목 수 상한. 9묶음 × 10건 = 90 > 60이라 실제로 절단이 일어날 수 있고,
 * 그때 **HIGH를 우선 남긴다**(기본 체크가 HIGH만이므로 잘려서 사라지는 쪽이 MEDIUM/LOW여야
 * 사용자가 잃는 것이 가장 적다).
 *
 * 러너는 묶음을 **순차로** 돌기 때문에 "job 전체에서 HIGH를 먼저 고르는" 전역 절단은 불가능하다
 * — 마지막 묶음의 HIGH를 남기려면 첫 묶음의 MEDIUM을 이미 저장한 뒤 지워야 한다. 그래서
 * 실제 동작은 "남은 정원만큼, 각 묶음 안에서 HIGH 우선"이다. 이 근사가 수용 가능한 이유는
 * 60이 실측 보고량(묶음당 평균 6.1~6.6건 × 8~9묶음의 상한치)에 여유를 둔 값이라 절단 자체가
 * 드물게 일어나기 때문이다.
 */
export const PROOFREAD_MAX_ITEMS_PER_JOB = 60

/** 한 job의 묶음 수 상한(= 과금·실행 시간의 상한). 64 기준 146~272분 녹음을 덮으므로 현
 *  최장 녹음(34분)의 4배 이상 여유가 있다. 초과하면 시작 라우트가 409로 거절한다. */
export const PROOFREAD_MAX_BATCHES = 40

export interface ProofreadSegment {
  id: string
  seq: number
  startSec: number
  text: string
  speaker: { label: string; displayName: string | null } | null
}

export interface ProofreadBatch {
  /** 0-base 묶음 번호 — 로그·진행 표시용. */
  index: number
  /** 보고 대상. 전 묶음을 통틀어 각 세그먼트가 **정확히 한 번** 여기 등장한다. */
  targets: ProofreadSegment[]
  /** 앞쪽 문맥(보고 대상 아님). */
  leading: ProofreadSegment[]
  /** 뒤쪽 문맥(보고 대상 아님). */
  trailing: ProofreadSegment[]
}

/** 화자 표시명 — `formatTranscriptLines`와 **같은 폴백**을 쓴다. 실데이터에 `speakerId`가
 *  null인 세그먼트가 여러 건 있다. */
function speakerName(seg: ProofreadSegment): string {
  if (!seg.speaker) return '(화자 미상)'
  return seg.speaker.displayName ?? seg.speaker.label
}

/**
 * 세그먼트 text의 개행을 공백 1개로 평탄화한다.
 *
 * 실데이터에 사용자 편집으로 들어간 `\n`이 실재한다. 평탄화하지 않으면 `N|` 줄 형식이 깨져
 * 다음 줄이 번호 없는 줄로 보이고 번호 매핑이 통째로 어긋난다. 평탄화 결과 개행을 가로지르는
 * `original`은 서버 `resolveSpan`이 `NOT_FOUND`로 폐기한다 — **의도된 손실**이고 빈도는
 * 무시 가능하다.
 */
function flatten(text: string): string {
  return text.replace(/\s*\n\s*/g, ' ').trim()
}

/** 보고 대상 줄. `lineNo`는 **묶음 안에서 1부터** 시작한다(세그먼트 cuid는 프롬프트에 넣지
 *  않는다 — 토큰 낭비이고 모델이 변형시킨다. 번호→segmentId 매핑은 서버가 갖는다). */
export function renderTargetLine(seg: ProofreadSegment, lineNo: number): string {
  return `${lineNo}| [${formatTimestamp(seg.startSec)}] ${speakerName(seg)}: ${flatten(seg.text)}`
}

/** 문맥 줄 — 번호를 붙이지 않는다. 번호가 없으면 모델이 참조할 수단 자체가 없다. */
export function renderContextLine(seg: ProofreadSegment): string {
  return `(문맥) [${formatTimestamp(seg.startSec)}] ${speakerName(seg)}: ${flatten(seg.text)}`
}

/**
 * `seq` 오름차순으로 묶음을 만든다.
 *
 * 각 세그먼트를 `targets`에 넣기 전에 **렌더 길이 + 개행 1자**를 더해 예산을 검사한다. 이미
 * 담긴 것이 있고 (예산 초과 || 개수 상한 도달)이면 묶음을 닫는다. 단일 세그먼트가 예산보다
 * 큰 경우(5,000자 세그먼트 등)에는 혼자 한 묶음이 된다 — 그 경우에도 프롬프트는 상한
 * 이하이고(세그먼트 text가 5,000자 이하로 제한됨), 쪼갤 수 없는 최소 단위이기 때문이다.
 */
export function planProofreadBatches(segments: ProofreadSegment[]): ProofreadBatch[] {
  const ordered = [...segments].sort((a, b) => a.seq - b.seq)
  if (ordered.length === 0) return []

  // 먼저 보고 대상 구간(시작~끝 인덱스)만 정하고, 문맥은 전체 배열에서 잘라 붙인다 —
  // 문맥을 누적 중에 계산하면 묶음 경계가 바뀔 때마다 다시 계산해야 한다.
  const ranges: { start: number; end: number }[] = []
  let start = 0
  let count = 0
  let chars = 0

  for (let i = 0; i < ordered.length; i++) {
    const lineLen = renderTargetLine(ordered[i], count + 1).length + 1 // +1 = 개행
    if (count > 0 && (chars + lineLen > PROOFREAD_BATCH_CHAR_BUDGET || count >= PROOFREAD_BATCH_MAX_SEGMENTS)) {
      ranges.push({ start, end: i - 1 })
      start = i
      count = 0
      chars = 0
      // 묶음이 바뀌면 줄 번호가 1로 돌아가므로 길이를 다시 계산한다(번호 자릿수 차이).
      chars += renderTargetLine(ordered[i], 1).length + 1
      count = 1
      continue
    }
    chars += lineLen
    count += 1
  }
  ranges.push({ start, end: ordered.length - 1 })

  return ranges.map((r, index) => ({
    index,
    targets: ordered.slice(r.start, r.end + 1),
    leading: ordered.slice(Math.max(0, r.start - PROOFREAD_CONTEXT_SEGMENTS), r.start),
    trailing: ordered.slice(r.end + 1, Math.min(ordered.length, r.end + 1 + PROOFREAD_CONTEXT_SEGMENTS)),
  }))
}
