/**
 * 平台专属断言（POSIX）：文件私密位只在 POSIX 文件系统上有定义。
 *
 * 判据（票 #113）：真值随平台变化的断言单独成集并显式门控（`describe.runIf`）；
 * 功能断言留在原套件里，本集只收「换个平台就没有真值」的那几条。
 */
import { mkdtempSync, rmSync, statSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { afterAll, describe, expect, it } from 'vitest'

import { createNodeControlFileSystem } from '../../src/providers/fs/write.ts'

const root = mkdtempSync(join(tmpdir(), 'dsh-control-mode-'))

afterAll(() => {
  rmSync(root, { recursive: true, force: true })
})

describe.runIf(process.platform !== 'win32')('node control file system（POSIX）', () => {
  it('新文件按请求的私密位写入（0o600）', async () => {
    const fs = createNodeControlFileSystem()
    const directory = join(root, 'nested', 'dir')
    await fs.ensureDirectory(directory)
    const tempPath = await fs.writeNewFile(directory, 'hello\n', 0o600)

    expect(statSync(tempPath).mode & 0o777).toBe(0o600)
  })
})
