/**
 * Optional diagnostics read capability of the browser control client (#279).
 *
 * `ControlClient` stays the frozen adapter port; the four diagnostic read
 * faces (findings / assemblies / models / aliases) are added as an optional
 * capability in the browser-safe `client-contract` sublayer (#303). The HTTP
 * adapter reaches the existing REST endpoints, the RPC adapter reaches the
 * existing named methods, and the in-memory adapter delegates to the control
 * core. The `/registry-layers` read is intentionally not part of this port:
 * no client view consumes it.
 */
import { methodSliceOf } from './structural-slice.ts'

import type { ControlClientOptions } from './call-contract.ts'
import type {
  AliasCollectionPayload,
  AssembliesPayload,
  FindingsPayload,
  ModelCollectionPayload,
} from './read-resources.ts'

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

/**
 * Structural guard for the `DiagnosticReadPort` capability: true only when all
 * four read methods are functions. It says nothing about the frozen
 * `ControlClient` member table or the other optional capabilities.
 * @param client - any value to inspect.
 * @returns whether `client` structurally satisfies `DiagnosticReadPort`.
 */
export function isDiagnosticReadCapable(client: unknown): client is DiagnosticReadPort {
  return methodSliceOf<DiagnosticReadPort>(client, [
    'readFindings',
    'readAssemblies',
    'readModels',
    'readAliases',
  ]) !== undefined
}
