/**
 * Strict agent-resource identity resolution and per-capability structural
 * slices for the browser client (#257 follow-up). The canonical resource
 * routes address one agent by `providerId / origin / agentName`; UI selections
 * stay name-based, so the page resolves the triple from the current agent rows
 * before it calls the identity-addressed read/write capabilities. Pure, no
 * React and no IO.
 */
import type { AgentResourceIdentity, AgentResourceReadPort, ResourceWritePort } from '../../control/index.ts'
import { methodSliceOf } from '../../control/client-contract/structural-slice.ts'

/** Minimal agent row shape needed to resolve the strict resource identity. */
export interface AgentIdentitySource {
  readonly agentName: string
  readonly providerId: string
  readonly origin: AgentResourceIdentity['origin']
}

/** Resolve the provider / origin / name triple for one agent row by name. */
export function agentIdentityOf(
  agents: readonly AgentIdentitySource[],
  agentName: string,
): AgentResourceIdentity | undefined {
  const row = agents.find((candidate) => candidate.agentName === agentName)
  if (row === undefined) return undefined
  return { providerId: row.providerId, origin: row.origin, agentName: row.agentName }
}

/** Structural slice of the canonical agent parent-resource detail read. */
export function agentDetailReaderOf(client: unknown): Pick<AgentResourceReadPort, 'readAgentDetail'> | undefined {
  return methodSliceOf<Pick<AgentResourceReadPort, 'readAgentDetail'>>(client, ['readAgentDetail'])
}

/** Structural slice of the canonical agent chain-report read. */
export function agentChainReaderOf(client: unknown): Pick<AgentResourceReadPort, 'readAgentChainReport'> | undefined {
  return methodSliceOf<Pick<AgentResourceReadPort, 'readAgentChainReport'>>(client, ['readAgentChainReport'])
}

/** Structural slice of the canonical agent prompt-preview read. */
export function agentPromptPreviewReaderOf(client: unknown): Pick<AgentResourceReadPort, 'readAgentPromptPreview'> | undefined {
  return methodSliceOf<Pick<AgentResourceReadPort, 'readAgentPromptPreview'>>(client, ['readAgentPromptPreview'])
}

/** Structural slice of the single-entity agent document write capability. */
export function agentWriterOf(client: unknown): Pick<ResourceWritePort, 'planAgentWrite' | 'applyAgentWrite'> | undefined {
  return methodSliceOf<Pick<ResourceWritePort, 'planAgentWrite' | 'applyAgentWrite'>>(client, ['planAgentWrite', 'applyAgentWrite'])
}

/** Structural slice of the single-entity model/alias registry write capability. */
export function registryWriterOf(client: unknown): Pick<ResourceWritePort, 'planModelWrite' | 'applyModelWrite' | 'planAliasWrite' | 'applyAliasWrite'> | undefined {
  return methodSliceOf<Pick<ResourceWritePort, 'planModelWrite' | 'applyModelWrite' | 'planAliasWrite' | 'applyAliasWrite'>>(client, ['planModelWrite', 'applyModelWrite', 'planAliasWrite', 'applyAliasWrite'])
}
