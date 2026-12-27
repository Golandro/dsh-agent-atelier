// @vitest-environment jsdom
/**
 * 顾问面板的规划渲染（票 04）：通道表来自 `snapshot.assemblies`，不再维护
 * 静态表；缺 key 时显示不可用，lint 与断点高亮也都由规划驱动。
 */
import { createElement as h } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'

import { planAssembly } from '../src/assembly/index.ts'
import { AdvisorPanel } from '../src/client/features/advisor.tsx'
import { testT, testTEn, withTranslator } from './support/i18n.ts'
import { agentResourceFrom, modelResourceFrom } from './support/read-responses.ts'

import type {
  AgentDefinition,
  AssemblySession,
  ModelDefinition,
} from '../src/contract/index.ts'
import type { ControlSnapshot } from '../src/control/index.ts'
import { TEST_DIGESTS } from './support/digests.ts'

const ROUTE = { provider: 'deepseek', model: 'deepseek-chat' }

const AGENT: AgentDefinition = {
  agentName: 'atlas',
  name: 'Atlas',
  description: 'code reviewer',
  body: 'You review code.',
  digests: TEST_DIGESTS,
  source: 'project-dsh',
  origin: 'user',
  providerId: 'test',
  extra: {},
  path: '/fixtures/atlas/atlas.agent.md',
}

const MODEL: ModelDefinition = {
  modelName: 'chat',
  provider: 'deepseek',
  model: 'deepseek-chat',
  sysPrompt: 'Provider {{provider}} runs {{model}}.',
  available: true,
  source: 'user-dsh',
}

const SESSION: AssemblySession = {
  agent: AGENT,
  parameters: { route: ROUTE, persona: 'You review code.' },
  model: MODEL,
}

function snapshot(assemblies: ControlSnapshot['assemblies']): ControlSnapshot {
  return {
    agents: [AGENT],
    models: [MODEL],
    aliases: [],
    registryLayers: [{ source: 'user-dsh', path: '/fixtures/registry.yaml', fileExists: true, models: [MODEL], aliases: [] }],
    agentDiagnostics: [],
    aliasDiagnostics: [],
    findings: [],
    assemblies,
    scope: { cwd: null, projectRoot: null },
  }
}

function advisorProps(value: ControlSnapshot): {
  readonly findings: ControlSnapshot['findings']
  readonly assemblies: ControlSnapshot['assemblies']
  readonly models: ReturnType<typeof modelResourceFrom>[]
  readonly aliases: ControlSnapshot['aliases']
  readonly agents: ReturnType<typeof agentResourceFrom>[]
} {
  return {
    findings: value.findings,
    assemblies: value.assemblies,
    models: value.models.map(modelResourceFrom),
    aliases: value.aliases,
    agents: value.agents.map((agent) => agentResourceFrom(agent as AgentDefinition)),
  }
}

function render(snapshotValue: ControlSnapshot, selectedAgent: string | null, t: typeof testT = testT): string {
  return withTranslator(t, () => renderToStaticMarkup(h(AdvisorPanel, {
    ...advisorProps(snapshotValue), selectedAgent, onSelectAgent: () => {},
  })))
}

describe('顾问面板：组装规划', () => {
  it('renders rows, placement and breakpoints from the plan', () => {
    const html = render(snapshot({ atlas: planAssembly(SESSION) }), 'atlas')

    expect(html).toContain('组装规划器输出')
    expect(html).toContain('atelier:model-sys')
    expect(html).toContain('deployment:persona-prefix')
    expect(html).toContain('order -500')
    // The selected switch is agent, whose breakpoint is the persona row.
    expect(html).toContain('<tr class="bp">')
    expect(html).toContain('bp-mark')
  })

  it('does not fall back to the old static channel table', () => {
    const html = render(snapshot({ atlas: planAssembly(SESSION) }), 'atlas')

    expect(html).not.toContain('sha256 pre-step 门控')
    expect(html).not.toContain('spec §6 通道表，静态')
  })

  it('renders the planner lint findings', () => {
    const plan = planAssembly(SESSION, {
      sectionOrder: ['deployment:persona-prefix', 'atelier:model-sys'],
    })
    const html = render(snapshot({ atlas: plan }), 'atlas')

    expect(html).toContain('volatile-before-stable')
    expect(html).toContain('atelier:model-sys')
    expect(html).toContain('顺序 lint')
  })

  it('shows an unavailable row when the selected agent has no plan', () => {
    const html = render(snapshot({}), 'atlas')

    expect(html).toContain('模型链无法解析，或组装服务未挂载')
    expect(html).not.toContain('channel:tools')
  })
})

describe('顾问面板：S5 别名预览', () => {
  it('renders the user-dsh alias from the merged snapshot and resolves the hit', () => {
    const base = snapshot({ atlas: planAssembly(SESSION) })
    const html = render({
      ...base,
      aliases: [{ alias: 'smart', targets: ['chat'], source: 'user-dsh' }],
    }, 'atlas')

    const s5 = html.slice(html.indexOf('S5 别名重映射'))
    expect(s5).toContain('<option value="smart" selected="">smart</option>')
    expect(s5).toContain('实际命中：deepseek/deepseek-chat')
    expect(s5).toContain('<b>deepseek/deepseek-chat</b>')
  })
})

describe('顾问面板：批次二的座位穿透（#102）', () => {
  // 带一条跨层发现（「打开」按钮只在有发现时出现）与一条别名，覆盖面板的两条
  // 主要渲染路径。
  const ALIAS_SNAPSHOT = (): ControlSnapshot => {
    const base = snapshot({ atlas: planAssembly(SESSION) })
    return {
      ...base,
      aliases: [{ alias: 'smart', targets: ['chat'], source: 'user-dsh' }],
      findings: [{
        origin: 'cross-layer',
        finding: {
          code: 'unknown-alias',
          severity: 'error',
          message: 'alias ghost is not declared',
          agentName: 'atlas',
        },
      } as ControlSnapshot['findings'][number]],
    }
  }

  it('中文座位：整块面板逐字不变（含盲区助手 sectionDependencies）', () => {
    const html = render(ALIAS_SNAPSHOT(), 'atlas')
    expect(html).toContain('顾问面板')
    expect(html).toContain('（诊断非阻挡 · 建议不是门禁）')
    expect(html).toContain('跨层校验')
    expect(html).toContain('agent 扫描诊断')
    expect(html).toContain('registry 层诊断')
    expect(html).toContain('缓存断点推演')
    expect(html).toContain('S5 别名重映射 · 即时影响预览')
    expect(html).toContain('fork 断点知识库')
    expect(html).toContain('顺序反模式')
    expect(html).toContain('DSH 原生行为')
    expect(html).toContain('requiredTools / skills 声明清单')
    expect(html).toContain('顺序 lint')
    expect(html).toContain('无发现。')
    expect(html).toContain('无顺序反模式。')
    // 节名译名与变维度
    expect(html).toContain('per-model 系统提示词')
    expect(html).toContain('mode 工具集')
    expect(html).toContain('切 Agent 在此断')
    // 盲区助手：sectionDependencies 的「天然尾巴」分支
    expect(html).toContain('无（天然尾巴）')
    // 表格四表头
    for (const th of ['内容', '通道', '放置', '变维度', '断点']) expect(html).toContain(th)
    expect(html).toContain('打开')
  })

  it('英文座位：同一个组件、同一份快照整块换英文', () => {
    const html = render(ALIAS_SNAPSHOT(), 'atlas', testTEn)
    expect(html).toContain('Advisor panel')
    expect(html).toContain('(diagnostics do not block · advice is not a gate)')
    expect(html).toContain('Cross-layer checks')
    expect(html).toContain('Agent scan diagnostics')
    expect(html).toContain('Registry layer diagnostics')
    expect(html).toContain('Cache breakpoint projection')
    expect(html).toContain('S5 alias remapping · live impact preview')
    expect(html).toContain('Fork breakpoint knowledge base')
    expect(html).toContain('Ordering anti-patterns')
    expect(html).toContain('Native DSH behavior')
    expect(html).toContain('requiredTools / skills declarations')
    expect(html).toContain('Ordering lint')
    expect(html).toContain('No findings.')
    expect(html).toContain('No ordering anti-patterns.')
    expect(html).toContain('per-model system prompt')
    expect(html).toContain('mode tool set')
    expect(html).toContain('Agent switch breaks here')
    // 盲区助手也走座位
    expect(html).toContain('none (natural tail)')
    for (const th of ['Content', 'Channel', 'Placement', 'Varies with', 'Breakpoint']) expect(html).toContain(th)
    expect(html).toContain('Open')
    // 中文整块退场
    for (const chinese of ['顾问面板', '跨层校验', '缓存断点推演', '无发现。', '打开', '天然尾巴']) {
      expect(html, chinese).not.toContain(chinese)
    }
  })

  it('规划不可用与断点缺失两条长句也走字典', () => {
    expect(render(snapshot({}), 'atlas')).toContain('模型链无法解析，或组装服务未挂载')
    expect(render(snapshot({}), 'atlas', testTEn)).toContain('The model chain cannot be resolved')
    // 只有 model 断点、但当前切的是 agent ⇒ 显示「没有该断点」
    const plan = planAssembly(SESSION, { sectionOrder: ['deployment:persona-prefix', 'atelier:model-sys'] })
    expect(render(snapshot({ atlas: plan }), 'atlas', testTEn)).toContain('has no')
  })

  it('未知节名回落到原始节名（键域是闭集，不编造译名）', () => {
    // 规划器新增节：sectionLabel 的 default 分支原样返回节名。
    const html = render(snapshot({ atlas: planAssembly(SESSION) }), 'atlas', testTEn)
    expect(html).toContain('atelier:model-sys')
    expect(html).not.toContain('advisor.section.')
  })
})

describe('顾问面板：逐节文案全覆盖（#102）', () => {
  /** 全量快照：三族发现 + 规划 + 别名 + 声明，让每一节都有内容可断言。 */
  function richSnapshot(): ControlSnapshot {
    const base = snapshot({ atlas: planAssembly(SESSION) })
    return {
      ...base,
      // 声明清单要有内容才渲染得出「requiredTools：/ skills：」两行。
      agents: [{ ...AGENT, requiredTools: ['read', 'edit'], skills: ['tdd'] }],
      aliases: [{ alias: 'smart', targets: ['chat'], source: 'user-dsh' }],
      findings: [
        { origin: 'cross-layer', finding: { code: 'unknown-alias', severity: 'error', message: 'ghost', agentName: 'atlas' } },
        { origin: 'agent-scan', diagnostic: { code: 'missing-tool', message: 'unknown tool', agentName: 'atlas' } },
        { origin: 'registry-layer', diagnostic: { code: 'shadowed', message: 'shadowed' } },
      ] as ControlSnapshot['findings'],
    }
  }

  const ZH_COPY = [
    '顾问面板', '（诊断非阻挡 · 建议不是门禁）', '跨层校验', 'agent 扫描诊断',
    'registry 层诊断', '缓存断点推演', '（组装规划器输出）', '当前', '切 Agent', '切模型', '注册 · order', '锚点 · order',
    'S5 别名重映射 · 即时影响预览', '注入名', '不变', '（registry-order 契约不暴露实际模型名）',
    '实际命中：', '受影响 agent：', '重映射落盘（registry 写）属票 14：此处仅预览，不做任何写操作。',
    'fork 断点知识库', '（spec §2.1–§2.4）', 'fork ≠ 缓存延续。', 'fork 继承的是父会话的',
    '前缀消息史', '（重放），但子代理的 system 头由子的组装器', '重新生成',
    '——前缀缓存从头部就断了。', 'fork 省的是「组装」（不用重述上下文），不是「缓存」。选 spawn/fork 时别拿缓存当理由。',
    '顺序反模式', '（D10）', '反例', '推荐', '插值边界：', '模型条目的', '只代入', '；其他',
    '以', '保持字面。persona 保留宿主原生插值。', 'DSH 原生行为', '（不在本插件规划内）',
    'requiredTools / skills 声明清单', 'requiredTools：', 'skills：',
    '推荐别名顺序 = 最可能的断点最晚（D10）', '推荐顺序 = 缓存分层（D10）',
    'wire 契约没有已知工具/技能集',
  ]

  const EN_COPY = [
    'Advisor panel', '(diagnostics do not block · advice is not a gate)',
    'Cross-layer checks', 'Agent scan diagnostics', 'Registry layer diagnostics',
    'Cache breakpoint projection', '(assembly planner output)', 'Current',
    'Switch agent', 'Switch model', 'S5 alias remapping · live impact preview',
    'registered, order', 'anchor, order', 'plan array',
    'Injected name', 'unchanged', 'Actual hit:', 'Affected agents:',
    'Fork breakpoint knowledge base', 'fork ≠ cache continuation.',
    'A fork inherits the parent session’s', 'prefix message history', 'regenerated',
    'Ordering anti-patterns', 'Counter-example', 'Recommended',
    'Interpolation boundary:', 'Native DSH behavior', '(outside this plugin’s plan)',
    'requiredTools / skills declarations', 'requiredTools:', 'skills:',
  ]

  it('中文座位：每一节的文案都在（46 条）', () => {
    const html = render(richSnapshot(), 'atlas')
    for (const text of ZH_COPY) expect(html, text).toContain(text)
  })

  it('英文座位：同一份快照整块换英文（29 条）', () => {
    const html = render(richSnapshot(), 'atlas', testTEn)
    for (const text of EN_COPY) expect(html, text).toContain(text)
    for (const chinese of ['顾问面板', '跨层校验', '缓存断点推演', '顺序反模式', '插值边界：']) {
      expect(html, chinese).not.toContain(chinese)
    }
  })

  it('工作空间范围行与「无发现」随座位换语言', () => {
    const withScope = withTranslator(testT, () => renderToStaticMarkup(h(AdvisorPanel, {
      ...advisorProps(richSnapshot()), selectedAgent: 'atlas', workspaceTitle: 'Alpha 工作区', onSelectAgent: () => {},
    })))
    expect(withScope).toContain('工作空间：Alpha 工作区')
    const en = withTranslator(testTEn, () => renderToStaticMarkup(h(AdvisorPanel, {
      ...advisorProps(richSnapshot()), selectedAgent: 'atlas', workspaceTitle: 'Alpha', onSelectAgent: () => {},
    })))
    expect(en).toContain('Workspace: Alpha')
    // 无发现档
    const none = render(snapshot({ atlas: planAssembly(SESSION) }), 'atlas', testTEn)
    expect(none).toContain('No findings.')
  })

  it('声明清单的三条（含「没有 agent 声明」空态）都走字典', () => {
    const html = render(richSnapshot(), 'atlas', testTEn)
    expect(html).toContain('read')
    expect(html).toContain('tdd')
    const empty = render(snapshot({ atlas: planAssembly(SESSION) }), 'atlas', testTEn)
    expect(empty).toContain('No agent declares tools or skills.')
    const emptyZh = render(snapshot({ atlas: planAssembly(SESSION) }), 'atlas')
    expect(emptyZh).toContain('没有 agent 声明工具或技能。')
  })
})
