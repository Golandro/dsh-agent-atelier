/**
 * Optional diagnostics read capability of the browser control client (#279).
 *
 * `ControlClient` stays the frozen adapter port; the four diagnostic read
 * faces (findings / assemblies / models / aliases) are added as an
 * intersecting optional capability, matching `AgentReadPort` /
 * `PromptLineagePort` / `ReadTokenPort`. The HTTP adapter reaches the existing
 * REST endpoints, the RPC adapter reaches the existing named methods, and the
 * in-memory adapter delegates to the control core. The `/registry-layers` read
 * is intentionally not part of this port: no client view consumes it.
 */
import type { ControlClient, ControlClientOptions } from './client-contract/call-contract.ts'
import type {
  AliasCollectionPayload,
  AssembliesPayload,
  FindingsPayload,
  ModelCollectionPayload,
} from './client-contract/read-resources.ts'

/** Optional diagnostic read faces on a `ControlClient`. */
export interface DiagnosticReadPort {
  /** Read the normalized findings projection (`GET /findings`). */
  readFindings(options?: ControlClientOptions): Promise<FindingsPayload>
  /** Read the per-agent assembly projection (`GET /assemblies`). */
  readAssemblies(options?: ControlClientOptions): Promise<AssembliesPayload>
  /** Read the effective model collection (`GET /models`). */
  readModels(options?: ControlClientOptions): Promise<ModelCollectionPayload>
  /** Read the alias collection (`GET /aliases`). */
  readAliases(options?: ControlClientOptions): Promise<AliasCollectionPayload>
}

/** A control client that can also answer the diagnostic read faces. */
export type DiagnosticReadCapableControlClient = ControlClient & DiagnosticReadPort

/**
 * Structural guard for the `DiagnosticReadPort` capability: true only when all
 * four read methods are functions.
 * @param client - any value to inspect.
 * @returns whether `client` structurally satisfies `DiagnosticReadPort`.
 */
export function isDiagnosticReadCapable(client: unknown): client is DiagnosticReadPort {
  if (typeof client !== 'object' || client === null) return false
  const candidate = client as Partial<DiagnosticReadPort>
  return typeof candidate.readFindings === 'function'
    && typeof candidate.readAssemblies === 'function'
    && typeof candidate.readModels === 'function'
    && typeof candidate.readAliases === 'function'
}
