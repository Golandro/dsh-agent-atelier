/**
 * 模型关联页（票 63 / #196）：主从双栏的列表与空间/类别切换。
 *
 * 页面分两层：
 * - ModelsPageView 是受控视图（服务端 RegistryView + 页面状态 + 回调），静态可测；
 * - ModelRegistryView 是 chunk 入口，持有查询 UI 状态、经 onRegistryView 发可中止
 *   的投影查询，并消费跨页聚焦目标。
 *
 * 数据纪律：行、查询、计数、可用性与组事实全部来自服务端 RegistryView DTO；
 * 本地只保留选择/焦点/空态推导与展示词，不重算层合并、池、组折叠或查询。
 */
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import type { ChangeEvent, CSSProperties, KeyboardEvent, ReactNode } from 'react'
import {
  Button,
  IconChevronDownOutlineRegular,
  IconChevronUpOutlineRegular,
  IconCloseOutlineRegular,
  Input,
  SegmentedControl,
  Tag,
} from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { SegmentedControlOption } from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { PanelFocus, RegistryDestination, RegistryTranslator, RegistryViewProps } from '../../../dsh/client/chunk-contracts.ts'
import { errorMessage, isAbortError } from '../../../control/client-errors.ts'
import type {
  ControlSnapshot,
  ModelRow,
  RegistryEdit,
  RegistryKind,
  RegistryRow,
  RegistrySpace,
  RegistryView,
  RegistryViewQuery,
} from '../../../control/index.ts'
import { AliasDetailBody } from './alias-detail.tsx'
import { ListPane } from './list-pane.tsx'
import { AddModelForm, ModelDetailBody } from './model-detail.tsx'
import {
  EMPTY_ADD_MODEL_DRAFT,
  addModelCheckOf,
  buildAddModelEdit,
  deleteModelEditOf,
  setAvailableEditOf,
} from './model-detail.ts'
import { ModelRowView } from './model-rows.tsx'
import { PaneSplitter, usePaneLayout } from './pane.tsx'
import { layerRelationLabel, registryLayerLabel } from './registry-model.ts'
import { useRegistryProjection } from './registry-view-read.ts'
import {
  emptyReasonOf,
  kindNoun,
  layerCountsOf,
  registryQueryOf,
  relationTagClass,
  resolveFocusTarget,
  selectionStateOf,
  selectionKey,
  selectionOfRow,
  sourceTagClass,
  spaceLabel,
  spaceTitle,
  stepSelection,
} from './model-links.ts'
import { toneOf } from './tag-tone.ts'

import type {
  LayerCounts,
  RegistrySelection,
} from './model-links.ts'
import type { AliasChainState, AliasCopyStatus } from './alias-detail.ts'
import type { AddModelDraft, ModelWriteUi } from './model-detail.ts'

/** 列表排序轴：与 RegistryViewQuery 的 sort 词表一一对应。 */
export type RegistrySortKey = NonNullable<RegistryViewQuery['sort']>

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
  /** 服务端关系投影回答（行、计数、可用性、组事实与观测状态）。 */
  readonly view: RegistryView
  /** 当前空间/类别已见过的行缓存；过滤隐藏选中行时保住详情。 */
  readonly knownRows?: readonly RegistryRow[] | undefined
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
  readonly onDeleteModel?: ((row: ModelRow) => void) | undefined
  readonly onAddModel?: ((draft: AddModelDraft) => void) | undefined
}

/** 受控视图：所有状态由外部传入，SSR / 组件测试直接按状态渲染。 */
export function ModelsPageView(props: ModelsPageViewProps): ReactNode {
  const { snapshot, state, view } = props
  const kind = view.query.kind
  const space = view.query.space
  const rows = view.rows
  const projectAvailable = view.availability.spaces.project
  // 选择规则只消费服务端投影出的可见行与已见行缓存，不在客户端重算行。
  const page = useMemo(
    () => selectionStateOf(view, props.knownRows ?? [], state.selected),
    [view, props.knownRows, state.selected],
  )
  const { selection, selectedRow } = page
  const selectedKey = selection === null ? null : selectionKey(selection, space)
  // 选中行被筛选掉时，roving tab stop 落在可见首行；否则列表没有可 Tab 进入的行。
  const tabStopKey = selectedKey !== null && rows.some((row) => row.key === selectedKey)
    ? selectedKey
    : (rows[0]?.key ?? null)
  const emptyReason = emptyReasonOf(view, rows)
  const counts = layerCountsOf(view)

  const pageRef = useRef<HTMLElement | null>(null)
  const listRef = useRef<HTMLElement | null>(null)
  const pane = usePaneLayout(pageRef, { measureKey: `${space}:${kind}` })
  /** 键盘步进后要把 DOM 焦点放到新行；鼠标点击已经自带焦点。 */
  const keyboardFocusRef = useRef<string | null>(null)

  useLayoutEffect(() => {
    findRowElement(listRef.current, selectedKey)?.scrollIntoView({ block: 'nearest' })
  }, [selectedKey, space, kind])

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
  const spaceOptions: readonly SegmentedControlOption<RegistrySpace>[] = SPACES.map((option) => {
    const disabled = option === 'project' && !projectAvailable
    return {
      value: option,
      label: spaceLabel(props.t, option),
      title: spaceTitle(props.t, option),
      ...(disabled ? { disabled: true } : {}),
    }
  })
  const kindOptions: readonly SegmentedControlOption<RegistryKind>[] = [
    { value: 'alias', label: kindNoun(props.t, 'alias') },
    { value: 'model', label: kindNoun(props.t, 'model') },
  ]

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
          count={`${view.counts.visible}/${view.counts.total}`}
          headAction={
            <SegmentedControl
              id="registry-space"
              className="seg-control"
              label={props.t('registry.space.group')}
              value={space}
              options={spaceOptions}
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
                  options={kindOptions}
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
               view={view}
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

interface ModelDetailPaneProps {
  readonly t: RegistryTranslator
  readonly snapshot: ControlSnapshot
  readonly view: RegistryView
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
                  snapshot={props.snapshot}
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

interface ModelsStatusProps {
  readonly t: RegistryTranslator
  readonly message: string
  readonly alert?: boolean | undefined
  readonly onRetry?: (() => void) | undefined
}

function ModelsStatus(props: ModelsStatusProps): ReactNode {
  return (
    <section
      className="models-page detail-closed"
      data-registry-view="models"
      aria-label={props.t('registry.page.models')}
    >
      <div
        className={props.alert === true ? 'list-chunk-status list-chunk-status-error' : 'list-chunk-status'}
        role={props.alert === true ? 'alert' : 'status'}
      >
        <p>{props.message}</p>
        {props.onRetry === undefined
          ? null
          : <Button variant="outline" size="sm" onClick={props.onRetry}>{props.t('shell.retry')}</Button>}
      </div>
    </section>
  )
}

/** chunk 入口：UI 状态在这里，数据来自服务端 RegistryView 投影。 */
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

  // 旧的必有 project→merged 回退仍留在页面层；服务端返回请求空间与可用性事实。
  const requestSpace: RegistrySpace = state.space === 'project' && props.snapshot.scope.projectRoot === null
    ? 'merged'
    : state.space
  const trimmedText = state.text.trim()
  const query = useMemo<RegistryViewQuery>(() => registryQueryOf({
    space: requestSpace,
    kind: state.kind,
    text: trimmedText,
    sort: state.sort,
    direction: state.direction,
    onlyIssues: state.onlyIssues,
  }), [requestSpace, state.kind, trimmedText, state.sort, state.direction, state.onlyIssues])
  const handler = props.onRegistryView
  const [retryTick, setRetryTick] = useState(0)
  const {
    queryError,
    matchingView,
    displayView,
    knownRows,
    selectionState,
    loadFocusRows,
  } = useRegistryProjection({
    handler,
    query,
    snapshot: props.snapshot,
    retryTick,
    selected: state.selected,
  })
  const selectedRow = selectionState.selectedRow
  const aliasName = selectedRow?.kind === 'alias' ? selectedRow.name : null
  const chainAgent = selectedRow?.kind === 'alias' ? selectedRow.users[0] : undefined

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
    const writeHandler = props.onRegistryWrite
    if (writeHandler === undefined) return
    setWrite({ status: 'writing', label })
    writeHandler(edits)
      .then((outcome) => {
        setWrite({ status: 'done', outcome })
        if (outcome.changedCount > 0) {
          // 写后回读成功会换新 snapshot（触发重取）；回读失败时主动重取投影。
          if (outcome.snapshot === undefined) setRetryTick((value) => value + 1)
          afterOk?.()
        }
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
    const check = addModelCheckOf(props.t, props.snapshot, matchingView?.query.space ?? requestSpace, draft)
    if (!check.canSubmit || check.target === undefined) return
    const name = draft.name.trim()
    // 写后回读会让新行进入投影；选中先指向它，重取完成后详情自动接上。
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

  // 跨页聚焦：经服务端投影查目标；当前空间没有、merged 有就切 merged。
  // 找不到不消费，等下一份快照 / 投影再试。
  useEffect(() => {
    const focus = props.focus
    if (focus === null || focus === undefined || handler === undefined) return
    if (focus.kind !== 'alias' && focus.kind !== 'model') return
    const controller = new AbortController()
    resolveFocusTarget(focus, state.space, (space, kind) => loadFocusRows(space, kind, focus.name, controller.signal))
      .then((target) => {
        if (controller.signal.aborted || target === null) return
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
      })
      .catch((error: unknown) => {
        if (controller.signal.aborted || isAbortError(error)) return
      })
    return () => { controller.abort() }
  }, [props.focus, props.onFocusConsumed, props.snapshot, handler, state.space, loadFocusRows])

  if (handler === undefined) {
    return <ModelsStatus t={props.t} message={props.t('registry.view.unwired')} />
  }
  if (queryError !== null) {
    return (
      <ModelsStatus
        t={props.t}
        alert
        message={props.t('registry.view.failed', { message: queryError })}
        onRetry={() => setRetryTick((value) => value + 1)}
      />
    )
  }
  if (displayView === null) {
    return <ModelsStatus t={props.t} message={props.t('registry.view.loading')} />
  }
  return (
    <ModelsPageView
      t={props.t}
      snapshot={props.snapshot}
      view={displayView}
      knownRows={knownRows}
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
      onDeleteModel={props.onRegistryWrite === undefined ? undefined : deleteModel}
      onAddModel={props.onRegistryWrite === undefined ? undefined : addModel}
      onRequestFocus={props.onRequestFocus}
    />
  )
}
