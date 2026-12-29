/**
 * Optional read-token capability of the browser control client (#200 / #249 / #255).
 *
 * `ControlClient` is the frozen adapter port; read-face tokens are added as an
 * optional capability, matching `PromptPreviewPort` and `RegistryViewPort`.
 * Tokens are opaque content manifest tokens (`b3s:` + base64url(BLAKE3(canonical
 * JSON manifest))), compared by exact string; there is no weak comparison and
 * no cross-face token equality requirement. The RPC face passes the server
 * token through for local invalidation; the REST face sends `ifNoneMatch` as a
 * quoted `If-None-Match` header and folds a matching 304 into `not-modified`
 * without a body; the in-memory adapter returns the core's fresh manifest token.
 */
import type { AgentReadPort } from './agent-read-port.ts'
import type { AgentResourceReadPort } from './agent-resource-read-port.ts'
import type { ControlClientOptions } from './client-contract/call-contract.ts'
import type { DiagnosticReadPort } from './diagnostic-read-port.ts'
import type { GroupAvailabilityPort } from './group-availability-port.ts'
import type { PreviewCapableControlClient } from './client-contract/preview.ts'
import type { PromptLineagePort } from './prompt-lineage-port.ts'
import type { PromptLineageView } from './prompt-lineage.ts'
import type { RegistryViewPort } from './registry-view-port.ts'
import type { ResourceWritePort } from './client-contract/resource-write-port.ts'
import type { RegistryView, RegistryViewQuery } from './registry-view.ts'
import type { ControlStatePayload } from './client-contract/read-contract.ts'

/** Per-call options of a token-aware read. */
export interface ReadTokenOptions extends ControlClientOptions {
  /**
   * Last seen server logical token (unquoted). REST sends it as the quoted
   * `If-None-Match` header; the RPC face never makes a conditional request and
   * returns a fresh answer with its `etag`; the in-memory adapter also returns
   * a fresh answer with its token.
   */
  readonly ifNoneMatch?: string | undefined
}

/** One token-aware read answer: a fresh value, or the unchanged token. */
export interface ReadTokenResultBase {
  readonly kind: 'fresh' | 'not-modified'
}

/** Fresh value plus its token. */
export interface FreshReadTokenResult<Value> extends ReadTokenResultBase {
  readonly kind: 'fresh'
  readonly value: Value
  readonly token: string
}

/** REST 304 answer: the token matched and no value is carried. */
export interface NotModifiedReadTokenResult extends ReadTokenResultBase {
  readonly kind: 'not-modified'
  readonly token: string
}

/** One token-aware read answer: a fresh value, or the unchanged token. */
export type ReadTokenResult<Value> = FreshReadTokenResult<Value> | NotModifiedReadTokenResult

/** Optional read-face capability on a `ControlClient`. */
export interface ReadTokenPort {
  /**
   * Read the `/state` `{cwd, scope}` basic config mapping with its content
   * manifest token.
   * @param options - scope, cancellation and optional prior token.
   * @returns a fresh state answer or REST not-modified.
   */
  readSnapshot(options?: ReadTokenOptions): Promise<ReadTokenResult<ControlStatePayload>>
  /**
   * Read one relation projection with its content manifest token.
   * @param query - the relation-projection query.
   * @param options - scope, cancellation and optional prior token.
   * @returns a fresh projection or REST not-modified.
   */
  readRegistryView(query: RegistryViewQuery, options?: ReadTokenOptions): Promise<ReadTokenResult<RegistryView>>
  /**
   * Read the prompt inheritance projection with its content manifest token.
   * @param options - scope, cancellation and optional prior token.
   * @returns a fresh projection or REST not-modified.
   */
  readPromptLineage(options?: ReadTokenOptions): Promise<ReadTokenResult<PromptLineageView>>
}

/**
 * A control client carrying every optional browser-safe capability: the full
 * capability intersection (`ControlClient` plus preview, registry view, prompt
 * lineage, agent reads, read tokens, group availability and resource writes). This is not the
 * structural guard; use `isReadTokenCapable` to test only the `ReadTokenPort`
 * capability.
 */
export type ReadTokenCapableControlClient = PreviewCapableControlClient & RegistryViewPort & PromptLineagePort & AgentReadPort & AgentResourceReadPort & DiagnosticReadPort & ReadTokenPort & GroupAvailabilityPort & ResourceWritePort

/**
 * Structural guard for the `ReadTokenPort` capability: true only when the three
 * token-aware read methods are functions. It says nothing about the other
 * optional capabilities or the frozen `ControlClient` member table.
 * @param client - any value to inspect.
 * @returns whether `client` structurally satisfies `ReadTokenPort`.
 */
export function isReadTokenCapable(client: unknown): client is ReadTokenPort {
  if (typeof client !== 'object' || client === null) return false
  const candidate = client as Partial<ReadTokenPort>
  return typeof candidate.readSnapshot === 'function'
    && typeof candidate.readRegistryView === 'function'
    && typeof candidate.readPromptLineage === 'function'
}
