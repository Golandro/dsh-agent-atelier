/**
 * 单个 chunk 的打包函数（`scripts/build-chunks.mjs` 与产物守卫共用）。
 *
 * 抽出来是为了让「chunk 长什么样」只有一个实现：产物守卫用同一份函数跑一个
 * 含 JSX 的探针条目，验证 automatic runtime 下 jsx-runtime 真的留在 external、
 * 没有被内联成第二份运行时——而不是在测试里另抄一份 vite 配置。
 */
import { readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'

import { build } from 'vite'
import { esbuildJsx } from './jsx-runtime.mjs'

/**
 * 用一个条目跑一遍 vite 库模式构建，返回产物 JS 文本。
 *
 * @param {object} options
 * @param {string} options.root 仓库根（vite 的 root，也是条目解析基准）
 * @param {string} options.entry 条目路径（相对 root 或绝对）
 * @param {string[]} options.formats 产物格式（`['cjs']` / `['iife']`）
 * @param {string} [options.globalName] IIFE 的全局名（只有 IIFE 需要）
 * @param {string[]} [options.external] 平台注入的 external 集合
 * @param {string} options.outDir 产物目录（构建后由调用方清理）
 * @returns {Promise<string>} 首个格式的产物文本
 */
export async function buildChunk({ root, entry, formats, globalName, external, outDir }) {
  await build({
    configFile: false,
    root,
    logLevel: 'warn',
    esbuild: esbuildJsx,
    // 浏览器里没有 Node 的 process：依赖（react/tanstack/codemirror）都会读
    // process.env.NODE_ENV，不在这里静态替换就会在 chunk 加载时报
    // "process is not defined"（列表/编辑器整个 chunk 起不来）。
    define: { 'process.env.NODE_ENV': JSON.stringify('production') },
    build: {
      target: 'es2022',
      minify: false,
      outDir,
      emptyOutDir: true,
      lib: {
        entry: resolve(root, entry),
        formats,
        ...(globalName === undefined ? {} : { name: globalName }),
        fileName: (format) => `chunk.${format}.js`,
      },
      rollupOptions: external === undefined ? {} : { external, output: { exports: 'named' } },
    },
  })
  return readFileSync(join(outDir, `chunk.${formats[0]}.js`), 'utf8')
}
