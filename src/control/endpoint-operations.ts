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

const cwd = {
  name: 'cwd',
  acceptsUndefined: true,
  paramKind: 'cwd',
  typeSymbol: 'dsh-agent-atelier#cwd',
} as const satisfies EndpointOperationParameter
const agentName = {
  name: 'agentName',
  paramKind: 'agentName',
  typeSymbol: 'dsh-agent-atelier#agent-name',
} as const satisfies EndpointOperationParameter
const edits = {
  name: 'edits',
  paramKind: 'edits',
  typeSymbol: 'dsh-agent-atelier#document-edits',
} as const satisfies EndpointOperationParameter
const edit = {
  name: 'edit',
  paramKind: 'edit',
  typeSymbol: 'dsh-agent-atelier#registry-edit',
} as const satisfies EndpointOperationParameter
const space = {
  name: 'space',
  paramKind: 'space',
  typeSymbol: 'dsh-agent-atelier#registry-space',
} as const satisfies EndpointOperationParameter
const kind = {
  name: 'kind',
  paramKind: 'kind',
  typeSymbol: 'dsh-agent-atelier#registry-kind',
} as const satisfies EndpointOperationParameter
const text = {
  name: 'text',
  acceptsUndefined: true,
  paramKind: 'text',
  typeSymbol: 'dsh-agent-atelier#registry-query-text',
} as const satisfies EndpointOperationParameter
const onlyIssues = {
  name: 'onlyIssues',
  acceptsUndefined: true,
  paramKind: 'onlyIssues',
  typeSymbol: 'dsh-agent-atelier#only-issues',
} as const satisfies EndpointOperationParameter
const sort = {
  name: 'sort',
  acceptsUndefined: true,
  paramKind: 'sort',
  typeSymbol: 'dsh-agent-atelier#registry-sort',
} as const satisfies EndpointOperationParameter
const direction = {
  name: 'direction',
  acceptsUndefined: true,
  paramKind: 'direction',
  typeSymbol: 'dsh-agent-atelier#registry-direction',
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

/** One result-codec key named by the shared table. */
export type EndpointResultCodecKey = (typeof ENDPOINT_OPERATIONS)[EndpointOperationMethod]['resultCodecKey']

/** One operation record from the shared table. */
export type EndpointOperation = (typeof ENDPOINT_OPERATIONS)[EndpointOperationMethod]
