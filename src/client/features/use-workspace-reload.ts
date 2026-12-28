/**
 * 页面的最小状态管线 hook（票 #217 / #274 / #279）。
 *
 * 壳只保留 `/state`（`ReadTokenPort.readSnapshot`，值 `{ cwd, scope }`）作为最小读面：
 * 启动由壳读取，切工作空间先校验新 cwd 的 `/state`（失败回退选择器），手动刷新
 * 先发当前 cwd 的作用域缓存失效再重读 `/state`。各页签自己的清单由各视图自行读取；
 * 写成功后只推进 `refreshKey` / 标记陈旧，不再重读聚合快照。
 */
import { useCallback, useEffect, useRef, useState } from 'react'
import { abortError, errorMessage, isAbortError } from '../../control/client-contract/client-errors.ts'
import { readStateValue } from '../ui-core/state-request.ts'

import type { ControlClient, ControlStatePayload } from '../../control/index.ts'
import type { ReloadState } from '../ui-core/panel-types.ts'
import type { WorkspaceChoice } from '../ui-core/workspace-scope.ts'

/** 一次状态读取调用（手动刷新 / 切空间校验）。 */
export interface WorkspaceReloadRunOptions {
  readonly invalidate?: boolean | undefined
  readonly onSuccess?: ((state: ControlStatePayload) => void) | undefined
  readonly onFailure?: (() => void) | undefined
}

export interface WorkspaceReloadInput {
  readonly client: ControlClient
  readonly initialState: ControlStatePayload
  readonly initialChoice: WorkspaceChoice
}

export interface WorkspaceReloadController {
  readonly state: ControlStatePayload
  /** cwd used for the current state read (undefined = user-global). */
  readonly stateCwd: string | undefined
  /** Advances on each successful state read or write completion. */
  readonly refreshKey: number
  readonly reload: ReloadState
  runReload(nextCwd: string | undefined, options?: WorkspaceReloadRunOptions): void
  /** Write completion: mark every view stale without issuing a server read. */
  bumpRefreshKey(): void
}

export function useWorkspaceReload(input: WorkspaceReloadInput): WorkspaceReloadController {
  const { client } = input
  const [state, setState] = useState<ControlStatePayload>(input.initialState)
  const [stateCwd, setStateCwd] = useState<string | undefined>(() => cwdOfChoice(input.initialChoice))
  const [refreshKey, setRefreshKey] = useState(0)
  const [reload, setReload] = useState<ReloadState>({ status: 'idle' })
  const reloadAbortRef = useRef<AbortController | null>(null)
  useEffect(() => () => {
    reloadAbortRef.current?.abort()
  }, [])

  const runReload = useCallback((nextCwd: string | undefined, options: WorkspaceReloadRunOptions = {}): void => {
    reloadAbortRef.current?.abort()
    const controller = new AbortController()
    reloadAbortRef.current = controller
    setReload({ status: 'reloading' })
    const call = { cwd: nextCwd, signal: controller.signal }
    const started = options.invalidate === true ? client.invalidate(call) : Promise.resolve()
    void started
      .then(() => readStateValue(client, { cwd: nextCwd, signal: controller.signal }))
      .then((next) => {
        if (controller.signal.aborted) throw abortError()
        options.onSuccess?.(next)
        setState(next)
        setStateCwd(nextCwd)
        setRefreshKey((value) => value + 1)
        setReload({ status: 'idle' })
      })
      .catch((error: unknown) => {
        if (isAbortError(error) || controller.signal.aborted) {
          if (reloadAbortRef.current === controller) setReload({ status: 'idle' })
          return
        }
        setReload({ status: 'failed', message: errorMessage(error) })
        options.onFailure?.()
      })
      .finally(() => {
        if (reloadAbortRef.current === controller) reloadAbortRef.current = null
      })
  }, [client])

  const bumpRefreshKey = useCallback((): void => {
    setRefreshKey((value) => value + 1)
  }, [])

  return { state, stateCwd, refreshKey, reload, runReload, bumpRefreshKey }
}

function cwdOfChoice(choice: WorkspaceChoice): string | undefined {
  return choice.kind === 'user' ? undefined : choice.path
}
