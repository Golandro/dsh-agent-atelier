/**
 * 顾问面板（票 05，Q2 裁决的最小口径，从 prototype AdvisorPanel/model/fixtures 移植）：
 * ① snapshot.findings 按家族分组呈现（分组映射写死，不做二次合并）
 * ② 通道表与断点推演改为渲染 `snapshot.assemblies` 的规划器输出（票 04）：
 *    节序、变维度、断点与 lint 全部来自服务端规划，客户端不做第二次推导
 * ③ S5 别名重映射即时影响预览：合并快照即生效面（按层首次出现即胜，同名最多一份），面板不再按层重算；注册表写属票 14，此处不做任何写操作。
 * ④ fork 断点知识库 + 顺序反模式（静态条目）
 * ⑤ requiredTools/skills 声明清单（wire 契约没有已知工具/技能集，不自行核验）
 *
 * 诊断非阻挡：发现是解读与建议，不是门禁。这里只做「对快照数据的视图级派生」，
 * 不重新实现 compose/resolve/写路径（别名→条目的命中直接取合并快照的首次出现条目）。
 */
/** @jsxRuntime automatic @jsxImportSource react */
import { createElement as h, useState } from 'react'
import type { ChangeEvent as ReactChangeEvent, ReactNode } from 'react'
import type { AtelierDict, AtelierKey, AtelierT } from '../locales/index.ts'
import { diagnosticText } from '../../control/diagnostic-text.ts'
import type { ControlFinding, ControlSnapshot } from '../../control/index.ts'

/** 本组件的译者座位（票 #102）。 */
type AdvisorT = AtelierT<AtelierKey, AtelierDict>

/** cross-layer 家族的发现形状（判别联合收窄）。 */
type CrossLayerItem = Extract<ControlFinding, { readonly origin: 'cross-layer' }>
type AgentScanItem = Extract<ControlFinding, { readonly origin: 'agent-scan' }>
type RegistryLayerItem = Extract<ControlFinding, { readonly origin: 'registry-layer' }>

export interface AdvisorPanelProps {
  /** 译者座位（票 #102）：本面板的每一段文案都从这里取。 */
  readonly t: AdvisorT
  readonly snapshot: ControlSnapshot
  /** 当前选中的 agent（通道表的选择器与发现的「打开」跳转用）；可为 null。 */
  readonly selectedAgent: string | null
  /** 快照所属的工作空间名（票 37）；缺省时头部不显示范围行。 */
  readonly workspaceTitle?: string | undefined
  /** 跳转选中某个 agent。 */
  onSelectAgent(agentName: string): void
}

/* ── 组装规划视图（票 04：服务端计划是唯一来源） ───────────────── */

/** 快照携带的一个 Agent 规划（缺 key = 模型链不可解析或组装服务未挂载）。 */
type SnapshotPlan = NonNullable<ControlSnapshot['assemblies'][string]>
type SnapshotSection = SnapshotPlan['sections'][number]
type SnapshotDimension = SnapshotPlan['breakpoints'][number]['dimension']

/**
 * 已知节的展示词；规划新增的节回落到原始节名。
 *
 * 票 #102：不用常量表 + `t(SECTION_LABEL[name])`。表的键是**动态的节名**（规划器
 * 可以新增节），提取器解不出值就是动态键（票 #106）；改成 switch 里的字面量键，
 * 未知节仍按原文回落到 `section.name`。
 */
function sectionLabel(t: AdvisorT, name: string): string {
  switch (name) {
    case 'atelier:model-sys':
      return t('advisor.section.modelSys')
    case 'channel:tools':
      return t('advisor.section.tools')
    case 'deployment:persona-prefix':
      return t('advisor.section.persona')
    case 'atelier:skills':
      return t('advisor.section.skills')
    case 'channel:digest':
      return t('advisor.section.digest')
    case 'channel:first-message':
      return t('advisor.section.brief')
    case 'channel:pre-step':
      return t('advisor.section.preStep')
    default:
      return name
  }
}

/** 变维度的展示词（闭集，四种）。 */
function dimensionLabel(t: AdvisorT, dimension: SnapshotDimension): string {
  switch (dimension) {
    case 'model':
      return t('advisor.dimension.model')
    case 'agent':
      return t('advisor.dimension.agent')
    case 'registry':
      return t('advisor.dimension.registry')
    case 'tools':
      return t('advisor.dimension.tools')
  }
}

/** 放置方式的展示词：system 通道可执行即「注册」，否则是「锚点」。 */
function placementLabel(t: AdvisorT, executable: boolean): string {
  return executable ? t('advisor.plan.placementRegistered') : t('advisor.plan.placementAnchor')
}

/** 切换维度的按钮词（与上表的 agent / model 两行同源，但用在按钮上）。 */
function switchLabel(t: AdvisorT, kind: 'agent' | 'model'): string {
  return kind === 'agent' ? t('advisor.plan.switchAgent') : t('advisor.plan.switchModel')
}

/** 某节最初依赖的维度（规划里只有第一个依赖行算断点）；天然尾巴为空。 */
function breakpointDimensions(plan: SnapshotPlan): ReadonlyMap<string, readonly SnapshotDimension[]> {
  const bySection = new Map<string, SnapshotDimension[]>()
  for (const breakpoint of plan.breakpoints) {
    const found = bySection.get(breakpoint.section)
    if (found === undefined) bySection.set(breakpoint.section, [breakpoint.dimension])
    else found.push(breakpoint.dimension)
  }
  return bySection
}

/**
 * 一行里展示的变维度；没有则说明它是天然尾巴。
 *
 * 票 #102：**收座位、返回译文**（与 #100 / #101 的盲区助手同一形状，`t` 放第一
 * 个参数）。返回值当 `h()` 子节点用，守卫在调用处就停，看不见这里原来的字面量
 * （简报 §12）——所以这条必须手工清点，基线降多少都证明不了它已键化。
 */
function sectionDependencies(t: AdvisorT, section: SnapshotSection): string {
  return section.variesWith.length === 0 ? t('advisor.section.naturalTail') : section.variesWith.join(' / ')
}

export function AdvisorPanel(props: AdvisorPanelProps): ReactNode {
  const { snapshot, t } = props
  const [switchKind, setSwitchKind] = useState<'agent' | 'model'>('agent')
  const [aliasDraft, setAliasDraft] = useState('')
  const [targetDraft, setTargetDraft] = useState('')

  /* ── ② 选中 Agent 的组装规划（缺 key 即不可用，不编造） ── */
  const plan = props.selectedAgent === null ? undefined : snapshot.assemblies[props.selectedAgent]

  /* ── ① findings 按家族分组（映射写死） ── */
  const crossLayer = snapshot.findings.filter((f): f is CrossLayerItem => f.origin === 'cross-layer')
  const agentScan = snapshot.findings.filter((f): f is AgentScanItem => f.origin === 'agent-scan')
  const registryLayer = snapshot.findings.filter((f): f is RegistryLayerItem => f.origin === 'registry-layer')
  const crossErrors = crossLayer.filter((f) => f.finding.severity === 'error').length
  const crossHints = crossLayer.length - crossErrors

  /* ── ③ S5 预览：直接消费合并快照（按层首次出现即胜，同名最多一份） ── */
  const userAliases = snapshot.aliases.filter((a) => a.source !== 'built-in')
  const modelOptions = snapshot.models

  const aliasDef = userAliases.find((a) => a.alias === aliasDraft) ?? userAliases[0]
  const aliasName = aliasDef?.alias ?? ''
  const currentTarget = aliasDef?.targets[0] ?? ''
  // 目标草案失效（快照刷新后不在名单里）时回落到当前目标。
  const targetName = modelOptions.some((m) => m.modelName === targetDraft) ? targetDraft : currentTarget

  const before = aliasDef !== undefined ? snapshot.models.find((m) => m.modelName === currentTarget) : undefined
  const after = snapshot.models.find((m) => m.modelName === targetName)
  const affectedAgents = aliasName === ''
    ? []
    : snapshot.agents
      .filter((a) => (a.modelOrder ?? []).includes(aliasName))
      .map((a) => a.agentName)
  const impactVisible = aliasName !== '' && targetName !== ''

  /* ── ⑤ requiredTools/skills 声明清单 ── */
  const declaringAgents = snapshot.agents.filter(
    (a) => (a.requiredTools?.length ?? 0) > 0 || (a.skills?.length ?? 0) > 0,
  )

  return h('div', { className: 'advisor' },
    h('h3', { className: 'advisor-title' }, t('advisor.title'), ' ', h('span', { className: 'dim' }, t('advisor.subtitle'))),
    props.workspaceTitle !== undefined && h('div', { className: 'advisor-scope dim' }, t('advisor.scope', { title: props.workspaceTitle })),

    /* ① 校验发现：三个家族各自成组，分组映射写死 */
    h('section', { className: 'advisor-sec' },
      h('h4', null,
        t('advisor.crossLayer.title'), ' ',
        h('span', { className: 'dim' }, t('advisor.crossLayer.count', { errors: String(crossErrors), hints: String(crossHints) })),
        h('span', { className: 'dim' }, t('advisor.crossLayer.codes'))),
      crossLayer.length === 0 && h('div', { className: 'dim' }, t('advisor.noFindings')),
      crossLayer.map((item, i) => renderFindingRow(
        t,
        `${item.finding.code}-${i}`,
        item.finding.code,
        item.finding.severity,
        diagnosticText(t, item.finding, item.finding.message),
        item.finding.agentName,
        props.onSelectAgent,
      ))),

    h('section', { className: 'advisor-sec' },
      h('h4', null, t('advisor.agentScan.title'), ' ', h('span', { className: 'dim' }, t('advisor.count', { count: String(agentScan.length) }))),
      agentScan.length === 0 && h('div', { className: 'dim' }, t('advisor.noFindings')),
      agentScan.map((item, i) => renderFindingRow(
        t,
        `agent-scan-${i}`,
        item.diagnostic.code,
        undefined,
        diagnosticText(t, item.diagnostic, item.diagnostic.message),
        item.diagnostic.agentName,
        props.onSelectAgent,
      ))),

    h('section', { className: 'advisor-sec' },
      h('h4', null, t('advisor.registryLayer.title'), ' ', h('span', { className: 'dim' }, t('advisor.count', { count: String(registryLayer.length) }))),
      registryLayer.length === 0 && h('div', { className: 'dim' }, t('advisor.noFindings')),
      registryLayer.map((item, i) => renderFindingRow(
        t,
        `registry-layer-${i}`,
        item.diagnostic.code,
        undefined,
        diagnosticText(t, item.diagnostic, item.diagnostic.message),
        undefined,
        props.onSelectAgent,
      ))),

    /* ② 组装规划 + 断点推演（票 04：服务端计划是唯一来源） */
    h('section', { className: 'advisor-sec' },
      h('h4', null, t('advisor.plan.title'), ' ', h('span', { className: 'dim' }, t('advisor.plan.subtitle'))),
      h('div', { className: 'bp-controls' },
        h('span', { className: 'dim' }, t('advisor.plan.current')),
        h('select',
          {
            className: 'select',
            value: props.selectedAgent ?? '',
            onChange: (e: ReactChangeEvent<HTMLSelectElement>) => props.onSelectAgent(e.target.value),
          },
          props.selectedAgent === null && h('option', { value: '' }, t('advisor.plan.unselected')),
          snapshot.agents.map((a) => h('option', { key: a.agentName, value: a.agentName }, a.agentName))),
        h('span', { className: 'editor-spacer' }),
        h('button',
          { type: 'button', className: `btn btn-sm${switchKind === 'agent' ? ' btn-primary' : ''}`, onClick: () => setSwitchKind('agent') },
          t('advisor.plan.switchAgent')),
        h('button',
          { type: 'button', className: `btn btn-sm${switchKind === 'model' ? ' btn-primary' : ''}`, onClick: () => setSwitchKind('model') },
          t('advisor.plan.switchModel'))),
      plan === undefined
        ? h('div', { className: 'dim' }, t('advisor.plan.unavailable'))
        : renderAssemblyPlan(t, plan, switchKind),
      h('p', { className: 'dim advisor-note' }, t('advisor.plan.aliasOrderNote'))),

    /* ③ S5 别名重映射 · 即时影响预览（纯预览，无写操作——注册表写属票 14） */
    h('section', { className: 'advisor-sec' },
      h('h4', null, t('advisor.alias.title')),
      h('div', { className: 'bp-controls' },
        h('select',
          {
            className: 'select',
            value: aliasName,
            onChange: (e: ReactChangeEvent<HTMLSelectElement>) => {
              setAliasDraft(e.target.value)
              const next = userAliases.find((a) => a.alias === e.target.value)
              setTargetDraft(next?.targets[0] ?? '')
            },
          },
          userAliases.length === 0 && h('option', { value: '' }, t('advisor.alias.noAliases')),
          userAliases.map((a) => h('option', { key: a.alias, value: a.alias }, a.alias))),
        h('span', { className: 'dim' }, '→'),
        h('select',
          {
            className: 'select',
            value: targetName,
            onChange: (e: ReactChangeEvent<HTMLSelectElement>) => setTargetDraft(e.target.value),
          },
          modelOptions.map((m) => h('option', { key: m.modelName, value: m.modelName }, m.modelName)))),
      impactVisible && h('div', { className: 'card impact-card' },
        h('div', null, t('advisor.alias.injectedName'), ' ', h('code', null, aliasName), ' ', h('b', null, t('advisor.alias.unchanged')), t('advisor.alias.injectedNameNote')),
        h('div', null,
          t('advisor.alias.hit'),
          before !== undefined ? `${before.provider}/${before.model}` : t('advisor.alias.noHit'),
          ' → ',
          h('b', null, after !== undefined ? `${after.provider}/${after.model}` : '?'),
          after !== undefined && !after.available && h('span', { className: 'dim' }, t('advisor.alias.unavailable'))),
        h('div', null,
          t('advisor.alias.affected'),
          affectedAgents.length > 0
            ? affectedAgents.map((name) => h('button',
                { key: name, type: 'button', className: 'btn btn-sm', onClick: () => props.onSelectAgent(name) }, name))
            : h('span', { className: 'dim' }, t('advisor.alias.none'))),
        h('div', { className: 'dim' }, t('advisor.alias.previewNote')))),

    /* ④ fork 断点知识库（静态条目） */
    h('section', { className: 'advisor-sec' },
      h('h4', null, t('advisor.kb.title'), ' ', h('span', { className: 'dim' }, t('advisor.kb.subtitle'))),
      h('div', { className: 'card kb-card' },
        h('p', null,
          h('b', null, t('advisor.kb.forkTitle')),
          t('advisor.kb.forkInherits'),
          h('b', null, t('advisor.kb.prefixHistory')),
          t('advisor.kb.forkReplay'),
          h('b', null, t('advisor.kb.regenerated')),
          t('advisor.kb.forkBreak')),
        h('p', null, t('advisor.kb.forkNote'))),

      h('h4', null, t('advisor.kb.antiPattern'), ' ', h('span', { className: 'dim' }, t('advisor.kb.antiPatternSubtitle'))),
      h('div', { className: 'card kb-card' },
        h('p', null, h('span', { className: 'tag tag-err' }, t('advisor.kb.antiTag')), ' ', t('advisor.kb.antiExample')),
        h('p', null, h('span', { className: 'tag tag-ok' }, t('advisor.kb.recommendedTag')), ' ', t('advisor.kb.recommended')),
        // 下面四个 <code> 里的是**字面语法**（字段名与模板占位符语法），不键化：
        // 把 `sysPrompt` 或 `{{provider}}` 译成别的词就是错的。它们仍留在守卫基线里，
        // 是「有意不译」而非漏译（票 #102 的落地评论有记录）。
        h('p', null,
          h('b', null, t('advisor.kb.interpolation')),
          t('advisor.kb.modelEntry'), ' ',
          h('code', null, 'sysPrompt'), ' ',
          t('advisor.kb.substitutes'), ' ',
          h('code', null, '{{provider}}'), ' / ', h('code', null, '{{model}}'),
          t('advisor.kb.others'), ' ',
          h('code', null, '{{...}}'), ' ',
          t('advisor.kb.with'), ' ',
          h('code', null, 'interpolate: false'),
          t('advisor.kb.literalTail'))),

      h('h4', null, t('advisor.kb.nativeTitle'), ' ', h('span', { className: 'dim' }, t('advisor.kb.nativeSubtitle'))),
      h('div', { className: 'card kb-card' },
        h('p', null, t('advisor.kb.nativeNote')))),

    /* ⑤ requiredTools/skills 声明清单（不核验——06 接入后核验） */
    h('section', { className: 'advisor-sec' },
      h('h4', null, t('advisor.declare.title')),
      declaringAgents.length === 0 && h('div', { className: 'dim' }, t('advisor.declare.none')),
      declaringAgents.map((agent) => h('div', { key: agent.agentName, className: 'card kb-card declare-card' },
        h('p', null, h('b', null, agent.name === '' ? agent.agentName : agent.name), h('span', { className: 'dim' }, `（${agent.agentName}）`)),
        (agent.requiredTools?.length ?? 0) > 0 && h('p', null,
          h('span', { className: 'dim' }, t('advisor.declare.tools')),
          agent.requiredTools?.map((tool) => h('code', { key: tool, className: 'declare-item' }, tool))),
        (agent.skills?.length ?? 0) > 0 && h('p', null,
          h('span', { className: 'dim' }, t('advisor.declare.skills')),
          agent.skills?.map((skill) => h('code', { key: skill, className: 'declare-item' }, skill))))),
      h('p', { className: 'dim advisor-note' }, t('advisor.declare.note'))),
  )
}

/**
 * 规划表：节序、变维度、断点与 lint 全部来自服务端计划。
 * 高亮由 `plan.breakpoints` 查得，客户端不另算「什么变化会断」。
 */
function renderAssemblyPlan(
  t: AdvisorT,
  plan: SnapshotPlan,
  switchKind: 'agent' | 'model',
): ReactNode {
  const breakpointsBySection = breakpointDimensions(plan)
  const switchBreakpoint = plan.breakpoints.find((breakpoint) => breakpoint.dimension === switchKind)
  const switchName = switchLabel(t, switchKind)
  return h('div', null,
    h('table', { className: 'channel-table' },
      h('thead', null, h('tr', null,
        h('th', null, t('advisor.table.content')),
        h('th', null, t('advisor.table.channel')),
        h('th', null, t('advisor.table.placement')),
        h('th', null, t('advisor.table.dimension')),
        h('th', null, t('advisor.table.breakpoint')))),
      h('tbody', null,
        plan.sections.map((section, index) => {
          const broken = switchBreakpoint?.section === section.name && switchBreakpoint.channel === section.channel
          const breakpoints = breakpointsBySection?.get(section.name) ?? []
          return h('tr', { key: `${section.channel}-${section.name}-${index}`, className: broken ? 'bp' : undefined },
            h('td', null,
              sectionLabel(t, section.name),
              h('span', { className: 'dim' }, ` ${section.name}`),
              broken && h('span', { className: 'bp-mark', title: dimensionLabel(t, switchKind) }, '⚡')),
            h('td', { className: 'dim' }, section.channel),
            h('td', { className: 'dim' }, section.channel === 'system'
              ? t('advisor.plan.placementOrder', {
                  // 嵌套 t() 提到外面：提取器在外层 t() 处就返回，嵌在实参里的
                  // t() 看不见，键会变成「字典里有、提取器没抽出」的孤儿。
                  placement: placementLabel(t, section.executable),
                  order: String(section.order),
                })
              : t('advisor.plan.planArray')),
            h('td', { className: 'dim' }, sectionDependencies(t, section)),
            h('td', { className: 'dim' }, breakpoints.length === 0
              ? '—'
              : breakpoints.map((dimension) => dimensionLabel(t, dimension)).join(' / ')))
        }))),
    switchBreakpoint === undefined
      && h('p', { className: 'dim advisor-note' }, t('advisor.plan.noBreakpoint', { label: switchName })),
    h('h4', null, t('advisor.lint.title'), ' ', h('span', { className: 'dim' }, t('advisor.count', { count: String(plan.lints.length) }))),
    plan.lints.length === 0
      ? h('div', { className: 'dim' }, t('advisor.lint.none'))
      : plan.lints.map((lint, index) => h('div', { key: `${lint.code}-${index}`, className: 'finding hint' },
          h('span', { className: 'tag tag-warn' }, lint.code),
          h('span', { className: 'finding-msg' }, lint.message))),
    h('p', { className: 'dim advisor-note' }, t('advisor.lint.orderNote')))
}

/**
 * 单条发现行：code 徽标 + 文案 +（可跳转时）打开按钮。
 * cross-layer 携带 severity（error/hint）；agent-scan 与 registry-layer 的诊断
 * 没有严重度字段，用中性徽标呈现。
 */
function renderFindingRow(
  t: AdvisorT,
  key: string,
  code: string,
  severity: 'error' | 'hint' | undefined,
  message: string,
  agentName: string | undefined,
  onSelectAgent: (agentName: string) => void,
): ReactNode {
  const tagClass = severity === 'error' ? 'tag tag-err' : severity === 'hint' ? 'tag tag-warn' : 'tag'
  return h('div', { key, className: `finding ${severity ?? 'info'}` },
    h('span', { className: tagClass }, code),
    h('span', { className: 'finding-msg' }, message),
    agentName !== undefined && agentName !== ''
      && h('button', { type: 'button', className: 'btn btn-sm', onClick: () => onSelectAgent(agentName) }, t('advisor.finding.open')))
}
