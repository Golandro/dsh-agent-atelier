/**
 * 面板的四个业务视图（票 #155）：纯 props 组件，不读宿主 renderer / 上下文。
 * 编辑器子件（工具条 / 计划预览 / 文档状态 / 懒加载列表 / 来源层标签）拆在
 * `editor-parts.tsx`；本文件只保留四个视图。
 *
 * 每个视图渲染自己的 tabpanel 根（id = panel-view-<id>、aria-labelledby =
 * panel-tab-<id>、role=tabpanel、hidden = activeViewId !== id）；全部常驻、只切
 * hidden 不卸载。共享状态与回调由条目薄适配层经上下文转成各视图的纯 props；
 * 编辑器 / 列表 / registry chunk 仍由视图内的既有挂载器懒加载，加载态与重试不动。
 *
 * 票 #157：编辑器 chrome / 工具条 / 计划预览 / 文档状态与本页按钮换成宿主
 * `ui-primitives` 的 `Button` / `Tag` / `PathLabel` 与宿主 icon；原 `.editor-path` DOM
 * 与 `direction: rtl` 技巧退役。原生 `<select>`、CodeMirror 与 `PaneSplitter` 保留。
 */
import { Button, IconCloseOutlineRegular, PathLabel, Tag } from '@deepseek-ai/dsh-client-ui-primitives/client'
import { nsClass } from '../ui-core/class-names.ts'
import { panelViewId } from '../ui-core/panel-types.ts'
import { useTranslator } from '../ui-react/translator-runtime.tsx'
import { EditorMount } from '../ui-react/editor-mount.tsx'
import { PaneSplitter, PANE_CONTENT_MIN_REM, PANE_LIST_MIN_REM } from '../ui-react/pane.tsx'
import { RegistryMount } from '../ui-react/registry-mount.tsx'
import { AdvisorPanel } from './advisor.tsx'
import { DocStatus, EditorToolbar, LazyAgentListView, PlanPreview, layerLabel } from './editor-parts.tsx'
import { OperationHistory } from './operation-history.tsx'

import type { AgentDetailPayload, AgentResource, WritePlan } from '../../control/index.ts'
import type {
  AgentListHandler,
  GroupAvailabilityHandler,
  PanelFocus,
  PromptLineageHandler,
  PromptPreviewHandler,
  RegistryChainHandler,
  RegistryDestination,
  RegistryViewHandler,
  RegistryWriteHandler,
} from '../../dsh/client/chunk-contracts.ts'
import type { DocState, SaveState } from './editor-parts.tsx'
import type { HistoryEntry } from './operation-history.tsx'
import type { AgentCollectionStatus } from './use-agent-collection.ts'
import type { AdvisorLoad } from './use-advisor-data.ts'
import type { ReactNode } from 'react'
import type { CSSProperties } from 'react'

/** 智能体视图的布局切片（页面用 usePaneLayout 算好，视图只画）。 */
export interface AgentsPaneLayout {
  readonly listWidth: number
  readonly min: number
  readonly max: number
  onResize(width: number): void
  onReset(): void
}

/** 智能体视图的纯 props（页面持有全部共享状态与回调）。 */
export interface AgentsViewProps {
  /** 当前激活视图 id；与自身 id 不同即 hidden（保持挂载）。 */
  readonly activeViewId: string
  /** `/agents` 集合行（含服务端诊断计数）与读取状态。 */
  readonly agents: readonly AgentResource[]
  readonly agentsStatus: AgentCollectionStatus
  readonly agentsError: string
  onRetryAgents(): void
  readonly selected: string | null
  readonly draftsForAgent: Readonly<Record<string, string>>
  readonly dirtyCount: number
  readonly doc: AgentDetailPayload | null
  readonly docState: DocState
  readonly docError: string
  readonly save: SaveState
  readonly saveBusy: boolean
  readonly advisorOpen: boolean
  readonly advisor: AdvisorLoad
  onRetryAdvisor(): void
  onToggleAdvisor(): void
  readonly workspaceTitle: string
  readonly pane: AgentsPaneLayout
  onSelect(name: string | null): void
  onDraftText(blockId: string, text: string): void
  onSaveBlock(blockId: string): void
  onRevertBlock(blockId: string): void
  onSaveAll(): void
  onRevertAll(): void
  onCancelPlan(): void
  onConfirmCommit(): void
  onRetryCompose(): void
}

/** registry 两页共享的纯 props 切片（t 座位由挂载器从全局运行时取）。 */
export interface RegistryBaseViewProps {
  /** 页面回读成功信号：registry 两页据此重取投影 / 继承 / 链。 */
  readonly refreshKey: number
  readonly focus?: PanelFocus | null | undefined
  onFocusConsumed?: (() => void) | undefined
  onRequestFocus?: ((focus: PanelFocus, destination?: RegistryDestination) => void) | undefined
  readonly onRegistryWrite?: RegistryWriteHandler | undefined
  readonly registryWriteBusy?: boolean | undefined
  readonly onChainReport?: RegistryChainHandler | undefined
  readonly onPromptLineage?: PromptLineageHandler | undefined
}

/** 模型关联视图的纯 props。 */
export interface ModelsViewProps extends RegistryBaseViewProps {
  readonly activeViewId: string
  readonly onRegistryView?: RegistryViewHandler | undefined
  /** 整组可用性写面（PATCH `model-groups/availability`）；缺席时整组开关只读。 */
  readonly onGroupAvailability?: GroupAvailabilityHandler | undefined
}

/** 系统提示词视图的纯 props。 */
export interface PromptsViewProps extends RegistryBaseViewProps {
  readonly activeViewId: string
  /** 提示词预览 agent 名单读面（`/agents` 集合）；缺席时预览名单不接线。 */
  readonly onAgentList?: AgentListHandler | undefined
  readonly onPreviewRequest?: PromptPreviewHandler | undefined
}

/** 操作历史视图的纯 props。 */
export interface HistoryViewProps {
  readonly activeViewId: string
  /** 待写入预览（plan 成功后出现）；null 表示当前没有待确认的写入。 */
  readonly plan: WritePlan | null
  /** 历史报告，最新在前；每条带写入时的工作空间名。 */
  readonly reports: readonly HistoryEntry[]
}

/** 智能体视图：列表 + 编辑器 chrome + 顾问面板；保持挂载，按 activeViewId 切 hidden。 */
export function AgentsView(props: AgentsViewProps): ReactNode {
  const { t, T } = useTranslator()
  const { selected, agents, doc, docState, save } = props
  const agent = selected !== null ? agents.find((a) => a.agentName === selected) : undefined
  const pageClass = `${nsClass('agents-page')}${selected !== null ? '' : ' editor-closed'}`
  const advisorPanel = props.advisorOpen
    ? (
      <div className={nsClass('advisor-panel')}>
        {renderAdvisor(props, t, T)}
      </div>
      )
    : null

  return (
    <div
      className={pageClass}
      id={panelViewId('agents')}
      role="tabpanel"
      aria-labelledby="panel-tab-agents"
      hidden={props.activeViewId !== 'agents'}
      style={{ '--list-width': `${Math.round(props.pane.listWidth)}px` } as CSSProperties}
    >
      <div className={nsClass('agent-list')}>
        {renderAgentsList(props, t, T)}
      </div>

      {selected !== null && (
        <PaneSplitter
          label={t('panel.editor.splitterLabel', {
            listMin: String(PANE_LIST_MIN_REM),
            editorMin: String(PANE_CONTENT_MIN_REM),
          })}
          value={props.pane.listWidth}
          min={props.pane.min}
          max={props.pane.max}
          onResize={props.pane.onResize}
          onReset={props.pane.onReset}
        />
      )}

      {selected !== null && (
        <section className={nsClass('agent-editor')}>
          <div className="editor-head">
            <div className="editor-titlebar">
              <span className="editor-title">{agent?.name ?? selected}</span>
              {doc !== null && (
                <Tag
                  tone={doc.source === 'bundled' ? 'outline' : 'neutral'}
                  className="editor-layer-tag"
                >
                  {/* 只读后缀走参数化的整条键：拼串会让后半段落在守卫的盲区外。 */}
                  {doc.source === 'bundled'
                    ? t('panel.editor.layerTagReadonly', { layer: layerLabel(t, doc.source) })
                    : layerLabel(t, doc.source)}
                </Tag>
              )}
              <PathLabel path={doc?.path ?? ''} className="editor-doc-path" />
              <span className="editor-spacer" />
              <div className="editor-utils">
                <Button
                  variant="outline"
                  size="sm"
                  aria-pressed={props.advisorOpen}
                  onClick={props.onToggleAdvisor}
                >
                  {t('panel.editor.advisorToggle')}
                </Button>
                <Button
                  variant="ghost"
                  size="sm"
                  aria-label={t('panel.editor.closeAria', { name: selected })}
                  title={t('panel.editor.closeHint')}
                  onClick={() => props.onSelect(null)}
                  icon={<IconCloseOutlineRegular />}
                />
              </div>
            </div>

            <EditorToolbar
              dirtyCount={props.dirtyCount}
              save={save}
              busy={props.saveBusy}
              onRevertAll={props.onRevertAll}
              onSaveAll={props.onSaveAll}
            />
          </div>

          <PlanPreview save={save} onCancel={props.onCancelPlan} onConfirm={props.onConfirmCommit} />

          <div className="editor-body">
            <DocStatus
              state={docState}
              error={props.docError}
              onRetry={props.onRetryCompose}
            />
            {/* 挂载器从全局运行时取当前座位并下传到编辑器 chunk（票 #101 / #153）。 */}
            {docState === 'ready' && doc !== null && (
              <EditorMount
                agentName={doc.agentName}
                framing={doc.framing}
                blocks={doc.blocks}
                drafts={props.draftsForAgent}
                readonly={doc.source === 'bundled'}
                onDraftText={props.onDraftText}
                onSaveBlock={props.onSaveBlock}
                onRevertBlock={props.onRevertBlock}
              />
            )}
          </div>

          {advisorPanel}
        </section>
      )}

      {selected === null && (
        <div className={nsClass('pane-placeholder')}>
          <T k="panel.placeholder.title" as="p" />
          <T k="panel.placeholder.hint" as="p" className="dim" />
          <Button
            variant="outline"
            size="sm"
            aria-pressed={props.advisorOpen}
            onClick={props.onToggleAdvisor}
          >
            {t(props.advisorOpen ? 'panel.advisor.close' : 'panel.advisor.open')}
          </Button>
          {advisorPanel}
        </div>
      )}
    </div>
  )
}

/** 智能体列表区的读取状态（loading / error / unwired / 列表本体）。 */
function renderAgentsList(
  props: AgentsViewProps,
  t: ReturnType<typeof useTranslator>['t'],
  T: ReturnType<typeof useTranslator>['T'],
): ReactNode {
  if (props.agentsStatus === 'error') {
    return (
      <div className="list-chunk-status list-chunk-status-error" role="alert">
        <T k="list.mount.failed" as="p" params={{ message: props.agentsError }} />
        <Button variant="outline" size="sm" onClick={props.onRetryAgents}>{t('shell.retry')}</Button>
      </div>
    )
  }
  if (props.agentsStatus === 'unwired') {
    return <div className="list-chunk-status">{t('list.unwired')}</div>
  }
  if (props.agentsStatus === 'loading' && props.agents.length === 0) {
    return <T k="list.mount.loading" as="div" className="list-chunk-status" />
  }
  return <LazyAgentListView agents={props.agents} selected={props.selected} onSelect={props.onSelect} />
}

/** 顾问面板的展开态：按需读取中 / 失败重试 / 未接线 / 完整切片。 */
function renderAdvisor(
  props: AgentsViewProps,
  t: ReturnType<typeof useTranslator>['t'],
  T: ReturnType<typeof useTranslator>['T'],
): ReactNode {
  const advisor = props.advisor
  if (advisor.status === 'ready') {
    return (
      <AdvisorPanel
        findings={advisor.data.findings}
        assemblies={advisor.data.assemblies}
        models={advisor.data.models}
        aliases={advisor.data.aliases}
        agents={props.agents}
        selectedAgent={props.selected}
        workspaceTitle={props.workspaceTitle}
        onSelectAgent={props.onSelect}
      />
    )
  }
  if (advisor.status === 'unwired') {
    return <div className="list-chunk-status">{t('advisor.unwired')}</div>
  }
  if (advisor.status === 'error') {
    return (
      <div className="list-chunk-status list-chunk-status-error" role="alert">
        <T k="advisor.failed" as="p" params={{ message: advisor.message }} />
        <Button variant="outline" size="sm" onClick={props.onRetryAdvisor}>{t('shell.retry')}</Button>
      </div>
    )
  }
  return <T k="advisor.loading" as="div" className="list-chunk-status" />
}

/** 模型关联视图：registry chunk 的 models 页；保持挂载。 */
export function ModelsView(props: ModelsViewProps): ReactNode {
  return (
    <section
      className={nsClass('registry-view')}
      id={panelViewId('models')}
      role="tabpanel"
      aria-labelledby="panel-tab-models"
      hidden={props.activeViewId !== 'models'}
    >
      {/* 挂载器从全局运行时取当前座位并下传到 registry chunk（票 #100 / #153）。 */}
      <RegistryMount
        view="models"
        refreshKey={props.refreshKey}
        focus={props.focus}
        onFocusConsumed={props.onFocusConsumed}
        onRequestFocus={props.onRequestFocus}
        onRegistryWrite={props.onRegistryWrite}
        registryWriteBusy={props.registryWriteBusy}
        onChainReport={props.onChainReport}
        onRegistryView={props.onRegistryView}
        onGroupAvailability={props.onGroupAvailability}
        onPromptLineage={props.onPromptLineage}
      />
    </section>
  )
}

/** 系统提示词视图：registry chunk 的 prompts 页；保持挂载。 */
export function PromptsView(props: PromptsViewProps): ReactNode {
  return (
    <section
      className={nsClass('registry-view')}
      id={panelViewId('prompts')}
      role="tabpanel"
      aria-labelledby="panel-tab-prompts"
      hidden={props.activeViewId !== 'prompts'}
    >
      <RegistryMount
        view="prompts"
        refreshKey={props.refreshKey}
        onAgentList={props.onAgentList}
        focus={props.focus}
        onFocusConsumed={props.onFocusConsumed}
        onRequestFocus={props.onRequestFocus}
        onRegistryWrite={props.onRegistryWrite}
        registryWriteBusy={props.registryWriteBusy}
        onChainReport={props.onChainReport}
        onPromptLineage={props.onPromptLineage}
        onPreviewRequest={props.onPreviewRequest}
      />
    </section>
  )
}

/** 操作历史视图：保持挂载，按 activeViewId 切 hidden。 */
export function HistoryView(props: HistoryViewProps): ReactNode {
  return (
    <OperationHistory
      plan={props.plan}
      reports={props.reports}
      hidden={props.activeViewId !== 'history'}
    />
  )
}
