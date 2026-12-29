/**
 * RPC adapter legacy compatibility surface (#305 / #291).
 *
 * The frozen seven `ControlClient` members (`snapshot`, `compose`,
 * `chainReport`, `plan`, `commit`, `applyRegistryEdit`, `invalidate`) live in
 * this explicitly delimited outer compatibility module. Legacy names, result
 * shapes and error folding are unchanged; new capability paths never call
 * these members. `snapshot()` is the only production importer of the legacy
 * snapshot composition module.
 */
import { reportOrThrow } from './client-errors.ts'
import { composeControlSnapshot } from './legacy-snapshot.ts'

import type { ChainResolutionReport } from '../../contract/index.ts'
import type { ControlClient, ControlClientOptions } from './call-contract.ts'
import type { ComposedAgentDocument } from '../document/index.ts'
import type { DocumentEdit } from '../document/types.ts'
import type { HealthObservation } from '../health-observation.ts'
import type { PromptLineageView } from '../prompt-lineage.ts'
import type { RegistryEdit } from '../write-kernel/registry-edit-contract.ts'
import type { AgentChainReport } from '../session.ts'
import type { WritePlan, WriteReport } from '../write-kernel/write-contract.ts'
import type { ControlStatePayload } from './read-contract.ts'
import type {
  AgentCollectionPayload,
  AliasCollectionPayload,
  AssembliesPayload,
  FindingsPayload,
  ModelCollectionPayload,
  RegistryLayersPayload,
} from './read-resources.ts'

/** Structural Remote read answer (`{value, etag}` data). */
export interface RpcLegacyRead<Value> {
  readonly value: Value
  readonly etag: string
}

/** Structural Remote failure carried by a non-ok result. */
export interface RpcLegacyFailure {
  readonly code: string
  readonly message: string
  readonly details?: unknown
}

/** Structural Remote result used by the legacy surface. */
export type RpcLegacyResult<Value> =
  | { readonly ok: true; readonly value: Value }
  | { readonly ok: false; readonly error: RpcLegacyFailure }

interface RpcLegacyChainPayload {
  readonly report: ChainResolutionReport
  readonly exhausted: boolean
  readonly healthObservation: HealthObservation
}

/** Structural slice of the Remote namespace consumed by the legacy members. */
export interface RpcLegacyNamespace {
  snapshot(cwd?: string | null, signal?: AbortSignal): Promise<RpcLegacyResult<RpcLegacyRead<ControlStatePayload>>>
  compose(agentName: string, cwd?: string | null, signal?: AbortSignal): Promise<RpcLegacyResult<{ readonly document: ComposedAgentDocument }>>
  chain(agentName: string, cwd?: string | null, signal?: AbortSignal): Promise<RpcLegacyResult<RpcLegacyChainPayload>>
  plan(edits: readonly DocumentEdit[], cwd?: string | null, signal?: AbortSignal): Promise<RpcLegacyResult<{ readonly plan: WritePlan }>>
  commit(edits: readonly DocumentEdit[], cwd?: string | null, signal?: AbortSignal): Promise<RpcLegacyResult<{ readonly report: WriteReport }>>
  applyRegistryEdit(edit: RegistryEdit, cwd?: string | null, signal?: AbortSignal): Promise<RpcLegacyResult<{ readonly report: WriteReport }>>
  invalidate(cwd?: string | null, signal?: AbortSignal): Promise<RpcLegacyResult<{ readonly ok: boolean }>>
  listAgents(cwd?: string | null, signal?: AbortSignal): Promise<RpcLegacyResult<AgentCollectionPayload>>
  listModels(cwd?: string | null, signal?: AbortSignal): Promise<RpcLegacyResult<ModelCollectionPayload>>
  listAliases(cwd?: string | null, signal?: AbortSignal): Promise<RpcLegacyResult<AliasCollectionPayload>>
  findings(cwd?: string | null, signal?: AbortSignal): Promise<RpcLegacyResult<FindingsPayload>>
  assemblies(cwd?: string | null, signal?: AbortSignal): Promise<RpcLegacyResult<AssembliesPayload>>
  registryLayers(cwd?: string | null, signal?: AbortSignal): Promise<RpcLegacyResult<RegistryLayersPayload>>
  promptLineage(cwd?: string | null, signal?: AbortSignal): Promise<RpcLegacyResult<RpcLegacyRead<PromptLineageView>>>
}

/** Remote invocation primitive injected by `rpc-client.ts`. */
export interface RpcLegacyDeps {
  readonly invoke: <Value>(
    action: (
      namespace: RpcLegacyNamespace,
      cwd: string | undefined,
      signal: AbortSignal | undefined,
    ) => Promise<RpcLegacyResult<Value>>,
    call: ControlClientOptions | undefined,
  ) => Promise<Value>
}

/** Build the frozen legacy `ControlClient` members over the RPC Remote. */
export function createRpcLegacySurface(
  deps: RpcLegacyDeps,
): Pick<ControlClient, 'snapshot' | 'compose' | 'chainReport' | 'plan' | 'commit' | 'applyRegistryEdit' | 'invalidate'> {
  return {
    async snapshot(call) {
      const state = await deps.invoke((namespace, cwd, signal) => namespace.snapshot(cwd, signal), call)
      const [agents, models, aliases, findings, assemblies, registryLayers, promptLineage] = await Promise.all([
        deps.invoke((namespace, cwd, signal) => namespace.listAgents(cwd, signal), call),
        deps.invoke((namespace, cwd, signal) => namespace.listModels(cwd, signal), call),
        deps.invoke((namespace, cwd, signal) => namespace.listAliases(cwd, signal), call),
        deps.invoke((namespace, cwd, signal) => namespace.findings(cwd, signal), call),
        deps.invoke((namespace, cwd, signal) => namespace.assemblies(cwd, signal), call),
        deps.invoke((namespace, cwd, signal) => namespace.registryLayers(cwd, signal), call),
        deps.invoke((namespace, cwd, signal) => namespace.promptLineage(cwd, signal), call),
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
    },

    async compose(agentName, call) {
      const result = await deps.invoke((namespace, cwd, signal) => namespace.compose(agentName, cwd, signal), call)
      return result.document
    },

    async chainReport(agentName, call) {
      const result = await deps.invoke((namespace, cwd, signal) => namespace.chain(agentName, cwd, signal), call)
      return {
        report: result.report,
        exhausted: result.exhausted,
        healthObservation: result.healthObservation,
      } satisfies AgentChainReport
    },

    async plan(_agentName, edits, call) {
      const result = await deps.invoke((namespace, cwd, signal) => namespace.plan(edits, cwd, signal), call)
      return result.plan
    },

    async commit(edits, call) {
      const result = await deps.invoke((namespace, cwd, signal) => namespace.commit(edits, cwd, signal), call)
      return reportOrThrow(result.report)
    },

    async applyRegistryEdit(edit, call) {
      const result = await deps.invoke((namespace, cwd, signal) => namespace.applyRegistryEdit(edit, cwd, signal), call)
      return reportOrThrow(result.report)
    },

    async invalidate(call) {
      await deps.invoke((namespace, cwd, signal) => namespace.invalidate(cwd, signal), call)
    },
  }
}
