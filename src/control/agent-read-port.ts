/**
 * Optional agent-collection read capability of the browser control client (#268).
 *
 * `ControlClient` is the frozen adapter port; the `GET /agent-atelier/agents`
 * collection read is added as an intersecting optional capability, matching
 * `RegistryViewPort` / `PromptLineagePort` / `ReadTokenPort`. The DTO stays
 * owned by `read-resources.ts` and is only type-re-exported through the
 * control public entry.
 */
import type { ControlClient, ControlClientOptions } from './client-contract/call-contract.ts'
import type { AgentCollectionPayload } from './client-contract/read-resources.ts'

/** Optional agent-collection read capability on a `ControlClient`. */
export interface AgentReadPort {
  /** Read the `/agents` collection with the soft cwd boundary. */
  listAgents(options?: ControlClientOptions): Promise<AgentCollectionPayload>
}

/** A control client that can also answer the agent collection read. */
export type AgentReadCapableControlClient = ControlClient & AgentReadPort
