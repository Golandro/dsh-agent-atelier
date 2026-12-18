/**
 * 共享 AST 缓存（票 96 的性能件）。
 *
 * `check` 的 import 矩阵与 ui-copy 扫的是**同一批** `src/` 文件；各自
 * `ts.createSourceFile` 一次，等于把 117 个文件解析两遍（实测每遍 ~200ms）。
 * 这里按文件名缓存解析结果，并在命中前比对源码文本：文本一变就重新解析，
 * 不会读到旧 AST。
 *
 * 只缓存**不可变**的 `SourceFile`（`setParentNodes: false`）。解析出的节点一旦
 * 被调用方改写就会串味，所以约定是只读——两个使用方都只读。
 */
import ts from 'typescript'

/** @type {Map<string, {text: string, parsed: ts.SourceFile}>} */
const cache = new Map()

/**
 * 解析一个源文件（带缓存）。
 * @param {string} fileName 用于推断脚本类型（`.ts`/`.tsx`）与报告路径
 * @param {string} text 源码
 * @returns {ts.SourceFile}
 */
export function parseSourceFile(fileName, text) {
  const hit = cache.get(fileName)
  if (hit !== undefined && hit.text === text) return hit.parsed
  const kind = fileName.endsWith('.tsx') ? ts.ScriptKind.TSX : ts.ScriptKind.TS
  const parsed = ts.createSourceFile(fileName, text, ts.ScriptTarget.Latest, false, kind)
  cache.set(fileName, { text, parsed })
  return parsed
}

/** 清空缓存（自测与长驻进程用；`check` 是一次性进程，通常不需要）。 */
export function clearParseCache() {
  cache.clear()
}
