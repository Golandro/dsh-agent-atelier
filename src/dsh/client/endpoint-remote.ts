/**
 * The handwritten Client Remote contribution for the agent-atelier endpoint (#200).
 *
 * The published bundle has no generated `./remote` artifact, so the connector
 * mounts this strict contribution through `ctx.remote.$mount` before reading the
 * `agent-atelier` namespace. Descriptors mirror the host endpoint #199 (method
 * names, parameter wire names, optional parameters and cancellation); the client
 * only validates strict mode and uses wire metadata, while the Host parses the
 * actual inputs and validates unary results through the host result codec's
 * `encode` hook (#213). The client result codec intentionally omits `decode`
 * so the same parser is not duplicated into the browser bundle. Runtime imports
 * stay inside this bundle (zero host packages).
 */
import {
  AGENT_ATELIER_RPC_NAMESPACE,
  AGENT_ATELIER_RPC_PACKAGE,
  AGENT_ATELIER_RPC_SERVICE,
} from '../../control/client-contract/rpc-client.ts'
import { ENDPOINT_OPERATION_METHODS, ENDPOINT_OPERATIONS } from '../../control/client-contract/endpoint-operations.ts'

import type { InvocationDescriptor, InvocationParameterDescriptor, TypertCodec, TypertRemoteContribution } from '@deepseek-ai/dsh-typert-protocol'
import type {
  EndpointOperationMethod,
  EndpointOperationParameter,
} from '../../control/client-contract/endpoint-operations.ts'

/** Names of the twenty-eight Remote methods in descriptor order. */
export const ENDPOINT_REMOTE_METHODS = ENDPOINT_OPERATION_METHODS

/**
 * Browser-side codec declaration: the client Gateway enforces strict mode and
 * wire metadata, while result parsing lives on the host `encode` path (#213).
 */
function strictCodec(typeSymbol: string): TypertCodec {
  return {
    mode: 'strict',
    typeSymbol,
    create: () => ({ parse: (value: unknown): unknown => value }),
  }
}

function descriptor(method: EndpointOperationMethod): InvocationDescriptor {
  const operation = ENDPOINT_OPERATIONS[method]
  const parameters = (operation.parameters as readonly EndpointOperationParameter[]).map((parameter) => ({
    name: parameter.name,
    wire: parameter.name,
    source: 'json',
    codec: strictCodec(parameter.typeSymbol),
    ...(parameter.acceptsUndefined === true ? { acceptsUndefined: true as const } : {}),
  } satisfies InvocationParameterDescriptor))
  return {
    id: `${AGENT_ATELIER_RPC_PACKAGE}#${AGENT_ATELIER_RPC_NAMESPACE}/${method}`,
    service: AGENT_ATELIER_RPC_SERVICE,
    namespace: AGENT_ATELIER_RPC_NAMESPACE,
    method,
    invocation: { kind: 'direct' },
    parameters,
    ...(operation.cancellation ? { cancellation: { parameter: 'signal' as const } } : {}),
    ...('mode' in operation && operation.mode === 'stream' ? { mode: 'stream' as const } : {}),
    result: strictCodec(`${AGENT_ATELIER_RPC_PACKAGE}#${operation.resultCodecKey}-result`),
  }
}

const DESCRIPTORS: readonly InvocationDescriptor[] = ENDPOINT_OPERATION_METHODS.map(descriptor)

/** The one Client Remote contribution mounted by the connector. */
export const ENDPOINT_REMOTE_CONTRIBUTION: TypertRemoteContribution = {
  package: AGENT_ATELIER_RPC_PACKAGE,
  descriptors: DESCRIPTORS,
}

/** Build the contribution object (same value as the module constant). */
export function createEndpointRemoteContribution(): TypertRemoteContribution {
  return ENDPOINT_REMOTE_CONTRIBUTION
}

/** Structural disposer returned by `remote.$mount`. */
export interface EndpointRemoteMount {
  readonly dispose: () => Promise<void>
}

type UnknownRecord = Record<string, unknown>

function isRecord(value: unknown): value is UnknownRecord {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

/** Whether the Remote service already resolves a callable agent-atelier namespace. */
export function hasEndpointRemoteNamespace(remote: unknown): boolean {
  if (!isRecord(remote)) return false
  const namespace = remote[AGENT_ATELIER_RPC_NAMESPACE]
  if (!isRecord(namespace)) return false
  return ENDPOINT_REMOTE_METHODS.every(method => typeof namespace[method] === 'function')
}

/** Whether the optional service can provide the RPC face (mount hook or namespace). */
export function isEndpointRemoteService(remote: unknown): boolean {
  return isRecord(remote) && (typeof remote.$mount === 'function' || hasEndpointRemoteNamespace(remote))
}

/**
 * Mount the strict Client Remote contribution on the optional Remote service.
 * A malformed `$mount` answer fails closed instead of selecting a dead face;
 * when the namespace is still incomplete after a usable disposer was returned,
 * the half-mount is disposed before the error is raised.
 * @param remote - value returned by `ctx.get('remote')`.
 * @returns the mount disposer when mounting was needed, otherwise undefined.
 */
export async function mountEndpointRemote(remote: unknown): Promise<EndpointRemoteMount | undefined> {
  if (!isRecord(remote)) return undefined
  if (hasEndpointRemoteNamespace(remote)) return undefined
  const mount = remote.$mount
  if (typeof mount !== 'function') return undefined
  const dispose: unknown = await mount.call(remote, ENDPOINT_REMOTE_CONTRIBUTION)
  if (typeof dispose !== 'function') {
    throw new Error('agent-atelier: remote.$mount did not return a disposer')
  }
  if (!hasEndpointRemoteNamespace(remote)) {
    try {
      await (dispose as () => Promise<void>)()
    } catch {
      // Best-effort cleanup; the incomplete namespace is still a mount failure.
    }
    throw new Error('agent-atelier: remote.$mount did not install the agent-atelier namespace')
  }
  return { dispose: dispose as () => Promise<void> }
}
