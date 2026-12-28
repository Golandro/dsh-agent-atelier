// Browser-safe read-resource DTOs and snapshot composition (#255).
//
// The REST resource faces and RPC read methods expose registry metadata
// without prompt bodies: an agent's body and a model's effective `sysPrompt`
// live only in the chunk subresource. Digest metadata is returned as the
// server-computed `entryETag` plus ordered `chunks`; clients never hash a
// payload or assemble an entry ETag themselves. The legacy `ControlSnapshot`
// on HTTP/RPC is assembled from these server reads so it carries metadata
// only (the body-less snapshot agent).
import type {
  AgentDefinition,
  AgentDiagnostic,
  AgentOrigin,
  AliasDefinition,
  AliasDiagnostic,
  AliasRegistryLayerSnapshot,
  AssemblyPlan,
  ModelDefinition,
  PromptChunkDigest,
} from '../../contract/index.ts'
import type {
  ComposedBlock,
  ControlFinding,
  ControlScope,
  ControlSnapshot,
  DocumentFraming,
  SnapshotAgent,
} from '../types.ts'
import type { PromptLineageView } from '../prompt-lineage.ts'

/** Lightweight per-agent diagnostics counts carried by every agent resource (#278). */
export interface AgentDiagnosticsCounts {
  readonly errors: number
  readonly hints: number
}

/** Counts for an agent with no attributable diagnostics; both fields always present. */
export const ZERO_AGENT_DIAGNOSTICS: AgentDiagnosticsCounts = { errors: 0, hints: 0 }

/** One agent resource: discovery metadata plus server digests, never the body. */
export interface AgentResource extends Omit<AgentDefinition, 'body' | 'digests'> {
  readonly entryETag: string
  readonly chunks: readonly PromptChunkDigest[]
  /** Lightweight diagnostic counts; no per-finding detail. */
  readonly diagnostics: AgentDiagnosticsCounts
}

/** One model resource: effective-entry metadata plus server digests, never `sysPrompt`. */
export interface ModelResource extends Omit<ModelDefinition, 'sysPrompt' | 'digests'> {
  /** `null` when the effective entry has no prompt payload. */
  readonly entryETag: string | null
  readonly chunks: readonly PromptChunkDigest[]
}

/** Identity of one agent resource path: provider id + origin + agent name. */
export interface AgentResourceIdentity {
  readonly providerId: string
  readonly origin: AgentOrigin
  readonly agentName: string
}

/** `GET /agent-atelier/agents` answer. */
export interface AgentCollectionPayload {
  readonly cwd: string | null
  readonly scope: ControlScope
  readonly agents: readonly AgentResource[]
}

/** `GET /agent-atelier/models` answer. */
export interface ModelCollectionPayload {
  readonly cwd: string | null
  readonly scope: ControlScope
  readonly models: readonly ModelResource[]
}

/** `GET /agent-atelier/aliases` answer. */
export interface AliasCollectionPayload {
  readonly cwd: string | null
  readonly scope: ControlScope
  readonly aliases: readonly AliasDefinition[]
}

/** `GET /agent-atelier/agents/<provider>/<origin>/<name>` answer. */
export interface AgentDetailPayload extends AgentResource {
  readonly cwd: string | null
  readonly scope: ControlScope
  /** Raw document framing (fence bytes or plain) for byte-exact editor reassembly. */
  readonly framing: DocumentFraming
  /** Raw editable blocks (frontmatter / prose) in file order, byte-exact. */
  readonly blocks: readonly ComposedBlock[]
}

/** `GET /agent-atelier/models/<modelName>` answer. */
export interface ModelDetailPayload extends ModelResource {
  readonly cwd: string | null
  readonly scope: ControlScope
}

/** One derived chunk answer shared by the REST chunk subresource and RPC chunk methods. */
export interface ChunkPayload {
  readonly slot: number
  /** Unquoted strong chunk ETag `b3s:` + base64url(BLAKE3(chunk bytes)). */
  readonly etag: string
  /** Exact UTF-8 prompt payload text of the slot. */
  readonly text: string
}

/** Normalized findings projection replacing the old aggregate snapshot fields. */
export interface FindingsPayload {
  readonly cwd: string | null
  readonly scope: ControlScope
  readonly agentDiagnostics: readonly AgentDiagnostic[]
  readonly aliasDiagnostics: readonly AliasDiagnostic[]
  readonly findings: readonly ControlFinding[]
}

/** Per-agent assembly projection replacing the old aggregate snapshot field. */
export interface AssembliesPayload {
  readonly cwd: string | null
  readonly scope: ControlScope
  readonly assemblies: Readonly<Partial<Record<string, AssemblyPlan>>>
}

/** Raw registry layer projection replacing the old aggregate snapshot field. */
export interface RegistryLayersPayload {
  readonly cwd: string | null
  readonly scope: ControlScope
  readonly registryLayers: readonly AliasRegistryLayerSnapshot[]
}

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

/** Strip the prompt body from an agent definition and expose its server digests and counts. */
export function agentResourceOf(
  agent: AgentDefinition,
  diagnostics: AgentDiagnosticsCounts = ZERO_AGENT_DIAGNOSTICS,
): AgentResource {
  const { body: _body, digests, ...metadata } = agent
  return { ...metadata, entryETag: digests.entryETag, chunks: digests.chunks, diagnostics }
}

/** Strip the prompt from a model definition and expose its server digests (or absence). */
export function modelResourceOf(model: ModelDefinition): ModelResource {
  const { sysPrompt: _sysPrompt, digests, ...metadata } = model
  return {
    ...metadata,
    entryETag: digests?.entryETag ?? null,
    chunks: digests?.chunks ?? [],
  }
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
