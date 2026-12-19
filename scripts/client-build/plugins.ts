/**
 * 客户端 Vite 构建插件集合（规格 #173 / 票 #174）：
 *   - chunk-loader：按 `CLIENT_CHUNKS` 元数据把 `chunk-loader.ts` 换成动态 import；
 *   - CSS 内联：把本仓 `.css` 导入换成幂等 `ensure()` 虚拟模块（不产出 CSS asset）；
 *   - 动态 chunk require 改写：把 CJS 产物里的包内 chunk require 改写成宿主 `require.async`。
 */
import { readFileSync } from 'node:fs'
import { dirname, isAbsolute, relative, resolve } from 'node:path'

import type { Plugin } from 'vite'
import {
  CLIENT_CHUNKS,
  PACKAGE_CHUNK_FILE_REGEX_SOURCE,
  PACKAGE_NAME,
} from './chunks.ts'
import { ROOT, toPosix } from './paths.ts'

const CHUNK_LOADER_SOURCE = 'src/dsh/client/chunk-loader.ts'
const STYLE_MARKER = `${PACKAGE_NAME}#page`
const CSS_VIRTUAL_PREFIX = '\0atelier-style:'

/** 构建期把 `chunk-loader.ts` 换成三个 chunk 源入口的动态 import。 */
function chunkLoaderPlugin(): Plugin {
  const loaderPath = resolve(ROOT, CHUNK_LOADER_SOURCE)
  const loaderId = toPosix(loaderPath)
  return {
    name: 'atelier-chunk-loader',
    enforce: 'pre',
    load(id) {
      if (toPosix(id) !== loaderId) return null
      const loaderDir = dirname(loaderPath)
      const lines: string[] = []
      for (const chunk of CLIENT_CHUNKS) {
        const specifier = toPosix(relative(loaderDir, resolve(ROOT, chunk.entry)))
        const importSpecifier = specifier.startsWith('.') ? specifier : `./${specifier}`
        lines.push(
          `export function ${chunk.loader}() {`,
          `  return import(${JSON.stringify(importSpecifier)})`,
          '}',
          '',
        )
      }
      return lines.join('\n')
    },
  }
}

/** 拦截本仓源码的 `.css` 导入，返回不以 `.css` 结尾的虚拟 id。 */
function repoCssPlugin(): Plugin {
  const physicalByVirtualId = new Map<string, string>()
  const virtualCssId = (physicalPath: string): string => {
    const virtualId = `${CSS_VIRTUAL_PREFIX}${toPosix(physicalPath).slice(0, -'.css'.length)}`
    physicalByVirtualId.set(virtualId, physicalPath)
    return virtualId
  }
  return {
    name: 'atelier-css-inline',
    enforce: 'pre',
    resolveId(source, importer) {
      if (importer === undefined || source.includes('\0')) return null
      const importerPath = importer.split('?')[0]!
      if (importerPath.startsWith('\0')) return null
      const request = source.split('?')[0]!
      if (!request.endsWith('.css')) return null
      let absolutePath: string
      if (request.startsWith('.')) absolutePath = resolve(dirname(importerPath), request)
      else if (isAbsolute(request)) absolutePath = resolve(request)
      else return null
      const rootRelativeRaw = relative(ROOT, absolutePath)
      const rootRelative = toPosix(rootRelativeRaw)
      if (
        rootRelative === '..' ||
        rootRelative.startsWith('../') ||
        isAbsolute(rootRelativeRaw) ||
        /^[A-Za-z]:\//.test(rootRelative)
      ) return null
      if (rootRelative.split('/')[0] === 'node_modules') return null
      return virtualCssId(absolutePath)
    },
    load(id) {
      const cssPath = physicalByVirtualId.get(id)
      if (cssPath === undefined) return null
      const cssText = readFileSync(cssPath, 'utf8')
      return [
        `var cssText = ${JSON.stringify(cssText)};`,
        `var styleMarker = ${JSON.stringify(STYLE_MARKER)};`,
        'function ensure() {',
        "  if (typeof document === 'undefined') return;",
        '  var target = document.head || document.documentElement;',
        '  if (target === null) return;',
        "  var el = document.querySelector('style[data-plugin=\"' + styleMarker + '\"]');",
        '  if (el === null) {',
        "    el = document.createElement('style');",
        "    el.setAttribute('data-plugin', styleMarker);",
        '    target.appendChild(el);',
        '  }',
        '  if (el.textContent !== cssText) el.textContent = cssText;',
        '}',
        'ensure();',
        'export { ensure };',
        '',
      ].join('\n')
    },
  }
}

const CJS_DYNAMIC_CHUNK_RE = new RegExp(
  `Promise\\.resolve\\(\\)\\.then\\(\\s*\\(\\s*\\)\\s*=>\\s*require\\((['"])(\\.\\/${PACKAGE_CHUNK_FILE_REGEX_SOURCE})\\1\\)\\s*\\)`,
  'g',
)

/**
 * 把 Rolldown CJS 输出里的动态 chunk import 改写为宿主 `require.async(...)`。
 * 只命中包内 chunk 的 `Promise.resolve().then(() => require("./client.<name>.js"))`；
 * 用 Rolldown MagicString 在原位置做等长替换，不增减行数，source map 由 Rolldown 生成。
 */
function asyncChunkRequirePlugin(): Plugin {
  return {
    name: 'atelier-async-chunk-require',
    renderChunk(code, _chunk, _outputOptions, meta) {
      const magicString = meta.magicString
      if (magicString === undefined) {
        throw new Error('atelier-async-chunk-require 需要 Rolldown experimental.nativeMagicString')
      }
      let changed = false
      for (const match of code.matchAll(CJS_DYNAMIC_CHUNK_RE)) {
        const [whole, quote, specifier] = match
        const start = match.index ?? 0
        const replacement = `require.async(${quote}${specifier}${quote})`
        const padded = whole.includes('\n') ? replacement : replacement.padEnd(whole.length, ' ')
        magicString.overwrite(start, start + whole.length, padded)
        changed = true
      }
      return changed ? magicString : null
    },
  }
}

/** 客户端项目的 Vite 插件集合（chunk-loader 替换、CSS 内联、动态 require 改写）。 */
export function createClientPlugins(): Plugin[] {
  return [chunkLoaderPlugin(), repoCssPlugin(), asyncChunkRequirePlugin()]
}
