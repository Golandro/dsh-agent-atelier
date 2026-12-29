/**
 * Browser-safe RPC operation metadata for the agent-atelier endpoint (#212).
 *
 * This module is the single source for the thirty-three RPC method names (the
 * twenty legacy operations plus the six #261 resource-write methods, the two
 * #265 group-selection methods, the #266 group-availability method and the two
 * #276 chunk-list reads and the two #304 strict identity reads), each
 * operation's ordered business parameters (name, optionality, parameter kind
 * and typeSymbol), its cancellation flag and its result-codec key. It is pure
 * data: no runtime import/export-from, no host package, no Node module, no
 * projection graph. Host and client codecs stay in their own layers and are
 * looked up from these keys; REST exact / prefix routes are not derived from this table.
 */

/** Business-parameter kinds shared by the host and client codec maps. */
export type EndpointParameterKind =
  | 'cwd'
  | 'agentName'
  | 'alias'
  | 'modelName'
  | 'providerId'
  | 'origin'
  | 'slot'
  | 'edits'
  | 'registryEdits'
  | 'base'
  | 'edit'
  | 'space'
  | 'kind'
  | 'text'
  | 'onlyIssues'
  | 'sort'
  | 'direction'
  | 'groupSelectionRequest'
  | 'groupAvailabilityRequest'

/** One ordered business parameter of an RPC operation. */
export interface EndpointOperationParameter {
  readonly name: string
  readonly acceptsUndefined?: true
  readonly paramKind: EndpointParameterKind
  readonly typeSymbol: string
}

/** Parameter typeSymbols shared by the metadata table and the host strict codecs. */
export const ENDPOINT_PARAMETER_TYPE_SYMBOLS = {
  cwd: 'dsh-agent-atelier#cwd',
  agentName: 'dsh-agent-atelier#agent-name',
  aliasName: 'dsh-agent-atelier#alias-name',
  modelName: 'dsh-agent-atelier#model-name',
  providerId: 'dsh-agent-atelier#provider-id',
  origin: 'dsh-agent-atelier#agent-origin',
  slot: 'dsh-agent-atelier#chunk-slot',
  edits: 'dsh-agent-atelier#document-edits',
  registryEdits: 'dsh-agent-atelier#registry-edits',
  base: 'dsh-agent-atelier#write-base',
  edit: 'dsh-agent-atelier#registry-edit',
  space: 'dsh-agent-atelier#registry-space',
  kind: 'dsh-agent-atelier#registry-kind',
  registryQueryText: 'dsh-agent-atelier#registry-query-text',
  onlyIssues: 'dsh-agent-atelier#only-issues',
  sort: 'dsh-agent-atelier#registry-sort',
  direction: 'dsh-agent-atelier#registry-direction',
  groupSelectionRequest: 'dsh-agent-atelier#group-selection-request',
  groupAvailabilityRequest: 'dsh-agent-atelier#group-availability-request',
} as const

const cwd = {
  name: 'cwd',
  acceptsUndefined: true,
  paramKind: 'cwd',
  typeSymbol: ENDPOINT_PARAMETER_TYPE_SYMBOLS.cwd,
} as const satisfies EndpointOperationParameter
const agentName = {
  name: 'agentName',
  paramKind: 'agentName',
  typeSymbol: ENDPOINT_PARAMETER_TYPE_SYMBOLS.agentName,
} as const satisfies EndpointOperationParameter
const alias = {
  name: 'alias',
  paramKind: 'alias',
  typeSymbol: ENDPOINT_PARAMETER_TYPE_SYMBOLS.aliasName,
} as const satisfies EndpointOperationParameter
const modelName = {
  name: 'modelName',
  paramKind: 'modelName',
  typeSymbol: ENDPOINT_PARAMETER_TYPE_SYMBOLS.modelName,
} as const satisfies EndpointOperationParameter
const providerId = {
  name: 'providerId',
  paramKind: 'providerId',
  typeSymbol: ENDPOINT_PARAMETER_TYPE_SYMBOLS.providerId,
} as const satisfies EndpointOperationParameter
const origin = {
  name: 'origin',
  paramKind: 'origin',
  typeSymbol: ENDPOINT_PARAMETER_TYPE_SYMBOLS.origin,
} as const satisfies EndpointOperationParameter
const slot = {
  name: 'slot',
  paramKind: 'slot',
  typeSymbol: ENDPOINT_PARAMETER_TYPE_SYMBOLS.slot,
} as const satisfies EndpointOperationParameter
const edits = {
  name: 'edits',
  paramKind: 'edits',
  typeSymbol: ENDPOINT_PARAMETER_TYPE_SYMBOLS.edits,
} as const satisfies EndpointOperationParameter
const registryEdits = {
  name: 'edits',
  paramKind: 'registryEdits',
  typeSymbol: ENDPOINT_PARAMETER_TYPE_SYMBOLS.registryEdits,
} as const satisfies EndpointOperationParameter
const base = {
  name: 'base',
  acceptsUndefined: true,
  paramKind: 'base',
  typeSymbol: ENDPOINT_PARAMETER_TYPE_SYMBOLS.base,
} as const satisfies EndpointOperationParameter
const edit = {
  name: 'edit',
  paramKind: 'edit',
  typeSymbol: ENDPOINT_PARAMETER_TYPE_SYMBOLS.edit,
} as const satisfies EndpointOperationParameter
const space = {
  name: 'space',
  paramKind: 'space',
  typeSymbol: ENDPOINT_PARAMETER_TYPE_SYMBOLS.space,
} as const satisfies EndpointOperationParameter
const kind = {
  name: 'kind',
  paramKind: 'kind',
  typeSymbol: ENDPOINT_PARAMETER_TYPE_SYMBOLS.kind,
} as const satisfies EndpointOperationParameter
const text = {
  name: 'text',
  acceptsUndefined: true,
  paramKind: 'text',
  typeSymbol: ENDPOINT_PARAMETER_TYPE_SYMBOLS.registryQueryText,
} as const satisfies EndpointOperationParameter
const onlyIssues = {
  name: 'onlyIssues',
  acceptsUndefined: true,
  paramKind: 'onlyIssues',
  typeSymbol: ENDPOINT_PARAMETER_TYPE_SYMBOLS.onlyIssues,
} as const satisfies EndpointOperationParameter
const sort = {
  name: 'sort',
  acceptsUndefined: true,
  paramKind: 'sort',
  typeSymbol: ENDPOINT_PARAMETER_TYPE_SYMBOLS.sort,
} as const satisfies EndpointOperationParameter
const direction = {
  name: 'direction',
  acceptsUndefined: true,
  paramKind: 'direction',
  typeSymbol: ENDPOINT_PARAMETER_TYPE_SYMBOLS.direction,
} as const satisfies EndpointOperationParameter
const groupSelectionRequest = {
  name: 'request',
  paramKind: 'groupSelectionRequest',
  typeSymbol: ENDPOINT_PARAMETER_TYPE_SYMBOLS.groupSelectionRequest,
} as const satisfies EndpointOperationParameter
const groupAvailabilityRequest = {
  name: 'request',
  paramKind: 'groupAvailabilityRequest',
  typeSymbol: ENDPOINT_PARAMETER_TYPE_SYMBOLS.groupAvailabilityRequest,
} as const satisfies EndpointOperationParameter

/** Ordered table of RPC operations; table keys are the RPC method names. */
export const ENDPOINT_OPERATIONS = {
  snapshot: {
    parameters: [cwd],
    cancellation: true,
    resultCodecKey: 'snapshot',
  },
  registryView: {
    parameters: [space, kind, text, onlyIssues, sort, direction, cwd],
    cancellation: true,
    resultCodecKey: 'registryView',
  },
  compose: {
    parameters: [agentName, cwd],
    cancellation: true,
    resultCodecKey: 'compose',
  },
  chain: {
    parameters: [agentName, cwd],
    cancellation: true,
    resultCodecKey: 'chain',
  },
  plan: {
    parameters: [edits, cwd],
    cancellation: true,
    resultCodecKey: 'plan',
  },
  commit: {
    parameters: [edits, cwd],
    cancellation: true,
    resultCodecKey: 'commit',
  },
  applyRegistryEdit: {
    parameters: [edit, cwd],
    cancellation: true,
    resultCodecKey: 'applyRegistryEdit',
  },
  invalidate: {
    parameters: [cwd],
    cancellation: true,
    resultCodecKey: 'invalidate',
  },
  promptPreview: {
    parameters: [agentName, cwd],
    cancellation: true,
    resultCodecKey: 'promptPreview',
  },
  promptLineage: {
    parameters: [cwd],
    cancellation: true,
    resultCodecKey: 'promptLineage',
  },
  listAgents: {
    parameters: [cwd],
    cancellation: true,
    resultCodecKey: 'listAgents',
  },
  listModels: {
    parameters: [cwd],
    cancellation: true,
    resultCodecKey: 'listModels',
  },
  listAliases: {
    parameters: [cwd],
    cancellation: true,
    resultCodecKey: 'listAliases',
  },
  agentDetail: {
    parameters: [providerId, origin, agentName, cwd],
    cancellation: true,
    resultCodecKey: 'agentDetail',
  },
  modelDetail: {
    parameters: [modelName, cwd],
    cancellation: true,
    resultCodecKey: 'modelDetail',
  },
  agentChunk: {
    parameters: [providerId, origin, agentName, slot, cwd],
    cancellation: true,
    resultCodecKey: 'agentChunk',
  },
  modelChunk: {
    parameters: [modelName, slot, cwd],
    cancellation: true,
    resultCodecKey: 'modelChunk',
  },
  agentChunks: {
    parameters: [providerId, origin, agentName, cwd],
    cancellation: true,
    resultCodecKey: 'agentChunks',
  },
  modelChunks: {
    parameters: [modelName, cwd],
    cancellation: true,
    resultCodecKey: 'modelChunks',
  },
  findings: {
    parameters: [cwd],
    cancellation: true,
    resultCodecKey: 'findings',
  },
  assemblies: {
    parameters: [cwd],
    cancellation: true,
    resultCodecKey: 'assemblies',
  },
  registryLayers: {
    parameters: [cwd],
    cancellation: true,
    resultCodecKey: 'registryLayers',
  },
  planAgentWrite: {
    parameters: [providerId, origin, agentName, edits, cwd],
    cancellation: true,
    resultCodecKey: 'planAgentWrite',
  },
  applyAgentWrite: {
    parameters: [providerId, origin, agentName, edits, base, cwd],
    cancellation: true,
    resultCodecKey: 'applyAgentWrite',
  },
  planModelWrite: {
    parameters: [modelName, registryEdits, cwd],
    cancellation: true,
    resultCodecKey: 'planModelWrite',
  },
  applyModelWrite: {
    parameters: [modelName, registryEdits, base, cwd],
    cancellation: true,
    resultCodecKey: 'applyModelWrite',
  },
  planAliasWrite: {
    parameters: [alias, registryEdits, cwd],
    cancellation: true,
    resultCodecKey: 'planAliasWrite',
  },
  applyAliasWrite: {
    parameters: [alias, registryEdits, base, cwd],
    cancellation: true,
    resultCodecKey: 'applyAliasWrite',
  },
  planGroupSelection: {
    parameters: [groupSelectionRequest, cwd],
    cancellation: true,
    resultCodecKey: 'planGroupSelection',
  },
  applyGroupSelection: {
    parameters: [groupSelectionRequest, cwd],
    cancellation: true,
    resultCodecKey: 'applyGroupSelection',
    mode: 'stream' as const,
  },
  applyGroupAvailability: {
    parameters: [groupAvailabilityRequest, cwd],
    cancellation: true,
    resultCodecKey: 'applyGroupAvailability',
  },
  agentChainReport: {
    parameters: [providerId, origin, agentName, cwd],
    cancellation: true,
    resultCodecKey: 'agentChainReport',
  },
  agentPromptPreview: {
    parameters: [providerId, origin, agentName, cwd],
    cancellation: true,
    resultCodecKey: 'agentPromptPreview',
  },
} as const

/** One RPC method name from the shared table. */
export type EndpointOperationMethod = keyof typeof ENDPOINT_OPERATIONS

/** Ordered RPC method names derived from the shared table. */
export const ENDPOINT_OPERATION_METHODS = Object.freeze(Object.keys(ENDPOINT_OPERATIONS) as EndpointOperationMethod[])

/** One result-codec key named by the shared table. */
export type EndpointResultCodecKey = (typeof ENDPOINT_OPERATIONS)[EndpointOperationMethod]['resultCodecKey']
