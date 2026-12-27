/**
 * Optional canonical agent-resource read capability of the browser control
 * client (#257 follow-up). `ControlClient` stays frozen; the frontend's
 * document / chain-report / prompt-preview reads move onto this intersecting
 * capability so the REST face reaches the canonical resource routes
 * (`/agents/<provider>/<origin>/<name>/document|chain-report|prompt-previews`)
 * and the RPC face reaches its existing canonical methods (`compose`, `chain`,
 * `promptPreview`). Agent identity is explicit here: a name alone no longer
 * picks a resource when two origins could carry the same name.
 */
import type { PromptPreviewView } from '../contract/index.ts'
import type { ControlClientOptions } from './client.ts'
import type { AgentResourceIdentity } from './read-resources.ts'
import type { AgentChainReport } from './session.ts'
import type { ComposedAgentDocument } from './types.ts'

/** Optional identity-addressed agent resource reads on a `ControlClient`. */
export interface AgentResourceReadPort {
  /** Read one agent document through the canonical resource route / RPC method. */
  readAgentDocument(identity: AgentResourceIdentity, options?: ControlClientOptions): Promise<ComposedAgentDocument>
  /** Read one agent's on-demand chain report through the canonical resource face. */
  readAgentChainReport(identity: AgentResourceIdentity, options?: ControlClientOptions): Promise<AgentChainReport>
  /** Read one agent's on-demand system-prompt preview through the canonical resource face. */
  readAgentPromptPreview(identity: AgentResourceIdentity, options?: ControlClientOptions): Promise<PromptPreviewView>
}
