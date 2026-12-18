/**
 * The failure-ledger wiring (ticket 07b / #56): the two runtime legs that feed
 * the in-memory {@link FailureRecorder} the summon executor hands to chain
 * resolution.
 *
 * Leg A (`agent/request-error`) is the only source of the terminal judgement.
 * A waterfall listener must **delegate first and record after**: `await next()`
 * and return its action untouched (never consume `{kind:'retry'}`); then
 * `action === undefined` means llm-retry gave up, so this request is terminal
 * (07a §4.1). The failed route is read from `session.requestContext()` — the
 * `request/context` entry appended right before the stream starts — never
 * from `agent.model.current()`, which is the *next step's* selection (07a
 * §1.4). When no route can be read, the signal is not recorded: an
 * unidentifiable failure must not demote a route (R2 §3.4).
 *
 * "No route" covers two different facts (#135 item 14): a session that no
 * longer exposes `requestContext` is host shape drift — the whole leg goes
 * blind — while a call that answers `undefined` is the ordinary
 * "not attributable" case. Only the first is worth a warning, and only once
 * per ledger: a renamed member would otherwise write one line per failure.
 *
 * Leg B (`llm/stream`) wraps the chunk stream and records the terminal
 * `finish{reason:{kind:'error',failure}}` with the per-attempt route from
 * `options`. It cannot know whether llm-retry will retry, so every signal it
 * emits is an attempt (`terminal: false`): it moves the display fields and the
 * counters only, never `failures`. This also covers calls with no Agent
 * request behind them (compaction, titles): they are recorded with no request
 * identity rather than a faked one (07a §4.6). Recording is wrapped so a
 * ledger defect can never break the stream it observes.
 *
 * The listener is mounted on the row's own context (no scope tag), so it sees
 * every Agent's failures; a future per-Agent mount would narrow it by scoping
 * the listener instead (07a §4.5).
 */
import type { Context } from '@deepseek-ai/cordis'

import { errorMessage } from '../../control/index.ts'
import type { FailureRecorder, FailureRequest, FailureSignal } from '../../control/index.ts'

/** The `LlmFailure` members this row reads (DSH's serializable failure facts). */
interface HostFailure {
  readonly message: string
  readonly code: string
  readonly status?: number | undefined
  readonly providerRetryAfterMs?: number | undefined
}

/** The collapsed `request/context` read: the route of the request in flight. */
interface HostRequestContext {
  readonly provider: string
  readonly model: string
}

/** The session slice the two legs read; never imported from the host package. */
interface HostSession {
  readonly header?: { readonly id?: unknown } | undefined
  requestContext?(): HostRequestContext | undefined
}

/** The live Agent slice a failure payload carries. */
interface HostAgent {
  readonly id: string
  readonly session: HostSession
}

/** `agent/request-error` payload, as installed DSH 0.2.2-rc.1 dispatches it. */
interface RequestErrorPayload {
  readonly agent: HostAgent
  readonly turn: number
  readonly step: number
  readonly provider: string
  readonly failure: HostFailure
}

/** The only action llm-retry returns when it owns recovery; `undefined` is terminal. */
type RequestErrorAction = { readonly kind: 'retry' } | undefined

/** `llm/stream` generate options slice: the exact per-attempt route. */
interface StreamOptions {
  readonly provider: string
  readonly model: string
}

/** One terminal finish reason of a chunk stream (only the error branch is read). */
interface ChunkFinishReason {
  readonly kind: string
  readonly failure?: HostFailure | undefined
}

/** `StreamChunk` slice: every chunk carries a type; finish is the one that matters. */
type StreamChunk = { readonly type: string } | { readonly type: 'finish'; readonly reason: ChunkFinishReason }

/** The local `llm/stream` waterfall listener signature (the `Events` mirror above). */
type StreamListener = (
  options: StreamOptions,
  next: () => AsyncIterable<StreamChunk>,
) => AsyncIterable<StreamChunk>

declare module '@deepseek-ai/cordis' {
  interface Events {
    /**
     * The waterfall that decides whether a failed request attempt is retried.
     * Declared locally because the host package is type-only external and never
     * imported at runtime (ADR-0001).
     */
    'agent/request-error'(this: unknown, payload: RequestErrorPayload, next: () => Promise<RequestErrorAction>): Promise<RequestErrorAction>
    /** The per-model-call waterfall that wraps the adapter chunk stream. */
    'llm/stream'(this: unknown, options: StreamOptions, next: () => AsyncIterable<StreamChunk>): AsyncIterable<StreamChunk>
  }
}

/** Test/clock seams of the wiring; production passes neither. */
export interface FailureLedgerOptions {
  /** Clock for signal timestamps and windows; defaults to `Date.now`. */
  readonly now?: (() => number) | undefined
  /** Receives ledger defects instead of throwing into the observed event. */
  readonly warn?: ((message: string, error: unknown) => void) | undefined
}

/**
 * Mount both legs on `ctx` and return their combined disposer.
 *
 * The caller owns the recorder (one per row lifetime) and wraps the disposer
 * in `ctx.effect`, so an unload lifts the listeners instead of leaving a
 * stale observer writing into a freed ledger.
 */
export function mountFailureLedger(ctx: Context, recorder: FailureRecorder, options: FailureLedgerOptions = {}): () => void {
  const clock = options.now ?? (() => Date.now())
  const warn = options.warn ?? ((message: string, error: unknown) => {
    ctx.logger.warn(message + ': ' + errorMessage(error))
  })
  // Two independent drift sites, one warning each per ledger lifetime. A
  // host rename is a single fact about this deployment, not a per-event fact.
  const warnRouteDrift = warnOnce(warn)
  const warnFinishDrift = warnOnce(warn)

  // Leg A: delegate first, record after, return the action untouched.
  const stopErrors = ctx.on('agent/request-error', async (payload, next) => {
    const action = await next()
    try {
      recordRequestError(recorder, payload, action, clock(), warnRouteDrift)
    } catch (error) {
      warn('atelier failure ledger: request-error recording failed', error)
    }
    return action
  })

  // Leg B: wrap the stream; never alter the chunks, never break on a record failure.
  // The browser wing imports host UI declarations into the same program, which
  // merges the host `llm/stream` Events augmentation beside this local mirror;
  // register through the mirror's own listener signature (shape-checked below).
  const on = ctx.on as unknown as (name: 'llm/stream', listener: StreamListener) => () => void
  const stopStreams = on('llm/stream', (streamOptions, next) =>
    wrapStream(next(), streamOptions, recorder, clock, warn, warnFinishDrift))

  return () => {
    stopErrors()
    stopStreams()
  }
}

/** Fold one `agent/request-error` dispatch into the recorder (or drop it when unnamed). */
function recordRequestError(
  recorder: FailureRecorder,
  payload: RequestErrorPayload,
  action: RequestErrorAction,
  at: number,
  warnDrift: (message: string, error: unknown) => void,
): void {
  const session = payload.agent.session
  // Member absence is shape drift, not "not attributable": the host renamed or
  // dropped the read, so every request-error in this deployment goes unrecorded
  // (#135 item 14). A present call that answers undefined stays silent below.
  if (typeof session !== 'object' || session === null || !('requestContext' in session)) {
    warnDrift(
      'atelier failure ledger: session.requestContext is missing; no request-error can be attributed to a route and no failure will be recorded (host shape drift)',
      new Error('missing session.requestContext'),
    )
    return
  }
  const route = session.requestContext?.()
  // No route ⇒ not attributable ⇒ not accounted (R2 §3.4); never fall back to
  // `agent.model.current()`, which names the next step's choice (07a §1.4).
  if (route === undefined) return
  const failure = payload.failure
  const request = requestOf(payload)
  const signal: FailureSignal = {
    route: { provider: route.provider, model: route.model },
    code: failure.code,
    ...failure.status === undefined ? {} : { status: failure.status },
    ...failure.providerRetryAfterMs === undefined ? {} : { providerRetryAfterMs: failure.providerRetryAfterMs },
    at,
    terminal: action === undefined,
    source: 'request-error',
    ...request === undefined ? {} : { request },
  }
  recorder.record(signal)
}

/** The request key of one dispatch; absent when the Agent exposes no identity. */
function requestOf(payload: RequestErrorPayload): FailureRequest | undefined {
  const sessionId = sessionIdOf(payload.agent)
  if (sessionId === undefined) return undefined
  return { sessionId, turn: payload.turn, step: payload.step }
}

/** The session id from the header, falling back to the Agent id (both are stable strings). */
function sessionIdOf(agent: HostAgent): string | undefined {
  const headerId = agent.session.header?.id
  if (typeof headerId === 'string' && headerId !== '') return headerId
  return agent.id !== '' ? agent.id : undefined
}

/** Wrap one model-call stream: pass every chunk through, record a terminal error finish. */
async function* wrapStream(
  stream: AsyncIterable<StreamChunk>,
  streamOptions: StreamOptions,
  recorder: FailureRecorder,
  clock: () => number,
  warn: (message: string, error: unknown) => void,
  warnDrift: (message: string, error: unknown) => void,
): AsyncIterable<StreamChunk> {
  for await (const chunk of stream) {
    const read = errorFinishOf(chunk)
    if (read?.kind === 'drift') {
      // The chunk claims to be an error finish but the failure facts are
      // unreadable: that is host shape drift, not ordinary traffic (#135
      // item 15). Ordinary chunks never reach this branch.
      warnDrift(
        `atelier failure ledger: error finish chunk has no usable failure code (drift: ${read.code}); the stream leg cannot record this failure (host shape drift)`,
        new Error(read.code),
      )
    } else if (read !== undefined) {
      const failure = read.failure
      try {
        recorder.record({
          route: { provider: streamOptions.provider, model: streamOptions.model },
          code: failure.code,
          ...failure.status === undefined ? {} : { status: failure.status },
          ...failure.providerRetryAfterMs === undefined ? {} : { providerRetryAfterMs: failure.providerRetryAfterMs },
          at: clock(),
          // Leg B cannot see llm-retry's decision: this stays an attempt.
          terminal: false,
          source: 'llm-stream',
        })
      } catch (error) {
        warn('atelier failure ledger: llm/stream recording failed', error)
      }
    }
    yield chunk
  }
}

/**
 * What one chunk says about failures: a recordable failure, a drift report for
 * an error finish whose facts are unreadable, or `undefined` for every other
 * chunk (aborted and non-error finishes included).
 *
 * The three-way answer is the point (#135 item 15): a two-way `undefined`
 * collapses "this chunk is not a failure" and "this chunk is a failure I can
 * no longer read", so a host rename would blind leg B without a word.
 */
type ErrorFinishRead =
  | { readonly kind: 'failure'; readonly failure: HostFailure }
  | { readonly kind: 'drift'; readonly code: ErrorFinishDriftCode }

/**
 * Which layer of the finish shape drifted. A code, not prose: these strings are
 * operator diagnostics, so they stay out of the copy vocabulary the i18n
 * ratchet counts (`detail` is a texty attribute name in this repo).
 */
type ErrorFinishDriftCode = 'failure-not-object' | 'code-not-string'

/** Read one chunk's error-finish shape, separating drift from ordinary traffic. */
function errorFinishOf(chunk: unknown): ErrorFinishRead | undefined {
  if (typeof chunk !== 'object' || chunk === null) return undefined
  const candidate = chunk as { readonly type?: unknown; readonly reason?: unknown }
  if (candidate.type !== 'finish') return undefined
  const reason = candidate.reason as { readonly kind?: unknown; readonly failure?: unknown } | undefined
  if (reason?.kind !== 'error') return undefined
  const failure = reason.failure as Partial<HostFailure> | undefined
  if (typeof failure !== 'object' || failure === null) {
    return { kind: 'drift', code: 'failure-not-object' }
  }
  if (typeof failure.code !== 'string' || failure.code === '') {
    return { kind: 'drift', code: 'code-not-string' }
  }
  return { kind: 'failure', failure: failure as HostFailure }
}

/** Forward the first warning only, so a persistent drift does not flood the log. */
function warnOnce(sink: (message: string, error: unknown) => void): (message: string, error: unknown) => void {
  let warned = false
  return (message, error) => {
    if (warned) return
    warned = true
    sink(message, error)
  }
}
