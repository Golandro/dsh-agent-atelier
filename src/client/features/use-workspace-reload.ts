/**
 * 页面的快照状态与唯一回读管线 hook（票 #217 从 AgentsWorkspace 拆出）。
 *
 * 刷新 / 切换范围 / registry 写后回读共用 reloadSnapshot：只有手动「刷新目录」
 * 先发作用域缓存失效（带当前 cwd），切换范围与写后回读依赖服务端失效；每次运行
 * 先中止上一次，调用方信号（写批次）也会中止本次；成功的新快照直接替换页面状态，
 * 不做二次合并。
 */
import { useCallback, useEffect, useRef, useState } from 'react'
import { abortError, errorMessage, isAbortError } from '../../control/client-errors.ts'
import { cwdOf } from '../ui-core/workspace-scope.ts'

import type { ControlClient, ControlSnapshot } from '../../control/index.ts'
import type { ReloadState } from '../ui-core/panel-types.ts'
import type { WorkspaceChoice } from '../ui-core/workspace-scope.ts'

/** 页面唯一 reload 管线的一次调用（刷新 / 切空间 / 写后回读）。 */
export interface ReloadSnapshotOptions {
  readonly cwd: string | undefined
  readonly signal?: AbortSignal | undefined
  readonly invalidate: boolean
  readonly recompose: boolean
}

export interface WorkspaceReloadInput {
  readonly client: ControlClient
  readonly initialSnapshot: ControlSnapshot
  readonly initialChoice: WorkspaceChoice
  /** 回读成功后让 compose 重跑（由编辑器 hook 提供）。 */
  readonly onRecompose: () => void
}

/** One `runReload` invocation: manual refresh opts into scoped cache invalidation. */
interface WorkspaceReloadRunOptions {
  readonly invalidate?: boolean | undefined
  readonly onFailure?: (() => void) | undefined
}

export interface WorkspaceReloadController {
  readonly snapshot: ControlSnapshot
  readonly snapshotCwd: string | undefined
  /** Advances once per successful snapshot read-back (manual refresh, scope switch, post-write reload). */
  readonly refreshKey: number
  readonly reload: ReloadState
  reloadSnapshot(options: ReloadSnapshotOptions): Promise<ControlSnapshot>
  runReload(nextCwd: string | undefined, options?: WorkspaceReloadRunOptions): void
}

export function useWorkspaceReload(input: WorkspaceReloadInput): WorkspaceReloadController {
  const { client, onRecompose } = input

  /* ── 快照（壳的初始快照作种子；刷新目录 / 切换范围后本地替换） ── */
  const [snapshot, setSnapshot] = useState(input.initialSnapshot)
  // 产生当前快照的 cwd：切换后新快照到达前，旧 scope 不能拿来判断「已回退」。
  const [snapshotCwd, setSnapshotCwd] = useState<string | undefined>(() => cwdOf(input.initialChoice))
  // registry 两页的显式刷新信号：只有成功回读替换快照才推进一次。
  const [refreshKey, setRefreshKey] = useState(0)
  const [reload, setReload] = useState<ReloadState>({ status: 'idle' })

  const reloadAbortRef = useRef<AbortController | null>(null)
  useEffect(() => () => {
    reloadAbortRef.current?.abort()
  }, [])

  /**
   * 页面唯一的回读实现。手动刷新传 `invalidate: true`（发当前 cwd 的作用域清
   * 缓存）；切空间 / 写后回读传 `invalidate: false`——写面已在服务端按受影响
   * 作用域失效。
   * 每次运行先中止上一次；调用方信号（写批次）也会中止本次。回读成功的新快照
   * 直接替换页面状态，所有已挂载视图看到的都是写后事实，不做二次合并。
   */
  const reloadSnapshot = useCallback((options: ReloadSnapshotOptions): Promise<ControlSnapshot> => {
    reloadAbortRef.current?.abort()
    const controller = new AbortController()
    reloadAbortRef.current = controller
    const release = linkAbort(options.signal, controller)
    setReload({ status: 'reloading' })
    const call = { signal: controller.signal, cwd: options.cwd }
    const started = options.invalidate ? client.invalidate(call) : Promise.resolve()
    return started
      .then(() => client.snapshot(call))
      .then((next) => {
        if (controller.signal.aborted) throw abortError()
        setSnapshot(next)
        setSnapshotCwd(options.cwd)
        setRefreshKey((value) => value + 1)
        setReload({ status: 'idle' })
        if (options.recompose) onRecompose()
        return next
      })
      .catch((error: unknown) => {
        if (isAbortError(error) || controller.signal.aborted) {
          // 被更新的回读取代时不动 reload 状态（新回读已经置为 reloading）；
          // 真是本次被中止且没有后继时，清掉 reloading，避免永久转圈。
          if (reloadAbortRef.current === controller) setReload({ status: 'idle' })
          throw abortError()
        }
        setReload({ status: 'failed', message: errorMessage(error) })
        throw error
      })
      .finally(() => {
        release()
        if (reloadAbortRef.current === controller) reloadAbortRef.current = null
      })
  }, [client, onRecompose])

  const runReload = (nextCwd: string | undefined, options: WorkspaceReloadRunOptions = {}): void => {
    void reloadSnapshot({ cwd: nextCwd, invalidate: options.invalidate === true, recompose: true }).catch((error: unknown) => {
      if (isAbortError(error)) return
      options.onFailure?.()
    })
  }

  return { snapshot, snapshotCwd, refreshKey, reload, reloadSnapshot, runReload }
}

/** 把调用方信号挂到回读控制器上；返回解除监听的清理函数。 */
function linkAbort(signal: AbortSignal | undefined, controller: AbortController): () => void {
  if (signal === undefined) return () => {}
  if (signal.aborted) {
    controller.abort()
    return () => {}
  }
  const onAbort = (): void => controller.abort()
  signal.addEventListener('abort', onAbort, { once: true })
  return () => signal.removeEventListener('abort', onAbort)
}
