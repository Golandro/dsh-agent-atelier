// Browser-safe read-resource DTOs (#255 / #305).
//
// The REST resource faces and RPC read methods expose registry metadata
// without slot payload text: an agent's parent detail carries its raw
// `framing` / `blocks` (never chunk text) and a model's effective `sysPrompt`
// lives only in the chunk subresource. Digest metadata is returned as the
// server-computed `entryETag` plus ordered `chunks`; clients never hash a
// payload or assemble an entry ETag themselves. Legacy `ControlSnapshot`
// composition lives in `legacy-snapshot.ts` (#305) and is never imported here.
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
  ControlFinding,
  ControlScope,
} from './read-contract.ts'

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

/** `GET /agent-atelier/models/<modelName>` answer (body; manifest token travels in the ETag / RPC `{ value, etag }`). */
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
