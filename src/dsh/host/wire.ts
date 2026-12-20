/**
 * The agent-atelier wire contract (ticket 12): request validation, the nine
 * exact routes (state / compose / chain / plan / commit / registry / invalidate /
 * prompt-preview / registry-view), per-edit rejection semantics, and the status mapping. The
 * handler only validates the envelope → calls the ticket-11 control core →
 * serializes the result; no domain rule is re-implemented here.
 *
 * Frozen shapes:
 *   GET  /agent-atelier/state?cwd=…        → { cwd, scanId, snapshot }
 *   GET  /agent-atelier/registry-view?space=…&kind=… → { cwd, scope, query, rows, counts, availability, groups?, healthObservation }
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
 * `x-dsh-agent-atelier: 1` marker header; the two GET read routes (`state` /
 * `registry-view`) require neither marker, content-type, nor body. The read-only
 * fence is an explicit route set, never a coarse "non-mutation" check. The host
 * WebServer applies route admission (`auth`) before dispatch.
 *
 * Unlike the two GET read routes, `/prompt-preview` (ticket 83) is a POST route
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
import { isAbsolute } from 'node:path'

import {
  CLIENT_MARKER_HEADER,
  CLIENT_MARKER_VALUE,
  codeForReport,
  errorMessage,
  isAbortError,
  planDirtyEdits,
  statusForWriteReport,
  throwIfAborted,
  UnknownAgentError,
} from '../../control/index.ts'
import { FRONTMATTER_FIELD_KEYS, isFrontmatterField } from '../../yaml/index.ts'

import type { ControlCore, DocumentEdit, RegistryEdit, RegistryViewQuery, WriteReport } from '../../control/index.ts'
import type { PromptPreview } from './prompt-preview.ts'

/** Root of the plugin's exact route namespace. */
export const CONTROL_BASE_PATH = '/agent-atelier'

/** Exact paths registered on `ctx.webServer`; one route per operation. */
export const CONTROL_ROUTE_PATHS = [
  `${CONTROL_BASE_PATH}/state`,
  `${CONTROL_BASE_PATH}/compose`,
  `${CONTROL_BASE_PATH}/chain`,
  `${CONTROL_BASE_PATH}/plan`,
  `${CONTROL_BASE_PATH}/commit`,
  `${CONTROL_BASE_PATH}/registry`,
  `${CONTROL_BASE_PATH}/invalidate`,
  `${CONTROL_BASE_PATH}/prompt-preview`,
  `${CONTROL_BASE_PATH}/registry-view`,
] as const

/** Largest JSON request body accepted (bytes). */
export const MAX_BODY_BYTES = 1024 * 1024
/** Largest number of document edits accepted in one plan/commit request. */
export const MAX_EDITS = 200
/** Largest agent name accepted. */
export const MAX_AGENT_NAME_LENGTH = 128
/** Largest raw text value (block / system prompt) accepted. */
export const MAX_TEXT_LENGTH = 512 * 1024
/** Largest single field value accepted in a field edit. */
export const MAX_FIELD_VALUE_LENGTH = 64 * 1024
/** Largest number of entries accepted in one list-valued field edit. */
export const MAX_FIELD_ITEMS = 64
/** Largest cwd accepted. */
export const MAX_CWD_LENGTH = 4096
/** Largest registry-view search text accepted (after URL decoding, before trim). */
export const MAX_QUERY_TEXT_LENGTH = 1024
/**
 * Mutation marker header and its only accepted value — the one shared
 * definition lives in `src/control/client-errors.ts` (browser-safe, so the
 * HTTP client and this wire cannot drift); re-exported here because host-side
 * consumers import the wire's surface.
 */
export { CLIENT_MARKER_HEADER, CLIENT_MARKER_VALUE }

type RouteName = 'state' | 'compose' | 'chain' | 'plan' | 'commit' | 'registry' | 'invalidate' | 'prompt-preview' | 'registry-view'

const ROUTES: Readonly<Record<string, { readonly name: RouteName; readonly methods: readonly string[] }>> = {
  [`${CONTROL_BASE_PATH}/state`]: { name: 'state', methods: ['GET'] },
  [`${CONTROL_BASE_PATH}/compose`]: { name: 'compose', methods: ['POST'] },
  [`${CONTROL_BASE_PATH}/chain`]: { name: 'chain', methods: ['POST'] },
  [`${CONTROL_BASE_PATH}/plan`]: { name: 'plan', methods: ['POST'] },
  [`${CONTROL_BASE_PATH}/commit`]: { name: 'commit', methods: ['POST'] },
  [`${CONTROL_BASE_PATH}/registry`]: { name: 'registry', methods: ['POST'] },
  [`${CONTROL_BASE_PATH}/invalidate`]: { name: 'invalidate', methods: ['POST'] },
  [`${CONTROL_BASE_PATH}/prompt-preview`]: { name: 'prompt-preview', methods: ['POST'] },
  [`${CONTROL_BASE_PATH}/registry-view`]: { name: 'registry-view', methods: ['GET'] },
}

/** Explicit GET read-only routes: no mutation marker, content-type, or body. */
const READ_ONLY_ROUTES: ReadonlySet<RouteName> = new Set<RouteName>(['state', 'registry-view'])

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
}

/** Status + JSON body the transport writes; the dispatcher never touches `res`. */
export interface ControlDispatchResult {
  readonly status: number
  readonly body: unknown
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
    switch (route.name) {
      case 'state':
        return await handleState(input)
      case 'registry-view':
        return await handleRegistryView(input)
      case 'compose':
        return await handleCompose(input)
      case 'chain':
        return await handleChain(input)
      case 'plan':
        return await handlePlan(input)
      case 'commit':
        return await handleCommit(input)
      case 'registry':
        return await handleRegistry(input)
      case 'invalidate':
        input.control.invalidate()
        return { status: 200, body: { ok: true, scanId: input.scanId } }
      case 'prompt-preview':
        return await handlePromptPreview(input)
    }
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
  const preview = input.preview
  if (preview === undefined) {
    return fail(503, 'unavailable', 'the prompt preview read face is not mounted on this host row')
  }
  try {
    const body = await preview.preview({
      agentName: agentName.value,
      cwd: cwd.value,
      scanId: input.scanId,
      signal: input.signal,
    })
    return { status: 200, body }
  } catch (error) {
    if (isUnknownAgent(error)) return fail(404, 'not-found', errorMessage(error))
    throw error
  }
}

/** `GET /state`: snapshot the scope, echo the requested cwd and scan token. */
async function handleState(input: ControlDispatchInput): Promise<ControlDispatchResult> {
  const cwd = readCwdFromSearch(input.search)
  if (!cwd.ok) return fail(400, 'invalid-request', cwd.message)
  const snapshot = await input.control.snapshot({ cwd: cwd.value })
  return { status: 200, body: { cwd: cwd.value, scanId: input.scanId, snapshot } }
}

/** `GET /registry-view`: strict search-query envelope over one relation projection read. */
async function handleRegistryView(input: ControlDispatchInput): Promise<ControlDispatchResult> {
  const read = readRegistryViewQuery(input.search)
  if (!read.ok) return fail(400, 'invalid-request', read.error)
  const view = await input.control.registryView(read.value.query, { cwd: read.value.cwd })
  return { status: 200, body: view }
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
    const document = await input.control.compose(agentName.value, { cwd: cwd.value })
    return { status: 200, body: { cwd: cwd.value, document } }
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
    const { report, exhausted, healthObservation } = await input.control.chainReport(agentName.value, { cwd: cwd.value })
    return { status: 200, body: { cwd: cwd.value, report, exhausted, healthObservation } }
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
  const plan = await planDirtyEdits(input.control, edits.value, { cwd: cwd.value })
  return { status: 200, body: { cwd: cwd.value, plan } }
}

/** `POST /commit`: a plan that refuses any edit is a 400 and writes nothing. */
async function handleCommit(input: ControlDispatchInput): Promise<ControlDispatchResult> {
  const parsed = parseJsonObject(input.bodyText)
  if (!parsed.ok) return fail(400, 'invalid-request', parsed.message)
  const edits = readEdits(parsed.value.edits)
  if (!edits.ok) return fail(400, 'invalid-request', edits.message)
  const cwd = readCwdValue(parsed.value.cwd)
  if (!cwd.ok) return fail(400, 'invalid-request', cwd.message)
  const plan = await planDirtyEdits(input.control, edits.value, { cwd: cwd.value })
  if (plan.rejections.length > 0) {
    const first = plan.rejections[0]
    return {
      status: 400,
      body: { cwd: cwd.value, error: { code: 'edit-rejected', message: first?.message ?? 'edit rejected' }, rejections: plan.rejections },
    }
  }
  const report = await input.control.commit(plan)
  return reportResult(cwd.value, report)
}

/** `POST /registry`: one registry edit; each kind lands in one layer file. */
async function handleRegistry(input: ControlDispatchInput): Promise<ControlDispatchResult> {
  const parsed = parseJsonObject(input.bodyText)
  if (!parsed.ok) return fail(400, 'invalid-request', parsed.message)
  const edit = readRegistryEdit(parsed.value.edit)
  if (!edit.ok) return fail(400, 'invalid-request', edit.message)
  const cwd = readCwdValue(parsed.value.cwd)
  if (!cwd.ok) return fail(400, 'invalid-request', cwd.message)
  const report = await input.control.applyRegistryEdit(edit.value, { cwd: cwd.value })
  return reportResult(cwd.value, report)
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

type ReadResult<T> = { readonly ok: true; readonly value: T } | { readonly ok: false; readonly message: string }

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

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function readString(value: unknown, field: string, max: number): ReadResult<string> {
  if (typeof value !== 'string') return { ok: false, message: `${field} must be a string` }
  if (value.length > max) return { ok: false, message: `${field} exceeds ${max} characters` }
  if (value.includes('\0')) return { ok: false, message: `${field} must not contain NUL` }
  return { ok: true, value }
}

function readAgentName(value: unknown): ReadResult<string> {
  const read = readString(value, 'agentName', MAX_AGENT_NAME_LENGTH)
  if (!read.ok) return read
  if (read.value.length === 0) return { ok: false, message: 'agentName must not be empty' }
  if (read.value === '.' || read.value === '..') return { ok: false, message: 'agentName is not a valid directory name' }
  if (/[\\/]/u.test(read.value)) return { ok: false, message: 'agentName must not contain path separators' }
  return read
}

function readCwdFromSearch(search: URLSearchParams): ReadResult<string | null> {
  const values = search.getAll('cwd')
  if (values.length > 1) return { ok: false, message: 'cwd must be given at most once' }
  return readCwdValue(values[0])
}

const REGISTRY_VIEW_QUERY_KEYS: ReadonlySet<string> = new Set([
  'cwd',
  'space',
  'kind',
  'text',
  'onlyIssues',
  'sort',
  'direction',
])

type RegistryViewQueryRead =
  | { readonly ok: true; readonly value: { readonly cwd: string | null; readonly query: RegistryViewQuery } }
  | { readonly ok: false; readonly error: string }

/**
 * Strict wire reader for `GET /registry-view` (decision #191): every query key
 * is known and appears at most once, `space` / `kind` are required enums,
 * `onlyIssues` accepts only lowercase true/false, and `text` is capped at 1024
 * characters; a malformed cwd still degrades softly through its own reader.
 */
function readRegistryViewQuery(search: URLSearchParams): RegistryViewQueryRead {
  const seen = new Set<string>()
  for (const key of search.keys()) {
    if (!REGISTRY_VIEW_QUERY_KEYS.has(key)) return { ok: false, error: `unknown query parameter: ${key}` }
    if (seen.has(key)) return { ok: false, error: `${key} must be given at most once` }
    seen.add(key)
  }

  const space = search.get('space')
  if (space === null) return { ok: false, error: 'space is required' }
  if (space !== 'merged' && space !== 'project' && space !== 'user') {
    return { ok: false, error: 'space must be one of merged, project, user' }
  }
  const kind = search.get('kind')
  if (kind === null) return { ok: false, error: 'kind is required' }
  if (kind !== 'alias' && kind !== 'model') return { ok: false, error: 'kind must be one of alias, model' }

  const sortRaw = search.get('sort')
  if (sortRaw !== null && sortRaw !== 'name' && sortRaw !== 'refs' && sortRaw !== 'layer') {
    return { ok: false, error: 'sort must be one of name, refs, layer' }
  }
  const directionRaw = search.get('direction')
  if (directionRaw !== null && directionRaw !== 'asc' && directionRaw !== 'desc') {
    return { ok: false, error: 'direction must be one of asc, desc' }
  }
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
    space,
    kind,
    ...(textRaw === null ? {} : { text: textRaw }),
    ...(onlyIssuesRaw === null ? {} : { onlyIssues: onlyIssuesRaw === 'true' }),
    ...(sortRaw === null ? {} : { sort: sortRaw }),
    ...(directionRaw === null ? {} : { direction: directionRaw }),
  }
  return { ok: true, value: { cwd: cwd.value, query } }
}

/**
 * Read one requested cwd. Only a non-string value is a protocol error; every
 * unusable spelling degrades to `null` = user-global (ADR-0007) instead of
 * failing the request, because the panel must keep working when a workspace
 * directory disappears between clicks.
 */
function readCwdValue(value: unknown): ReadResult<string | null> {
  if (value === undefined || value === null) return { ok: true, value: null }
  if (typeof value !== 'string') return { ok: false, message: 'cwd must be a string' }
  if (value.length === 0) return { ok: true, value: null }
  if (value.length > MAX_CWD_LENGTH) return { ok: true, value: null }
  if (value.includes('\0')) return { ok: true, value: null }
  if (!isAbsolute(value)) return { ok: true, value: null }
  return { ok: true, value }
}

function readEdits(value: unknown): ReadResult<DocumentEdit[]> {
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

/**
 * Narrow an arbitrary wire string to a kind the table covers.
 *
 * The table *is* the set of accepted kinds, so asking it beats keeping a second
 * list in sync — and the predicate hands the compiler the narrowing, so the
 * dispatch below needs no cast of its own.
 */
function isRegistryEditKind(kind: string): kind is RegistryEdit['kind'] {
  return Object.hasOwn(REGISTRY_EDIT_READERS, kind)
}

function readRegistryEdit(value: unknown): ReadResult<RegistryEdit> {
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

function readLayerSource(value: unknown): ReadResult<'project-dsh' | 'user-dsh'> {
  if (value === 'project-dsh' || value === 'user-dsh') return { ok: true, value }
  return { ok: false, message: 'source must be "project-dsh" or "user-dsh"' }
}
