/**
 * KST 날짜/시간 포맷 공용 헬퍼 — `noteBuilder.ts`(프론트매터·info 콜아웃)와
 * `mocBuilder.ts`(녹음 목록 날짜)가 함께 쓴다. 별도 모듈로 분리한 이유는 두 빌더 파일
 * 사이의 순환 참조를 피하기 위함(`noteBuilder`가 `mocBuilder`를 호출하므로, 날짜 포맷을
 * `noteBuilder.ts`에 두고 `mocBuilder.ts`가 그걸 import하면 순환이 생긴다).
 *
 * 서버 프로세스의 로컬 타임존에 의존하지 않도록 UTC+9 오프셋을 직접 더해 계산한다
 * (`src/app/api/collections/_lib/filter.ts`의 `+09:00` 명시 오프셋 관례와 동일).
 */

function pad2(n: number): string {
  return String(n).padStart(2, '0')
}

function toKstParts(date: Date): { y: number; mo: number; d: number; h: number; mi: number } {
  const kst = new Date(date.getTime() + 9 * 60 * 60 * 1000)
  return {
    y: kst.getUTCFullYear(),
    mo: kst.getUTCMonth() + 1,
    d: kst.getUTCDate(),
    h: kst.getUTCHours(),
    mi: kst.getUTCMinutes(),
  }
}

/** 프론트매터용 `YYYY-MM-DDTHH:mm`(Obsidian Date&Time 형식, 타임존 접미사 없음). */
export function formatKstFrontmatterDatetime(date: Date): string {
  const { y, mo, d, h, mi } = toKstParts(date)
  return `${y}-${pad2(mo)}-${pad2(d)}T${pad2(h)}:${pad2(mi)}`
}

/** info 콜아웃용 `YYYY-MM-DD HH:mm`(사람이 읽는 구분자). */
export function formatKstHumanDatetime(date: Date): string {
  const { y, mo, d, h, mi } = toKstParts(date)
  return `${y}-${pad2(mo)}-${pad2(d)} ${pad2(h)}:${pad2(mi)}`
}

/** MOC 녹음 목록용 `YYYY-MM-DD`(날짜만). */
export function formatKstDateOnly(date: Date): string {
  const { y, mo, d } = toKstParts(date)
  return `${y}-${pad2(mo)}-${pad2(d)}`
}

/** 재생시간 표기 — 1시간 미만 `MM:SS`, 이상 `H:MM:SS`(analyst 산출물2). */
export function formatDurationClock(totalSec: number): string {
  const total = Math.floor(totalSec)
  const h = Math.floor(total / 3600)
  const m = Math.floor((total % 3600) / 60)
  const s = total % 60
  return total < 3600 ? `${pad2(m)}:${pad2(s)}` : `${h}:${pad2(m)}:${pad2(s)}`
}

/** 전사 세그먼트 시각 표기 — 초 내림, 1시간 미만 `mm:ss`, 이상 `h:mm:ss`(analyst 산출물2). */
export function formatSegmentTime(sec: number): string {
  const total = Math.floor(sec)
  const h = Math.floor(total / 3600)
  const m = Math.floor((total % 3600) / 60)
  const s = total % 60
  return h > 0 ? `${h}:${pad2(m)}:${pad2(s)}` : `${pad2(m)}:${pad2(s)}`
}
