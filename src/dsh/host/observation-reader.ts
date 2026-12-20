/**
 * Summon-row observation handoff (#194): the failure ledger stays owned by the
 * summon row, and this row-local reader is the only read face it exposes. The
 * key is internal to the host bundle (never in `src/contract/service-keys.ts`);
 * the core row resolves it at use time, so row unload / HMR naturally flips the
 * observation state to `unavailable` and a remount starts from an empty ledger.
 */
import type { ObservationRead, ObservationResolver } from '../../control/index.ts'
import type { FailureRecorder } from '../../control/index.ts'

/** Bundle-internal Cordis service key; not part of the frozen contract service table. */
export const AGENT_OBSERVATION_READER_SERVICE = 'agentAtelierObservationReader'

/** Read-only face over the summon row's ledger; write methods stay private. */
export interface ObservationReader {
  read(): ObservationRead
}

/** Structural context slice needed to resolve the reader at use time. */
export interface ObservationResolverContext {
  get(name: string): unknown
}

/** Wrap the row's recorder and injected clock as a read-only observation source. */
export function createObservationReader(recorder: FailureRecorder, clock: () => number): ObservationReader {
  return {
    read() {
      const observedAt = clock()
      return { observations: recorder.observations(observedAt), observedAt }
    },
  }
}

/**
 * Build the control-side resolver for one core row. It resolves the internal
 * service at call time (never captures it), validates the service and its read
 * shape, and warns only once for the lifetime of the closure; every failure is
 * returned as the controlled error state instead of escaping into the route.
 */
export function createObservationResolver(
  context: ObservationResolverContext,
  warn: (message: string) => void,
): ObservationResolver {
  let warned = false
  const warnOnce = (code: 'observation-read-failed' | 'observation-invalid-shape'): void => {
    if (warned) return
    warned = true
    warn(code)
  }
  return () => {
    const candidate = context.get(AGENT_OBSERVATION_READER_SERVICE)
    if (candidate === undefined) return undefined
    try {
      if (typeof candidate !== 'object' || candidate === null) throw new InvalidObservationReaderShape()
      const reader = candidate as Partial<ObservationReader>
      if (typeof reader.read !== 'function') throw new InvalidObservationReaderShape()
      const raw = reader.read.call(candidate)
      const parsed = parseObservationRead(raw)
      if (parsed === undefined) throw new InvalidObservationReaderShape()
      return { state: 'ready', observations: parsed.observations, observedAt: parsed.observedAt }
    } catch (error) {
      if (error instanceof InvalidObservationReaderShape) {
        warnOnce('observation-invalid-shape')
        return { state: 'error', code: 'observation-invalid-shape' }
      }
      warnOnce('observation-read-failed')
      return { state: 'error', code: 'observation-read-failed' }
    }
  }
}

/** Local sentinel separating shape drift from an exception thrown by the reader itself. */
class InvalidObservationReaderShape extends Error {}

function parseObservationRead(value: unknown): ObservationRead | undefined {
  if (!isRecord(value)) return undefined
  const observedAt = value.observedAt
  if (typeof observedAt !== 'number' || !Number.isFinite(observedAt)) return undefined
  const observations = value.observations
  if (!isRecord(observations) || !Array.isArray(observations.routes)) return undefined
  for (const entry of observations.routes) {
    if (!isRecord(entry) || !isRecord(entry.route)) return undefined
    if (typeof entry.route.provider !== 'string' || typeof entry.route.model !== 'string') return undefined
    if (entry.lastFailureCode !== undefined && typeof entry.lastFailureCode !== 'string') return undefined
    if (entry.lastFailureAt !== undefined && !isFiniteNumber(entry.lastFailureAt)) return undefined
    if (entry.failures !== undefined && !isFiniteNumber(entry.failures)) return undefined
    if (entry.rateLimitStreak !== undefined && !isFiniteNumber(entry.rateLimitStreak)) return undefined
    if (entry.rateLimitSince !== undefined && !isFiniteNumber(entry.rateLimitSince)) return undefined
  }
  return { observations: observations as unknown as ObservationRead['observations'], observedAt }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function isFiniteNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value)
}
