/**
 * 批次一（票 #101）的译者座位穿透测试：**三个发布 chunk 拿不到 ctx**，
 * `t` 只能经 props 线程进来；同一份组件代码换个座位就换语言。
 *
 * 覆盖：
 *   - 列表 chunk：列表标题 / 视图切换 / 搜索 / 筛选 / 排序 / 空态 / 行组件（含
 *     `layerLabel` 这类「纯助手返回文案」的盲区助手，票 #107 之前守卫看不见它们）；
 *   - 编辑器 chunk：块头 chrome（命令式 DOM，用最小 document 桩驱动）与
 *     「座位换了必须重建视图」的判据；
 *   - 编辑器挂载器 / registry 挂载器的加载态；
 *   - 工作空间选择器与 `workspaceChoiceLabel`（captain 点名的盲区助手）。
 */
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

import { createElement as h } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { afterEach, beforeAll, describe, expect, it } from 'vitest'

import { AgentListView } from '../src/client/chunks/list/index.tsx'
import { fillChrome } from '../src/client/chunks/editor/chrome.ts'
import { sameViewIdentity } from '../src/client/chunks/editor/layout.ts'
import { ModelRowView } from '../src/client/chunks/registry/model-rows.tsx'
import { EditorMount } from '../src/client/ui-react/editor-mount.tsx'
import { RegistryMount } from '../src/client/ui-react/registry-mount.tsx'
import { WorkspaceListbox, workspaceChoiceLabel } from '../src/client/ui-react/workspace-select.tsx'
import { USER_CHOICE } from '../src/client/ui-core/workspace-scope.ts'
import { AgentsWorkspace } from '../src/client/features/page.tsx'
import type { ControlClient } from '../src/control/index.ts'
import { testT, testTEn, withTranslator } from './support/i18n.ts'

import type { EditorHooks, HeadMeta } from '../src/client/chunks/editor/chrome.ts'
import type { AgentDefinition } from '../src/contract/index.ts'
import type { ControlSnapshot } from '../src/control/index.ts'
import type { AgentListViewProps } from '../src/dsh/client/chunk-contracts.ts'
import type { ReactElement } from 'react'

beforeAll(() => {
  const g = globalThis as unknown as Record<string, unknown>
  g.window = { innerWidth: 1280, addEventListener: () => {}, removeEventListener: () => {} }
  g.document = { documentElement: {} }
  g.getComputedStyle = () => ({ fontSize: '16px' })
})

const AGENT: AgentDefinition = {
  agentName: 'fast-agent',
  name: 'Fast Agent',
  description: '',
  body: '',
  source: 'user-dsh',
  origin: 'user',
  providerId: 'fs',
  extra: {},
  path: '/home/u/.dsh/agents/fast-agent/fast-agent.agent.md',
}

function snapshotWith(agents: readonly AgentDefinition[]): ControlSnapshot {
  return {
    agents,
    models: [],
    aliases: [],
    registryLayers: [],
    agentDiagnostics: [],
    aliasDiagnostics: [],
    findings: [],
    assemblies: {},
    scope: { cwd: null, projectRoot: null },
  }
}

const noop = (): void => {}


/** 静态渲染不碰控制面：任何调用都是测试写错了。 */
const unused = async (): Promise<never> => { throw new Error('static render must not call the control client') }

const CLIENT: ControlClient = {
  snapshot: async () => snapshotWith([AGENT]),
  compose: unused,
  chainReport: unused,
  plan: unused,
  commit: unused,
  applyRegistryEdit: unused,
  invalidate: async () => {},
}

/** chunk 的视图签名是 `unknown`（chunk 侧不依赖 React 类型），渲染前收窄成组件。 */
const ListView = AgentListView as unknown as (props: AgentListViewProps) => ReactElement

function renderList(t: typeof testT, agents: readonly AgentDefinition[] = [AGENT]): string {
  return renderToStaticMarkup(h(ListView, {
    snapshot: snapshotWith(agents),
    selected: null,
    onSelect: noop,
    t,
  }))
}

describe('列表 chunk 经 props 收座位', () => {
  it('中文座位：列表外壳与工具区逐字不变', () => {
    const html = renderList(testT)
    expect(html).toContain('智能体')
    expect(html).toContain('Agent 列表视图')
    expect(html).toContain('内容')
    expect(html).toContain('紧凑')
    expect(html).toContain('搜索名称 / 描述')
    expect(html).toContain('按层级筛选')
    expect(html).toContain('全部层级')
    expect(html).toContain('排序字段')
    expect(html).toContain('按名称')
    expect(html).toContain('按诊断')
    expect(html).toContain('升序（点击切降序）')
    expect(html).toContain('仅问题')
    expect(html).toContain('Agent 列表')
  })

  it('英文座位：同一个组件、同一份快照整块换英文（chunk 不订阅 revision）', () => {
    const html = renderList(testTEn)
    expect(html).toContain('Agents')
    expect(html).toContain('Agent list view')
    expect(html).toContain('Content')
    expect(html).toContain('Compact')
    expect(html).toContain('Search name / description')
    expect(html).toContain('Filter by layer')
    expect(html).toContain('All layers')
    expect(html).toContain('Sort field')
    expect(html).toContain('Sort by Name')
    expect(html).toContain('Ascending (click for descending)')
    expect(html).toContain('Issues only')
    expect(html).toContain('Agent list')
    // 中文整块退场（本批覆盖的面）。
    for (const chinese of ['智能体', '搜索名称', '全部层级', '仅问题', '按名称']) {
      expect(html).not.toContain(chinese)
    }
  })

  it('行组件的助手也走座位（layerLabel / layerTagLabel 这类守卫盲区）', () => {
    const zh = renderList(testT)
    expect(zh).toContain('user · ~/.dsh')
    expect(zh).toContain('（无描述）')
    expect(zh).toContain('无诊断')
    const en = renderList(testTEn)
    expect(en).toContain('User · ~/.dsh')
    expect(en).toContain('(no description)')
    expect(en).toContain('No diagnostics')
    expect(en).not.toContain('（无描述）')
  })

  it('空态两档与清空按钮都走字典', () => {
    expect(renderList(testT, [])).toContain('没有发现任何 agent')
    expect(renderList(testTEn, [])).toContain('No agents found')
  })
})

describe('编辑器 chunk 的块头 chrome 走座位', () => {
  const META: HeadMeta = { id: 'fm', kind: 'frontmatter', dirty: true, range: 'L1–2', readonly: false }

  function renderChrome(t: typeof testT, meta: HeadMeta = META): string[] {
    const nodes: string[] = []
    const documentStub = {
      createElement: (tagName: string) => {
        const element = {
          tagName,
          className: '',
          textContent: '',
          title: '',
          type: '',
          contentEditable: '',
          dataset: {} as Record<string, string>,
          attributes: {} as Record<string, string>,
          children: [] as unknown[],
          classList: { add: (name: string) => { element.className = element.className === '' ? name : element.className + ' ' + name } },
          append: (...child: unknown[]) => { element.children.push(...child) },
          setAttribute: (name: string, value: string) => { element.attributes[name] = value },
          addEventListener: () => {},
        }
        return element
      },
    }
    const g = globalThis as unknown as Record<string, unknown>
    g.document = documentStub
    const hooks: EditorHooks = { t, onDraftText: noop, onSaveBlock: noop, onRevertBlock: noop }
    const container = documentStub.createElement('div') as unknown as {
      children: { textContent: string, title: string, attributes: Record<string, string>, dataset: Record<string, string> }[]
    }
    fillChrome(container as unknown as HTMLElement, meta, hooks, true)
    for (const child of container.children) {
      nodes.push(child.textContent, child.title, child.attributes['aria-label'] ?? '', child.dataset.icon ?? '')
    }
    return nodes.filter((value) => value !== '')
  }

  afterEach(() => {
    const g = globalThis as unknown as Record<string, unknown>
    g.document = { documentElement: {} }
  })

  it('中文座位：块头文案与按钮逐字不变', () => {
    const texts = renderChrome(testT)
    expect(texts).toContain('front-matter')
    expect(texts).toContain('未保存')
    expect(texts).toContain('组合文档中的全局行范围')
    expect(texts).toContain('保存')
    expect(texts).toContain('只回写此块')
    expect(texts).toContain('回退')
    expect(texts).toContain('撤回此块的未保存改动')
    expect(texts).toContain('✓')
    expect(texts).toContain('↩')
  })

  it('英文座位：同一份 meta 换座位即换语言', () => {
    const texts = renderChrome(testTEn)
    expect(texts).toContain('Front matter')
    expect(texts).toContain('Unsaved')
    expect(texts).toContain('Global line range in the composed document')
    expect(texts).toContain('Save')
    expect(texts).toContain('Write back this block only')
    expect(texts).toContain('Revert')
    expect(texts).toContain('Discard unsaved changes in this block')
    // 图标不随语言变（dataset 是按钮上的稳定标记）。
    expect(texts).toContain('✓')
    expect(texts).toContain('↩')
  })

  it('已保存态不渲染保存 / 回退按钮，状态词走字典', () => {
    const texts = renderChrome(testTEn, { ...META, dirty: false })
    expect(texts).toContain('Saved')
    expect(texts).not.toContain('Save')
  })
})

describe('座位换了必须重建编辑器视图', () => {
  it('readonly / agentName / t 三者任一变化都要重建', () => {
    const base = { readonly: false, agentName: 'alpha', t: testT }
    expect(sameViewIdentity(base, base)).toBe(true)
    expect(sameViewIdentity(base, { ...base, t: testTEn })).toBe(false)
    expect(sameViewIdentity(base, { ...base, readonly: true })).toBe(false)
    expect(sameViewIdentity(base, { ...base, agentName: 'beta' })).toBe(false)
  })
})

describe('编辑器与 registry 挂载器的加载态走字典', () => {
  it('编辑器挂载器：首帧加载态随座位换语言', () => {
    const props = {
      agentName: 'alpha',
      framing: { kind: 'plain' } as const,
      blocks: [],
      drafts: {},
      readonly: false,
      onDraftText: noop,
      onSaveBlock: noop,
      onRevertBlock: noop,
    }
    expect(withTranslator(testT, () => renderToStaticMarkup(h(EditorMount, props)))).toContain('编辑器加载中…')
    expect(withTranslator(testTEn, () => renderToStaticMarkup(h(EditorMount, props)))).toContain('Loading editor…')
  })

  it('registry 挂载器：两个页名的加载态各自成键', () => {
    const snapshot = snapshotWith([])
    expect(withTranslator(testT, () => renderToStaticMarkup(h(RegistryMount, { view: 'models', snapshot })))).toContain('模型关联加载中…')
    expect(withTranslator(testT, () => renderToStaticMarkup(h(RegistryMount, { view: 'prompts', snapshot })))).toContain('系统提示词加载中…')
    expect(withTranslator(testTEn, () => renderToStaticMarkup(h(RegistryMount, { view: 'models', snapshot })))).toContain('Loading model links…')
    expect(withTranslator(testTEn, () => renderToStaticMarkup(h(RegistryMount, { view: 'prompts', snapshot })))).toContain('Loading system prompts…')
  })
})

describe('工作空间选择器与盲区助手', () => {
  const ALPHA = { kind: 'workspace', workspaceId: 'ws-alpha', title: 'Alpha', path: '/work/alpha' } as const

  it('workspaceChoiceLabel 收座位、返回译文（票 #107 之前守卫看不见它）', () => {
    expect(workspaceChoiceLabel(testT, USER_CHOICE)).toBe('用户全局')
    expect(workspaceChoiceLabel(testTEn, USER_CHOICE)).toBe('User (global)')
    expect(workspaceChoiceLabel(testT, ALPHA)).toBe('Alpha')
  })

  it('弹层与触发件的 aria / title 都走字典', () => {
    const render = (t: typeof testT): string => withTranslator(t, () => renderToStaticMarkup(h(WorkspaceListbox, {
      choices: [USER_CHOICE],
      selectedKey: 'user',
      activeIndex: 0,
      listId: 'list',
      onSelect: noop,
      onHover: noop,
    })))
    expect(render(testT)).toContain('aria-label="工作空间"')
    expect(render(testT)).toContain('只扫用户级与随包根')
    expect(render(testTEn)).toContain('aria-label="Workspace"')
    expect(render(testTEn)).toContain('Scans user-level and bundled roots only')
    expect(render(testTEn)).toContain('User (global)')
  })
})

describe('模型行组件的兜底文案走座位', () => {
  it('未声明路线随座位换语言', () => {
    // 行的构造要一整份 registry fixture（属批次三/四的范围）；这里钉住键值本身，
    // 渲染路径由 `ModelRowViewProps.t` 是必填座位在类型层强制。
    expect(testT('registry.row.route.undeclared')).toBe('未声明路线')
    expect(testTEn('registry.row.route.undeclared')).toBe('No declared route')
    expect(typeof ModelRowView).toBe('function')
  })
})

describe('整页英文：本批文案全部退场（端到端穿透）', () => {
  it('渲染整块面板：本批挂在页面上的文案一条中文都不剩', () => {
    const html = withTranslator(testTEn, () => renderToStaticMarkup(h(AgentsWorkspace, {
      client: CLIENT,
      initialSnapshot: snapshotWith([AGENT]),
      initialChoice: USER_CHOICE,
      scope: { readWorkspaces: () => undefined, readSessions: () => undefined },
      initialTab: 'agents',
    })))
    // 两个 registry 挂载器的加载态（本批）
    expect(html).toContain('Loading model links…')
    expect(html).toContain('Loading system prompts…')
    expect(html).not.toContain('模型关联加载中…')
    expect(html).not.toContain('系统提示词加载中…')
    // 工作空间选择器（本批，含 workspaceChoiceLabel 这个盲区助手）
    expect(html).toContain('Workspace: User (global)')
    expect(html).not.toContain('用户全局')
    expect(html).not.toContain('只扫用户级与随包根')
  })

  it('列表 chunk 是懒加载的：整页渲染时它还是加载态（那两条属批次二）', () => {
    // 这一条把「chunk 不在页面渲染树里」钉住——列表 chunk 的文案只能靠
    // 直接渲染 chunk 视图来验（上面的 describe），不能靠整页 HTML。
    const html = withTranslator(testT, () => renderToStaticMarkup(h(AgentsWorkspace, {
      client: CLIENT,
      initialSnapshot: snapshotWith([AGENT]),
      initialChoice: USER_CHOICE,
      scope: { readWorkspaces: () => undefined, readSessions: () => undefined },
      initialTab: 'agents',
    })))
    expect(html).toContain('列表加载中…')
    expect(html).not.toContain('搜索名称 / 描述')
  })
})

describe('三个 chunk 的密封舱：座位只能走 props', () => {
  const CHUNKS = [
    'src/client/chunks/editor/chrome.ts',
    'src/client/chunks/editor/index.ts',
    'src/client/chunks/editor/layout.ts',
    'src/client/chunks/list/index.tsx',
    'src/client/chunks/list/row-view.tsx',
    'src/client/chunks/list/rows.ts',
    'src/client/chunks/list/list-pane.tsx',
    'src/client/chunks/registry/model-rows.tsx',
  ]

  it('chunk 不 import 任何宿主包（矩阵 thirdParty 规则的直接断言）', () => {
    for (const file of CHUNKS) {
      const source = readFileSync(join(import.meta.dirname, '..', file), 'utf8')
      expect(source, file).not.toContain('@deepseek-ai/')
    }
  })

  it('座位类型来自 chunk 契约（chunk 侧不自己定义键域）', () => {
    const contracts = readFileSync(join(import.meta.dirname, '..', 'src/dsh/client/chunk-contracts.ts'), 'utf8')
    // chunk 只认契约里的座位类型名，键 union 与字典都在客户端入口。
    expect(contracts).toContain('export type ChunkTranslator = AtelierT<AtelierKey, AtelierDict>')
    // 键域与字典都从客户端入口取（`CLIENT_ENTRIES` 允许的边），契约不另立一份。
    expect(contracts).toContain("import type { AtelierDict, AtelierKey, AtelierT } from '../../client/index.ts'")
  })
})
