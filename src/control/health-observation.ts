/**
 * Runtime health observation seam (#194): the shared three-state answer the
 * relation projection and `/chain` both decorate their reads with, plus the
 * parser that turns an injected read closure's answer into that state.
 *
 * The control layer never reads the clock and never persists observations: it
 * asks the injected resolver once per request. `undefined` means the host has
 * no observation surface mounted; malformed answers and thrown reads stay
 * distinguishable from that absence (and never escape as a route failure).
 */
import type { ChainObservations } from '../contract/index.ts'

/** Stable machine codes of a failed observation read; never raw exception text. */
export type HealthObservationCode = 'observation-read-failed' | 'observation-invalid-shape'

/**
 * Top-level observation state shared by the relation projection and `/chain`.
 * Only `ready` carries `observedAt`; only `error` carries a machine `code`.
 */
export interface HealthObservation {
  readonly state: 'ready' | 'unavailable' | 'error'
  readonly observedAt?: number | undefined
  readonly code?: HealthObservationCode | undefined
}

/** One successful read of the host-owned failure ledger and its injected clock. */
export interface ObservationRead {
  readonly observations: ChainObservations
  readonly observedAt: number
}

/** What a resolver returns: the raw successful read or an explicit error state. */
export type ObservationResolutionState = 'ready' | 'error'

/** Shared base of an explicit observation resolution: the discriminant. */
export interface ObservationResolutionBase {
  readonly state: ObservationResolutionState
}

/** Explicit ready answer; carries the observations and injected time. */
export interface ReadyObservationResolution extends ObservationResolutionBase {
  readonly state: 'ready'
  readonly observations: ChainObservations
  readonly observedAt: number
}

/** Explicit error answer; only the machine code, never raw exception text. */
export interface ErrorObservationResolution extends ObservationResolutionBase {
  readonly state: 'error'
  readonly code: HealthObservationCode
}

/** What a resolver returns: the raw successful read or an explicit error state. */
export type ObservationResolution = ReadyObservationResolution | ErrorObservationResolution

/** Read-time observation source injected into the control core; `undefined` = unavailable. */
export type ObservationResolver = () => ObservationRead | ObservationResolution | undefined

/** The normalized observation consumed by one projection / chain-report call. */
export interface ResolvedObservation {
  readonly healthObservation: HealthObservation
  readonly observations?: ChainObservations | undefined
  readonly observedAt?: number | undefined
}

/** Build the one-off `unavailable` answer; every call returns a fresh object. */
export function unavailableObservation(): ResolvedObservation {
  return { healthObservation: { state: 'unavailable' } }
}

/** Build an explicit error answer with a controlled machine code. */
export function errorObservation(code: HealthObservationCode): ResolvedObservation {
  return { healthObservation: { state: 'error', code } }
}

/** Build a ready answer carrying the single time shared by every row in one read. */
export function readyObservation(observations: ChainObservations, observedAt: number): ResolvedObservation {
  return { healthObservation: { state: 'ready', observedAt }, observations, observedAt }
}

/** Whether a value has the `{ routes: RouteObservation[] }` shape the ledger projects. */
export function isChainObservations(value: unknown): value is ChainObservations {
  if (!isRecord(value) || !Array.isArray(value.routes)) return false
  for (const entry of value.routes) {
    if (!isRecord(entry) || !isRecord(entry.route)) return false
    if (typeof entry.route.provider !== 'string' || typeof entry.route.model !== 'string') return false
    if (entry.lastFailureCode !== undefined && typeof entry.lastFailureCode !== 'string') return false
    if (entry.lastFailureAt !== undefined && !isFiniteNumber(entry.lastFailureAt)) return false
    if (entry.failures !== undefined && !isFiniteNumber(entry.failures)) return false
    if (entry.rateLimitStreak !== undefined && !isFiniteNumber(entry.rateLimitStreak)) return false
    if (entry.rateLimitSince !== undefined && !isFiniteNumber(entry.rateLimitSince)) return false
  }
  return true
}

/** Parse a `{ observations, observedAt }` answer; malformed shapes return `undefined`. */
export function parseObservationRead(value: unknown): ObservationRead | undefined {
  if (!isRecord(value)) return undefined
  const observedAt = value.observedAt
  if (!isFiniteNumber(observedAt)) return undefined
  if (!isChainObservations(value.observations)) return undefined
  return { observations: value.observations, observedAt }
}

/**
 * Resolve the injected read closure exactly once: absent closure = unavailable,
 * thrown read = `observation-read-failed`, malformed answer =
 * `observation-invalid-shape`. Accepts a bare `ObservationRead` as well as a
 * tagged ready/error resolution so direct test seams stay terse.
 */
export function resolveInjectedObservation(resolver: ObservationResolver | undefined): ResolvedObservation {
  if (resolver === undefined) return unavailableObservation()
  let raw: unknown
  try {
    raw = resolver()
  } catch {
    return errorObservation('observation-read-failed')
  }
  if (raw === undefined) return unavailableObservation()
  if (!isRecord(raw)) return errorObservation('observation-invalid-shape')
  const state = raw.state
  if (state === 'error') {
    const code = raw.code
    return code === 'observation-read-failed' || code === 'observation-invalid-shape'
      ? errorObservation(code)
      : errorObservation('observation-invalid-shape')
  }
  if (state !== undefined && state !== 'ready') return errorObservation('observation-invalid-shape')
  const parsed = parseObservationRead(raw)
  return parsed === undefined
    ? errorObservation('observation-invalid-shape')
    : readyObservation(parsed.observations, parsed.observedAt)
}

/** Resolve explicit caller options; they take priority over the injected closure. */
export function resolveExplicitObservation(
  observations: ChainObservations | undefined,
  observedAt: number | undefined,
): ResolvedObservation {
  if (observations === undefined || observedAt === undefined) return unavailableObservation()
  if (!isFiniteNumber(observedAt) || !isChainObservations(observations)) {
    return errorObservation('observation-invalid-shape')
  }
  return readyObservation(observations, observedAt)
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function isFiniteNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value)
}
