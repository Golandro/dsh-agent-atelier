/**
 * Wire-facing control client contract — errors, status helpers, and the
 * mutation marker header — browser-safe by construction: no `node:*` import
 * and no runtime dependency outside this package, so the browser bundle can
 * share the exact class the in-memory adapter throws and the exact marker
 * value the host wire enforces.
 */
import type {
  GroupAvailabilityApplyResult,
  GroupAvailabilityWriteReport,
  GroupSelectionApplyResult,
  GroupSelectionWriteReport,
} from '../model-group/group-write-contract.ts'
import type { WriteFailure, WriteRejection, WriteReport, WriteResult } from '../write-kernel/write-contract.ts'

/** Mutation marker header; browser clients must send it (CSRF defence in depth). */
export const CLIENT_MARKER_HEADER = 'x-dsh-agent-atelier'

/** The only accepted marker value. */
export const CLIENT_MARKER_VALUE = '1'

/** A non-2xx control call, with the wire status and whatever report came with it. */
export class ControlClientError extends Error {
  readonly status: number
  readonly code: string
  readonly rejections: readonly WriteRejection[] | undefined
  readonly report: WriteReport | undefined
  readonly cwd: string | null | undefined

  constructor(
    status: number,
    code: string,
    message: string,
    extra: {
      readonly rejections?: readonly WriteRejection[] | undefined
      readonly report?: WriteReport | undefined
      readonly cwd?: string | null | undefined
    } = {},
  ) {
    super(message)
    this.name = 'ControlClientError'
    this.status = status
    this.code = code
    this.rejections = extra.rejections
    this.report = extra.report
    this.cwd = extra.cwd
  }
}

/** Thrown when a compose names an agent no discovery root knows; both adapters map it to 404/`not-found`. */
export class UnknownAgentError extends Error {
  constructor(agentName: string) {
    super(`unknown agent: "${agentName}"`)
    this.name = 'UnknownAgentError'
  }
}

/** Thrown when a registry resource or chunk slot does not exist; both faces map it to 404/`not-found`. */
export class ResourceNotFoundError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'ResourceNotFoundError'
  }
}

/** Envelope-level refusal of a resource write request (400 `invalid-request`); never a WriteRejection. */
export class InvalidWriteRequestError extends Error {
  readonly code = 'invalid-request' as const

  constructor(message: string) {
    super(message)
    this.name = 'InvalidWriteRequestError'
  }
}

/** An abort that both browser `fetch` and the memory adapter can raise. */
export function abortError(): Error {
  const error = new Error('The operation was aborted')
  error.name = 'AbortError'
  return error
}

/** Throw the shared abort error when the caller already cancelled. */
export function throwIfAborted(signal: AbortSignal | undefined): void {
  if (signal?.aborted === true) throw abortError()
}

/** Whether a thrown value is the abort both browser `fetch` and the memory adapter raise. */
export function isAbortError(error: unknown): boolean {
  return error instanceof Error && error.name === 'AbortError'
}

/** One-line message of an unknown thrown value, for result rows that never throw. */
export function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

/** Folded status/code/message of one write report, shared by REST, RPC and the client adapters. */
export interface WriteReportFold {
  readonly status: 200 | 404 | 409 | 500
  /** `undefined` only for the all-success 200 answer. */
  readonly code: 'conflict' | 'read-only' | 'not-found' | 'internal' | undefined
  readonly message: string | undefined
  /** Deciding failure row in report order (the first failure of the deciding severity layer). */
  readonly failure: Extract<WriteResult, { ok: false }> | undefined
}

/**
 * The single state-folding helper (#227/#228). Global severity order:
 * any `conflict`/`read-only` → 409 (preferring `conflict`), else any
 * `not-found` → 404, else any `invalid-content`/`invalid-edit`/`io-error` →
 * 500 internal, else 200. The message comes from the first failure row in
 * report order within that deciding layer, not from the first failure overall.
 */
export function foldWriteReport(report: WriteReport): WriteReportFold {
  const failures: Extract<WriteResult, { ok: false }>[] = []
  for (const result of report.results) {
    if (!result.ok) failures.push(result)
  }
  return foldFailureRows(failures)
}

interface FoldableFailure {
  readonly ok: false
  readonly file: string | undefined
  readonly code: WriteFailure['code']
  readonly message: string
  readonly messageKey?: WriteFailure['messageKey']
  readonly params?: WriteFailure['params']
  readonly editIndices?: WriteFailure['editIndices']
}

/** Shared global-severity folding over an ordered failure list (write reports and group reports). */
function foldFailureRows(failures: readonly FoldableFailure[]): WriteReportFold {
  if (failures.length === 0) return { status: 200, code: undefined, message: undefined, failure: undefined }
  const conflict = failures.find((failure) => failure.code === 'conflict')
  const readOnly = failures.find((failure) => failure.code === 'read-only')
  if (conflict !== undefined) return { status: 409, code: 'conflict', message: conflict.message, failure: conflict }
  if (readOnly !== undefined) return { status: 409, code: 'read-only', message: readOnly.message, failure: readOnly }
  const notFound = failures.find((failure) => failure.code === 'not-found')
  if (notFound !== undefined) return { status: 404, code: 'not-found', message: notFound.message, failure: notFound }
  const internal = failures[0]
  /* v8 ignore next -- failures is non-empty here and every non-409/404 code is internal. */
  if (internal === undefined) return { status: 500, code: 'internal', message: undefined, failure: undefined }
  return { status: 500, code: 'internal', message: internal.message, failure: internal }
}

/** Map one policy-manager outcome onto the shared failure severity vocabulary. */
function managerOutcomeFailure(report: GroupSelectionWriteReport): FoldableFailure | undefined {
  if (report.outcome === 'ok') return undefined
  const message = report.message ?? `policy manager outcome: ${report.outcome}`
  const failureCode: WriteFailure['code'] = report.outcome === 'read-only'
    || report.outcome === 'unlinked'
    || report.outcome === 'host-owned'
    || report.outcome === 'capability-missing'
    ? 'read-only'
    : report.outcome === 'not-found'
      ? 'not-found'
      : 'io-error'
  return { ok: false, file: undefined, code: failureCode, message }
}

/**
 * Fold a group-selection write report (#265) with the same severity priority
 * as {@link foldWriteReport}: local per-file failures first, then the policy
 * manager's own outcome vocabulary. A manager failure never fabricates a local
 * `WriteResult` row; the shared fold turns it into the canonical status/code.
 */
export function foldGroupSelectionReport(report: GroupSelectionWriteReport): WriteReportFold {
  const failures: FoldableFailure[] = []
  for (const result of report.results) {
    if (!result.ok) failures.push(result)
  }
  const managerFailure = managerOutcomeFailure(report)
  if (managerFailure !== undefined) failures.push(managerFailure)
  return foldFailureRows(failures)
}

/** Throw the deciding group-selection failure as the wire-shaped client error. */
export function groupSelectionReportOrThrow(report: GroupSelectionWriteReport): GroupSelectionWriteReport {
  const fold = foldGroupSelectionReport(report)
  if (fold.status === 200) return report
  throw new ControlClientError(fold.status, fold.code ?? 'internal', fold.message ?? 'group selection write failed', { report })
}

/** Resolve one domain apply result to its success report or the shared client error. */
export function groupSelectionResultError(result: GroupSelectionApplyResult): ControlClientError | undefined {
  if (result.kind === 'stale-plan') {
    return new ControlClientError(409, 'stale-plan', 'group selection plan base is stale')
  }
  if (result.kind === 'plan-rejected') {
    return new ControlClientError(400, 'edit-rejected', result.rejections[0]?.message ?? 'group selection rejected', {
      rejections: result.rejections,
    })
  }
  const fold = foldGroupSelectionReport(result.report)
  if (fold.status === 200) return undefined
  return new ControlClientError(fold.status, fold.code ?? 'internal', fold.message ?? 'group selection write failed', {
    report: result.report,
  })
}

/** Resolve one domain apply result to its success report or the shared client error. */
export function groupSelectionResultOrThrow(result: GroupSelectionApplyResult): GroupSelectionWriteReport {
  const error = groupSelectionResultError(result)
  if (error !== undefined) throw error
  return (result as Extract<GroupSelectionApplyResult, { readonly kind: 'report' }>).report
}

/**
 * Resolve one group-availability apply result (#266 / #269) to its success
 * report or the shared wire-shaped client error (plan rejection or folded
 * write-stage failure report).
 */
export function groupAvailabilityResultOrThrow(result: GroupAvailabilityApplyResult): GroupAvailabilityWriteReport {
  if (result.kind === 'plan-rejected') {
    throw new ControlClientError(400, 'edit-rejected', result.rejections[0]?.message ?? 'group availability rejected', {
      rejections: result.rejections,
    })
  }
  const fold = foldWriteReport(result.report)
  if (fold.status !== 200) {
    throw new ControlClientError(fold.status, fold.code ?? 'internal', fold.message ?? 'group availability write failed', {
      report: result.report,
    })
  }
  return result.report
}

/** Throw the deciding failure row of a report as the wire-shaped client error. */
export function reportOrThrow(report: WriteReport): WriteReport {
  const fold = foldWriteReport(report)
  if (fold.status === 200) return report
  throw new ControlClientError(fold.status, fold.code ?? 'internal', fold.message ?? 'write failed', { report })
}

/** Map a compose failure onto the wire-shaped error the HTTP adapter produces. */
export function composeError(error: unknown): ControlClientError {
  const message = errorMessage(error)
  const unknown = error instanceof UnknownAgentError || error instanceof ResourceNotFoundError
  return new ControlClientError(unknown ? 404 : 500, unknown ? 'not-found' : 'internal', message)
}

/** Maps any post-write internal failure onto the shared 500 client error. */
export function writeInternalError(error: unknown): ControlClientError {
  if (error instanceof ControlClientError) return error
  return new ControlClientError(500, 'internal', errorMessage(error))
}

/** Map resource-write domain failures onto the shared client error vocabulary. */
export function resourceWriteError(error: unknown): ControlClientError {
  if (error instanceof ControlClientError) return error
  if (error instanceof InvalidWriteRequestError) return new ControlClientError(400, 'invalid-request', error.message)
  return new ControlClientError(500, 'internal', errorMessage(error))
}
