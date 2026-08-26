/**
 * LLM 응답에서 JSON 객체를 추출 — `bjj-trainning/backend/src/utils/extractJson.js`
 * (`extractJSONObject`)의 TS 이식 (task-003 analyst §3-2 "developer 인계 체크리스트" 3항:
 * "`extractJson.ts`는 bjj `extractJson.js` 이식"). Ollama 모델은 JSON 앞뒤에 인사말·코드펜스를
 * 붙이는 이탈이 잦아, 원본 4단계 관용 로직을 그대로 유지한다.
 *
 * ① 원문 그대로 parse ② 코드펜스(```json` 등) 제거 후 parse ③ 첫 '{' ~ 마지막 '}' 부분문자열
 * parse(따옴표 안 원본 개행은 이스케이프해 JSON.parse 실패를 방지) ④ 전부 실패 시 throw.
 */
export function extractJson(text: string): unknown {
  // ① 원문 그대로
  try {
    return JSON.parse(text)
  } catch {
    // fall through
  }

  // ② 코드펜스 제거 후
  const cleaned = text.replace(/```(?:json)?/gi, '').replace(/```/g, '').trim()
  try {
    return JSON.parse(cleaned)
  } catch {
    // fall through
  }

  // ③ 첫 '{' ~ 마지막 '}' 부분문자열
  const start = cleaned.indexOf('{')
  const end = cleaned.lastIndexOf('}')
  if (start !== -1 && end !== -1 && end > start) {
    let jsonStr = cleaned.slice(start, end + 1)
    // 따옴표로 묶인 문자열 안의 원본 개행만 이스케이프(원본 extractJson.js와 동일 방어) —
    // JSON.parse는 문자열 리터럴 안의 raw 개행을 허용하지 않는다.
    jsonStr = jsonStr.replace(/"(?:[^"\\]|\\.)*"/g, (m) =>
      m.replace(/\r\n/g, '\\n').replace(/\n/g, '\\n').replace(/\r/g, '\\n'),
    )
    try {
      return JSON.parse(jsonStr)
    } catch {
      // fall through
    }
  }

  // ④ 전부 실패
  throw new Error('JSON 객체를 찾을 수 없습니다')
}
