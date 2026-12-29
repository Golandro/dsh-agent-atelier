/**
 * HTTP adapter legacy compatibility surface (#305 / #291).
 *
 * The frozen seven `ControlClient` members (`snapshot`, `compose`,
 * `chainReport`, `plan`, `commit`, `applyRegistryEdit`, `invalidate`) live in
 * this explicitly delimited outer compatibility module. Legacy routes, wire
 * shapes and error mapping are unchanged; new capability paths never call
 * these members. `snapshot()` is the only production importer of the legacy
 * snapshot composition module.
 */
import { ControlClientError } from './client-errors.ts'
import { composeControlSnapshot } from './legacy-snapshot.ts'

import type { ControlClient, ControlClientOptions } from './call-contract.ts'
import type { ComposedAgentDocument } from '../document/index.ts'
import type { DocumentEdit } from '../document/types.ts'
import type { RegistryEdit } from '../write-kernel/registry-edit-contract.ts'
import type { AgentChainReport } from '../session.ts'
import type { WritePlan, WriteReport } from '../write-kernel/write-contract.ts'
import type { PromptLineageView } from '../prompt-lineage.ts'
import type { ControlStatePayload } from './read-contract.ts'
import type {
  AgentCollectionPayload,
  AliasCollectionPayload,
  AssembliesPayload,
  FindingsPayload,
  ModelCollectionPayload,
  RegistryLayersPayload,
} from './read-resources.ts'

type JsonRecord = Record<string, unknown>

/** Response shape readers injected by the HTTP adapter's transport primitives. */
export interface HttpLegacySnapshotReaders {
  readonly state: (body: JsonRecord) => ControlStatePayload
  readonly agents: (body: JsonRecord) => AgentCollectionPayload
  readonly models: (body: JsonRecord) => ModelCollectionPayload
  readonly aliases: (body: JsonRecord) => AliasCollectionPayload
  readonly findings: (body: JsonRecord) => FindingsPayload
  readonly assemblies: (body: JsonRecord) => AssembliesPayload
  readonly registryLayers: (body: JsonRecord) => RegistryLayersPayload
  readonly promptLineage: (body: JsonRecord) => PromptLineageView
}

/** Transport primitives and legacy response parsers supplied by `http-client.ts`. */
export interface HttpLegacyDeps {
  readonly request: (
    endpoint: string,
    method: 'GET' | 'POST' | 'DELETE',
    payload: JsonRecord | undefined,
    call: ControlClientOptions | undefined,
    query?: Readonly<Record<string, string | undefined>>,
    cwdPlacement?: 'query' | 'body',
  ) => Promise<JsonRecord>
  readonly snapshotReaders: HttpLegacySnapshotReaders
  readonly composeDocument: (body: JsonRecord) => ComposedAgentDocument
  readonly chainReport: (body: JsonRecord) => AgentChainReport
  readonly writePlan: (body: JsonRecord) => WritePlan
}

/** Build the frozen legacy `ControlClient` members over the HTTP transport. */
export function createHttpLegacySurface(
  deps: HttpLegacyDeps,
): Pick<ControlClient, 'snapshot' | 'compose' | 'chainReport' | 'plan' | 'commit' | 'applyRegistryEdit' | 'invalidate'> {
  return {
    async snapshot(call) {
      const readers = deps.snapshotReaders
      const state = readers.state(await deps.request('state', 'GET', undefined, call))
      const [agentsBody, modelsBody, aliasesBody, findingsBody, assembliesBody, layersBody, lineageBody] = await Promise.all([
        deps.request('agents', 'GET', undefined, call),
        deps.request('models', 'GET', undefined, call),
        deps.request('aliases', 'GET', undefined, call),
        deps.request('findings', 'GET', undefined, call),
        deps.request('assemblies', 'GET', undefined, call),
        deps.request('registry-layers', 'GET', undefined, call),
        deps.request('prompt-lineage', 'GET', undefined, call),
      ])
      return composeControlSnapshot({
        state,
        agents: readers.agents(agentsBody),
        models: readers.models(modelsBody),
        aliases: readers.aliases(aliasesBody),
        findings: readers.findings(findingsBody),
        assemblies: readers.assemblies(assembliesBody),
        registryLayers: readers.registryLayers(layersBody),
        promptLineage: readers.promptLineage(lineageBody),
      })
    },

    async compose(agentName, call) {
      const body = await deps.request('compose', 'POST', { agentName }, call)
      return deps.composeDocument(body)
    },

    async chainReport(agentName, call) {
      const body = await deps.request('chain', 'POST', { agentName }, call)
      return deps.chainReport(body)
    },

    async plan(agentName, edits: readonly DocumentEdit[], call) {
      const body = await deps.request('plan', 'POST', { agentName, edits }, call)
      return deps.writePlan(body)
    },

    async commit(edits: readonly DocumentEdit[], call) {
      const body = await deps.request('commit', 'POST', { edits }, call)
      return readWriteReport(body)
    },

    async applyRegistryEdit(edit: RegistryEdit, call) {
      const body = await deps.request('registry', 'POST', { edit }, call)
      return readWriteReport(body)
    },

    async invalidate(call) {
      // The cache resource takes the soft cwd boundary as its strict query;
      // user-global has no cwd and leaves the query empty.
      await deps.request('cache', 'DELETE', undefined, call, undefined, 'query')
    },
  }
}

/**
 * Read a legacy write response's report. `WriteReport.digests` is required
 * (#249/#256); the client only checks the opaque metadata's shape and never
 * computes or re-orders digests.
 */
function readWriteReport(body: JsonRecord): WriteReport {
  const report = body.report
  if (!isRecord(report)) throw new ControlClientError(500, 'internal', 'control route response is missing or invalid "report"')
  if (!Array.isArray(report.results)) throw new ControlClientError(500, 'internal', 'control route report is missing its "results" array')
  readWriteDigests(report.digests)
  return report as unknown as WriteReport
}

function readWriteDigests(value: unknown): void {
  if (!Array.isArray(value)) throw new ControlClientError(500, 'internal', 'control route report is missing its "digests" array')
  let previousResourceId: string | undefined
  for (const [index, raw] of value.entries()) {
    if (!isRecord(raw)) throw new ControlClientError(500, 'internal', `control route report digests[${index}] must be an object`)
    const resourceId = raw.resourceId
    if (typeof resourceId !== 'string' || !/^(?:agent|model):.+$/u.test(resourceId)) {
      throw new ControlClientError(500, 'internal', `control route report digests[${index}].resourceId must be agent:<name> or model:<name>`)
    }
    if (previousResourceId !== undefined && !(previousResourceId < resourceId)) {
      throw new ControlClientError(500, 'internal', 'control route report digests must be sorted by resourceId ascending')
    }
    previousResourceId = resourceId
    const entryETag = raw.entryETag
    if (entryETag !== null && (typeof entryETag !== 'string' || entryETag.length === 0)) {
      throw new ControlClientError(500, 'internal', `control route report digests[${index}].entryETag must be a nonempty string or null`)
    }
    if (!Array.isArray(raw.chunks)) throw new ControlClientError(500, 'internal', `control route report digests[${index}].chunks must be an array`)
    if ((entryETag === null) !== (raw.chunks.length === 0)) {
      throw new ControlClientError(500, 'internal', `control route report digests[${index}].chunks must be empty exactly when entryETag is null`)
    }
    let previousSlot = -1
    for (const [chunkIndex, rawChunk] of raw.chunks.entries()) {
      if (!isRecord(rawChunk)) throw new ControlClientError(500, 'internal', `control route report digests[${index}].chunks[${chunkIndex}] must be an object`)
      if (typeof rawChunk.slot !== 'number' || !Number.isInteger(rawChunk.slot) || rawChunk.slot < 0) {
        throw new ControlClientError(500, 'internal', `control route report digests[${index}].chunks[${chunkIndex}].slot must be a nonnegative integer`)
      }
      if (rawChunk.slot <= previousSlot) {
        throw new ControlClientError(500, 'internal', `control route report digests[${index}].chunks must be sorted by slot ascending`)
      }
      previousSlot = rawChunk.slot
      if (typeof rawChunk.etag !== 'string' || rawChunk.etag.length === 0) {
        throw new ControlClientError(500, 'internal', `control route report digests[${index}].chunks[${chunkIndex}].etag must be a nonempty string`)
      }
    }
  }
}

function isRecord(value: unknown): value is JsonRecord {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}
