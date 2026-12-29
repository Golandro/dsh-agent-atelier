/**
 * Optional canonical agent-resource read capability of the browser control
 * client (#257 follow-up, #276, narrowed by #286). `ControlClient` stays
 * frozen; the frontend's detail / chain-report / prompt-preview reads move onto
 * this single optional capability (there is no client chunk method: REST keeps
 * only the single-slot chunk subresource and RPC keeps its chunk namespace
 * methods). Agent identity is explicit here: a name alone no longer picks a
 * resource when two origins could carry the same name.
 *
 * Port definition, guard and DTO ownership follow #303: this file lives in the
 * browser-safe `client-contract` sublayer and only type-imports domain types.
 */
import { methodSliceOf } from './structural-slice.ts'

import type { PromptPreviewView } from '../../contract/index.ts'
import type { ControlClientOptions } from './call-contract.ts'
import type { AgentDetailPayload } from '../document/types.ts'
import type { AgentResourceIdentity } from './read-resources.ts'
import type { AgentChainReport } from '../session.ts'

/** Optional identity-addressed agent resource reads on a `ControlClient`. */
export interface AgentResourceReadPort {
  /** Read one agent's parent resource detail (metadata, digests, framing and blocks). */
  readAgentDetail(identity: AgentResourceIdentity, options?: ControlClientOptions): Promise<AgentDetailPayload>
  /** Read one agent's on-demand chain report through the canonical resource face. */
  readAgentChainReport(identity: AgentResourceIdentity, options?: ControlClientOptions): Promise<AgentChainReport>
  /** Read one agent's on-demand system-prompt preview through the canonical resource face. */
  readAgentPromptPreview(identity: AgentResourceIdentity, options?: ControlClientOptions): Promise<PromptPreviewView>
}

/**
 * Structural guard for the `AgentResourceReadPort` capability: true only when
 * all three canonical resource read methods are functions. It says nothing
 * about the frozen `ControlClient` member table or the other optional
 * capabilities.
 */
export function isAgentResourceReadCapable(client: unknown): client is AgentResourceReadPort {
  return methodSliceOf<AgentResourceReadPort>(client, [
    'readAgentDetail',
    'readAgentChainReport',
    'readAgentPromptPreview',
  ]) !== undefined
}
