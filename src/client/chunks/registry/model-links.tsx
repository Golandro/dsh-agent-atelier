/**
 * 模型关联页（票 63）：主从双栏的列表与空间/类别切换。
 *
 * 页面分两层：
 * - ModelsPageView 是受控视图（快照 + 页面状态 + 两个回调），静态可测；
 * - ModelRegistryView 是 chunk 入口，持有状态、消费跨页聚焦目标，并把选中
 *   交给列表。详情内容归票 64/66，本票的右侧只落「身份与层事实」的详情壳，
 *   解析链、影响预览与写动作由后续票替换。
 *
 * 数据纪律：行只来自 registry-model 的 buildRegistryRows（宿主已解析快照，
 * 不重跑层合并）；搜索/排序只走 evaluateRegistryQuery。切空间时若同名条目
 * 在目标空间仍存在就保留选中，否则跟到第一条，空间为空才清空——规则写在
 * model-links.ts 并由测试固定。
 */
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import type { ChangeEvent, CSSProperties, KeyboardEvent, ReactNode } from 'react'
import type { PanelFocus, RegistryDestination, RegistryTranslator, RegistryViewProps } from '../../../dsh/client/chunk-contracts.ts'
import { errorMessage, isAbortError } from '../../../control/index.ts'
import type { ControlSnapshot, RegistryEdit } from '../../../control/index.ts'
import { AliasDetailBody } from './alias-detail.tsx'
import { ListPane } from './list-pane.tsx'
import { AddModelForm, ModelDetailBody } from './model-detail.tsx'
import {
  EMPTY_ADD_MODEL_DRAFT,
  addModelCheckOf,
  buildAddModelEdit,
  deleteModelEditOf,
  groupTogglePlanOf,
  modelGroupFactsOf,
  setAvailableEditOf,
} from './model-detail.ts'
import { ModelRowView } from './model-rows.tsx'
import { PaneSplitter, usePaneLayout } from './pane.tsx'
import { layerRelationLabel, registryLayerLabel } from './registry-model.ts'
import {
  emptyReasonOf,
  kindNoun,
  layerCountsOf,
  modelsRowsOf,
  relationTagClass,
  resolveFocusTarget,
  selectionKey,
  selectionOfRow,
  sourceTagClass,
  spaceLabel,
  spaceTitle,
  stepSelection,
} from './model-links.ts'

import type {
  LayerCounts,
  RegistrySelection,
} from './model-links.ts'
import type { AliasChainState, AliasCopyStatus } from './alias-detail.ts'
import type { AddModelDraft, ModelGroupAction, ModelWriteUi } from './model-detail.ts'
import type {
  ModelRow,
  RegistryKind,
  RegistryListQuery,
  RegistryRow,
  RegistrySpace,
} from './registry-model.ts'

/** 列表排序轴：与 RegistryListQuery 的 sort 词表一一对应。 */
export type RegistrySortKey = NonNullable<RegistryListQuery['sort']>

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

const SPACES: readonly RegistrySpace[] = ['merged', 'project', 'user']

/** 页面状态；selected 由 onSelect 单独写，其余字段走 onState 补丁。 */
export interface ModelsPageState {
  readonly space: RegistrySpace
  readonly kind: RegistryKind
  readonly text: string
  readonly sort: RegistrySortKey
  readonly direction: 'asc' | 'desc'
  readonly onlyIssues: boolean
  readonly selected: RegistrySelection | null
  readonly detailOpen: boolean
  /** 重映射预览里用户选择的 target；null = 跟当前目标。票 64 只读预览。 */
  readonly remapTarget: string | null
  /** 新增模型条目的表单是否展开（票 66）。 */
  readonly addOpen: boolean
  /** 新增表单草稿；切空间 / 切类别时清空。 */
  readonly addDraft: AddModelDraft
  /** 删除条目的二次确认是否展开（票 66）。 */
  readonly deleteConfirm: boolean
}

export const INITIAL_MODELS_PAGE_STATE: ModelsPageState = {
  space: 'merged',
  kind: 'alias',
  text: '',
  sort: 'name',
  direction: 'asc',
  onlyIssues: false,
  selected: null,
  detailOpen: true,
  remapTarget: null,
  addOpen: false,
  addDraft: EMPTY_ADD_MODEL_DRAFT,
  deleteConfirm: false,
}

export type ModelsPagePatch = Partial<Pick<ModelsPageState, 'space' | 'kind' | 'text' | 'sort' | 'direction' | 'onlyIssues' | 'detailOpen' | 'remapTarget' | 'addOpen' | 'addDraft' | 'deleteConfirm'>>

export interface ModelsPageViewProps {
  /** 译者座位（票 #100）：展示词助手收它、返回译文。 */
  readonly t: RegistryTranslator
  readonly snapshot: ControlSnapshot
  readonly state: ModelsPageState
  onState(patch: ModelsPagePatch): void
  onSelect(selection: RegistrySelection): void
  /** 按需读面（POST /agent-atelier/chain）的当前别名报告；缺省 = 未读取。 */
  readonly chain?: AliasChainState | undefined
  /** 复制名称的反馈，只对当前别名有意义。 */
  readonly copied?: AliasCopyStatus | undefined
  readonly onCopyName?: (() => void) | undefined
  readonly onRetryChain?: (() => void) | undefined
  readonly onRequestFocus?: ((focus: PanelFocus, destination?: RegistryDestination) => void) | undefined
  /** 写结果反馈（票 62 的词表）；缺省 = 没有写入进行。 */
  readonly write?: ModelWriteUi | undefined
  /** 写通道在途：禁用开关 / 删除 / 新增提交。 */
  readonly writeBusy?: boolean | undefined
  readonly onToggleAvailable?: ((row: ModelRow, available: boolean) => void) | undefined
  /** 整组开关。 */
  readonly onToggleGroup?: ((row: ModelRow, action: ModelGroupAction) => void) | undefined
  readonly onDeleteModel?: ((row: ModelRow) => void) | undefined
  readonly onAddModel?: ((draft: AddModelDraft) => void) | undefined
}

/** 受控视图：所有状态由外部传入，SSR / 组件测试直接按状态渲染。 */
export function ModelsPageView(props: ModelsPageViewProps): ReactNode {
  const { snapshot, state } = props
  const projectAvailable = snapshot.scope.projectRoot !== null
  // 页面与 chunk 入口共用 modelsRowsOf：工作区不可用时已回退合并，选中已落地。
  const page = useMemo(() => modelsRowsOf(snapshot, state), [snapshot, state])
  const { space, allRows, rows, selection, selectedRow } = page
  const selectedKey = selection === null ? null : selectionKey(selection, space)
  // 选中行被筛选掉时，roving tab stop 落在可见首行；否则列表没有可 Tab 进入的行。
  const tabStopKey = selectedKey !== null && rows.some((row) => row.key === selectedKey)
    ? selectedKey
    : (rows[0]?.key ?? null)
  const emptyReason = emptyReasonOf(snapshot, space, state.kind, allRows, rows)
  const counts = layerCountsOf(snapshot)

  const pageRef = useRef<HTMLElement | null>(null)
  const listRef = useRef<HTMLElement | null>(null)
  const pane = usePaneLayout(pageRef, { measureKey: `${space}:${state.kind}` })
  /** 键盘步进后要把 DOM 焦点放到新行；鼠标点击已经自带焦点。 */
  const keyboardFocusRef = useRef<string | null>(null)

  useLayoutEffect(() => {
    findRowElement(listRef.current, selectedKey)?.scrollIntoView({ block: 'nearest' })
  }, [selectedKey, space, state.kind])

  useLayoutEffect(() => {
    const key = keyboardFocusRef.current
    if (key === null) return
    keyboardFocusRef.current = null
    findRowElement(listRef.current, key)?.focus()
  }, [selectedKey])

  const moveSelection = (delta: 1 | -1): void => {
    const next = stepSelection(rows, selectedKey, delta)
    if (next === null) return
    const nextKey = selectionKey(next, space)
    if (nextKey !== selectedKey) keyboardFocusRef.current = nextKey
    props.onSelect(next)
  }

  const handleBodyKeyDown = (event: KeyboardEvent<HTMLDivElement>): void => {
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault()
      moveSelection(event.key === 'ArrowDown' ? 1 : -1)
    } else if (event.key === 'Enter') {
      // Enter 打开焦点所在行；行内按钮的默认激活被 preventDefault 收走，这里只发
      // 一次选中 + 打开，避免「焦点在 A、打开 B」或双重 onSelect。
      const key = focusedRowKey(event.target) ?? selectedKey
      if (key === null) return
      event.preventDefault()
      if (key !== selectedKey) {
        const row = rows.find((entry) => entry.key === key)
        if (row !== undefined) props.onSelect(selectionOfRow(row))
      }
      props.onState({ detailOpen: true })
    }
  }

  const closeDetail = (): void => props.onState({ detailOpen: false })

  return (
    <section
      ref={pageRef}
      className={`models-page${state.detailOpen ? '' : ' detail-closed'}`}
      data-registry-view="models"
      aria-label={props.t('registry.page.models')}
    >
      <div
        className="models-body"
        style={{ '--models-list-w': `${Math.round(pane.listWidth)}px` } as CSSProperties}
      >
        <ListPane
          listRef={listRef}
          className="models-list"
          title={props.t('registry.page.models')}
          count={`${rows.length}/${allRows.length}`}
          headAction={
            <div className="seg-switch" role="group" aria-label={props.t('registry.space.group')}>
              {SPACES.map((option) => {
                const disabled = option === 'project' && !projectAvailable
                return (
                  <button
                    key={option}
                    type="button"
                    className={space === option ? 'active' : ''}
                    aria-pressed={space === option}
                    disabled={disabled}
                    title={spaceTitle(props.t, option)}
                    {...(disabled ? { 'aria-describedby': 'models-space-note' } : {})}
                    onClick={() => props.onState({ space: option })}
                  >
                    {spaceLabel(props.t, option)}
                  </button>
                )
              })}
            </div>
          }
          tools={
            <>
              <input
                className="input list-search"
                type="search"
                value={state.text}
                placeholder={state.kind === 'alias' ? props.t('registry.search.placeholder.alias') : props.t('registry.search.placeholder.model')}
                aria-label={state.kind === 'alias' ? props.t('registry.search.label.alias') : props.t('registry.search.label.model')}
                onChange={(event: ChangeEvent<HTMLInputElement>) => props.onState({ text: event.target.value })}
              />
              <div className="list-filter-row">
                <div className="seg-switch" role="group" aria-label={props.t('registry.kind.group')}>
                  <button
                    type="button"
                    className={state.kind === 'alias' ? 'active' : ''}
                    aria-pressed={state.kind === 'alias'}
                    onClick={() => props.onState({ kind: 'alias' })}
                  >
                    {kindNoun(props.t, 'alias')}
                  </button>
                  <button
                    type="button"
                    className={state.kind === 'model' ? 'active' : ''}
                    aria-pressed={state.kind === 'model'}
                    onClick={() => props.onState({ kind: 'model' })}
                  >
                    {kindNoun(props.t, 'model')}
                  </button>
                </div>
                <select
                  className="select list-filter"
                  value={state.sort}
                  aria-label={props.t('registry.sort.label')}
                  onChange={(event: ChangeEvent<HTMLSelectElement>) => props.onState({ sort: event.target.value as RegistrySortKey })}
                >
                  {SORT_KEYS.map((key) => <option key={key} value={key}>{props.t('registry.sort.option', { field: sortLabel(props.t, key) })}</option>)}
                </select>
                <button
                  type="button"
                  className="btn-icon list-sort-dir"
                  title={state.direction === 'asc' ? props.t('registry.sort.ascTitle') : props.t('registry.sort.descTitle')}
                  aria-label={state.direction === 'asc' ? props.t('registry.sort.asc') : props.t('registry.sort.desc')}
                  onClick={() => props.onState({ direction: state.direction === 'asc' ? 'desc' : 'asc' })}
                >
                  {state.direction === 'asc' ? '↑' : '↓'}
                </button>
                <button
                  type="button"
                  className={state.onlyIssues ? 'btn btn-sm btn-primary' : 'btn btn-sm'}
                  aria-pressed={state.onlyIssues}
                  onClick={() => props.onState({ onlyIssues: !state.onlyIssues })}
                >
                  {props.t('registry.filter.issues.only')}
                </button>
                {state.kind === 'model' && props.onAddModel !== undefined
                  ? (
                    <button
                      type="button"
                      className={state.addOpen ? 'btn btn-sm btn-primary' : 'btn btn-sm'}
                      data-add-model="1"
                      aria-expanded={state.addOpen}
                      disabled={props.writeBusy === true}
                      onClick={() => props.onState({ addOpen: !state.addOpen })}
                    >
                      {state.addOpen ? props.t('registry.add.cancel') : props.t('registry.add.title')}
                    </button>
                  )
                  : null}
              </div>
              {!projectAvailable
                ? (
                  <div className="registry-space-note" id="models-space-note">
                    {props.t('registry.space.userOnlyNote')}
                    {space === 'merged' && state.space === 'project' ? props.t('registry.space.mergedFallback') : null}
                  </div>
                )
                : null}
            </>
          }
          onBodyKeyDown={handleBodyKeyDown}
        >
          <>
            {emptyReason === null
              ? null
              : (
                <EmptyState
                  t={props.t}
                  reason={emptyReason}
                  kind={state.kind}
                  onClear={() => props.onState({ text: '', onlyIssues: false })}
                />
              )}
            {rows.length === 0
              ? null
              : (
                <div className="model-rows" role="listbox" aria-label={props.t('registry.list.label', { kind: kindNoun(props.t, state.kind) })}>
                  {rows.map((row) => (
                    <ModelRowView
                      key={row.key}
                      t={props.t}
                      row={row}
                      selected={row.key === selectedKey}
                      tabStop={row.key === tabStopKey}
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
              value={pane.listWidth}
              min={pane.minList}
              max={pane.maxListWidth}
              onResize={pane.setListWidth}
              onReset={pane.resetListWidth}
            />
          )
          : null}
        {state.detailOpen
          ? (
            <ModelDetailPane
              t={props.t}
              snapshot={snapshot}
              space={space}
              selectedRow={selectedRow}
              counts={counts}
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
              onClose={closeDetail}
            />
          )
          : null}
      </div>
    </section>
  )
}

interface EmptyStateProps {
  readonly t: RegistryTranslator
  readonly reason: NonNullable<ReturnType<typeof emptyReasonOf>>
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
        ? <button type="button" className="btn btn-sm" onClick={props.onClear}>{props.t('registry.empty.clear')}</button>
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

interface ModelDetailPaneProps {
  readonly t: RegistryTranslator
  readonly snapshot: ControlSnapshot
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
  readonly onToggleGroup?: ((row: ModelRow, action: ModelGroupAction) => void) | undefined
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
function ModelDetailPane(props: ModelDetailPaneProps): ReactNode {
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
              <span className="tag tag-scope">{props.t('registry.add.tag')}</span>
              <span className="model-detail-name">{props.t('registry.add.title')}</span>
              <span className="tag tag-dim">{spaceLabel(props.t, props.space)}</span>
            </>
          )
          : row === null
            ? <span className="model-detail-name dim">{props.t('registry.detail.unselected')}</span>
            : (
              <>
                <span className="tag tag-scope">{kindNoun(props.t, row.kind)}</span>
                <span className="model-detail-name" title={row.name}>{row.name}</span>
                <span className={'tag ' + sourceTagClass(row.source)}>{registryLayerLabel(props.t, row.source)}</span>
                {relationClass === null ? null : <span className={'tag ' + relationClass}>{layerRelationLabel(props.t, row.layer)}</span>}
                {row.kind === 'alias'
                  ? (
                    <button
                      type="button"
                      className="btn btn-sm model-detail-copy"
                      data-copy="alias"
                      aria-label={props.t('registry.detail.copyAria', { name: row.name })}
                      onClick={props.onCopyName}
                    >
                      {copyLabel(props.t, props.copied)}
                    </button>
                  )
                  : null}
              </>
            )}
        <span className="model-detail-fill" />
        <button
          type="button"
          className="btn-icon model-detail-close"
          title={props.t('registry.detail.close')}
          aria-label={props.t('registry.detail.close')}
          onClick={props.onClose}
        >
          {'×'}
        </button>
      </div>
      <div className="model-detail-body">
        {props.addOpen
          ? (
            <AddModelForm
              t={props.t}
              spaceName={spaceLabel(props.t, props.space)}
              draft={props.addDraft}
              check={addModelCheckOf(props.t, props.snapshot, props.space, props.addDraft)}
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
                  snapshot={props.snapshot}
                  row={row}
                  space={props.space}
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
                  snapshot={props.snapshot}
                  row={row}
                  space={props.space}
                  spaceName={spaceLabel(props.t, props.space)}
                  write={props.write}
                  writeBusy={props.writeBusy}
                  deleteConfirm={props.deleteConfirm}
                  onToggleAvailable={props.onToggleAvailable === undefined
                    ? undefined
                    : (available: boolean) => props.onToggleAvailable?.(row, available)}
                  onToggleGroup={props.onToggleGroup === undefined
                    ? undefined
                    : (action: ModelGroupAction) => props.onToggleGroup?.(row, action)}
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

/** 键盘步进后找行：不用 CSS.escape，属性值只含 kind/space/name，直接按 dataset 比对。 */
function findRowElement(root: HTMLElement | null, key: string | null): HTMLElement | undefined {
  if (root === null || key === null) return undefined
  return Array.from(root.querySelectorAll<HTMLElement>('[data-model-row]'))
    .find((element) => element.dataset.modelRow === key)
}

/** 事件源所在的行 key（Enter 打开焦点行）。 */
function focusedRowKey(target: EventTarget | null): string | null {
  if (!(target instanceof HTMLElement)) return null
  return target.closest<HTMLElement>('[data-model-row]')?.dataset.modelRow ?? null
}

/** chunk 入口：状态在这里，视图在 ModelsPageView。 */
export function ModelRegistryView(props: RegistryViewProps): ReactNode {
  const [state, setState] = useState<ModelsPageState>(INITIAL_MODELS_PAGE_STATE)
  const [write, setWrite] = useState<ModelWriteUi>({ status: 'idle' })
  const applyState = (patch: ModelsPagePatch): void => {
    // 切空间 / 切类别会换写入层与表单语义：关闭新增与删除确认，草稿清空。
    if (patch.space !== undefined || patch.kind !== undefined) {
      setWrite({ status: 'idle' })
      setState((previous) => ({
        ...previous,
        ...patch,
        addOpen: false,
        addDraft: EMPTY_ADD_MODEL_DRAFT,
        deleteConfirm: false,
      }))
      return
    }
    setState((previous) => ({ ...previous, ...patch }))
  }
  const select = (selection: RegistrySelection): void => {
    setWrite({ status: 'idle' })
    setState((previous) => ({
      ...previous,
      selected: selection,
      detailOpen: true,
      remapTarget: null,
      addOpen: false,
      deleteConfirm: false,
    }))
  }

  const page = useMemo(() => modelsRowsOf(props.snapshot, state), [props.snapshot, state])
  const aliasName = page.selectedRow?.kind === 'alias' ? page.selectedRow.name : null
  const chainAgent = page.selectedRow?.kind === 'alias' ? page.selectedRow.users[0] : undefined

  // 按需读面：别名详情按「第一个使用方」读一次解析报告；切选中 / 回读会中止
  // 上一请求。切换瞬间仍拿到旧报告时，视图按 chainForAlias 当未读取处理。
  const [chain, setChain] = useState<AliasChainState>({ status: 'idle' })
  const [chainAttempt, setChainAttempt] = useState(0)
  const chainHandler = props.onChainReport
  useEffect(() => {
    if (chainHandler === undefined || aliasName === null || chainAgent === undefined) {
      setChain({ status: 'idle' })
      return
    }
    const controller = new AbortController()
    setChain({ status: 'loading', alias: aliasName, agent: chainAgent })
    chainHandler(chainAgent, controller.signal)
      .then((result) => {
        if (controller.signal.aborted) return
        setChain({
          status: 'ready',
          alias: aliasName,
          agent: chainAgent,
          report: result.report,
          exhausted: result.exhausted,
        })
      })
      .catch((error: unknown) => {
        if (controller.signal.aborted || isAbortError(error)) return
        setChain({ status: 'error', alias: aliasName, agent: chainAgent, message: errorMessage(error) })
      })
    return () => controller.abort()
  }, [chainHandler, aliasName, chainAgent, chainAttempt, props.snapshot])

  // 复制名称：浏览器剪贴板缺失时给失败反馈，不静默。
  const [copy, setCopy] = useState<{ readonly name: string; readonly status: AliasCopyStatus } | null>(null)
  const copyName = (): void => {
    if (aliasName === null) return
    const clipboard = globalThis.navigator?.clipboard
    if (clipboard === undefined) {
      setCopy({ name: aliasName, status: 'failed' })
      return
    }
    void clipboard.writeText(aliasName)
      .then(() => setCopy({ name: aliasName, status: 'copied' }))
      .catch(() => setCopy({ name: aliasName, status: 'failed' }))
  }
  const copied: AliasCopyStatus =
    copy !== null && aliasName !== null && copy.name === aliasName ? copy.status : 'idle'

  // 写动作统一走页面的单一写通道（票 62）：这里是唯一的 in-flight 状态来源，
  // 写失败是结果行而不是异常；只有 abort 会 reject。
  const runWrite = (edits: readonly RegistryEdit[], label: string, afterOk?: () => void): void => {
    const handler = props.onRegistryWrite
    if (handler === undefined) return
    setWrite({ status: 'writing', label })
    handler(edits)
      .then((outcome) => {
        setWrite({ status: 'done', outcome })
        if (outcome.changedCount > 0) afterOk?.()
      })
      .catch((error: unknown) => {
        if (isAbortError(error)) {
          setWrite({ status: 'idle' })
          return
        }
        setWrite({ status: 'error', message: errorMessage(error) })
      })
  }

  const toggleAvailable = (row: ModelRow, available: boolean): void => {
    runWrite([setAvailableEditOf(row, available)], props.t('registry.write.label.update', { name: row.name }))
  }

  const deleteModel = (row: ModelRow): void => {
    runWrite([deleteModelEditOf(row)], props.t('registry.write.label.delete', { name: row.name }), () => {
      setState((previous) => ({ ...previous, deleteConfirm: false, selected: null }))
    })
  }

  const addModel = (draft: AddModelDraft): void => {
    const check = addModelCheckOf(props.t, props.snapshot, page.space, draft)
    if (!check.canSubmit || check.target === undefined) return
    const name = draft.name.trim()
    // 写后回读会让新行进入快照；选中先指向它，回读完成后详情自动接上。
    setState((previous) => ({ ...previous, selected: { kind: 'model', name } }))
    runWrite([buildAddModelEdit(check.target, draft)], props.t('registry.write.label.add', { name }), () => {
      setState((previous) => ({
        ...previous,
        addOpen: false,
        addDraft: EMPTY_ADD_MODEL_DRAFT,
        deleteConfirm: false,
        selected: { kind: 'model', name },
      }))
    })
  }

  // 计划由 model-detail 的纯函数求值：视图用它渲染按钮与拦截原因，这里用它
  // 决定写什么。被拦下的计划没有编辑，直接报原因，不发请求。
  const toggleGroup = (row: ModelRow, action: ModelGroupAction): void => {
    const group = modelGroupFactsOf(props.snapshot, page.space, row)
    const plan = groupTogglePlanOf(props.t, group, action)
    if (plan.blocked !== undefined) {
      setWrite({ status: 'error', message: plan.blocked })
      return
    }
    runWrite(plan.edits, action === 'open'
      ? props.t('registry.write.label.groupOpen', { name: group.name, count: String(plan.edits.length) })
      : props.t('registry.write.label.groupClose', { name: group.name, count: String(plan.edits.length) }))
  }

  // 跨页聚焦：目标在当前空间找不到时切合并空间（票 60 的裁决），找到才消费；
  // 目标还没进快照就不消费，等下一份快照再试。
  useEffect(() => {
    const focus = props.focus
    if (focus === null || focus === undefined) return
    const target = resolveFocusTarget(focus, props.snapshot, state.space)
    if (target === null) return
    setWrite({ status: 'idle' })
    setState((previous) => ({
      ...previous,
      space: target.space,
      kind: target.kind,
      text: '',
      onlyIssues: false,
      selected: { kind: target.kind, name: target.name },
      detailOpen: true,
      remapTarget: null,
      addOpen: false,
      addDraft: EMPTY_ADD_MODEL_DRAFT,
      deleteConfirm: false,
    }))
    props.onFocusConsumed?.()
  }, [props.focus, props.snapshot, state.space, props.onFocusConsumed])

  return (
    <ModelsPageView
      t={props.t}
      snapshot={props.snapshot}
      state={state}
      onState={applyState}
      onSelect={select}
      chain={chain}
      copied={copied}
      onCopyName={copyName}
      onRetryChain={() => setChainAttempt((attempt) => attempt + 1)}
      write={write}
      writeBusy={props.registryWriteBusy === true || write.status === 'writing'}
      onToggleAvailable={props.onRegistryWrite === undefined ? undefined : toggleAvailable}
      onToggleGroup={props.onRegistryWrite === undefined ? undefined : toggleGroup}
      onDeleteModel={props.onRegistryWrite === undefined ? undefined : deleteModel}
      onAddModel={props.onRegistryWrite === undefined ? undefined : addModel}
      onRequestFocus={props.onRequestFocus}
    />
  )
}
