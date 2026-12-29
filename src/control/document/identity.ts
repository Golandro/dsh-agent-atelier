/**
 * Strict agent-resource identity lookup (#304).
 *
 * One helper owns the providerId/origin/agentName match against a
 * same-generation agent list and the single not-found message every read path
 * shares. Callers that must keep their own envelope error type still reuse
 * the lookup and message instead of carrying a second matcher.
 */
import { ResourceNotFoundError } from '../client-contract/client-errors.ts'

import type { AgentDefinition } from '../../contract/index.ts'

/** Strict identity of one agent resource read. */
export interface AgentDocumentIdentity {
  readonly providerId: string
  readonly origin: string
  readonly agentName: string
}

/** The single not-found message for an unknown strict agent identity. */
export function strictAgentResourceNotFoundMessage(identity: AgentDocumentIdentity): string {
  return `unknown agent resource: ${identity.providerId}/${identity.origin}/${identity.agentName}`
}

/** Find one agent by its exact strict triple in a same-generation list. */
export function findStrictAgentDefinition(
  agents: readonly AgentDefinition[],
  identity: AgentDocumentIdentity,
): AgentDefinition | undefined {
  return agents.find((candidate) => (
    candidate.providerId === identity.providerId
    && candidate.origin === identity.origin
    && candidate.agentName === identity.agentName
  ))
}

/** Resolve one agent by its strict triple or throw the shared `ResourceNotFoundError`. */
export function requireStrictAgentDefinition(
  agents: readonly AgentDefinition[],
  identity: AgentDocumentIdentity,
): AgentDefinition {
  const agent = findStrictAgentDefinition(agents, identity)
  if (agent === undefined) throw new ResourceNotFoundError(strictAgentResourceNotFoundMessage(identity))
  return agent
}
