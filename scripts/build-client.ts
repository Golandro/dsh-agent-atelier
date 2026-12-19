/**
 * DSH 浏览器客户端构建入口（规格 #173 / 票 #174）。
 *
 * 构建前只清理 `lib/` 顶层已知客户端产物，不碰 tsc 主机产物；随后跑一次 Vite
 * lib CJS 构建；成功后显式 touch `lib/client.js`，让宿主的 owner revision
 * （mtime / ctime / size）随每次构建变化。
 */
import { existsSync, mkdirSync, readdirSync, rmSync, statSync, utimesSync } from 'node:fs'
import { join } from 'node:path'

import { build } from 'vite'
import { CLIENT_ENTRY_FILE, isClientBuildArtifact } from './client-build/chunks.ts'
import { ROOT } from './client-build/paths.ts'
import { createClientConfig } from './vite-client.config.ts'

const LIB_DIR = join(ROOT, 'lib')

function cleanClientArtifacts(): void {
  mkdirSync(LIB_DIR, { recursive: true })
  for (const name of readdirSync(LIB_DIR)) {
    if (!isClientBuildArtifact(name)) continue
    const path = join(LIB_DIR, name)
    if (!statSync(path).isFile()) continue
    rmSync(path, { force: true })
  }
}

async function main(): Promise<void> {
  cleanClientArtifacts()
  await build(createClientConfig())
  const entryPath = join(LIB_DIR, CLIENT_ENTRY_FILE)
  if (!existsSync(entryPath)) throw new Error(`Vite 构建未产出 lib/${CLIENT_ENTRY_FILE}`)
  const now = new Date()
  utimesSync(entryPath, now, now)
}

await main().catch((error: unknown) => {
  console.error(error instanceof Error ? (error.stack ?? error.message) : error)
  process.exitCode = 1
})
