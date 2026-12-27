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
  isAbortError,
  reportOrThrow,
  throwIfAborted,
} from './client-errors.ts'
import { previewViewOf } from './preview.ts'
import { composeControlSnapshot } from './read-resources.ts'

import type { ControlClientOptions } from './client.ts'
import type {
  EndpointChainPayload,
  EndpointComposePayload,
  EndpointInvalidatePayload,
  EndpointPlanPayload,
  EndpointRegistryPayload,
  EndpointStatePayload,
} from './endpoint.ts'
import type { PromptLineageView } from './prompt-lineage.ts'
import type {
  AgentCollectionPayload,
  AgentDetailPayload,
  AliasCollectionPayload,
  AssembliesPayload,
  ChunkPayload,
  FindingsPayload,
  ModelCollectionPayload,
  ModelDetailPayload,
  RegistryLayersPayload,
} from './read-resources.ts'
import type { ReadTokenCapableControlClient, ReadTokenOptions, ReadTokenResult } from './read-token-port.ts'
import type { RegistryView, RegistryViewQuery } from './registry-view.ts'
import type {
  ControlSnapshot,
  ControlStatePayload,
  DocumentEdit,
  RegistryEdit,
  WriteRejection,
  WriteReport,
} from './types.ts'
import type { PromptPreviewResponse } from '../contract/index.ts'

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
  invalidate(signal?: AbortSignal): Promise<RpcControlResult<EndpointInvalidatePayload>>
  promptPreview(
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
  modelDetail(modelName: string, cwd?: string | null, signal?: AbortSignal): Promise<RpcControlResult<ModelDetailPayload>>
  agentChunk(
    providerId: string,
    origin: string,
    agentName: string,
    slot: number,
    cwd?: string | null,
    signal?: AbortSignal,
  ): Promise<RpcControlResult<ChunkPayload>>
  modelChunk(modelName: string, slot: number, cwd?: string | null, signal?: AbortSignal): Promise<RpcControlResult<ChunkPayload>>
  findings(cwd?: string | null, signal?: AbortSignal): Promise<RpcControlResult<FindingsPayload>>
  assemblies(cwd?: string | null, signal?: AbortSignal): Promise<RpcControlResult<AssembliesPayload>>
  registryLayers(cwd?: string | null, signal?: AbortSignal): Promise<RpcControlResult<RegistryLayersPayload>>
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
export function createRpcControlClient(options: RpcControlClientOptions): ReadTokenCapableControlClient {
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

  return {
    async snapshot(call) {
      return await composedSnapshot(call)
    },

    async compose(agentName, call) {
      const result = await invoke((namespace, cwd, signal) => namespace.compose(agentName, cwd, signal), call)
      return result.document
    },

    async chainReport(agentName, call) {
      const result = await invoke((namespace, cwd, signal) => namespace.chain(agentName, cwd, signal), call)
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
      await invoke((namespace, _cwd, signal) => namespace.invalidate(signal), call)
    },

    async promptPreview(agentName, call) {
      const response = await invoke((namespace, cwd, signal) => namespace.promptPreview(agentName, cwd, signal), call)
      return previewViewOf(response, agentName)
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

    async readPromptLineage(call) {
      return await freshPromptLineage(call)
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

function isRecord(value: unknown): value is JsonRecord {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}
