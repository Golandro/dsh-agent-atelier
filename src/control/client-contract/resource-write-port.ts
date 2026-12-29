/**
 * Optional single-entity resource write capability of the browser control
 * client (#228 / #261).
 *
 * `ControlClient` stays frozen; the resource write face is an intersecting
 * optional capability implemented by the memory, HTTP and RPC adapters. The
 * adapters normalize the REST resource representation and the RPC
 * `WriteReport` into one face-neutral outcome: the updated resource
 * representation (absent for a 204 deletion) plus the net-zero `unchanged`
 * flag. Clients never compute prompt digests and never assemble entries;
 * `entryETag` / `chunks` / report digests are passed through from the server.
 *
 * `plan*` previews a write (never writes) and returns the resource plan
 * including the opaque read-set `base`; `apply*` writes and rejects with the
 * shared `ControlClientError` on stale plan, plan rejection or write failure.
 * The HTTP adapter chooses PATCH / POST / DELETE from the resource kind and
 * edit kinds so all three adapters expose the same write semantics.
 */
import { methodSliceOf } from './structural-slice.ts'

import type { AliasDefinition } from '../../contract/index.ts'
import type { ControlClientOptions } from './call-contract.ts'
import type { AgentResource, AgentResourceIdentity, ModelResource } from './read-resources.ts'
import type { DocumentEdit } from '../document/types.ts'
import type { RegistryEdit } from '../write-kernel/registry-edit-contract.ts'
import type { WritePlan, WriteReport } from '../write-kernel/write-contract.ts'

/** Split path segment encoder used by the HTTP adapter for resource identities. */
export function encodeResourcePathSegment(segment: string): string {
  return encodeURIComponent(segment)
}

/** Per-call options of a resource write plan or apply. */
export interface ResourceWriteOptions extends ControlClientOptions {
  /**
   * Opaque plan base returned by a `plan*` call. When present the server
   * checks it before planning rejections and answers 409 `stale-plan` with
   * zero writes and no report when it no longer matches the read set. Plan
   * previews themselves never accept or validate a base.
   */
  readonly base?: string | undefined
}

/** HTTP verb a resource write maps onto, derived from the resource and edit kinds. */
export type ResourceWriteMethod = 'PATCH' | 'POST' | 'DELETE'

/**
 * Face-neutral answer of one applied resource write (#293 / #307). A
 * discriminated union: 200/201 always carries the thin resource representation
 * (including net-zero `unchanged: true` writes), while 204 is a real deletion
 * with no representation and `unchanged: false`.
 */
export type ResourceWriteOutcome<Resource> =
  | {
      /** 200 modified or 201 created. */
      readonly status: 200 | 201
      /** Updated thin resource representation from the server's post-write read. */
      readonly resource: Resource
      /** True for a net-zero / zero-write success (`unchanged: true`). */
      readonly unchanged: boolean
    }
  | {
      /** 204 deleted; never carries a representation. */
      readonly status: 204
      readonly resource?: undefined
      readonly unchanged: false
    }

/**
 * Derive the REST verb and resulting status from the resource kind and edits:
 * deletion edits use DELETE (204), creation edits use POST (201), everything
 * else modifies with PATCH (200). Agents only support modification.
 */
export function resourceWriteMethodOf(kind: 'agent' | 'model' | 'alias', edits: readonly (DocumentEdit | RegistryEdit)[]): ResourceWriteMethod {
  if (kind === 'agent') return 'PATCH'
  if (kind === 'model') {
    if (edits.some((edit) => edit.kind === 'deleteModel')) return 'DELETE'
    if (edits.some((edit) => edit.kind === 'addModel')) return 'POST'
    return 'PATCH'
  }
  if (edits.some((edit) => edit.kind === 'deleteAlias')) return 'DELETE'
  if (edits.some((edit) => edit.kind === 'addAlias')) return 'POST'
  return 'PATCH'
}

/** Success status of one resource write verb. */
export function resourceWriteStatusOf(method: ResourceWriteMethod): 200 | 201 | 204 {
  if (method === 'POST') return 201
  if (method === 'DELETE') return 204
  return 200
}

/** Net-zero / zero-write predicate over a resource write report's result rows. */
export function resourceWriteUnchanged(report: WriteReport): boolean {
  return report.results.every((row) => row.ok && row.unchanged === true)
}

/** Assemble one face-neutral resource write outcome under the #293 union rules. */
export function resourceWriteOutcomeOf<Resource>(
  status: 200 | 201,
  resource: Resource,
  unchanged: boolean,
): Extract<ResourceWriteOutcome<Resource>, { readonly status: 200 | 201 }>
export function resourceWriteOutcomeOf<Resource>(
  status: 204,
  resource?: undefined,
  unchanged?: false,
): Extract<ResourceWriteOutcome<Resource>, { readonly status: 204 }>
export function resourceWriteOutcomeOf<Resource>(
  status: 200 | 201 | 204,
  resource?: Resource | undefined,
  unchanged?: boolean,
): ResourceWriteOutcome<Resource> {
  if (status === 204) return { status, unchanged: false }
  if (resource === undefined) {
    throw new Error('resource write outcome 200/201 requires a resource representation')
  }
  return { status, resource, unchanged: unchanged === true }
}

/** Optional single-entity resource write capability on a `ControlClient`. */
export interface ResourceWritePort {
  /** Preview one agent-document resource write; returns the plan with its opaque `base`. */
  planAgentWrite(target: AgentResourceIdentity, edits: readonly DocumentEdit[], options?: ResourceWriteOptions): Promise<WritePlan>
  /** Apply one agent-document resource write; 200 with the updated agent representation. */
  applyAgentWrite(target: AgentResourceIdentity, edits: readonly DocumentEdit[], options?: ResourceWriteOptions): Promise<ResourceWriteOutcome<AgentResource>>
  /** Preview one model-entry resource write; returns the plan with its opaque `base`. */
  planModelWrite(modelName: string, edits: readonly RegistryEdit[], options?: ResourceWriteOptions): Promise<WritePlan>
  /** Apply one model-entry resource write (PATCH 200, POST create 201, DELETE 204). */
  applyModelWrite(modelName: string, edits: readonly RegistryEdit[], options?: ResourceWriteOptions): Promise<ResourceWriteOutcome<ModelResource>>
  /** Preview one alias resource write; returns the plan with its opaque `base`. */
  planAliasWrite(alias: string, edits: readonly RegistryEdit[], options?: ResourceWriteOptions): Promise<WritePlan>
  /** Apply one alias resource write (PATCH 200, POST create 201, DELETE 204). */
  applyAliasWrite(alias: string, edits: readonly RegistryEdit[], options?: ResourceWriteOptions): Promise<ResourceWriteOutcome<AliasDefinition>>
}

/**
 * Structural guard for the `ResourceWritePort` capability: true only when all
 * six single-entity resource write methods are functions. It says nothing
 * about the frozen `ControlClient` member table or the other optional
 * capabilities.
 */
export function isResourceWriteCapable(client: unknown): client is ResourceWritePort {
  return methodSliceOf<ResourceWritePort>(client, [
    'planAgentWrite',
    'applyAgentWrite',
    'planModelWrite',
    'applyModelWrite',
    'planAliasWrite',
    'applyAliasWrite',
  ]) !== undefined
}
