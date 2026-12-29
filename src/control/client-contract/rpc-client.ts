/**
 * The RPC adapter of the browser control client port (#200 / #255).
 *
 * Browser-safe by construction: it has no runtime host-package import and
 * receives the Client Remote service instance from the connector. The remote
 * namespace is read through the structural slice below, so the control matrix
 * stays free of `@deepseek-ai/*` imports. Every call folds the Remote result
 * branch back onto `ControlClientError` reject semantics; cancellation is the
 * shared `AbortError`. Manifest read answers pass the server content token
 * through as `etag` data; there is no HTTP conditional semantics on this face.
 */
import {
  abortError,
  ControlClientError,
  errorMessage,
  groupAvailabilityResultOrThrow,
  groupSelectionResultError,
  groupSelectionResultOrThrow,
  isAbortError,
  reportOrThrow,
  throwIfAborted,
} from './client-errors.ts'
import { previewViewOf } from './preview.ts'
import { composeControlSnapshot } from './read-resources.ts'
import {
  resourceWriteMethodOf,
  resourceWriteStatusOf,
  resourceWriteUnchanged,
} from './resource-write-port.ts'

import type { ControlClientOptions } from './call-contract.ts'
import type { ControlClientWithCapabilities } from './capabilities.ts'
import type {
  EndpointChainPayload,
  EndpointComposePayload,
  EndpointGroupSelectionPlanPayload,
  EndpointInvalidatePayload,
  EndpointPlanPayload,
  EndpointRegistryPayload,
  EndpointStatePayload,
  GroupAvailabilityApplyPayload,
  GroupSelectionApplyPayload,
} from '../endpoint.ts'
import type { PromptLineageView } from '../prompt-lineage.ts'
import type {
  AgentCollectionPayload,
  AgentResource,
  AgentResourceIdentity,
  AliasCollectionPayload,
  AssembliesPayload,
  ChunkPayload,
  FindingsPayload,
  ModelCollectionPayload,
  ModelDetailPayload,
  ModelResource,
  RegistryLayersPayload,
} from './read-resources.ts'
import type { ReadTokenOptions, ReadTokenResult } from './read-token-port.ts'
import type { GroupSelectionApplyOptions } from './group-selection-port.ts'
import type { ResourceWriteOptions } from './resource-write-port.ts'
import type { RegistryView, RegistryViewQuery } from '../registry-view.ts'
import type { AgentDetailPayload } from '../document/index.ts'
import type { DocumentEdit } from '../document/types.ts'
import type {
  ControlSnapshot,
  ControlStatePayload,
} from './read-contract.ts'
import type {
  GroupAvailabilityRequest,
  GroupAvailabilityWriteReport,
  GroupSelectionApplyResult,
  GroupSelectionPlan,
  GroupSelectionRequest,
  GroupSelectionStreamFrame,
  GroupSelectionWriteReport,
} from '../group-write-contract.ts'
import type { GroupSelectionOperationKind } from '../group-operation.ts'
import type { RegistryEdit } from '../registry-edit-contract.ts'
import type { WriteRejection, WriteReport } from '../write-contract.ts'
import type { AliasDefinition, PromptPreviewResponse } from '../../contract/index.ts'

/** npm package owning the agent-atelier Remote methods. */
export const AGENT_ATELIER_RPC_PACKAGE = 'dsh-agent-atelier'
/** Wire namespace of the agent-atelier Remote methods. */
export const AGENT_ATELIER_RPC_NAMESPACE = 'agent-atelier'
/** Service key owning the Remote methods on the host row. */
export const AGENT_ATELIER_RPC_SERVICE = 'agentControlEndpoint'

/** Structural Remote failure carried by a non-ok RPC result. */
export interface RpcControlFailure {
  readonly code: string
  readonly message: string
  readonly details?: unknown
}

/** Structural Remote result returned by the Client Remote service. */
export interface RpcControlResultBase {
  readonly ok: boolean
}

/** Successful Remote answer carrying the value. */
export interface RpcControlSuccess<Value> extends RpcControlResultBase {
  readonly ok: true
  readonly value: Value
}

/** Failed Remote answer carrying the structural failure. */
export interface RpcControlFailureResult extends RpcControlResultBase {
  readonly ok: false
  readonly error: RpcControlFailure
}

/** Structural Remote result returned by the Client Remote service. */
export type RpcControlResult<Value> = RpcControlSuccess<Value> | RpcControlFailureResult

/** Payload of an RPC chain call: the same shape as the endpoint's chain answer. */
export interface RpcChainPayload extends EndpointChainPayload {}

/** One manifest read-face RPC answer plus its unquoted content token data field. */
export interface RpcEndpointRead<Value> {
  readonly value: Value
  readonly etag: string
}

/** Structural slice of the agent-atelier Remote namespace. */
export interface AgentAtelierRpcNamespace {
  snapshot(
    cwd?: string | null,
    signal?: AbortSignal,
  ): Promise<RpcControlResult<RpcEndpointRead<EndpointStatePayload>>>
  registryView(
    space: RegistryViewQuery['space'],
    kind: RegistryViewQuery['kind'],
    text?: string,
    onlyIssues?: boolean,
    sort?: RegistryViewQuery['sort'],
    direction?: RegistryViewQuery['direction'],
    cwd?: string | null,
    signal?: AbortSignal,
  ): Promise<RpcControlResult<RpcEndpointRead<RegistryView>>>
  compose(
    agentName: string,
    cwd?: string | null,
    signal?: AbortSignal,
  ): Promise<RpcControlResult<EndpointComposePayload>>
  chain(
    agentName: string,
    cwd?: string | null,
    signal?: AbortSignal,
  ): Promise<RpcControlResult<RpcChainPayload>>
  agentChainReport(
    providerId: string,
    origin: string,
    agentName: string,
    cwd?: string | null,
    signal?: AbortSignal,
  ): Promise<RpcControlResult<RpcChainPayload>>
  plan(
    edits: readonly DocumentEdit[],
    cwd?: string | null,
    signal?: AbortSignal,
  ): Promise<RpcControlResult<EndpointPlanPayload>>
  commit(
    edits: readonly DocumentEdit[],
    cwd?: string | null,
    signal?: AbortSignal,
  ): Promise<RpcControlResult<EndpointRegistryPayload>>
  applyRegistryEdit(
    edit: RegistryEdit,
    cwd?: string | null,
    signal?: AbortSignal,
  ): Promise<RpcControlResult<EndpointRegistryPayload>>
  invalidate(cwd?: string | null, signal?: AbortSignal): Promise<RpcControlResult<EndpointInvalidatePayload>>
  promptPreview(
    agentName: string,
    cwd?: string | null,
    signal?: AbortSignal,
  ): Promise<RpcControlResult<PromptPreviewResponse>>
  agentPromptPreview(
    providerId: string,
    origin: string,
    agentName: string,
    cwd?: string | null,
    signal?: AbortSignal,
  ): Promise<RpcControlResult<PromptPreviewResponse>>
  promptLineage(
    cwd?: string | null,
    signal?: AbortSignal,
  ): Promise<RpcControlResult<RpcEndpointRead<PromptLineageView>>>
  listAgents(cwd?: string | null, signal?: AbortSignal): Promise<RpcControlResult<AgentCollectionPayload>>
  listModels(cwd?: string | null, signal?: AbortSignal): Promise<RpcControlResult<ModelCollectionPayload>>
  listAliases(cwd?: string | null, signal?: AbortSignal): Promise<RpcControlResult<AliasCollectionPayload>>
  agentDetail(
    providerId: string,
    origin: string,
    agentName: string,
    cwd?: string | null,
    signal?: AbortSignal,
  ): Promise<RpcControlResult<AgentDetailPayload>>
  modelDetail(
    modelName: string,
    cwd?: string | null,
    signal?: AbortSignal,
  ): Promise<RpcControlResult<RpcEndpointRead<ModelDetailPayload>>>
  agentChunk(
    providerId: string,
    origin: string,
    agentName: string,
    slot: number,
    cwd?: string | null,
    signal?: AbortSignal,
  ): Promise<RpcControlResult<ChunkPayload>>
  modelChunk(modelName: string, slot: number, cwd?: string | null, signal?: AbortSignal): Promise<RpcControlResult<ChunkPayload>>
  agentChunks(
    providerId: string,
    origin: string,
    agentName: string,
    cwd?: string | null,
    signal?: AbortSignal,
  ): Promise<RpcControlResult<readonly ChunkPayload[]>>
  modelChunks(modelName: string, cwd?: string | null, signal?: AbortSignal): Promise<RpcControlResult<readonly ChunkPayload[]>>
  findings(cwd?: string | null, signal?: AbortSignal): Promise<RpcControlResult<FindingsPayload>>
  assemblies(cwd?: string | null, signal?: AbortSignal): Promise<RpcControlResult<AssembliesPayload>>
  registryLayers(cwd?: string | null, signal?: AbortSignal): Promise<RpcControlResult<RegistryLayersPayload>>
  planAgentWrite(
    providerId: string,
    origin: string,
    agentName: string,
    edits: readonly DocumentEdit[],
    cwd?: string | null,
    signal?: AbortSignal,
  ): Promise<RpcControlResult<EndpointPlanPayload>>
  applyAgentWrite(
    providerId: string,
    origin: string,
    agentName: string,
    edits: readonly DocumentEdit[],
    base?: string,
    cwd?: string | null,
    signal?: AbortSignal,
  ): Promise<RpcControlResult<EndpointRegistryPayload>>
  planGroupSelection(
    request: GroupSelectionRequest,
    cwd?: string | null,
    signal?: AbortSignal,
  ): Promise<RpcControlResult<EndpointGroupSelectionPlanPayload>>
  applyGroupSelection(
    request: GroupSelectionRequest,
    cwd?: string | null,
    signal?: AbortSignal,
  ):
    | Promise<RpcControlResult<GroupSelectionApplyPayload>>
    | AsyncIterable<GroupSelectionStreamFrame>
    | AsyncIterable<RpcControlResult<GroupSelectionApplyPayload>>
    | AsyncIterable<GroupSelectionStreamFrame | RpcControlResult<GroupSelectionApplyPayload>>
  applyGroupAvailability(
    request: GroupAvailabilityRequest,
    cwd?: string | null,
    signal?: AbortSignal,
  ): Promise<RpcControlResult<GroupAvailabilityApplyPayload>>
  planModelWrite(
    modelName: string,
    edits: readonly RegistryEdit[],
    cwd?: string | null,
    signal?: AbortSignal,
  ): Promise<RpcControlResult<EndpointPlanPayload>>
  applyModelWrite(
    modelName: string,
    edits: readonly RegistryEdit[],
    base?: string,
    cwd?: string | null,
    signal?: AbortSignal,
  ): Promise<RpcControlResult<EndpointRegistryPayload>>
  planAliasWrite(
    alias: string,
    edits: readonly RegistryEdit[],
    cwd?: string | null,
    signal?: AbortSignal,
  ): Promise<RpcControlResult<EndpointPlanPayload>>
  applyAliasWrite(
    alias: string,
    edits: readonly RegistryEdit[],
    base?: string,
    cwd?: string | null,
    signal?: AbortSignal,
  ): Promise<RpcControlResult<EndpointRegistryPayload>>
}

/** Structural slice of the Client Remote service the connector passes in. */
export interface AgentAtelierRpcRemote {
  readonly 'agent-atelier'?: AgentAtelierRpcNamespace | undefined
}

/** Construction options of the RPC control client. */
export interface RpcControlClientOptions {
  /** The browser Client Remote service (or an object resolving its namespace). */
  readonly remote: AgentAtelierRpcRemote
  /** Workspace root sent with calls; host default applies when omitted. */
  readonly cwd?: string | undefined
}

type JsonRecord = Record<string, unknown>

/** The RPC adapter: one `ControlClient` over the shared endpoint handler. */
export function createRpcControlClient(options: RpcControlClientOptions): ControlClientWithCapabilities {
  const scopeOf = (call: ControlClientOptions | undefined): string | undefined => call?.cwd ?? options.cwd

  async function invoke<Value>(
    action: (namespace: AgentAtelierRpcNamespace, cwd: string | undefined, signal: AbortSignal | undefined) => Promise<RpcControlResult<Value>>,
    call: ControlClientOptions | undefined,
  ): Promise<Value> {
    const signal = call?.signal
    throwIfAborted(signal)
    const namespace = options.remote[AGENT_ATELIER_RPC_NAMESPACE]
    if (namespace === undefined) {
      throw new ControlClientError(503, 'unavailable', 'the agent-atelier RPC namespace is not mounted')
    }
    try {
      const result = await action(namespace, scopeOf(call), signal)
      if (signal?.aborted === true) throw abortError()
      if (typeof result !== 'object' || result === null || typeof result.ok !== 'boolean') {
        throw new ControlClientError(500, 'internal', 'control RPC returned an invalid result')
      }
      if (result.ok) return result.value
      throw controlErrorOf(result.error)
    } catch (error) {
      if (error instanceof ControlClientError) throw error
      if (isAbortError(error)) throw abortError()
      if (signal?.aborted === true) throw abortError()
      if (isRpcFailure(error)) throw controlErrorOf(error)
      throw new ControlClientError(500, 'internal', errorMessage(error))
    }
  }

  async function freshState(call: ReadTokenOptions | undefined): Promise<Extract<ReadTokenResult<ControlStatePayload>, { kind: 'fresh' }>> {
    const read = await invoke((namespace, cwd, signal) => namespace.snapshot(cwd, signal), call)
    return { kind: 'fresh', value: read.value, token: read.etag }
  }

  async function freshRegistryView(
    query: RegistryViewQuery,
    call: ReadTokenOptions | undefined,
  ): Promise<Extract<ReadTokenResult<RegistryView>, { kind: 'fresh' }>> {
    const read = await invoke((namespace, cwd, signal) => namespace.registryView(
      query.space,
      query.kind,
      query.text,
      query.onlyIssues,
      query.sort,
      query.direction,
      cwd,
      signal,
    ), call)
    return { kind: 'fresh', value: read.value, token: read.etag }
  }

  async function freshPromptLineage(call: ReadTokenOptions | undefined): Promise<Extract<ReadTokenResult<PromptLineageView>, { kind: 'fresh' }>> {
    const read = await invoke((namespace, cwd, signal) => namespace.promptLineage(cwd, signal), call)
    return { kind: 'fresh', value: read.value, token: read.etag }
  }

  async function composedSnapshot(call: ControlClientOptions | undefined): Promise<ControlSnapshot> {
    const state = await invoke((namespace, cwd, signal) => namespace.snapshot(cwd, signal), call)
    const [agents, models, aliases, findings, assemblies, registryLayers, promptLineage] = await Promise.all([
      invoke((namespace, cwd, signal) => namespace.listAgents(cwd, signal), call),
      invoke((namespace, cwd, signal) => namespace.listModels(cwd, signal), call),
      invoke((namespace, cwd, signal) => namespace.listAliases(cwd, signal), call),
      invoke((namespace, cwd, signal) => namespace.findings(cwd, signal), call),
      invoke((namespace, cwd, signal) => namespace.assemblies(cwd, signal), call),
      invoke((namespace, cwd, signal) => namespace.registryLayers(cwd, signal), call),
      invoke((namespace, cwd, signal) => namespace.promptLineage(cwd, signal), call),
    ])
    return composeControlSnapshot({
      state: state.value,
      agents,
      models,
      aliases,
      findings,
      assemblies,
      registryLayers,
      promptLineage: promptLineage.value,
    })
  }

  interface GroupSelectionMeta {
    readonly group: string
    readonly layer: string
    readonly operation: GroupSelectionOperationKind
    readonly entry?: string
  }

  function groupSelectionMetaOf(request: GroupSelectionRequest): GroupSelectionMeta {
    const operation = typeof request.operation === 'string' ? request.operation : request.operation.kind
    const innerEntry = typeof request.operation === 'object' ? request.operation.entry : undefined
    const entry = innerEntry ?? request.entry
    return {
      group: request.group,
      layer: request.layer,
      operation,
      ...(entry === undefined ? {} : { entry }),
    }
  }

  async function planGroupSelection(request: GroupSelectionRequest, call?: ControlClientOptions): Promise<GroupSelectionPlan> {
    const cwd = call?.cwd ?? options.cwd ?? request.cwd
    const payload = await invoke(
      (namespace, mountedCwd, signal) => namespace.planGroupSelection(request, cwd ?? mountedCwd, signal),
      call,
    )
    if (typeof payload !== 'object' || payload === null || typeof payload.plan !== 'object' || payload.plan === null) {
      throw new ControlClientError(500, 'internal', 'control RPC planGroupSelection returned an invalid payload')
    }
    const plan = payload.plan as Partial<GroupSelectionPlan>
    if (typeof plan.base !== 'string' || plan.base.length === 0 || !Array.isArray(plan.rejections)) {
      throw new ControlClientError(500, 'internal', 'control RPC planGroupSelection returned an invalid plan')
    }
    return plan as GroupSelectionPlan
  }

  async function applyGroupSelection(
    request: GroupSelectionRequest,
    call?: GroupSelectionApplyOptions,
  ): Promise<GroupSelectionWriteReport> {
    const signal = call?.signal
    throwIfAborted(signal)
    const namespace = options.remote[AGENT_ATELIER_RPC_NAMESPACE]
    if (namespace === undefined) {
      throw new ControlClientError(503, 'unavailable', 'the agent-atelier RPC namespace is not mounted')
    }
    const cwd = call?.cwd ?? options.cwd ?? request.cwd
    const wantsStream = call?.mode === 'stream' || request.mode === 'stream'
    const outgoing: GroupSelectionRequest = call?.mode === 'stream' && request.mode === undefined
      ? { ...request, mode: 'stream' }
      : request
    const meta = groupSelectionMetaOf(outgoing)
    let acceptedSent = false
    const emit = (frame: GroupSelectionStreamFrame): void => {
      if (!wantsStream) return
      call?.onFrame?.(frame)
    }
    const emitAccepted = (): void => {
      if (!wantsStream || acceptedSent) return
      acceptedSent = true
      emit({
        kind: 'accepted',
        cwd: cwd ?? null,
        ...meta,
        ...(outgoing.base === undefined ? {} : { base: outgoing.base }),
      })
    }
    const errorFromControl = (error: ControlClientError, cwdEcho: string | null): ControlClientError => {
      if (wantsStream) {
        emitAccepted()
        const result: GroupSelectionApplyResult | { readonly kind: 'error'; readonly code: string; readonly message: string } =
          error.code === 'stale-plan'
            ? { kind: 'stale-plan' }
            : error.code === 'edit-rejected'
              ? { kind: 'plan-rejected', rejections: error.rejections ?? [] }
              : error.report !== undefined && isGroupSelectionReport(error.report)
                ? { kind: 'report', report: error.report }
                : { kind: 'error', code: error.code, message: error.message }
        const report = error.report !== undefined && isGroupSelectionReport(error.report) ? error.report : undefined
        emit({
          kind: 'state',
          cwd: cwdEcho,
          ...meta,
          result,
          ...(report === undefined ? {} : { report }),
          ...(report?.selection === undefined ? {} : { selection: report.selection }),
          ...(report?.resolution === undefined ? {} : { resolution: report.resolution }),
          ...(report?.unchanged === undefined ? {} : { unchanged: true }),
          error: { code: error.code, message: error.message },
        })
      }
      return error
    }
    const consumeState = (frame: GroupSelectionStreamFrame, cwdEcho: string | null): GroupSelectionWriteReport => {
      if (frame.kind !== 'state') {
        throw new ControlClientError(500, 'internal', 'control RPC group selection stream ended without a state frame')
      }
      emitAccepted()
      const failure = frame.result.kind === 'error' ? undefined : groupSelectionResultError(frame.result)
      const streamError = frame.error ?? (frame.result.kind === 'error'
        ? { code: frame.result.code, message: frame.result.message }
        : failure === undefined ? undefined : { code: failure.code, message: failure.message })
      emit({
        ...frame,
        cwd: frame.cwd ?? cwdEcho,
        ...(streamError === undefined ? {} : { error: streamError }),
      })
      if (frame.result.kind === 'error') {
        throw new ControlClientError(500, 'internal', frame.result.message)
      }
      if (frame.result.kind === 'report' && !isValidGroupSelectionReport(frame.result.report)) {
        throw new ControlClientError(500, 'internal', 'control RPC group selection stream returned an invalid report')
      }
      return groupSelectionResultOrThrow(frame.result)
    }
    const terminalFromUnary = (
      value: unknown,
      cwdEcho: string | null,
    ): GroupSelectionWriteReport => {
      let domain: GroupSelectionApplyResult
      if (isRecord(value) && typeof value['kind'] === 'string'
        && (value['kind'] === 'stale-plan' || value['kind'] === 'plan-rejected' || value['kind'] === 'report')) {
        domain = value as unknown as GroupSelectionApplyResult
      } else if (isRecord(value) && isRecord(value['result']) && typeof value['result']['kind'] === 'string') {
        domain = value['result'] as unknown as GroupSelectionApplyResult
      } else if (isRecord(value) && isGroupSelectionReport(value['report'])) {
        domain = { kind: 'report', report: value['report'] }
      } else if (isGroupSelectionReport(value)) {
        domain = { kind: 'report', report: value }
      } else {
        throw new ControlClientError(500, 'internal', 'control RPC applyGroupSelection returned an invalid payload')
      }
      if (domain.kind === 'report' && !isValidGroupSelectionReport(domain.report)) {
        throw new ControlClientError(500, 'internal', 'control RPC applyGroupSelection returned an invalid report')
      }
      if (wantsStream) {
        emitAccepted()
        if (domain.kind === 'report' && domain.report.changed) {
          emit({
            kind: 'committed',
            cwd: cwdEcho,
            ...meta,
            report: domain.report,
          })
        }
        const report = domain.kind === 'report' ? domain.report : undefined
        const resultForFrame = domain.kind === 'report' && domain.report.outcome !== 'ok'
          ? { kind: 'report' as const, report: domain.report }
          : domain
        const failure = groupSelectionResultError(domain)
        emit({
          kind: 'state',
          cwd: cwdEcho,
          ...meta,
          result: resultForFrame,
          ...(report === undefined ? {} : { report }),
          ...(report?.selection === undefined ? {} : { selection: report.selection }),
          ...(report?.resolution === undefined ? {} : { resolution: report.resolution }),
          ...(report?.unchanged === undefined ? {} : { unchanged: true }),
          ...(failure === undefined ? {} : { error: { code: failure.code, message: failure.message } }),
        })
      }
      try {
        return groupSelectionResultOrThrow(domain)
      } catch (error) {
        if (error instanceof ControlClientError) throw error
        throw error
      }
    }
    const consumeIterable = async (
      iterable: AsyncIterable<unknown>,
      cwdEcho: string | null,
    ): Promise<GroupSelectionWriteReport> => {
      let terminal: GroupSelectionWriteReport | undefined
      let stateFrame: GroupSelectionStreamFrame | undefined
      try {
        for await (const rawFrame of iterable) {
          if (isRecord(rawFrame) && typeof rawFrame['ok'] === 'boolean' && 'value' in rawFrame) {
            const result = rawFrame as unknown as RpcControlResult<GroupSelectionApplyPayload>
            if (!result.ok) throw controlErrorOf(result.error)
            return terminalFromUnary(result.value, cwdEcho)
          }
          const frame = rawFrame as GroupSelectionStreamFrame
          if (!isRecord(frame) || typeof frame['kind'] !== 'string') {
            throw new ControlClientError(500, 'internal', 'control RPC group selection stream returned an invalid frame')
          }
          if (frame.kind === 'accepted') {
            acceptedSent = true
            emit(frame)
            continue
          }
          if (frame.kind === 'committed') {
            emit(frame)
            continue
          }
          stateFrame = frame
          terminal = consumeState(frame, cwdEcho)
          return terminal
        }
      } catch (error) {
        if (error instanceof ControlClientError) {
          if (error.code === 'aborted' || isAbortError(error)) throw error
          if (stateFrame !== undefined) throw error
          throw errorFromControl(error, cwdEcho)
        }
        if (isAbortError(error)) throw error
        if (signal?.aborted === true) throw abortError()
        if (isRpcFailure(error)) {
          const mapped = controlErrorOf(error)
          if (mapped instanceof ControlClientError) throw errorFromControl(mapped, cwdEcho)
          throw mapped
        }
        const mapped = new ControlClientError(500, 'internal', `control RPC stream ended before terminal state (result unknown): ${errorMessage(error)}`)
        throw errorFromControl(mapped, cwdEcho)
      }
      if (terminal === undefined) {
        throw errorFromControl(
          new ControlClientError(500, 'internal', 'control RPC stream ended before terminal state (result unknown)'),
          cwdEcho,
        )
      }
      return terminal
    }
    let handle: unknown
    try {
      handle = namespace.applyGroupSelection(outgoing, cwd, signal)
    } catch (error) {
      if (error instanceof ControlClientError) throw errorFromControl(error, cwd ?? null)
      if (isRpcFailure(error)) {
        const mapped = controlErrorOf(error)
        if (mapped instanceof ControlClientError) throw errorFromControl(mapped, cwd ?? null)
        throw mapped
      }
      if (isAbortError(error) || signal?.aborted === true) throw abortError()
      throw errorFromControl(new ControlClientError(500, 'internal', errorMessage(error)), cwd ?? null)
    }
    if (isAsyncIterable(handle)) {
      return await consumeIterable(handle, cwd ?? null)
    }
    try {
      const resolved = await handle as RpcControlResult<GroupSelectionApplyPayload>
      if (isRecord(resolved) && resolved.ok === false) {
        const mapped = controlErrorOf(resolved.error)
        if (mapped instanceof ControlClientError) throw errorFromControl(mapped, cwd ?? null)
        throw mapped
      }
      if (isRecord(resolved) && resolved.ok === true && isAsyncIterable(resolved.value)) {
        return await consumeIterable(resolved.value as AsyncIterable<unknown>, cwd ?? null)
      }
      const value = isRecord(resolved) && resolved.ok === true ? resolved.value : resolved
      return terminalFromUnary(value, cwd ?? null)
    } catch (error) {
      if (error instanceof ControlClientError) throw error
      if (signal?.aborted === true || isAbortError(error)) throw abortError()
      if (isRpcFailure(error)) {
        const mapped = controlErrorOf(error)
        if (mapped instanceof ControlClientError) throw errorFromControl(mapped, cwd ?? null)
        throw mapped
      }
      throw errorFromControl(new ControlClientError(500, 'internal', errorMessage(error)), cwd ?? null)
    }
  }

  async function agentRepresentation(
    target: AgentResourceIdentity,
    call: ControlClientOptions | undefined,
  ): Promise<AgentResource | undefined> {
    try {
      const detail = await invoke(
        (namespace, cwd, signal) => namespace.agentDetail(target.providerId, target.origin, target.agentName, cwd, signal),
        call,
      )
      const { cwd: _cwd, scope: _scope, framing: _framing, blocks: _blocks, ...resource } = detail
      return resource
    } catch (error) {
      if (error instanceof ControlClientError && error.status === 404 && error.code === 'not-found') return undefined
      throw error
    }
  }

  async function modelRepresentation(
    modelName: string,
    call: ControlClientOptions | undefined,
  ): Promise<ModelResource | undefined> {
    try {
      const read = await invoke((namespace, cwd, signal) => namespace.modelDetail(modelName, cwd, signal), call)
      const { cwd: _cwd, scope: _scope, ...resource } = read.value
      return resource
    } catch (error) {
      if (error instanceof ControlClientError && error.status === 404 && error.code === 'not-found') return undefined
      throw error
    }
  }

  async function aliasRepresentation(
    alias: string,
    call: ControlClientOptions | undefined,
  ): Promise<AliasDefinition | undefined> {
    const list = await invoke((namespace, cwd, signal) => namespace.listAliases(cwd, signal), call)
    return list.aliases.find((candidate) => candidate.alias === alias)
  }

  async function applyAgentOutcome(
    target: AgentResourceIdentity,
    edits: readonly DocumentEdit[],
    call: ResourceWriteOptions | undefined,
  ): Promise<{ readonly status: 200 | 201 | 204; readonly resource?: AgentResource | undefined; readonly unchanged: boolean }> {
    const method = resourceWriteMethodOf('agent', edits)
    const result = await invoke(
      (namespace, cwd, signal) => namespace.applyAgentWrite(
        target.providerId,
        target.origin,
        target.agentName,
        edits,
        call?.base,
        cwd,
        signal,
      ),
      call,
    )
    const report = reportOrThrow(result.report)
    const unchanged = resourceWriteUnchanged(report)
    if (method === 'DELETE') return { status: 204, unchanged }
    const resource = await agentRepresentation(target, call)
    return {
      status: resourceWriteStatusOf(method),
      ...(resource === undefined ? {} : { resource }),
      unchanged,
    }
  }

  async function applyModelOutcome(
    modelName: string,
    edits: readonly RegistryEdit[],
    call: ResourceWriteOptions | undefined,
  ): Promise<{ readonly status: 200 | 201 | 204; readonly resource?: ModelResource | undefined; readonly unchanged: boolean }> {
    const method = resourceWriteMethodOf('model', edits)
    const result = await invoke(
      (namespace, cwd, signal) => namespace.applyModelWrite(modelName, edits, call?.base, cwd, signal),
      call,
    )
    const report = reportOrThrow(result.report)
    const unchanged = resourceWriteUnchanged(report)
    if (method === 'DELETE') return { status: 204, unchanged }
    const resource = await modelRepresentation(modelName, call)
    return {
      status: resourceWriteStatusOf(method),
      ...(resource === undefined ? {} : { resource }),
      unchanged,
    }
  }

  async function applyAliasOutcome(
    alias: string,
    edits: readonly RegistryEdit[],
    call: ResourceWriteOptions | undefined,
  ): Promise<{ readonly status: 200 | 201 | 204; readonly resource?: AliasDefinition | undefined; readonly unchanged: boolean }> {
    const method = resourceWriteMethodOf('alias', edits)
    const result = await invoke(
      (namespace, cwd, signal) => namespace.applyAliasWrite(alias, edits, call?.base, cwd, signal),
      call,
    )
    const report = reportOrThrow(result.report)
    const unchanged = resourceWriteUnchanged(report)
    if (method === 'DELETE') return { status: 204, unchanged }
    const resource = await aliasRepresentation(alias, call)
    return {
      status: resourceWriteStatusOf(method),
      ...(resource === undefined ? {} : { resource }),
      unchanged,
    }
  }

  async function applyGroupAvailability(
    request: GroupAvailabilityRequest,
    call?: ControlClientOptions,
  ): Promise<GroupAvailabilityWriteReport> {
    const cwd = call?.cwd ?? options.cwd ?? request.cwd
    const payload = await invoke(
      (namespace, mountedCwd, signal) => namespace.applyGroupAvailability(request, cwd ?? mountedCwd, signal),
      call,
    )
    if (!isRecord(payload) || !isRecord(payload['report'])) {
      throw new ControlClientError(500, 'internal', 'control RPC applyGroupAvailability returned an invalid payload')
    }
    const report = readGroupAvailabilityReport(payload['report'])
    return groupAvailabilityResultOrThrow({ kind: 'report', report })
  }

  return {
    async snapshot(call) {
      return await composedSnapshot(call)
    },

    async compose(agentName, call) {
      const result = await invoke((namespace, cwd, signal) => namespace.compose(agentName, cwd, signal), call)
      return result.document
    },

    async readAgentDetail(target, call) {
      return await invoke(
        (namespace, cwd, signal) => namespace.agentDetail(target.providerId, target.origin, target.agentName, cwd, signal),
        call,
      )
    },

    async chainReport(agentName, call) {
      const result = await invoke((namespace, cwd, signal) => namespace.chain(agentName, cwd, signal), call)
      return {
        report: result.report,
        exhausted: result.exhausted,
        healthObservation: result.healthObservation,
      }
    },

    async readAgentChainReport(target, call) {
      const result = await invoke(
        (namespace, cwd, signal) => namespace.agentChainReport(target.providerId, target.origin, target.agentName, cwd, signal),
        call,
      )
      return {
        report: result.report,
        exhausted: result.exhausted,
        healthObservation: result.healthObservation,
      }
    },

    async plan(_agentName, edits, call) {
      const result = await invoke((namespace, cwd, signal) => namespace.plan(edits, cwd, signal), call)
      return result.plan
    },

    async commit(edits, call) {
      const result = await invoke((namespace, cwd, signal) => namespace.commit(edits, cwd, signal), call)
      return reportOrThrow(result.report)
    },

    async applyRegistryEdit(edit, call) {
      const result = await invoke((namespace, cwd, signal) => namespace.applyRegistryEdit(edit, cwd, signal), call)
      return reportOrThrow(result.report)
    },

    async invalidate(call) {
      await invoke((namespace, cwd, signal) => namespace.invalidate(cwd, signal), call)
    },

    async promptPreview(agentName, call) {
      const response = await invoke((namespace, cwd, signal) => namespace.promptPreview(agentName, cwd, signal), call)
      return previewViewOf(response, agentName)
    },

    async readAgentPromptPreview(target, call) {
      const response = await invoke(
        (namespace, cwd, signal) => namespace.agentPromptPreview(target.providerId, target.origin, target.agentName, cwd, signal),
        call,
      )
      return previewViewOf(response, target.agentName)
    },

    async registryView(query, call) {
      return (await freshRegistryView(query, call)).value
    },

    async readSnapshot(call) {
      return await freshState(call)
    },

    async readRegistryView(query, call) {
      return await freshRegistryView(query, call)
    },

    async promptLineage(call) {
      return (await freshPromptLineage(call)).value
    },

    async listAgents(call) {
      return await invoke((namespace, cwd, signal) => namespace.listAgents(cwd, signal), call)
    },

    async readFindings(call) {
      return await invoke((namespace, cwd, signal) => namespace.findings(cwd, signal), call)
    },

    async readAssemblies(call) {
      return await invoke((namespace, cwd, signal) => namespace.assemblies(cwd, signal), call)
    },

    async readModels(call) {
      return await invoke((namespace, cwd, signal) => namespace.listModels(cwd, signal), call)
    },

    async readAliases(call) {
      return await invoke((namespace, cwd, signal) => namespace.listAliases(cwd, signal), call)
    },

    async readPromptLineage(call) {
      return await freshPromptLineage(call)
    },

    planGroupSelection,
    applyGroupSelection,
    applyGroupAvailability,
    async planAgentWrite(target, edits, call) {
      const result = await invoke(
        (namespace, cwd, signal) => namespace.planAgentWrite(target.providerId, target.origin, target.agentName, edits, cwd, signal),
        call,
      )
      return result.plan
    },

    async applyAgentWrite(target, edits, call) {
      return await applyAgentOutcome(target, edits, call)
    },

    async planModelWrite(modelName, edits, call) {
      const result = await invoke((namespace, cwd, signal) => namespace.planModelWrite(modelName, edits, cwd, signal), call)
      return result.plan
    },

    async applyModelWrite(modelName, edits, call) {
      return await applyModelOutcome(modelName, edits, call)
    },

    async planAliasWrite(alias, edits, call) {
      const result = await invoke((namespace, cwd, signal) => namespace.planAliasWrite(alias, edits, cwd, signal), call)
      return result.plan
    },

    async applyAliasWrite(alias, edits, call) {
      return await applyAliasOutcome(alias, edits, call)
    },
  }
}

/** Map one Remote failure onto the shared client error vocabulary. */
function controlErrorOf(value: unknown): Error {
  const failure = isRecord(value) ? value : {}
  const code = typeof failure.code === 'string' && failure.code.length > 0 ? failure.code : 'gateway/internal'
  const message = typeof failure.message === 'string' && failure.message.length > 0 ? failure.message : 'control RPC failed'
  const details = isRecord(failure.details) ? failure.details : undefined
  const rejections = details !== undefined && Array.isArray(details.rejections)
    ? details.rejections as readonly WriteRejection[]
    : undefined
  const report = details !== undefined && isRecord(details.report)
    ? details.report as unknown as WriteReport
    : undefined
  switch (code) {
    case 'gateway/cancelled':
      return abortError()
    case 'gateway/bad-request':
    case 'gateway/input-invalid':
    case 'gateway/arguments-invalid':
      return new ControlClientError(400, 'invalid-request', message)
    case 'gateway/internal':
      return new ControlClientError(500, 'internal', message)
    case 'agent-atelier/edit-rejected':
      return new ControlClientError(400, 'edit-rejected', message, { rejections })
    case 'agent-atelier/invalid-request':
      return new ControlClientError(400, 'invalid-request', message)
    case 'agent-atelier/stale-plan':
      return new ControlClientError(409, 'stale-plan', message)
    case 'agent-atelier/not-found':
      return new ControlClientError(404, 'not-found', message, { report })
    case 'agent-atelier/conflict':
      return new ControlClientError(409, 'conflict', message, { report })
    case 'agent-atelier/read-only':
      return new ControlClientError(409, 'read-only', message, { report })
    case 'agent-atelier/unavailable':
      return new ControlClientError(503, 'unavailable', message)
    case 'agent-atelier/internal':
      return new ControlClientError(500, 'internal', message, { report })
    default:
      return new ControlClientError(500, code, message, { rejections, report })
  }
}

function isRpcFailure(value: unknown): value is RpcControlFailure {
  return isRecord(value) && typeof value.code === 'string'
}

function isAsyncIterable(value: unknown): value is AsyncIterable<unknown> {
  return typeof value === 'object' && value !== null
    && typeof (value as { readonly [Symbol.asyncIterator]?: unknown })[Symbol.asyncIterator] === 'function'
}

function isGroupSelectionReport(value: unknown): value is GroupSelectionWriteReport {
  return isRecord(value)
    && typeof value['group'] === 'string'
    && typeof value['outcome'] === 'string'
    && Array.isArray(value['results'])
}

function isValidGroupSelectionReport(value: GroupSelectionWriteReport): boolean {
  return typeof value.layer === 'string'
    && typeof value.operation === 'string'
    && typeof value.changed === 'boolean'
    && typeof value.writeState === 'string'
    && Array.isArray(value.digests)
    && Array.isArray(value.diagnostics)
}

function readGroupAvailabilityReport(value: unknown): GroupAvailabilityWriteReport {
  if (!isRecord(value) || typeof value['group'] !== 'string') {
    throw new ControlClientError(500, 'internal', 'control RPC applyGroupAvailability returned an invalid report')
  }
  if (value['action'] !== 'open' && value['action'] !== 'close') {
    throw new ControlClientError(500, 'internal', 'control RPC applyGroupAvailability returned an invalid report action')
  }
  if (!Array.isArray(value['results']) || !Array.isArray(value['digests']) || !Array.isArray(value['skipped'])) {
    throw new ControlClientError(500, 'internal', 'control RPC applyGroupAvailability returned an invalid report')
  }
  for (const [index, raw] of value['skipped'].entries()) {
    if (!isRecord(raw) || typeof raw['name'] !== 'string' || (raw['reason'] !== 'built-in' && raw['reason'] !== 'missing-path')) {
      throw new ControlClientError(500, 'internal', `control RPC applyGroupAvailability returned an invalid report skipped[${index}]`)
    }
  }
  if (value['unchanged'] !== undefined && value['unchanged'] !== true) {
    throw new ControlClientError(500, 'internal', 'control RPC applyGroupAvailability returned an invalid report unchanged')
  }
  return value as unknown as GroupAvailabilityWriteReport
}

function isRecord(value: unknown): value is JsonRecord {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}
