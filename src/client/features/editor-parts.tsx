/**
 * 编辑器子件（票 #151 评审收口）：从 `views.tsx` 拆出的工具条 / 计划预览 / 文档状态 /
 * 懒加载列表与来源层标签。四个业务视图仍留在 `views.tsx`。
 *
 * 票 #157：工具条、计划预览与文档状态换成宿主 `ui-primitives` 的 `Button` / `Tag`；
 * 懒加载列表与来源层标签沿用原实现。
 */
import { Button, Tag } from '@deepseek-ai/dsh-client-ui-primitives/client'
import { diagnosticText } from '../../control/client-contract/diagnostic-text.ts'
import { loadListChunk } from '../../dsh/client/chunk-loader.ts'
import { useAbortableLoad } from '../ui-react/abortable-load.ts'
import { useTranslator } from '../ui-react/translator-runtime.tsx'

import type { AtelierDict, AtelierKey, AtelierT } from '../locales/index.ts'
import type { AgentDetailPayload, DocumentEdit, WritePlan } from '../../control/index.ts'
import type { AgentListViewProps } from '../../dsh/client/chunk-contracts.ts'
import type { ReactNode } from 'react'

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

export function LazyAgentListView(props: Omit<AgentListViewProps, 't'>): ReactNode {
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
export function layerLabel(t: AtelierT<AtelierKey, AtelierDict>, source: AgentDetailPayload['source']): string {
  switch (source) {
    case 'project-dsh': return t('list.layer.projectDsh')
    case 'project-agents': return t('list.layer.projectAgents')
    case 'user-dsh': return t('list.layer.userDsh')
    case 'user-agents': return t('list.layer.userAgents')
    case 'bundled': return t('list.layer.bundled')
  }
}
