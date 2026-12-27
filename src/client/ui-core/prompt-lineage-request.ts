/**
 * Prompt-lineage read wiring (#216).
 *
 * The chunk only knows the cwd-bound, abortable handler prop; the main shell
 * is the one place that holds the ControlClient. The capability is read
 * structurally (like `previewHandlerOf` / `registryViewHandlerOf`): no
 * `promptLineage` method means the projection read face is absent, never a
 * client-side fallback to snapshot derivation.
 */
import type { PromptLineageHandler } from '../../dsh/client/chunk-contracts.ts'
import type { PromptLineagePort } from '../../control/index.ts'

/** Whether the control client carries the optional prompt-lineage port. */
export function hasPromptLineage(client: unknown): client is PromptLineagePort {
  if (client === null || typeof client !== 'object') return false
  const candidate = (client as { promptLineage?: unknown }).promptLineage
  return typeof candidate === 'function'
}

/** Build the handler prop; cwd follows the page's current workspace. */
export function promptLineageHandlerOf(
  client: unknown,
  cwd: string | undefined,
): PromptLineageHandler | undefined {
  if (!hasPromptLineage(client)) return undefined
  return async (signal) => await client.promptLineage({ cwd, signal })
}
