/**
 * The HTTP adapter of the control client port (ticket 12) — Node-free, so both
 * the browser bundle and the adapter contract suite in `test/` can use it.
 *
 * It speaks the frozen wire contract in `src/dsh/host/wire.ts`: document-relative
 * URLs (Desktop forwards the same path), a JSON marker header on mutations
 * (the one shared definition in `./client-errors.ts`), the caller's
 * `AbortSignal` all the way to `fetch`, and non-2xx bodies mapped onto
 * {@link ControlClientError}.
 */
import { abortError, CLIENT_MARKER_HEADER, CLIENT_MARKER_VALUE, ControlClientError } from './client-errors.ts'
import { errorMessage } from './client-errors.ts'
import { encodeResourcePathSegment, resourceWriteMethodOf, resourceWriteStatusOf } from './resource-write-port.ts'
import { composeControlSnapshot } from './read-resources.ts'
import { AGENT_SOURCE_RANK } from '../../contract/index.ts'

import type { ControlClientOptions } from './call-contract.ts'
import type { PromptLineageView } from '../prompt-lineage.ts'
import type {
  AgentCollectionPayload,
  AgentResource,
  AgentResourceIdentity,
  AliasCollectionPayload,
  AssembliesPayload,
  FindingsPayload,
  ModelCollectionPayload,
  ModelResource,
  RegistryLayersPayload,
} from './read-resources.ts'
import type { ReadTokenCapableControlClient, ReadTokenOptions, ReadTokenResult } from '../read-token-port.ts'
import type { ResourceWriteOptions } from './resource-write-port.ts'
import type { AgentChainReport } from '../session.ts'
import type { HealthObservation } from '../health-observation.ts'
import type { RegistryView, RegistryViewQuery } from '../registry-view.ts'
import type { AgentDetailPayload, ComposedAgentDocument } from '../document/index.ts'
import type { DocumentEdit } from '../document/types.ts'
import type {
  ControlSnapshot,
  ControlStatePayload,
} from './read-contract.ts'
import type {
  GroupAvailabilityWriteReport,
  GroupSelectionPlan,
  GroupSelectionRequest,
  GroupSelectionWriteReport,
} from '../group-write-contract.ts'
import type { GroupSelectionOperationKind } from '../group-operation.ts'
import type { RegistryEdit } from '../registry-edit-contract.ts'
import type { WritePlan, WriteRejection, WriteReport } from '../write-contract.ts'
import type { GroupAvailabilityCapableControlClient } from '../group-availability-port.ts'
import type { GroupSelectionApplyOptions, GroupSelectionCapableControlClient } from '../group-selection-port.ts'
import type { ResourceWriteCapableControlClient } from './resource-write-port.ts'
import type { AliasDefinition, ChainResolutionReport, PromptPreviewResponse } from '../../contract/index.ts'
import { previewViewOf } from './preview.ts'

/** Route namespace registered by `src/dsh/host/ui-host.ts`. */
const DEFAULT_BASE_URL = 'agent-atelier'

/** Construction options of the HTTP control client. */
export interface HttpControlClientOptions {
  /** Route root; document-relative by default so Desktop and sub-path shells agree. */
  readonly baseUrl?: string | undefined
  /** Workspace root sent with every call; the host default applies when omitted. */
  readonly cwd?: string | undefined
  /** Injectable fetch for tests; defaults to the global `fetch`. */
  readonly fetchImpl?: typeof fetch | undefined
  /** Extra headers, mostly for tests. */
  readonly headers?: Readonly<Record<string, string>> | undefined
}

type JsonRecord = Record<string, unknown>

type HttpMethod = 'GET' | 'POST' | 'PATCH' | 'DELETE'
type CwdPlacement = 'query' | 'body'

/** The HTTP adapter: one `ControlClient` over the control routes (manifest reads, read resources, projections and mutation actions). */
export function createHttpControlClient(options: HttpControlClientOptions = {}): ReadTokenCapableControlClient & GroupSelectionCapableControlClient & ResourceWriteCapableControlClient & GroupAvailabilityCapableControlClient {
  const baseUrl = trimTrailingSlash(options.baseUrl ?? DEFAULT_BASE_URL)
  const fetchImpl = options.fetchImpl ?? globalThis.fetch

  interface RawResponse {
    readonly response: Response
    readonly parsed: unknown
  }

  async function requestRaw(
    endpoint: string,
    method: HttpMethod,
    payload: JsonRecord | undefined,
    call: ControlClientOptions | undefined,
    query?: Readonly<Record<string, string | undefined>>,
    extraHeaders?: Readonly<Record<string, string>>,
    cwdPlacement: CwdPlacement = method === 'GET' ? 'query' : 'body',
  ): Promise<RawResponse> {
    const signal = call?.signal
    if (isAborted(signal)) throw abortError()
    const cwd = call?.cwd ?? options.cwd
    const search = new URLSearchParams()
    if (cwdPlacement === 'query' && cwd !== undefined) search.set('cwd', cwd)
    if (query !== undefined) {
      for (const [key, value] of Object.entries(query)) {
        if (value !== undefined) search.set(key, value)
      }
    }
    const serialized = search.toString()
    const url = `${baseUrl}/${endpoint}${serialized === '' ? '' : `?${serialized}`}`
    const headers: Record<string, string> = { accept: 'application/json', ...options.headers, ...extraHeaders }
    if (method !== 'GET') {
      headers['content-type'] = 'application/json'
      headers[CLIENT_MARKER_HEADER] = CLIENT_MARKER_VALUE
    }
    const body = method !== 'GET'
      ? JSON.stringify(cwdPlacement === 'body' && cwd !== undefined ? { ...payload, cwd } : payload ?? {})
      : undefined
    let response: Response
    try {
      response = await fetchImpl(url, { method, headers, ...(body === undefined ? {} : { body }), ...(signal === undefined ? {} : { signal }) })
    } catch (error) {
      if (isAborted(signal)) throw abortError()
      throw error
    }
    const text = await response.text()
    if (isAborted(signal)) throw abortError()
    let parsed: unknown
    if (response.status === 304 || text.length === 0) parsed = {}
    else {
      try {
        parsed = JSON.parse(text)
      } catch {
        throw new ControlClientError(response.status, 'internal', 'control route returned invalid JSON')
      }
    }
    if (!isRecord(parsed) && !Array.isArray(parsed)) {
      throw new ControlClientError(response.status, 'internal', 'control route returned a non-object body')
    }
    return { response, parsed }
  }

  async function request(
    endpoint: string,
    method: HttpMethod,
    payload: JsonRecord | undefined,
    call: ControlClientOptions | undefined,
    query?: Readonly<Record<string, string | undefined>>,
    cwdPlacement?: CwdPlacement,
  ): Promise<JsonRecord> {
    const { response, parsed } = await requestRaw(endpoint, method, payload, call, query, undefined, cwdPlacement)
    if (!response.ok) throw errorFromBody(response.status, isRecord(parsed) ? parsed : {})
    if (!isRecord(parsed)) throw new ControlClientError(500, 'internal', 'control route returned a non-object body')
    return parsed
  }

  /** Send one new REST resource write (cwd travels as the strict cwd query). */
  async function resourceWriteRequest(
    endpoint: string,
    method: HttpMethod,
    payload: JsonRecord,
    call: ControlClientOptions | undefined,
  ): Promise<{ readonly status: number; readonly body: JsonRecord }> {
    const { response, parsed } = await requestRaw(endpoint, method, payload, call, undefined, undefined, 'query')
    if (!response.ok) throw errorFromBody(response.status, isRecord(parsed) ? parsed : {})
    if (!isRecord(parsed)) throw new ControlClientError(500, 'internal', 'control route returned a non-object body')
    return { status: response.status, body: parsed }
  }

  function parseResourceWriteOutcome<Resource>(
    status: number,
    body: JsonRecord,
  ): { readonly status: 200 | 201 | 204; readonly resource?: Resource | undefined; readonly unchanged: boolean } {
    if (status === 204) return { status: 204, unchanged: false }
    if (status !== 200 && status !== 201) {
      throw new ControlClientError(500, 'internal', `control route resource write returned unexpected status ${status}`)
    }
    if (body.unchanged !== undefined && typeof body.unchanged !== 'boolean') {
      throw new ControlClientError(500, 'internal', 'control route resource write has an invalid "unchanged"')
    }
    const unchanged = body.unchanged === true
    const { unchanged: _unchanged, ...resource } = body
    return {
      status,
      ...(Object.keys(resource).length === 0 ? {} : { resource: resource as unknown as Resource }),
      unchanged,
    }
  }

  async function writePlanRequest(
    endpoint: string,
    edits: readonly (DocumentEdit | RegistryEdit)[],
    call: ControlClientOptions | undefined,
  ): Promise<WritePlan> {
    const body = await request(endpoint, 'POST', { edits }, call, undefined, 'query')
    if (!Array.isArray(body.entries) || !Array.isArray(body.rejections)) {
      throw new ControlClientError(500, 'internal', 'control route write plan is missing entries or rejections')
    }
    if (typeof body.base !== 'string' || body.base.length === 0) {
      throw new ControlClientError(500, 'internal', 'control route write plan is missing its base')
    }
    return body as unknown as WritePlan
  }

  function agentWriteEndpoint(target: AgentResourceIdentity, suffix = ''): string {
    return `agents/${encodeResourcePathSegment(target.providerId)}/${encodeResourcePathSegment(target.origin)}/${encodeResourcePathSegment(target.agentName)}${suffix}`
  }

  function agentResourceEndpoint(target: AgentResourceIdentity, suffix = ''): string {
    const base = `agents/${encodeResourcePathSegment(target.providerId)}/${encodeResourcePathSegment(target.origin)}/${encodeResourcePathSegment(target.agentName)}`
    return suffix === '' ? base : `${base}/${suffix}`
  }

  function modelWriteEndpoint(modelName: string, suffix = ''): string {
    return `models/${encodeResourcePathSegment(modelName)}${suffix}`
  }

  function aliasWriteEndpoint(alias: string, suffix = ''): string {
    return `aliases/${encodeResourcePathSegment(alias)}${suffix}`
  }

  async function requestRead<Value>(
    endpoint: string,
    parse: (body: JsonRecord) => Value,
    call: ReadTokenOptions | undefined,
    query?: Readonly<Record<string, string | undefined>>,
  ): Promise<ReadTokenResult<Value>> {
    const ifNoneMatch = call?.ifNoneMatch
    const extra = ifNoneMatch === undefined ? undefined : { 'if-none-match': `"${ifNoneMatch}"` }
    const { response, parsed } = await requestRaw(endpoint, 'GET', undefined, call, query, extra)
    const token = logicalEtagOf(response) ?? (response.status === 304 ? ifNoneMatch : undefined)
    if (response.status === 304) {
      if (token === undefined || token.length === 0) {
        throw new ControlClientError(500, 'internal', 'control route 304 response is missing an etag')
      }
      return { kind: 'not-modified', token }
    }
    if (!response.ok) throw errorFromBody(response.status, isRecord(parsed) ? parsed : {})
    if (token === undefined || token.length === 0) {
      throw new ControlClientError(500, 'internal', 'control route read response is missing an etag')
    }
    if (!isRecord(parsed)) throw new ControlClientError(500, 'internal', 'control route returned a non-object body')
    return { kind: 'fresh', value: parse(parsed), token }
  }

  function stateValue(body: JsonRecord): ControlStatePayload {
    if (body.cwd !== null && typeof body.cwd !== 'string') {
      throw new ControlClientError(500, 'internal', 'control route response has an invalid "cwd"')
    }
    if (!isRecord(body.scope)) {
      throw new ControlClientError(500, 'internal', 'control route response is missing or invalid "scope"')
    }
    return body as unknown as ControlStatePayload
  }

  function registryViewValue(body: JsonRecord): RegistryView {
    return readRegistryView(body)
  }

  async function composedSnapshot(call: ControlClientOptions | undefined): Promise<ControlSnapshot> {
    const state = stateValue(await request('state', 'GET', undefined, call))
    const [agentsBody, modelsBody, aliasesBody, findingsBody, assembliesBody, layersBody, lineageBody] = await Promise.all([
      request('agents', 'GET', undefined, call),
      request('models', 'GET', undefined, call),
      request('aliases', 'GET', undefined, call),
      request('findings', 'GET', undefined, call),
      request('assemblies', 'GET', undefined, call),
      request('registry-layers', 'GET', undefined, call),
      request('prompt-lineage', 'GET', undefined, call),
    ])
    return composeControlSnapshot({
      state,
      agents: readCollectionPayload<AgentCollectionPayload>(agentsBody, 'agents'),
      models: readCollectionPayload<ModelCollectionPayload>(modelsBody, 'models'),
      aliases: readCollectionPayload<AliasCollectionPayload>(aliasesBody, 'aliases'),
      findings: readFindingsPayload(findingsBody),
      assemblies: readAssembliesPayload(assembliesBody),
      registryLayers: readRegistryLayersPayload(layersBody),
      promptLineage: readPromptLineage(lineageBody),
    })
  }
  return {
    async snapshot(call) {
      return await composedSnapshot(call)
    },

    async readSnapshot(call) {
      return await requestRead('state', stateValue, call)
    },

    async compose(agentName, call) {
      const body = await request('compose', 'POST', { agentName }, call)
      return readField<ComposedAgentDocument>(body, 'document')
    },

    async readAgentDetail(target, call) {
      const body = await request(agentResourceEndpoint(target), 'GET', undefined, call)
      return readAgentDetailPayload(body)
    },

    async chainReport(agentName, call) {
      const body = await request('chain', 'POST', { agentName }, call)
      const report = readField<ChainResolutionReport>(body, 'report')
      // Two wire fields, one domain shape: the exhausted flag is checked, not
      // defaulted, so a schema drift cannot read as "the chain resolved".
      const exhausted = body.exhausted
      if (typeof exhausted !== 'boolean') {
        throw new ControlClientError(500, 'internal', 'control route response is missing "exhausted"')
      }
      return { report, exhausted, healthObservation: readHealthObservation(body) } satisfies AgentChainReport
    },

    async readAgentChainReport(target, call) {
      const body = await request(agentResourceEndpoint(target, 'chain-report'), 'GET', undefined, call)
      const report = readField<ChainResolutionReport>(body, 'report')
      const exhausted = body.exhausted
      if (typeof exhausted !== 'boolean') {
        throw new ControlClientError(500, 'internal', 'control route response is missing "exhausted"')
      }
      return { report, exhausted, healthObservation: readHealthObservation(body) } satisfies AgentChainReport
    },

    async plan(agentName, edits: readonly DocumentEdit[], call) {
      const body = await request('plan', 'POST', { agentName, edits }, call)
      return readField<WritePlan>(body, 'plan')
    },

    async commit(edits: readonly DocumentEdit[], call) {
      const body = await request('commit', 'POST', { edits }, call)
      return readWriteReport(body)
    },

    async applyRegistryEdit(edit: RegistryEdit, call) {
      const body = await request('registry', 'POST', { edit }, call)
      return readWriteReport(body)
    },

    /**
     * One on-demand preview (ticket 85): the wire route answers the read face's
     * own body, which is turned into the rendering envelope here. The route is
     * POST because the request carries a body; the answer is still read-only.
     */
    async promptPreview(agentName, call) {
      const body = await request('prompt-preview', 'POST', { agentName }, call)
      return previewViewOf(body as unknown as PromptPreviewResponse, agentName)
    },

    async readAgentPromptPreview(target, call) {
      const body = await request(agentResourceEndpoint(target, 'prompt-previews'), 'POST', undefined, call, undefined, 'query')
      return previewViewOf(body as unknown as PromptPreviewResponse, target.agentName)
    },

    async registryView(query, call) {
      const body = await request('registry-view', 'GET', undefined, call, registryViewQueryParams(query))
      return readRegistryView(body)
    },

    async readRegistryView(query, call) {
      return await requestRead('registry-view', registryViewValue, call, registryViewQueryParams(query))
    },

    async promptLineage(call) {
      const body = await request('prompt-lineage', 'GET', undefined, call)
      return readPromptLineage(body)
    },

    async listAgents(call) {
      const body = await request('agents', 'GET', undefined, call)
      return readCollectionPayload<AgentCollectionPayload>(body, 'agents')
    },

    async readFindings(call) {
      return readFindingsPayload(await request('findings', 'GET', undefined, call))
    },

    async readAssemblies(call) {
      return readAssembliesPayload(await request('assemblies', 'GET', undefined, call))
    },

    async readModels(call) {
      return readCollectionPayload<ModelCollectionPayload>(await request('models', 'GET', undefined, call), 'models')
    },

    async readAliases(call) {
      return readCollectionPayload<AliasCollectionPayload>(await request('aliases', 'GET', undefined, call), 'aliases')
    },

    async readPromptLineage(call) {
      return await requestRead('prompt-lineage', readPromptLineage, call)
    },

    async invalidate(call) {
      // The cache resource takes the soft cwd boundary as its strict query;
      // user-global has no cwd and leaves the query empty.
      await request('cache', 'DELETE', undefined, call, undefined, 'query')
    },

    async planGroupSelection(requestBody, call) {
      const cwd = call?.cwd ?? options.cwd ?? requestBody.cwd
      const payload = { ...groupSelectionBodyOf(requestBody), ...(cwd === undefined ? {} : { cwd }) }
      const body = await request('model-groups/selection/plan', 'POST', payload, call)
      const plan = body.plan
      if (!isRecord(plan) || typeof plan['base'] !== 'string' || !Array.isArray(plan['rejections'])) {
        throw new ControlClientError(500, 'internal', 'control route response has an invalid group selection plan')
      }
      return plan as unknown as GroupSelectionPlan
    },

    async applyGroupSelection(requestBody, call) {
      const cwd = call?.cwd ?? options.cwd ?? requestBody.cwd
      const payload = { ...groupSelectionBodyOf(requestBody), ...(cwd === undefined ? {} : { cwd }) }
      const streamCall: GroupSelectionApplyOptions = call ?? {}
      const wantsStream = streamCall.mode === 'stream' || requestBody.mode === 'stream'
      const meta = groupSelectionMetaOf(requestBody)
      try {
        const body = await request('model-groups/selection', 'PATCH', payload, call)
        const report = readGroupSelectionWriteReport(body['report'])
        const responseCwd = body['cwd'] === null || typeof body['cwd'] === 'string' ? body['cwd'] as string | null : null
        if (wantsStream) {
          streamCall.onFrame?.({
            kind: 'state',
            cwd: responseCwd,
            ...meta,
            result: { kind: 'report', report },
            report,
            ...(report.selection === undefined ? {} : { selection: report.selection }),
            ...(report.resolution === undefined ? {} : { resolution: report.resolution }),
            ...(report.unchanged === undefined ? {} : { unchanged: true }),
          })
        }
        return report
      } catch (error) {
        const aborted = error instanceof Error && error.name === 'AbortError'
        if (wantsStream && !aborted) {
          const controlled = error instanceof ControlClientError ? error : undefined
          const code = controlled?.code ?? 'internal'
          const message = controlled?.message ?? errorMessage(error)
          const cwdEcho = controlled?.cwd ?? null
          const report = controlled?.report !== undefined && isGroupSelectionReport(controlled.report)
            ? controlled.report
            : undefined
          const result = code === 'stale-plan'
            ? { kind: 'stale-plan' as const }
            : code === 'edit-rejected'
              ? { kind: 'plan-rejected' as const, rejections: controlled?.rejections ?? [] }
              : report !== undefined
                ? { kind: 'report' as const, report }
                : { kind: 'error' as const, code, message }
          streamCall.onFrame?.({
            kind: 'state',
            cwd: cwdEcho,
            ...meta,
            result,
            ...(report === undefined ? {} : { report }),
            ...(report?.selection === undefined ? {} : { selection: report.selection }),
            ...(report?.resolution === undefined ? {} : { resolution: report.resolution }),
            ...(report?.unchanged === undefined ? {} : { unchanged: true }),
            error: { code, message },
          })
        }
        throw error
      }
    },

    async applyGroupAvailability(requestBody, call) {
      const cwd = call?.cwd ?? options.cwd ?? requestBody.cwd
      const payload = { ...(requestBody as unknown as JsonRecord), ...(cwd === undefined ? {} : { cwd }) }
      const body = await request('model-groups/availability', 'PATCH', payload, call)
      return readGroupAvailabilityWriteReport(body['report'])
    },

    async planAgentWrite(target, edits, call) {
      return await writePlanRequest(agentWriteEndpoint(target, '/write-plans'), edits, call)
    },

    async applyAgentWrite(target, edits, call: ResourceWriteOptions | undefined) {
      const method = resourceWriteMethodOf('agent', edits)
      const payload: JsonRecord = { edits, ...(call?.base === undefined ? {} : { base: call.base }) }
      const { status, body } = await resourceWriteRequest(agentWriteEndpoint(target), method, payload, call)
      const outcome = parseResourceWriteOutcome<AgentResource>(status, body)
      return { ...outcome, status: outcome.status === 204 ? 204 : resourceWriteStatusOf(method) }
    },

    async planModelWrite(modelName, edits, call) {
      return await writePlanRequest(modelWriteEndpoint(modelName, '/write-plans'), edits, call)
    },

    async applyModelWrite(modelName, edits, call: ResourceWriteOptions | undefined) {
      const method = resourceWriteMethodOf('model', edits)
      const payload: JsonRecord = { edits, ...(call?.base === undefined ? {} : { base: call.base }) }
      const { status, body } = await resourceWriteRequest(modelWriteEndpoint(modelName), method, payload, call)
      const outcome = parseResourceWriteOutcome<ModelResource>(status, body)
      return { ...outcome, status: outcome.status === 204 ? 204 : resourceWriteStatusOf(method) }
    },

    async planAliasWrite(alias, edits, call) {
      return await writePlanRequest(aliasWriteEndpoint(alias, '/write-plans'), edits, call)
    },

    async applyAliasWrite(alias, edits, call: ResourceWriteOptions | undefined) {
      const method = resourceWriteMethodOf('alias', edits)
      const payload: JsonRecord = { edits, ...(call?.base === undefined ? {} : { base: call.base }) }
      const { status, body } = await resourceWriteRequest(aliasWriteEndpoint(alias), method, payload, call)
      const outcome = parseResourceWriteOutcome<AliasDefinition>(status, body)
      return { ...outcome, status: outcome.status === 204 ? 204 : resourceWriteStatusOf(method) }
    },
  }
}

/** Serialize one relation-projection query; absent optional fields stay absent. */
function registryViewQueryParams(query: RegistryViewQuery): Readonly<Record<keyof RegistryViewQuery, string | undefined>> {
  return {
    space: query.space,
    kind: query.kind,
    text: query.text,
    onlyIssues: query.onlyIssues === undefined ? undefined : String(query.onlyIssues),
    sort: query.sort,
    direction: query.direction,
  }
}

/**
 * Read the top-level relation-projection response shape. A 2xx body missing a
 * required member is a protocol error (500 internal), never a half-shaped view.
 */
function readRegistryView(body: JsonRecord): RegistryView {
  if (body.cwd !== null && typeof body.cwd !== 'string') {
    throw new ControlClientError(500, 'internal', 'control route registry-view has an invalid "cwd"')
  }
  for (const field of ['scope', 'query', 'counts', 'availability']) {
    if (!isRecord(body[field])) {
      throw new ControlClientError(500, 'internal', `control route response is missing or invalid "${field}"`)
    }
  }
  if (!Array.isArray(body.rows)) {
    throw new ControlClientError(500, 'internal', 'control route response is missing or invalid "rows"')
  }
  readHealthObservation(body)
  if (body.groups !== undefined && !isRecord(body.groups)) {
    throw new ControlClientError(500, 'internal', 'control route registry-view has an invalid "groups"')
  }
  return body as unknown as RegistryView
}

/**
 * Read the top-level prompt-lineage response shape. A 2xx body missing a
 * required member is a protocol error (500 internal), never a half-shaped view.
 */
function readPromptLineage(body: JsonRecord): PromptLineageView {
  if (body.cwd !== null && typeof body.cwd !== 'string') {
    throw new ControlClientError(500, 'internal', 'control route prompt-lineage has an invalid "cwd"')
  }
  if (!isRecord(body.scope)) {
    throw new ControlClientError(500, 'internal', 'control route response is missing or invalid "scope"')
  }
  if (!Array.isArray(body.layers)) {
    throw new ControlClientError(500, 'internal', 'control route response is missing or invalid "layers"')
  }
  if (!Array.isArray(body.models)) {
    throw new ControlClientError(500, 'internal', 'control route response is missing or invalid "models"')
  }
  return body as unknown as PromptLineageView
}

/** Read the abort flag through a call, so TS does not narrow the object state. */
function isAborted(signal: AbortSignal | undefined): boolean {
  return signal?.aborted === true
}

function etagOf(response: Response): string | undefined {
  const headers = response.headers as Headers | undefined
  const value = typeof headers?.get === 'function' ? headers.get('etag') : undefined
  return value === null ? undefined : value
}

/** HTTP ETags travel quoted; clients keep the unquoted logical token. */
function logicalEtagOf(response: Response): string | undefined {
  const raw = etagOf(response)
  if (raw === undefined) return undefined
  const match = /^"([^"]+)"$/u.exec(raw)
  return match?.[1]
}

function expectScope(body: JsonRecord, subject: string): void {
  if (body.cwd !== null && typeof body.cwd !== 'string') {
    throw new ControlClientError(500, 'internal', `control route ${subject} has an invalid "cwd"`)
  }
  if (!isRecord(body.scope)) {
    throw new ControlClientError(500, 'internal', `control route ${subject} is missing or invalid "scope"`)
  }
}

function readCollectionPayload<T extends { readonly cwd: string | null; readonly scope: object }>(body: JsonRecord, field: string): T {
  expectScope(body, field)
  if (!Array.isArray(body[field])) {
    throw new ControlClientError(500, 'internal', `control route ${field} is missing or invalid "${field}"`)
  }
  return body as unknown as T
}

function readFindingsPayload(body: JsonRecord): FindingsPayload {
  expectScope(body, 'findings')
  for (const field of ['agentDiagnostics', 'aliasDiagnostics', 'findings']) {
    if (!Array.isArray(body[field])) {
      throw new ControlClientError(500, 'internal', `control route findings is missing or invalid "${field}"`)
    }
  }
  return body as unknown as FindingsPayload
}

function readAssembliesPayload(body: JsonRecord): AssembliesPayload {
  expectScope(body, 'assemblies')
  if (!isRecord(body.assemblies)) {
    throw new ControlClientError(500, 'internal', 'control route assemblies is missing or invalid "assemblies"')
  }
  return body as unknown as AssembliesPayload
}

function readRegistryLayersPayload(body: JsonRecord): RegistryLayersPayload {
  expectScope(body, 'registry-layers')
  if (!Array.isArray(body.registryLayers)) {
    throw new ControlClientError(500, 'internal', 'control route registry-layers is missing or invalid "registryLayers"')
  }
  return body as unknown as RegistryLayersPayload
}

function readAgentDetailPayload(body: JsonRecord): AgentDetailPayload {
  expectScope(body, 'agent detail')
  readAgentResourceMetadata(body)
  if (typeof body.entryETag !== 'string' || body.entryETag.length === 0) {
    throw badAgentDetail('is missing or invalid "entryETag"')
  }
  readAgentDetailChunks(body.chunks)
  readAgentDetailDiagnostics(body.diagnostics)
  readAgentDetailFraming(body.framing)
  if (!Array.isArray(body.blocks)) {
    throw badAgentDetail('is missing or invalid "blocks"')
  }
  for (const [index, raw] of body.blocks.entries()) {
    if (!isRecord(raw)) throw badAgentDetail(`blocks[${index}] must be an object`)
    const { id, kind, file, text } = raw
    if (typeof id !== 'string' || typeof kind !== 'string' || typeof file !== 'string' || typeof text !== 'string') {
      throw badAgentDetail(`blocks[${index}] must carry id/kind/file/text strings`)
    }
    if (!AGENT_DETAIL_BLOCK_IDS.has(id) || !AGENT_DETAIL_BLOCK_IDS.has(kind)) {
      throw badAgentDetail(`blocks[${index}] must carry a valid BlockId`)
    }
  }
  return body as unknown as AgentDetailPayload
}

const AGENT_DETAIL_BLOCK_IDS: ReadonlySet<string> = new Set(['frontmatter', 'prose'])
const AGENT_DETAIL_ORIGINS: ReadonlySet<string> = new Set(['built-in', 'user'])
const AGENT_DETAIL_SPAWNS: ReadonlySet<string> = new Set(['spawn', 'fork'])

function badAgentDetail(problem: string): ControlClientError {
  return new ControlClientError(500, 'internal', `control route agent detail ${problem}`)
}

/** Validate the AgentResource metadata shared by the agent collection and detail responses. */
function readAgentResourceMetadata(body: JsonRecord): void {
  for (const field of ['agentName', 'name', 'description', 'providerId', 'path']) {
    if (typeof body[field] !== 'string') throw badAgentDetail(`is missing or invalid "${field}"`)
  }
  if (typeof body.origin !== 'string' || !AGENT_DETAIL_ORIGINS.has(body.origin)) {
    throw badAgentDetail('has an invalid "origin"')
  }
  if (typeof body.source !== 'string' || !Object.hasOwn(AGENT_SOURCE_RANK, body.source)) {
    throw badAgentDetail('has an invalid "source"')
  }
  if (!isRecord(body.extra) || Object.values(body.extra).some((value) => typeof value !== 'string')) {
    throw badAgentDetail('has an invalid "extra"')
  }
  for (const field of ['reasoningEffort', 'color', 'emoji']) {
    if (body[field] !== undefined && typeof body[field] !== 'string') throw badAgentDetail(`has an invalid "${field}"`)
  }
  if (body.spawn !== undefined && (typeof body.spawn !== 'string' || !AGENT_DETAIL_SPAWNS.has(body.spawn))) {
    throw badAgentDetail('has an invalid "spawn"')
  }
  for (const field of ['modelOrder', 'requiredTools', 'skills']) {
    const value = body[field]
    if (value !== undefined && (!Array.isArray(value) || value.some((item) => typeof item !== 'string'))) {
      throw badAgentDetail(`has an invalid "${field}"`)
    }
  }
  if (body.model !== undefined) {
    if (!Array.isArray(body.model)) throw badAgentDetail('has an invalid "model"')
    for (const [index, route] of body.model.entries()) {
      if (!isRecord(route) || typeof route.provider !== 'string' || typeof route.model !== 'string') {
        throw badAgentDetail(`has an invalid "model[${index}]"`)
      }
    }
  }
}

function readAgentDetailChunks(value: unknown): void {
  if (!Array.isArray(value)) throw badAgentDetail('is missing or invalid "chunks"')
  for (const [index, raw] of value.entries()) {
    if (!isRecord(raw)) throw badAgentDetail(`chunks[${index}] must be an object`)
    if (typeof raw.slot !== 'number' || !Number.isInteger(raw.slot) || raw.slot < 0) {
      throw badAgentDetail(`chunks[${index}].slot must be a nonnegative integer`)
    }
    if (typeof raw.etag !== 'string' || raw.etag.length === 0) {
      throw badAgentDetail(`chunks[${index}].etag must be a nonempty string`)
    }
  }
}

function readAgentDetailDiagnostics(value: unknown): void {
  if (!isRecord(value)) throw badAgentDetail('is missing or invalid "diagnostics"')
  for (const field of ['errors', 'hints']) {
    const count = value[field]
    if (typeof count !== 'number' || !Number.isInteger(count) || count < 0) {
      throw badAgentDetail(`diagnostics.${field} must be a nonnegative integer`)
    }
  }
}

function readAgentDetailFraming(value: unknown): void {
  if (!isRecord(value)) throw badAgentDetail('is missing or invalid "framing"')
  if (value.kind !== 'plain' && value.kind !== 'fenced') {
    throw badAgentDetail('framing.kind must be plain or fenced')
  }
  if (value.kind === 'fenced' && (typeof value.opening !== 'string' || typeof value.closing !== 'string')) {
    throw badAgentDetail('framing must carry opening and closing strings')
  }
}

function trimTrailingSlash(value: string): string {
  return value.endsWith('/') ? value.slice(0, -1) : value
}

function isRecord(value: unknown): value is JsonRecord {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

/**
 * Read one required member of a route response.
 *
 * 簇 P: the old signature took a third `label` argument that every call site
 * passed as the same string as `field`; a parameter that can only ever
 * duplicate another is noise, so the message reads `field` directly.
 */
function readField<T>(body: JsonRecord, field: string): T {
  const value = body[field]
  if (value === undefined) throw new ControlClientError(500, 'internal', `control route response is missing "${field}"`)
  return value as T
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

/** Serialize one group-selection request body for the PATCH / plan routes. */
function groupSelectionBodyOf(request: GroupSelectionRequest): JsonRecord {
  // Preserve the caller's envelope shape so malformed extra/misplaced fields
  // travel to the shared strict server reader instead of being silently dropped.
  return { ...(request as unknown as JsonRecord) }
}

/** Echo metadata used when a client-side stream callback is synthesised from a unary answer. */
function groupSelectionMetaOf(request: GroupSelectionRequest): {
  readonly group: string
  readonly layer: string
  readonly operation: GroupSelectionOperationKind
  readonly entry?: string
} {
  const operation: GroupSelectionOperationKind = typeof request.operation === 'string'
    ? request.operation
    : request.operation.kind
  return {
    group: request.group,
    layer: request.layer,
    operation,
    ...(request.entry === undefined ? {} : { entry: request.entry }),
  }
}

function isGroupSelectionReport(value: unknown): value is GroupSelectionWriteReport {
  return isRecord(value) && typeof value['group'] === 'string' && typeof value['outcome'] === 'string'
    && Array.isArray(value['results'])
}

/** Validate the group-selection report shape; malformed 2xx bodies are protocol errors. */
function readGroupSelectionWriteReport(value: unknown): GroupSelectionWriteReport {
  if (!isRecord(value)) throw new ControlClientError(500, 'internal', 'control route response is missing or invalid "report"')
  if (typeof value['group'] !== 'string' || typeof value['layer'] !== 'string' || typeof value['operation'] !== 'string') {
    throw new ControlClientError(500, 'internal', 'control route group selection report is missing group/layer/operation')
  }
  if (typeof value['outcome'] !== 'string') {
    throw new ControlClientError(500, 'internal', 'control route group selection report is missing "outcome"')
  }
  if (typeof value['writeState'] !== 'string') {
    throw new ControlClientError(500, 'internal', 'control route group selection report is missing "writeState"')
  }
  if (typeof value['changed'] !== 'boolean') {
    throw new ControlClientError(500, 'internal', 'control route group selection report is missing "changed"')
  }
  if (!Array.isArray(value['results']) || !Array.isArray(value['digests'])) {
    throw new ControlClientError(500, 'internal', 'control route group selection report is missing results/digests arrays')
  }
  if (!Array.isArray(value['diagnostics'])) {
    throw new ControlClientError(500, 'internal', 'control route group selection report is missing "diagnostics"')
  }
  return value as unknown as GroupSelectionWriteReport
}

/** Validate the group-availability report shape; malformed 2xx bodies are protocol errors. */
function readGroupAvailabilityWriteReport(value: unknown): GroupAvailabilityWriteReport {
  if (!isRecord(value)) throw new ControlClientError(500, 'internal', 'control route response is missing or invalid "report"')
  if (typeof value['group'] !== 'string') {
    throw new ControlClientError(500, 'internal', 'control route group availability report is missing "group"')
  }
  const action = value['action']
  if (action !== 'open' && action !== 'close') {
    throw new ControlClientError(500, 'internal', 'control route group availability report has an invalid "action"')
  }
  if (!Array.isArray(value['results'])) {
    throw new ControlClientError(500, 'internal', 'control route group availability report is missing its "results" array')
  }
  if (!Array.isArray(value['digests'])) {
    throw new ControlClientError(500, 'internal', 'control route group availability report is missing its "digests" array')
  }
  if (!Array.isArray(value['skipped'])) {
    throw new ControlClientError(500, 'internal', 'control route group availability report is missing its "skipped" array')
  }
  for (const [index, raw] of value['skipped'].entries()) {
    if (!isRecord(raw) || typeof raw['name'] !== 'string' || (raw['reason'] !== 'built-in' && raw['reason'] !== 'missing-path')) {
      throw new ControlClientError(500, 'internal', `control route group availability report skipped[${index}] is invalid`)
    }
  }
  if (value['unchanged'] !== undefined && value['unchanged'] !== true) {
    throw new ControlClientError(500, 'internal', 'control route group availability report has an invalid "unchanged"')
  }
  return value as unknown as GroupAvailabilityWriteReport
}

/** Read and validate the shared top-level observation state of a route body. */
function readHealthObservation(body: JsonRecord): HealthObservation {
  const raw = body.healthObservation
  if (!isRecord(raw)) {
    throw new ControlClientError(500, 'internal', 'control route response is missing "healthObservation"')
  }
  if (raw.state === 'ready') {
    if (typeof raw.observedAt !== 'number' || !Number.isFinite(raw.observedAt)) {
      throw new ControlClientError(500, 'internal', 'control route healthObservation is missing a valid "observedAt"')
    }
    return { state: 'ready', observedAt: raw.observedAt }
  }
  if (raw.state === 'unavailable') return { state: 'unavailable' }
  if (raw.state === 'error') {
    if (raw.code !== 'observation-read-failed' && raw.code !== 'observation-invalid-shape') {
      throw new ControlClientError(500, 'internal', 'control route healthObservation has an unknown error code')
    }
    return { state: 'error', code: raw.code }
  }
  throw new ControlClientError(500, 'internal', 'control route healthObservation has an unknown state')
}

/** Map a non-2xx wire body onto the shared client error. */
function errorFromBody(status: number, body: JsonRecord): ControlClientError {
  const error = isRecord(body.error) ? body.error : {}
  const code = typeof error.code === 'string' ? error.code : defaultCode(status)
  const message = typeof error.message === 'string' ? error.message : `control route failed with HTTP ${status}`
  const rejections = Array.isArray(body.rejections) ? (body.rejections as readonly WriteRejection[]) : undefined
  const report = isRecord(body.report) ? (body.report as unknown as WriteReport) : undefined
  const cwd = body.cwd === null || typeof body.cwd === 'string' ? body.cwd : undefined
  return new ControlClientError(status, code, message, {
    rejections,
    report,
    ...(cwd === undefined ? {} : { cwd }),
  })
}

function defaultCode(status: number): string {
  switch (status) {
    case 400:
      return 'invalid-request'
    case 401:
      return 'unauthorized'
    case 403:
      return 'forbidden'
    case 404:
      return 'not-found'
    case 409:
      return 'conflict'
    case 413:
      return 'payload-too-large'
    case 415:
      return 'unsupported-media-type'
    case 499:
      return 'aborted'
    default:
      return 'internal'
  }
}
