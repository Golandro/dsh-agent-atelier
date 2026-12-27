/**
 * Wire-facing control client contract — errors, status helpers, and the
 * mutation marker header — browser-safe by construction: no `node:*` import
 * and no runtime dependency outside this package, so the browser bundle can
 * share the exact class the in-memory adapter throws and the exact marker
 * value the host wire enforces.
 */
import type { WriteRejection, WriteReport, WriteResult } from './types.ts'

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

  constructor(
    status: number,
    code: string,
    message: string,
    extra: { readonly rejections?: readonly WriteRejection[] | undefined; readonly report?: WriteReport | undefined } = {},
  ) {
    super(message)
    this.name = 'ControlClientError'
    this.status = status
    this.code = code
    this.rejections = extra.rejections
    this.report = extra.report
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

/** Throw the deciding failure row of a report as the wire-shaped client error. */
export function reportOrThrow(report: WriteReport): WriteReport {
  const fold = foldWriteReport(report)
  if (fold.status === 200) return report
  throw new ControlClientError(fold.status, fold.code ?? 'internal', fold.message ?? 'write failed', { report })
}

/** Map a compose failure onto the wire-shaped error the HTTP adapter produces. */
export function composeError(error: unknown): ControlClientError {
  const message = errorMessage(error)
  const unknown = error instanceof UnknownAgentError
  return new ControlClientError(unknown ? 404 : 500, unknown ? 'not-found' : 'internal', message)
}
