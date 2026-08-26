/**
 * `fsUtil.ts` 단위 테스트 — Reviewer REV-005 [MEDIUM] "fsUtil.ts 단위 테스트 전무" 대응.
 * `slug.test.ts`/`paths.test.ts`와 동일 원칙: DB mock 없이 실제 파일시스템 위에서
 * 격리된 임시 디렉터리(`fs.mkdtemp`)를 써서 순수 I/O 동작만 검증한다.
 */
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { writeFileIfChanged, writeFileIfAbsent, walkMarkdownFiles, listDirFiles } from '../fsUtil'

async function mkTmpDir(): Promise<string> {
  return fs.mkdtemp(path.join(os.tmpdir(), 'vv-fsutil-'))
}

describe('writeFileIfChanged', () => {
  let dir: string
  afterEach(async () => {
    await fs.rm(dir, { recursive: true, force: true })
  })

  test('파일이 없으면 새로 쓰고 true를 반환한다', async () => {
    dir = await mkTmpDir()
    const target = path.join(dir, 'note.md')
    const changed = await writeFileIfChanged(target, 'hello')
    expect(changed).toBe(true)
    expect(await fs.readFile(target, 'utf8')).toBe('hello')
  })

  test('동일한 내용으로 다시 쓰면 false를 반환하고 mtime이 바뀌지 않는다(Obsidian 리로드 소음 방지)', async () => {
    dir = await mkTmpDir()
    const target = path.join(dir, 'note.md')
    await writeFileIfChanged(target, 'hello')
    const before = (await fs.stat(target)).mtimeMs

    // mtime 해상도가 낮은 파일시스템에서도 "변경 안 됨"을 확실히 구분하기 위해 약간 대기.
    await new Promise((r) => setTimeout(r, 20))

    const changed = await writeFileIfChanged(target, 'hello')
    const after = (await fs.stat(target)).mtimeMs

    expect(changed).toBe(false)
    expect(after).toBe(before)
  })

  test('다른 내용으로 쓰면 true를 반환하고 내용이 실제로 교체된다', async () => {
    dir = await mkTmpDir()
    const target = path.join(dir, 'note.md')
    await writeFileIfChanged(target, 'hello')
    const changed = await writeFileIfChanged(target, 'world')
    expect(changed).toBe(true)
    expect(await fs.readFile(target, 'utf8')).toBe('world')
  })

  test('tmp+rename 방식이라 쓰기 완료 후 디렉터리에 .tmp 잔여 파일이 남지 않는다', async () => {
    dir = await mkTmpDir()
    const target = path.join(dir, 'note.md')
    await writeFileIfChanged(target, 'hello')
    const entries = await fs.readdir(dir)
    expect(entries).toEqual(['note.md'])
  })

  test('상위 디렉터리가 없으면 재귀적으로 생성한다', async () => {
    dir = await mkTmpDir()
    const target = path.join(dir, 'a', 'b', 'c', 'note.md')
    const changed = await writeFileIfChanged(target, 'hello')
    expect(changed).toBe(true)
    expect(await fs.readFile(target, 'utf8')).toBe('hello')
  })

  test('같은 파일에 대한 동시 writeFileIfChanged 호출들이 서로의 tmp 파일과 충돌하지 않는다', async () => {
    dir = await mkTmpDir()
    const target = path.join(dir, 'note.md')

    // 10개 동시 호출, 각각 다른 내용 — 어떤 값이 "이겨서" 최종적으로 남든 상관없지만
    // (1) 예외 없이 전부 완료돼야 하고 (2) 최종 파일 내용이 10개 후보 중 하나여야 하며
    // (3) tmp 파일이 하나도 안 남아야 한다(각자 crypto.randomBytes(6) 접미사로 고유한
    // tmp 경로를 쓰므로 서로 덮어쓰지 않음 — 이 테스트가 그 전제를 실증한다).
    const candidates = Array.from({ length: 10 }, (_, i) => `content-${i}`)
    await Promise.all(candidates.map((c) => writeFileIfChanged(target, c)))

    const finalContent = await fs.readFile(target, 'utf8')
    expect(candidates).toContain(finalContent)

    const entries = await fs.readdir(dir)
    expect(entries).toEqual(['note.md']) // .tmp 잔여물 없음
  })
})

describe('writeFileIfAbsent', () => {
  let dir: string
  afterEach(async () => {
    await fs.rm(dir, { recursive: true, force: true })
  })

  test('파일이 없으면 생성하고 true를 반환한다', async () => {
    dir = await mkTmpDir()
    const target = path.join(dir, 'hub.md')
    const created = await writeFileIfAbsent(target, 'original')
    expect(created).toBe(true)
    expect(await fs.readFile(target, 'utf8')).toBe('original')
  })

  test('이미 존재하면 절대 덮어쓰지 않고 false를 반환한다(태그 허브 멱등성)', async () => {
    dir = await mkTmpDir()
    const target = path.join(dir, 'hub.md')
    await writeFileIfAbsent(target, 'original')
    const created = await writeFileIfAbsent(target, 'different content')
    expect(created).toBe(false)
    expect(await fs.readFile(target, 'utf8')).toBe('original')
  })

  test('상위 디렉터리가 없으면 재귀적으로 생성한다', async () => {
    dir = await mkTmpDir()
    const target = path.join(dir, 'x', 'y', 'hub.md')
    const created = await writeFileIfAbsent(target, 'hi')
    expect(created).toBe(true)
  })

  test('동시에 같은 파일을 writeFileIfAbsent로 생성 시도하면 정확히 하나만 승리한다(EEXIST 경쟁)', async () => {
    dir = await mkTmpDir()
    const target = path.join(dir, 'hub.md')

    const results = await Promise.all(
      Array.from({ length: 8 }, (_, i) => writeFileIfAbsent(target, `content-${i}`)),
    )

    const winners = results.filter(Boolean).length
    expect(winners).toBe(1) // wx 플래그 덕에 OS 레벨에서 정확히 하나만 성공
    const finalContent = await fs.readFile(target, 'utf8')
    expect(finalContent).toMatch(/^content-\d$/) // 승자의 내용이 그대로, 잘리거나 섞이지 않음
  })
})

describe('walkMarkdownFiles', () => {
  let dir: string
  afterEach(async () => {
    await fs.rm(dir, { recursive: true, force: true })
  })

  test('.md 파일만 재귀적으로 수집한다(다른 확장자·디렉터리는 제외)', async () => {
    dir = await mkTmpDir()
    await fs.mkdir(path.join(dir, 'nb1'), { recursive: true })
    await fs.mkdir(path.join(dir, 'nb2', 'sub'), { recursive: true })
    await fs.writeFile(path.join(dir, 'root.md'), 'x')
    await fs.writeFile(path.join(dir, 'not-markdown.txt'), 'x')
    await fs.writeFile(path.join(dir, 'nb1', 'a.md'), 'x')
    await fs.writeFile(path.join(dir, 'nb2', 'sub', 'b.md'), 'x')

    const found = (await walkMarkdownFiles(dir)).sort()
    expect(found).toEqual(
      [path.join(dir, 'nb1', 'a.md'), path.join(dir, 'nb2', 'sub', 'b.md'), path.join(dir, 'root.md')].sort(),
    )
  })

  test('skipDirNames에 지정된 디렉터리는 하위 전체를 건너뛴다(_MOC/_Tags 등 특수 폴더 제외용)', async () => {
    dir = await mkTmpDir()
    await fs.mkdir(path.join(dir, '_MOC'), { recursive: true })
    await fs.mkdir(path.join(dir, 'nb1'), { recursive: true })
    await fs.writeFile(path.join(dir, '_MOC', 'skip-me.md'), 'x')
    await fs.writeFile(path.join(dir, 'nb1', 'keep-me.md'), 'x')

    const found = await walkMarkdownFiles(dir, new Set(['_MOC']))
    expect(found).toEqual([path.join(dir, 'nb1', 'keep-me.md')])
  })

  test('존재하지 않는 디렉터리를 넘기면 예외 없이 빈 배열을 반환한다(vault 최초 생성 전 상태 방어)', async () => {
    const found = await walkMarkdownFiles('/nonexistent/path/that/does/not/exist')
    expect(found).toEqual([])
  })
})

describe('listDirFiles', () => {
  let dir: string
  afterEach(async () => {
    if (dir) await fs.rm(dir, { recursive: true, force: true })
  })

  test('디렉터리 안의 파일 목록을 반환한다', async () => {
    dir = await mkTmpDir()
    await fs.writeFile(path.join(dir, 'a.base'), 'x')
    await fs.writeFile(path.join(dir, 'b.base'), 'x')
    const found = (await listDirFiles(dir)).sort()
    expect(found).toEqual(['a.base', 'b.base'])
  })

  test('존재하지 않는 디렉터리는 예외 없이 빈 배열을 반환한다', async () => {
    const found = await listDirFiles('/nonexistent/path/that/does/not/exist')
    expect(found).toEqual([])
  })
})
