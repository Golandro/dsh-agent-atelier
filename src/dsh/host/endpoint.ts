/**
 * The host binding of the control endpoint seam (#199): it turns the
 * host-agnostic {@link ControlHandler} into a Typert strict contribution and a
 * handwritten `typertRemote` service binding, and translates control domain
 * failures into `RemoteError` at this RPC boundary. Both wire faces (REST and
 * RPC) call the same handler; no domain rule lives here.
 */
import { RemoteError, remoteErrorOf } from '@deepseek-ai/dsh-typert-protocol'

import {
  EndpointUnavailableError,
  InvalidWriteRequestError,
  ResourceNotFoundError,
  UnknownAgentError,
  errorMessage,
  foldGroupSelectionReport,
  foldWriteReport,
  isAbortError,
} from '../../control/index.ts'
import {
  ENDPOINT_OPERATION_METHODS,
  ENDPOINT_OPERATIONS,
  ENDPOINT_PARAMETER_TYPE_SYMBOLS,
} from '../../control/client-contract/endpoint-operations.ts'
import {
  ResultValidationError,
  validateAgentCollectionPayload,
  validateAgentDetailPayload,
  validateAgentResource,
  validateAliasCollectionPayload,
  validateAliasResource,
  validateChunkPayload,
  validateChunkPayloadList,
  validateModelCollectionPayload,
  validateModelDetailPayload,
  validateModelResource,
} from '../../control/client-contract/result-validation.ts'
import {
  REGISTRY_KINDS,
  REGISTRY_SPACES,
  REGISTRY_VIEW_DIRECTIONS,
  REGISTRY_VIEW_SORTS,
} from '../../contract/index.ts'
import { MAX_QUERY_TEXT_LENGTH } from './limits.ts'
import {
  isRecord,
  readAgentName,
  readAgentOrigin,
  readAliasName,
  readChunkSlot,
  readCwdValue,
  readEdits,
  readModelName,
  readProviderId,
  readRegistryEdits,
  readRegistryEdit,
} from './wire.ts'

import type { Context } from '@deepseek-ai/cordis'
import type {
  InvocationDescriptor,
  InvocationParameterDescriptor,
  TypertCodec,
} from '@deepseek-ai/dsh-typert-protocol'
import type {
  AgentAtelierRpcNamespace,
  AgentResource,
  ControlHandler,
  EndpointGroupAvailabilityApplyPayload,
  EndpointGroupSelectionPlanPayload,
  GroupAvailabilityApplyPayload,
  GroupAvailabilityRequest,
  GroupSelectionApplyPayload,
  GroupSelectionPlan,
  GroupSelectionOperationKind,
  GroupSelectionRequest,
  GroupSelectionStreamFrame,
  GroupSelectionWriteReport,
  ModelResource,
  RegistryViewQuery,
} from '../../control/index.ts'
import type { AliasDefinition } from '../../contract/index.ts'
import type {
  EndpointOperationParameter,
  EndpointParameterKind,
  EndpointResultCodecKey,
} from '../../control/client-contract/endpoint-operations.ts'
import type { DocumentEdit, RegistryEdit, WriteRejection, WriteReport } from '../../control/index.ts'

/** npm package that owns the Remote methods (the published bundle name). */
export const ENDPOINT_PACKAGE = 'dsh-agent-atelier'
/** Wire namespace of the agent-atelier procedures. */
export const ENDPOINT_NAMESPACE = 'agent-atelier'
/** Internal Cordis service key carrying the `typertRemote` binding. */
export const AGENT_ENDPOINT_SERVICE = 'agentControlEndpoint'

/** Details shared by the domain failure codes; only write reports carry `report`. */
export interface AgentAtelierErrorDetails {
  readonly cwd: string | null
  readonly report?: WriteReport | undefined
}

/** Details of a refused commit plan. */
export interface AgentAtelierEditRejectedDetails {
  readonly cwd: string | null
  readonly rejections: readonly WriteRejection[]
}

const STALE_PLAN_MESSAGE = 'the write plan base does not match the current read set'

declare module '@deepseek-ai/dsh-typert-protocol' {
  interface RemoteErrorDetailsMap {
    'agent-atelier/not-found': AgentAtelierErrorDetails
    'agent-atelier/edit-rejected': AgentAtelierEditRejectedDetails
    'agent-atelier/invalid-request': AgentAtelierErrorDetails
    'agent-atelier/stale-plan': AgentAtelierErrorDetails
    'agent-atelier/conflict': AgentAtelierErrorDetails
    'agent-atelier/read-only': AgentAtelierErrorDetails
    'agent-atelier/unavailable': AgentAtelierErrorDetails
    'agent-atelier/internal': AgentAtelierErrorDetails
  }
}

/** One typed JSON parameter accepted by a hand-written descriptor. */
export interface EndpointParameterSpec {
  readonly name: string
  readonly wire?: string | undefined
  readonly description?: string | undefined
  readonly codec: TypertCodec
  readonly acceptsUndefined?: true | undefined
}

/** Input of the descriptor builder; parameters, cancellation and mode are supplied, never assumed. */
export interface InvocationSpec {
  readonly method: string
  readonly description?: string | undefined
  readonly parameters: readonly EndpointParameterSpec[]
  readonly cancellation: boolean
  readonly mode?: 'stream' | undefined
  readonly result: TypertCodec
  readonly packageName?: string | undefined
  readonly namespace?: string | undefined
  readonly service?: string | undefined
  readonly id?: string | undefined
}

/** Build one strict descriptor from its declared inputs. */
export function buildInvocationDescriptor(spec: InvocationSpec): InvocationDescriptor {
  const packageName = spec.packageName ?? ENDPOINT_PACKAGE
  const namespace = spec.namespace ?? ENDPOINT_NAMESPACE
  const service = spec.service ?? AGENT_ENDPOINT_SERVICE
  const parameters: InvocationParameterDescriptor[] = spec.parameters.map((parameter) => ({
    name: parameter.name,
    wire: parameter.wire ?? parameter.name,
    source: 'json',
    codec: parameter.codec,
    ...(parameter.description === undefined ? {} : { description: parameter.description }),
    ...(parameter.acceptsUndefined === true ? { acceptsUndefined: true as const } : {}),
  }))
  return {
    id: spec.id ?? `${packageName}#${namespace}/${spec.method}`,
    service,
    namespace,
    method: spec.method,
    invocation: { kind: 'direct' },
    parameters,
    ...(spec.cancellation ? { cancellation: { parameter: 'signal' as const } } : {}),
    ...(spec.mode === undefined ? {} : { mode: spec.mode }),
    result: spec.result,
    ...(spec.description === undefined ? {} : { description: spec.description }),
  }
}

function strictCodec(typeSymbol: string, parse: (value: unknown) => unknown): TypertCodec {
  return { mode: 'strict', typeSymbol, create: () => ({ parse }) }
}

/**
 * A strict result codec whose parser also runs as the host Gateway encode
 * step (#213). The Gateway calls `encode` for every unary strict result; a
 * malformed business result therefore fails at the host boundary instead of
 * crossing the wire unchecked.
 */
function strictResultCodec(typeSymbol: string, parse: (value: unknown) => unknown): TypertCodec {
  return {
    mode: 'strict',
    typeSymbol,
    create: () => ({ parse }),
    encode: (value: unknown) => parse(value),
  }
}

function parsed<T>(field: string, result: { readonly ok: true; readonly value: T } | { readonly ok: false; readonly message: string }): T {
  if (!result.ok) throw new TypeError(`${field}: ${result.message}`)
  return result.value
}

function parseText(value: unknown): string {
  if (typeof value !== 'string') throw new TypeError('text must be a string')
  if (value.length > MAX_QUERY_TEXT_LENGTH) throw new TypeError(`text exceeds ${MAX_QUERY_TEXT_LENGTH} characters`)
  return value
}

function strictEnum<const Value extends string>(typeSymbol: string, field: string, allowed: readonly Value[]): TypertCodec {
  return strictCodec(typeSymbol, (value) => {
    if (typeof value !== 'string' || !allowed.includes(value as Value)) {
      throw new TypeError(`${field} must be one of ${allowed.join(', ')}`)
    }
    return value
  })
}

const cwdCodec = strictCodec(ENDPOINT_PARAMETER_TYPE_SYMBOLS.cwd, (value) => {
  if (value === undefined) return null
  return parsed('cwd', readCwdValue(value))
})
const agentNameCodec = strictCodec(ENDPOINT_PARAMETER_TYPE_SYMBOLS.agentName, (value) => parsed('agentName', readAgentName(value)))
const aliasNameCodec = strictCodec(ENDPOINT_PARAMETER_TYPE_SYMBOLS.aliasName, (value) => parsed('alias', readAliasName(value)))
const modelNameCodec = strictCodec(ENDPOINT_PARAMETER_TYPE_SYMBOLS.modelName, (value) => parsed('modelName', readModelName(value)))
const providerIdCodec = strictCodec(ENDPOINT_PARAMETER_TYPE_SYMBOLS.providerId, (value) => parsed('providerId', readProviderId(value)))
const originCodec = strictCodec(ENDPOINT_PARAMETER_TYPE_SYMBOLS.origin, (value) => parsed('origin', readAgentOrigin(value)))
const slotCodec = strictCodec(ENDPOINT_PARAMETER_TYPE_SYMBOLS.slot, (value) => parsed('slot', readChunkSlot(value)))
const editsCodec = strictCodec(ENDPOINT_PARAMETER_TYPE_SYMBOLS.edits, (value) => parsed('edits', readEdits(value)))
const registryEditsCodec = strictCodec(ENDPOINT_PARAMETER_TYPE_SYMBOLS.registryEdits, (value) => parsed('edits', readRegistryEdits(value)))
const baseCodec = strictCodec(ENDPOINT_PARAMETER_TYPE_SYMBOLS.base, (value) => {
  if (typeof value !== 'string') throw new TypeError('base must be a string')
  return value
})
const registryEditCodec = strictCodec(ENDPOINT_PARAMETER_TYPE_SYMBOLS.edit, (value) => parsed('edit', readRegistryEdit(value)))
const spaceCodec = strictEnum(ENDPOINT_PARAMETER_TYPE_SYMBOLS.space, 'space', REGISTRY_SPACES)
const kindCodec = strictEnum(ENDPOINT_PARAMETER_TYPE_SYMBOLS.kind, 'kind', REGISTRY_KINDS)
const textCodec = strictCodec(ENDPOINT_PARAMETER_TYPE_SYMBOLS.registryQueryText, (value) => parseText(value))
const onlyIssuesCodec = strictCodec(ENDPOINT_PARAMETER_TYPE_SYMBOLS.onlyIssues, (value) => {
  if (typeof value !== 'boolean') throw new TypeError('onlyIssues must be a boolean')
  return value
})
const sortCodec = strictEnum(ENDPOINT_PARAMETER_TYPE_SYMBOLS.sort, 'sort', REGISTRY_VIEW_SORTS)
const directionCodec = strictEnum(ENDPOINT_PARAMETER_TYPE_SYMBOLS.direction, 'direction', REGISTRY_VIEW_DIRECTIONS)

function expectRecord(value: unknown, subject: string): Record<string, unknown> {
  if (!isRecord(value)) throw new TypeError(`${subject} must be an object`)
  return value
}

function expectCwd(result: Record<string, unknown>, subject: string): void {
  if (result.cwd !== null && typeof result.cwd !== 'string') throw new TypeError(`${subject}.cwd must be a string or null`)
}

function expectReport(result: Record<string, unknown>, subject: string): void {
  const report = expectRecord(result.report, `${subject}.report`)
  if (!Array.isArray(report.results)) throw new TypeError(`${subject}.report.results must be an array`)
  expectReportDigests(report.digests, `${subject}.report.digests`)
}

/** Validate the required write-report digest metadata (#249/#256) at the RPC boundary. */
function expectReportDigests(value: unknown, subject: string): void {
  if (!Array.isArray(value)) throw new TypeError(`${subject} must be an array`)
  let previousResourceId: string | undefined
  for (const [index, raw] of value.entries()) {
    const entry = expectRecord(raw, `${subject}[${index}]`)
    const resourceId = entry.resourceId
    if (typeof resourceId !== 'string' || !/^(?:agent|model):.+$/u.test(resourceId)) {
      throw new TypeError(`${subject}[${index}].resourceId must be agent:<name> or model:<name>`)
    }
    if (previousResourceId !== undefined && !(previousResourceId < resourceId)) {
      throw new TypeError(`${subject} must be sorted by resourceId ascending`)
    }
    previousResourceId = resourceId
    const entryETag = entry.entryETag
    if (entryETag !== null && (typeof entryETag !== 'string' || entryETag.length === 0)) {
      throw new TypeError(`${subject}[${index}].entryETag must be a nonempty string or null`)
    }
    if (!Array.isArray(entry.chunks)) throw new TypeError(`${subject}[${index}].chunks must be an array`)
    if (entryETag === null && entry.chunks.length !== 0) {
      throw new TypeError(`${subject}[${index}].chunks must be empty when entryETag is null`)
    }
    if (entryETag !== null && entry.chunks.length === 0) {
      throw new TypeError(`${subject}[${index}].chunks must not be empty when entryETag is present`)
    }
    let previousSlot = -1
    for (const [chunkIndex, rawChunk] of entry.chunks.entries()) {
      const chunk = expectRecord(rawChunk, `${subject}[${index}].chunks[${chunkIndex}]`)
      if (typeof chunk.slot !== 'number' || !Number.isInteger(chunk.slot) || chunk.slot < 0) {
        throw new TypeError(`${subject}[${index}].chunks[${chunkIndex}].slot must be a nonnegative integer`)
      }
      if (chunk.slot <= previousSlot) throw new TypeError(`${subject}[${index}].chunks must be sorted by slot ascending`)
      previousSlot = chunk.slot
      if (typeof chunk.etag !== 'string' || chunk.etag.length === 0) {
        throw new TypeError(`${subject}[${index}].chunks[${chunkIndex}].etag must be a nonempty string`)
      }
    }
  }
}

function expectReadResult(value: unknown, subject: string): void {
  const result = expectRecord(value, subject)
  if (typeof result.etag !== 'string' || result.etag.length === 0) throw new TypeError(`${subject}.etag must be a nonempty string`)
  expectRecord(result.value, `${subject}.value`)
}

const snapshotResultCodec = strictResultCodec('dsh-agent-atelier#snapshot-read', (value) => {
  expectReadResult(value, 'snapshot')
  const read = value as Record<string, unknown>
  const inner = read.value as Record<string, unknown>
  expectCwd(inner, 'snapshot.value')
  expectRecord(inner.scope, 'snapshot.value.scope')
  return value
})

const registryViewResultCodec = strictResultCodec('dsh-agent-atelier#registry-view-read', (value) => {
  expectReadResult(value, 'registryView')
  const read = value as Record<string, unknown>
  expectRecord(read.value, 'registryView.value')
  return value
})

const promptLineageResultCodec = strictResultCodec('dsh-agent-atelier#prompt-lineage-read', (value) => {
  expectReadResult(value, 'promptLineage')
  const read = value as Record<string, unknown>
  const inner = read.value as Record<string, unknown>
  expectCwd(inner, 'promptLineage.value')
  expectRecord(inner.scope, 'promptLineage.value.scope')
  if (!Array.isArray(inner.layers)) throw new TypeError('promptLineage.value.layers must be an array')
  if (!Array.isArray(inner.models)) throw new TypeError('promptLineage.value.models must be an array')
  return value
})

const composeResultCodec = strictResultCodec('dsh-agent-atelier#compose-result', (value) => {
  const result = expectRecord(value, 'compose')
  expectCwd(result, 'compose')
  expectRecord(result.document, 'compose.document')
  return value
})

function parseChainResult(value: unknown): unknown {
  const result = expectRecord(value, 'chain')
  expectCwd(result, 'chain')
  expectRecord(result.report, 'chain.report')
  if (typeof result.exhausted !== 'boolean') throw new TypeError('chain.exhausted must be a boolean')
  expectRecord(result.healthObservation, 'chain.healthObservation')
  return value
}

const chainResultCodec = strictResultCodec('dsh-agent-atelier#chain-result', parseChainResult)
const agentChainReportResultCodec = strictResultCodec('dsh-agent-atelier#agentChainReport-result', parseChainResult)

const planResultCodec = strictResultCodec('dsh-agent-atelier#plan-result', (value) => {
  const result = expectRecord(value, 'plan')
  expectCwd(result, 'plan')
  const plan = expectRecord(result.plan, 'plan.plan')
  if (!Array.isArray(plan.entries) || !Array.isArray(plan.rejections)) {
    throw new TypeError('plan.plan must carry entries and rejections arrays')
  }
  return value
})

function planWriteResultCodec(key: EndpointResultCodecKey): TypertCodec {
  return strictResultCodec(`dsh-agent-atelier#${key}-result`, (value) => {
    const result = expectRecord(value, key)
    expectCwd(result, key)
    const plan = expectRecord(result.plan, `${key}.plan`)
    if (!Array.isArray(plan.entries) || !Array.isArray(plan.rejections)) {
      throw new TypeError(`${key}.plan must carry entries and rejections arrays`)
    }
    if (typeof plan.base !== 'string' || plan.base.length === 0) {
      throw new TypeError(`${key}.plan.base must be a nonempty string`)
    }
    return value
  })
}

const writeResultCodec = (symbol: string, subject: string): TypertCodec => strictResultCodec(symbol, (value) => {
  const result = expectRecord(value, subject)
  expectCwd(result, subject)
  expectReport(result, subject)
  return value
})

const commitResultCodec = writeResultCodec('dsh-agent-atelier#commit-result', 'commit')
const registryResultCodec = writeResultCodec('dsh-agent-atelier#registry-result', 'registry')
const planAgentWriteResultCodec = planWriteResultCodec('planAgentWrite')
const planModelWriteResultCodec = planWriteResultCodec('planModelWrite')
const planAliasWriteResultCodec = planWriteResultCodec('planAliasWrite')

/** apply*Write result codec: report + optional/required thin resource representation (#293 / #307). */
function applyWriteResultCodec(
  symbol: string,
  subject: string,
  validateResource: (value: unknown, subject?: string) => unknown,
  required: boolean,
): TypertCodec {
  return strictResultCodec(symbol, (value) => {
    const result = expectRecord(value, subject)
    expectCwd(result, subject)
    expectReport(result, subject)
    if (result.resource === undefined) {
      if (required) throw new TypeError(`${subject}.resource must be an object`)
    } else {
      sharedValidated(() => validateResource(result.resource, `${subject}.resource`))
    }
    return value
  })
}

const applyAgentWriteResultCodec = applyWriteResultCodec(
  'dsh-agent-atelier#applyAgentWrite-result',
  'applyAgentWrite',
  validateAgentResource,
  true,
)
const applyModelWriteResultCodec = applyWriteResultCodec(
  'dsh-agent-atelier#applyModelWrite-result',
  'applyModelWrite',
  validateModelResource,
  false,
)
const applyAliasWriteResultCodec = applyWriteResultCodec(
  'dsh-agent-atelier#applyAliasWrite-result',
  'applyAliasWrite',
  validateAliasResource,
  false,
)

const invalidateResultCodec = strictResultCodec('dsh-agent-atelier#invalidate-result', (value) => {
  const result = expectRecord(value, 'invalidate')
  if (result.ok !== true) throw new TypeError('invalidate.ok must be true')
  if (typeof result.scanId !== 'number') throw new TypeError('invalidate.scanId must be a number')
  return value
})

function parsePromptPreviewResult(value: unknown): unknown {
  const result = expectRecord(value, 'promptPreview')
  expectCwd(result, 'promptPreview')
  if (typeof result.scanId !== 'number') throw new TypeError('promptPreview.scanId must be a number')
  if (typeof result.assembledAt !== 'string') throw new TypeError('promptPreview.assembledAt must be a string')
  if (!Array.isArray(result.ledger)) throw new TypeError('promptPreview.ledger must be an array')
  if (!Array.isArray(result.sideEffects) || !Array.isArray(result.notes)) {
    throw new TypeError('promptPreview must carry sideEffects and notes arrays')
  }
  expectRecord(result.segments, 'promptPreview.segments')
  return value
}

const promptPreviewResultCodec = strictResultCodec('dsh-agent-atelier#prompt-preview-result', parsePromptPreviewResult)
const agentPromptPreviewResultCodec = strictResultCodec('dsh-agent-atelier#agentPromptPreview-result', parsePromptPreviewResult)

/** Run one shared pure validator; its field-path error becomes a strict-codec `TypeError`. */
function sharedValidated<T>(validate: () => T): T {
  try {
    return validate()
  } catch (error) {
    if (error instanceof ResultValidationError) throw new TypeError(error.message)
    throw error
  }
}

const listAgentsResultCodec = strictResultCodec('dsh-agent-atelier#list-agents-result', (value) => (
  sharedValidated(() => validateAgentCollectionPayload(value, 'listAgents'))
))
const listModelsResultCodec = strictResultCodec('dsh-agent-atelier#list-models-result', (value) => (
  sharedValidated(() => validateModelCollectionPayload(value, 'listModels'))
))
const listAliasesResultCodec = strictResultCodec('dsh-agent-atelier#list-aliases-result', (value) => (
  sharedValidated(() => validateAliasCollectionPayload(value, 'listAliases'))
))

const agentDetailResultCodec = strictResultCodec('dsh-agent-atelier#agent-detail-result', (value) => (
  sharedValidated(() => validateAgentDetailPayload(value, 'agentDetail'))
))
const modelDetailResultCodec = strictResultCodec('dsh-agent-atelier#model-detail-result', (value) => {
  expectReadResult(value, 'modelDetail')
  const read = value as Record<string, unknown>
  sharedValidated(() => validateModelDetailPayload(read.value, 'modelDetail.value'))
  return value
})

const chunkResultCodec = strictResultCodec('dsh-agent-atelier#chunk-result', (value) => (
  sharedValidated(() => validateChunkPayload(value, 'chunk'))
))

function chunkListResultCodec(key: EndpointResultCodecKey): TypertCodec {
  return strictResultCodec(`dsh-agent-atelier#${key}-result`, (value) => (
    sharedValidated(() => validateChunkPayloadList(value, key))
  ))
}

const agentChunksResultCodec = chunkListResultCodec('agentChunks')
const modelChunksResultCodec = chunkListResultCodec('modelChunks')

const findingsResultCodec = strictResultCodec('dsh-agent-atelier#findings-result', (value) => {
  const result = expectRecord(value, 'findings')
  expectCwd(result, 'findings')
  expectRecord(result.scope, 'findings.scope')
  for (const field of ['agentDiagnostics', 'aliasDiagnostics', 'findings']) {
    if (!Array.isArray(result[field])) throw new TypeError(`findings.${field} must be an array`)
  }
  return value
})

const assembliesResultCodec = strictResultCodec('dsh-agent-atelier#assemblies-result', (value) => {
  const result = expectRecord(value, 'assemblies')
  expectCwd(result, 'assemblies')
  expectRecord(result.scope, 'assemblies.scope')
  expectRecord(result.assemblies, 'assemblies.assemblies')
  return value
})

const registryLayersResultCodec = strictResultCodec('dsh-agent-atelier#registry-layers-result', (value) => {
  const result = expectRecord(value, 'registryLayers')
  expectCwd(result, 'registryLayers')
  expectRecord(result.scope, 'registryLayers.scope')
  if (!Array.isArray(result.registryLayers)) throw new TypeError('registryLayers.registryLayers must be an array')
  return value
})

const GROUP_SELECTION_OPERATIONS: ReadonlySet<string> = new Set(['selectAll', 'clear', 'invert', 'unlink', 'deleteGroupState'])

/** Strict request codec for one single-group selection operation (#265). */
function readGroupSelectionRequestValue(value: unknown): GroupSelectionRequest {
  const request = expectRecord(value, 'request')
  for (const key of Object.keys(request)) {
    if (!['cwd', 'group', 'layer', 'operation', 'entry', 'base', 'mode'].includes(key)) {
      throw new TypeError(`request has unexpected field "${key}" (single-group scope only)`)
    }
  }
  if (typeof request['group'] !== 'string') throw new TypeError('request.group must be a string')
  if (typeof request['layer'] !== 'string') throw new TypeError('request.layer must be a string')
  const rawOperation = request['operation']
  let operation: GroupSelectionRequest['operation']
  if (typeof rawOperation === 'string') {
    if (!GROUP_SELECTION_OPERATIONS.has(rawOperation)) throw new TypeError('request.operation is not a known group selection operation')
    operation = rawOperation as GroupSelectionRequest['operation']
  } else {
    const operationRecord = expectRecord(rawOperation, 'request.operation')
    for (const key of Object.keys(operationRecord)) {
      if (key !== 'kind' && key !== 'entry') throw new TypeError(`request.operation has unexpected field "${key}"`)
    }
    const kind = operationRecord['kind']
    if (typeof kind !== 'string' || !GROUP_SELECTION_OPERATIONS.has(kind)) {
      throw new TypeError('request.operation.kind is not a known group selection operation')
    }
    const innerEntry = operationRecord['entry']
    if (innerEntry !== undefined && typeof innerEntry !== 'string') {
      throw new TypeError('request.operation.entry must be a string')
    }
    operation = {
      kind: kind as GroupSelectionOperationKind,
      ...(innerEntry === undefined ? {} : { entry: innerEntry as string }),
    }
  }
  if (request['cwd'] !== undefined && request['cwd'] !== null && typeof request['cwd'] !== 'string') {
    throw new TypeError('request.cwd must be a string or null')
  }
  if (request['entry'] !== undefined && typeof request['entry'] !== 'string') {
    throw new TypeError('request.entry must be a string')
  }
  const operationKind: GroupSelectionOperationKind = typeof operation === 'string' ? operation : operation.kind
  const innerEntry = typeof operation === 'string' ? undefined : operation.entry
  const topEntry = request['entry']
  if (operationKind !== 'unlink' && (innerEntry !== undefined || topEntry !== undefined)) {
    throw new TypeError('request.entry is only valid for the unlink operation')
  }
  if (innerEntry !== undefined && topEntry !== undefined && innerEntry !== topEntry) {
    throw new TypeError('request.entry and request.operation.entry disagree')
  }
  if (request['base'] !== undefined && typeof request['base'] !== 'string') {
    throw new TypeError('request.base must be a string')
  }
  if (request['mode'] !== undefined && request['mode'] !== 'stream') {
    throw new TypeError('request.mode must be "stream"')
  }
  return {
    group: request['group'],
    layer: request['layer'],
    operation,
    ...(request['cwd'] === undefined ? {} : { cwd: request['cwd'] as string | null }),
    ...(topEntry === undefined ? {} : { entry: topEntry as string }),
    ...(request['base'] === undefined ? {} : { base: request['base'] as string }),
    ...(request['mode'] === undefined ? {} : { mode: request['mode'] as 'stream' }),
  }
}

const groupSelectionRequestCodec = strictCodec('dsh-agent-atelier#group-selection-request', (value) => {
  try {
    return readGroupSelectionRequestValue(value)
  } catch (error) {
    throw new TypeError(error instanceof Error ? error.message : 'invalid group selection request')
  }
})

/** Strict request codec for one group-availability write (#266). */
function readGroupAvailabilityRequestValue(value: unknown): GroupAvailabilityRequest {
  const request = expectRecord(value, 'request')
  for (const key of Object.keys(request)) {
    if (!['cwd', 'group', 'action'].includes(key)) {
      throw new TypeError(`request has unexpected field "${key}"`)
    }
  }
  const group = request['group']
  if (typeof group !== 'string') throw new TypeError('request.group must be a string')
  const action = request['action']
  if (action !== 'open' && action !== 'close') throw new TypeError('request.action must be "open" or "close"')
  const cwd = request['cwd']
  if (cwd !== undefined && cwd !== null && typeof cwd !== 'string') {
    throw new TypeError('request.cwd must be a string or null')
  }
  return { group, action, ...(cwd === undefined ? {} : { cwd: cwd as string | null }) }
}

const groupAvailabilityRequestCodec = strictCodec('dsh-agent-atelier#group-availability-request', (value) => {
  try {
    return readGroupAvailabilityRequestValue(value)
  } catch (error) {
    throw new TypeError(error instanceof Error ? error.message : 'invalid group availability request')
  }
})

const applyGroupAvailabilityResultCodec = strictResultCodec('dsh-agent-atelier#applyGroupAvailability-result', (value) => {
  const result = expectRecord(value, 'applyGroupAvailability')
  expectCwd(result, 'applyGroupAvailability')
  const report = expectRecord(result['report'], 'applyGroupAvailability.report')
  if (typeof report['group'] !== 'string') throw new TypeError('applyGroupAvailability.report.group must be a string')
  if (report['action'] !== 'open' && report['action'] !== 'close') {
    throw new TypeError('applyGroupAvailability.report.action must be "open" or "close"')
  }
  if (!Array.isArray(report['results'])) throw new TypeError('applyGroupAvailability.report.results must be an array')
  if (!Array.isArray(report['digests']) || report['digests'].length !== 0) {
    throw new TypeError('applyGroupAvailability.report.digests must be an empty array')
  }
  const skipped = report['skipped']
  if (!Array.isArray(skipped)) throw new TypeError('applyGroupAvailability.report.skipped must be an array')
  for (const [index, raw] of skipped.entries()) {
    const entry = expectRecord(raw, `applyGroupAvailability.report.skipped[${index}]`)
    if (typeof entry['name'] !== 'string') throw new TypeError(`applyGroupAvailability.report.skipped[${index}].name must be a string`)
    if (entry['reason'] !== 'built-in' && entry['reason'] !== 'missing-path') {
      throw new TypeError(`applyGroupAvailability.report.skipped[${index}].reason must be built-in or missing-path`)
    }
  }
  if (report['unchanged'] !== undefined && report['unchanged'] !== true) {
    throw new TypeError('applyGroupAvailability.report.unchanged must be true when present')
  }
  return value
})

const planGroupSelectionResultCodec = strictResultCodec('dsh-agent-atelier#plan-group-selection-result', (value) => {
  const result = expectRecord(value, 'planGroupSelection')
  expectCwd(result, 'planGroupSelection')
  const plan = expectRecord(result['plan'], 'planGroupSelection.plan') as Partial<GroupSelectionPlan>
  if (typeof plan.base !== 'string' || plan.base.length === 0) throw new TypeError('planGroupSelection.plan.base must be a nonempty string')
  if (!Array.isArray(plan.rejections)) throw new TypeError('planGroupSelection.plan.rejections must be an array')
  if (!Array.isArray(plan.effectiveMembers) || plan.effectiveMembers.some((member) => typeof member !== 'string')) {
    throw new TypeError('planGroupSelection.plan.effectiveMembers must be a string array')
  }
  if (typeof plan.unchanged !== 'boolean') throw new TypeError('planGroupSelection.plan.unchanged must be a boolean')
  if (typeof plan.group !== 'string' || typeof plan.layer !== 'string' || typeof plan.operation !== 'string') {
    throw new TypeError('planGroupSelection.plan must carry group/layer/operation')
  }
  if (!GROUP_SELECTION_OPERATIONS.has(plan.operation)) {
    throw new TypeError('planGroupSelection.plan.operation is not a known group selection operation')
  }
  if (plan.managerId !== undefined && typeof plan.managerId !== 'string') {
    throw new TypeError('planGroupSelection.plan.managerId must be a string')
  }
  if (plan.entry !== undefined && typeof plan.entry !== 'string') {
    throw new TypeError('planGroupSelection.plan.entry must be a string')
  }
  if (plan.selection !== undefined) {
    const selection = expectRecord(plan.selection, 'planGroupSelection.plan.selection')
    if (typeof selection['mode'] !== 'string' || !Array.isArray(selection['active'])) {
      throw new TypeError('planGroupSelection.plan.selection must carry mode and active')
    }
  }
  return value
})

/** Validate one group-selection stream frame; shared by the result codec and the host stream producer (#213). */
function readGroupSelectionFrameValue(value: unknown): GroupSelectionStreamFrame {
  const frame = expectRecord(value, 'applyGroupSelection')
  const kind = frame['kind']
  if (kind !== 'accepted' && kind !== 'committed' && kind !== 'state') {
    throw new TypeError('applyGroupSelection frame.kind must be accepted, committed or state')
  }
  expectCwd(frame, 'applyGroupSelection')
  if (typeof frame['group'] !== 'string' || typeof frame['layer'] !== 'string' || typeof frame['operation'] !== 'string') {
    throw new TypeError('applyGroupSelection frame must carry group/layer/operation')
  }
  if (!GROUP_SELECTION_OPERATIONS.has(frame['operation'])) {
    throw new TypeError('applyGroupSelection frame.operation is not a known group selection operation')
  }
  if (kind === 'state') {
    const result = expectRecord(frame['result'], 'applyGroupSelection.state.result')
    const resultKind = result['kind']
    if (resultKind !== 'stale-plan' && resultKind !== 'plan-rejected' && resultKind !== 'report' && resultKind !== 'error') {
      throw new TypeError('applyGroupSelection state.result.kind is invalid')
    }
    if (resultKind === 'plan-rejected' && !Array.isArray(result['rejections'])) {
      throw new TypeError('applyGroupSelection state.result.rejections must be an array')
    }
    if (resultKind === 'report') readGroupSelectionReportValue(result['report'], 'applyGroupSelection.state.result.report')
    if (resultKind === 'error' && (typeof result['code'] !== 'string' || typeof result['message'] !== 'string')) {
      throw new TypeError('applyGroupSelection state.result error must carry code and message')
    }
  }
  if (kind === 'committed') readGroupSelectionReportValue(frame['report'], 'applyGroupSelection.committed.report')
  return value as unknown as GroupSelectionStreamFrame
}

const applyGroupSelectionResultCodec = strictResultCodec(
  'dsh-agent-atelier#apply-group-selection-result',
  readGroupSelectionFrameValue,
)

function readGroupSelectionReportValue(value: unknown, subject: string): void {
  const report = expectRecord(value, subject)
  if (typeof report['group'] !== 'string' || typeof report['layer'] !== 'string' || typeof report['operation'] !== 'string') {
    throw new TypeError(`${subject} must carry group/layer/operation`)
  }
  if (typeof report['outcome'] !== 'string' || typeof report['changed'] !== 'boolean' || typeof report['writeState'] !== 'string') {
    throw new TypeError(`${subject} must carry outcome/changed/writeState`)
  }
  if (!Array.isArray(report['results']) || !Array.isArray(report['digests']) || !Array.isArray(report['diagnostics'])) {
    throw new TypeError(`${subject} must carry results/digests/diagnostics arrays`)
  }
}

const parameterCodecs: Readonly<Record<EndpointParameterKind, TypertCodec>> = {
  cwd: cwdCodec,
  agentName: agentNameCodec,
  alias: aliasNameCodec,
  modelName: modelNameCodec,
  providerId: providerIdCodec,
  origin: originCodec,
  slot: slotCodec,
  edits: editsCodec,
  registryEdits: registryEditsCodec,
  base: baseCodec,
  edit: registryEditCodec,
  space: spaceCodec,
  kind: kindCodec,
  text: textCodec,
  onlyIssues: onlyIssuesCodec,
  sort: sortCodec,
  direction: directionCodec,
  groupSelectionRequest: groupSelectionRequestCodec,
  groupAvailabilityRequest: groupAvailabilityRequestCodec,
}

const resultCodecs: Readonly<Record<EndpointResultCodecKey, TypertCodec>> = {
  snapshot: snapshotResultCodec,
  registryView: registryViewResultCodec,
  compose: composeResultCodec,
  chain: chainResultCodec,
  agentChainReport: agentChainReportResultCodec,
  plan: planResultCodec,
  commit: commitResultCodec,
  applyRegistryEdit: registryResultCodec,
  invalidate: invalidateResultCodec,
  promptPreview: promptPreviewResultCodec,
  agentPromptPreview: agentPromptPreviewResultCodec,
  promptLineage: promptLineageResultCodec,
  listAgents: listAgentsResultCodec,
  listModels: listModelsResultCodec,
  listAliases: listAliasesResultCodec,
  agentDetail: agentDetailResultCodec,
  modelDetail: modelDetailResultCodec,
  agentChunk: chunkResultCodec,
  modelChunk: chunkResultCodec,
  agentChunks: agentChunksResultCodec,
  modelChunks: modelChunksResultCodec,
  findings: findingsResultCodec,
  assemblies: assembliesResultCodec,
  registryLayers: registryLayersResultCodec,
  planAgentWrite: planAgentWriteResultCodec,
  applyAgentWrite: applyAgentWriteResultCodec,
  planGroupSelection: planGroupSelectionResultCodec,
  applyGroupSelection: applyGroupSelectionResultCodec,
  applyGroupAvailability: applyGroupAvailabilityResultCodec,
  planModelWrite: planModelWriteResultCodec,
  applyModelWrite: applyModelWriteResultCodec,
  planAliasWrite: planAliasWriteResultCodec,
  applyAliasWrite: applyAliasWriteResultCodec,
}

/** One host-bound endpoint: its service binding, strict descriptors and Typert contribution. */
export interface HostEndpoint {
  readonly packageName: string
  readonly namespace: string
  readonly serviceKey: string
  readonly service: HostEndpointService
  readonly contribution: HostEndpointContribution
}

/** Structural `typertRemote` binding the Gateway validates on a direct Service. */
export interface TypertRemoteBinding {
  readonly service: object
  readonly serviceKey: string
  readonly namespace: string
}

/** Host stream result that is both awaitable (unary terminal) and an AsyncIterable of RPC frames. */
export interface HostGroupSelectionApplyStream extends PromiseLike<GroupSelectionApplyPayload>, AsyncIterable<GroupSelectionStreamFrame> {
  catch<Result = never>(
    onRejected?: ((reason: unknown) => Result | PromiseLike<Result>) | null,
  ): Promise<GroupSelectionApplyPayload | Result>
  finally(onFinally?: (() => void) | null): Promise<GroupSelectionApplyPayload>
}

/** The direct Service object the Gateway calls by positional arguments. */
export interface HostEndpointService {
  readonly typertRemote: TypertRemoteBinding
  snapshot(...args: Parameters<AgentAtelierRpcNamespace['snapshot']>): ReturnType<ControlHandler['state']>
  registryView(...args: Parameters<AgentAtelierRpcNamespace['registryView']>): ReturnType<ControlHandler['registryView']>
  compose(...args: Parameters<AgentAtelierRpcNamespace['compose']>): ReturnType<ControlHandler['compose']>
  chain(...args: Parameters<AgentAtelierRpcNamespace['chain']>): ReturnType<ControlHandler['chain']>
  agentChainReport(...args: Parameters<AgentAtelierRpcNamespace['agentChainReport']>): ReturnType<ControlHandler['agentChainReport']>
  plan(...args: Parameters<AgentAtelierRpcNamespace['plan']>): ReturnType<ControlHandler['plan']>
  commit(...args: Parameters<AgentAtelierRpcNamespace['commit']>): Promise<{ readonly cwd: string | null; readonly report: WriteReport }>
  applyRegistryEdit(...args: Parameters<AgentAtelierRpcNamespace['applyRegistryEdit']>): Promise<{ readonly cwd: string | null; readonly report: WriteReport }>
  invalidate(...args: Parameters<AgentAtelierRpcNamespace['invalidate']>): ReturnType<ControlHandler['invalidate']>
  promptPreview(...args: Parameters<AgentAtelierRpcNamespace['promptPreview']>): ReturnType<ControlHandler['promptPreview']>
  agentPromptPreview(...args: Parameters<AgentAtelierRpcNamespace['agentPromptPreview']>): ReturnType<ControlHandler['agentPromptPreview']>
  promptLineage(...args: Parameters<AgentAtelierRpcNamespace['promptLineage']>): ReturnType<ControlHandler['promptLineage']>
  listAgents(...args: Parameters<AgentAtelierRpcNamespace['listAgents']>): ReturnType<ControlHandler['listAgents']>
  listModels(...args: Parameters<AgentAtelierRpcNamespace['listModels']>): ReturnType<ControlHandler['listModels']>
  listAliases(...args: Parameters<AgentAtelierRpcNamespace['listAliases']>): ReturnType<ControlHandler['listAliases']>
  agentDetail(...args: Parameters<AgentAtelierRpcNamespace['agentDetail']>): ReturnType<ControlHandler['agentDetail']>
  modelDetail(...args: Parameters<AgentAtelierRpcNamespace['modelDetail']>): ReturnType<ControlHandler['modelDetail']>
  agentChunk(...args: Parameters<AgentAtelierRpcNamespace['agentChunk']>): ReturnType<ControlHandler['agentChunk']>
  modelChunk(...args: Parameters<AgentAtelierRpcNamespace['modelChunk']>): ReturnType<ControlHandler['modelChunk']>
  agentChunks(...args: Parameters<AgentAtelierRpcNamespace['agentChunks']>): ReturnType<ControlHandler['agentChunks']>
  modelChunks(...args: Parameters<AgentAtelierRpcNamespace['modelChunks']>): ReturnType<ControlHandler['modelChunks']>
  findings(...args: Parameters<AgentAtelierRpcNamespace['findings']>): ReturnType<ControlHandler['findings']>
  assemblies(...args: Parameters<AgentAtelierRpcNamespace['assemblies']>): ReturnType<ControlHandler['assemblies']>
  registryLayers(...args: Parameters<AgentAtelierRpcNamespace['registryLayers']>): ReturnType<ControlHandler['registryLayers']>
  planAgentWrite(...args: Parameters<AgentAtelierRpcNamespace['planAgentWrite']>): ReturnType<ControlHandler['planAgentWrite']>
  applyAgentWrite(...args: Parameters<AgentAtelierRpcNamespace['applyAgentWrite']>): Promise<{ readonly cwd: string | null; readonly report: WriteReport; readonly resource: AgentResource }>
  planGroupSelection(...args: Parameters<AgentAtelierRpcNamespace['planGroupSelection']>): Promise<EndpointGroupSelectionPlanPayload>
  applyGroupSelection(...args: Parameters<AgentAtelierRpcNamespace['applyGroupSelection']>): HostGroupSelectionApplyStream
  applyGroupAvailability(...args: Parameters<AgentAtelierRpcNamespace['applyGroupAvailability']>): Promise<GroupAvailabilityApplyPayload>
  planModelWrite(...args: Parameters<AgentAtelierRpcNamespace['planModelWrite']>): ReturnType<ControlHandler['planModelWrite']>
  applyModelWrite(...args: Parameters<AgentAtelierRpcNamespace['applyModelWrite']>): Promise<{ readonly cwd: string | null; readonly report: WriteReport; readonly resource?: ModelResource }>
  planAliasWrite(...args: Parameters<AgentAtelierRpcNamespace['planAliasWrite']>): ReturnType<ControlHandler['planAliasWrite']>
  applyAliasWrite(...args: Parameters<AgentAtelierRpcNamespace['applyAliasWrite']>): Promise<{ readonly cwd: string | null; readonly report: WriteReport; readonly resource?: AliasDefinition }>
}

/** Structural mirror of the host `typert` service contribution contract. */
export interface HostEndpointContribution {
  readonly package: string
  readonly face: 'host'
  readonly schemas: readonly never[]
  readonly model: {
    readonly services: readonly never[]
    readonly events: readonly never[]
    readonly objects: readonly never[]
  }
  readonly invocations: readonly InvocationDescriptor[]
}

/** Options overriding the endpoint identity (defaults are the published package identity). */
export interface HostEndpointOptions {
  readonly packageName?: string | undefined
  readonly namespace?: string | undefined
  readonly serviceKey?: string | undefined
}

/** Translate a hard control-domain failure into the Remote failure vocabulary. */
function translateError(error: unknown, cwd: string | null): unknown {
  if (remoteErrorOf(error) !== undefined) return error
  if (isAbortError(error)) return error
  if (error instanceof InvalidWriteRequestError) {
    return new RemoteError('agent-atelier/invalid-request', error.message, { cwd })
  }
  if (error instanceof EndpointUnavailableError) {
    return new RemoteError('agent-atelier/unavailable', error.message, { cwd })
  }
  if (error instanceof UnknownAgentError) {
    return new RemoteError('agent-atelier/not-found', error.message, { cwd })
  }
  if (error instanceof ResourceNotFoundError) {
    return new RemoteError('agent-atelier/not-found', error.message, { cwd })
  }
  return new RemoteError('agent-atelier/internal', errorMessage(error), { cwd })
}

async function capture<T>(cwd: string | null, action: () => Promise<T>): Promise<T> {
  try {
    return await action()
  } catch (error) {
    throw translateError(error, cwd)
  }
}

function assertWriteReport(cwd: string | null, report: WriteReport): void {
  const fold = foldWriteReport(report)
  if (fold.status === 200) return
  const message = fold.message ?? 'write failed'
  if (fold.status === 404) throw new RemoteError('agent-atelier/not-found', message, { cwd, report })
  if (fold.status === 409) {
    if (fold.code === 'conflict') throw new RemoteError('agent-atelier/conflict', message, { cwd, report })
    throw new RemoteError('agent-atelier/read-only', message, { cwd, report })
  }
  throw new RemoteError('agent-atelier/internal', message, { cwd, report })
}

/** Translate a group-selection report failure with the shared status priority (#265). */
function assertGroupSelectionReport(cwd: string | null, report: GroupSelectionWriteReport): void {
  const fold = foldGroupSelectionReport(report)
  if (fold.status === 200) return
  const message = fold.message ?? 'group selection write failed'
  if (fold.status === 404) throw new RemoteError('agent-atelier/not-found', message, { cwd, report })
  if (fold.status === 409) {
    if (fold.code === 'conflict') throw new RemoteError('agent-atelier/conflict', message, { cwd, report })
    throw new RemoteError('agent-atelier/read-only', message, { cwd, report })
  }
  throw new RemoteError('agent-atelier/internal', message, { cwd, report })
}

/** Enforce the per-request DELETE vs non-DELETE resource presence rule at the RPC service boundary. */
function isDeleteWriteEdits(kind: 'model' | 'alias', edits: readonly RegistryEdit[]): boolean {
  return kind === 'model'
    ? edits.some((edit) => edit.kind === 'deleteModel')
    : edits.some((edit) => edit.kind === 'deleteAlias')
}

/** Map one resource write endpoint answer onto the RPC result / RemoteError vocabulary. */
function resourceWriteRpcResult<Resource>(
  outcome: Awaited<ReturnType<ControlHandler['applyAgentWrite']>>,
  expectation: 'required',
): { readonly cwd: string | null; readonly report: WriteReport; readonly resource: Resource }
function resourceWriteRpcResult<Resource>(
  outcome: Awaited<ReturnType<ControlHandler['applyAgentWrite']>>,
  expectation: 'forbidden',
): { readonly cwd: string | null; readonly report: WriteReport }
function resourceWriteRpcResult<Resource>(
  outcome: Awaited<ReturnType<ControlHandler['applyAgentWrite']>>,
  expectation: 'required' | 'forbidden',
): { readonly cwd: string | null; readonly report: WriteReport; readonly resource?: Resource } {
  if (outcome.kind === 'stale-plan') {
    throw new RemoteError('agent-atelier/stale-plan', STALE_PLAN_MESSAGE, { cwd: outcome.cwd })
  }
  if (outcome.kind === 'plan-rejected') {
    const message = outcome.rejections[0]?.message ?? 'edit rejected'
    throw new RemoteError('agent-atelier/edit-rejected', message, { cwd: outcome.cwd, rejections: outcome.rejections })
  }
  assertWriteReport(outcome.cwd, outcome.report)
  if (expectation === 'forbidden') {
    if (outcome.resource !== undefined) {
      throw new RemoteError('agent-atelier/internal', 'DELETE resource write must not carry a resource representation', { cwd: outcome.cwd })
    }
    return { cwd: outcome.cwd, report: outcome.report }
  }
  if (outcome.resource === undefined) {
    throw new RemoteError('agent-atelier/internal', 'resource write is missing its resource representation', { cwd: outcome.cwd })
  }
  return { cwd: outcome.cwd, report: outcome.report, resource: outcome.resource as Resource }
}

/** Build the service binding, strict descriptors and contribution over one handler. */
export function createHostEndpoint(handler: ControlHandler, options: HostEndpointOptions = {}): HostEndpoint {
  const packageName = options.packageName ?? ENDPOINT_PACKAGE
  const namespace = options.namespace ?? ENDPOINT_NAMESPACE
  const serviceKey = options.serviceKey ?? AGENT_ENDPOINT_SERVICE
  const identity = { packageName, namespace, service: serviceKey }

  const invocations: InvocationDescriptor[] = ENDPOINT_OPERATION_METHODS.map((method) => {
    const operation = ENDPOINT_OPERATIONS[method]
    const parameters = operation.parameters as readonly EndpointOperationParameter[]
    return buildInvocationDescriptor({
      ...identity,
      method,
      parameters: parameters.map((parameter) => ({
        name: parameter.name,
        codec: parameterCodecs[parameter.paramKind],
        ...(parameter.acceptsUndefined === true ? { acceptsUndefined: true as const } : {}),
      })),
      cancellation: operation.cancellation,
      result: resultCodecs[operation.resultCodecKey],
      ...('mode' in operation && operation.mode === 'stream' ? { mode: 'stream' as const } : {}),
    })
  })

  function groupSelectionStream(
    request: GroupSelectionRequest,
    cwd: string | null | undefined,
    signal: AbortSignal | undefined,
  ): HostGroupSelectionApplyStream {
    const frames = async function* (): AsyncIterable<GroupSelectionStreamFrame> {
      try {
        for await (const frame of handler.streamGroupSelection(request, cwd, { signal })) {
          yield readGroupSelectionFrameValue(frame)
        }
      } catch (error) {
        throw translateError(error, cwd ?? null)
      }
    }
    let terminalPromise: Promise<GroupSelectionApplyPayload> | undefined
    const terminal = (): Promise<GroupSelectionApplyPayload> => {
      if (terminalPromise !== undefined) return terminalPromise
      terminalPromise = (async (): Promise<GroupSelectionApplyPayload> => {
        for await (const frame of frames()) {
          if (frame.kind !== 'state') continue
          const frameCwd = frame.cwd ?? cwd ?? null
          const result = frame.result
          if (result.kind === 'stale-plan') {
            throw new RemoteError('agent-atelier/stale-plan', 'group selection plan base is stale', { cwd: frameCwd })
          }
          if (result.kind === 'plan-rejected') {
            throw new RemoteError(
              'agent-atelier/edit-rejected',
              result.rejections[0]?.message ?? 'group selection rejected',
              { cwd: frameCwd, rejections: result.rejections },
            )
          }
          if (result.kind === 'error') {
            throw new RemoteError('agent-atelier/internal', result.message, { cwd: frameCwd })
          }
          assertGroupSelectionReport(frameCwd, result.report)
          return { cwd: frameCwd, report: result.report }
        }
        throw new RemoteError('agent-atelier/internal', 'group selection apply ended without terminal state', { cwd: cwd ?? null })
      })()
      return terminalPromise
    }
    return {
      then: (onFulfilled, onRejected) => terminal().then(onFulfilled, onRejected),
      catch: (onRejected) => terminal().catch(onRejected),
      finally: (onFinally) => terminal().finally(onFinally),
      [Symbol.asyncIterator]: () => frames()[Symbol.asyncIterator](),
    }
  }

  const methods = {
    async snapshot(cwd?: string | null, signal?: AbortSignal): ReturnType<ControlHandler['state']> {
      return await capture(cwd ?? null, () => handler.state(cwd, { signal }))
    },

    async registryView(
      space: RegistryViewQuery['space'],
      kind: RegistryViewQuery['kind'],
      text?: string,
      onlyIssues?: boolean,
      sort?: RegistryViewQuery['sort'],
      direction?: RegistryViewQuery['direction'],
      cwd?: string | null,
      signal?: AbortSignal,
    ): ReturnType<ControlHandler['registryView']> {
      const query: RegistryViewQuery = {
        space,
        kind,
        ...(text === undefined ? {} : { text }),
        ...(onlyIssues === undefined ? {} : { onlyIssues }),
        ...(sort === undefined ? {} : { sort }),
        ...(direction === undefined ? {} : { direction }),
      }
      return await capture(cwd ?? null, () => handler.registryView(query, cwd, { signal }))
    },

    async compose(agentName: string, cwd?: string | null, signal?: AbortSignal): ReturnType<ControlHandler['compose']> {
      return await capture(cwd ?? null, () => handler.compose(agentName, cwd, { signal }))
    },

    async chain(agentName: string, cwd?: string | null, signal?: AbortSignal): ReturnType<ControlHandler['chain']> {
      return await capture(cwd ?? null, () => handler.chain(agentName, cwd, { signal }))
    },

    async agentChainReport(
      providerId: string,
      origin: string,
      agentName: string,
      cwd?: string | null,
      signal?: AbortSignal,
    ): ReturnType<ControlHandler['agentChainReport']> {
      return await capture(cwd ?? null, () => handler.agentChainReport(providerId, origin, agentName, cwd, { signal }))
    },

    async plan(edits: readonly DocumentEdit[], cwd?: string | null, signal?: AbortSignal): ReturnType<ControlHandler['plan']> {
      return await capture(cwd ?? null, () => handler.plan(edits, cwd, { signal }))
    },

    async commit(edits: readonly DocumentEdit[], cwd?: string | null, signal?: AbortSignal): Promise<{ readonly cwd: string | null; readonly report: WriteReport }> {
      return await capture(cwd ?? null, async () => {
        const outcome = await handler.commit(edits, cwd, { signal })
        if (outcome.kind === 'plan-rejected') {
          const message = outcome.rejections[0]?.message ?? 'edit rejected'
          throw new RemoteError('agent-atelier/edit-rejected', message, { cwd: outcome.cwd, rejections: outcome.rejections })
        }
        assertWriteReport(outcome.cwd, outcome.report)
        return { cwd: outcome.cwd, report: outcome.report }
      })
    },

    async applyRegistryEdit(edit: RegistryEdit, cwd?: string | null, signal?: AbortSignal): Promise<{ readonly cwd: string | null; readonly report: WriteReport }> {
      return await capture(cwd ?? null, async () => {
        const result = await handler.registry(edit, cwd, { signal })
        assertWriteReport(result.cwd, result.report)
        return result
      })
    },

    async invalidate(cwd?: string | null, signal?: AbortSignal): Promise<{ readonly ok: true; readonly scanId: number }> {
      return await capture(cwd ?? null, () => handler.invalidate(cwd, { signal }))
    },

    async promptPreview(agentName: string, cwd?: string | null, signal?: AbortSignal): ReturnType<ControlHandler['promptPreview']> {
      return await capture(cwd ?? null, () => handler.promptPreview(agentName, cwd, { signal }))
    },

    async agentPromptPreview(
      providerId: string,
      origin: string,
      agentName: string,
      cwd?: string | null,
      signal?: AbortSignal,
    ): ReturnType<ControlHandler['agentPromptPreview']> {
      return await capture(cwd ?? null, () => handler.agentPromptPreview(providerId, origin, agentName, cwd, { signal }))
    },

    async promptLineage(cwd?: string | null, signal?: AbortSignal): ReturnType<ControlHandler['promptLineage']> {
      return await capture(cwd ?? null, () => handler.promptLineage(cwd, { signal }))
    },

    async listAgents(cwd?: string | null, signal?: AbortSignal): ReturnType<ControlHandler['listAgents']> {
      return await capture(cwd ?? null, () => handler.listAgents(cwd, { signal }))
    },

    async listModels(cwd?: string | null, signal?: AbortSignal): ReturnType<ControlHandler['listModels']> {
      return await capture(cwd ?? null, () => handler.listModels(cwd, { signal }))
    },

    async listAliases(cwd?: string | null, signal?: AbortSignal): ReturnType<ControlHandler['listAliases']> {
      return await capture(cwd ?? null, () => handler.listAliases(cwd, { signal }))
    },

    async agentDetail(
      providerId: string,
      origin: string,
      agentName: string,
      cwd?: string | null,
      signal?: AbortSignal,
    ): ReturnType<ControlHandler['agentDetail']> {
      return await capture(cwd ?? null, () => handler.agentDetail(providerId, origin, agentName, cwd, { signal }))
    },

    async modelDetail(modelName: string, cwd?: string | null, signal?: AbortSignal): ReturnType<ControlHandler['modelDetail']> {
      return await capture(cwd ?? null, () => handler.modelDetail(modelName, cwd, { signal }))
    },

    async agentChunk(
      providerId: string,
      origin: string,
      agentName: string,
      slot: number,
      cwd?: string | null,
      signal?: AbortSignal,
    ): ReturnType<ControlHandler['agentChunk']> {
      return await capture(cwd ?? null, () => handler.agentChunk(providerId, origin, agentName, slot, cwd, { signal }))
    },

    async modelChunk(modelName: string, slot: number, cwd?: string | null, signal?: AbortSignal): ReturnType<ControlHandler['modelChunk']> {
      return await capture(cwd ?? null, () => handler.modelChunk(modelName, slot, cwd, { signal }))
    },

    async agentChunks(
      providerId: string,
      origin: string,
      agentName: string,
      cwd?: string | null,
      signal?: AbortSignal,
    ): ReturnType<ControlHandler['agentChunks']> {
      return await capture(cwd ?? null, () => handler.agentChunks(providerId, origin, agentName, cwd, { signal }))
    },

    async modelChunks(modelName: string, cwd?: string | null, signal?: AbortSignal): ReturnType<ControlHandler['modelChunks']> {
      return await capture(cwd ?? null, () => handler.modelChunks(modelName, cwd, { signal }))
    },

    async findings(cwd?: string | null, signal?: AbortSignal): ReturnType<ControlHandler['findings']> {
      return await capture(cwd ?? null, () => handler.findings(cwd, { signal }))
    },

    async assemblies(cwd?: string | null, signal?: AbortSignal): ReturnType<ControlHandler['assemblies']> {
      return await capture(cwd ?? null, () => handler.assemblies(cwd, { signal }))
    },

    async registryLayers(cwd?: string | null, signal?: AbortSignal): ReturnType<ControlHandler['registryLayers']> {
      return await capture(cwd ?? null, () => handler.registryLayers(cwd, { signal }))
    },

    async planAgentWrite(
      providerId: string,
      origin: string,
      agentName: string,
      edits: readonly DocumentEdit[],
      cwd?: string | null,
      signal?: AbortSignal,
    ): ReturnType<ControlHandler['planAgentWrite']> {
      return await capture(cwd ?? null, () => handler.planAgentWrite(providerId, origin, agentName, edits, cwd, { signal }))
    },

    async applyAgentWrite(
      providerId: string,
      origin: string,
      agentName: string,
      edits: readonly DocumentEdit[],
      base?: string,
      cwd?: string | null,
      signal?: AbortSignal,
    ): Promise<{ readonly cwd: string | null; readonly report: WriteReport; readonly resource: AgentResource }> {
      return await capture(cwd ?? null, async () => {
        const outcome = await handler.applyAgentWrite(providerId, origin, agentName, edits, base, cwd, { signal })
        return resourceWriteRpcResult<AgentResource>(outcome, 'required')
      })
    },

    async planModelWrite(
      modelName: string,
      edits: readonly RegistryEdit[],
      cwd?: string | null,
      signal?: AbortSignal,
    ): ReturnType<ControlHandler['planModelWrite']> {
      return await capture(cwd ?? null, () => handler.planModelWrite(modelName, edits, cwd, { signal }))
    },

    async applyModelWrite(
      modelName: string,
      edits: readonly RegistryEdit[],
      base?: string,
      cwd?: string | null,
      signal?: AbortSignal,
    ): Promise<{ readonly cwd: string | null; readonly report: WriteReport; readonly resource?: ModelResource }> {
      return await capture(cwd ?? null, async () => {
        const outcome = await handler.applyModelWrite(modelName, edits, base, cwd, { signal })
        if (isDeleteWriteEdits('model', edits)) {
          return resourceWriteRpcResult<ModelResource>(outcome, 'forbidden')
        }
        return resourceWriteRpcResult<ModelResource>(outcome, 'required')
      })
    },

    async planAliasWrite(
      alias: string,
      edits: readonly RegistryEdit[],
      cwd?: string | null,
      signal?: AbortSignal,
    ): ReturnType<ControlHandler['planAliasWrite']> {
      return await capture(cwd ?? null, () => handler.planAliasWrite(alias, edits, cwd, { signal }))
    },

    async applyAliasWrite(
      alias: string,
      edits: readonly RegistryEdit[],
      base?: string,
      cwd?: string | null,
      signal?: AbortSignal,
    ): Promise<{ readonly cwd: string | null; readonly report: WriteReport; readonly resource?: AliasDefinition }> {
      return await capture(cwd ?? null, async () => {
        const outcome = await handler.applyAliasWrite(alias, edits, base, cwd, { signal })
        if (isDeleteWriteEdits('alias', edits)) {
          return resourceWriteRpcResult<AliasDefinition>(outcome, 'forbidden')
        }
        return resourceWriteRpcResult<AliasDefinition>(outcome, 'required')
      })
    },

    async planGroupSelection(
      request: GroupSelectionRequest,
      cwd?: string | null,
      signal?: AbortSignal,
    ): Promise<EndpointGroupSelectionPlanPayload> {
      return await capture(cwd ?? null, () => handler.planGroupSelection(request, cwd, { signal }))
    },

    applyGroupSelection(
      request: GroupSelectionRequest,
      cwd?: string | null,
      signal?: AbortSignal,
    ): HostGroupSelectionApplyStream {
      return groupSelectionStream(request, cwd, signal)
    },

    async applyGroupAvailability(
      request: GroupAvailabilityRequest,
      cwd?: string | null,
      signal?: AbortSignal,
    ): Promise<GroupAvailabilityApplyPayload> {
      return await capture(cwd ?? null, async () => {
        const payload: EndpointGroupAvailabilityApplyPayload = await handler.applyGroupAvailability(request, cwd, { signal })
        const result = payload.result
        if (result.kind === 'plan-rejected') {
          const message = result.rejections[0]?.message ?? 'group availability rejected'
          throw new RemoteError('agent-atelier/edit-rejected', message, { cwd: payload.cwd, rejections: result.rejections })
        }
        assertWriteReport(payload.cwd, result.report)
        return { cwd: payload.cwd, report: result.report }
      })
    },
  } satisfies Omit<HostEndpointService, 'typertRemote'>

  const service = methods as Omit<HostEndpointService, 'typertRemote'> & { typertRemote: TypertRemoteBinding }
  const binding: TypertRemoteBinding = Object.freeze({ service, serviceKey, namespace })
  Object.defineProperty(service, 'typertRemote', { value: binding, enumerable: true, configurable: false, writable: false })

  const contribution: HostEndpointContribution = {
    package: packageName,
    face: 'host',
    schemas: [],
    model: { services: [], events: [], objects: [] },
    invocations,
  }

  return { packageName, namespace, serviceKey, service, contribution }
}

/** Structural slice of the host `typert` service this row registers with. */
export interface HostTypertRegistrar {
  register(contribution: HostEndpointContribution): () => Promise<void>
}

/**
 * Mount the endpoint service on the host row and register its strict
 * contribution when the optional `typert` service is present. A deployment
 * without `typert` still serves the REST face.
 */
export function installHostEndpoint(ctx: Context, handler: ControlHandler, options: HostEndpointOptions = {}): HostEndpoint {
  const endpoint = createHostEndpoint(handler, options)
  ctx.effect(() => ctx.provide(endpoint.serviceKey, endpoint.service))
  const candidate: unknown = ctx.get('typert')
  if (typeof candidate === 'object' && candidate !== null) {
    const typert = candidate as Partial<HostTypertRegistrar>
    const register = typert.register
    if (typeof register !== 'function') {
      throw new Error(
        'agent-atelier: the typert service is mounted without a callable register(); '
        + 'the strict endpoint contribution cannot be published',
      )
    }
    ctx.effect(() => register.call(typert, endpoint.contribution))
  }
  return endpoint
}
