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
 *
 * 票 #157：标签换成宿主 `Tag`、按钮换成宿主 `Button`；原生 `<select>` 与表格布局保留。
 */
import { Button, Tag } from '@deepseek-ai/dsh-client-ui-primitives/client'
import { useState } from 'react'
import type { ChangeEvent as ReactChangeEvent, ReactNode } from 'react'
import type { TagTone } from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { AtelierDict, AtelierKey, AtelierT } from '../locales/index.ts'
import { useTranslator } from '../ui-react/translator-runtime.tsx'
import { diagnosticText } from '../../control/diagnostic-text.ts'
import type { ControlFinding, ControlSnapshot } from '../../control/index.ts'
import type { BoundTransText } from '../ui-react/trans-text.tsx'

/** 本组件的译者座位（票 #102）。 */
type AdvisorT = AtelierT<AtelierKey, AtelierDict>

/** cross-layer 家族的发现形状（判别联合收窄）。 */
type CrossLayerItem = Extract<ControlFinding, { readonly origin: 'cross-layer' }>
type AgentScanItem = Extract<ControlFinding, { readonly origin: 'agent-scan' }>
type RegistryLayerItem = Extract<ControlFinding, { readonly origin: 'registry-layer' }>

export interface AdvisorPanelProps {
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
 * 个参数）。返回值当元素子节点用，守卫在调用处就停，看不见这里原来的字面量
 * （简报 §12）——所以这条必须手工清点，基线降多少都证明不了它已键化。
 */
function sectionDependencies(t: AdvisorT, section: SnapshotSection): string {
  return section.variesWith.length === 0 ? t('advisor.section.naturalTail') : section.variesWith.join(' / ')
}

export function AdvisorPanel(props: AdvisorPanelProps): ReactNode {
  const { snapshot } = props
  const { t, T } = useTranslator()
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

  return (
    <div className="advisor">
      <h3 className="advisor-title">
        {t('advisor.title')}
        {' '}
        <T k="advisor.subtitle" className="dim" />
      </h3>
      {props.workspaceTitle !== undefined && (
        <T k="advisor.scope" params={{ title: props.workspaceTitle }} className="advisor-scope dim" as="div" />
      )}

      {/* ① 校验发现：三个家族各自成组，分组映射写死 */}
      <section className="advisor-sec">
        <h4>
          {t('advisor.crossLayer.title')}
          {' '}
          <T
            k="advisor.crossLayer.count"
            params={{ errors: String(crossErrors), hints: String(crossHints) }}
            className="dim"
          />
          <T k="advisor.crossLayer.codes" className="dim" />
        </h4>
        {crossLayer.length === 0 && <T k="advisor.noFindings" className="dim" as="div" />}
        {crossLayer.map((item, i) => renderFindingRow(
          t,
          `${item.finding.code}-${i}`,
          item.finding.code,
          item.finding.severity,
          diagnosticText(t, item.finding, item.finding.message),
          item.finding.agentName,
          props.onSelectAgent,
        ))}
      </section>

      <section className="advisor-sec">
        <h4>
          {t('advisor.agentScan.title')}
          {' '}
          <T k="advisor.count" params={{ count: String(agentScan.length) }} className="dim" />
        </h4>
        {agentScan.length === 0 && <T k="advisor.noFindings" className="dim" as="div" />}
        {agentScan.map((item, i) => renderFindingRow(
          t,
          `agent-scan-${i}`,
          item.diagnostic.code,
          undefined,
          diagnosticText(t, item.diagnostic, item.diagnostic.message),
          item.diagnostic.agentName,
          props.onSelectAgent,
        ))}
      </section>

      <section className="advisor-sec">
        <h4>
          {t('advisor.registryLayer.title')}
          {' '}
          <T k="advisor.count" params={{ count: String(registryLayer.length) }} className="dim" />
        </h4>
        {registryLayer.length === 0 && <T k="advisor.noFindings" className="dim" as="div" />}
        {registryLayer.map((item, i) => renderFindingRow(
          t,
          `registry-layer-${i}`,
          item.diagnostic.code,
          undefined,
          diagnosticText(t, item.diagnostic, item.diagnostic.message),
          undefined,
          props.onSelectAgent,
        ))}
      </section>

      {/* ② 组装规划 + 断点推演（票 04：服务端计划是唯一来源） */}
      <section className="advisor-sec">
        <h4>
          {t('advisor.plan.title')}
          {' '}
          <T k="advisor.plan.subtitle" className="dim" />
        </h4>
        <div className="bp-controls">
          <T k="advisor.plan.current" className="dim" />
          <select
            className="select"
            value={props.selectedAgent ?? ''}
            onChange={(e: ReactChangeEvent<HTMLSelectElement>) => props.onSelectAgent(e.target.value)}
          >
            {props.selectedAgent === null && <option value="">{t('advisor.plan.unselected')}</option>}
            {snapshot.agents.map((a) => <option key={a.agentName} value={a.agentName}>{a.agentName}</option>)}
          </select>
          <span className="editor-spacer" />
          <Button
            variant={switchKind === 'agent' ? 'primary' : 'outline'}
            size="sm"
            onClick={() => setSwitchKind('agent')}
          >
            {t('advisor.plan.switchAgent')}
          </Button>
          <Button
            variant={switchKind === 'model' ? 'primary' : 'outline'}
            size="sm"
            onClick={() => setSwitchKind('model')}
          >
            {t('advisor.plan.switchModel')}
          </Button>
        </div>
        {plan === undefined
          ? <T k="advisor.plan.unavailable" className="dim" as="div" />
          : renderAssemblyPlan(t, T, plan, switchKind)}
        <T k="advisor.plan.aliasOrderNote" className="dim advisor-note" as="p" />
      </section>

      {/* ③ S5 别名重映射 · 即时影响预览（纯预览，无写操作——注册表写属票 14） */}
      <section className="advisor-sec">
        <T k="advisor.alias.title" as="h4" />
        <div className="bp-controls">
          <select
            className="select"
            value={aliasName}
            onChange={(e: ReactChangeEvent<HTMLSelectElement>) => {
              setAliasDraft(e.target.value)
              const next = userAliases.find((a) => a.alias === e.target.value)
              setTargetDraft(next?.targets[0] ?? '')
            }}
          >
            {userAliases.length === 0 && <option value="">{t('advisor.alias.noAliases')}</option>}
            {userAliases.map((a) => <option key={a.alias} value={a.alias}>{a.alias}</option>)}
          </select>
          <span className="dim">→</span>
          <select
            className="select"
            value={targetName}
            onChange={(e: ReactChangeEvent<HTMLSelectElement>) => setTargetDraft(e.target.value)}
          >
            {modelOptions.map((m) => <option key={m.modelName} value={m.modelName}>{m.modelName}</option>)}
          </select>
        </div>
        {impactVisible && (
          <div className="card impact-card">
            <div>
              {t('advisor.alias.injectedName')}
              {' '}
              <code>{aliasName}</code>
              {' '}
              <T k="advisor.alias.unchanged" as="b" />
              {t('advisor.alias.injectedNameNote')}
            </div>
            <div>
              {t('advisor.alias.hit')}
              {before !== undefined ? `${before.provider}/${before.model}` : t('advisor.alias.noHit')}
              {' → '}
              <b>{after !== undefined ? `${after.provider}/${after.model}` : '?'}</b>
              {after !== undefined && !after.available && <T k="advisor.alias.unavailable" className="dim" />}
            </div>
            <div>
              {t('advisor.alias.affected')}
              {affectedAgents.length > 0
                ? affectedAgents.map((name) => (
                  <Button
                    key={name}
                    variant="outline"
                    size="sm"
                    onClick={() => props.onSelectAgent(name)}
                  >
                    {name}
                  </Button>
                ))
                : <T k="advisor.alias.none" className="dim" />}
            </div>
            <T k="advisor.alias.previewNote" className="dim" as="div" />
          </div>
        )}
      </section>

      {/* ④ fork 断点知识库（静态条目） */}
      <section className="advisor-sec">
        <h4>
          {t('advisor.kb.title')}
          {' '}
          <T k="advisor.kb.subtitle" className="dim" />
        </h4>
        <div className="card kb-card">
          <p>
            <T k="advisor.kb.forkTitle" as="b" />
            {t('advisor.kb.forkInherits')}
            <T k="advisor.kb.prefixHistory" as="b" />
            {t('advisor.kb.forkReplay')}
            <T k="advisor.kb.regenerated" as="b" />
            {t('advisor.kb.forkBreak')}
          </p>
          <T k="advisor.kb.forkNote" as="p" />
        </div>

        <h4>
          {t('advisor.kb.antiPattern')}
          {' '}
          <T k="advisor.kb.antiPatternSubtitle" className="dim" />
        </h4>
        <div className="card kb-card">
          <p>
            <Tag tone="danger">{t('advisor.kb.antiTag')}</Tag>
            {' '}
            {t('advisor.kb.antiExample')}
          </p>
          <p>
            <Tag tone="success">{t('advisor.kb.recommendedTag')}</Tag>
            {' '}
            {t('advisor.kb.recommended')}
          </p>
          {/* 下面四个 <code> 里的是**字面语法**（字段名与模板占位符语法），不键化：
              把 `sysPrompt` 或 `{{provider}}` 译成别的词就是错的。它们仍留在守卫基线里，
              是「有意不译」而非漏译（票 #102 的落地评论有记录）。 */}
          <p>
            <T k="advisor.kb.interpolation" as="b" />
            {t('advisor.kb.modelEntry')}
            {' '}
            <code>sysPrompt</code>
            {' '}
            {t('advisor.kb.substitutes')}
            {' '}
            <code>{'{{provider}}'}</code>
            {' / '}
            <code>{'{{model}}'}</code>
            {t('advisor.kb.others')}
            {' '}
            <code>{'{{...}}'}</code>
            {' '}
            {t('advisor.kb.with')}
            {' '}
            <code>{'interpolate: false'}</code>
            {t('advisor.kb.literalTail')}
          </p>
        </div>

        <h4>
          {t('advisor.kb.nativeTitle')}
          {' '}
          <T k="advisor.kb.nativeSubtitle" className="dim" />
        </h4>
        <div className="card kb-card">
          <T k="advisor.kb.nativeNote" as="p" />
        </div>
      </section>

      {/* ⑤ requiredTools/skills 声明清单（不核验——06 接入后核验） */}
      <section className="advisor-sec">
        <T k="advisor.declare.title" as="h4" />
        {declaringAgents.length === 0 && <T k="advisor.declare.none" className="dim" as="div" />}
        {declaringAgents.map((agent) => (
          <div key={agent.agentName} className="card kb-card declare-card">
            <p>
              <b>{agent.name === '' ? agent.agentName : agent.name}</b>
              <span className="dim">{`（${agent.agentName}）`}</span>
            </p>
            {(agent.requiredTools?.length ?? 0) > 0 && (
              <p>
                <T k="advisor.declare.tools" className="dim" />
                {agent.requiredTools?.map((tool) => <code key={tool} className="declare-item">{tool}</code>)}
              </p>
            )}
            {(agent.skills?.length ?? 0) > 0 && (
              <p>
                <T k="advisor.declare.skills" className="dim" />
                {agent.skills?.map((skill) => <code key={skill} className="declare-item">{skill}</code>)}
              </p>
            )}
          </div>
        ))}
        <T k="advisor.declare.note" className="dim advisor-note" as="p" />
      </section>
    </div>
  )
}

/**
 * 规划表：节序、变维度、断点与 lint 全部来自服务端计划。
 * 高亮由 `plan.breakpoints` 查得，客户端不另算「什么变化会断」。
 */
function renderAssemblyPlan(
  t: AdvisorT,
  T: BoundTransText,
  plan: SnapshotPlan,
  switchKind: 'agent' | 'model',
): ReactNode {
  const breakpointsBySection = breakpointDimensions(plan)
  const switchBreakpoint = plan.breakpoints.find((breakpoint) => breakpoint.dimension === switchKind)
  const switchName = switchLabel(t, switchKind)
  return (
    <div>
      <table className="channel-table">
        <thead>
          <tr>
            <T k="advisor.table.content" as="th" />
            <T k="advisor.table.channel" as="th" />
            <T k="advisor.table.placement" as="th" />
            <T k="advisor.table.dimension" as="th" />
            <T k="advisor.table.breakpoint" as="th" />
          </tr>
        </thead>
        <tbody>
          {plan.sections.map((section, index) => {
            const broken = switchBreakpoint?.section === section.name && switchBreakpoint.channel === section.channel
            const breakpoints = breakpointsBySection?.get(section.name) ?? []
            return (
              <tr key={`${section.channel}-${section.name}-${index}`} className={broken ? 'bp' : undefined}>
                <td>
                  {sectionLabel(t, section.name)}
                  <span className="dim">{` ${section.name}`}</span>
                  {broken && <span className="bp-mark" title={dimensionLabel(t, switchKind)}>⚡</span>}
                </td>
                <td className="dim">{section.channel}</td>
                <td className="dim">
                  {section.channel === 'system'
                    ? t('advisor.plan.placementOrder', {
                        // 嵌套 t() 提到外面：提取器在外层 t() 处就返回，嵌在实参里的
                        // t() 看不见，键会变成「字典里有、提取器没抽出」的孤儿。
                        placement: placementLabel(t, section.executable),
                        order: String(section.order),
                      })
                    : t('advisor.plan.planArray')}
                </td>
                <td className="dim">{sectionDependencies(t, section)}</td>
                <td className="dim">
                  {breakpoints.length === 0
                    ? '—'
                    : breakpoints.map((dimension) => dimensionLabel(t, dimension)).join(' / ')}
                </td>
              </tr>
            )
          })}
        </tbody>
      </table>
      {switchBreakpoint === undefined && (
        <T
          k="advisor.plan.noBreakpoint"
          params={{ label: switchName }}
          className="dim advisor-note"
          as="p"
        />
      )}
      <h4>
        {t('advisor.lint.title')}
        {' '}
        <T k="advisor.count" params={{ count: String(plan.lints.length) }} className="dim" />
      </h4>
      {plan.lints.length === 0
        ? <T k="advisor.lint.none" className="dim" as="div" />
        : plan.lints.map((lint, index) => (
          <div key={`${lint.code}-${index}`} className="finding hint">
            <Tag tone="warning">{lint.code}</Tag>
            <span className="finding-msg">{lint.message}</span>
          </div>
        ))}
      <T k="advisor.lint.orderNote" className="dim advisor-note" as="p" />
    </div>
  )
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
  const tone: TagTone = severity === 'error' ? 'danger' : severity === 'hint' ? 'warning' : 'outline'
  return (
    <div key={key} className={`finding ${severity ?? 'info'}`}>
      <Tag tone={tone}>{code}</Tag>
      <span className="finding-msg">{message}</span>
      {agentName !== undefined && agentName !== ''
        && (
          <Button variant="outline" size="sm" onClick={() => onSelectAgent(agentName)}>
            {t('advisor.finding.open')}
          </Button>
        )}
    </div>
  )
}
