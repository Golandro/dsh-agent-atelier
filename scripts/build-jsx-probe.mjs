#!/usr/bin/env node
/**
 * 产物守卫的探针构建（票 110）：把 `test/fixtures/jsx-probe/entry.tsx` 用**发布
 * chunk 同一份实现**打包成一个 CJS 产物，供 `test/client-build.test.ts` 断言
 * 「automatic runtime 下 jsx-runtime 留在 external、没有被内联」。
 *
 * 单独成一个脚本（而不是让测试 import vite）：构建跑在子进程里，vite 的加载
 * 开销与日志都不进测试进程；产物目录由调用方给（`lib/` 下，随构建产物一起被
 * .gitignore 忽略）。
 *
 * 用法：node scripts/build-jsx-probe.mjs <outDir>
 */
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

import { buildChunk } from './chunk-build.mjs'
import { REACT_EXTERNALS } from './jsx-runtime.mjs'

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const outDir = resolve(ROOT, process.argv[2] ?? 'lib/.jsx-probe')

await buildChunk({
  root: ROOT,
  entry: 'test/fixtures/jsx-probe/entry.tsx',
  formats: ['cjs'],
  external: REACT_EXTERNALS,
  outDir,
})
console.log(`built JSX probe → ${outDir}/chunk.cjs.js`)
