/**
 * 文档示例守卫（审计 F4）：现行文档的每个 fenced code block 必须显式分类。
 *
 * - `ts` / `tsx` / `js` 代码块全部交给项目 TypeScript 编译器按当前源码检查
 *   （tsconfig 选项、package 入口映射到 src 源文件，不依赖已构建的 lib/）；
 * - 其他语言（bash / sh / text / markdown / yaml / json …）必须显式带
 *   `not-code` 标记，否则报「未分类」；`ts` / `tsx` / `js` 不得标 `not-code`。
 * - 没有语言标识的块同样视为未分类。
 *
 * 检查是逐块独立模块：块内的 import 从包名或相对源码路径解析；诊断行号映射回
 * 原文档行号。基线与其它文档守卫共用 `doc-guard.mjs` 协议。
 */
import { existsSync, readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import ts from 'typescript'
import { collectCurrentDocs } from './doc-utils.mjs'
import { defineDocGuard } from './doc-guard.mjs'
import { ROOT } from './paths.mjs'

const CHECKABLE = new Map([
  ['ts', 'ts'],
  ['tsx', 'tsx'],
  ['js', 'js'],
  ['javascript', 'js'],
])

const PACKAGE_PATHS = {
  'dsh-agent-atelier': ['./src/index.ts'],
  'dsh-agent-atelier/core': ['./src/dsh/host/core.ts'],
  'dsh-agent-atelier/assembly': ['./src/dsh/host/assembly.ts'],
  'dsh-agent-atelier/summon': ['./src/dsh/host/summon.ts'],
  'dsh-agent-atelier/providers/fs': ['./src/dsh/host/providers.ts'],
  'dsh-agent-atelier/client': ['./src/client/index.ts'],
}

const FALLBACK_OPTIONS = {
  target: ts.ScriptTarget.ES2024,
  lib: ['lib.es2024.d.ts', 'lib.dom.d.ts', 'lib.dom.iterable.d.ts'],
  module: ts.ModuleKind.ESNext,
  moduleResolution: ts.ModuleResolutionKind.Bundler,
  allowImportingTsExtensions: true,
  verbatimModuleSyntax: true,
  jsx: ts.JsxEmit.ReactJSX,
  esModuleInterop: true,
  strict: true,
  noUncheckedIndexedAccess: true,
  exactOptionalPropertyTypes: true,
  noImplicitOverride: true,
  noFallthroughCasesInSwitch: true,
  noUnusedLocals: true,
  noUnusedParameters: true,
  noEmit: true,
  skipLibCheck: true,
  types: [],
}

const pathKey = (file) => resolve(file)

/** 提取 Markdown 围栏代码块（开围栏行号、内容起始行、语言、info 与正文）。 */
export function extractFencedCodeBlocks(text) {
  const lines = text.split(/\r?\n/)
  const blocks = []
  let open = null
  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index]
    if (open === null) {
      const match = /^\s{0,3}(`{3,}|~{3,})(.*)$/.exec(line)
      if (match === null) continue
      const info = match[2].trim()
      open = {
        fenceChar: match[1][0],
        fenceLength: match[1].length,
        info,
        line: index + 1,
        contentStartLine: index + 2,
        contentLines: [],
      }
      continue
    }
    const marker = open.fenceChar === '`' ? '`' : '~'
    const close = new RegExp('^\\s{0,3}' + marker + '{' + open.fenceLength + ',}\\s*$').test(line)
    if (close) {
      const tokens = open.info === '' ? [] : open.info.split(/\s+/)
      const lang = (tokens[0] ?? '').toLowerCase()
      blocks.push({
        line: open.line,
        endLine: index + 1,
        contentStartLine: open.contentStartLine,
        info: open.info,
        lang,
        notCode: tokens.includes('not-code'),
        content: open.contentLines.join('\n'),
      })
      open = null
      continue
    }
    open.contentLines.push(line)
  }
  return blocks
}

function loadCompilerOptions(root) {
  const configPath = join(root, 'tsconfig.json')
  let options = FALLBACK_OPTIONS
  if (existsSync(configPath)) {
    const read = ts.readConfigFile(configPath, (file) => readFileSync(file, 'utf8'))
    if (read.error === undefined) {
      const parsed = ts.parseJsonConfigFileContent(read.config, ts.sys, root, undefined, configPath)
      options = parsed.options
    }
  }
  return {
    ...options,
    noEmit: true,
    skipLibCheck: true,
    allowJs: true,
    checkJs: true,
    paths: { ...(options.paths ?? {}), ...PACKAGE_PATHS },
    // TS 6 的 paths 基路径；设置它可避免已弃用的 baseUrl。
    pathsBasePath: root,
  }
}

function compileBlocks(root, blocks) {
  const options = loadCompilerOptions(root)
  const virtualSources = new Map()
  for (const block of blocks) {
    const virtualPath = pathKey(join(root, `${block.file}.doc-example-${block.line}.${block.ext}`))
    block.virtualPath = virtualPath
    virtualSources.set(virtualPath, block.content)
  }
  const host = ts.createCompilerHost(options)
  const baseGetSourceFile = host.getSourceFile.bind(host)
  const baseFileExists = host.fileExists.bind(host)
  const baseReadFile = host.readFile.bind(host)
  host.fileExists = (file) => virtualSources.has(pathKey(file)) || baseFileExists(file)
  host.readFile = (file) => virtualSources.get(pathKey(file)) ?? baseReadFile(file)
  host.getSourceFile = (file, languageVersion, onError, shouldCreateNewSourceFile) => {
    const text = virtualSources.get(pathKey(file))
    if (text !== undefined) return ts.createSourceFile(file, text, languageVersion, true)
    return baseGetSourceFile(file, languageVersion, onError, shouldCreateNewSourceFile)
  }

  const program = ts.createProgram([...virtualSources.keys()], options, host)
  const byVirtual = new Map(blocks.map((block) => [block.virtualPath, block]))
  const problems = []
  for (const diagnostic of ts.getPreEmitDiagnostics(program)) {
    if (diagnostic.category !== ts.DiagnosticCategory.Error) continue
    const message = ts.flattenDiagnosticMessageText(diagnostic.messageText, '\n').trim()
    if (diagnostic.file === undefined) {
      problems.push(`示例编译失败：${message}`)
      continue
    }
    const block = byVirtual.get(pathKey(diagnostic.file.fileName))
    if (block === undefined) continue
    let docLine = block.contentStartLine
    if (diagnostic.start !== undefined) {
      docLine += diagnostic.file.getLineAndCharacterOfPosition(diagnostic.start).line
    }
    problems.push(`示例类型错误：${block.file}:${docLine}（${block.lang}）：${message}`)
  }
  return problems
}

/** 扫描并检查现行文档的全部 fenced code block。 */
export function analyzeDocExamples(root = ROOT) {
  const files = collectCurrentDocs(root)
  const blocks = []
  const problems = []
  for (const file of files) {
    const text = readFileSync(join(root, file), 'utf8')
    for (const block of extractFencedCodeBlocks(text)) {
      block.file = file
      blocks.push(block)
    }
  }
  const checkable = []
  let notCode = 0
  for (const block of blocks) {
    const ext = CHECKABLE.get(block.lang)
    if (ext !== undefined) {
      block.ext = ext
      if (block.notCode) {
        problems.push(`代码块不得标 not-code：${block.file}:${block.line} 的 ${block.lang} 块必须由类型检查器检查`)
        continue
      }
      checkable.push(block)
      continue
    }
    if (block.notCode) {
      notCode += 1
      continue
    }
    problems.push(`代码块未分类：${block.file}:${block.line} 的语言「${block.lang === '' ? '(无)' : block.lang}」既不是 ts/tsx/js，也未显式标注 not-code`)
  }
  if (checkable.length > 0) problems.push(...compileBlocks(root, checkable))
  return {
    files: files.length,
    blocks: blocks.length,
    checked: checkable.length,
    notCode,
    problems,
    scanned: files,
  }
}

export const docExamplesGuard = defineDocGuard({
  kind: 'doc-examples',
  label: '文档示例',
  baselinePath: 'scripts/checklist/doc-examples-baseline.json',
  writeCommand: 'node scripts/check.mjs --write-doc-examples-baseline',
  analyze: analyzeDocExamples,
  measure: (scan) => ({ files: scan.files, blocks: scan.blocks, checked: scan.checked, notCode: scan.notCode }),
  detail: ({ scan, problems }) => problems.length > 0
    ? `${problems.length} 处问题（扫描 ${scan.files} 个现行文档 · ${scan.blocks} 个代码块）`
    : `${scan.blocks} 个代码块全部分类（检查 ${scan.checked} · not-code ${scan.notCode} · 扫描 ${scan.files} 个现行文档）`,
  writeDetail: (scan) => `文档示例基线已重写（${scan.blocks} 个代码块 · 检查 ${scan.checked} · not-code ${scan.notCode}${scan.problems.length > 0 ? ` · ${scan.problems.length} 处问题` : ''}）`,
})

export const runDocExamples = docExamplesGuard.run
