/**
 * 模型关联页的详情壳（票 63 / #217 从 model-links.tsx 拆出）。
 *
 * 纯 props 视图：身份与层事实、别名正文（池 / 链诊断 / fan-in / 影响预览，
 * 票 64）、模型条目的字段编辑（票 66）。链报告缺席时正文按「未读取」渲染。
 */
import {
  Button,
  IconCloseOutlineRegular,
  Tag,
} from '@deepseek-ai/dsh-client-ui-primitives/client'
import { AliasDetailBody } from './alias-detail.tsx'
import { AddModelForm, ModelDetailBody } from './model-detail.tsx'
import { addModelCheckOf } from './model-detail.ts'
import {
  kindNoun,
  relationTagClass,
  sourceTagClass,
  spaceLabel,
} from './model-links.ts'
import { layerRelationLabel, registryLayerLabel } from './registry-model.ts'
import { toneOf } from './tag-tone.ts'

import type { ReactNode } from 'react'
import type { GroupAvailabilityAction, ModelRow, PromptLineageView, RegistryRow, RegistrySpace, RegistryView } from '../../../control/index.ts'
import type { PanelFocus, RegistryDestination, RegistryTranslator } from '../../../dsh/client/chunk-contracts.ts'
import type { AliasChainState, AliasCopyStatus } from './alias-detail.ts'
import type { AddModelDraft, ModelWriteUi } from './model-detail.ts'
import type { LayerCounts } from './model-links.ts'
import type { ModelsPagePatch } from './models-page-state.ts'

export interface ModelDetailPaneProps {
  readonly t: RegistryTranslator
  readonly view: RegistryView
  /** 服务端继承投影（详情提示词、新增校验、重映射候选）；null = 不可用。 */
  readonly lineage: PromptLineageView | null
  readonly space: RegistrySpace
  readonly selectedRow: RegistryRow | null
  readonly counts: LayerCounts
  readonly chain: AliasChainState | undefined
  readonly copied: AliasCopyStatus
  readonly remapTarget: string | null
  readonly addOpen: boolean
  readonly addDraft: AddModelDraft
  readonly deleteConfirm: boolean
  readonly write?: ModelWriteUi | undefined
  readonly writeBusy: boolean
  readonly onState: (patch: ModelsPagePatch) => void
  readonly onCopyName?: (() => void) | undefined
  readonly onRetryChain?: (() => void) | undefined
  readonly onRemapTarget?: ((name: string) => void) | undefined
  readonly onToggleAvailable?: ((row: ModelRow, available: boolean) => void) | undefined
  readonly onToggleGroup?: ((group: string, action: GroupAvailabilityAction) => void) | undefined
  readonly onDeleteModel?: ((row: ModelRow) => void) | undefined
  readonly onAddModel?: ((draft: AddModelDraft) => void) | undefined
  readonly onRequestFocus?: ((focus: PanelFocus, destination?: RegistryDestination) => void) | undefined
  readonly onClose: () => void
}

const IDLE_CHAIN: AliasChainState = { status: 'idle' }

/** 复制按钮的反馈文案（票 #103：收译者座位）。 */
function copyLabel(t: RegistryTranslator, status: AliasCopyStatus): string {
  switch (status) {
    case 'copied':
      return t('registry.copy.copied')
    case 'failed':
      return t('registry.copy.failed')
    case 'idle':
      return t('registry.copy.idle')
  }
}

/**
 * 详情壳：身份与层事实（票 63）；别名正文（池 / 链诊断 / fan-in / 影响预览，
 * 票 64）；模型条目的字段编辑归票 66。链报告缺席时正文按「未读取」渲染。
 */
export function ModelDetailPane(props: ModelDetailPaneProps): ReactNode {
  const row = props.selectedRow
  // 「不可用」是嵌套在外层占位符里的兜底词；嵌套 t() 提取器看不到，先取出来。
  const countsUnavailable = props.t('registry.detail.countsUnavailable')
  const relationClass = row === null ? null : relationTagClass(row.layer.kind)
  return (
    <section className="model-detail" aria-label={props.t('registry.detail.label')}>
      <div className="model-detail-head">
        {props.addOpen
          ? (
            <>
              <Tag tone={toneOf('tag-scope')}>{props.t('registry.add.tag')}</Tag>
              <span className="model-detail-name">{props.t('registry.add.title')}</span>
              <Tag tone={toneOf('tag-dim')}>{spaceLabel(props.t, props.space)}</Tag>
            </>
          )
          : row === null
            ? <span className="model-detail-name dim">{props.t('registry.detail.unselected')}</span>
            : (
              <>
                <Tag tone={toneOf('tag-scope')}>{kindNoun(props.t, row.kind)}</Tag>
                <span className="model-detail-name" title={row.name}>{row.name}</span>
                <Tag tone={toneOf(sourceTagClass(row.source))}>{registryLayerLabel(props.t, row.source)}</Tag>
                {relationClass === null ? null : <Tag tone={toneOf(relationClass)}>{layerRelationLabel(props.t, row.layer)}</Tag>}
                {row.kind === 'alias'
                  ? (
                    <Button
                      size="sm"
                      variant="outline"
                      className="model-detail-copy"
                      data-copy="alias"
                      aria-label={props.t('registry.detail.copyAria', { name: row.name })}
                      onClick={props.onCopyName}
                    >
                      {copyLabel(props.t, props.copied)}
                    </Button>
                  )
                  : null}
              </>
            )}
        <span className="model-detail-fill" />
        <Button
          size="sm"
          variant="ghost"
          className="model-detail-close"
          title={props.t('registry.detail.close')}
          aria-label={props.t('registry.detail.close')}
          icon={<IconCloseOutlineRegular />}
          onClick={props.onClose}
        />
      </div>
      <div className="model-detail-body">
        {props.addOpen
          ? (
            <AddModelForm
              t={props.t}
              spaceName={spaceLabel(props.t, props.space)}
              draft={props.addDraft}
              check={addModelCheckOf(props.t, props.lineage, props.space, props.addDraft)}
              write={props.write}
              writeBusy={props.writeBusy}
              onDraftChange={(patch: Partial<AddModelDraft>) => props.onState({ addDraft: { ...props.addDraft, ...patch } })}
              onSubmit={props.onAddModel === undefined ? undefined : () => props.onAddModel?.(props.addDraft)}
              onCancel={() => props.onState({ addOpen: false })}
            />
          )
          : row === null
            ? (
              <div className="model-detail-empty">
                <div className="model-empty-title">{props.t('registry.detail.unselected')}</div>
                <p className="dim">{props.t('registry.detail.unselectedHint')}</p>
              </div>
            )
            : row.kind === 'alias'
              ? (
                <AliasDetailBody
                  t={props.t}
                  lineage={props.lineage}
                  row={row}
                  space={props.space}
                  healthObservation={props.view.healthObservation}
                  chain={props.chain ?? IDLE_CHAIN}
                  remapTarget={props.remapTarget}
                  onRetryChain={props.onRetryChain}
                  onRemapTarget={props.onRemapTarget}
                  onRequestFocus={props.onRequestFocus}
                />
              )
              : (
                <ModelDetailBody
                  t={props.t}
                  lineage={props.lineage}
                  view={props.view}
                  row={row}
                  space={props.space}
                  spaceName={spaceLabel(props.t, props.space)}
                  write={props.write}
                  writeBusy={props.writeBusy}
                  deleteConfirm={props.deleteConfirm}
                  onToggleAvailable={props.onToggleAvailable === undefined
                    ? undefined
                    : (available: boolean) => props.onToggleAvailable?.(row, available)}
                  onToggleGroup={props.onToggleGroup}
                  onRequestDelete={props.onDeleteModel === undefined
                    ? undefined
                    : () => props.onState({ deleteConfirm: true })}
                  onConfirmDelete={() => {
                    props.onState({ deleteConfirm: false })
                    props.onDeleteModel?.(row)
                  }}
                  onCancelDelete={() => props.onState({ deleteConfirm: false })}
                  onRequestFocus={props.onRequestFocus}
                />
              )}
        {row === null
          ? (
            <div className="model-empty-summary">
              {props.t('registry.detail.counts', {
                models: String(props.counts.mergedModels),
                aliases: String(props.counts.mergedAliases),
                project: props.counts.projectAvailable
                  ? props.counts.projectModels + ' / ' + props.counts.projectAliases
                  : countsUnavailable,
                users: props.counts.userModels + ' / ' + props.counts.userAliases,
              })}
            </div>
          )
          : null}
      </div>
    </section>
  )
}
