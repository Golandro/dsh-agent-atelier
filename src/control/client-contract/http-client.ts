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
import { resolveCallCwd } from './call-scope.ts'
import { createHttpLegacySurface } from './http-legacy.ts'
import {
  groupAvailabilityReportShapeProblem,
  groupSelectionErrorResultOf,
  groupSelectionMetaOf,
  groupSelectionReportShapeProblem,
  groupSelectionStateFrameOf,
} from './group-selection-client.ts'
import {
  encodeResourcePathSegment,
  resourceWriteMethodOf,
  resourceWriteOutcomeOf,
  type ResourceWriteMethod,
  type ResourceWriteOutcome,
} from './resource-write-port.ts'
import { AGENT_SOURCE_RANK } from '../../contract/index.ts'
import {
  ResultValidationError,
  validateAgentCollectionPayload,
  validateAgentDetailPayload,
  validateAgentResource,
  validateAliasCollectionPayload,
  validateAliasResource,
  validateModelCollectionPayload,
  validateModelResource,
} from './result-validation.ts'

import type { ControlClient, ControlClientOptions } from './call-contract.ts'
import type { ControlClientWithCapabilities } from './capabilities.ts'
import type { PromptLineageView } from '../prompt-lineage.ts'
import type {
  AgentResource,
  AgentResourceIdentity,
  AssembliesPayload,
  FindingsPayload,
  ModelResource,
  RegistryLayersPayload,
} from './read-resources.ts'
import type { ReadTokenOptions, ReadTokenResult } from './read-token-port.ts'
import type { ResourceWriteOptions } from './resource-write-port.ts'
import type { AgentChainReport } from '../session.ts'
import type { HealthObservation } from '../health-observation.ts'
import type { RegistryView, RegistryViewQuery } from '../registry-view.ts'
import type { AgentDetailPayload, ComposedAgentDocument } from '../document/index.ts'
import type { DocumentEdit } from '../document/types.ts'
import type {
  ControlStatePayload,
} from './read-contract.ts'
import type {
  GroupAvailabilityWriteReport,
  GroupSelectionPlan,
  GroupSelectionRequest,
  GroupSelectionWriteReport,
} from '../group-write-contract.ts'
import type { RegistryEdit } from '../write-kernel/registry-edit-contract.ts'
import type { WritePlan, WriteRejection, WriteReport } from '../write-kernel/write-contract.ts'
import type { GroupSelectionApplyOptions } from './group-selection-port.ts'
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
export function createHttpControlClient(options: HttpControlClientOptions = {}): ControlClientWithCapabilities {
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
    const cwd = resolveCallCwd(call, options)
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
    validate: (value: unknown, subject?: string) => Resource,
  ): ResourceWriteOutcome<Resource> {
    if (status === 204) return resourceWriteOutcomeOf<Resource>(204, undefined, false)
    if (status !== 200 && status !== 201) {
      throw new ControlClientError(500, 'internal', `control route resource write returned unexpected status ${status}`)
    }
    if (body.unchanged !== undefined && typeof body.unchanged !== 'boolean') {
      throw new ControlClientError(500, 'internal', 'control route resource write has an invalid "unchanged"')
    }
    const unchanged = body.unchanged === true
    const { unchanged: _unchanged, ...resource } = body
    if (Object.keys(resource).length === 0) {
      throw new ControlClientError(500, 'internal', 'control route resource write is missing its resource representation')
    }
    let validated: Resource
    try {
      validated = validate(resource, 'resource')
    } catch (error) {
      if (error instanceof ResultValidationError) {
        throw new ControlClientError(500, 'internal', error.message)
      }
      throw error
    }
    return resourceWriteOutcomeOf<Resource>(status, validated, unchanged)
  }

  function parseResourceOutcome<Resource>(
    method: ResourceWriteMethod,
    status: number,
    body: JsonRecord,
    validate: (value: unknown, subject?: string) => Resource,
  ): ResourceWriteOutcome<Resource> {
    if (method === 'DELETE') {
      if (status !== 204) {
        throw new ControlClientError(500, 'internal', 'DELETE resource write must return 204 without a resource body')
      }
      return parseResourceWriteOutcome<Resource>(status, body, validate)
    }
    if (status === 204) {
      throw new ControlClientError(500, 'internal', 'non-DELETE resource write must return 200 or 201 with a resource representation')
    }
    return parseResourceWriteOutcome<Resource>(status, body, validate)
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

  function readChainReportPayload(body: JsonRecord): AgentChainReport {
    const report = readField<ChainResolutionReport>(body, 'report')
    // Two wire fields, one domain shape: the exhausted flag is checked, not
    // defaulted, so a schema drift cannot read as "the chain resolved".
    const exhausted = body.exhausted
    if (typeof exhausted !== 'boolean') {
      throw new ControlClientError(500, 'internal', 'control route response is missing "exhausted"')
    }
    return { report, exhausted, healthObservation: readHealthObservation(body) }
  }

  const legacy = createHttpLegacySurface({
    request: (endpoint, method, payload, call, query, cwdPlacement) =>
      request(endpoint, method, payload, call, query, cwdPlacement),
    snapshotReaders: {
      state: stateValue,
      agents: (body) => validatedResult(() => validateAgentCollectionPayload(body, 'listAgents')),
      models: (body) => validatedResult(() => validateModelCollectionPayload(body, 'listModels')),
      aliases: (body) => validatedResult(() => validateAliasCollectionPayload(body, 'listAliases')),
      findings: readFindingsPayload,
      assemblies: readAssembliesPayload,
      registryLayers: readRegistryLayersPayload,
      promptLineage: readPromptLineage,
    },
    composeDocument: (body) => readField<ComposedAgentDocument>(body, 'document'),
    chainReport: readChainReportPayload,
    writePlan: (body) => readField<WritePlan>(body, 'plan'),
  })

  const capabilities: Omit<ControlClientWithCapabilities, keyof ControlClient> = {

    async readSnapshot(call) {
      return await requestRead('state', stateValue, call)
    },

    async readAgentDetail(target, call) {
      const body = await request(agentResourceEndpoint(target), 'GET', undefined, call)
      return readAgentDetailPayload(body)
    },

    async readAgentChainReport(target, call) {
      const body = await request(agentResourceEndpoint(target, 'chain-report'), 'GET', undefined, call)
      return readChainReportPayload(body)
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
      return validatedResult(() => validateAgentCollectionPayload(body, 'listAgents'))
    },

    async readFindings(call) {
      return readFindingsPayload(await request('findings', 'GET', undefined, call))
    },

    async readAssemblies(call) {
      return readAssembliesPayload(await request('assemblies', 'GET', undefined, call))
    },

    async readModels(call) {
      const body = await request('models', 'GET', undefined, call)
      return validatedResult(() => validateModelCollectionPayload(body, 'listModels'))
    },

    async readAliases(call) {
      const body = await request('aliases', 'GET', undefined, call)
      return validatedResult(() => validateAliasCollectionPayload(body, 'listAliases'))
    },

    async readPromptLineage(call) {
      return await requestRead('prompt-lineage', readPromptLineage, call)
    },

    async planGroupSelection(requestBody, call) {
      const cwd = resolveCallCwd(call, options, requestBody)
      const payload = { ...groupSelectionBodyOf(requestBody), ...(cwd === undefined ? {} : { cwd }) }
      const body = await request('model-groups/selection/plan', 'POST', payload, call)
      const plan = body.plan
      if (!isRecord(plan) || typeof plan['base'] !== 'string' || !Array.isArray(plan['rejections'])) {
        throw new ControlClientError(500, 'internal', 'control route response has an invalid group selection plan')
      }
      return plan as unknown as GroupSelectionPlan
    },

    async applyGroupSelection(requestBody, call) {
      const cwd = resolveCallCwd(call, options, requestBody)
      const payload = { ...groupSelectionBodyOf(requestBody), ...(cwd === undefined ? {} : { cwd }) }
      const streamCall: GroupSelectionApplyOptions = call ?? {}
      const wantsStream = streamCall.mode === 'stream' || requestBody.mode === 'stream'
      const meta = groupSelectionMetaOf(requestBody)
      try {
        const body = await request('model-groups/selection', 'PATCH', payload, call)
        const report = readGroupSelectionWriteReport(body['report'])
        const responseCwd = body['cwd'] === null || typeof body['cwd'] === 'string' ? body['cwd'] as string | null : null
        if (wantsStream) {
          streamCall.onFrame?.(groupSelectionStateFrameOf({
            cwd: responseCwd,
            meta,
            result: { kind: 'report', report },
          }))
        }
        return report
      } catch (error) {
        const aborted = error instanceof Error && error.name === 'AbortError'
        if (wantsStream && !aborted) {
          const controlled = error instanceof ControlClientError ? error : undefined
          const code = controlled?.code ?? 'internal'
          const message = controlled?.message ?? errorMessage(error)
          const cwdEcho = controlled?.cwd ?? null
          const errorOutcome = groupSelectionErrorResultOf({
            code,
            message,
            rejections: controlled?.rejections,
            report: controlled?.report,
          })
          streamCall.onFrame?.(groupSelectionStateFrameOf({
            cwd: cwdEcho,
            meta,
            result: errorOutcome.result,
            report: errorOutcome.report,
            error: { code, message },
          }))
        }
        throw error
      }
    },

    async applyGroupAvailability(requestBody, call) {
      const cwd = resolveCallCwd(call, options, requestBody)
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
      return parseResourceOutcome<AgentResource>(method, status, body, validateAgentResource)
    },

    async planModelWrite(modelName, edits, call) {
      return await writePlanRequest(modelWriteEndpoint(modelName, '/write-plans'), edits, call)
    },

    async applyModelWrite(modelName, edits, call: ResourceWriteOptions | undefined) {
      const method = resourceWriteMethodOf('model', edits)
      const payload: JsonRecord = { edits, ...(call?.base === undefined ? {} : { base: call.base }) }
      const { status, body } = await resourceWriteRequest(modelWriteEndpoint(modelName), method, payload, call)
      return parseResourceOutcome<ModelResource>(method, status, body, validateModelResource)
    },

    async planAliasWrite(alias, edits, call) {
      return await writePlanRequest(aliasWriteEndpoint(alias, '/write-plans'), edits, call)
    },

    async applyAliasWrite(alias, edits, call: ResourceWriteOptions | undefined) {
      const method = resourceWriteMethodOf('alias', edits)
      const payload: JsonRecord = { edits, ...(call?.base === undefined ? {} : { base: call.base }) }
      const { status, body } = await resourceWriteRequest(aliasWriteEndpoint(alias), method, payload, call)
      return parseResourceOutcome<AliasDefinition>(method, status, body, validateAliasResource)
    },
  }
  return { ...capabilities, ...legacy }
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

function validatedResult<T>(validate: () => T): T {
  try {
    return validate()
  } catch (error) {
    if (error instanceof ResultValidationError) throw new ControlClientError(500, 'internal', error.message)
    throw error
  }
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
  readAgentResourceMetadata(body)
  validatedResult(() => validateAgentDetailPayload(body, 'agentDetail'))
  for (const [index, raw] of (body.blocks as readonly unknown[]).entries()) {
    const block = raw as JsonRecord
    if (!AGENT_DETAIL_BLOCK_IDS.has(block.id as string) || !AGENT_DETAIL_BLOCK_IDS.has(block.kind as string)) {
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

/** Serialize one group-selection request body for the PATCH / plan routes. */
function groupSelectionBodyOf(request: GroupSelectionRequest): JsonRecord {
  // Preserve the caller's envelope shape so malformed extra/misplaced fields
  // travel to the shared strict server reader instead of being silently dropped.
  return { ...(request as unknown as JsonRecord) }
}

/** Validate the group-selection report shape; malformed 2xx bodies are protocol errors. */
function readGroupSelectionWriteReport(value: unknown): GroupSelectionWriteReport {
  const problem = groupSelectionReportShapeProblem(value)
  if (problem !== undefined) {
    throw new ControlClientError(500, 'internal', groupSelectionReportProblemMessage(problem))
  }
  return value as unknown as GroupSelectionWriteReport
}

function groupSelectionReportProblemMessage(problem: ReturnType<typeof groupSelectionReportShapeProblem>): string {
  switch (problem) {
    case 'not-object':
      return 'control route response is missing or invalid "report"'
    case 'missing-meta':
      return 'control route group selection report is missing group/layer/operation'
    case 'missing-outcome':
      return 'control route group selection report is missing "outcome"'
    case 'missing-write-state':
      return 'control route group selection report is missing "writeState"'
    case 'missing-changed':
      return 'control route group selection report is missing "changed"'
    case 'missing-results-digests':
      return 'control route group selection report is missing results/digests arrays'
    case 'missing-diagnostics':
      return 'control route group selection report is missing "diagnostics"'
    default:
      return 'control route group selection report is invalid'
  }
}

/** Validate the group-availability report shape; malformed 2xx bodies are protocol errors. */
function readGroupAvailabilityWriteReport(value: unknown): GroupAvailabilityWriteReport {
  const problem = groupAvailabilityReportShapeProblem(value)
  if (problem !== undefined) {
    throw new ControlClientError(500, 'internal', groupAvailabilityReportProblemMessage(problem))
  }
  return value as unknown as GroupAvailabilityWriteReport
}

function groupAvailabilityReportProblemMessage(problem: NonNullable<ReturnType<typeof groupAvailabilityReportShapeProblem>>): string {
  switch (problem.kind) {
    case 'not-object':
      return 'control route response is missing or invalid "report"'
    case 'missing-group':
      return 'control route group availability report is missing "group"'
    case 'invalid-action':
      return 'control route group availability report has an invalid "action"'
    case 'missing-results':
      return 'control route group availability report is missing its "results" array'
    case 'missing-digests':
      return 'control route group availability report is missing its "digests" array'
    case 'missing-skipped':
      return 'control route group availability report is missing its "skipped" array'
    case 'invalid-skipped':
      return `control route group availability report skipped[${problem.index}] is invalid`
    case 'invalid-unchanged':
      return 'control route group availability report has an invalid "unchanged"'
  }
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
