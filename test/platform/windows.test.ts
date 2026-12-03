/**
 * 平台专属断言（Windows），两个轴（票 #113）：
 *
 * 1. 真盘写入 round-trip：NTFS 没有 POSIX 模式位，只断言功能（新建、改名、读回），
 *    不钉位模式——私密位断言在 `posix.test.ts`；
 * 2. 内存端口保真：混合分隔符的摄入键、按原生分隔符列目录、盘根前缀按 Windows
 *    路径语义生效。
 *
 * 判据同 posix 集：只收真值随平台变的断言；本文件在其它平台整体可见地跳过。
 */
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { afterAll, describe, expect, it } from 'vitest'

import { createNodeControlFileSystem } from '../../src/providers/fs/write.ts'
import { createMemoryFileSystem } from '../support/memory.ts'

const root = mkdtempSync(join(tmpdir(), 'dsh-win-write-'))

afterAll(() => {
  rmSync(root, { recursive: true, force: true })
})

describe.runIf(process.platform === 'win32')('node control file system（Windows）', () => {
  it('真盘新建、改名、读回，不钉位模式', async () => {
    const fs = createNodeControlFileSystem()
    const directory = join(root, 'nested', 'dir')
    await fs.ensureDirectory(directory)
    const tempPath = await fs.writeNewFile(directory, 'hello\n', 0o600)

    await fs.renameFile(tempPath, join(directory, 'final.agent.md'))
    expect(await fs.readTextFile(join(directory, 'final.agent.md'))).toBe('hello\n')
  })
})

describe.runIf(process.platform === 'win32')('内存端口（Windows 路径语义）', () => {
  it('混合分隔符的摄入键与任一写法都能命中同一文件', async () => {
    const { fileSystem } = createMemoryFileSystem({ 'C:/proj/agents/alpha/a.md': 'x' })

    expect(await fileSystem.readTextFile('C:\\proj\\agents\\alpha\\a.md')).toBe('x')
    expect(await fileSystem.readTextFile('C:/proj/agents/alpha/a.md')).toBe('x')
    expect(await fileSystem.pathExists('C:\\proj\\agents')).toBe(true)
  })

  it('列目录按原生分隔符切分，并区分文件与目录', async () => {
    const { fileSystem } = createMemoryFileSystem({
      'C:\\proj\\agents\\alpha\\a.md': 'x',
      'C:\\proj\\agents\\b.md': 'y',
    })

    await expect(fileSystem.listDirectory('C:\\proj\\agents')).resolves.toEqual([
      { name: 'alpha', kind: 'directory' },
      { name: 'b.md', kind: 'file' },
    ])
  })

  it('盘根作为前缀时不重复尾分隔符', async () => {
    const { fileSystem } = createMemoryFileSystem({ 'C:\\x.md': 'x' })

    await expect(fileSystem.listDirectory('C:\\')).resolves.toEqual([{ name: 'x.md', kind: 'file' }])
  })
})
