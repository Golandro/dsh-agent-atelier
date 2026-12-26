/**
 * 顾问面板的纯视图分区（票 #217 从 advisor.tsx 拆出）。
 *
 * 只收纯 props 的展示组件：发现三族、组装规划表、别名重映射预览、fork 知识库与
 * 声明清单各自成分区；不读 client、不持有状态，译者座位走全局运行时。
 */
import { Button, Tag } from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { TagTone } from '@deepseek-ai/dsh-client-ui-primitives/client'
import { diagnosticText } from '../../control/diagnostic-text.ts'
import { useTranslator } from '../ui-react/translator-runtime.tsx'
import {
  breakpointDimensions,
  dimensionLabel,
  placementLabel,
  sectionDependencies,
  sectionLabel,
  switchLabel,
} from './advisor-model.ts'

import type { ChangeEvent as ReactChangeEvent, ReactNode } from 'react'
import type { ControlSnapshot } from '../../control/index.ts'
import type { AdvisorPanelProps, AliasImpact, FindingFamilies, SnapshotAgent, SnapshotPlan } from './advisor-model.ts'
import type { AdvisorPanelState } from './use-advisor-panel.ts'

export type AdvisorPanelViewProps = AdvisorPanelProps & AdvisorPanelState & {
  /** 带「有意不译」字面语法代码块的知识库分区；留在 advisor.tsx 以守住 ui-copy 基线。 */
  readonly knowledgeBase: ReactNode
}

/** 顾问面板纯视图：组合各分区，输出与拆分前逐字节一致。 */
export function AdvisorPanelView(props: AdvisorPanelViewProps): ReactNode {
  const { t, T } = useTranslator()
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

      <AdvisorFindings families={props.families} onSelectAgent={props.onSelectAgent} />

      <AdvisorPlanSection
        snapshot={props.snapshot}
        selectedAgent={props.selectedAgent}
        plan={props.plan}
        switchKind={props.switchKind}
        onSelectAgent={props.onSelectAgent}
        onSwitchKind={props.onSwitchKind}
      />

      <AdvisorAliasSection
        aliasImpact={props.aliasImpact}
        onSelectAlias={props.onSelectAlias}
        onSelectTarget={props.onSelectTarget}
        onSelectAgent={props.onSelectAgent}
      />

      {props.knowledgeBase}

      <AdvisorDeclarations declaringAgents={props.declaringAgents} />
    </div>
  )
}

interface AdvisorFindingsProps {
  readonly families: FindingFamilies
  onSelectAgent(agentName: string): void
}

/** ① 校验发现：三个家族各自成组，分组映射写死。 */
function AdvisorFindings(props: AdvisorFindingsProps): ReactNode {
  const { t, T } = useTranslator()
  const { crossLayer, agentScan, registryLayer, crossErrors, crossHints } = props.families
  return (
    <>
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
        {crossLayer.map((item, i) => (
          <FindingRow
            key={`${item.finding.code}-${i}`}
            code={item.finding.code}
            severity={item.finding.severity}
            message={diagnosticText(t, item.finding, item.finding.message)}
            agentName={item.finding.agentName}
            onSelectAgent={props.onSelectAgent}
          />
        ))}
      </section>

      <section className="advisor-sec">
        <h4>
          {t('advisor.agentScan.title')}
          {' '}
          <T k="advisor.count" params={{ count: String(agentScan.length) }} className="dim" />
        </h4>
        {agentScan.length === 0 && <T k="advisor.noFindings" className="dim" as="div" />}
        {agentScan.map((item, i) => (
          <FindingRow
            key={`agent-scan-${i}`}
            code={item.diagnostic.code}
            severity={undefined}
            message={diagnosticText(t, item.diagnostic, item.diagnostic.message)}
            agentName={item.diagnostic.agentName}
            onSelectAgent={props.onSelectAgent}
          />
        ))}
      </section>

      <section className="advisor-sec">
        <h4>
          {t('advisor.registryLayer.title')}
          {' '}
          <T k="advisor.count" params={{ count: String(registryLayer.length) }} className="dim" />
        </h4>
        {registryLayer.length === 0 && <T k="advisor.noFindings" className="dim" as="div" />}
        {registryLayer.map((item, i) => (
          <FindingRow
            key={`registry-layer-${i}`}
            code={item.diagnostic.code}
            severity={undefined}
            message={diagnosticText(t, item.diagnostic, item.diagnostic.message)}
            agentName={undefined}
            onSelectAgent={props.onSelectAgent}
          />
        ))}
      </section>
    </>
  )
}

interface FindingRowProps {
  readonly code: string
  readonly severity: 'error' | 'hint' | undefined
  readonly message: string
  readonly agentName: string | undefined
  onSelectAgent(agentName: string): void
}

/**
 * 单条发现行：code 徽标 + 文案 +（可跳转时）打开按钮。
 * cross-layer 携带 severity（error/hint）；agent-scan 与 registry-layer 的诊断
 * 没有严重度字段，用中性徽标呈现。
 */
function FindingRow(props: FindingRowProps): ReactNode {
  const { t } = useTranslator()
  const tone: TagTone = props.severity === 'error' ? 'danger' : props.severity === 'hint' ? 'warning' : 'outline'
  return (
    <div className={`finding ${props.severity ?? 'info'}`}>
      <Tag tone={tone}>{props.code}</Tag>
      <span className="finding-msg">{props.message}</span>
      {props.agentName !== undefined && props.agentName !== ''
        && (
          <Button variant="outline" size="sm" onClick={() => props.onSelectAgent(props.agentName!)}>
            {t('advisor.finding.open')}
          </Button>
        )}
    </div>
  )
}

interface AdvisorPlanSectionProps {
  readonly snapshot: ControlSnapshot
  readonly selectedAgent: string | null
  readonly plan: SnapshotPlan | undefined
  readonly switchKind: 'agent' | 'model'
  onSelectAgent(agentName: string): void
  onSwitchKind(kind: 'agent' | 'model'): void
}

/** ② 组装规划 + 断点推演（票 04：服务端计划是唯一来源）。 */
function AdvisorPlanSection(props: AdvisorPlanSectionProps): ReactNode {
  const { t, T } = useTranslator()
  const { snapshot, plan, switchKind } = props
  return (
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
          onClick={() => props.onSwitchKind('agent')}
        >
          {t('advisor.plan.switchAgent')}
        </Button>
        <Button
          variant={switchKind === 'model' ? 'primary' : 'outline'}
          size="sm"
          onClick={() => props.onSwitchKind('model')}
        >
          {t('advisor.plan.switchModel')}
        </Button>
      </div>
      {plan === undefined
        ? <T k="advisor.plan.unavailable" className="dim" as="div" />
        : <AssemblyPlanTable plan={plan} switchKind={switchKind} />}
      <T k="advisor.plan.aliasOrderNote" className="dim advisor-note" as="p" />
    </section>
  )
}

interface AssemblyPlanTableProps {
  readonly plan: SnapshotPlan
  readonly switchKind: 'agent' | 'model'
}

/**
 * 规划表：节序、变维度、断点与 lint 全部来自服务端计划。
 * 高亮由 `plan.breakpoints` 查得，客户端不另算「什么变化会断」。
 */
function AssemblyPlanTable(props: AssemblyPlanTableProps): ReactNode {
  const { t, T } = useTranslator()
  const { plan, switchKind } = props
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

interface AdvisorAliasSectionProps {
  readonly aliasImpact: AliasImpact
  onSelectAlias(alias: string): void
  onSelectTarget(target: string): void
  onSelectAgent(agentName: string): void
}

/** ③ S5 别名重映射 · 即时影响预览（纯预览，无写操作——注册表写属票 14）。 */
function AdvisorAliasSection(props: AdvisorAliasSectionProps): ReactNode {
  const { t, T } = useTranslator()
  const { userAliases, modelOptions, aliasName, targetName, before, after, affectedAgents, impactVisible } = props.aliasImpact
  return (
    <section className="advisor-sec">
      <T k="advisor.alias.title" as="h4" />
      <div className="bp-controls">
        <select
          className="select"
          value={aliasName}
          onChange={(e: ReactChangeEvent<HTMLSelectElement>) => props.onSelectAlias(e.target.value)}
        >
          {userAliases.length === 0 && <option value="">{t('advisor.alias.noAliases')}</option>}
          {userAliases.map((a) => <option key={a.alias} value={a.alias}>{a.alias}</option>)}
        </select>
        <span className="dim">→</span>
        <select
          className="select"
          value={targetName}
          onChange={(e: ReactChangeEvent<HTMLSelectElement>) => props.onSelectTarget(e.target.value)}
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
  )
}

interface AdvisorDeclarationsProps {
  readonly declaringAgents: readonly SnapshotAgent[]
}

/** ⑤ requiredTools/skills 声明清单（不核验——06 接入后核验）。 */
function AdvisorDeclarations(props: AdvisorDeclarationsProps): ReactNode {
  const { T } = useTranslator()
  return (
    <section className="advisor-sec">
      <T k="advisor.declare.title" as="h4" />
      {props.declaringAgents.length === 0 && <T k="advisor.declare.none" className="dim" as="div" />}
      {props.declaringAgents.map((agent) => (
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
  )
}
