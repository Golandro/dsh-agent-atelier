/**
 * Client surface selection (#200): choose between the RPC primary face and the
 * REST fallback from capability detection, the debug port, and cost weights.
 *
 * There is no user-visible “switch to REST” setting. The debug port is the URL
 * parameter or connector config; the cost-weight input is a seam for future
 * network signals, and this cut only lets the debug port override the default.
 * The selector never reads `navigator.connection`.
 */

/** The two faces of the control endpoint. */
export type ControlSurface = 'rpc' | 'rest'

/** Parsed debug override; undefined means automatic selection. */
export type ControlSurfaceDebug = ControlSurface | undefined

/** URL query parameter accepted by the client connector debug port. */
export const CONTROL_SURFACE_QUERY_PARAM = 'agentAtelierSurface'

/** Optional connector config carrying the debug override. */
export interface ControlSurfaceDebugConfig {
  /** Debug-only surface override (`rpc` or `rest`); absent means auto. */
  readonly surface?: string | undefined
}

/** Cost weights for future network/roaming signals; lower wins. */
export interface ControlSurfaceWeights {
  readonly rpc: number
  readonly rest: number
}

/** Inputs of the pure surface selector. */
export interface ControlSurfaceInput {
  /** Whether the remote service and its namespace are usable now. */
  readonly rpcAvailable: boolean
  /** Debug-only override; ignored when the requested face is unavailable. */
  readonly debug?: ControlSurfaceDebug
  /** Optional cost weights; omitted cost defaults to RPC primary, REST 1. */
  readonly weights?: Partial<ControlSurfaceWeights> | undefined
}

/**
 * Parse one debug override value.
 * @param value - raw URL/config value.
 * @returns `rpc`, `rest`, or undefined for auto/unknown values.
 */
export function parseControlSurfaceDebug(value: string | null | undefined): ControlSurfaceDebug {
  return value === 'rpc' || value === 'rest' ? value : undefined
}

/**
 * Read the debug override from a location search string or URLSearchParams.
 * @param search - query string (with or without leading `?`) or parsed params.
 * @returns the override, or undefined when absent/unknown.
 */
export function readControlSurfaceDebug(search: string | URLSearchParams | undefined): ControlSurfaceDebug {
  if (search === undefined) return undefined
  const params = typeof search === 'string'
    ? new URLSearchParams(search.startsWith('?') ? search.slice(1) : search)
    : search
  return parseControlSurfaceDebug(params.get(CONTROL_SURFACE_QUERY_PARAM))
}

/**
 * Resolve the debug override with the URL parameter taking precedence over
 * connector config. Invalid or absent values fall through to automatic.
 * @param input - current location search and connector config.
 * @returns the effective debug override.
 */
export function resolveControlSurfaceDebug(input: {
  readonly search?: string | URLSearchParams | undefined
  readonly config?: ControlSurfaceDebugConfig | undefined
}): ControlSurfaceDebug {
  return readControlSurfaceDebug(input.search) ?? parseControlSurfaceDebug(input.config?.surface)
}

/**
 * Choose one control face. RPC is primary when available; the debug override
 * wins only for an available face; otherwise optional cost weights pick the
 * lower cost with RPC winning a tie.
 * @param input - capability, debug and cost-weight inputs.
 * @returns the selected face.
 */
export function selectControlSurface(input: ControlSurfaceInput): ControlSurface {
  if (!input.rpcAvailable) return 'rest'
  if (input.debug !== undefined) return input.debug
  const rpcCost = finiteOr(input.weights?.rpc, 0)
  const restCost = finiteOr(input.weights?.rest, 1)
  return restCost < rpcCost ? 'rest' : 'rpc'
}

function finiteOr(value: number | undefined, fallback: number): number {
  return value !== undefined && Number.isFinite(value) ? value : fallback
}
