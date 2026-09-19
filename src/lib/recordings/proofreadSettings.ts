/**
 * 교정 기능의 사용자별 설정 — 읽기·검증의 단일 출처 (task-040).
 *
 * 화면(설정 UI)·시작 라우트(모델 선택)·패널(표시 필터)이 **같은 규칙**을 봐야 한다. 두 벌이
 * 되면 "설정은 MEDIUM인데 목록은 HIGH만 나오는" 식으로 조용히 어긋난다 — `proofreadSpan.ts`를
 * 세 곳이 공유하는 것과 같은 이유다.
 */
import { prisma } from '@/lib/db'

/** 낮을수록 더 많이 보여준다. 순서 자체가 "민감도"의 정의다. */
export const CONFIDENCE_ORDER = ['HIGH', 'MEDIUM', 'LOW'] as const
export type Confidence = (typeof CONFIDENCE_ORDER)[number]

/**
 * 기본은 **전부 보기**다.
 *
 * `HIGH`로 두면 이 설정이 생기기 전에 보이던 MEDIUM·LOW 항목이 말없이 사라진다 — 사용자에게는
 * "교정이 갑자기 덜 찾는다"로 보인다. 새 설정이 기존 동작을 조용히 바꾸지 않게 기존 동작을
 * 기본값으로 둔다.
 *
 * 오검출로 전사가 오염되는 것은 **기본 체크 상태**(HIGH만 선택)가 막는다 — 보여주는 것과
 * 선택해 두는 것은 다른 문제이고, 각자 다른 기본값을 갖는 편이 맞다.
 */
export const DEFAULT_MIN_CONFIDENCE: Confidence = 'LOW'

export interface ProofreadSettings {
  /** null이면 서버 기본(`AI_API_MODEL`)을 쓴다. */
  model: string | null
  minConfidence: Confidence
}

export const DEFAULT_SETTINGS: ProofreadSettings = {
  model: null,
  minConfidence: DEFAULT_MIN_CONFIDENCE,
}

export function isConfidence(v: unknown): v is Confidence {
  return typeof v === 'string' && (CONFIDENCE_ORDER as readonly string[]).includes(v)
}

/**
 * 이 확신도를 지금 기준에서 보여줄 것인가.
 *
 * 알 수 없는 값은 **보여준다** — 모델이 스키마 밖 값을 뱉었을 때 조용히 사라지는 것보다,
 * 사용자가 보고 판단하는 편이 낫다(검출 자체는 서버가 이미 한 번 걸렀다).
 */
export function passesConfidence(value: string, min: Confidence): boolean {
  const i = CONFIDENCE_ORDER.indexOf(value as Confidence)
  if (i === -1) return true
  return i <= CONFIDENCE_ORDER.indexOf(min)
}

/** 모델명 형식 검증. Ollama 태그(`qwen2.5:14b-instruct`)와 호스팅 모델명을 모두 받는다. */
export function isValidModelName(v: unknown): v is string {
  return typeof v === 'string' && v.length > 0 && v.length <= 100 && /^[A-Za-z0-9._:\-/]+$/.test(v)
}

/** 설정이 없으면 기본값. 행을 미리 만들지 않는다(스키마 주석 참고). */
export async function getProofreadSettings(userId: string): Promise<ProofreadSettings> {
  const row = await prisma.proofreadSetting.findUnique({
    where: { userId },
    select: { model: true, minConfidence: true },
  })
  if (!row) return DEFAULT_SETTINGS
  return {
    model: row.model ?? null,
    minConfidence: isConfidence(row.minConfidence) ? row.minConfidence : DEFAULT_MIN_CONFIDENCE,
  }
}
