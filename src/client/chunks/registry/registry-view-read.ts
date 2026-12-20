/**
 * #196 模型关联 chunk 的投影读取与已见行缓存（chunk 私有）。
 *
 * 把「发可中止请求 / 丢弃迟到回答 / 合并已见行缓存 / 写后刷新隐藏选中行」收在
 * 一处：页面组件只保留查询 UI 状态，不再自己拼请求形状或维护缓存失效规则。
 * 缓存按 handler（即绑定 cwd 的读面）隔离，切换工作空间不会串数据。
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { errorMessage, isAbortError } from '../../../control/client-errors.ts'
import type {
  ControlSnapshot,
  RegistryRow,
  RegistrySpace,
  RegistryView,
  RegistryViewQuery,
} from '../../../control/index.ts'
import type { RegistryViewHandler } from '../../../dsh/client/chunk-contracts.ts'
import { registryQueryOf, selectionKey, selectionStateOf } from './model-links.ts'
import type { RegistrySelection, RegistrySelectionState } from './model-links.ts'

type RegistryKindOf = RegistryViewQuery['kind']

export interface RegistryViewLoad {
  readonly status: 'unavailable' | 'loading' | 'ready' | 'error'
  readonly key?: string | undefined
  readonly handler?: RegistryViewHandler | undefined
  readonly view?: RegistryView | undefined
  readonly error?: string | undefined
}

/** 合并一份投影回答进已见行缓存；无过滤时可见集合就是全量，可清掉旧行。 */
function updateRowsCache(cache: Map<string, RegistryRow>, view: RegistryView): void {
  const space = view.query.space
  const kind = view.query.kind
  if (view.counts.visible === view.counts.total) {
    for (const [key, row] of cache) {
      if (row.space === space && row.kind === kind) cache.delete(key)
    }
  }
  for (const row of view.rows) cache.set(row.key, row)
}

/** 一次可中止投影读取；中止或过期时返回 null，当前请求的失败原样抛给调用方。 */
async function readProjection(
  handler: RegistryViewHandler,
  query: RegistryViewQuery,
  signal: AbortSignal,
  isCurrent: () => boolean,
): Promise<RegistryView | null> {
  try {
    const view = await handler(query, signal)
    return signal.aborted || !isCurrent() ? null : view
  } catch (error) {
    if (signal.aborted || isAbortError(error) || !isCurrent()) return null
    throw error
  }
}

export interface RegistryProjectionInput {
  readonly handler: RegistryViewHandler | undefined
  readonly query: RegistryViewQuery
  readonly snapshot: ControlSnapshot
  readonly retryTick: number
  readonly selected: RegistrySelection | null
}

export interface RegistryProjection {
  /** 当前查询的错误文案；无错误或尚未轮到当前查询时为 null。 */
  readonly queryError: string | null
  /** 当前查询已到达的视图；切换查询途中为 null。 */
  readonly matchingView: RegistryView | null
  /** 可展示视图：文本 / 排序变化时保留同空间同类别上一帧，避免输入框卸载。 */
  readonly displayView: RegistryView | null
  readonly knownRows: readonly RegistryRow[]
  readonly selectionState: RegistrySelectionState
  /** 跨页聚焦按名称查服务端投影，结果合并进缓存。 */
  readonly loadFocusRows: (
    space: RegistrySpace,
    kind: RegistryKindOf,
    name: string,
    signal: AbortSignal,
  ) => Promise<readonly RegistryRow[]>
}

const EMPTY_SELECTION_STATE: RegistrySelectionState = { allRows: [], selection: null, selectedRow: null }

/** 投影读取状态机：查询变化 / 写后快照变化 / 手动重试即发新请求。 */
export function useRegistryProjection(input: RegistryProjectionInput): RegistryProjection {
  const { handler, query, snapshot, retryTick, selected } = input
  const queryKey = useMemo(() => JSON.stringify(query), [query])
  const rowsCache = useMemo(() => new Map<string, RegistryRow>(), [handler])
  const [cacheVersion, setCacheVersion] = useState(0)
  const [load, setLoad] = useState<RegistryViewLoad>(() => handler === undefined
    ? { status: 'unavailable' }
    : { status: 'loading', key: queryKey, handler })
  const requestSeqRef = useRef(0)

  const cacheView = useCallback((view: RegistryView): void => {
    updateRowsCache(rowsCache, view)
    setCacheVersion((value) => value + 1)
  }, [rowsCache])

  // 主查询：新请求一律中止旧请求，并用请求序号丢弃迟到结果，切换 space / kind / text
  // 时旧响应不会覆盖新结果。写后回读成功换新 snapshot 触发重取。
  useEffect(() => {
    if (handler === undefined) {
      setLoad({ status: 'unavailable' })
      return
    }
    const controller = new AbortController()
    const requestId = ++requestSeqRef.current
    setLoad((previous) => ({
      status: 'loading',
      key: queryKey,
      handler,
      ...(previous.view !== undefined && previous.handler === handler
        ? { view: previous.view }
        : {}),
    }))
    void readProjection(handler, query, controller.signal, () => requestId === requestSeqRef.current)
      .then((next) => {
        if (next === null) return
        cacheView(next)
        setLoad({ status: 'ready', key: queryKey, handler, view: next })
      })
      .catch((error: unknown) => {
        if (controller.signal.aborted) return
        setLoad((previous) => ({
          status: 'error',
          key: queryKey,
          handler,
          error: errorMessage(error),
          ...(previous.view === undefined ? {} : { view: previous.view }),
        }))
      })
    return () => { controller.abort() }
  }, [handler, query, queryKey, retryTick, snapshot, cacheView])

  const matchingView = load.view !== undefined && load.key === queryKey && load.handler === handler
    ? load.view
    : null
  // 文本 / 排序变化时保留同空间同类别上一帧，避免输入框在请求途中被卸载；
  // 切空间 / 切类别仍走整页读取态，防止把旧类别的行挂在新类别下。
  const previousView = load.view !== undefined && load.handler === handler
    && load.view.query.space === query.space
    && load.view.query.kind === query.kind
    ? load.view
    : null
  const displayView = matchingView ?? ((load.status === 'ready' || load.status === 'loading') ? previousView : null)
  const knownRows = useMemo<readonly RegistryRow[]>(() => {
    if (displayView === null) return []
    const { space, kind } = displayView.query
    return [...rowsCache.values()].filter((row) => row.space === space && row.kind === kind)
  }, [displayView, rowsCache, cacheVersion])
  const selectionState = useMemo(
    () => displayView === null ? EMPTY_SELECTION_STATE : selectionStateOf(displayView, knownRows, selected),
    [displayView, knownRows, selected],
  )
  const queryError = load.status === 'error' && load.key === queryKey && load.handler === handler
    ? load.error ?? ''
    : null

  // 隐藏选中行不在当前查询响应里：写后快照 / 重试后按名称单独补读一次，详情不陈旧。
  const effectiveSelected = selectionState.selection
  const hiddenSelection = displayView === null || effectiveSelected === null
    ? null
    : displayView.rows.some((row) => row.key === selectionKey(effectiveSelected, displayView.query.space))
      ? null
      : { selection: effectiveSelected, space: displayView.query.space }
  const hiddenSelectionRef = useRef<{ readonly selection: RegistrySelection; readonly space: RegistrySpace } | null>(null)
  useEffect(() => { hiddenSelectionRef.current = hiddenSelection })
  useEffect(() => {
    if (handler === undefined) return
    const target = hiddenSelectionRef.current
    if (target === null) return
    const controller = new AbortController()
    const refreshQuery = registryQueryOf({
      space: target.space,
      kind: target.selection.kind,
      text: target.selection.name,
      onlyIssues: false,
      sort: 'name',
      direction: 'asc',
    })
    void readProjection(handler, refreshQuery, controller.signal, () => true)
      .then((view) => {
        if (view !== null && !controller.signal.aborted) cacheView(view)
      })
      .catch(() => {
        // 选中行刷新失败保留上一帧；主查询的错误态负责反馈。
      })
    return () => { controller.abort() }
  }, [handler, snapshot, retryTick, cacheView])

  const loadFocusRows = useCallback(async (
    space: RegistrySpace,
    kind: RegistryKindOf,
    name: string,
    signal: AbortSignal,
  ): Promise<readonly RegistryRow[]> => {
    if (handler === undefined) return []
    const view = await readProjection(handler, registryQueryOf({
      space,
      kind,
      text: name,
      onlyIssues: false,
      sort: 'name',
      direction: 'asc',
    }), signal, () => true)
    if (view === null) return []
    cacheView(view)
    return view.rows
  }, [handler, cacheView])

  return {
    queryError,
    matchingView,
    displayView,
    knownRows,
    selectionState,
    loadFocusRows,
  }
}
