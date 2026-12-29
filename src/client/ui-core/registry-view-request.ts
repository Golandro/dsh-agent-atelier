/**
 * Relation-projection read wiring (ticket #196 / #269).
 *
 * The chunk only knows the cwd-bound, abortable handler prop; the main shell
 * is the one place that holds the ControlClient. The capability is read
 * structurally (like `previewHandlerOf`): no `registryView` method means the
 * projection read face is absent, never a client-side fallback. When the client
 * also carries the token-aware `ReadTokenPort.readRegistryView` (#269), the
 * handler binds that read instead so the chunk can send `ifNoneMatch` and get
 * the content token back; otherwise it degrades to a plain read with no etag.
 */
import type { RegistryViewHandler } from '../../dsh/client/chunk-contracts.ts'
import { isRegistryViewCapable } from '../../control/client-contract/registry-view-port.ts'
import { methodSliceOf } from '../../control/client-contract/structural-slice.ts'
import type { ReadTokenPort } from '../../control/index.ts'

/** Whether the control client carries the optional relation-projection port. */
export { isRegistryViewCapable as hasRegistryView }

/** Build the handler prop; cwd follows the page's current workspace. */
export function registryViewHandlerOf(
  client: unknown,
  cwd: string | undefined,
): RegistryViewHandler | undefined {
  if (!isRegistryViewCapable(client)) return undefined
  const tokenReader = methodSliceOf<Pick<ReadTokenPort, 'readRegistryView'>>(client, ['readRegistryView'])
  if (tokenReader !== undefined) {
    return async (query, options) => {
      const read = await tokenReader.readRegistryView(query, {
        cwd,
        ...(options?.signal === undefined ? {} : { signal: options.signal }),
        ...(options?.ifNoneMatch === undefined ? {} : { ifNoneMatch: options.ifNoneMatch }),
      })
      return read.kind === 'fresh'
        ? { kind: 'fresh', view: read.value, etag: read.token }
        : { kind: 'not-modified', etag: read.token }
    }
  }
  return async (query, options) => ({
    kind: 'fresh',
    view: await client.registryView(query, {
      cwd,
      ...(options?.signal === undefined ? {} : { signal: options.signal }),
    }),
  })
}
