/**
 * #196 模型关联 chunk 的投影读取与已见行缓存（chunk 私有）。
 *
 * 把「发可中止请求 / 丢弃迟到回答 / 合并已见行缓存 / 写后刷新隐藏选中行」收在
 * 一处：页面组件只保留查询 UI 状态，不再自己拼请求形状或维护缓存失效规则。
 * 缓存按 handler（即绑定 cwd 的读面）隔离，切换工作空间不会串数据。
 *
 * #269：handler 返回 token 感知结果（`fresh` + 可选 etag / `not-modified`），
 * chunk 按 handler + 查询缓存最近一次 fresh 的 etag；组可用性写成功后经
 * `revalidate` 发一次条件回读（带上次 etag），304 / 同 token 不动视图，token
 * 变才替换；不重试、失败静默。
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { errorMessage, isAbortError } from '../../../control/client-contract/client-errors.ts'
import type {
  RegistryRow,
  RegistrySpace,
  RegistryView,
  RegistryViewQuery,
} from '../../../control/index.ts'
import type { RegistryViewHandler, RegistryViewReadResult } from '../../../dsh/client/chunk-contracts.ts'
import { registryQueryOf, selectionKey, selectionStateOf } from './model-links.ts'
import type { RegistrySelection, RegistrySelectionState } from './model-links.ts'

type RegistryKindOf = RegistryViewQuery['kind']

/** Per-call options of one projection read (the handler accepts an abort signal and an optional prior token). */
interface ProjectionReadOptions {
  readonly signal: AbortSignal
  readonly ifNoneMatch?: string | undefined
}

/** Last fresh token for the main query of one handler / query key. */
interface CachedEtag {
  readonly handler: RegistryViewHandler
  readonly key: string
  readonly etag: string | undefined
}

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
  options: ProjectionReadOptions,
  isCurrent: () => boolean,
): Promise<RegistryViewReadResult | null> {
  try {
    const result = await handler(query, options)
    return options.signal.aborted || !isCurrent() ? null : result
  } catch (error) {
    if (options.signal.aborted || isAbortError(error) || !isCurrent()) return null
    throw error
  }
}

export interface RegistryProjectionInput {
  readonly handler: RegistryViewHandler | undefined
  readonly query: RegistryViewQuery
  readonly refreshKey: number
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
  /**
   * 组可用性写后的异步条件回读（#269）：对当前查询带上一次缓存的 etag 发一次
   * 条件请求；`not-modified` 或同 token 不动视图，token 变才替换并更新缓存。
   * 无缓存 etag 时降级为一次无条件重取；不重试、失败静默（当前视图保持）。
   */
  readonly revalidate: (signal: AbortSignal) => Promise<void>
}

const EMPTY_SELECTION_STATE: RegistrySelectionState = { allRows: [], selection: null, selectedRow: null }

/** 投影读取状态机：查询变化 / 写后刷新信号变化 / 手动重试即发新请求。 */
export function useRegistryProjection(input: RegistryProjectionInput): RegistryProjection {
  const { handler, query, refreshKey, retryTick, selected } = input
  const queryKey = useMemo(() => JSON.stringify(query), [query])
  const rowsCache = useMemo(() => new Map<string, RegistryRow>(), [handler])
  const [cacheVersion, setCacheVersion] = useState(0)
  const [load, setLoad] = useState<RegistryViewLoad>(() => handler === undefined
    ? { status: 'unavailable' }
    : { status: 'loading', key: queryKey, handler })
  const requestSeqRef = useRef(0)
  const etagRef = useRef<CachedEtag | null>(null)
  const contextRef = useRef<{ readonly handler: RegistryViewHandler | undefined; readonly key: string }>({ handler, key: queryKey })
  contextRef.current = { handler, key: queryKey }

  const cacheView = useCallback((view: RegistryView): void => {
    updateRowsCache(rowsCache, view)
    setCacheVersion((value) => value + 1)
  }, [rowsCache])

  // 主查询：新请求一律中止旧请求，并用请求序号丢弃迟到结果，切换 space / kind / text
  // 时旧响应不会覆盖新结果。写后回读成功推进 refreshKey 触发重取。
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
    void readProjection(handler, query, { signal: controller.signal }, () => requestId === requestSeqRef.current)
      .then((result) => {
        if (result === null || result.kind !== 'fresh') return
        cacheView(result.view)
        etagRef.current = { handler, key: queryKey, etag: result.etag }
        setLoad({ status: 'ready', key: queryKey, handler, view: result.view })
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
  }, [handler, query, queryKey, retryTick, refreshKey, cacheView])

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

  // 隐藏选中行不在当前查询响应里：写后刷新 / 重试后按名称单独补读一次，详情不陈旧。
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
    void readProjection(handler, refreshQuery, { signal: controller.signal }, () => true)
      .then((result) => {
        if (result !== null && result.kind === 'fresh' && !controller.signal.aborted) cacheView(result.view)
      })
      .catch(() => {
        // 选中行刷新失败保留上一帧；主查询的错误态负责反馈。
      })
    return () => { controller.abort() }
  }, [handler, refreshKey, retryTick, cacheView])

  const loadFocusRows = useCallback(async (
    space: RegistrySpace,
    kind: RegistryKindOf,
    name: string,
    signal: AbortSignal,
  ): Promise<readonly RegistryRow[]> => {
    if (handler === undefined) return []
    const result = await readProjection(handler, registryQueryOf({
      space,
      kind,
      text: name,
      onlyIssues: false,
      sort: 'name',
      direction: 'asc',
    }), { signal }, () => true)
    if (result === null || result.kind !== 'fresh') return []
    cacheView(result.view)
    return result.view.rows
  }, [handler, cacheView])

  const revalidate = useCallback(async (signal: AbortSignal): Promise<void> => {
    if (handler === undefined) return
    const context = contextRef.current
    if (context.handler !== handler || context.key !== queryKey) return
    const requestId = requestSeqRef.current
    const cached = etagRef.current
    const ifNoneMatch = cached !== null && cached.handler === handler && cached.key === queryKey
      ? cached.etag
      : undefined
    const isCurrent = (): boolean => requestSeqRef.current === requestId
      && contextRef.current.handler === handler
      && contextRef.current.key === queryKey
    try {
      const result = await readProjection(
        handler,
        query,
        { signal, ...(ifNoneMatch === undefined ? {} : { ifNoneMatch }) },
        isCurrent,
      )
      if (result === null || result.kind !== 'fresh') return
      if (ifNoneMatch !== undefined && result.etag !== undefined && result.etag === ifNoneMatch) return
      etagRef.current = { handler, key: queryKey, etag: result.etag }
      cacheView(result.view)
      setLoad({ status: 'ready', key: queryKey, handler, view: result.view })
    } catch {
      // 写后回读失败不重试：主查询的错误态与手动重试负责反馈。
    }
  }, [handler, query, queryKey, cacheView])

  return {
    queryError,
    matchingView,
    displayView,
    knownRows,
    selectionState,
    loadFocusRows,
    revalidate,
  }
}
