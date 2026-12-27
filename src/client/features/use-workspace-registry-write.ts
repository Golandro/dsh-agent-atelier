/**
 * 页面唯一 registry 写通道 hook（票 #217 从 AgentsWorkspace 拆出）。
 *
 * 一批在途、写后一次只读快照回读；写失败是数据，只有 abort 会 reject。
 */
import { useEffect, useMemo, useRef, useState } from 'react'
import { createRegistryWriter, REGISTRY_WRITE_BUSY } from '../ui-core/registry-writes.ts'

import type { ControlClient, ControlSnapshot, RegistryEdit } from '../../control/index.ts'
import type { RegistryWriteOutcome } from '../../dsh/client/chunk-contracts.ts'
import type { ReloadSnapshotOptions } from './use-workspace-reload.ts'

export interface WorkspaceRegistryWriteInput {
  readonly client: ControlClient
  readonly cwd: string | undefined
  reloadSnapshot(options: ReloadSnapshotOptions): Promise<ControlSnapshot>
}

export interface WorkspaceRegistryWriteController {
  readonly registryWriteBusy: boolean
  handleRegistryWrite(edits: readonly RegistryEdit[]): Promise<RegistryWriteOutcome>
  /** 中止在途 registry 写；写与刷新 / 切空间共用这一个取消点。 */
  abortRegistryWrite(): void
}

export function useWorkspaceRegistryWrite(input: WorkspaceRegistryWriteInput): WorkspaceRegistryWriteController {
  const { client, cwd, reloadSnapshot } = input
  const [registryWriteBusy, setRegistryWriteBusy] = useState(false)
  const registryWriteAbortRef = useRef<AbortController | null>(null)

  const abortRegistryWrite = (): void => {
    registryWriteAbortRef.current?.abort()
  }

  useEffect(() => () => {
    abortRegistryWrite()
  }, [])

  /** 唯一写通道：一批在途、写后一次只读快照回读。 */
  const registryWriter = useMemo(
    () => createRegistryWriter({
      applyRegistryEdit: (edit, options) => client.applyRegistryEdit(edit, options),
      reloadAfterWrite: async (options) => {
        await reloadSnapshot({
          cwd: options.cwd,
          signal: options.signal,
          invalidate: false,
          recompose: false,
        })
      },
    }),
    [client, reloadSnapshot],
  )

  /** registry 页拿到的写入口；写失败是数据，只有 abort 会 reject。 */
  const handleRegistryWrite = async (edits: readonly RegistryEdit[]): Promise<RegistryWriteOutcome> => {
    if (registryWriter.isBusy()) return REGISTRY_WRITE_BUSY
    abortRegistryWrite()
    const controller = new AbortController()
    registryWriteAbortRef.current = controller
    setRegistryWriteBusy(true)
    try {
      return await registryWriter.run(edits, { cwd, signal: controller.signal })
    } finally {
      if (registryWriteAbortRef.current === controller) registryWriteAbortRef.current = null
      setRegistryWriteBusy(false)
    }
  }

  return { registryWriteBusy, handleRegistryWrite, abortRegistryWrite }
}
