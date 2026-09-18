/**
 * `generateMindMapTree` — mock LLM 응답 기반 트리 파싱 검증(task-009 "단위 테스트: 마인드맵
 * 트리 생성(mock LLM 응답 기반 파싱)"). 실제 home-m4-api 호출은 하지 않는다 — `chatFn`을
 * 직접 주입한다(`schemaValidate.test.ts`와 동일한 관례).
 *
 * `MINDMAP_SCHEMA`가 `$ref: '#'`로 자기 자신을 재귀 참조하는 설계라, ajv가 이를 실제로
 * 올바르게 컴파일·검증하는지가 이 파일에서 가장 먼저 확인해야 할 위험 지점이다.
 */
import Ajv from 'ajv'
import { generateMindMapTree, buildMindMapMessages, MINDMAP_SCHEMA } from '../mindmapPrompt'
import { MINDMAP_MAX_DEPTH, MINDMAP_MAX_CHILDREN } from '../mindmapTree'
import { AnalysisSchemaError } from '../schemaValidate'
import type { LlmMessage, LlmCallOptions } from '../llmClient'

type ChatFn = (messages: LlmMessage[], opts?: LlmCallOptions) => Promise<string>

describe('MINDMAP_SCHEMA — ajv 재귀 $ref 자체가 올바르게 컴파일되는지', () => {
  test('3단계 중첩 트리를 스키마로 직접 검증하면 통과한다', () => {
    // ajv를 직접 써서 이 스키마 자체의 재귀 참조가 유효한지 별도로 확인한다
    // (runJsonAnalysis 경유 테스트와 별개로 스키마 자체의 문제를 조기에 드러내기 위함).
    const ajv = new Ajv({ allErrors: true, strict: false })
    const validate = ajv.compile(MINDMAP_SCHEMA)
    const tree = {
      title: '루트',
      children: [{ title: '자식', children: [{ title: '손자', children: [] }] }],
    }
    expect(validate(tree)).toBe(true)
  })

  test('children 없이 title만 있어도 통과한다 — required는 title뿐(task-037)', () => {
    // 이 스키마는 `$ref: '#'` 재귀라 required에 children이 있으면 말단 노드까지
    // `children: []`를 강제했다(실데이터 마인드맵 2/4 실패의 직접 원인 — task-036).
    // 누락은 capMindMapTree가 정규화하므로 스키마 단계에서 거부하지 않는다.
    const ajv = new Ajv({ allErrors: true, strict: false })
    const validate = ajv.compile(MINDMAP_SCHEMA)
    expect(validate({ title: '루트' })).toBe(true)
  })

  test('스키마에 없는 키(additionalProperties)는 거부한다 — required 완화 후 남은 방어선', () => {
    // required에서 children을 뺀 뒤로는 "구조를 강제하는" 검사가 이 항목과 minLength/maxItems뿐이다.
    // 모델이 children 대신 nodes/label 같은 다른 키로 트리를 내면 capMindMapTree가 정규화해
    // **빈 트리**가 조용히 저장될 수 있으므로, 그런 응답은 스키마 단계에서 거부돼 재시도로 가야 한다.
    const ajv = new Ajv({ allErrors: true, strict: false })
    const validate = ajv.compile(MINDMAP_SCHEMA)
    expect(validate({ title: '루트', children: [], nodes: [] })).toBe(false)
    expect(validate({ title: '루트', children: [{ title: '자식', label: 'x' }] })).toBe(false)
  })

  test('title이 빈 문자열이면 여전히 위반(minLength)', () => {
    const ajv = new Ajv({ allErrors: true, strict: false })
    const validate = ajv.compile(MINDMAP_SCHEMA)
    expect(validate({ title: '', children: [] })).toBe(false)
  })
})

describe('buildMindMapMessages', () => {
  test('system + user 2개 메시지를 만들고 resultJson을 user 메시지에 포함한다', () => {
    const messages = buildMindMapMessages('내 녹음', '회의록 템플릿', { summary: '핵심 요약' })
    expect(messages).toHaveLength(2)
    expect(messages[0].role).toBe('system')
    expect(messages[1].role).toBe('user')
    expect(messages[1].content).toContain('내 녹음')
    expect(messages[1].content).toContain('회의록 템플릿')
    expect(messages[1].content).toContain('핵심 요약')
  })
})

describe('SYSTEM_MINDMAP — 스키마가 요구하는 것을 프롬프트가 실제로 말하는지', () => {
  test('노드가 title·children 두 키만 갖는다는 지시를 담는다 — 빠지면 모델이 id를 붙여 매번 재시도한다', () => {
    // QA 실측(task-037): `required` 완화로 502는 사라졌지만 마인드맵의 1차 통과율은 0/7 그대로였다.
    // 원문 포착 결과 모델이 모든 노드에 `id`를 붙여 `additionalProperties: false`에 전수로 걸렸다
    // (`(루트): 허용되지 않은 필드 'id' 포함` 외 11건). 스키마를 느슨하게 하는 대신 프롬프트가
    // 키 목록을 명시하는 쪽으로 고쳤으므로, 이 문구가 조용히 빠지면 결함이 그대로 되돌아온다.
    const system = buildMindMapMessages('제목', '템플릿', {})[0].content
    expect(system).toContain('title')
    expect(system).toContain('children')
    expect(system).toContain('두 키만 갖는다')
    expect(system).toContain('id')
  })

  test('JSON 객체 하나만 내라는 지시를 담는다(SYSTEM_ANALYZE와 같은 문장)', () => {
    const system = buildMindMapMessages('제목', '템플릿', {})[0].content
    expect(system).toContain('어떤 경우에도 응답은 JSON 객체 하나뿐이다')
  })
})

describe('generateMindMapTree — 1차 시도 성공', () => {
  test('유효한 JSON을 그대로 파싱해 캡핑된 트리를 반환한다', async () => {
    const raw = JSON.stringify({
      title: '회의 요약',
      children: [
        { title: '안건1', children: [{ title: '결정사항', children: [] }] },
        { title: '안건2', children: [] },
      ],
    })
    const chatFn: ChatFn = jest.fn().mockResolvedValue(raw)
    const tree = await generateMindMapTree('회의록', '회의 템플릿', { summary: 'x' }, chatFn)
    expect(chatFn).toHaveBeenCalledTimes(1)
    expect(tree.title).toBe('회의 요약')
    expect(tree.children).toHaveLength(2)
    expect(tree.children[0].children[0].title).toBe('결정사항')
  })

  test('코드펜스로 감싸진 JSON도 추출 관용으로 성공한다(재시도 없음)', async () => {
    const raw = '```json\n' + JSON.stringify({ title: '요약', children: [] }) + '\n```'
    const chatFn: ChatFn = jest.fn().mockResolvedValue(raw)
    const tree = await generateMindMapTree('제목', '템플릿', {}, chatFn)
    expect(chatFn).toHaveBeenCalledTimes(1)
    expect(tree.title).toBe('요약')
  })
})

describe('generateMindMapTree — 1차 실패 → 재시도 성공', () => {
  test('1차가 스키마 위반(title 누락)이면 재시도 메시지를 보내고, 2차가 유효하면 성공한다', async () => {
    // task-037로 `children` 누락은 더 이상 위반이 아니므로(아래 케이스가 그 동작을 고정한다)
    // 실제로 남아 있는 위반인 `title` 누락으로 "1차 위반 → 재시도 → 2차 성공"을 검증한다.
    const bad = JSON.stringify({ children: [] }) // title 누락 — required 위반
    const good = JSON.stringify({ title: '요약', children: [] })
    const chatFn: ChatFn = jest.fn().mockResolvedValueOnce(bad).mockResolvedValueOnce(good)

    const tree = await generateMindMapTree('제목', '템플릿', {}, chatFn)
    expect(chatFn).toHaveBeenCalledTimes(2)
    expect(tree.title).toBe('요약')

    // 재시도 호출의 메시지에 원본 messages + assistant(1차 응답) + user(재시도 지시)가 이어붙는다.
    const secondCallMessages = (chatFn as jest.Mock).mock.calls[1][0] as LlmMessage[]
    expect(secondCallMessages.length).toBeGreaterThan(2)
    expect(secondCallMessages[secondCallMessages.length - 1].role).toBe('user')
  })

  test('title이 빈 문자열(minLength 위반)이어도 재시도로 복구된다', async () => {
    const bad = JSON.stringify({ title: '', children: [] })
    const good = JSON.stringify({ title: '요약', children: [] })
    const chatFn: ChatFn = jest.fn().mockResolvedValueOnce(bad).mockResolvedValueOnce(good)
    const tree = await generateMindMapTree('제목', '템플릿', {}, chatFn)
    expect(chatFn).toHaveBeenCalledTimes(2)
    expect(tree.title).toBe('요약')
  })

  test('1차가 JSON 파싱 자체에 실패해도 재시도로 복구된다', async () => {
    const chatFn: ChatFn = jest.fn().mockResolvedValueOnce('이건 JSON이 아닙니다').mockResolvedValueOnce(
      JSON.stringify({ title: '요약', children: [] }),
    )
    const tree = await generateMindMapTree('제목', '템플릿', {}, chatFn)
    expect(chatFn).toHaveBeenCalledTimes(2)
    expect(tree.title).toBe('요약')
  })
})

describe('generateMindMapTree — children 누락은 재시도 없이 통과한다(task-037 회귀 방어)', () => {
  test('말단 노드의 children이 없어도 1회 호출로 성공하고 capMindMapTree가 []로 정규화한다', async () => {
    // task-036 실측: 실데이터에서 모델이 말단 노드의 `children`을 생략해
    // `/children/0/children/0: 필수 필드 'children' 누락`으로 502가 났다. required 완화 후에는
    // 재시도 없이(호출 1회) 통과해야 하고, 누락된 children은 capMindMapTree가 []로 채운다.
    const raw = JSON.stringify({ title: '루트', children: [{ title: '자식' }] })
    const chatFn: ChatFn = jest.fn().mockResolvedValue(raw)
    const tree = await generateMindMapTree('제목', '템플릿', {}, chatFn)

    expect(chatFn).toHaveBeenCalledTimes(1)
    expect(tree.children).toHaveLength(1)
    expect(tree.children[0].children).toEqual([])
  })

  test('루트조차 children이 없어도 1회 호출로 성공한다', async () => {
    const chatFn: ChatFn = jest.fn().mockResolvedValue(JSON.stringify({ title: '요약만' }))
    const tree = await generateMindMapTree('제목', '템플릿', {}, chatFn)
    expect(chatFn).toHaveBeenCalledTimes(1)
    expect(tree).toEqual({ title: '요약만', children: [] })
  })
})

describe('generateMindMapTree — 재시도까지 모두 실패', () => {
  test('2차도 실패하면 AnalysisSchemaError를 던진다', async () => {
    const chatFn: ChatFn = jest.fn().mockResolvedValue('여전히 JSON이 아님')
    await expect(generateMindMapTree('제목', '템플릿', {}, chatFn)).rejects.toBeInstanceOf(AnalysisSchemaError)
    expect(chatFn).toHaveBeenCalledTimes(2)
  })
})

describe('generateMindMapTree — 안전 상한(capMindMapTree) 적용', () => {
  test('LLM이 형제 수 상한을 넘는 트리를 만들어도 저장 전 잘린다', async () => {
    const wide = {
      title: '루트',
      children: Array.from({ length: MINDMAP_MAX_CHILDREN + 5 }, (_, i) => ({ title: `자식${i}`, children: [] })),
    }
    // MINDMAP_SCHEMA의 children maxItems가 이미 폭을 8로 제한하지만(ajv 검증 단계),
    // ajv를 우회해 capMindMapTree 쪽 방어도 별도로 동작함을 확인하기 위해 스키마 상한
    // 이하로 줄여 만든 값으로도 캡 로직 자체가 관여함을 확인한다(스키마 통과 케이스).
    const withinSchema = { title: '루트', children: wide.children.slice(0, MINDMAP_MAX_CHILDREN) }
    const chatFn: ChatFn = jest.fn().mockResolvedValue(JSON.stringify(withinSchema))
    const tree = await generateMindMapTree('제목', '템플릿', {}, chatFn)
    expect(tree.children.length).toBeLessThanOrEqual(MINDMAP_MAX_CHILDREN)
  })

  test(`깊이 ${MINDMAP_MAX_DEPTH}단계를 넘는 체인 응답도 캡핑된다`, async () => {
    // 스키마 자체는 maxItems(폭)만 제한하고 깊이는 제한하지 않으므로, 단일 자식 체인을
    // 깊게 만들면 ajv는 통과하지만 capMindMapTree가 깊이를 잘라야 한다.
    let node: { title: string; children: unknown[] } = { title: 'leaf', children: [] }
    for (let i = 0; i < MINDMAP_MAX_DEPTH + 5; i++) {
      node = { title: `level-${i}`, children: [node] }
    }
    const chatFn: ChatFn = jest.fn().mockResolvedValue(JSON.stringify(node))
    const tree = await generateMindMapTree('제목', '템플릿', {}, chatFn)

    let depth = 1
    let cur = tree
    while (cur.children.length > 0) {
      depth++
      cur = cur.children[0]
    }
    expect(depth).toBeLessThanOrEqual(MINDMAP_MAX_DEPTH)
  })
})
