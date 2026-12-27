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
import type { ReadTokenResult, RegistryView, RegistryViewQuery, RegistryViewPort } from '../../control/index.ts'

/** The single read method the token-aware binding uses (structural slice of `ReadTokenPort`). */
interface RegistryViewTokenReader {
  readRegistryView(
    query: RegistryViewQuery,
    options?: {
      readonly cwd?: string | undefined
      readonly signal?: AbortSignal | undefined
      readonly ifNoneMatch?: string | undefined
    },
  ): Promise<ReadTokenResult<RegistryView>>
}

/** Whether the control client carries the optional relation-projection port. */
export function hasRegistryView(client: unknown): client is RegistryViewPort {
  if (client === null || typeof client !== 'object') return false
  const candidate = (client as { registryView?: unknown }).registryView
  return typeof candidate === 'function'
}

function hasTokenRegistryView(client: unknown): client is RegistryViewTokenReader {
  if (client === null || typeof client !== 'object') return false
  return typeof (client as { readRegistryView?: unknown }).readRegistryView === 'function'
}

/** Build the handler prop; cwd follows the page's current workspace. */
export function registryViewHandlerOf(
  client: unknown,
  cwd: string | undefined,
): RegistryViewHandler | undefined {
  if (!hasRegistryView(client)) return undefined
  if (hasTokenRegistryView(client)) {
    const reader = client
    return async (query, options) => {
      const read = await reader.readRegistryView(query, {
        cwd,
        ...(options?.signal === undefined ? {} : { signal: options.signal }),
        ...(options?.ifNoneMatch === undefined ? {} : { ifNoneMatch: options.ifNoneMatch }),
      })
      return read.kind === 'fresh'
        ? { kind: 'fresh', view: read.value, etag: read.token }
        : { kind: 'not-modified', etag: read.token }
    }
  }
  const plain = client
  return async (query, options) => ({
    kind: 'fresh',
    view: await plain.registryView(query, {
      cwd,
      ...(options?.signal === undefined ? {} : { signal: options.signal }),
    }),
  })
}
