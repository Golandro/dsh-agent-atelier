/**
 * 模型关联页的受控纯视图（票 #63 / #196 / #217 从 model-links.tsx 拆出）。
 *
 * 布局与列表 / 详情壳只收纯 props；选中、键盘、分栏等交互状态在
 * use-models-page.ts，页面状态与写/读管线在 use-model-registry-view.ts。
 */
import {
  Button,
  IconChevronDownOutlineRegular,
  IconChevronUpOutlineRegular,
  Input,
  SegmentedControl,
} from '@deepseek-ai/dsh-client-ui-primitives/client'
import { ListPane } from './list-pane.tsx'
import { ModelDetailPane } from './model-detail-pane.tsx'
import { ModelRowView } from './model-rows.tsx'
import { PaneSplitter } from './pane.tsx'
import { kindNoun, selectionOfRow } from './model-links.ts'
import type { RegistryEmptyReason } from './model-links.ts'
import { useModelsPage } from './use-models-page.ts'

import type { ChangeEvent, CSSProperties, ReactNode } from 'react'
import type { RegistryKind } from '../../../control/index.ts'
import type { RegistryTranslator } from '../../../dsh/client/chunk-contracts.ts'
import type { ModelsPageViewProps, RegistrySortKey } from './models-page-state.ts'
import type { ModelsPageViewModel } from './use-models-page.ts'

const SORT_KEYS: readonly RegistrySortKey[] = ['name', 'refs', 'layer']

/**
 * 排序轴的展示词（票 #103）。
 *
 * 原来是一张 `Record<RegistrySortKey, string>` 常量表，文案直接躺在表里，换语言
 * 改不动。这里改成 switch + 字面量键：**闭集也走 switch**，因为提取器要求键是
 * 字面量（`t(TABLE[k])` 是动态键，#102 已经踩过）。
 */
function sortLabel(t: RegistryTranslator, key: RegistrySortKey): string {
  switch (key) {
    case 'name':
      return t('registry.sort.field.name')
    case 'refs':
      return t('registry.sort.field.refs')
    case 'layer':
      return t('registry.sort.field.layer')
  }
}

export interface ModelsPageViewLayoutProps extends ModelsPageViewProps, ModelsPageViewModel {}

/** 受控视图：所有状态由外部传入，SSR / 组件测试直接按状态渲染。 */
export function ModelsPageView(props: ModelsPageViewProps): ReactNode {
  const model = useModelsPage(props)
  return <ModelsPageViewLayout {...props} {...model} />
}

/** 纯视图布局：列表 + 可选详情壳；只读 props 与回调。 */
export function ModelsPageViewLayout(props: ModelsPageViewLayoutProps): ReactNode {
  const { state, view } = props
  const kind = props.kind
  return (
    <section
      ref={props.pageRef}
      className={`models-page${state.detailOpen ? '' : ' detail-closed'}`}
      data-registry-view="models"
      aria-label={props.t('registry.page.models')}
    >
      <div
        className="models-body"
        style={{ '--models-list-w': `${Math.round(props.pane.listWidth)}px` } as CSSProperties}
      >
        <ListPane
          listRef={props.listRef}
          className="models-list"
          title={props.t('registry.page.models')}
          count={`${view.counts.visible}/${view.counts.total}`}
          headAction={
            <SegmentedControl
              id="registry-space"
              className="seg-control"
              label={props.t('registry.space.group')}
              value={props.space}
              options={props.spaceOptions}
              onChange={(next) => props.onState({ space: next })}
            />
          }
          tools={
            <>
              <Input
                className="list-search"
                type="search"
                value={state.text}
                placeholder={kind === 'alias' ? props.t('registry.search.placeholder.alias') : props.t('registry.search.placeholder.model')}
                aria-label={kind === 'alias' ? props.t('registry.search.label.alias') : props.t('registry.search.label.model')}
                onChange={(event: ChangeEvent<HTMLInputElement>) => props.onState({ text: event.target.value })}
              />
              <div className="list-filter-row">
                <SegmentedControl
                  id="registry-kind"
                  className="seg-control"
                  label={props.t('registry.kind.group')}
                  value={kind}
                  options={props.kindOptions}
                  onChange={(next) => props.onState({ kind: next })}
                />
                <select
                  className="select list-filter"
                  value={state.sort}
                  aria-label={props.t('registry.sort.label')}
                  onChange={(event: ChangeEvent<HTMLSelectElement>) => props.onState({ sort: event.target.value as RegistrySortKey })}
                >
                  {SORT_KEYS.map((key) => <option key={key} value={key}>{props.t('registry.sort.option', { field: sortLabel(props.t, key) })}</option>)}
                </select>
                <Button
                  size="sm"
                  variant="outline"
                  className="list-sort-dir"
                  title={state.direction === 'asc' ? props.t('registry.sort.ascTitle') : props.t('registry.sort.descTitle')}
                  aria-label={state.direction === 'asc' ? props.t('registry.sort.asc') : props.t('registry.sort.desc')}
                  icon={state.direction === 'asc'
                    ? <IconChevronUpOutlineRegular />
                    : <IconChevronDownOutlineRegular />}
                  onClick={() => props.onState({ direction: state.direction === 'asc' ? 'desc' : 'asc' })}
                />
                <Button
                  size="sm"
                  variant={state.onlyIssues ? 'primary' : 'outline'}
                  aria-pressed={state.onlyIssues}
                  onClick={() => props.onState({ onlyIssues: !state.onlyIssues })}
                >
                  {props.t('registry.filter.issues.only')}
                </Button>
                {kind === 'model' && props.onAddModel !== undefined
                  ? (
                    <Button
                      size="sm"
                      variant={state.addOpen ? 'primary' : 'outline'}
                      data-add-model="1"
                      aria-expanded={state.addOpen}
                      disabled={props.writeBusy === true}
                      onClick={() => props.onState({ addOpen: !state.addOpen })}
                    >
                      {state.addOpen ? props.t('registry.add.cancel') : props.t('registry.add.title')}
                    </Button>
                  )
                  : null}
              </div>
              {!props.projectAvailable
                ? (
                  <div className="registry-space-note" id="models-space-note">
                    {props.t('registry.space.userOnlyNote')}
                    {props.space === 'merged' && state.space === 'project' ? props.t('registry.space.mergedFallback') : null}
                  </div>
                )
                : null}
            </>
          }
          onBodyKeyDown={props.onBodyKeyDown}
        >
          <>
            {props.emptyReason === null
              ? null
              : (
                <EmptyState
                  t={props.t}
                  reason={props.emptyReason}
                  kind={state.kind}
                  onClear={props.onClearFilters}
                />
              )}
            {props.rows.length === 0
              ? null
              : (
                <div className="model-rows" role="listbox" aria-label={props.t('registry.list.label', { kind: kindNoun(props.t, state.kind) })}>
                  {props.rows.map((row) => (
                    <ModelRowView
                      key={row.key}
                      t={props.t}
                      row={row}
                      selected={row.key === props.selectedKey}
                      tabStop={row.key === props.tabStopKey}
                      onSelect={() => props.onSelect(selectionOfRow(row))}
                    />
                  ))}
                </div>
              )}
          </>
        </ListPane>
        {state.detailOpen
          ? (
            <PaneSplitter
              label={props.t('registry.pane.splitter', { listMin: '20', contentMin: '40' })}
              value={props.pane.listWidth}
              min={props.pane.minList}
              max={props.pane.maxListWidth}
              onResize={props.pane.setListWidth}
              onReset={props.pane.resetListWidth}
            />
          )
          : null}
        {state.detailOpen
          ? (
              <ModelDetailPane
               t={props.t}
               view={view}
               lineage={props.lineage ?? null}
               space={props.space}
               selectedRow={props.selectedRow}
               counts={props.counts}
               chain={props.chain}
               copied={props.copied ?? 'idle'}
               remapTarget={state.remapTarget}
               addOpen={state.addOpen}
               addDraft={state.addDraft}
               deleteConfirm={state.deleteConfirm}
               write={props.write}
               writeBusy={props.writeBusy === true}
               onState={props.onState}
               onCopyName={props.onCopyName}
               onRetryChain={props.onRetryChain}
               onRemapTarget={(name: string) => props.onState({ remapTarget: name })}
               onToggleAvailable={props.onToggleAvailable}
               onToggleGroup={props.onToggleGroup}
               onDeleteModel={props.onDeleteModel}
               onAddModel={props.onAddModel}
               onRequestFocus={props.onRequestFocus}
               onClose={props.onCloseDetail}
             />
          )
          : null}
      </div>
    </section>
  )
}

interface EmptyStateProps {
  readonly t: RegistryTranslator
  readonly reason: RegistryEmptyReason
  readonly kind: RegistryKind
  readonly onClear: () => void
}

/** 列表空态：筛选无命中 / 工作区不可用 / 层缺失 / 该层为空 / 全局没有条目。 */
function EmptyState(props: EmptyStateProps): ReactNode {
  const copy = emptyCopy(props.t, props.reason, kindNoun(props.t, props.kind))
  return (
    <div className="list-empty">
      <div className="model-empty-title">{copy.title}</div>
      <div className="dim">{copy.body}</div>
      {props.reason === 'filtered'
        ? <Button size="sm" variant="outline" className="list-empty-action" onClick={props.onClear}>{props.t('registry.empty.clear')}</Button>
        : null}
    </div>
  )
}

/**
 * 空态文案（票 #103）：reason 是闭集，`noun` 是已经翻好的类别词。
 *
 * 标题与正文分成两个键，而不是拼一句话：中文「没有匹配的别名」在英文里是
 * 「No matching alias」，语序与空格位置都不同，只有整句成键两种语言才都自然。
 */
function emptyCopy(
  t: RegistryTranslator,
  reason: EmptyStateProps['reason'],
  noun: string,
): { readonly title: string; readonly body: string } {
  switch (reason) {
    case 'filtered':
      return { title: t('registry.empty.filtered.title', { kind: noun }), body: t('registry.empty.filtered.body') }
    case 'space-unavailable':
      return { title: t('registry.empty.spaceUnavailable.title'), body: t('registry.empty.spaceUnavailable.body') }
    case 'layer-missing':
      return { title: t('registry.empty.layerMissing.title'), body: t('registry.empty.layerMissing.body') }
    case 'layer-empty':
      return { title: t('registry.empty.layerEmpty.title', { kind: noun }), body: t('registry.empty.layerEmpty.body') }
    case 'registry-empty':
      return { title: t('registry.empty.registryEmpty.title', { kind: noun }), body: t('registry.empty.registryEmpty.body') }
  }
}
