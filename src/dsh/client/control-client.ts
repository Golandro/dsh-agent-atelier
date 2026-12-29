/**
 * Connector-side control surface resolution (#200): probe the optional Remote
 * service, mount the handwritten Client contribution only when the RPC face is
 * wanted, then create the selected adapter. The returned mount disposer belongs
 * to the connector effect so HMR withdraws the contribution. A local mount
 * failure falls back to REST (#211) so the panel remains mountable; the mount
 * primitive itself stays fail-closed.
 */
import { createHttpControlClient } from '../../control/client-contract/http-client.ts'
import { createRpcControlClient } from '../../control/client-contract/rpc-client.ts'
import { resolveControlSurfaceDebug, selectControlSurface } from '../../control/client-contract/surface.ts'
import { hasEndpointRemoteNamespace, isEndpointRemoteService, mountEndpointRemote } from './endpoint-remote.ts'

import type { AgentAtelierRpcRemote, ControlClientWithCapabilities, ControlSurface } from '../../control/index.ts'
import type { ControlSurfaceDebugConfig } from '../../control/index.ts'

/** Connector debug config; no user-visible surface setting exists. */
export interface ClientConfig extends ControlSurfaceDebugConfig {}

/** Inputs of the client control resolution. */
export interface ClientControlInput {
  /** Value of `ctx.get('remote')`; undefined falls back to REST. */
  readonly remote: unknown
  /** Current URL search; the debug query parameter overrides config. */
  readonly search?: string | URLSearchParams | undefined
  /** Optional connector config debug override. */
  readonly config?: ClientConfig | undefined
  /** Default workspace scope for the created adapter. */
  readonly cwd?: string | undefined
}

/** Result of one client control resolution. */
export interface ClientControlResolution {
  /** The selected face. */
  readonly surface: ControlSurface
  /** The selected adapter. */
  readonly client: ControlClientWithCapabilities
  /** Remote mount disposer, when this resolution mounted the contribution. */
  readonly mountDispose?: (() => Promise<void>) | undefined
}

/**
 * Select the control face and create its adapter.
 *
 * A failed local `$mount` (reject, malformed disposer, or incomplete namespace)
 * falls back to the REST face so the panel still mounts as the operator's
 * self-rescue entry; `mountEndpointRemote` itself stays fail-closed.
 * @param input - optional remote service, debug inputs and default cwd.
 * @returns selected face, client and optional mount disposer.
 */
export function resolveClientControl(input: ClientControlInput): ClientControlResolution | Promise<ClientControlResolution> {
  const debug = resolveControlSurfaceDebug({ search: input.search, config: input.config })
  let rpcAvailable = isEndpointRemoteService(input.remote)
  let mountDispose: (() => Promise<void>) | undefined
  if (rpcAvailable && debug !== 'rest' && !hasEndpointRemoteNamespace(input.remote)) {
    return mountEndpointRemote(input.remote).then(
      (mounted) => {
        if (mounted !== undefined) mountDispose = mounted.dispose
        rpcAvailable = hasEndpointRemoteNamespace(input.remote)
        return buildResolution(input, rpcAvailable, debug, mountDispose)
      },
      // Only a rejected local mount falls back to REST; failures after a
      // successful mount must surface instead of silently leaking the mount.
      () => buildResolution(input, false, debug, undefined),
    )
  }
  return buildResolution(input, rpcAvailable, debug, mountDispose)
}

function buildResolution(
  input: ClientControlInput,
  rpcAvailable: boolean,
  debug: ReturnType<typeof resolveControlSurfaceDebug>,
  mountDispose: (() => Promise<void>) | undefined,
): ClientControlResolution {
  const surface = selectControlSurface({ rpcAvailable, debug })
  if (surface === 'rpc' && rpcAvailable && typeof input.remote === 'object' && input.remote !== null) {
    const remote = input.remote as AgentAtelierRpcRemote
    return {
      surface,
      client: createRpcControlClient({
        remote,
        ...(input.cwd === undefined ? {} : { cwd: input.cwd }),
      }),
      ...(mountDispose === undefined ? {} : { mountDispose }),
    }
  }
  return {
    surface: 'rest',
    client: createHttpControlClient({
      ...(input.cwd === undefined ? {} : { cwd: input.cwd }),
    }),
    ...(mountDispose === undefined ? {} : { mountDispose }),
  }
}
