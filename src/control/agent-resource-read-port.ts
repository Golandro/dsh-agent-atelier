/**
 * Optional canonical agent-resource read capability of the browser control
 * client (#257 follow-up, #276, narrowed by #286). `ControlClient` stays
 * frozen; the frontend's detail / chain-report / prompt-preview reads move onto
 * this single intersecting capability (there is no client chunk method:
 * REST keeps only the single-slot chunk subresource and RPC keeps its chunk
 * namespace methods). The REST face reaches the canonical resource routes
 * (`/agents/<provider>/<origin>/<name>`, its `chain-report` and
 * `prompt-previews`) and the RPC face reaches its named methods. Agent
 * identity is explicit here: a name alone no longer picks a resource when two
 * origins could carry the same name.
 */
import type { PromptPreviewView } from '../contract/index.ts'
import type { ControlClientOptions } from './client-contract/call-contract.ts'
import type { AgentDetailPayload } from './document/index.ts'
import type { AgentResourceIdentity } from './client-contract/read-resources.ts'
import type { AgentChainReport } from './session.ts'

/** Optional identity-addressed agent resource reads on a `ControlClient`. */
export interface AgentResourceReadPort {
  /** Read one agent's parent resource detail (metadata, digests, framing and blocks). */
  readAgentDetail(identity: AgentResourceIdentity, options?: ControlClientOptions): Promise<AgentDetailPayload>
  /** Read one agent's on-demand chain report through the canonical resource face. */
  readAgentChainReport(identity: AgentResourceIdentity, options?: ControlClientOptions): Promise<AgentChainReport>
  /** Read one agent's on-demand system-prompt preview through the canonical resource face. */
  readAgentPromptPreview(identity: AgentResourceIdentity, options?: ControlClientOptions): Promise<PromptPreviewView>
}
