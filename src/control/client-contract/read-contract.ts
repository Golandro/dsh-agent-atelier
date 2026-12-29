/**
 * Shared read-face contract shapes (#302 / #288), pure types in the
 * browser-safe `client-contract` sublayer: normalized findings, workspace
 * scope, state payload, the body-less snapshot agent and the legacy combined
 * snapshot. Read-resource DTOs and snapshot composition stay in
 * `read-resources.ts`; this module imports only the contract layer.
 */
import type {
  AgentDefinition,
  AgentDiagnostic,
  AliasDefinition,
  AliasDiagnostic,
  AliasFinding,
  AliasRegistryLayerSnapshot,
  AssemblyPlan,
  ModelDefinition,
} from '../../contract/index.ts'

/** Which scan produced a normalized finding. */
export type ControlFindingOrigin = 'agent-scan' | 'registry-layer' | 'cross-layer'

/** Shared base of normalized findings: the origin discriminant. */
export interface ControlFindingBase {
  readonly origin: ControlFindingOrigin
}

/** A finding from the agent scan. */
export interface AgentScanFinding extends ControlFindingBase {
  readonly origin: 'agent-scan'
  readonly diagnostic: AgentDiagnostic
}

/** A finding from a dropped registry layer. */
export interface RegistryLayerFinding extends ControlFindingBase {
  readonly origin: 'registry-layer'
  readonly diagnostic: AliasDiagnostic
}

/** A finding from the cross-layer inspection. */
export interface CrossLayerFinding extends ControlFindingBase {
  readonly origin: 'cross-layer'
  readonly finding: AliasFinding
}

/**
 * One normalized finding: which scan produced it decides its shape. The UI
 * renders this one list and must not re-merge the three families itself.
 */
export type ControlFinding = AgentScanFinding | RegistryLayerFinding | CrossLayerFinding

/**
 * Which workspace scope a snapshot was read in (ticket 37): what the caller
 * asked for and the project root the registries actually resolved.
 *
 * The two differ when the requested directory is not itself a project root —
 * the registries walk up to the nearest `.git` marker. `cwd: null` means the
 * caller asked for user-global (no project layer at all); `projectRoot: null`
 * means no project layer was scanned (user-global, or the requested directory
 * is gone).
 */
export interface ControlScope {
  /** Requested workspace directory after the host default; `null` = user-global. */
  readonly cwd: string | null
  /** Project root the registries resolved; `null` when no project layer was scanned. */
  readonly projectRoot: string | null
}

/** Payload of the `/state` read: the requested cwd plus the resolved scope. */
export interface ControlStatePayload {
  readonly cwd: string | null
  readonly scope: ControlScope
}

/**
 * One snapshot agent: the discovery metadata without the document body. The
 * body moved to resource reads (entry detail + chunk subresources); snapshot
 * consumers never receive it over HTTP/RPC.
 */
export type SnapshotAgent = Omit<AgentDefinition, 'body'> & { readonly body?: string | undefined }

export interface ControlSnapshot {
  readonly agents: readonly SnapshotAgent[]
  /** Merged effective models: one entry per name, the first layer to declare it wins. */
  readonly models: readonly ModelDefinition[]
  /** Merged effective aliases: same order rule as {@link models}; the built-in pointer is last. */
  readonly aliases: readonly AliasDefinition[]
  /**
   * The layer projection behind {@link models}/{@link aliases} (ticket 57):
   * each registry.yaml layer's own declarations, highest precedence first. The
   * workspace layer is absent for a user-global read; the global layer is
   * always present, possibly empty. The UI renders the spaces and shadowing
   * from this, never by re-merging.
   */
  readonly registryLayers: readonly AliasRegistryLayerSnapshot[]
  readonly agentDiagnostics: readonly AgentDiagnostic[]
  readonly aliasDiagnostics: readonly AliasDiagnostic[]
  readonly findings: readonly ControlFinding[]
  /**
   * Per-agent assembly plans keyed by agent name (ticket 04). An absent key
   * means the chain cannot resolve, or no assembly provider is mounted; the
   * advisor panel renders that row as unavailable instead of inventing a plan.
   */
  readonly assemblies: Readonly<Partial<Record<string, AssemblyPlan>>>
  /**
   * The scope this snapshot was read in (ticket 37). Always filled: `scope` is
   * the answer to "which directories did you actually scan", so a snapshot
   * without it would force every consumer to invent a fallback.
   */
  readonly scope: ControlScope
}
