/**
 * 票 05 / 59 / 110 的懒加载构建链守卫：不跑 tsc（host 产物与本测试无关），直接重放
 * 两个构建脚本，然后断言四份浏览器产物的形状——
 *
 *   lib/client.js          轻壳：零 CodeMirror/TanStack，chunk 缝就位，JSX 走 automatic
 *   lib/client.editor.js   CodeMirror chunk：注册形状 + react-free
 *   lib/client.list.js     TanStack chunk：注册形状 + 平台 react 运行时保持外部
 *   lib/client.registry.js registry 页 chunk：注册形状 + 平台 react 运行时保持外部 + 不互引
 *
 * 产物形状由 DSH 模块加载器的 on-demand chunk 通道决定（CLIENT_CHUNK 名字
 * 规则 + `__ModuleLoader__.load({ id, chunk, factory })` 注册），任何漂移都
 * 会在真机上以「编辑器/列表永远加载中」的形式爆炸，所以在这里钉死。
 *
 * JSX 口径（票 110）：全局 automatic runtime，TSX 直接编译成对
 * `react/jsx-runtime` 的 require，由宿主平台 seed 提供。断言不写死「应该有哪些
 * 外部」，而是**从真实产物里抽出非相对 require**，再与源码的实际 import 对照：
 * 有 JSX 就必须有 jsx-runtime 的 external require，源码运行期 import 了哪个平台模块，
 * 产物就必须把它留成 external require（而不是内联），且产物里不许出现内联的
 * jsx-runtime shim（那会让每个 chunk 各带一份运行时）。
 *
 * 平台 external 清单（#151 Q19-2）：唯一来源 `scripts/platform-runtime.mjs`——React 运行时面加
 * 宿主平台模块 `ui-primitives`（bare 与 `/client`）。import 矩阵与 chunk 构建读同一份。
 */
import { execFileSync } from 'node:child_process'
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { runInNewContext } from 'node:vm'
import * as React from 'react'
import * as JsxRuntime from 'react/jsx-runtime'
import ts from 'typescript'
import { PLATFORM_EXTERNALS, PRIMITIVES_EXTERNALS } from '../scripts/platform-runtime.mjs'
import { scanImports } from '../scripts/checklist/matrix.mjs'
import { beforeAll, describe, expect, it } from 'vitest'

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..')

const PACKAGE_NAME = 'dsh-agent-atelier'
/** The loader's on-demand chunk name rule, applied to what the build actually emitted. */
const CHUNK_NAME_RE = /^client\.[A-Za-z0-9][A-Za-z0-9._-]*\.js$/

/**
 * 平台注入的运行时模块清单：React 运行时面（`react` 本体 + automatic JSX 转换合成的
 * `react/jsx-runtime`）加宿主平台模块 `ui-primitives`。集合取自构建链的那一份
 * （`scripts/platform-runtime.mjs`），测试不手抄第二份名单——「构建说 external 的是这些」与
 * 「产物里 require 的是这些」对不上时，下面的断言会当场炸。
 */
const PLATFORM_RUNTIME: readonly string[] = PLATFORM_EXTERNALS

/**
 * 一个产物**应该**出现的外部 require 集合——由源码的实际 import 推出，不是手写常量：
 * 平台清单里每个成员，当且仅当该条目的源码树真的用到它时才算数。`react` 与
 * `ui-primitives` 看源码的运行期 import；`react/jsx-runtime` 不出现在源码 AST 里
 * （转译期才合成），所以看该树里有没有 JSX 节点。
 *
 * 今天 list / registry chunk 的运行期源码 import 了 `ui-primitives`，且 TSX 源码含 JSX，
 * 所以它们的期望集合自动包含 `react`、`react/jsx-runtime` 与该 `ui-primitives` 说明符；
 * 编辑器 chunk 仍是 react-free 的 IIFE，期望集合为空；`src/client`（主 bundle 的 TSX
 * 模块）与 JSX 探针则两个 React 面都要。换成宿主原语或迁移到 TSX 的那一天，这条期望
 * 自己会翻面，不需要有人回来改测试。
 */
function expectedExternals(sourceDir: string): string[] {
  return PLATFORM_RUNTIME.filter((specifier) => sourceUsesPlatformModule(sourceDir, specifier)).sort()
}

/** 某个构建入口对应的源码文件；主壳扫描不吃发布 chunk（chunk 有各自的入口与产物断言）。 */
function sourceFiles(relativeDir: string): string[] {
  const out: string[] = []
  const root = join(ROOT, relativeDir)
  const walk = (dir: string): void => {
    for (const name of readdirSync(dir)) {
      const path = join(dir, name)
      if (statSync(path).isDirectory()) {
        if (relativeDir === 'src/client' && dir === root && name === 'chunks') continue
        walk(path)
      } else if (/\.tsx?$/.test(name) && !name.endsWith('.d.ts')) {
        out.push(path)
      }
    }
  }
  walk(root)
  return out
}

/** 该源码树是否真的在运行期用到一个平台模块（判定口径与 import 矩阵同一份 AST 实现）。 */
function sourceUsesPlatformModule(sourceDir: string, specifier: string): boolean {
  if (specifier === 'react/jsx-runtime') return countJsxNodes(sourceDir) > 0
  return sourceFiles(sourceDir).some((path) =>
    scanImports(path, readFileSync(path, 'utf8')).some((imp) => imp.source === specifier && imp.runtime),
  )
}

/**
 * 产物里实际出现的非相对 `require` 说明符（按首次出现去重）——外部依赖集合的
 * 唯一判据。不读构建脚本里的配置常量，只读构建刚写出来的文件，脚本改了而产物
 * 没跟上时这条断言会先炸。
 */
function externalRequires(code: string): string[] {
  const found: string[] = []
  for (const match of code.matchAll(/require\("([^"]+)"\)/g)) {
    const specifier = match[1]!
    if (specifier.startsWith('.')) continue
    if (!found.includes(specifier)) found.push(specifier)
  }
  return found
}

/**
 * 内联的 react 元素工厂指纹：external 化之后产物里**不该**出现。esbuild/rolldown
 * 把 jsx-runtime 当普通模块打进产物时，会连 react 的元素符号一起抄进来；React 18
 * 写 `Symbol.for('react.element')`，19 写 `Symbol.for("react.transitional.element")`。
 */
const INLINED_JSX_RUNTIME = /Symbol\.for\(\s*['"]react\.(?:transitional\.)?element['"]\s*\)/

function inlinesJsxRuntime(code: string): boolean {
  return INLINED_JSX_RUNTIME.test(code)
}

/**
 * 用**发布构建同一份实现**（`scripts/chunk-build.mjs` + `scripts/jsx-runtime.mjs`）
 * 打包一个含 JSX 的探针条目，返回产物文本。发布 chunk 中 list / registry 已是 TSX/JSX，
 * editor chunk 仍是 react-free 的纯 DOM；探针仍用同一份发布配置观察含 JSX 的 chunk
 * 产物形状，配置只有一份，不会与发布路径漂移。
 *
 * **懒加载缓存**：三个用例读的是同一份产物，构建只跑一次（起一个 vite 子进程）。
 * 缓存的是「已经构建好的产物文本」，不是「跳过的断言」——每个用例仍各自断言。
 */
let jsxProbeCode: string | undefined

function buildJsxProbe(): string {
  if (jsxProbeCode !== undefined) return jsxProbeCode
  const outDir = join(ROOT, 'lib/.jsx-probe')
  execFileSync(process.execPath, [join(ROOT, 'scripts/build-jsx-probe.mjs'), outDir], { cwd: ROOT, stdio: 'pipe' })
  jsxProbeCode = readFileSync(join(outDir, 'chunk.cjs.js'), 'utf8')
  return jsxProbeCode
}

/**
 * 一个条目源码树里真实的 JSX 节点数：产物该不该要 jsx-runtime，由它决定而不是
 * 由测试里写死的期望值决定。list / registry chunk 的 TSX 源码含 JSX（非 0），
 * editor chunk 仍是 0（纯 DOM）；断言按实际 import / JSX 事实自推导。
 */
function countJsxNodes(relativeDir: string): number {
  let count = 0
  for (const path of sourceFiles(relativeDir)) {
    const source = readFileSync(path, 'utf8')
    const file = ts.createSourceFile(path, source, ts.ScriptTarget.ES2022, true, path.endsWith('.tsx') ? ts.ScriptKind.TSX : ts.ScriptKind.TS)
    const visit = (node: ts.Node): void => {
      if (ts.isJsxElement(node) || ts.isJsxSelfClosingElement(node) || ts.isJsxFragment(node)) count += 1
      ts.forEachChild(node, visit)
    }
    visit(file)
  }
  return count
}

let main = ''
let editor = ''
let list = ''
let registry = ''

/**
 * Run one build script and, if it fails, rethrow with the log attached.
 *
 * 簇 P: `stdio: 'pipe'` kept the output out of the reporter, so a broken build
 * surfaced as a bare "Command failed" with the actual error swallowed. Keeping
 * the build inside this suite (rather than a separate `check:build` job) is the
 * documented default — `pnpm run check` semantics stay unchanged — so the log
 * has to reach the person reading the failure.
 */
function runBuild(script: string): void {
  try {
    execFileSync('node', [script], { cwd: ROOT, stdio: 'pipe' })
  } catch (error) {
    const failure = error as { stdout?: Buffer; stderr?: Buffer; message?: string }
    const log = [failure.stdout?.toString() ?? '', failure.stderr?.toString() ?? ''].join('').trim()
    throw new Error(`${script} 构建失败：${failure.message ?? '未知错误'}
${log || '(构建脚本没有输出)'}`)
  }
}

beforeAll(() => {
  runBuild('scripts/build-client.mjs')
  runBuild('scripts/build-chunks.mjs')
  const read = (name: string): string => {
    const path = join(ROOT, 'lib', name)
    expect(existsSync(path), `lib/${name} 应由构建产生`).toBe(true)
    return readFileSync(path, 'utf8')
  }
  main = read('client.js')
  editor = read('client.editor.js')
  list = read('client.list.js')
  registry = read('client.registry.js')
})

describe('产物文件名', () => {
  it('每个 chunk 产物名都符合 CLIENT_CHUNK 规则', () => {
    // The rule used to be asserted against string literals written beside it,
    // which could never fail; here it judges the files the build just emitted.
    // `client.js` is the shell, not a chunk: the rule covers `client.<name>.js` only.
    const emitted = readdirSync(join(ROOT, 'lib')).filter((name) => name.startsWith('client.') && name.endsWith('.js') && name !== 'client.js')
    expect(emitted.length).toBeGreaterThan(0)
    for (const name of emitted) expect(name, name).toMatch(CHUNK_NAME_RE)
  })
})

describe('主 client bundle（轻壳）', () => {
  it('以模块加载器注册形状开场', () => {
    expect(main).toContain(`window.__ModuleLoader__.load({ id: "${PACKAGE_NAME}"`)
    expect(main).toContain('factory: (require) => {')
  })

  it('不含 CodeMirror / TanStack（Q4 裁决：主 bundle 零重依赖）', () => {
    expect(main).not.toContain('@codemirror')
    expect(main).not.toContain('@tanstack')
    expect(main).not.toContain('require("codemirror')
  })

  it('懒加载缝：chunk-loader 被替换为 require.async 转发', () => {
    expect(main).toContain("loadEditorChunk: () => localRequire.async('./client.editor.js')")
    expect(main).toContain("loadListChunk: () => localRequire.async('./client.list.js')")
    expect(main).toContain("loadRegistryChunk: () => localRequire.async('./client.registry.js')")
    expect(main).toContain('localRequire.async = require.async')
  })

  it('JSX 走 automatic runtime：主壳 TSX 模块编译成对 react/jsx-runtime 的 require', () => {
    // 主壳（src/client 下除 chunks 外的 TSX 模块）含 JSX。转译期合成的 require 是
    // **非相对**说明符，remapLocalRequires 只重映射相对路径，所以它原样透传给模块
    // 加载器的 require —— 宿主 seed 提供该平台模块。
    expect(countJsxNodes('src/client')).toBeGreaterThan(0)
    expect(main).toContain('require("react/jsx-runtime")')
    // 平台外部依赖集合恰好是 react 的运行时面，一个不多一个不少。
    expect([...externalRequires(main)].sort()).toEqual(expectedExternals('src/client'))
    // 没有把 jsx-runtime 的 shim 内联进主壳（那是第二份运行时）。
    expect(inlinesJsxRuntime(main)).toBe(false)
  })

  it('主 bundle 复用的宿主原语保持 external（不内联）', () => {
    // #157：主 bundle 的 Button / Tag / PathLabel / 图标经宿主平台模块 ui-primitives
    // 解析；产物必须把它作为 external require 留给宿主加载器。
    expect(externalRequires(main).some((specifier) => PRIMITIVES_EXTERNALS.includes(specifier))).toBe(true)
  })

  it('页面样式仍以 plugin marker 幂等注入，且继续挂在 .agent-atelier-page 下', () => {
    // #157：样式收口不改变注入机制（CSS_STYLE_MARKER = dsh-agent-atelier#page + ensure()），
    // 也不放松作用域锚点。
    expect(main).toContain('dsh-agent-atelier#page')
    expect(main).toContain('function ensure()')
    expect(main).toContain('style[data-plugin="')
    expect(main).toContain('.agent-atelier-page')
  })
})

describe('编辑器 chunk（lib/client.editor.js）', () => {
  it('以模块加载器注册形状开场，chunk 名写在注册里', () => {
    expect(editor).toContain(`window.__ModuleLoader__.load({`)
    expect(editor).toContain(`id: "${PACKAGE_NAME}"`)
    expect(editor).toContain('chunk: "client.editor.js"')
  })

  it('暴露 createDocumentEditor（chunk 契约的出口）', () => {
    expect(editor).toContain('createDocumentEditor')
  })

  it('react-free：不 require react，也不 require react/jsx-runtime', () => {
    // 编辑器面是纯 DOM + CodeMirror，不经平台 react；automatic 口径不该给它凭空
    // 拉进 jsx-runtime（IIFE chunk 没有 require 通道，真拉进来会直接炸在真机上）。
    expect(externalRequires(editor)).toEqual([])
    expect(externalRequires(editor).some((specifier) => PRIMITIVES_EXTERNALS.includes(specifier))).toBe(false)
    expect(editor).not.toContain('require("react")')
    expect(editor).not.toContain('require("react/jsx-runtime")')
    expect(inlinesJsxRuntime(editor)).toBe(false)
  })

  it('确实内联了 CodeMirror（懒加载的不是空壳）', () => {
    expect(editor).toContain('EditorView')
  })
})

describe('列表 chunk（lib/client.list.js）', () => {
  it('以模块加载器注册形状开场，chunk 名写在注册里', () => {
    expect(list).toContain(`window.__ModuleLoader__.load({`)
    expect(list).toContain(`id: "${PACKAGE_NAME}"`)
    expect(list).toContain('chunk: "client.list.js"')
  })

  it('暴露 AgentListView，外部依赖集合与源码的 JSX 事实一致', () => {
    expect(list).toContain('AgentListView')
    expect([...externalRequires(list)].sort()).toEqual(expectedExternals('src/client/chunks/list'))
    expect(externalRequires(list).some((specifier) => PRIMITIVES_EXTERNALS.includes(specifier))).toBe(true)
    expect(inlinesJsxRuntime(list)).toBe(false)
  })

  it('自包含冻结求值器（chunk 不回引主 bundle）', () => {
    expect(list).toContain('evaluateAgentQuery')
  })

  it('不 import registry chunk（两个 chunk 互不依赖）', () => {
    expect(list).not.toContain('ModelRegistryView')
    expect(list).not.toContain('PromptRegistryView')
  })
})

describe('registry chunk（lib/client.registry.js）', () => {
  it('以模块加载器注册形状开场，chunk 名写在注册里', () => {
    expect(registry).toContain(`window.__ModuleLoader__.load({`)
    expect(registry).toContain(`id: "${PACKAGE_NAME}"`)
    expect(registry).toContain('chunk: "client.registry.js"')
  })

  it('暴露两个 registry 视图，外部依赖集合与源码的 JSX 事实一致', () => {
    expect(registry).toContain('ModelRegistryView')
    expect(registry).toContain('PromptRegistryView')
    expect([...externalRequires(registry)].sort()).toEqual(expectedExternals('src/client/chunks/registry'))
    expect(externalRequires(registry).some((specifier) => PRIMITIVES_EXTERNALS.includes(specifier))).toBe(true)
    expect(inlinesJsxRuntime(registry)).toBe(false)
  })

  it('空壳只挂类名：内联 ListPane 结构、不引 TanStack/CodeMirror', () => {
    expect(registry).toContain('list-pane')
    expect(registry).toContain('模型关联')
    expect(registry).toContain('系统提示词')
    expect(registry).not.toContain('@tanstack')
    expect(registry).not.toContain('@codemirror')
  })

  it('不 import list chunk（两个 chunk 互不依赖）', () => {
    expect(registry).not.toContain('AgentListView')
    expect(registry).not.toContain('evaluateAgentQuery')
  })

  it('注册的 factory 只认 react 运行时面时能跑通并导出两个视图', () => {
    // 重放模块加载器的注册通道：factory 执行成功 = 真机 chunk 通道不会卡在
    // 「加载中」。fake require **只**认平台 react 运行时面（react 与
    // react/jsx-runtime，后者直接给 react 的 jsx-runtime 命名空间），任何其它
    // specifier 立刻抛错——「多要一个依赖就失败」这条性质不能因为口径统一而丢。
    const requested: string[] = []
    const registrations: { factory: (require: (spec: string) => unknown) => Record<string, unknown> }[] = []
    runInNewContext(registry, {
      window: { __ModuleLoader__: { load: (registration: never) => registrations.push(registration) } },
    })
    expect(registrations).toHaveLength(1)
    const exports = registrations[0]!.factory((specifier) => {
      requested.push(specifier)
      if (specifier === 'react') return React
      if (specifier === 'react/jsx-runtime') return JsxRuntime
      // 宿主平台模块清单里的 ui-primitives 由宿主加载器提供；这里只看工厂顶层形状，
      // 不渲染组件，所以返回空模块即可（真实加载在 jsdom 宿主桩套件里验证）。
      if (PRIMITIVES_EXTERNALS.includes(specifier)) return {}
      throw new Error(`unexpected chunk external: ${specifier}`)
    })
    expect(typeof exports.ModelRegistryView).toBe('function')
    expect(typeof exports.PromptRegistryView).toBe('function')
    // 真跑过的 specifier 必须是平台运行时面的子集。registry chunk 的 TSX 源码含 JSX，
    // 会要 react 与 react/jsx-runtime（都在平台面上）；精确的 external 集合由产物断言
    // 钉住，两条合起来才是完整判据。
    expect(requested.every((specifier) => PLATFORM_RUNTIME.includes(specifier))).toBe(true)
    expect(requested).toContain('react')
    expect(requested.some((specifier) => PRIMITIVES_EXTERNALS.includes(specifier))).toBe(true)
  })
})

describe('含 JSX 的 chunk 构建形状（探针，票 110）', () => {
  it('JSX 转成 react/jsx-runtime 的 external require，不内联第二份运行时', () => {
    // 发布 chunk 里 list / registry 已含 JSX，探针仍用同一份构建配置观察含 JSX 的
    // chunk 产物形状（非相对 require 集合 + 有没有内联的元素工厂），不依赖配置常量。
    const code = buildJsxProbe()
    expect(countJsxNodes('test/fixtures/jsx-probe')).toBeGreaterThan(0)
    expect([...externalRequires(code)].sort()).toEqual(expectedExternals('test/fixtures/jsx-probe'))
    expect(inlinesJsxRuntime(code)).toBe(false)
  })

  it('少给一个平台依赖就立刻失败（fake require 不放水）', () => {
    // 反向探针：同一份探针产物只给 `react`、不给 `react/jsx-runtime`，必须抛错。
    // 这条证明上面两个用例里的 fake require 是真的严格——「多要一个依赖就失败」
    // 这条性质没有因为口径统一而变松。
    const code = buildJsxProbe()
    const module = { exports: {} as Record<string, unknown> }
    expect(() =>
      new Function('require', 'module', 'exports', code)((specifier: string) => {
        if (specifier === 'react') return React
        throw new Error(`unexpected chunk external: ${specifier}`)
      }, module, module.exports),
    ).toThrow(/unexpected chunk external: react\/jsx-runtime/)
  })

  it('探针产物在只认平台 react 运行时面的 require 下能跑通', () => {
    // 与真机 chunk 通道同构：只给 react 与 react/jsx-runtime，其它 specifier 立刻失败。
    const code = buildJsxProbe()
    const module = { exports: {} as Record<string, unknown> }
    new Function('require', 'module', 'exports', code)((specifier: string) => {
      if (specifier === 'react') return React
      if (specifier === 'react/jsx-runtime') return JsxRuntime
      throw new Error(`unexpected chunk external: ${specifier}`)
    }, module, module.exports)
    expect(typeof module.exports.JsxProbe).toBe('function')
  })
})
