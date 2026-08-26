/**
 * `ShareChannel` 추상화 — task-009 "공유(멀티채널, AI 포맷팅)" 절 그대로.
 *
 * `ShareResult`는 `src/lib/notify/result.ts`의 `NotifyResult` 계약(`{ok:true}` /
 * `{ok:false,skipped:true}` / `{ok:false,error}`)을 그대로 채택한다 — 별도 타입을 만들지
 * 않고 재노출만 한다(계약 드리프트 방지).
 */
import type { NotifyResult } from '@/lib/notify/result'

/** 채널 식별자. `prisma/schema.prisma`의 `ShareLog.channel`(String) 허용값과 1:1. */
export const SHARE_CHANNELS = ['EMAIL', 'TELEGRAM', 'KAKAO'] as const
export type ShareChannelId = (typeof SHARE_CHANNELS)[number]

/** 실제 발송 로직이 구현된 채널. `TELEGRAM`/`KAKAO`는 타입에만 존재하고 이 집합에는 없다 —
 *  UI가 "준비 중"을 판정하는 근거(`isChannelImplemented`)이자, 발송 라우트가 미구현 채널
 *  요청을 거부하는 근거다. */
const IMPLEMENTED_CHANNELS: ReadonlySet<ShareChannelId> = new Set(['EMAIL'])

export function isChannelImplemented(channel: ShareChannelId): boolean {
  return IMPLEMENTED_CHANNELS.has(channel)
}

export type ShareResult = NotifyResult

/** AI 채널 포맷팅(`formatter.ts`) 결과 — 채널마다 필요한 필드가 달라 채널별로 optional하게
 *  둔다. EMAIL은 `subject`+`html`+`text`를 모두 채운다. */
export interface FormattedShareContent {
  subject: string
  text: string
  html: string
}

/** 공유 대상 원본 데이터 — `formatter.ts`가 AI 포맷팅 프롬프트에 쓰는 최소 입력. */
export interface ShareSourceData {
  recordingTitle: string
  recordingCreatedAt: Date
  templateName: string
  /** `Analysis.resultJson` — 구조가 템플릿마다 달라 unknown으로 받는다. */
  resultJson: unknown
  shareUrl: string
}
