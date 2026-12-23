/**
 * The agent-atelier wire contract (ticket 12): request validation, the ten
 * exact routes (state / compose / chain / plan / commit / registry / invalidate /
 * prompt-preview / registry-view / prompt-lineage), per-edit rejection semantics, and the status mapping. The
 * handler only validates the envelope → calls the shared control endpoint
 * handler → serializes the result; no domain rule is re-implemented here.
 *
 * Frozen shapes:
 *   GET  /agent-atelier/state?cwd=…        → { cwd, scanId, snapshot } (+ ETag)
 *   GET  /agent-atelier/registry-view?space=…&kind=… → { cwd, scope, query, rows, counts, availability, groups?, healthObservation } (+ ETag)
 *   GET  /agent-atelier/prompt-lineage?cwd=… → PromptLineageView (+ ETag)
 *   POST /agent-atelier/compose {agentName}→ { cwd, document }
 *   POST /agent-atelier/chain {agentName}  → { cwd, report, exhausted } (exhaustion is data)
 *   POST /agent-atelier/plan {edits[]}     → { cwd, plan } (rejections are data)
 *   POST /agent-atelier/commit {edits[]}   → { cwd, report } | 400 {error, rejections}
 *   POST /agent-atelier/registry {edit}    → { cwd, report }
 *   POST /agent-atelier/invalidate         → { ok: true, scanId }
 *   POST /agent-atelier/prompt-preview {agentName} → { cwd, assembly, ledger, plan, degraded?, sideEffects, notes } (票 83)
 *
 * Workspace scope is a soft boundary (ticket 37 / ADR-0007): `cwd` is a scan
 * starting point, not an identity. A missing, malformed (non-absolute, empty,
 * NUL-bearing, over-long) cwd is not a request error — it means user-global,
 * so the routes scan the user-level and bundled roots only, and the echoed
 * `cwd` is `null`. A non-string cwd is still a 400 (protocol misuse). The
 * echo carries no `process.cwd()` fallback any more: the host never picks a
 * workspace on the caller's behalf.
 *
 * Every mutation requires `content-type: application/json` and the
 * `x-dsh-agent-atelier: 1` marker header; the three GET read routes (`state` /
 * `registry-view` / `prompt-lineage`) require neither marker, content-type, nor body. The read-only
 * fence is an explicit route set, never a coarse "non-mutation" check. The host
 * WebServer applies route admission (`auth`) before dispatch. The three GET read
 * routes carry the endpoint's weak invalidation token as `etag` and honour
 * `if-none-match` with a bodyless 304 (#199).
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
  UnknownAgentError,
  codeForReport,
  createControlHandler,
  errorMessage,
  isAbortError,
  normalizeEndpointCwd,
  statusForWriteReport,
  throwIfAborted,
} from '../../control/index.ts'
import { ENDPOINT_OPERATIONS } from '../../control/endpoint-operations.ts'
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
  DocumentEdit,
  EndpointCallOptions,
  EndpointRead,
  RegistryEdit,
  RegistryViewQuery,
  WriteReport,
} from '../../control/index.ts'
import type { AliasRegistryLayerSource } from '../../contract/index.ts'
import type { PromptPreview } from './prompt-preview.ts'

/** Root of the plugin's exact route namespace. */
export const CONTROL_BASE_PATH = '/agent-atelier'

/** Local REST route declarations; exact paths and methods stay wire-owned. */
const ROUTE_DECLARATIONS = [
  { path: `${CONTROL_BASE_PATH}/state`, name: 'state', methods: ['GET'], readOnlyFence: true },
  { path: `${CONTROL_BASE_PATH}/compose`, name: 'compose', methods: ['POST'], readOnlyFence: false },
  { path: `${CONTROL_BASE_PATH}/chain`, name: 'chain', methods: ['POST'], readOnlyFence: false },
  { path: `${CONTROL_BASE_PATH}/plan`, name: 'plan', methods: ['POST'], readOnlyFence: false },
  { path: `${CONTROL_BASE_PATH}/commit`, name: 'commit', methods: ['POST'], readOnlyFence: false },
  { path: `${CONTROL_BASE_PATH}/registry`, name: 'registry', methods: ['POST'], readOnlyFence: false },
  { path: `${CONTROL_BASE_PATH}/invalidate`, name: 'invalidate', methods: ['POST'], readOnlyFence: false },
  { path: `${CONTROL_BASE_PATH}/prompt-preview`, name: 'prompt-preview', methods: ['POST'], readOnlyFence: false },
  { path: `${CONTROL_BASE_PATH}/registry-view`, name: 'registry-view', methods: ['GET'], readOnlyFence: true },
  { path: `${CONTROL_BASE_PATH}/prompt-lineage`, name: 'prompt-lineage', methods: ['GET'], readOnlyFence: true },
] as const

/** Exact paths registered on `ctx.webServer`; one route per operation. */
export const CONTROL_ROUTE_PATHS = ROUTE_DECLARATIONS.map((route) => route.path) as unknown as RoutePaths<typeof ROUTE_DECLARATIONS>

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
 * definition lives in `src/control/client-errors.ts` (browser-safe, so the
 * HTTP client and this wire cannot drift); re-exported here because host-side
 * consumers import the wire's surface.
 */
export { CLIENT_MARKER_HEADER, CLIENT_MARKER_VALUE }

type RouteName = (typeof ROUTE_DECLARATIONS)[number]['name']

const ROUTES: Readonly<Record<string, { readonly name: RouteName; readonly methods: readonly string[] }>> = Object.fromEntries(
  ROUTE_DECLARATIONS.map((route) => [route.path, { name: route.name, methods: route.methods }]),
)

/** Explicit GET read-only routes: no mutation marker, content-type, or body. */
const READ_ONLY_ROUTES: ReadonlySet<RouteName> = new Set(
  ROUTE_DECLARATIONS.filter((route) => route.readOnlyFence).map((route) => route.name),
)

/** Everything the route handler hands the pure dispatcher. */
export interface ControlDispatchInput {
  readonly control: ControlCore
  readonly method: string
  readonly pathname: string
  readonly search: URLSearchParams
  readonly headers: Readonly<Record<string, string | string[] | undefined>>
  readonly bodyText: string | null
  readonly signal?: AbortSignal | undefined
  /** Monotonic per-route scan token, echoed to the client to reject stale reads. */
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

/** Status + JSON body (and optional response headers) the transport writes. */
export interface ControlDispatchResult {
  readonly status: number
  /** The JSON body; `undefined` only on a bodyless 304 answer. */
  readonly body: unknown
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

const ROUTE_HANDLERS: Readonly<Record<RouteName, (input: ControlDispatchInput) => Promise<ControlDispatchResult>>> = {
  state: handleState,
  'registry-view': handleRegistryView,
  'prompt-lineage': handlePromptLineage,
  compose: handleCompose,
  chain: handleChain,
  plan: handlePlan,
  commit: handleCommit,
  registry: handleRegistry,
  invalidate: handleInvalidate,
  'prompt-preview': handlePromptPreview,
}

/** Validate, dispatch, and serialize one request; never throws for request errors. */
export async function dispatchControlRequest(input: ControlDispatchInput): Promise<ControlDispatchResult> {
  const route = ROUTES[input.pathname]
  if (route === undefined) return fail(404, 'not-found', `unknown route: ${input.pathname}`)
  if (!route.methods.includes(input.method)) {
    return fail(405, 'method-not-allowed', `method ${input.method} is not allowed on ${input.pathname}`)
  }

  const readOnly = READ_ONLY_ROUTES.has(route.name)
  if (!readOnly) {
    if (header(input.headers, CLIENT_MARKER_HEADER) !== CLIENT_MARKER_VALUE) {
      return fail(403, 'forbidden', `mutation requests must carry ${CLIENT_MARKER_HEADER}: ${CLIENT_MARKER_VALUE}`)
    }
    const contentType = header(input.headers, 'content-type') ?? ''
    if (!contentType.toLowerCase().startsWith('application/json')) {
      return fail(415, 'unsupported-media-type', 'request body must be application/json')
    }
    if (input.bodyText === null) return fail(400, 'invalid-request', 'request body is required')
    if (Buffer.byteLength(input.bodyText, 'utf8') > MAX_BODY_BYTES) {
      return fail(413, 'payload-too-large', `request body exceeds ${MAX_BODY_BYTES} bytes`)
    }
  }

  try {
    throwIfAborted(input.signal)
    return await ROUTE_HANDLERS[route.name](input)
  } catch (error) {
    if (isAbortError(error)) return fail(499, 'aborted', 'request cancelled')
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

/** Project one read-face answer, honouring `if-none-match` with a bodyless 304. */
function readResult<Value>(read: EndpointRead<Value>, headers: ControlDispatchInput['headers']): ControlDispatchResult {
  const etag = read.token
  const condition = header(headers, 'if-none-match')
  if (condition !== undefined && ifNoneMatchMatches(condition, etag)) {
    return { status: 304, body: undefined, headers: { etag } }
  }
  return { status: 200, body: read.value, headers: { etag } }
}

/** Weak comparison: an If-None-Match list matches the same opaque tag ignoring W/. */
function ifNoneMatchMatches(value: string, token: string): boolean {
  const weak = (tag: string): string => (tag.startsWith('W/') ? tag.slice(2) : tag)
  return value.split(',').some((candidate) => {
    const trimmed = candidate.trim()
    if (trimmed === '*') return true
    return trimmed.length > 0 && weak(trimmed) === weak(token)
  })
}

/** `GET /state`: snapshot the scope, echo the requested cwd and scan token. */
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
  if (outcome.kind === 'plan-rejected') {
    const first = outcome.rejections[0]
    return {
      status: 400,
      body: { cwd: outcome.cwd, error: { code: 'edit-rejected', message: first?.message ?? 'edit rejected' }, rejections: outcome.rejections },
    }
  }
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

/** `POST /invalidate`: bump the read revision without reading the body. */
async function handleInvalidate(input: ControlDispatchInput): Promise<ControlDispatchResult> {
  const result = await handlerOf(input).invalidate(callOf(input))
  return { status: 200, body: result }
}

/** Map a write report onto the frozen status set, keeping the report in the body. */
function reportResult(cwd: string | null, report: WriteReport): ControlDispatchResult {
  const status = statusForWriteReport(report)
  if (status === 200) return { status, body: { cwd, report } }
  const failure = report.results.find((result) => !result.ok)
  const message = failure !== undefined && !failure.ok ? failure.message : 'write failed'
  const code = codeForReport(report)
  return { status, body: { cwd, error: { code, message }, report } }
}

/** One dispatched error body: `{ error: { code, message }, …details }`. */
function fail(status: number, code: string, message: string, extra: Readonly<Record<string, unknown>> = {}): ControlDispatchResult {
  return { status, body: { error: { code, message }, ...extra } }
}

function header(headers: Readonly<Record<string, string | string[] | undefined>>, name: string): string | undefined {
  for (const [key, value] of Object.entries(headers)) {
    if (key.toLowerCase() !== name) continue
    if (typeof value === 'string') return value
    if (Array.isArray(value)) return value[0]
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
  if (!Array.isArray(value)) return { ok: false, message: 'edits must be an array' }
  if (value.length > MAX_EDITS) return { ok: false, message: `edits exceeds ${MAX_EDITS} entries` }
  const edits: DocumentEdit[] = []
  for (const [index, raw] of value.entries()) {
    const edit = readEdit(raw)
    if (!edit.ok) return { ok: false, message: `edits[${index}]: ${edit.message}` }
    edits.push(edit.value)
  }
  return { ok: true, value: edits }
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
