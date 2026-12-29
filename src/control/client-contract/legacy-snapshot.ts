/**
 * Legacy `ControlSnapshot` composition (#305).
 *
 * Browser-safe and imported only by the HTTP / RPC legacy `snapshot()`
 * compatibility paths and legacy snapshot tests. Current read-resource DTOs
 * and future capability modules must not import this module; `ControlSnapshot`
 * and `SnapshotAgent` type definitions stay in `read-contract.ts` (#302).
 */
import type { ModelDefinition } from '../../contract/index.ts'
import type { PromptLineageView } from '../prompt-lineage.ts'
import type { ControlScope, ControlSnapshot, SnapshotAgent } from './read-contract.ts'
import type {
  AgentCollectionPayload,
  AliasCollectionPayload,
  AssembliesPayload,
  FindingsPayload,
  ModelCollectionPayload,
  RegistryLayersPayload,
} from './read-resources.ts'

/** The same-generation read answers combined into one legacy `ControlSnapshot`. */
export interface SnapshotReadInput {
  readonly state: { readonly cwd: string | null; readonly scope: ControlScope }
  readonly agents: AgentCollectionPayload
  readonly models: ModelCollectionPayload
  readonly aliases: AliasCollectionPayload
  readonly findings: FindingsPayload
  readonly assemblies: AssembliesPayload
  readonly registryLayers: RegistryLayersPayload
  readonly promptLineage: PromptLineageView
}

/**
 * Compose the legacy snapshot from the new read resources plus the prompt
 * lineage read. No prompt body is fetched or hashed: agent bodies stay empty
 * by type (the snapshot agent has no `body`), model prompts are the server's
 * effective lineage text, and digest metadata comes straight from the server.
 */
export function composeControlSnapshot(input: SnapshotReadInput): ControlSnapshot {
  const sysPrompts = new Map(input.promptLineage.models.map((model) => [model.name, model.sysPrompt] as const))
  const agents: SnapshotAgent[] = input.agents.agents.map((agent) => {
    const { entryETag, chunks, diagnostics: _diagnostics, ...metadata } = agent
    return { ...metadata, digests: { entryETag, chunks } }
  })
  const models: ModelDefinition[] = input.models.models.map((model) => {
    const { entryETag, chunks, ...metadata } = model
    const sysPrompt = sysPrompts.get(model.modelName)
    return {
      ...metadata,
      ...(sysPrompt === undefined ? {} : { sysPrompt }),
      ...(entryETag === null ? {} : { digests: { entryETag, chunks } }),
    }
  })
  return {
    agents,
    models,
    aliases: input.aliases.aliases,
    registryLayers: input.registryLayers.registryLayers,
    agentDiagnostics: input.findings.agentDiagnostics,
    aliasDiagnostics: input.findings.aliasDiagnostics,
    findings: input.findings.findings,
    assemblies: input.assemblies.assemblies,
    scope: input.state.scope,
  }
}
