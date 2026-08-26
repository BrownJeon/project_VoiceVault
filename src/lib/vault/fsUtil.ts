/**
 * vault 파일 쓰기 공용 헬퍼 — analyst 산출물4/5 "쓰기는 tmp+rename 원자적으로",
 * "내용 동일하면 쓰기 생략(write-if-changed — mtime 안정, Obsidian 리로드 소음 방지)".
 */
import fs from 'node:fs/promises'
import path from 'node:path'
import crypto from 'node:crypto'

/** 내용이 기존 파일과 동일하면 쓰기를 생략하고 false를 반환한다. 그 외에는 임시파일에
 *  쓴 뒤 rename으로 원자적으로 교체하고 true를 반환한다. */
export async function writeFileIfChanged(filePath: string, content: string): Promise<boolean> {
  const existing = await fs.readFile(filePath, 'utf8').catch(() => null)
  if (existing === content) return false

  await fs.mkdir(path.dirname(filePath), { recursive: true })
  const tmpPath = `${filePath}.${crypto.randomBytes(6).toString('hex')}.tmp`
  await fs.writeFile(tmpPath, content, 'utf8')
  await fs.rename(tmpPath, filePath)
  return true
}

/** 파일이 없을 때만 생성한다(태그 허브 등 정적·멱등 파일 — analyst 산출물3 "이후 절대
 *  덮어쓰지 않는다"). 이미 존재하면 손대지 않고 false를 반환한다. */
export async function writeFileIfAbsent(filePath: string, content: string): Promise<boolean> {
  await fs.mkdir(path.dirname(filePath), { recursive: true })
  try {
    await fs.writeFile(filePath, content, { encoding: 'utf8', flag: 'wx' })
    return true
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === 'EEXIST') return false
    throw e
  }
}

/** `dir` 하위를 재귀 순회해 `.md` 파일 절대경로를 모은다. `skipDirNames`에 든 디렉터리는
 *  하위 탐색을 건너뛴다(MOC/태그허브/컬렉션 등 원자 노트가 아닌 특수 폴더 제외용). 존재하지
 *  않는 디렉터리는 조용히 빈 배열을 반환한다(vault 최초 생성 전 상태 방어). */
export async function walkMarkdownFiles(dir: string, skipDirNames: Set<string> = new Set()): Promise<string[]> {
  const out: string[] = []

  async function walk(current: string): Promise<void> {
    let entries: import('node:fs').Dirent[]
    try {
      entries = await fs.readdir(current, { withFileTypes: true })
    } catch {
      return
    }
    for (const entry of entries) {
      if (entry.isDirectory()) {
        if (skipDirNames.has(entry.name)) continue
        await walk(path.join(current, entry.name))
      } else if (entry.isFile() && entry.name.endsWith('.md')) {
        out.push(path.join(current, entry.name))
      }
    }
  }

  await walk(dir)
  return out
}

/** `dirPath` 안의 파일 목록(존재하지 않으면 빈 배열)을 반환한다 — MOC/`.base` 고아 스윕용. */
export async function listDirFiles(dirPath: string): Promise<string[]> {
  return fs.readdir(dirPath).catch(() => [] as string[])
}
