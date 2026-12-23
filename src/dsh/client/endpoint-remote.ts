/**
 * The handwritten Client Remote contribution for the agent-atelier endpoint (#200).
 *
 * The published bundle has no generated `./remote` artifact, so the connector
 * mounts this strict contribution through `ctx.remote.$mount` before reading the
 * `agent-atelier` namespace. Descriptors mirror the host endpoint #199 (method
 * names, parameter wire names, optional parameters and cancellation); the client
 * only validates strict mode and uses wire metadata, while the Host parses the
 * actual inputs. Runtime imports stay inside this bundle (zero host packages).
 */
import {
  AGENT_ATELIER_RPC_NAMESPACE,
  AGENT_ATELIER_RPC_PACKAGE,
  AGENT_ATELIER_RPC_SERVICE,
} from '../../control/rpc-client.ts'

import type { InvocationDescriptor, InvocationParameterDescriptor, TypertCodec, TypertRemoteContribution } from '@deepseek-ai/dsh-typert-protocol'

/** Names of the ten Remote methods in descriptor order. */
export const ENDPOINT_REMOTE_METHODS = ['snapshot', 'registryView', 'compose', 'chain', 'plan', 'commit', 'applyRegistryEdit', 'invalidate', 'promptPreview', 'promptLineage'] as const

function strictCodec(typeSymbol: string): TypertCodec {
  return {
    mode: 'strict',
    typeSymbol,
    create: () => ({ parse: (value: unknown): unknown => value }),
  }
}

function parameter(name: string, acceptsUndefined = false): InvocationParameterDescriptor {
  return {
    name,
    wire: name,
    source: 'json',
    codec: strictCodec(`${AGENT_ATELIER_RPC_PACKAGE}#${name}`),
    ...(acceptsUndefined ? { acceptsUndefined: true as const } : {}),
  }
}

const cwd = parameter('cwd', true)

function descriptor(method: string, parameters: readonly InvocationParameterDescriptor[]): InvocationDescriptor {
  return {
    id: `${AGENT_ATELIER_RPC_PACKAGE}#${AGENT_ATELIER_RPC_NAMESPACE}/${method}`,
    service: AGENT_ATELIER_RPC_SERVICE,
    namespace: AGENT_ATELIER_RPC_NAMESPACE,
    method,
    invocation: { kind: 'direct' },
    parameters,
    cancellation: { parameter: 'signal' },
    result: strictCodec(`${AGENT_ATELIER_RPC_PACKAGE}#${method}-result`),
  }
}

const DESCRIPTORS: readonly InvocationDescriptor[] = [
  descriptor('snapshot', [cwd]),
  descriptor('registryView', [
    parameter('space'),
    parameter('kind'),
    parameter('text', true),
    parameter('onlyIssues', true),
    parameter('sort', true),
    parameter('direction', true),
    cwd,
  ]),
  descriptor('compose', [parameter('agentName'), cwd]),
  descriptor('chain', [parameter('agentName'), cwd]),
  descriptor('plan', [parameter('edits'), cwd]),
  descriptor('commit', [parameter('edits'), cwd]),
  descriptor('applyRegistryEdit', [parameter('edit'), cwd]),
  descriptor('invalidate', []),
  descriptor('promptPreview', [parameter('agentName'), cwd]),
  descriptor('promptLineage', [cwd]),
]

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
