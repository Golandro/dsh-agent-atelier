/**
 * Browser-safe RPC operation metadata for the agent-atelier endpoint (#212).
 *
 * This module is the single source for the ten RPC method names, each
 * operation's ordered business parameters (name, optionality, parameter kind
 * and typeSymbol), its cancellation flag and its result-codec key. It is pure
 * data: no runtime import/export-from, no host package, no Node module, no
 * projection graph. Host and client codecs stay in their own layers and are
 * looked up from these keys; REST exact routes are not derived from this table.
 */

/** Business-parameter kinds shared by the host and client codec maps. */
export type EndpointParameterKind =
  | 'cwd'
  | 'agentName'
  | 'edits'
  | 'edit'
  | 'space'
  | 'kind'
  | 'text'
  | 'onlyIssues'
  | 'sort'
  | 'direction'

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
  edits: 'dsh-agent-atelier#document-edits',
  edit: 'dsh-agent-atelier#registry-edit',
  space: 'dsh-agent-atelier#registry-space',
  kind: 'dsh-agent-atelier#registry-kind',
  registryQueryText: 'dsh-agent-atelier#registry-query-text',
  onlyIssues: 'dsh-agent-atelier#only-issues',
  sort: 'dsh-agent-atelier#registry-sort',
  direction: 'dsh-agent-atelier#registry-direction',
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
const edits = {
  name: 'edits',
  paramKind: 'edits',
  typeSymbol: ENDPOINT_PARAMETER_TYPE_SYMBOLS.edits,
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
    parameters: [],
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
} as const

/** One RPC method name from the shared table. */
export type EndpointOperationMethod = keyof typeof ENDPOINT_OPERATIONS

/** Ordered RPC method names derived from the shared table. */
export const ENDPOINT_OPERATION_METHODS = Object.freeze(Object.keys(ENDPOINT_OPERATIONS) as EndpointOperationMethod[])

/** One result-codec key named by the shared table. */
export type EndpointResultCodecKey = (typeof ENDPOINT_OPERATIONS)[EndpointOperationMethod]['resultCodecKey']
