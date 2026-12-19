/**
 * 客户端单入口 Vite lib CJS 构建配置组装（规格 #173 / 票 #174）。
 *
 * 这里只负责把 `src/client-build/` 的 chunk 元数据 / 插件 / source map 路径策略
 * 组装成 `InlineConfig`；规则与实现的单一落点分别在各内聚模块。
 */
import { resolve } from 'node:path'

import type { InlineConfig } from 'vite'
import {
  CLIENT_CHUNK_FILE_PATTERN,
  CLIENT_ENTRY,
  CLIENT_ENTRY_FILE,
  registrationBanner,
} from './client-build/chunks.ts'
import { ROOT } from './client-build/paths.ts'
import { createClientPlugins } from './client-build/plugins.ts'
import { sourcemapSourcePath } from './client-build/sourcemap.ts'
import { PLATFORM_EXTERNALS } from './platform-runtime.mjs'

/** 客户端项目的单入口 Vite lib CJS 配置工厂。 */
export function createClientConfig(): InlineConfig {
  return {
    configFile: false,
    root: ROOT,
    logLevel: 'warn',
    plugins: createClientPlugins(),
    define: { 'process.env.NODE_ENV': JSON.stringify('production') },
    oxc: {
      jsx: { runtime: 'automatic', importSource: 'react', development: false },
    },
    build: {
      outDir: 'lib',
      emptyOutDir: false,
      sourcemap: true,
      lib: {
        entry: resolve(ROOT, CLIENT_ENTRY),
        formats: ['cjs'],
      },
      rolldownOptions: {
        experimental: { nativeMagicString: true },
        external: PLATFORM_EXTERNALS,
        output: {
          entryFileNames: CLIENT_ENTRY_FILE,
          chunkFileNames: CLIENT_CHUNK_FILE_PATTERN,
          exports: 'named',
          sourcemapExcludeSources: false,
          sourcemapPathTransform: sourcemapSourcePath,
          banner: registrationBanner,
          intro: 'var module = { exports: {} }; var exports = module.exports;',
          footer: 'return module.exports; } });',
        },
      },
    },
  }
}
