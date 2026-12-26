/**
 * 模型关联受控视图的选中 / 键盘 / 分栏 hook（票 #217 从 model-links.tsx 拆出）。
 *
 * 只处理视图交互：选中规则消费服务端投影与已见行缓存，roving tab stop 与
 * 键盘步进/焦点跟随收在这里；不读 client、不重算行或查询。
 */
import { useLayoutEffect, useMemo, useRef } from 'react'
import { usePaneLayout } from './pane.tsx'
import {
  emptyReasonOf,
  kindNoun,
  layerCountsOf,
  selectionKey,
  selectionOfRow,
  selectionStateOf,
  spaceLabel,
  spaceTitle,
  stepSelection,
} from './model-links.ts'

import type { KeyboardEvent, RefObject } from 'react'
import type { SegmentedControlOption } from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { RegistryKind, RegistryRow, RegistrySpace } from '../../../control/index.ts'
import type { ModelsPageViewProps } from './models-page-state.ts'
import type { LayerCounts, RegistryEmptyReason } from './model-links.ts'
import type { PaneLayout } from './pane.tsx'

const SPACES: readonly RegistrySpace[] = ['merged', 'project', 'user']

export interface ModelsPageViewModel {
  readonly kind: RegistryKind
  readonly space: RegistrySpace
  readonly rows: readonly RegistryRow[]
  readonly projectAvailable: boolean
  readonly selectedRow: RegistryRow | null
  readonly selectedKey: string | null
  readonly tabStopKey: string | null
  readonly emptyReason: RegistryEmptyReason | null
  readonly counts: LayerCounts
  readonly pageRef: RefObject<HTMLElement | null>
  readonly listRef: RefObject<HTMLElement | null>
  readonly pane: PaneLayout
  readonly spaceOptions: readonly SegmentedControlOption<RegistrySpace>[]
  readonly kindOptions: readonly SegmentedControlOption<RegistryKind>[]
  readonly onBodyKeyDown: (event: KeyboardEvent<HTMLDivElement>) => void
  readonly onClearFilters: () => void
  readonly onCloseDetail: () => void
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

export function useModelsPage(props: ModelsPageViewProps): ModelsPageViewModel {
  const { state, view } = props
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

  return {
    kind,
    space,
    rows,
    projectAvailable,
    selectedRow,
    selectedKey,
    tabStopKey,
    emptyReason,
    counts,
    pageRef,
    listRef,
    pane,
    spaceOptions,
    kindOptions,
    onBodyKeyDown: handleBodyKeyDown,
    onClearFilters: () => props.onState({ text: '', onlyIssues: false }),
    onCloseDetail: () => props.onState({ detailOpen: false }),
  }
}
