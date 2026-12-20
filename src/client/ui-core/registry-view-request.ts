/**
 * Relation-projection read wiring (ticket #196).
 *
 * The chunk only knows the cwd-bound, abortable handler prop; the main shell
 * is the one place that holds the ControlClient. The capability is read
 * structurally (like `previewHandlerOf`): no `registryView` method means the
 * projection read face is absent, never a client-side fallback.
 */
import type { RegistryViewHandler } from '../../dsh/client/chunk-contracts.ts'
import type { RegistryViewPort } from '../../control/index.ts'

/** Whether the control client carries the optional relation-projection port. */
export function hasRegistryView(client: unknown): client is RegistryViewPort {
  if (client === null || typeof client !== 'object') return false
  const candidate = (client as { registryView?: unknown }).registryView
  return typeof candidate === 'function'
}

/** Build the handler prop; cwd follows the page's current workspace. */
export function registryViewHandlerOf(
  client: unknown,
  cwd: string | undefined,
): RegistryViewHandler | undefined {
  if (!hasRegistryView(client)) return undefined
  return async (query, signal) => await client.registryView(query, { cwd, signal })
}
