/**
 * Agent 列表的 UI 状态 / 求值 / 表状态 hook（票 #217 从 list/index.tsx 拆出）。
 *
 * 查询状态（搜索词 / 层筛选 / 排序 / 视图模式）组装成冻结 AgentListQuery，
 * 交给单点求值器 `evaluateAgentQuery`；TanStack 表实例只做状态容器，不二次过滤
 * 或排序。行渲染交给 list-view.tsx 的纯 props 视图。
 */
import { useLayoutEffect, useMemo, useRef, useState } from 'react'
import {
  columnFilteringFeature,
  globalFilteringFeature,
  rowSortingFeature,
  tableFeatures,
  useTable,
} from '@tanstack/react-table'
import type { ColumnDef, ColumnFiltersState, SortingState } from '@tanstack/react-table'
import type { SegmentedControlOption } from '@deepseek-ai/dsh-client-ui-primitives/client'
import { evaluateAgentQuery } from '../../../control/query.ts'
import type { AgentListQuery, AgentRow } from '../../../control/index.ts'
import type { AgentListViewProps, ChunkTranslator } from '../../../dsh/client/chunk-contracts.ts'
import type { ControlSnapshot } from '../../../control/index.ts'
import type { RefObject } from 'react'
import { deriveRows, displayName, layerRank, modelCount } from './rows.ts'

/** 层筛选的 UI 取值：'all' 是「全部层级」哨兵，组装冻结查询时换回 undefined。 */
export type LayerFilter = 'all' | NonNullable<AgentListQuery['layer']>

/** 排序键 = 11 冻结词表（name / layer / issues / models）。 */
export type SortKey = NonNullable<AgentListQuery['sort']>

export type ViewMode = 'content' | 'compact'

/** 列表的 UI 状态（视图模式单独放，它不是查询的一部分）。 */
export interface ListUiState {
  readonly text: string
  readonly layer: LayerFilter
  readonly onlyIssues: boolean
  readonly sort: SortKey
  readonly direction: 'asc' | 'desc'
}

const INITIAL_UI: ListUiState = { text: '', layer: 'all', onlyIssues: false, sort: 'name', direction: 'asc' }

/**
 * v9 函数式 feature API 在模块作用域固定，避免每次渲染重建。
 * 只装三个「状态切片」feature：过滤与排序已由冻结求值器完成，不注册
 * filteredRowModel / sortedRowModel 行模型工厂（管线直通），也不再注册
 * 原型的 sortFns / filterFns 注册表——表引擎的过滤排序函数不会被调用。
 */
const features = tableFeatures({
  rowSortingFeature,
  columnFilteringFeature,
  globalFilteringFeature,
})

/**
 * 逻辑列：只承载四个冻结排序轴的取值，渲染由行组件负责（内容行不是
 * 二维表格）。id 与冻结 AgentListQuery 的 sort 值一一对应，排序状态
 * （SortingState）的 id 因此可以直接落进查询。
 */
const columns: ColumnDef<typeof features, AgentRow>[] = [
  { id: 'name', accessorFn: (row) => displayName(row.agent) },
  { id: 'layer', accessorFn: (row) => layerRank(row.agent.source) },
  { id: 'issues', accessorFn: (row) => row.errors * 10 + row.hints },
  { id: 'models', accessorFn: (row) => modelCount(row.agent) },
]

/** 行模型的纯数据投影：视图不接触 TanStack Row 对象。 */
export interface AgentListRow {
  readonly key: string
  readonly agent: AgentRow['agent']
  readonly errors: number
  readonly hints: number
}

export interface AgentListViewModel {
  readonly t: ChunkTranslator
  readonly snapshot: ControlSnapshot
  readonly selected: string | null
  readonly mode: ViewMode
  readonly ui: ListUiState
  readonly listRef: RefObject<HTMLElement | null>
  readonly rows: readonly AgentListRow[]
  readonly viewOptions: readonly SegmentedControlOption<ViewMode>[]
  onModeChange(mode: ViewMode): void
  onTextChange(text: string): void
  onLayerChange(layer: LayerFilter): void
  onSortChange(sort: SortKey): void
  onToggleDirection(): void
  onToggleOnlyIssues(): void
  onClearFilters(): void
  onSelectAgent(agentName: string): void
}

export function useAgentList(props: AgentListViewProps): AgentListViewModel {
  const { snapshot, selected, onSelect, t } = props
  const [mode, setMode] = useState<ViewMode>('content')
  const [ui, setUi] = useState<ListUiState>(INITIAL_UI)
  const listRef = useRef<HTMLElement>(null)

  const allRows = useMemo(() => deriveRows(snapshot), [snapshot])
  /** UI 状态 → 冻结 AgentListQuery → 唯一求值器（filter 先行、排序稳定）。 */
  const query = useMemo<AgentListQuery>(
    () => ({
      text: ui.text,
      layer: ui.layer === 'all' ? undefined : ui.layer,
      onlyIssues: ui.onlyIssues,
      sort: ui.sort,
      direction: ui.direction,
    }),
    [ui],
  )
  const rows = useMemo<readonly AgentRow[]>(() => evaluateAgentQuery(allRows, query), [allRows, query])

  /** 表状态是 UI 状态的受控投影：由 ui 派生，on*Change 再写回 ui。 */
  const sorting = useMemo<SortingState>(() => [{ id: ui.sort, desc: ui.direction === 'desc' }], [ui.sort, ui.direction])
  const columnFilters = useMemo<ColumnFiltersState>(() => {
    const filters: ColumnFiltersState = []
    if (ui.layer !== 'all') filters.push({ id: 'layer', value: ui.layer })
    if (ui.onlyIssues) filters.push({ id: 'issues', value: 0 })
    return filters
  }, [ui.layer, ui.onlyIssues])

  const table = useTable({
    features,
    columns,
    data: rows,
    state: { sorting, globalFilter: ui.text, columnFilters },
    // 求值走冻结 evaluateAgentQuery，表引擎不做二次过滤/排序（行模型管线直通）。
    manualSorting: true,
    manualFiltering: true,
    enableMultiSort: false,
    enableSortingRemoval: false,
    // 稳定 row id：过滤/排序变化时 DOM 复用不丢（React key 用它）。
    getRowId: (row: AgentRow) => row.agent.agentName,
    onSortingChange: (updater) => {
      const next = typeof updater === 'function' ? updater(sorting) : updater
      const head = next[0]
      if (!head) return
      setUi((q) => ({ ...q, sort: head.id as SortKey, direction: head.desc ? 'desc' : 'asc' }))
    },
    onGlobalFilterChange: (updater) => {
      const next = typeof updater === 'function' ? updater(ui.text) : updater
      setUi((q) => ({ ...q, text: String(next ?? '') }))
    },
    onColumnFiltersChange: (updater) => {
      const next = typeof updater === 'function' ? updater(columnFilters) : updater
      const layer = next.find((filter) => filter.id === 'layer')?.value
      setUi((q) => ({
        ...q,
        layer: (layer as LayerFilter | undefined) ?? 'all',
        onlyIssues: next.some((filter) => filter.id === 'issues'),
      }))
    },
  })

  const tableRows = table.getRowModel().rows

  // 视图/查询变化会让行高和顺序变化；在布局提交后立刻把选中项拉回可视区。
  useLayoutEffect(() => {
    const nodes = listRef.current?.querySelectorAll<HTMLElement>('[data-agent]')
    const el = nodes ? Array.from(nodes).find((node) => node.dataset.agent === selected) : undefined
    el?.scrollIntoView({ block: 'nearest' })
  }, [mode, selected, ui, rows.length])

  /** 「筛选无命中」空态的清空按钮：只清筛选，保留排序方向。 */
  const clearFilters = (): void => setUi((q) => ({ ...q, text: '', layer: 'all', onlyIssues: false }))
  const viewOptions: readonly SegmentedControlOption<ViewMode>[] = [
    { value: 'content', label: t('list.view.content') },
    { value: 'compact', label: t('list.view.compact') },
  ]
  const listRows: readonly AgentListRow[] = tableRows.map((row) => ({
    key: row.id,
    agent: row.original.agent,
    errors: row.original.errors,
    hints: row.original.hints,
  }))

  return {
    t,
    snapshot,
    selected,
    mode,
    ui,
    listRef,
    rows: listRows,
    viewOptions,
    onModeChange: setMode,
    onTextChange: (text: string) => table.setGlobalFilter(text),
    onLayerChange: (layer: LayerFilter) => {
      // 展示词 workspace 对应冻结查询里的 project 层。
      table.getColumn('layer')?.setFilterValue(layer === 'all' ? undefined : layer)
    },
    onSortChange: (sort: SortKey) => {
      // 诊断轴默认降序（问题多的排前面），其余默认升序。
      table.setSorting([{ id: sort, desc: sort === 'issues' }])
    },
    onToggleDirection: () => table.setSorting([{ id: ui.sort, desc: ui.direction === 'asc' }]),
    onToggleOnlyIssues: () => table.getColumn('issues')?.setFilterValue(ui.onlyIssues ? undefined : 0),
    onClearFilters: clearFilters,
    onSelectAgent: (agentName: string) => onSelect(agentName),
  }
}
