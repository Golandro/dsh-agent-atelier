/**
 * 页面唯一 registry 写通道 hook（票 #217 / #257 前端切换）。
 *
 * 一批在途、写后一次只读回读；写经规范单实体资源写面（plan/apply model/alias），
 * 写失败是数据，只有 abort 会 reject。客户端没有资源写能力时写入口如实缺席。
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { registryWriterOf } from '../ui-core/agent-identity.ts'
import { createRegistryWriter, REGISTRY_WRITE_BUSY } from '../ui-core/registry-writes.ts'

import type { ControlClient, ControlSnapshot } from '../../control/index.ts'
import type { RegistryWriteHandler, RegistryWriteOutcome } from '../../dsh/client/chunk-contracts.ts'
import type { ReloadSnapshotOptions } from './use-workspace-reload.ts'

export interface WorkspaceRegistryWriteInput {
  readonly client: ControlClient
  readonly cwd: string | undefined
  reloadSnapshot(options: ReloadSnapshotOptions): Promise<ControlSnapshot>
}

export interface WorkspaceRegistryWriteController {
  readonly registryWriteBusy: boolean
  /** Absent when the client has no resource write capability (views stay read-only). */
  readonly handleRegistryWrite: RegistryWriteHandler | undefined
  /** 中止在途 registry 写；写与刷新 / 切空间共用这一个取消点。 */
  abortRegistryWrite(): void
}

export function useWorkspaceRegistryWrite(input: WorkspaceRegistryWriteInput): WorkspaceRegistryWriteController {
  const { client, cwd, reloadSnapshot } = input
  const [registryWriteBusy, setRegistryWriteBusy] = useState(false)
  const registryWriteAbortRef = useRef<AbortController | null>(null)

  const abortRegistryWrite = useCallback((): void => {
    registryWriteAbortRef.current?.abort()
  }, [])

  useEffect(() => () => {
    abortRegistryWrite()
  }, [abortRegistryWrite])

  /** 唯一写通道：一批在途、写后一次只读快照回读。 */
  const registryWriter = useMemo(() => {
    const writer = registryWriterOf(client)
    if (writer === undefined) return undefined
    return createRegistryWriter({
      planModelWrite: (modelName, edits, options) => writer.planModelWrite(modelName, edits, options),
      applyModelWrite: (modelName, edits, options) => writer.applyModelWrite(modelName, edits, options),
      planAliasWrite: (alias, edits, options) => writer.planAliasWrite(alias, edits, options),
      applyAliasWrite: (alias, edits, options) => writer.applyAliasWrite(alias, edits, options),
      reloadAfterWrite: async (options) => {
        await reloadSnapshot({
          cwd: options.cwd,
          signal: options.signal,
          invalidate: false,
          recompose: false,
        })
      },
    })
  }, [client, reloadSnapshot])

  /** registry 页拿到的写入口；写失败是数据，只有 abort 会 reject。 */
  const handleRegistryWrite = useMemo<RegistryWriteHandler | undefined>(() => {
    if (registryWriter === undefined) return undefined
    return async (edits): Promise<RegistryWriteOutcome> => {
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
  }, [registryWriter, cwd, abortRegistryWrite])

  return { registryWriteBusy, handleRegistryWrite, abortRegistryWrite }
}
