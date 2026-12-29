/**
 * The control endpoint seam (#199): one host-agnostic handler shared by the
 * REST wire wrapper and the Typert RPC face. It owns no transport shape — it
 * takes the caller's business arguments plus a soft `cwd`, calls the control
 * core, and returns domain data. Failures keep the control domain shapes:
 * plan rejections and write reports are data; hard failures are the domain
 * errors the core throws. The three manifest read faces (`state`,
 * `registryView`, `promptLineage`) and the model detail read carry one
 * server-authoritative content
 * manifest token (`b3s:` + base64url(BLAKE3(canonical JSON manifest))); token
 * values are opaque data here, with HTTP quoting belonging to the wire. Read
 * resources generally return payloads without an `etag` (model detail carries
 * a content manifest token through `EndpointRead`); chunk payloads carry their
 * own chunk etag as data, and unknown entries / slots raise `ResourceNotFoundError`.
 */
import { isAbsolute } from 'node:path'

import { errorMessage, isAbortError, throwIfAborted } from './client-contract/client-errors.ts'
import { normalizeGroupSelectionRequest } from './model-group/index.ts'
import { planDirtyEdits } from './legacy-writes.ts'
import { manifestTokenOfModelDetail } from './read-manifest.ts'

import type { PromptPreviewResponse } from '../contract/index.ts'
import type { ControlCore } from './core.ts'
import type { PromptLineageView } from './prompt-lineage.ts'
import type {
  AgentCollectionPayload,
  AliasCollectionPayload,
  AssembliesPayload,
  ChunkPayload,
  FindingsPayload,
  ModelCollectionPayload,
  ModelDetailPayload,
  RegistryLayersPayload,
} from './client-contract/read-resources.ts'
import type { RegistryView, RegistryViewQuery } from './registry-view.ts'
import type { AgentChainReport } from './session.ts'
import type {
  DocumentEdit,
} from './document/types.ts'
import type {
  GroupAvailabilityApplyResult,
  GroupAvailabilityRequest,
  GroupAvailabilityWriteReport,
  GroupSelectionApplyResult,
  GroupSelectionPlan,
  GroupSelectionRequest,
  GroupSelectionWriteReport,
} from './model-group/index.ts'
import type { GroupSelectionStreamFrame } from './client-contract/group-selection-frames.ts'
import type { RegistryEdit } from './write-kernel/index.ts'
import type { ControlStatePayload } from './client-contract/read-contract.ts'
import type { ResourceWriteRepresentation, WritePlan, WriteRejection, WriteReport } from './write-kernel/index.ts'
import type { AgentDetailPayload, ComposedAgentDocument } from './document/index.ts'

/** Largest cwd accepted by the soft workspace scope boundary. */
export const MAX_CWD_LENGTH = 4096

/** One manifest read-face answer plus its server-authoritative content token (unquoted). */
export interface EndpointRead<Value> {
  readonly value: Value
  readonly etag: string
}

/** The prompt-preview port is not mounted on this host row. */
export class EndpointUnavailableError extends Error {
  constructor(message = 'the prompt preview read face is not mounted on this host row') {
    super(message)
    this.name = 'EndpointUnavailableError'
  }
}

/** One preview request handed to the injected read face. */
export interface ControlPreviewRequest {
  readonly agentName: string
  /** `null` means user-global; the resource route supplies a strict identity. */
  readonly cwd: string | null
  readonly scanId: number
  readonly signal?: AbortSignal | undefined
  /** Optional strict provider/origin identity used by the resource route (#258). */
  readonly identity?: { readonly providerId: string; readonly origin: string } | undefined
}

/** Structural mirror of the host prompt-preview port the handler consumes. */
export interface ControlPreviewPort {
  preview(request: ControlPreviewRequest): Promise<PromptPreviewResponse>
}

/** Per-call transport context; none of it is business input. */
export interface EndpointCallOptions {
  readonly signal?: AbortSignal | undefined
  /** Wire request scan token echoed by `invalidate` / `promptPreview`. */
  readonly scanId?: number | undefined
  /** Direct override of the handler-level preview port. */
  readonly preview?: ControlPreviewPort | undefined
}

/** Commit's domain answer: planning rejections stay data; only planned commits return a report. */
export interface CommitEndpointResultBase {
  readonly kind: 'plan-rejected' | 'report'
  readonly cwd: string | null
}

/** Planning refused at least one edit; nothing was written. */
export interface PlanRejectedEndpointResult extends CommitEndpointResultBase {
  readonly kind: 'plan-rejected'
  readonly rejections: readonly WriteRejection[]
}

/** The commit ran and produced a per-file write report. */
export interface ReportEndpointResult extends CommitEndpointResultBase {
  readonly kind: 'report'
  readonly report: WriteReport
  /**
   * Post-write thin resource representation for non-DELETE resource applies
   * (#293 / #307); absent for legacy commit, DELETE and write-stage failures.
   */
  readonly resource?: ResourceWriteRepresentation | undefined
}

/** Commit's domain answer: planning rejections stay data; only planned commits return a report. */
export type CommitEndpointResult = PlanRejectedEndpointResult | ReportEndpointResult

/** Resource write's domain answer (#261): stale base, plan rejections or an executed report. */
export type ResourceWriteEndpointResult = StalePlanEndpointResult | PlanRejectedEndpointResult | ReportEndpointResult

/** A resource write base no longer matches the read set; nothing was written. */
export interface StalePlanEndpointResult {
  readonly kind: 'stale-plan'
  readonly cwd: string | null
}

/** Payload of the `/state` read: the requested cwd plus the resolved scope. */
export type EndpointStatePayload = ControlStatePayload

/** Payload of a legacy compose document read. */
export interface EndpointComposePayload {
  readonly cwd: string | null
  readonly document: ComposedAgentDocument
}

/** Payload of a chain resolution answer. */
export interface EndpointChainPayload extends AgentChainReport {
  readonly cwd: string | null
}

/** Payload of a write-plan preview. */
export interface EndpointPlanPayload {
  readonly cwd: string | null
  readonly plan: WritePlan
}

/** Payload of a registry edit or commit report. */
export interface EndpointRegistryPayload {
  readonly cwd: string | null
  readonly report: WriteReport
}

/** Payload of an invalidation call. */
export interface EndpointInvalidatePayload {
  readonly ok: true
  readonly scanId: number
}

/** Payload of one group-selection plan/preview (#265). */
export interface EndpointGroupSelectionPlanPayload {
  readonly cwd: string | null
  readonly plan: GroupSelectionPlan
}

/** Payload of one unary group-selection apply (#265). */
export interface EndpointGroupSelectionApplyPayload {
  readonly cwd: string | null
  readonly result: GroupSelectionApplyResult
}

/** Payload of one unary group-availability apply (#266). */
export interface EndpointGroupAvailabilityApplyPayload {
  readonly cwd: string | null
  readonly result: GroupAvailabilityApplyResult
}

/** Unary RPC / wire success payload of one group-selection apply (#265). */
export interface GroupSelectionApplyPayload {
  readonly cwd: string | null
  readonly report: GroupSelectionWriteReport
}

/** Unary RPC / wire success payload of one group-availability apply (#266). */
export interface GroupAvailabilityApplyPayload {
  readonly cwd: string | null
  readonly report: GroupAvailabilityWriteReport
}

/** The one handler both wire faces call; every member mirrors a control operation. */
export interface ControlHandler {
  state(
    cwd: string | null | undefined,
    call?: EndpointCallOptions,
  ): Promise<EndpointRead<EndpointStatePayload>>
  registryView(
    query: RegistryViewQuery,
    cwd: string | null | undefined,
    call?: EndpointCallOptions,
  ): Promise<EndpointRead<RegistryView>>
  compose(
    agentName: string,
    cwd: string | null | undefined,
    call?: EndpointCallOptions,
  ): Promise<EndpointComposePayload>
  chain(
    agentName: string,
    cwd: string | null | undefined,
    call?: EndpointCallOptions,
  ): Promise<EndpointChainPayload>
  /** Resource-addressed chain report (#258): strict provider/origin/name identity. */
  agentChainReport(
    providerId: string,
    origin: string,
    agentName: string,
    cwd: string | null | undefined,
    call?: EndpointCallOptions,
  ): Promise<EndpointChainPayload>
  plan(
    edits: readonly DocumentEdit[],
    cwd: string | null | undefined,
    call?: EndpointCallOptions,
  ): Promise<EndpointPlanPayload>
  commit(
    edits: readonly DocumentEdit[],
    cwd: string | null | undefined,
    call?: EndpointCallOptions,
  ): Promise<CommitEndpointResult>
  registry(
    edit: RegistryEdit,
    cwd: string | null | undefined,
    call?: EndpointCallOptions,
  ): Promise<EndpointRegistryPayload>
  /** Clear one resolved scope's cache (soft cwd boundary; missing cwd = user-global). */
  invalidate(cwd: string | null | undefined, call?: EndpointCallOptions): Promise<EndpointInvalidatePayload>
  /** Legacy full clear: drop every registry cache entry, no scope filtering. */
  invalidateAll(call?: EndpointCallOptions): Promise<EndpointInvalidatePayload>
  promptPreview(
    agentName: string,
    cwd: string | null | undefined,
    call?: EndpointCallOptions,
  ): Promise<PromptPreviewResponse>
  /** Resource-addressed prompt preview (#258): strict provider/origin/name identity. */
  agentPromptPreview(
    providerId: string,
    origin: string,
    agentName: string,
    cwd: string | null | undefined,
    call?: EndpointCallOptions,
  ): Promise<PromptPreviewResponse>
  promptLineage(
    cwd: string | null | undefined,
    call?: EndpointCallOptions,
  ): Promise<EndpointRead<PromptLineageView>>
  listAgents(cwd: string | null | undefined, call?: EndpointCallOptions): Promise<AgentCollectionPayload>
  listModels(cwd: string | null | undefined, call?: EndpointCallOptions): Promise<ModelCollectionPayload>
  listAliases(cwd: string | null | undefined, call?: EndpointCallOptions): Promise<AliasCollectionPayload>
  agentDetail(
    providerId: string,
    origin: string,
    agentName: string,
    cwd: string | null | undefined,
    call?: EndpointCallOptions,
  ): Promise<AgentDetailPayload>
  modelDetail(
    modelName: string,
    cwd: string | null | undefined,
    call?: EndpointCallOptions,
  ): Promise<EndpointRead<ModelDetailPayload>>
  agentChunks(
    providerId: string,
    origin: string,
    agentName: string,
    cwd: string | null | undefined,
    call?: EndpointCallOptions,
  ): Promise<readonly ChunkPayload[]>
  modelChunks(modelName: string, cwd: string | null | undefined, call?: EndpointCallOptions): Promise<readonly ChunkPayload[]>
  agentChunk(
    providerId: string,
    origin: string,
    agentName: string,
    slot: number,
    cwd: string | null | undefined,
    call?: EndpointCallOptions,
  ): Promise<ChunkPayload>
  modelChunk(modelName: string, slot: number, cwd: string | null | undefined, call?: EndpointCallOptions): Promise<ChunkPayload>
  findings(cwd: string | null | undefined, call?: EndpointCallOptions): Promise<FindingsPayload>
  assemblies(cwd: string | null | undefined, call?: EndpointCallOptions): Promise<AssembliesPayload>
  registryLayers(cwd: string | null | undefined, call?: EndpointCallOptions): Promise<RegistryLayersPayload>
  /** Preview one agent document resource write; returns the plan with its read-set base. */
  planAgentWrite(
    providerId: string,
    origin: string,
    agentName: string,
    edits: readonly DocumentEdit[],
    cwd: string | null | undefined,
    call?: EndpointCallOptions,
  ): Promise<EndpointPlanPayload>
  /** Apply one agent document resource write under the single write lock. */
  applyAgentWrite(
    providerId: string,
    origin: string,
    agentName: string,
    edits: readonly DocumentEdit[],
    base: string | undefined,
    cwd: string | null | undefined,
    call?: EndpointCallOptions,
  ): Promise<ResourceWriteEndpointResult>
  /** Pure group-selection plan/preview (#265). */
  planGroupSelection(
    request: GroupSelectionRequest,
    cwd: string | null | undefined,
    call?: EndpointCallOptions,
  ): Promise<EndpointGroupSelectionPlanPayload>
  /** Unary group-selection apply (#265). */
  applyGroupSelection(
    request: GroupSelectionRequest,
    cwd: string | null | undefined,
    call?: EndpointCallOptions,
  ): Promise<EndpointGroupSelectionApplyPayload>
  /** Unary group-availability apply (#266): expanded to existing `setAvailable` edits. */
  applyGroupAvailability(
    request: GroupAvailabilityRequest,
    cwd: string | null | undefined,
    call?: EndpointCallOptions,
  ): Promise<EndpointGroupAvailabilityApplyPayload>
  /** Preview one model-entry resource write; returns the plan with its read-set base. */
  planModelWrite(
    modelName: string,
    edits: readonly RegistryEdit[],
    cwd: string | null | undefined,
    call?: EndpointCallOptions,
  ): Promise<EndpointPlanPayload>
  /** Apply one model-entry resource write under the single write lock. */
  applyModelWrite(
    modelName: string,
    edits: readonly RegistryEdit[],
    base: string | undefined,
    cwd: string | null | undefined,
    call?: EndpointCallOptions,
  ): Promise<ResourceWriteEndpointResult>
  /** Preview one alias resource write; returns the plan with its read-set base. */
  planAliasWrite(
    alias: string,
    edits: readonly RegistryEdit[],
    cwd: string | null | undefined,
    call?: EndpointCallOptions,
  ): Promise<EndpointPlanPayload>
  /** Apply one alias resource write under the single write lock. */
  applyAliasWrite(
    alias: string,
    edits: readonly RegistryEdit[],
    base: string | undefined,
    cwd: string | null | undefined,
    call?: EndpointCallOptions,
  ): Promise<ResourceWriteEndpointResult>
  /** Streamed RPC-only group-selection apply frames (accepted → committed → state). */
  streamGroupSelection(
    request: GroupSelectionRequest,
    cwd: string | null | undefined,
    call?: EndpointCallOptions,
  ): AsyncIterable<GroupSelectionStreamFrame>
}

/** Everything the handler is built over. */
export interface ControlHandlerDependencies {
  readonly core: ControlCore
  readonly preview?: ControlPreviewPort | undefined
  readonly nextScanId?: (() => number) | undefined
}

/**
 * The soft workspace boundary (#37 / ADR-0007): any missing, malformed or
 * non-absolute cwd degrades to user-global (`null`) instead of failing.
 */
export function normalizeEndpointCwd(value: unknown): string | null {
  if (typeof value !== 'string') return null
  if (value.length === 0 || value.length > MAX_CWD_LENGTH) return null
  if (value.includes('\0')) return null
  if (!isAbsolute(value)) return null
  return value
}

/** Create the host-agnostic control handler over one core and optional ports. */
export function createControlHandler(deps: ControlHandlerDependencies): ControlHandler {
  let localScanId = 0
  const nextScanId = deps.nextScanId ?? ((): number => {
    localScanId += 1
    return localScanId
  })

  const scanIdOf = (call: EndpointCallOptions | undefined): number => call?.scanId ?? nextScanId()
  const guard = (call: EndpointCallOptions | undefined): void => {
    throwIfAborted(call?.signal)
  }

  return {
    async state(cwd, call) {
      guard(call)
      const scope = normalizeEndpointCwd(cwd)
      const read = await deps.core.readState({ cwd: scope })
      return { value: read.value, etag: read.token }
    },

    async registryView(query, cwd, call) {
      guard(call)
      const scope = normalizeEndpointCwd(cwd)
      const read = await deps.core.readRegistryView(query, { cwd: scope })
      return { value: read.value, etag: read.token }
    },

    async compose(agentName, cwd, call) {
      guard(call)
      const scope = normalizeEndpointCwd(cwd)
      const document = await deps.core.compose(agentName, { cwd: scope })
      return { cwd: scope, document }
    },

    async chain(agentName, cwd, call) {
      guard(call)
      const scope = normalizeEndpointCwd(cwd)
      const { report, exhausted, healthObservation } = await deps.core.chainReport(agentName, { cwd: scope })
      return { cwd: scope, report, exhausted, healthObservation }
    },

    async agentChainReport(providerId, origin, agentName, cwd, call) {
      guard(call)
      const scope = normalizeEndpointCwd(cwd)
      const { report, exhausted, healthObservation } = await deps.core.chainReport(agentName, {
        cwd: scope,
        identity: { providerId, origin },
      })
      return { cwd: scope, report, exhausted, healthObservation }
    },

    async plan(edits, cwd, call) {
      guard(call)
      const scope = normalizeEndpointCwd(cwd)
      const plan = await planDirtyEdits(deps.core, edits, { cwd: scope })
      return { cwd: scope, plan }
    },

    async commit(edits, cwd, call) {
      guard(call)
      const scope = normalizeEndpointCwd(cwd)
      const plan = await planDirtyEdits(deps.core, edits, { cwd: scope })
      if (plan.rejections.length > 0) return { kind: 'plan-rejected', cwd: scope, rejections: plan.rejections }
      const report = await deps.core.commit(plan, { cwd: scope })
      return { kind: 'report', cwd: scope, report }
    },

    async registry(edit, cwd, call) {
      guard(call)
      const scope = normalizeEndpointCwd(cwd)
      const report = await deps.core.applyRegistryEdit(edit, { cwd: scope })
      return { cwd: scope, report }
    },

    async invalidate(cwd, call) {
      guard(call)
      const scope = normalizeEndpointCwd(cwd)
      await deps.core.invalidate({ cwd: scope })
      return { ok: true, scanId: scanIdOf(call) }
    },

    async invalidateAll(call) {
      guard(call)
      deps.core.invalidate()
      return { ok: true, scanId: scanIdOf(call) }
    },

    async promptPreview(agentName, cwd, call) {
      guard(call)
      const scope = normalizeEndpointCwd(cwd)
      const preview = call?.preview ?? deps.preview
      if (preview === undefined) throw new EndpointUnavailableError()
      return await preview.preview({
        agentName,
        cwd: scope,
        scanId: scanIdOf(call),
        signal: call?.signal,
      })
    },

    async agentPromptPreview(providerId, origin, agentName, cwd, call) {
      guard(call)
      const scope = normalizeEndpointCwd(cwd)
      const preview = call?.preview ?? deps.preview
      if (preview === undefined) throw new EndpointUnavailableError()
      return await preview.preview({
        agentName,
        cwd: scope,
        scanId: scanIdOf(call),
        signal: call?.signal,
        identity: { providerId, origin },
      })
    },

    async promptLineage(cwd, call) {
      guard(call)
      const scope = normalizeEndpointCwd(cwd)
      const read = await deps.core.readPromptLineage({ cwd: scope })
      return { value: read.value, etag: read.token }
    },

    async listAgents(cwd, call) {
      guard(call)
      return await deps.core.listAgents({ cwd: normalizeEndpointCwd(cwd) })
    },

    async listModels(cwd, call) {
      guard(call)
      return await deps.core.listModels({ cwd: normalizeEndpointCwd(cwd) })
    },

    async listAliases(cwd, call) {
      guard(call)
      return await deps.core.listAliases({ cwd: normalizeEndpointCwd(cwd) })
    },

    async agentDetail(providerId, origin, agentName, cwd, call) {
      guard(call)
      return await deps.core.agentDetail(providerId, origin, agentName, { cwd: normalizeEndpointCwd(cwd) })
    },

    async modelDetail(modelName, cwd, call) {
      guard(call)
      const value = await deps.core.modelDetail(modelName, { cwd: normalizeEndpointCwd(cwd) })
      return { value, etag: manifestTokenOfModelDetail(value) }
    },

    async agentChunks(providerId, origin, agentName, cwd, call) {
      guard(call)
      return await deps.core.agentChunks(providerId, origin, agentName, { cwd: normalizeEndpointCwd(cwd) })
    },

    async modelChunks(modelName, cwd, call) {
      guard(call)
      return await deps.core.modelChunks(modelName, { cwd: normalizeEndpointCwd(cwd) })
    },

    async agentChunk(providerId, origin, agentName, slot, cwd, call) {
      guard(call)
      return await deps.core.agentChunk(providerId, origin, agentName, slot, { cwd: normalizeEndpointCwd(cwd) })
    },

    async modelChunk(modelName, slot, cwd, call) {
      guard(call)
      return await deps.core.modelChunk(modelName, slot, { cwd: normalizeEndpointCwd(cwd) })
    },

    async findings(cwd, call) {
      guard(call)
      return await deps.core.findings({ cwd: normalizeEndpointCwd(cwd) })
    },

    async assemblies(cwd, call) {
      guard(call)
      return await deps.core.assemblies({ cwd: normalizeEndpointCwd(cwd) })
    },

    async registryLayers(cwd, call) {
      guard(call)
      return await deps.core.registryLayers({ cwd: normalizeEndpointCwd(cwd) })
    },

    async planAgentWrite(providerId, origin, agentName, edits, cwd, call) {
      guard(call)
      const scope = normalizeEndpointCwd(cwd)
      const plan = await deps.core.planResource({
        resource: { kind: 'agent', name: agentName },
        edits,
        identity: { providerId, origin },
      }, { cwd: scope })
      return { cwd: scope, plan }
    },

    async applyAgentWrite(providerId, origin, agentName, edits, base, cwd, call) {
      guard(call)
      const scope = normalizeEndpointCwd(cwd)
      const outcome = await deps.core.applyResourcePlan({
        resource: { kind: 'agent', name: agentName },
        edits,
        ...(base === undefined ? {} : { base }),
        identity: { providerId, origin },
      }, { cwd: scope })
      return resourceWriteResultOf(scope, outcome)
    },

    async planModelWrite(modelName, edits, cwd, call) {
      guard(call)
      const scope = normalizeEndpointCwd(cwd)
      const plan = await deps.core.planResource({
        resource: { kind: 'model', name: modelName },
        edits,
      }, { cwd: scope })
      return { cwd: scope, plan }
    },

    async applyModelWrite(modelName, edits, base, cwd, call) {
      guard(call)
      const scope = normalizeEndpointCwd(cwd)
      const outcome = await deps.core.applyResourcePlan({
        resource: { kind: 'model', name: modelName },
        edits,
        ...(base === undefined ? {} : { base }),
      }, { cwd: scope })
      return resourceWriteResultOf(scope, outcome)
    },

    async planAliasWrite(alias, edits, cwd, call) {
      guard(call)
      const scope = normalizeEndpointCwd(cwd)
      const plan = await deps.core.planResource({
        resource: { kind: 'alias', name: alias },
        edits,
      }, { cwd: scope })
      return { cwd: scope, plan }
    },

    async applyAliasWrite(alias, edits, base, cwd, call) {
      guard(call)
      const scope = normalizeEndpointCwd(cwd)
      const outcome = await deps.core.applyResourcePlan({
        resource: { kind: 'alias', name: alias },
        edits,
        ...(base === undefined ? {} : { base }),
      }, { cwd: scope })
      return resourceWriteResultOf(scope, outcome)
    },

    async planGroupSelection(request, cwd, call) {
      guard(call)
      const scope = cwd === undefined ? normalizeEndpointCwd(request.cwd) : normalizeEndpointCwd(cwd)
      const plan = await deps.core.planGroupSelection(request, { cwd: scope, signal: call?.signal })
      return { cwd: scope, plan }
    },

    async applyGroupSelection(request, cwd, call) {
      guard(call)
      const scope = cwd === undefined ? normalizeEndpointCwd(request.cwd) : normalizeEndpointCwd(cwd)
      const result = await deps.core.applyGroupSelection(request, { cwd: scope, signal: call?.signal })
      return { cwd: scope, result }
    },

    async applyGroupAvailability(request, cwd, call) {
      guard(call)
      const scope = cwd === undefined ? normalizeEndpointCwd(request.cwd) : normalizeEndpointCwd(cwd)
      const result = await deps.core.applyGroupAvailability(request, { cwd: scope, signal: call?.signal })
      return { cwd: scope, result }
    },

    async *streamGroupSelection(request, cwd, call) {
      guard(call)
      const scope = cwd === undefined ? normalizeEndpointCwd(request.cwd) : normalizeEndpointCwd(cwd)
      const normalized = normalizeGroupSelectionRequest(request)
      yield {
        kind: 'accepted',
        cwd: scope,
        group: normalized.group,
        layer: normalized.layer,
        operation: normalized.operation,
        ...(normalized.entry === undefined ? {} : { entry: normalized.entry }),
        ...(normalized.base === undefined ? {} : { base: normalized.base }),
      }
      try {
        const result = await deps.core.applyGroupSelection(request, { cwd: scope, signal: call?.signal })
        if (result.kind === 'report' && result.report.changed) {
          yield {
            kind: 'committed',
            cwd: scope,
            group: normalized.group,
            layer: normalized.layer,
            operation: normalized.operation,
            report: result.report,
          }
        }
        const report = result.kind === 'report' ? result.report : undefined
        yield {
          kind: 'state',
          cwd: scope,
          group: normalized.group,
          layer: normalized.layer,
          operation: normalized.operation,
          result,
          ...(report === undefined ? {} : { report }),
          ...(report?.selection === undefined ? {} : { selection: report.selection }),
          ...(report?.resolution === undefined ? {} : { resolution: report.resolution }),
          ...(report?.unchanged === undefined ? {} : { unchanged: true }),
        }
      } catch (error) {
        if (isAbortError(error)) throw error
        const message = errorMessage(error)
        yield {
          kind: 'state',
          cwd: scope,
          group: normalized.group,
          layer: normalized.layer,
          operation: normalized.operation,
          result: { kind: 'error', code: 'internal', message },
          error: { code: 'internal', message },
        }
      }
    },
  }
}

/** Normalize the core's resource apply answer into the endpoint result union. */
function resourceWriteResultOf(scope: string | null, outcome: Awaited<ReturnType<ControlCore['applyResourcePlan']>>): ResourceWriteEndpointResult {
  if (outcome.kind === 'stale-plan') return { kind: 'stale-plan', cwd: scope }
  if (outcome.kind === 'plan-rejected') return { kind: 'plan-rejected', cwd: scope, rejections: outcome.rejections }
  return {
    kind: 'report',
    cwd: scope,
    report: outcome.report,
    ...(outcome.resource === undefined ? {} : { resource: outcome.resource }),
  }
}
