/**
 * Agent-collection read wiring (#268).
 *
 * The chunk only knows the cwd-bound, abortable handler prop; the main shell
 * is the one place that holds the ControlClient. The capability is read
 * structurally (like `registryViewHandlerOf` / `promptLineageHandlerOf`): no
 * `listAgents` method means the collection read face is absent, never a
 * client-side fallback to a snapshot.
 */
import type { AgentListHandler } from '../../dsh/client/chunk-contracts.ts'
import type { AgentReadPort } from '../../control/index.ts'

/** Whether the control client carries the optional agent-collection port. */
export function hasAgentRead(client: unknown): client is AgentReadPort {
  if (client === null || typeof client !== 'object') return false
  const candidate = (client as { listAgents?: unknown }).listAgents
  return typeof candidate === 'function'
}

/** Build the handler prop; cwd follows the page's current workspace. */
export function agentListHandlerOf(
  client: unknown,
  cwd: string | undefined,
): AgentListHandler | undefined {
  if (!hasAgentRead(client)) return undefined
  return async (signal) => await client.listAgents({ cwd, signal })
}
