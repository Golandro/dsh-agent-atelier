/**
 * Optional agent-collection read capability of the browser control client (#268).
 *
 * `ControlClient` is the frozen adapter port; the agent collection read is an
 * optional capability port in the browser-safe `client-contract` sublayer
 * (#303). The DTO stays owned by `read-resources.ts` and is only
 * type-re-exported through the control public entry.
 */
import { methodSliceOf } from './structural-slice.ts'

import type { ControlClientOptions } from './call-contract.ts'
import type { AgentCollectionPayload } from './read-resources.ts'

/** Optional agent-collection read capability on a `ControlClient`. */
export interface AgentReadPort {
  /** Read the `/agents` collection with the soft cwd boundary. */
  listAgents(options?: ControlClientOptions): Promise<AgentCollectionPayload>
}

/**
 * Structural guard for the `AgentReadPort` capability: true only when
 * `listAgents` is a function. It says nothing about the frozen `ControlClient`
 * member table or the other optional capabilities.
 */
export function isAgentReadCapable(client: unknown): client is AgentReadPort {
  return methodSliceOf<AgentReadPort>(client, ['listAgents']) !== undefined
}
