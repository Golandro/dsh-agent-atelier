/**
 * 面板的四个业务视图（票 #155）：纯 props 组件，不读宿主 renderer / 上下文。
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
import { diagnosticText } from '../../control/diagnostic-text.ts'
import { loadListChunk } from '../../dsh/client/chunk-loader.ts'
import { useAbortableLoad } from '../ui-react/abortable-load.ts'
import { nsClass } from '../ui-core/class-names.ts'
import { panelViewId } from '../ui-core/panel-types.ts'
import { useTranslator } from '../ui-react/translator-runtime.tsx'
import { EditorMount } from '../ui-react/editor-mount.tsx'
import { PaneSplitter, PANE_CONTENT_MIN_REM, PANE_LIST_MIN_REM } from '../ui-react/pane.tsx'
import { RegistryMount } from '../ui-react/registry-mount.tsx'
import { AdvisorPanel } from './advisor.tsx'
import { OperationHistory } from './operation-history.tsx'

import type { AtelierDict, AtelierKey, AtelierT } from '../locales/index.ts'
import type { ComposedAgentDocument, ControlSnapshot, DocumentEdit, WritePlan } from '../../control/index.ts'
import type {
  AgentListViewProps,
  PanelFocus,
  PromptPreviewHandler,
  RegistryChainHandler,
  RegistryDestination,
  RegistryWriteHandler,
} from '../../dsh/client/chunk-contracts.ts'
import type { HistoryEntry } from './operation-history.tsx'
import type { ReactNode } from 'react'
import type { CSSProperties } from 'react'

/** 单个文档的加载态。 */
export type DocState = 'idle' | 'loading' | 'ready' | 'error'

/** 保存流程的一次状态迁移（页面持有；工具条与计划预览只呈现）。 */
export type SaveState =
  | { readonly status: 'idle' }
  | { readonly status: 'planning' }
  | { readonly status: 'planned'; readonly plan: WritePlan; readonly edits: readonly DocumentEdit[] }
  | { readonly status: 'committing'; readonly plan: WritePlan; readonly edits: readonly DocumentEdit[] }
  | { readonly status: 'failed'; readonly message: string }

/** 编辑器工具条：脏计数 / 保存状态 + 回退与保存两个动作。 */
export interface EditorToolbarProps {
  readonly dirtyCount: number
  readonly save: SaveState
  readonly busy: boolean
  onRevertAll(): void
  onSaveAll(): void
}

/** 计划预览：拒绝清单（逐条 code + 序号）或待写入确认。 */
export interface PlanPreviewProps {
  readonly save: SaveState
  onCancel(): void
  onConfirm(): void
}

/** 文档状态区 props：加载中 / 失败（带 message 与重试）/ 就绪（交给挂载器）。 */
export interface DocStatusProps {
  readonly state: DocState
  readonly error: string
  onRetry(): void
}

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
  readonly snapshot: ControlSnapshot
  readonly selected: string | null
  readonly draftsForAgent: Readonly<Record<string, string>>
  readonly dirtyCount: number
  readonly doc: ComposedAgentDocument | null
  readonly docState: DocState
  readonly docError: string
  readonly save: SaveState
  readonly saveBusy: boolean
  readonly advisorOpen: boolean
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
  readonly snapshot: ControlSnapshot
  readonly focus?: PanelFocus | null | undefined
  onFocusConsumed?: (() => void) | undefined
  onRequestFocus?: ((focus: PanelFocus, destination?: RegistryDestination) => void) | undefined
  readonly onRegistryWrite?: RegistryWriteHandler | undefined
  readonly registryWriteBusy?: boolean | undefined
  readonly onChainReport?: RegistryChainHandler | undefined
}

/** 模型关联视图的纯 props。 */
export interface ModelsViewProps extends RegistryBaseViewProps {
  readonly activeViewId: string
}

/** 系统提示词视图的纯 props。 */
export interface PromptsViewProps extends RegistryBaseViewProps {
  readonly activeViewId: string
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
  const { selected, snapshot, doc, docState, save } = props
  const agent = selected !== null ? snapshot.agents.find((a) => a.agentName === selected) : undefined
  const pageClass = `${nsClass('agents-page')}${selected !== null ? '' : ' editor-closed'}`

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
        <LazyAgentListView snapshot={snapshot} selected={selected} onSelect={props.onSelect} />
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

          {props.advisorOpen && (
            <div className={nsClass('advisor-panel')}>
              <AdvisorPanel snapshot={snapshot} selectedAgent={selected} workspaceTitle={props.workspaceTitle} onSelectAgent={props.onSelect} />
            </div>
          )}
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
          {props.advisorOpen && (
            <div className={nsClass('advisor-panel')}>
              <AdvisorPanel snapshot={snapshot} selectedAgent={selected} workspaceTitle={props.workspaceTitle} onSelectAgent={props.onSelect} />
            </div>
          )}
        </div>
      )}
    </div>
  )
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
        snapshot={props.snapshot}
        focus={props.focus}
        onFocusConsumed={props.onFocusConsumed}
        onRequestFocus={props.onRequestFocus}
        onRegistryWrite={props.onRegistryWrite}
        registryWriteBusy={props.registryWriteBusy}
        onChainReport={props.onChainReport}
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
        snapshot={props.snapshot}
        focus={props.focus}
        onFocusConsumed={props.onFocusConsumed}
        onRequestFocus={props.onRequestFocus}
        onRegistryWrite={props.onRegistryWrite}
        registryWriteBusy={props.registryWriteBusy}
        onChainReport={props.onChainReport}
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

/** 编辑器工具条：脏计数 / 保存状态 + 回退与保存两个动作。 */
export function EditorToolbar(props: EditorToolbarProps): ReactNode {
  const { save, dirtyCount } = props
  const { T } = useTranslator()
  return (
    <div className="editor-toolbar">
      <span className="editor-status">
        {dirtyCount === 0
          ? <T k="panel.editor.noDirty" className="dim" />
          : (
            <span className="editor-dirty-chip">
              <T k="panel.editor.dirtyCount" params={{ count: String(dirtyCount) }} className="lbl-full" />
              <T k="panel.editor.dirtyCountCompact" params={{ count: String(dirtyCount) }} className="lbl-tiny" />
            </span>
            )}
      </span>
      <span className="editor-tool-sep" aria-hidden="true">·</span>
      {save.status === 'planning' && <T k="panel.editor.planning" className="dim" />}
      {save.status === 'committing' && <T k="panel.editor.committing" className="dim" />}
      {save.status === 'failed' && <T k="panel.editor.saveFailed" params={{ message: save.message }} className="save-failed" role="alert" />}
      <span className="editor-spacer" />
      <Button
        variant="outline"
        size="sm"
        disabled={dirtyCount === 0 || props.busy}
        onClick={props.onRevertAll}
      >
        <T k="panel.editor.revertAll" className="lbl-full" />
        <T k="panel.editor.revertAllCompact" className="lbl-compact" />
      </Button>
      <Button
        variant="primary"
        size="sm"
        disabled={dirtyCount === 0 || props.busy}
        onClick={props.onSaveAll}
      >
        <T k="panel.editor.saveAll" className="lbl-full" />
        <T k="panel.editor.saveAllCompact" className="lbl-compact" />
      </Button>
    </div>
  )
}

/** 计划预览：拒绝清单（逐条 code + 序号）或待写入确认。 */
export function PlanPreview(props: PlanPreviewProps): ReactNode {
  const { save } = props
  const { t, T } = useTranslator()
  if (save.status !== 'planned') return null
  if (save.plan.rejections.length > 0) {
    return (
      <div className="plan-rejects" role="alert">
        <T k="panel.editor.planRejected" as="div" className="dim" />
        {save.plan.rejections.map((rejection, i) => (
          <div key={i} className="plan-reject-row">
            <Tag tone="danger">{rejection.code}</Tag>
            <T k="panel.editor.editIndex" className="dim" params={{ index: String(rejection.editIndex) }} />
            <span>{diagnosticText(t, rejection, rejection.message)}</span>
          </div>
        ))}
      </div>
    )
  }
  const entries = save.plan.entries
  return (
    <div className="plan-preview">
      {entries.length > 0
        ? (
          <>
            <div className="plan-chips">
              {entries.map((entry, i) => (
                <span key={i} className="plan-chip">
                  <code>{entry.file}</code>
                  {` · ${entry.blockIds.join(' / ')}`}
                </span>
              ))}
            </div>
            <span className="editor-spacer" />
            <Button variant="outline" size="sm" onClick={props.onCancel}>
              {t('panel.editor.cancel')}
            </Button>
            <Button variant="primary" size="sm" onClick={props.onConfirm}>
              {t('panel.editor.confirmWrite', { count: String(entries.length) })}
            </Button>
          </>
        )
        : <T k="panel.editor.nothingToWrite" className="dim" />}
      {entries.length === 0 && <span className="editor-spacer" />}
      {entries.length === 0 && (
        <Button variant="outline" size="sm" onClick={props.onCancel}>
          {t('panel.editor.cancel')}
        </Button>
      )}
    </div>
  )
}

/** 文档状态区：加载中 / 失败（带 message 与重试）/ 就绪（交给挂载器）。 */
export function DocStatus(props: DocStatusProps): ReactNode {
  const { t, T } = useTranslator()
  if (props.state === 'loading') {
    return <T k="panel.editor.docLoading" as="div" className="doc-editor-status" />
  }
  if (props.state === 'error') {
    return (
      <div className="doc-editor-status doc-editor-status-error" role="alert">
        <T k="panel.editor.docFailed" as="p" params={{ message: props.error }} />
        <Button variant="outline" size="sm" onClick={props.onRetry}>{t('shell.retry')}</Button>
      </div>
    )
  }
  return null
}

/* ── 懒加载列表（与编辑器同样的 loading / 失败 / 重试处理） ───────────── */

function LazyAgentListView(props: Omit<AgentListViewProps, 't'>): ReactNode {
  // chunk 加载与失败重试走共享状态机（票 26 / 簇 G）；重试重跑同一个 loader。
  const chunk = useAbortableLoad(() => loadListChunk())
  const { t, T } = useTranslator()

  if (chunk.status === 'loading') {
    return <T k="list.mount.loading" as="div" className="list-chunk-status" />
  }
  if (chunk.status === 'error') {
    return (
      <div className="list-chunk-status list-chunk-status-error" role="alert">
        <T k="list.mount.failed" as="p" params={{ message: chunk.error }} />
        <Button variant="outline" size="sm" onClick={chunk.retry}>{t('shell.retry')}</Button>
      </div>
    )
  }
  const ListView = chunk.value.AgentListView as (p: AgentListViewProps) => ReactNode
  return <ListView {...props} t={t} />
}

/**
 * 来源层标签（视图文案，照搬原型 model.ts 的 layerLabel）。
 *
 * 票 #102：**收座位、返回译文**（与 #100 / #101 的盲区助手同一形状，`t` 放第一个
 * 参数）。返回值拼进 JSX 子节点，守卫在拼接表达式里就停，看不见这些字面量
 * （简报 §12）——手工清点才数得到。
 *
 * 键复用批次一列表 chunk 的 `list.layer.*`：层标签是**跨视图共用的同一套文案**，
 * 编辑器头与列表行必须说同一个词，所以不另立一组 `panel.editor.layer.*`。
 */
function layerLabel(t: AtelierT<AtelierKey, AtelierDict>, source: ComposedAgentDocument['source']): string {
  switch (source) {
    case 'project-dsh': return t('list.layer.projectDsh')
    case 'project-agents': return t('list.layer.projectAgents')
    case 'user-dsh': return t('list.layer.userDsh')
    case 'user-agents': return t('list.layer.userAgents')
    case 'bundled': return t('list.layer.bundled')
  }
}
