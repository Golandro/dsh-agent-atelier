/**
 * The agent-atelier wire contract (ticket 12 / #255 / #261): request validation,
 * the exact routes and the /agents + /models + /aliases prefix resources,
 * single-entity resource writes / write-plans, per-edit rejection semantics,
 * and the status mapping. The
 * handler only validates the envelope → calls the shared control endpoint
 * handler → serializes the result; no domain rule is re-implemented here.
 *
 * Frozen shapes:
 *   GET  /agent-atelier/state?cwd=…        → { cwd, scope } (+ content ETag)
 *   GET  /agent-atelier/registry-view?space=…&kind=… → { cwd, scope, query, rows, counts, availability, groups?, healthObservation } (+ ETag)
 *   GET  /agent-atelier/prompt-lineage?cwd=… → PromptLineageView (+ ETag)
 *   GET  /agent-atelier/agents?cwd=…       → { cwd, scope, agents } (no HTTP ETag)
 *   GET  /agent-atelier/models?cwd=…       → { cwd, scope, models } (no HTTP ETag)
 *   GET  /agent-atelier/aliases?cwd=…      → { cwd, scope, aliases } (no HTTP ETag)
 *   GET  /agent-atelier/findings?cwd=…     → { cwd, scope, agentDiagnostics, aliasDiagnostics, findings }
 *   GET  /agent-atelier/assemblies?cwd=…   → { cwd, scope, assemblies }
 *   GET  /agent-atelier/registry-layers?cwd=… → { cwd, scope, registryLayers }
 *   GET  /agent-atelier/agents/<provider>/<origin>/<name>?cwd=… → metadata + entryETag + chunks + framing + blocks (no body, no HTTP ETag)
 *   GET  /agent-atelier/agents/<provider>/<origin>/<name>/chunks?cwd=… → ChunkPayload[] (raw array; no HTTP ETag)
 *   GET  /agent-atelier/agents/<provider>/<origin>/<name>/chain-report?cwd=… → { cwd, report, exhausted, healthObservation } (canonical; no HTTP ETag)
 *   POST /agent-atelier/agents/<provider>/<origin>/<name>/prompt-previews?cwd=… → prompt preview (canonical; marker + JSON content-type)
 *   GET  /agent-atelier/agents/<provider>/<origin>/<name>/chunks/<slot>?cwd=… → text/plain, strong ETag, exact 304/404
 *   GET  /agent-atelier/models/<modelName>?cwd=… → metadata + entryETag + chunks (no sysPrompt, no HTTP ETag)
 *   GET  /agent-atelier/models/<modelName>/chunks?cwd=… → ChunkPayload[] (raw array; no HTTP ETag)
 *   GET  /agent-atelier/models/<modelName>/chunks/<slot>?cwd=… → text/plain, strong ETag, exact 304/404
 *   PATCH /agent-atelier/agents/<provider>/<origin>/<name> {edits[], base?} → 200 representation (+ top-level unchanged?: true)
 *   PATCH|POST|DELETE /agent-atelier/models/<modelName> {edits[], base?} → 200 / 201 representation | 204 (no body)
 *   PATCH|POST|DELETE /agent-atelier/aliases/<alias> {edits[], base?} → 200 / 201 representation | 204 (no body)
 *   POST /agent-atelier/agents/<provider>/<origin>/<name>/write-plans {edits[]} → WritePlan (no {cwd, plan} wrapper)
 *   POST /agent-atelier/models/<modelName>/write-plans {edits[]} → WritePlan
 *   POST /agent-atelier/aliases/<alias>/write-plans {edits[]} → WritePlan
 *   DELETE /agent-atelier/cache?cwd=…       → 204 no body (canonical; marker header only, scoped by soft cwd, idempotent)
 *   POST /agent-atelier/compose {agentName}→ { cwd, document } (legacy action route)
 *   POST /agent-atelier/chain {agentName}  → { cwd, report, exhausted } (compat alias of .../chain-report)
 *   POST /agent-atelier/plan {edits[]}     → { cwd, plan } (rejections are data)
 *   POST /agent-atelier/commit {edits[]}   → { cwd, report } | 400 {error, rejections}
 *   POST /agent-atelier/registry {edit}    → { cwd, report }
 *   PATCH /agent-atelier/model-groups/selection {group, layer, operation, entry?, base?, mode?}
 *                                          → { cwd, report } | 409 stale-plan | 400 edit-rejected
 *   PATCH /agent-atelier/model-groups/availability {group, action: open|close}
 *                                          → { cwd, report } | 400 edit-rejected (no plan/base/stream)
 *   POST /agent-atelier/invalidate         → { ok: true, scanId } (legacy full-clear compat alias)
 *   POST /agent-atelier/prompt-preview {agentName} → preview response (compat alias of .../prompt-previews) (票 83)
 *
 * Workspace scope is a soft boundary (ticket 37 / ADR-0007): `cwd` is a scan
 * starting point, not an identity. A missing, malformed (non-absolute, empty,
 * NUL-bearing, over-long) cwd is not a request error — it means user-global,
 * so the routes scan the user-level and bundled roots only, and the echoed
 * `cwd` is `null`. A non-string cwd is still a 400 (protocol misuse). The
 * echo carries no `process.cwd()` fallback any more: the host never picks a
 * workspace on the caller's behalf.
 *
 * Every mutation requires the `x-dsh-agent-atelier: 1` marker header and
 * (except `DELETE /cache`, which requires only the marker) a JSON
 * `content-type` and a body (all non-GET resource writes / write-plans included). Read-only
 * routes require neither marker, content-type, nor body. The envelope policy is
 * declared per route/subresource, never a coarse "non-mutation" check. The host
 * WebServer applies route admission (`auth`) before dispatch. The three manifest
 * GET routes carry their content token as a quoted strong `ETag` and honour an
 * exact single-token `If-None-Match` with a bodyless 304; `*`, lists and weak
 * tags never match. Chunk routes carry their chunk digest ETag and support the
 * same exact conditional read.
 *
 * Unlike the three GET read routes, `/prompt-preview` (ticket 83) is a POST route
 * that changes no document, no registry entry and no session, but it is **not**
 * side-effect free: it runs the real
 * `system-prompt/assemble` waterfall, so every handler any plugin registered is
 * executed, with whatever IO or cache writes that handler does. The route says
 * so in its own body (`sideEffects`), because the caller is a browser panel that
 * cannot read this comment. Its degradation tiers are the read face's own
 * answer (a 200 carrying `degraded`), so this handler maps exactly one failure
 * of its own: an unknown agent is a 404, like every other route.
 */
import { Buffer } from 'node:buffer'

import {
  CLIENT_MARKER_HEADER,
  CLIENT_MARKER_VALUE,
  EndpointUnavailableError,
  InvalidWriteRequestError,
  ResourceNotFoundError,
  UnknownAgentError,
  createControlHandler,
  errorMessage,
  foldGroupSelectionReport,
  foldWriteReport,
  isAbortError,
  normalizeEndpointCwd,
  throwIfAborted,
} from '../../control/index.ts'
import { ENDPOINT_OPERATIONS } from '../../control/client-contract/endpoint-operations.ts'
import { FRONTMATTER_FIELD_KEYS, isFrontmatterField } from '../../yaml/index.ts'
import {
  ALIAS_REGISTRY_LAYER_SOURCES,
  REGISTRY_KINDS,
  REGISTRY_SPACES,
  REGISTRY_VIEW_DIRECTIONS,
  REGISTRY_VIEW_SORTS,
} from '../../contract/index.ts'
import {
  MAX_AGENT_NAME_LENGTH,
  MAX_BODY_BYTES,
  MAX_EDITS,
  MAX_FIELD_ITEMS,
  MAX_FIELD_VALUE_LENGTH,
  MAX_QUERY_TEXT_LENGTH,
  MAX_TEXT_LENGTH,
} from './limits.ts'

import type {
  ControlCore,
  ControlHandler,
  ChunkPayload,
  DocumentEdit,
  EndpointCallOptions,
  EndpointRead,
  GroupAvailabilityRequest,
  GroupSelectionRequest,
  RegistryEdit,
  RegistryViewQuery,
  ResourceWriteEndpointResult,
  WriteRejection,
  WriteReport,
} from '../../control/index.ts'
import type { AliasRegistryLayerSource } from '../../contract/index.ts'
import type { PromptPreview } from './prompt-preview.ts'

/** Root of the plugin's exact route namespace. */
export const CONTROL_BASE_PATH = '/agent-atelier'

/** Envelope applied before a route handler runs. */
type RouteEnvelope = 'read-only' | 'mutation' | 'marker-json' | 'marker-only'

/** Local REST route declarations; exact and prefix paths stay wire-owned. */
const EXACT_ROUTE_DECLARATIONS = [
  { path: `${CONTROL_BASE_PATH}/state`, name: 'state', methods: ['GET'], envelope: 'read-only' },
  { path: `${CONTROL_BASE_PATH}/compose`, name: 'compose', methods: ['POST'], envelope: 'mutation' },
  { path: `${CONTROL_BASE_PATH}/chain`, name: 'chain', methods: ['POST'], envelope: 'mutation' },
  { path: `${CONTROL_BASE_PATH}/plan`, name: 'plan', methods: ['POST'], envelope: 'mutation' },
  { path: `${CONTROL_BASE_PATH}/commit`, name: 'commit', methods: ['POST'], envelope: 'mutation' },
  { path: `${CONTROL_BASE_PATH}/registry`, name: 'registry', methods: ['POST'], envelope: 'mutation' },
  { path: `${CONTROL_BASE_PATH}/model-groups/selection`, name: 'model-group-selection', methods: ['PATCH'], envelope: 'mutation' },
  { path: `${CONTROL_BASE_PATH}/model-groups/selection/plan`, name: 'model-group-selection-plan', methods: ['POST'], envelope: 'mutation' },
  { path: `${CONTROL_BASE_PATH}/model-groups/availability`, name: 'model-group-availability', methods: ['PATCH'], envelope: 'mutation' },
  { path: `${CONTROL_BASE_PATH}/invalidate`, name: 'invalidate', methods: ['POST'], envelope: 'mutation' },
  { path: `${CONTROL_BASE_PATH}/cache`, name: 'cache', methods: ['DELETE'], envelope: 'marker-only' },
  { path: `${CONTROL_BASE_PATH}/prompt-preview`, name: 'prompt-preview', methods: ['POST'], envelope: 'mutation' },
  { path: `${CONTROL_BASE_PATH}/registry-view`, name: 'registry-view', methods: ['GET'], envelope: 'read-only' },
  { path: `${CONTROL_BASE_PATH}/prompt-lineage`, name: 'prompt-lineage', methods: ['GET'], envelope: 'read-only' },
  { path: `${CONTROL_BASE_PATH}/findings`, name: 'findings', methods: ['GET'], envelope: 'read-only' },
  { path: `${CONTROL_BASE_PATH}/assemblies`, name: 'assemblies', methods: ['GET'], envelope: 'read-only' },
  { path: `${CONTROL_BASE_PATH}/registry-layers`, name: 'registry-layers', methods: ['GET'], envelope: 'read-only' },
] as const satisfies readonly { readonly path: string; readonly name: string; readonly methods: readonly string[]; readonly envelope: RouteEnvelope }[]

/** Prefix resources shared by collection and item/chunk reads (#252). */
const PREFIX_ROUTE_DECLARATIONS = [
  { path: `${CONTROL_BASE_PATH}/agents`, name: 'agents', methods: ['GET'] },
  { path: `${CONTROL_BASE_PATH}/models`, name: 'models', methods: ['GET'] },
  { path: `${CONTROL_BASE_PATH}/aliases`, name: 'aliases', methods: ['GET'] },
] as const

const ROUTE_DECLARATIONS = [...EXACT_ROUTE_DECLARATIONS, ...PREFIX_ROUTE_DECLARATIONS] as const

/** All route base paths registered on `ctx.webServer`; exact plus prefix resources. */
export const CONTROL_ROUTE_PATHS = ROUTE_DECLARATIONS.map((route) => route.path) as unknown as RoutePaths<typeof ROUTE_DECLARATIONS>

/** Prefix-registered resource bases (`/agents`, `/models`). */
export const CONTROL_PREFIX_ROUTE_PATHS: readonly string[] = PREFIX_ROUTE_DECLARATIONS.map((route) => route.path)

type RoutePaths<Routes extends readonly { readonly path: string }[]> = {
  readonly [K in keyof Routes]: Routes[K] extends { readonly path: infer Path extends string } ? Path : never
}

/** Transport-boundary limits live in ./limits.ts so the RPC codecs share them (#199). */
export {
  MAX_AGENT_NAME_LENGTH,
  MAX_BODY_BYTES,
  MAX_CWD_LENGTH,
  MAX_EDITS,
  MAX_FIELD_ITEMS,
  MAX_FIELD_VALUE_LENGTH,
  MAX_QUERY_TEXT_LENGTH,
  MAX_TEXT_LENGTH,
} from './limits.ts'

/**
 * Mutation marker header and its only accepted value — the one shared
 * definition lives in `src/control/client-contract/client-errors.ts` (browser-safe, so the
 * HTTP client and this wire cannot drift); re-exported here because host-side
 * consumers import the wire's surface.
 */
export { CLIENT_MARKER_HEADER, CLIENT_MARKER_VALUE }

type ExactRouteName = (typeof EXACT_ROUTE_DECLARATIONS)[number]['name']
type PrefixRouteName = (typeof PREFIX_ROUTE_DECLARATIONS)[number]['name']
type RouteName = (typeof ROUTE_DECLARATIONS)[number]['name']

interface DispatchRoute {
  readonly kind: 'exact' | 'prefix'
  readonly name: RouteName
  readonly methods: readonly string[]
  readonly envelope: RouteEnvelope
}

const ROUTES: Readonly<Record<string, {
  readonly name: ExactRouteName
  readonly methods: readonly string[]
  readonly envelope: RouteEnvelope
}>> = Object.fromEntries(
  EXACT_ROUTE_DECLARATIONS.map((route) => [route.path, { name: route.name, methods: route.methods, envelope: route.envelope }]),
)

interface PrefixRoute {
  readonly path: string
  readonly name: PrefixRouteName
  readonly methods: readonly string[]
}

const PREFIX_ROUTES: readonly PrefixRoute[] = [...PREFIX_ROUTE_DECLARATIONS]
  .sort((left, right) => right.path.length - left.path.length)

/** Everything the route handler hands the pure dispatcher. */
export interface ControlDispatchInput {
  readonly control: ControlCore
  readonly method: string
  readonly pathname: string
  readonly search: URLSearchParams
  readonly headers: Readonly<Record<string, string | string[] | undefined>>
  readonly bodyText: string | null
  readonly signal?: AbortSignal | undefined
  /** Monotonic per-route scan id, echoed only by invalidate / prompt-preview. */
  readonly scanId: number
  /**
   * The prompt-preview read face (ticket 83). It needs a live context to reach
   * the host services, so it is built by the ui-host row and handed in; a
   * dispatcher without it answers 503 rather than pretending the route works.
   */
  readonly preview?: PromptPreview | undefined
  /**
   * The shared dual-compatible handler (#199). The ui-host row passes the same
   * instance it registers with Typert so both faces share one revision token;
   * direct dispatchers omit it and get one cached per core.
   */
  readonly handler?: ControlHandler | undefined
}

/** Status + JSON body (or raw text for chunks) and optional response headers. */
export interface ControlDispatchResult {
  readonly status: number
  /** The JSON body; `undefined` on bodyless 304/chunk answers. */
  readonly body: unknown
  /** Raw response text for `text/plain` chunk answers; absent for JSON answers. */
  readonly text?: string | undefined
  readonly headers?: Readonly<Record<string, string>> | undefined
}

/** One handler per core for direct dispatcher callers that do not supply one. */
const HANDLERS: WeakMap<ControlCore, ControlHandler> = new WeakMap()

function handlerOf(input: ControlDispatchInput): ControlHandler {
  if (input.handler !== undefined) return input.handler
  let handler = HANDLERS.get(input.control)
  if (handler === undefined) {
    handler = createControlHandler({ core: input.control })
    HANDLERS.set(input.control, handler)
  }
  return handler
}

function callOf(input: ControlDispatchInput): EndpointCallOptions {
  return {
    signal: input.signal,
    scanId: input.scanId,
    ...(input.preview === undefined ? {} : { preview: input.preview }),
  }
}

const ROUTE_HANDLERS: Readonly<Record<ExactRouteName, (input: ControlDispatchInput) => Promise<ControlDispatchResult>>> = {
  state: handleState,
  'registry-view': handleRegistryView,
  'prompt-lineage': handlePromptLineage,
  findings: handleFindings,
  assemblies: handleAssemblies,
  'registry-layers': handleRegistryLayers,
  compose: handleCompose,
  chain: handleChain,
  plan: handlePlan,
  commit: handleCommit,
  registry: handleRegistry,
  'model-group-selection': handleGroupSelection,
  'model-group-selection-plan': handleGroupSelectionPlan,
  'model-group-availability': handleGroupAvailability,
  invalidate: handleInvalidate,
  cache: handleCache,
  'prompt-preview': handlePromptPreview,
}

const PREFIX_ROUTE_HANDLERS: Readonly<Record<PrefixRouteName, (input: ControlDispatchInput, pathname: string) => Promise<ControlDispatchResult>>> = {
  agents: handleAgentsResource,
  models: handleModelsResource,
  aliases: handleAliasesResource,
}

interface MatchedPrefix extends PrefixRoute {
  readonly base: string
}

function matchPrefix(pathname: string): MatchedPrefix | undefined {
  for (const route of PREFIX_ROUTES) {
    if (pathname === route.path || pathname.startsWith(`${route.path}/`)) return { ...route, base: route.path }
  }
  return undefined
}

/** Resolve one exact/prefix request to its path-specific methods and envelope policy. */
function matchRoute(pathname: string, method: string): DispatchRoute | undefined {
  const exact = ROUTES[pathname]
  if (exact !== undefined) {
    return { kind: 'exact', name: exact.name, methods: exact.methods, envelope: exact.envelope }
  }
  const prefix = matchPrefix(pathname)
  if (prefix === undefined) return undefined
  const remainder = pathname.slice(prefix.base.length)
  const rawParts = remainder === '' ? [] : remainder.slice(1).split('/')
  const policy = prefixRoutePolicy(prefix.name, rawParts, method)
  return {
    kind: 'prefix',
    name: prefix.name,
    methods: policy.methods,
    envelope: policy.envelope,
  }
}

/** Per-path method and envelope policy under the prefix resources (#252/#261). */
function prefixRoutePolicy(
  name: PrefixRouteName,
  rawParts: readonly string[],
  method: string,
): { readonly methods: readonly string[]; readonly envelope: RouteEnvelope } {
  const readOnly: { readonly methods: readonly string[]; readonly envelope: RouteEnvelope } = { methods: ['GET'], envelope: 'read-only' }
  if (name === 'agents') {
    if (rawParts.length === 0) return readOnly
    if (rawParts.length === 3) {
      return { methods: ['GET', 'PATCH'], envelope: method === 'GET' ? 'read-only' : 'mutation' }
    }
    if (rawParts.length === 4) {
      const subresource = rawParts[3]
      if (subresource === 'prompt-previews') return { methods: ['POST'], envelope: 'marker-json' }
      if (subresource === 'write-plans') return { methods: ['POST'], envelope: 'mutation' }
    }
    return readOnly
  }
  if (name === 'models') {
    if (rawParts.length === 0) return readOnly
    if (rawParts.length === 1) {
      return { methods: ['GET', 'PATCH', 'POST', 'DELETE'], envelope: method === 'GET' ? 'read-only' : 'mutation' }
    }
    if (rawParts.length === 2 && rawParts[1] === 'write-plans') {
      return { methods: ['POST'], envelope: 'mutation' }
    }
    return readOnly
  }
  if (rawParts.length === 0) return readOnly
  if (rawParts.length === 1) return { methods: ['PATCH', 'POST', 'DELETE'], envelope: 'mutation' }
  if (rawParts.length === 2 && rawParts[1] === 'write-plans') return { methods: ['POST'], envelope: 'mutation' }
  return readOnly
}

/** Validate one route's envelope before any business call. */
function checkEnvelope(input: ControlDispatchInput, envelope: RouteEnvelope): ControlDispatchResult | undefined {
  if (envelope === 'read-only') return undefined
  if (header(input.headers, CLIENT_MARKER_HEADER) !== CLIENT_MARKER_VALUE) {
    return fail(403, 'forbidden', `mutation requests must carry ${CLIENT_MARKER_HEADER}: ${CLIENT_MARKER_VALUE}`)
  }
  if (envelope === 'marker-only') return undefined
  const contentType = header(input.headers, 'content-type') ?? ''
  if (!contentType.toLowerCase().startsWith('application/json')) {
    return fail(415, 'unsupported-media-type', 'request body must be application/json')
  }
  if (envelope === 'marker-json') return undefined
  if (input.bodyText === null) return fail(400, 'invalid-request', 'request body is required')
  if (Buffer.byteLength(input.bodyText, 'utf8') > MAX_BODY_BYTES) {
    return fail(413, 'payload-too-large', `request body exceeds ${MAX_BODY_BYTES} bytes`)
  }
  return undefined
}

/** Validate, dispatch, and serialize one request; never throws for request errors. */
export async function dispatchControlRequest(input: ControlDispatchInput): Promise<ControlDispatchResult> {
  const route = matchRoute(input.pathname, input.method)
  if (route === undefined) return fail(404, 'not-found', `unknown route: ${input.pathname}`)
  if (!route.methods.includes(input.method)) {
    return fail(405, 'method-not-allowed', `method ${input.method} is not allowed on ${input.pathname}`, {}, { allow: route.methods.join(', ') })
  }
  const envelopeFailure = checkEnvelope(input, route.envelope)
  if (envelopeFailure !== undefined) return envelopeFailure

  try {
    throwIfAborted(input.signal)
    if (route.kind === 'exact') return await ROUTE_HANDLERS[route.name as ExactRouteName](input)
    return await PREFIX_ROUTE_HANDLERS[route.name as PrefixRouteName](input, input.pathname)
  } catch (error) {
    if (isAbortError(error)) return fail(499, 'aborted', 'request cancelled')
    if (error instanceof InvalidWriteRequestError) return fail(400, 'invalid-request', errorMessage(error))
    if (error instanceof ResourceNotFoundError || error instanceof UnknownAgentError) {
      return fail(404, 'not-found', errorMessage(error))
    }
    return fail(500, 'internal', errorMessage(error))
  }
}

/**
 * `POST /prompt-preview` (ticket 83): the host read face.
 *
 * The degradation tiers are the face's own answer (a 200 with `degraded`), so
 * this handler adds no policy of its own: an unknown agent is the only thing it
 * maps, because "that name does not exist" is the caller's mistake, not a
 * missing capability.
 */
async function handlePromptPreview(input: ControlDispatchInput): Promise<ControlDispatchResult> {
  const parsed = parseJsonObject(input.bodyText)
  if (!parsed.ok) return fail(400, 'invalid-request', parsed.message)
  const agentName = readAgentName(parsed.value.agentName)
  if (!agentName.ok) return fail(400, 'invalid-request', agentName.message)
  const cwd = readCwdValue(parsed.value.cwd)
  if (!cwd.ok) return fail(400, 'invalid-request', cwd.message)
  try {
    const body = await handlerOf(input).promptPreview(agentName.value, cwd.value, callOf(input))
    return { status: 200, body }
  } catch (error) {
    if (isUnknownAgent(error)) return fail(404, 'not-found', errorMessage(error))
    if (error instanceof EndpointUnavailableError) return fail(503, 'unavailable', errorMessage(error))
    throw error
  }
}

/** Project one manifest read answer with a quoted strong ETag and exact If-None-Match. */
function readResult<Value>(read: EndpointRead<Value>, headers: ControlDispatchInput['headers']): ControlDispatchResult {
  const etag = `"${read.etag}"`
  const condition = singleHeader(headers, 'if-none-match')
  if (condition !== undefined && ifNoneMatchMatches(condition, read.etag)) {
    return { status: 304, body: undefined, headers: { etag, 'cache-control': 'no-store' } }
  }
  return { status: 200, body: read.value, headers: { etag } }
}

/** Exact single-token comparison: `*`, lists and weak tags never match. */
function ifNoneMatchMatches(value: string, token: string): boolean {
  return value === `"${token}"`
}

/** `GET /state`: echo the requested cwd and resolved scope with its manifest token. */
async function handleState(input: ControlDispatchInput): Promise<ControlDispatchResult> {
  const cwd = readCwdFromSearch(input.search)
  if (!cwd.ok) return fail(400, 'invalid-request', cwd.message)
  const result = await handlerOf(input).state(cwd.value, callOf(input))
  return readResult(result, input.headers)
}

/** `GET /registry-view`: strict search-query envelope over one relation projection read. */
async function handleRegistryView(input: ControlDispatchInput): Promise<ControlDispatchResult> {
  const read = readRegistryViewQuery(input.search)
  if (!read.ok) return fail(400, 'invalid-request', read.error)
  const result = await handlerOf(input).registryView(read.value.query, read.value.cwd, callOf(input))
  return readResult(result, input.headers)
}

/** `GET /prompt-lineage`: strict search-query envelope over one prompt inheritance read. */
async function handlePromptLineage(input: ControlDispatchInput): Promise<ControlDispatchResult> {
  const read = readPromptLineageQuery(input.search)
  if (!read.ok) return fail(400, 'invalid-request', read.error)
  const result = await handlerOf(input).promptLineage(read.value, callOf(input))
  return readResult(result, input.headers)
}

const READ_QUERY_KEYS: ReadonlySet<string> = new Set(['cwd'])

/** Strict `cwd`-only query reader shared by the resource and projection reads. */
function readCwdOnlyQuery(search: URLSearchParams): ReadResult<string | null> {
  const keys = readKnownQueryKeys(search, READ_QUERY_KEYS)
  if (!keys.ok) return { ok: false, message: keys.error }
  return readCwdFromSearch(search)
}

/** `GET /findings`: normalized findings + raw diagnostics projection, no HTTP ETag. */
async function handleFindings(input: ControlDispatchInput): Promise<ControlDispatchResult> {
  const cwd = readCwdOnlyQuery(input.search)
  if (!cwd.ok) return fail(400, 'invalid-request', cwd.message)
  return { status: 200, body: await handlerOf(input).findings(cwd.value, callOf(input)) }
}

/** `GET /assemblies`: per-agent assembly projection, no HTTP ETag. */
async function handleAssemblies(input: ControlDispatchInput): Promise<ControlDispatchResult> {
  const cwd = readCwdOnlyQuery(input.search)
  if (!cwd.ok) return fail(400, 'invalid-request', cwd.message)
  return { status: 200, body: await handlerOf(input).assemblies(cwd.value, callOf(input)) }
}

/** `GET /registry-layers`: raw registry layer projection, no HTTP ETag. */
async function handleRegistryLayers(input: ControlDispatchInput): Promise<ControlDispatchResult> {
  const cwd = readCwdOnlyQuery(input.search)
  if (!cwd.ok) return fail(400, 'invalid-request', cwd.message)
  return { status: 200, body: await handlerOf(input).registryLayers(cwd.value, callOf(input)) }
}

function decodePathSegments(remainder: string): ReadResult<readonly string[]> {
  if (remainder === '') return { ok: true, value: [] }
  if (!remainder.startsWith('/')) return { ok: false, message: 'invalid resource path' }
  const rawSegments = remainder.slice(1).split('/')
  const decoded: string[] = []
  for (const raw of rawSegments) {
    let segment: string
    try {
      segment = decodeURIComponent(raw)
    } catch {
      return { ok: false, message: 'malformed percent-encoding in resource path' }
    }
    if (segment.length === 0 || segment.includes('/') || segment.includes('\\') || segment.includes('\0')) {
      return { ok: false, message: 'invalid resource path segment' }
    }
    decoded.push(segment)
  }
  return { ok: true, value: decoded }
}

const AGENT_ORIGINS = ['built-in', 'user'] as const

export function readProviderId(value: unknown): ReadResult<string> {
  const read = readString(value, 'providerId', MAX_AGENT_NAME_LENGTH)
  if (!read.ok) return read
  if (read.value.length === 0) return { ok: false, message: 'providerId must not be empty' }
  if (/[\\/]/u.test(read.value)) return { ok: false, message: 'providerId must not contain path separators' }
  return read
}

export function readAgentOrigin(value: unknown): ReadResult<string> {
  if (typeof value === 'string' && AGENT_ORIGINS.some((origin) => origin === value)) {
    return { ok: true, value }
  }
  return { ok: false, message: `origin must be one of ${AGENT_ORIGINS.join(', ')}` }
}

export function readModelName(value: unknown): ReadResult<string> {
  return readRegistryName(value, 'modelName')
}

export function readAliasName(value: unknown): ReadResult<string> {
  return readRegistryName(value, 'alias')
}

export function readChunkSlot(value: unknown): ReadResult<number> {
  if (typeof value !== 'number' || !Number.isInteger(value) || value < 0) {
    return { ok: false, message: 'slot must be a non-negative integer' }
  }
  return { ok: true, value }
}

function parseChunkSlotSegment(segment: string): number | undefined {
  if (!/^(0|[1-9][0-9]*)$/u.test(segment)) return undefined
  const slot = Number(segment)
  return Number.isSafeInteger(slot) ? slot : undefined
}

const STALE_PLAN_MESSAGE = 'the write plan base does not match the current read set'

type ResourceWriteTargetForRepresentation =
  | { readonly kind: 'agent'; readonly identity: { readonly providerId: string; readonly origin: string; readonly agentName: string } }
  | { readonly kind: 'model'; readonly modelName: string }
  | { readonly kind: 'alias'; readonly alias: string }

/** Strict `cwd` query for a resource write; a body cwd is accepted only when the query omits it. */
function readWriteCwd(search: URLSearchParams, body: Record<string, unknown>): ReadResult<string | null> {
  const keys = readKnownQueryKeys(search, READ_QUERY_KEYS)
  if (!keys.ok) return { ok: false, message: keys.error }
  if (search.has('cwd')) return readCwdFromSearch(search)
  return readCwdValue(body.cwd)
}

/** Optional opaque plan base on an apply request; plan previews never accept one. */
function readWriteBase(value: unknown): ReadResult<string | undefined> {
  if (value === undefined || value === null) return { ok: true, value: undefined }
  return readString(value, 'base', MAX_TEXT_LENGTH)
}

/** Net-zero / zero-write metadata of a resource write report. */
function resourceWriteUnchangedOf(report: WriteReport): boolean {
  return report.results.every((row) => row.ok && row.unchanged === true)
}

/** Read the updated resource representation after a successful PATCH/POST write. */
async function representationOf(
  input: ControlDispatchInput,
  target: ResourceWriteTargetForRepresentation,
  cwd: string | null,
): Promise<Record<string, unknown> | undefined> {
  const handler = handlerOf(input)
  try {
    if (target.kind === 'agent') {
      const { providerId, origin, agentName } = target.identity
      const detail = await handler.agentDetail(providerId, origin, agentName, cwd, callOf(input))
      const { cwd: _cwd, scope: _scope, framing: _framing, blocks: _blocks, ...resource } = detail
      return resource as unknown as Record<string, unknown>
    }
    if (target.kind === 'model') {
      const detail = await handler.modelDetail(target.modelName, cwd, callOf(input))
      const { cwd: _cwd, scope: _scope, ...resource } = detail
      return resource as unknown as Record<string, unknown>
    }
    const list = await handler.listAliases(cwd, callOf(input))
    const alias = list.aliases.find((candidate) => candidate.alias === target.alias)
    return alias as unknown as Record<string, unknown> | undefined
  } catch (error) {
    if (error instanceof ResourceNotFoundError) return undefined
    throw error
  }
}

/** Map a new REST resource write answer onto resource semantics (#228/#261). */
async function resourceWriteResult(
  input: ControlDispatchInput,
  outcome: ResourceWriteEndpointResult,
  target: ResourceWriteTargetForRepresentation,
  cwd: string | null,
): Promise<ControlDispatchResult> {
  if (outcome.kind === 'stale-plan') return fail(409, 'stale-plan', STALE_PLAN_MESSAGE)
  if (outcome.kind === 'plan-rejected') return editRejectedResult(outcome.cwd, outcome.rejections)
  const failure = foldedReportFailure(outcome.cwd, outcome.report)
  if (failure !== undefined) return failure
  const method = input.method
  if (method === 'DELETE') return { status: 204, body: undefined }
  const unchanged = resourceWriteUnchangedOf(outcome.report)
  const representation = await representationOf(input, target, cwd)
  const body = representation === undefined
    ? (unchanged ? { unchanged: true } : {})
    : { ...representation, ...(unchanged ? { unchanged: true } : {}) }
  return { status: method === 'POST' ? 201 : 200, body }
}

async function handleAgentWrite(
  input: ControlDispatchInput,
  identity: { readonly providerId: string; readonly origin: string; readonly agentName: string },
): Promise<ControlDispatchResult> {
  const body = parseJsonObject(input.bodyText)
  if (!body.ok) return fail(400, 'invalid-request', body.message)
  const edits = readEdits(body.value.edits)
  if (!edits.ok) return fail(400, 'invalid-request', edits.message)
  const base = readWriteBase(body.value.base)
  if (!base.ok) return fail(400, 'invalid-request', base.message)
  const cwd = readWriteCwd(input.search, body.value)
  if (!cwd.ok) return fail(400, 'invalid-request', cwd.message)
  const outcome = await handlerOf(input).applyAgentWrite(
    identity.providerId,
    identity.origin,
    identity.agentName,
    edits.value,
    base.value,
    cwd.value,
    callOf(input),
  )
  return await resourceWriteResult(input, outcome, { kind: 'agent', identity }, cwd.value)
}

async function handleModelWrite(input: ControlDispatchInput, modelName: string): Promise<ControlDispatchResult> {
  const body = parseJsonObject(input.bodyText)
  if (!body.ok) return fail(400, 'invalid-request', body.message)
  const edits = readRegistryEdits(body.value.edits)
  if (!edits.ok) return fail(400, 'invalid-request', edits.message)
  const base = readWriteBase(body.value.base)
  if (!base.ok) return fail(400, 'invalid-request', base.message)
  const cwd = readWriteCwd(input.search, body.value)
  if (!cwd.ok) return fail(400, 'invalid-request', cwd.message)
  const outcome = await handlerOf(input).applyModelWrite(modelName, edits.value, base.value, cwd.value, callOf(input))
  return await resourceWriteResult(input, outcome, { kind: 'model', modelName }, cwd.value)
}

async function handleAliasWrite(input: ControlDispatchInput, alias: string): Promise<ControlDispatchResult> {
  const body = parseJsonObject(input.bodyText)
  if (!body.ok) return fail(400, 'invalid-request', body.message)
  const edits = readRegistryEdits(body.value.edits)
  if (!edits.ok) return fail(400, 'invalid-request', edits.message)
  const base = readWriteBase(body.value.base)
  if (!base.ok) return fail(400, 'invalid-request', base.message)
  const cwd = readWriteCwd(input.search, body.value)
  if (!cwd.ok) return fail(400, 'invalid-request', cwd.message)
  const outcome = await handlerOf(input).applyAliasWrite(alias, edits.value, base.value, cwd.value, callOf(input))
  return await resourceWriteResult(input, outcome, { kind: 'alias', alias }, cwd.value)
}

async function handleAgentWritePlan(
  input: ControlDispatchInput,
  identity: { readonly providerId: string; readonly origin: string; readonly agentName: string },
): Promise<ControlDispatchResult> {
  const cwd = readCwdOnlyQuery(input.search)
  if (!cwd.ok) return fail(400, 'invalid-request', cwd.message)
  const body = parseJsonObject(input.bodyText)
  if (!body.ok) return fail(400, 'invalid-request', body.message)
  const edits = readEdits(body.value.edits)
  if (!edits.ok) return fail(400, 'invalid-request', edits.message)
  const payload = await handlerOf(input).planAgentWrite(
    identity.providerId,
    identity.origin,
    identity.agentName,
    edits.value,
    cwd.value,
    callOf(input),
  )
  return { status: 200, body: payload.plan }
}

async function handleModelWritePlan(input: ControlDispatchInput, modelName: string): Promise<ControlDispatchResult> {
  const cwd = readCwdOnlyQuery(input.search)
  if (!cwd.ok) return fail(400, 'invalid-request', cwd.message)
  const body = parseJsonObject(input.bodyText)
  if (!body.ok) return fail(400, 'invalid-request', body.message)
  const edits = readRegistryEdits(body.value.edits)
  if (!edits.ok) return fail(400, 'invalid-request', edits.message)
  const payload = await handlerOf(input).planModelWrite(modelName, edits.value, cwd.value, callOf(input))
  return { status: 200, body: payload.plan }
}

async function handleAliasWritePlan(input: ControlDispatchInput, alias: string): Promise<ControlDispatchResult> {
  const cwd = readCwdOnlyQuery(input.search)
  if (!cwd.ok) return fail(400, 'invalid-request', cwd.message)
  const body = parseJsonObject(input.bodyText)
  if (!body.ok) return fail(400, 'invalid-request', body.message)
  const edits = readRegistryEdits(body.value.edits)
  if (!edits.ok) return fail(400, 'invalid-request', edits.message)
  const payload = await handlerOf(input).planAliasWrite(alias, edits.value, cwd.value, callOf(input))
  return { status: 200, body: payload.plan }
}

/** `GET`/`PATCH /agents/<provider>/<origin>/<name>`, collection, write-plans and subresources. */
async function handleAgentsResource(input: ControlDispatchInput, pathname: string): Promise<ControlDispatchResult> {
  const remainder = pathname.slice(`${CONTROL_BASE_PATH}/agents`.length)
  const segments = decodePathSegments(remainder)
  if (!segments.ok) return fail(400, 'invalid-request', segments.message)
  const parts = segments.value
  const handler = handlerOf(input)
  if (parts.length === 0) {
    const cwd = readCwdOnlyQuery(input.search)
    if (!cwd.ok) return fail(400, 'invalid-request', cwd.message)
    return { status: 200, body: await handler.listAgents(cwd.value, callOf(input)) }
  }
  if (parts.length === 3) {
    const [providerId, origin, agentName] = parts
    const identity = readAgentIdentity(providerId, origin, agentName)
    if (!identity.ok) return fail(400, 'invalid-request', identity.message)
    if (input.method === 'PATCH') return await handleAgentWrite(input, identity.value)
    const cwd = readCwdOnlyQuery(input.search)
    if (!cwd.ok) return fail(400, 'invalid-request', cwd.message)
    return { status: 200, body: await handler.agentDetail(identity.value.providerId, identity.value.origin, identity.value.agentName, cwd.value, callOf(input)) }
  }
  if (parts.length === 4 && parts[3] === 'write-plans') {
    const [providerId, origin, agentName] = parts
    const identity = readAgentIdentity(providerId, origin, agentName)
    if (!identity.ok) return fail(400, 'invalid-request', identity.message)
    return await handleAgentWritePlan(input, identity.value)
  }
  if (parts.length === 4 && (parts[3] === 'chain-report' || parts[3] === 'prompt-previews')) {
    const [providerId, origin, agentName, resource] = parts
    const identity = readAgentIdentity(providerId, origin, agentName)
    if (!identity.ok) return fail(400, 'invalid-request', identity.message)
    const cwd = readCwdOnlyQuery(input.search)
    if (!cwd.ok) return fail(400, 'invalid-request', cwd.message)
    const { providerId: id, origin: source, agentName: name } = identity.value
    if (resource === 'chain-report') {
      return { status: 200, body: await handler.agentChainReport(id, source, name, cwd.value, callOf(input)) }
    }
    try {
      return { status: 200, body: await handler.agentPromptPreview(id, source, name, cwd.value, callOf(input)) }
    } catch (error) {
      if (isUnknownAgent(error)) return fail(404, 'not-found', errorMessage(error))
      if (error instanceof EndpointUnavailableError) return fail(503, 'unavailable', errorMessage(error))
      throw error
    }
  }
  if (parts.length === 4 && parts[3] === 'chunks') {
    const [providerId, origin, agentName] = parts
    const identity = readAgentIdentity(providerId, origin, agentName)
    if (!identity.ok) return fail(400, 'invalid-request', identity.message)
    const cwd = readCwdOnlyQuery(input.search)
    if (!cwd.ok) return fail(400, 'invalid-request', cwd.message)
    const chunks = await handler.agentChunks(
      identity.value.providerId,
      identity.value.origin,
      identity.value.agentName,
      cwd.value,
      callOf(input),
    )
    return { status: 200, body: chunks }
  }
  if (parts.length === 5 && parts[3] === 'chunks') {
    const [providerId, origin, agentName] = parts
    const identity = readAgentIdentity(providerId, origin, agentName)
    if (!identity.ok) return fail(400, 'invalid-request', identity.message)
    const cwd = readCwdOnlyQuery(input.search)
    if (!cwd.ok) return fail(400, 'invalid-request', cwd.message)
    const slot = parseChunkSlotSegment(parts[4] as string)
    if (slot === undefined) return fail(404, 'not-found', `unknown chunk slot: ${parts[4]}`)
    const chunk = await handler.agentChunk(identity.value.providerId, identity.value.origin, identity.value.agentName, slot, cwd.value, callOf(input))
    return chunkResult(chunk, input.headers)
  }
  return fail(404, 'not-found', `unknown route: ${pathname}`)
}

/** `GET`/`PATCH`/`POST`/`DELETE /models/<modelName>`, collection, write-plans and chunks. */
async function handleModelsResource(input: ControlDispatchInput, pathname: string): Promise<ControlDispatchResult> {
  const remainder = pathname.slice(`${CONTROL_BASE_PATH}/models`.length)
  const segments = decodePathSegments(remainder)
  if (!segments.ok) return fail(400, 'invalid-request', segments.message)
  const parts = segments.value
  const handler = handlerOf(input)
  if (parts.length === 0) {
    const cwd = readCwdOnlyQuery(input.search)
    if (!cwd.ok) return fail(400, 'invalid-request', cwd.message)
    return { status: 200, body: await handler.listModels(cwd.value, callOf(input)) }
  }
  const modelName = readModelName(parts[0])
  if (!modelName.ok) return fail(400, 'invalid-request', modelName.message)
  if (parts.length === 1) {
    if (input.method !== 'GET') return await handleModelWrite(input, modelName.value)
    const cwd = readCwdOnlyQuery(input.search)
    if (!cwd.ok) return fail(400, 'invalid-request', cwd.message)
    return { status: 200, body: await handler.modelDetail(modelName.value, cwd.value, callOf(input)) }
  }
  if (parts.length === 2 && parts[1] === 'write-plans') {
    return await handleModelWritePlan(input, modelName.value)
  }
  if (parts.length === 2 && parts[1] === 'chunks') {
    const cwd = readCwdOnlyQuery(input.search)
    if (!cwd.ok) return fail(400, 'invalid-request', cwd.message)
    const chunks = await handler.modelChunks(modelName.value, cwd.value, callOf(input))
    return { status: 200, body: chunks }
  }
  if (parts.length === 3 && parts[1] === 'chunks') {
    const cwd = readCwdOnlyQuery(input.search)
    if (!cwd.ok) return fail(400, 'invalid-request', cwd.message)
    const slot = parseChunkSlotSegment(parts[2] as string)
    if (slot === undefined) return fail(404, 'not-found', `unknown chunk slot: ${parts[2]}`)
    const chunk = await handler.modelChunk(modelName.value, slot, cwd.value, callOf(input))
    return chunkResult(chunk, input.headers)
  }
  return fail(404, 'not-found', `unknown route: ${pathname}`)
}

/** `GET /aliases` collection plus the single-alias write resources. */
async function handleAliasesResource(input: ControlDispatchInput, pathname: string): Promise<ControlDispatchResult> {
  const remainder = pathname.slice(`${CONTROL_BASE_PATH}/aliases`.length)
  const segments = decodePathSegments(remainder)
  if (!segments.ok) return fail(400, 'invalid-request', segments.message)
  const parts = segments.value
  const handler = handlerOf(input)
  if (parts.length === 0) {
    const cwd = readCwdOnlyQuery(input.search)
    if (!cwd.ok) return fail(400, 'invalid-request', cwd.message)
    return { status: 200, body: await handler.listAliases(cwd.value, callOf(input)) }
  }
  const alias = readAliasName(parts[0])
  if (!alias.ok) return fail(400, 'invalid-request', alias.message)
  if (parts.length === 1) return await handleAliasWrite(input, alias.value)
  if (parts.length === 2 && parts[1] === 'write-plans') return await handleAliasWritePlan(input, alias.value)
  return fail(404, 'not-found', `unknown route: ${pathname}`)
}

function readAgentIdentity(
  providerIdRaw: unknown,
  originRaw: unknown,
  agentNameRaw: unknown,
): ReadResult<{ readonly providerId: string; readonly origin: string; readonly agentName: string }> {
  const providerId = readProviderId(providerIdRaw)
  if (!providerId.ok) return providerId
  const origin = readAgentOrigin(originRaw)
  if (!origin.ok) return origin
  const agentName = readAgentName(agentNameRaw)
  if (!agentName.ok) return agentName
  return { ok: true, value: { providerId: providerId.value, origin: origin.value, agentName: agentName.value } }
}

function chunkResult(chunk: ChunkPayload, headers: ControlDispatchInput['headers']): ControlDispatchResult {
  const etag = `"${chunk.etag}"`
  const condition = singleHeader(headers, 'if-none-match')
  if (condition !== undefined && condition === etag) {
    return { status: 304, body: undefined, headers: { etag, 'cache-control': 'no-store' } }
  }
  return {
    status: 200,
    body: undefined,
    text: chunk.text,
    headers: { 'content-type': 'text/plain; charset=utf-8', etag, 'cache-control': 'no-store' },
  }
}

/** `POST /compose`: one agent document; unknown agent is 404. */
async function handleCompose(input: ControlDispatchInput): Promise<ControlDispatchResult> {
  const parsed = parseJsonObject(input.bodyText)
  if (!parsed.ok) return fail(400, 'invalid-request', parsed.message)
  const agentName = readAgentName(parsed.value.agentName)
  if (!agentName.ok) return fail(400, 'invalid-request', agentName.message)
  const cwd = readCwdValue(parsed.value.cwd)
  if (!cwd.ok) return fail(400, 'invalid-request', cwd.message)
  try {
    const body = await handlerOf(input).compose(agentName.value, cwd.value, callOf(input))
    return { status: 200, body }
  } catch (error) {
    if (isUnknownAgent(error)) return fail(404, 'not-found', errorMessage(error))
    throw error
  }
}

/** `POST /chain`: one agent's resolution report; a chain that ran out is still a 200. */
async function handleChain(input: ControlDispatchInput): Promise<ControlDispatchResult> {
  const parsed = parseJsonObject(input.bodyText)
  if (!parsed.ok) return fail(400, 'invalid-request', parsed.message)
  const agentName = readAgentName(parsed.value.agentName)
  if (!agentName.ok) return fail(400, 'invalid-request', agentName.message)
  const cwd = readCwdValue(parsed.value.cwd)
  if (!cwd.ok) return fail(400, 'invalid-request', cwd.message)
  try {
    const body = await handlerOf(input).chain(agentName.value, cwd.value, callOf(input))
    return { status: 200, body }
  } catch (error) {
    if (isUnknownAgent(error)) return fail(404, 'not-found', errorMessage(error))
    throw error
  }
}

/** `POST /plan`: preview; per-edit rejections travel as data, nothing is written. */
async function handlePlan(input: ControlDispatchInput): Promise<ControlDispatchResult> {
  const parsed = parseJsonObject(input.bodyText)
  if (!parsed.ok) return fail(400, 'invalid-request', parsed.message)
  const edits = readEdits(parsed.value.edits)
  if (!edits.ok) return fail(400, 'invalid-request', edits.message)
  const cwd = readCwdValue(parsed.value.cwd)
  if (!cwd.ok) return fail(400, 'invalid-request', cwd.message)
  const body = await handlerOf(input).plan(edits.value, cwd.value, callOf(input))
  return { status: 200, body }
}

/** `POST /commit`: a plan that refuses any edit is a 400 and writes nothing. */
async function handleCommit(input: ControlDispatchInput): Promise<ControlDispatchResult> {
  const parsed = parseJsonObject(input.bodyText)
  if (!parsed.ok) return fail(400, 'invalid-request', parsed.message)
  const edits = readEdits(parsed.value.edits)
  if (!edits.ok) return fail(400, 'invalid-request', edits.message)
  const cwd = readCwdValue(parsed.value.cwd)
  if (!cwd.ok) return fail(400, 'invalid-request', cwd.message)
  const outcome = await handlerOf(input).commit(edits.value, cwd.value, callOf(input))
  if (outcome.kind === 'plan-rejected') return editRejectedResult(outcome.cwd, outcome.rejections)
  return reportResult(outcome.cwd, outcome.report)
}

/** `POST /registry`: one registry edit; each kind lands in one layer file. */
async function handleRegistry(input: ControlDispatchInput): Promise<ControlDispatchResult> {
  const parsed = parseJsonObject(input.bodyText)
  if (!parsed.ok) return fail(400, 'invalid-request', parsed.message)
  const edit = readRegistryEdit(parsed.value.edit)
  if (!edit.ok) return fail(400, 'invalid-request', edit.message)
  const cwd = readCwdValue(parsed.value.cwd)
  if (!cwd.ok) return fail(400, 'invalid-request', cwd.message)
  const result = await handlerOf(input).registry(edit.value, cwd.value, callOf(input))
  return reportResult(result.cwd, result.report)
}

/**
 * `PATCH /agent-atelier/model-groups/selection` (#265): single-group scope
 * with an arbitrary group key in the JSON body (never a path segment). The wire
 * only validates the envelope; the core derives effective members, runs the
 * policy manager and maps stale-plan / rejections / report deterministically.
 */
async function handleGroupSelection(input: ControlDispatchInput): Promise<ControlDispatchResult> {
  const parsed = parseJsonObject(input.bodyText)
  if (!parsed.ok) return fail(400, 'invalid-request', parsed.message)
  const cwd = readCwdValue(parsed.value.cwd)
  if (!cwd.ok) return fail(400, 'invalid-request', cwd.message)
  const payload = await handlerOf(input).applyGroupSelection(
    parsed.value as unknown as GroupSelectionRequest,
    cwd.value,
    callOf(input),
  )
  const result = payload.result
  if (result.kind === 'stale-plan') {
    return fail(409, 'stale-plan', 'group selection plan base is stale', { cwd: payload.cwd })
  }
  if (result.kind === 'plan-rejected') {
    return fail(400, 'edit-rejected', result.rejections[0]?.message ?? 'group selection rejected', {
      cwd: payload.cwd,
      rejections: result.rejections,
    })
  }
  const fold = foldGroupSelectionReport(result.report)
  if (fold.status === 200) return { status: 200, body: { cwd: payload.cwd, report: result.report } }
  return fail(fold.status, fold.code ?? 'internal', fold.message ?? 'group selection write failed', {
    cwd: payload.cwd,
    report: result.report,
  })
}

/** `POST /model-groups/selection/plan`: pure plan/preview for the client HTTP adapter (#265). */
async function handleGroupSelectionPlan(input: ControlDispatchInput): Promise<ControlDispatchResult> {
  const parsed = parseJsonObject(input.bodyText)
  if (!parsed.ok) return fail(400, 'invalid-request', parsed.message)
  const cwd = readCwdValue(parsed.value.cwd)
  if (!cwd.ok) return fail(400, 'invalid-request', cwd.message)
  const payload = await handlerOf(input).planGroupSelection(
    parsed.value as unknown as GroupSelectionRequest,
    cwd.value,
    callOf(input),
  )
  return { status: 200, body: payload }
}

/**
 * `PATCH /agent-atelier/model-groups/availability` (#266): one group-level
 * availability write request with the arbitrary group key in the JSON body.
 * The wire only validates the envelope; the shared handler expands the action
 * to existing `setAvailable` edits and returns the report or rejections.
 */
async function handleGroupAvailability(input: ControlDispatchInput): Promise<ControlDispatchResult> {
  const parsed = parseJsonObject(input.bodyText)
  if (!parsed.ok) return fail(400, 'invalid-request', parsed.message)
  const cwd = readCwdValue(parsed.value.cwd)
  if (!cwd.ok) return fail(400, 'invalid-request', cwd.message)
  const payload = await handlerOf(input).applyGroupAvailability(
    parsed.value as unknown as GroupAvailabilityRequest,
    cwd.value,
    callOf(input),
  )
  const result = payload.result
  if (result.kind === 'plan-rejected') {
    return fail(400, 'edit-rejected', result.rejections[0]?.message ?? 'group availability rejected', {
      cwd: payload.cwd,
      rejections: result.rejections,
    })
  }
  const fold = foldWriteReport(result.report)
  if (fold.status === 200) return { status: 200, body: { cwd: payload.cwd, report: result.report } }
  return fail(fold.status, fold.code ?? 'internal', fold.message ?? 'group availability write failed', {
    cwd: payload.cwd,
    report: result.report,
  })
}

/** `POST /invalidate`: legacy full registry scan/digest clear without advancing any token. */
async function handleInvalidate(input: ControlDispatchInput): Promise<ControlDispatchResult> {
  const result = await handlerOf(input).invalidateAll(callOf(input))
  return { status: 200, body: result }
}

/** `DELETE /cache?cwd=…`: scoped, idempotent cache invalidation with a 204 and no body. */
async function handleCache(input: ControlDispatchInput): Promise<ControlDispatchResult> {
  const cwd = readCwdOnlyQuery(input.search)
  if (!cwd.ok) return fail(400, 'invalid-request', cwd.message)
  await handlerOf(input).invalidate(cwd.value, callOf(input))
  return { status: 204, body: undefined }
}

/** Map a write report onto the frozen status set, keeping the report in the body. */
function reportResult(cwd: string | null, report: WriteReport): ControlDispatchResult {
  return foldedReportFailure(cwd, report) ?? { status: 200, body: { cwd, report } }
}

/** Folded non-2xx write-report answer (full report, shared by legacy and resource writes). */
function foldedReportFailure(cwd: string | null, report: WriteReport): ControlDispatchResult | undefined {
  const fold = foldWriteReport(report)
  if (fold.status === 200) return undefined
  const message = fold.message ?? 'write failed'
  return {
    status: fold.status,
    body: { cwd, error: { code: fold.code ?? 'internal', message }, report },
  }
}

/** 400 edit-rejected answer with the rejections data and no report (shared by legacy and resource writes). */
function editRejectedResult(cwd: string | null, rejections: readonly WriteRejection[]): ControlDispatchResult {
  const first = rejections[0]
  return {
    status: 400,
    body: { cwd, error: { code: 'edit-rejected', message: first?.message ?? 'edit rejected' }, rejections },
  }
}

/** One dispatched error body: `{ error: { code, message }, …details }`. */
function fail(
  status: number,
  code: string,
  message: string,
  extra: Readonly<Record<string, unknown>> = {},
  headers?: Readonly<Record<string, string>>,
): ControlDispatchResult {
  return {
    status,
    body: { error: { code, message }, ...extra },
    ...(headers === undefined ? {} : { headers }),
  }
}

function header(headers: Readonly<Record<string, string | string[] | undefined>>, name: string): string | undefined {
  for (const [key, value] of Object.entries(headers)) {
    if (key.toLowerCase() !== name) continue
    if (typeof value === 'string') return value
    if (Array.isArray(value)) return value[0]
  }
  return undefined
}

/** A header that accepts exactly one value; repeated/multi-valued headers never match conditions. */
function singleHeader(headers: Readonly<Record<string, string | string[] | undefined>>, name: string): string | undefined {
  for (const [key, value] of Object.entries(headers)) {
    if (key.toLowerCase() !== name) continue
    if (typeof value === 'string') return value
    if (Array.isArray(value) && value.length === 1 && typeof value[0] === 'string') return value[0]
  }
  return undefined
}

function isUnknownAgent(error: unknown): boolean {
  return error instanceof UnknownAgentError
}

function parseJsonObject(text: string | null): ReadResult<Record<string, unknown>> {
  if (text === null || text.trim().length === 0) return { ok: false, message: 'request body is required' }
  let value: unknown
  try {
    value = JSON.parse(text)
  } catch {
    return { ok: false, message: 'request body is not valid JSON' }
  }
  if (!isRecord(value)) return { ok: false, message: 'request body must be a JSON object' }
  return { ok: true, value }
}

function readCwdFromSearch(search: URLSearchParams): ReadResult<string | null> {
  const values = search.getAll('cwd')
  if (values.length > 1) return { ok: false, message: 'cwd must be given at most once' }
  return readCwdValue(values[0])
}

type RegistryViewQueryKeyFromSpec = Exclude<
  (typeof ENDPOINT_OPERATIONS)['registryView']['parameters'][number]['name'],
  'cwd'
>
type RegistryViewQueryKeysAligned = [RegistryViewQueryKeyFromSpec] extends [keyof RegistryViewQuery]
  ? [keyof RegistryViewQuery] extends [RegistryViewQueryKeyFromSpec] ? true : never
  : never

const REGISTRY_VIEW_QUERY_KEYS: ReadonlySet<RegistryViewQueryKeysAligned extends true ? string : never> = new Set(
  ENDPOINT_OPERATIONS.registryView.parameters.map((parameter) => parameter.name),
)

type RegistryViewQueryRead =
  | { readonly ok: true; readonly value: { readonly cwd: string | null; readonly query: RegistryViewQuery } }
  | { readonly ok: false; readonly error: string }

type KnownQueryKeysRead =
  | { readonly ok: true }
  | { readonly ok: false; readonly error: string }

/** Reject unknown and repeated query keys before any value reader runs. */
function readKnownQueryKeys(search: URLSearchParams, allowed: ReadonlySet<string>): KnownQueryKeysRead {
  const seen = new Set<string>()
  for (const key of search.keys()) {
    if (!allowed.has(key)) return { ok: false, error: `unknown query parameter: ${key}` }
    if (seen.has(key)) return { ok: false, error: `${key} must be given at most once` }
    seen.add(key)
  }
  return { ok: true }
}

type EnumValueRead<Value extends string> =
  | { readonly ok: true; readonly value: Value }
  | { readonly ok: false; readonly error: string }

/** Validate one enum query field against its contract table and build the error text from the same table. */
function readEnumValue<Value extends string>(allowed: readonly Value[], raw: string, field: string): EnumValueRead<Value> {
  const value = allowed.find((candidate) => candidate === raw)
  if (value !== undefined) return { ok: true, value }
  return { ok: false, error: `${field} must be one of ${allowed.join(', ')}` }
}

function readOptionalEnumValue<Value extends string>(
  allowed: readonly Value[],
  raw: string | null,
  field: string,
): { readonly ok: true; readonly value: Value | undefined } | { readonly ok: false; readonly error: string } {
  if (raw === null) return { ok: true, value: undefined }
  return readEnumValue(allowed, raw, field)
}

/**
 * Strict wire reader for `GET /registry-view` (decision #191): every query key
 * is known and appears at most once, `space` / `kind` are required enums,
 * `onlyIssues` accepts only lowercase true/false, and `text` is capped at 1024
 * characters; a malformed cwd still degrades softly through its own reader.
 */
function readRegistryViewQuery(search: URLSearchParams): RegistryViewQueryRead {
  const keys = readKnownQueryKeys(search, REGISTRY_VIEW_QUERY_KEYS)
  if (!keys.ok) return { ok: false, error: keys.error }

  const space = search.get('space')
  if (space === null) return { ok: false, error: 'space is required' }
  const spaceRead = readEnumValue(REGISTRY_SPACES, space, 'space')
  if (!spaceRead.ok) return spaceRead
  const kind = search.get('kind')
  if (kind === null) return { ok: false, error: 'kind is required' }
  const kindRead = readEnumValue(REGISTRY_KINDS, kind, 'kind')
  if (!kindRead.ok) return kindRead

  const sortRead = readOptionalEnumValue(REGISTRY_VIEW_SORTS, search.get('sort'), 'sort')
  if (!sortRead.ok) return sortRead
  const directionRead = readOptionalEnumValue(REGISTRY_VIEW_DIRECTIONS, search.get('direction'), 'direction')
  if (!directionRead.ok) return directionRead
  const onlyIssuesRaw = search.get('onlyIssues')
  if (onlyIssuesRaw !== null && onlyIssuesRaw !== 'true' && onlyIssuesRaw !== 'false') {
    return { ok: false, error: 'onlyIssues must be "true" or "false"' }
  }
  const textRaw = search.get('text') ?? null
  if (textRaw !== null && textRaw.length > MAX_QUERY_TEXT_LENGTH) {
    return { ok: false, error: `text exceeds ${MAX_QUERY_TEXT_LENGTH} characters` }
  }

  const cwd = readCwdFromSearch(search)
  if (!cwd.ok) return { ok: false, error: cwd.message }

  const query: RegistryViewQuery = {
    space: spaceRead.value,
    kind: kindRead.value,
    ...(textRaw === null ? {} : { text: textRaw }),
    ...(onlyIssuesRaw === null ? {} : { onlyIssues: onlyIssuesRaw === 'true' }),
    ...(sortRead.value === undefined ? {} : { sort: sortRead.value }),
    ...(directionRead.value === undefined ? {} : { direction: directionRead.value }),
  }
  return { ok: true, value: { cwd: cwd.value, query } }
}

const PROMPT_LINEAGE_QUERY_KEYS: ReadonlySet<string> = new Set(['cwd'])

type PromptLineageQueryRead =
  | { readonly ok: true; readonly value: string | null }
  | { readonly ok: false; readonly error: string }

/**
 * Strict wire reader for `GET /prompt-lineage` (#209): `cwd` is the only known
 * key and may appear at most once; a malformed cwd still degrades softly.
 */
function readPromptLineageQuery(search: URLSearchParams): PromptLineageQueryRead {
  const keys = readKnownQueryKeys(search, PROMPT_LINEAGE_QUERY_KEYS)
  if (!keys.ok) return { ok: false, error: keys.error }
  const cwd = readCwdFromSearch(search)
  if (!cwd.ok) return { ok: false, error: cwd.message }
  return { ok: true, value: cwd.value }
}

/** Either a parsed value or a human-readable validation failure. */
export interface ReadSuccess<T> {
  readonly ok: true
  readonly value: T
}

/** A human-readable validation failure. */
export interface ReadFailure {
  readonly ok: false
  readonly message: string
}

/** Either a parsed value or a human-readable validation failure. */
export type ReadResult<T> = ReadSuccess<T> | ReadFailure

export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

export function readString(value: unknown, field: string, max: number): ReadResult<string> {
  if (typeof value !== 'string') return { ok: false, message: `${field} must be a string` }
  if (value.length > max) return { ok: false, message: `${field} exceeds ${max} characters` }
  if (value.includes('\0')) return { ok: false, message: `${field} must not contain NUL` }
  return { ok: true, value }
}

export function readAgentName(value: unknown): ReadResult<string> {
  const read = readString(value, 'agentName', MAX_AGENT_NAME_LENGTH)
  if (!read.ok) return read
  if (read.value.length === 0) return { ok: false, message: 'agentName must not be empty' }
  if (read.value === '.' || read.value === '..') return { ok: false, message: 'agentName is not a valid directory name' }
  if (/[\\/]/u.test(read.value)) return { ok: false, message: 'agentName must not contain path separators' }
  return read
}

/**
 * Read one requested cwd. Only a non-string value is a protocol error; every
 * unusable spelling degrades to `null` = user-global (ADR-0007) instead of
 * failing the request, because the panel must keep working when a workspace
 * directory disappears between clicks.
 */
export function readCwdValue(value: unknown): ReadResult<string | null> {
  if (value === undefined || value === null) return { ok: true, value: null }
  if (typeof value !== 'string') return { ok: false, message: 'cwd must be a string' }
  return { ok: true, value: normalizeEndpointCwd(value) }
}

export function readEdits(value: unknown): ReadResult<DocumentEdit[]> {
  return readEditArray(value, readEdit)
}

function readEditArray<Edit>(value: unknown, readOne: (raw: unknown) => ReadResult<Edit>): ReadResult<Edit[]> {
  if (!Array.isArray(value)) return { ok: false, message: 'edits must be an array' }
  if (value.length > MAX_EDITS) return { ok: false, message: `edits exceeds ${MAX_EDITS} entries` }
  const edits: Edit[] = []
  for (const [index, raw] of value.entries()) {
    const edit = readOne(raw)
    if (!edit.ok) return { ok: false, message: `edits[${index}]: ${edit.message}` }
    edits.push(edit.value)
  }
  return { ok: true, value: edits }
}

/** Strict wire reader for a registry-edit array (model/alias resource writes and RPC plans). */
export function readRegistryEdits(value: unknown): ReadResult<RegistryEdit[]> {
  return readEditArray(value, readRegistryEdit)
}

function readEdit(value: unknown): ReadResult<DocumentEdit> {
  if (!isRecord(value)) return { ok: false, message: 'edit must be an object' }
  const agentName = readAgentName(value.agentName)
  if (!agentName.ok) return agentName
  if (value.kind === 'setBlockText') {
    if (value.blockId !== 'frontmatter' && value.blockId !== 'prose') {
      return { ok: false, message: 'blockId must be "frontmatter" or "prose"' }
    }
    const text = readString(value.text, 'text', MAX_TEXT_LENGTH)
    if (!text.ok) return text
    return { ok: true, value: { kind: 'setBlockText', agentName: agentName.value, blockId: value.blockId, text: text.value } }
  }
  if (value.kind === 'setFrontmatterField') {
    const field = value.field
    if (typeof field !== 'string' || !isFrontmatterField(field)) {
      return { ok: false, message: `field must be one of ${FRONTMATTER_FIELD_KEYS.join(', ')}` }
    }
    const fieldValue = readFieldValue(value.value)
    if (!fieldValue.ok) return fieldValue
    return {
      ok: true,
      value: { kind: 'setFrontmatterField', agentName: agentName.value, field, value: fieldValue.value },
    }
  }
  return { ok: false, message: 'kind must be "setBlockText" or "setFrontmatterField"' }
}

function readFieldValue(value: unknown): ReadResult<string | readonly string[] | undefined> {
  if (value === undefined || value === null) return { ok: true, value: undefined }
  if (typeof value === 'string') {
    if (value.length > MAX_FIELD_VALUE_LENGTH) return { ok: false, message: `field value exceeds ${MAX_FIELD_VALUE_LENGTH} characters` }
    return { ok: true, value }
  }
  if (Array.isArray(value)) {
    if (value.length > MAX_FIELD_ITEMS) return { ok: false, message: `field value exceeds ${MAX_FIELD_ITEMS} items` }
    const items: string[] = []
    for (const item of value) {
      if (typeof item !== 'string') return { ok: false, message: 'field array items must be strings' }
      if (item.length > MAX_FIELD_VALUE_LENGTH) return { ok: false, message: `field item exceeds ${MAX_FIELD_VALUE_LENGTH} characters` }
      items.push(item)
    }
    return { ok: true, value: items }
  }
  return { ok: false, message: 'field value must be a string, an array of strings, or undefined' }
}

/**
 * One reader per registry-edit kind (簇 P). The table below is keyed by
 * `RegistryEdit['kind']`, so adding a kind to the union fails the build until a
 * reader exists for it — the old if-chain silently fell through to "unknown
 * kind" instead. Dispatch is a lookup, not an ordering: no branch can shadow
 * another.
 */
type RegistryEditReader<K extends RegistryEdit['kind']> = (raw: Record<string, unknown>) => ReadResult<Extract<RegistryEdit, { kind: K }>>

function readSetAvailable(raw: Record<string, unknown>): ReadResult<Extract<RegistryEdit, { kind: 'setAvailable' }>> {
  const modelName = readRegistryName(raw.modelName, 'modelName')
  if (!modelName.ok) return modelName
  if (typeof raw.available !== 'boolean') return { ok: false, message: 'available must be a boolean' }
  return { ok: true, value: { kind: 'setAvailable', modelName: modelName.value, available: raw.available } }
}

function readSetSysPrompt(raw: Record<string, unknown>): ReadResult<Extract<RegistryEdit, { kind: 'setSysPrompt' }>> {
  const modelName = readRegistryName(raw.modelName, 'modelName')
  if (!modelName.ok) return modelName
  const sysPrompt = readOptionalText(raw.sysPrompt, 'sysPrompt')
  if (!sysPrompt.ok) return sysPrompt
  return { ok: true, value: { kind: 'setSysPrompt', modelName: modelName.value, sysPrompt: sysPrompt.value } }
}

function readModelGroupField(value: unknown): ReadResult<string | undefined> {
  if (value === undefined) return { ok: true, value: undefined }
  if (typeof value !== 'string') return { ok: false, message: 'modelGroup must be a string when given' }
  return { ok: true, value }
}

function readSetModelGroup(raw: Record<string, unknown>): ReadResult<Extract<RegistryEdit, { kind: 'setModelGroup' }>> {
  const modelName = readRegistryName(raw.modelName, 'modelName')
  if (!modelName.ok) return modelName
  const modelGroup = readModelGroupField(raw.modelGroup)
  if (!modelGroup.ok) return modelGroup
  return { ok: true, value: { kind: 'setModelGroup', modelName: modelName.value, modelGroup: modelGroup.value } }
}

function readRemapAlias(raw: Record<string, unknown>): ReadResult<Extract<RegistryEdit, { kind: 'remapAlias' }>> {
  const alias = readRegistryName(raw.alias, 'alias')
  if (!alias.ok) return alias
  const target = readRegistryName(raw.target, 'target')
  if (!target.ok) return target
  return { ok: true, value: { kind: 'remapAlias', alias: alias.value, target: target.value } }
}

function readDeleteAlias(raw: Record<string, unknown>): ReadResult<Extract<RegistryEdit, { kind: 'deleteAlias' }>> {
  const alias = readRegistryName(raw.alias, 'alias')
  if (!alias.ok) return alias
  return { ok: true, value: { kind: 'deleteAlias', alias: alias.value } }
}

function readDeleteModel(raw: Record<string, unknown>): ReadResult<Extract<RegistryEdit, { kind: 'deleteModel' }>> {
  const modelName = readRegistryName(raw.modelName, 'modelName')
  if (!modelName.ok) return modelName
  return { ok: true, value: { kind: 'deleteModel', modelName: modelName.value } }
}

function readAddAlias(raw: Record<string, unknown>): ReadResult<Extract<RegistryEdit, { kind: 'addAlias' }>> {
  const alias = readRegistryName(raw.alias, 'alias')
  if (!alias.ok) return alias
  const target = readRegistryName(raw.target, 'target')
  if (!target.ok) return target
  const source = readLayerSource(raw.source)
  if (!source.ok) return source
  return { ok: true, value: { kind: 'addAlias', alias: alias.value, target: target.value, source: source.value } }
}

function readAddModel(raw: Record<string, unknown>): ReadResult<Extract<RegistryEdit, { kind: 'addModel' }>> {
  const modelName = readRegistryName(raw.modelName, 'modelName')
  if (!modelName.ok) return modelName
  const provider = readString(raw.provider, 'provider', 256)
  if (!provider.ok) return provider
  const model = readString(raw.model, 'model', 256)
  if (!model.ok) return model
  const modelGroup = readModelGroupField(raw.modelGroup)
  if (!modelGroup.ok) return modelGroup
  const sysPrompt = readOptionalText(raw.sysPrompt, 'sysPrompt')
  if (!sysPrompt.ok) return sysPrompt
  if (raw.available !== undefined && raw.available !== null && typeof raw.available !== 'boolean') {
    return { ok: false, message: 'available must be a boolean when given' }
  }
  const source = readLayerSource(raw.source)
  if (!source.ok) return source
  return {
    ok: true,
    value: {
      kind: 'addModel',
      modelName: modelName.value,
      provider: provider.value,
      model: model.value,
      modelGroup: modelGroup.value,
      sysPrompt: sysPrompt.value,
      available: typeof raw.available === 'boolean' ? raw.available : undefined,
      source: source.value,
    },
  }
}

/** Every kind the wire accepts, one reader each; the key type makes it exhaustive. */
const REGISTRY_EDIT_READERS: { readonly [K in RegistryEdit['kind']]: RegistryEditReader<K> } = {
  setAvailable: readSetAvailable,
  setSysPrompt: readSetSysPrompt,
  setModelGroup: readSetModelGroup,
  remapAlias: readRemapAlias,
  deleteAlias: readDeleteAlias,
  deleteModel: readDeleteModel,
  addAlias: readAddAlias,
  addModel: readAddModel,
}

function isRegistryEditKind(kind: string): kind is RegistryEdit['kind'] {
  return Object.hasOwn(REGISTRY_EDIT_READERS, kind)
}

export function readRegistryEdit(value: unknown): ReadResult<RegistryEdit> {
  if (!isRecord(value)) return { ok: false, message: 'edit must be an object' }
  const kind = value.kind
  if (typeof kind !== 'string' || !isRegistryEditKind(kind)) {
    return { ok: false, message: 'unknown registry edit kind' }
  }
  return REGISTRY_EDIT_READERS[kind](value)
}

function readRegistryName(value: unknown, field: string): ReadResult<string> {
  const read = readString(value, field, MAX_AGENT_NAME_LENGTH)
  if (!read.ok) return read
  if (!/^[A-Za-z0-9_.-]+$/u.test(read.value)) {
    return { ok: false, message: `${field} may only contain letters, digits, "_", "." and "-"` }
  }
  return read
}

function readOptionalText(value: unknown, field: string): ReadResult<string | undefined> {
  if (value === undefined || value === null) return { ok: true, value: undefined }
  const read = readString(value, field, MAX_TEXT_LENGTH)
  if (!read.ok) return read
  return { ok: true, value: read.value }
}

function readLayerSource(value: unknown): ReadResult<AliasRegistryLayerSource> {
  const source = ALIAS_REGISTRY_LAYER_SOURCES.find((candidate) => candidate === value)
  if (source !== undefined) return { ok: true, value: source }
  const allowed = ALIAS_REGISTRY_LAYER_SOURCES.map((candidate) => `"${candidate}"`).join(' or ')
  return { ok: false, message: `source must be ${allowed}` }
}
