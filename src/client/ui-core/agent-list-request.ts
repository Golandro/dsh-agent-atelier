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
import { isAgentReadCapable } from '../../control/client-contract/agent-read-port.ts'

/** Whether the control client carries the optional agent-collection port. */
export { isAgentReadCapable as hasAgentRead }

/** Build the handler prop; cwd follows the page's current workspace. */
export function agentListHandlerOf(
  client: unknown,
  cwd: string | undefined,
): AgentListHandler | undefined {
  if (!isAgentReadCapable(client)) return undefined
  return async (signal) => await client.listAgents({ cwd, signal })
}
