/**
 * Browser-safe pure group-selection client conversions (#305).
 *
 * Shared by the memory, HTTP and RPC adapters: request metadata extraction,
 * error-to-terminal-result conversion, stream state / accepted / committed
 * frame assembly, and report-shape predicates. Server-side request
 * normalization, planning, selection evaluation and write-kernel logic stay in
 * `src/control/model-group/`; transport error codes and requests stay in each
 * adapter.
 */
import { groupSelectionResultError } from './client-errors.ts'

import type { GroupSelectionOperation, GroupSelectionOperationKind } from '../model-group/group-operation.ts'
import type {
  GroupAvailabilityWriteReport,
  GroupSelectionRequest,
  GroupSelectionWriteReport,
} from '../model-group/group-write-contract.ts'
import type {
  GroupSelectionAcceptedFrame,
  GroupSelectionCommittedFrame,
  GroupSelectionStateFrame,
  GroupSelectionTerminalResult,
} from './group-selection-frames.ts'
import type { WriteRejection, WriteReport } from '../write-kernel/write-contract.ts'

type JsonRecord = Record<string, unknown>

function isRecord(value: unknown): value is JsonRecord {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

/** Echo metadata carried by client-synthesised group-selection stream frames. */
export interface GroupSelectionMeta {
  readonly group: string
  readonly layer: string
  readonly operation: GroupSelectionOperationKind
  readonly entry?: string | undefined
}

/** Structural request shape accepted by the shared metadata extractor. */
export interface GroupSelectionMetaSource {
  readonly group: string
  readonly layer: string
  readonly operation: GroupSelectionOperation
  readonly entry?: string | undefined
}

/** Extract the normalized echo metadata from a string or object operation request. */
export function groupSelectionMetaOf(request: GroupSelectionMetaSource | GroupSelectionRequest): GroupSelectionMeta {
  const operation = typeof request.operation === 'string'
    ? request.operation
    : request.operation.kind
  const innerEntry = request.operation !== null && typeof request.operation === 'object'
    ? request.operation.entry
    : undefined
  const entry = innerEntry ?? request.entry
  return {
    group: request.group,
    layer: request.layer,
    operation,
    ...(entry === undefined ? {} : { entry }),
  }
}

/** Error-like transport failure mapped onto the shared group-selection terminal result. */
export interface GroupSelectionErrorLike {
  readonly code: string
  readonly message: string
  readonly rejections?: readonly WriteRejection[] | undefined
  readonly report?: WriteReport | undefined
}

/** Convert one client error into the terminal result and any embedded group-selection report. */
export function groupSelectionErrorResultOf(error: GroupSelectionErrorLike): {
  readonly result: GroupSelectionTerminalResult
  readonly report?: GroupSelectionWriteReport | undefined
} {
  const report = error.report !== undefined && isGroupSelectionReport(error.report) ? error.report : undefined
  const withReport = report === undefined ? {} : { report }
  if (error.code === 'stale-plan') return { result: { kind: 'stale-plan' }, ...withReport }
  if (error.code === 'edit-rejected') {
    return { result: { kind: 'plan-rejected', rejections: error.rejections ?? [] }, ...withReport }
  }
  if (report !== undefined) return { result: { kind: 'report', report }, report }
  return { result: { kind: 'error', code: error.code, message: error.message } }
}

/** Inputs of one client-built group-selection state frame. */
export interface GroupSelectionStateFrameInput {
  readonly cwd: string | null
  readonly meta: GroupSelectionMeta
  readonly result: GroupSelectionTerminalResult
  readonly report?: GroupSelectionWriteReport | undefined
  readonly error?: { readonly code: string; readonly message: string } | undefined
}

/** Assemble one terminal state frame from a report / rejection / error result. */
export function groupSelectionStateFrameOf(input: GroupSelectionStateFrameInput): GroupSelectionStateFrame {
  const { cwd, meta, result } = input
  const report = input.report ?? (result.kind === 'report' ? result.report : undefined)
  const derivedError = result.kind === 'error'
    ? { code: result.code, message: result.message }
    : failureOf(result)
  const error = input.error ?? derivedError
  return {
    kind: 'state',
    cwd,
    ...meta,
    result,
    ...(report === undefined ? {} : { report }),
    ...(report?.selection === undefined ? {} : { selection: report.selection }),
    ...(report?.resolution === undefined ? {} : { resolution: report.resolution }),
    ...(report?.unchanged === undefined ? {} : { unchanged: true }),
    ...(error === undefined ? {} : { error }),
  }
}

function failureOf(result: Exclude<GroupSelectionTerminalResult, { readonly kind: 'error' }>): { readonly code: string; readonly message: string } | undefined {
  const failure = groupSelectionResultError(result)
  return failure === undefined ? undefined : { code: failure.code, message: failure.message }
}

/** Inputs of one client-built accepted frame. */
export interface GroupSelectionAcceptedFrameInput {
  readonly cwd: string | null
  readonly meta: GroupSelectionMeta
  readonly base?: string | undefined
}

/** Assemble one accepted frame before any write happens. */
export function groupSelectionAcceptedFrameOf(input: GroupSelectionAcceptedFrameInput): GroupSelectionAcceptedFrame {
  return {
    kind: 'accepted',
    cwd: input.cwd,
    ...input.meta,
    ...(input.base === undefined ? {} : { base: input.base }),
  }
}

/** Inputs of one client-built committed frame. */
export interface GroupSelectionCommittedFrameInput {
  readonly cwd: string | null
  readonly meta: GroupSelectionMeta
  readonly report: GroupSelectionWriteReport
}

/** Assemble one committed frame after a changed write. */
export function groupSelectionCommittedFrameOf(input: GroupSelectionCommittedFrameInput): GroupSelectionCommittedFrame {
  return {
    kind: 'committed',
    cwd: input.cwd,
    ...input.meta,
    report: input.report,
  }
}

/** Shape problem of a candidate group-selection report, in the shared validation order. */
export type GroupSelectionReportShapeProblem =
  | 'not-object'
  | 'missing-meta'
  | 'missing-outcome'
  | 'missing-write-state'
  | 'missing-changed'
  | 'missing-results-digests'
  | 'missing-diagnostics'

/** Return the first missing or malformed group-selection report field, if any. */
export function groupSelectionReportShapeProblem(value: unknown): GroupSelectionReportShapeProblem | undefined {
  if (!isRecord(value)) return 'not-object'
  if (typeof value['group'] !== 'string' || typeof value['layer'] !== 'string' || typeof value['operation'] !== 'string') {
    return 'missing-meta'
  }
  if (typeof value['outcome'] !== 'string') return 'missing-outcome'
  if (typeof value['writeState'] !== 'string') return 'missing-write-state'
  if (typeof value['changed'] !== 'boolean') return 'missing-changed'
  if (!Array.isArray(value['results']) || !Array.isArray(value['digests'])) return 'missing-results-digests'
  if (!Array.isArray(value['diagnostics'])) return 'missing-diagnostics'
  return undefined
}

/** Loose predicate for an embedded group-selection report (group / outcome / results). */
export function isGroupSelectionReport(value: unknown): value is GroupSelectionWriteReport {
  return isRecord(value)
    && typeof value['group'] === 'string'
    && typeof value['outcome'] === 'string'
    && Array.isArray(value['results'])
}

/** Full report-shape predicate shared by the transport adapters. */
export function isValidGroupSelectionReport(value: GroupSelectionWriteReport): boolean {
  return groupSelectionReportShapeProblem(value) === undefined
}

/** Shape problem of a candidate group-availability report. */
export type GroupAvailabilityReportShapeProblem =
  | { readonly kind: 'not-object' }
  | { readonly kind: 'missing-group' }
  | { readonly kind: 'invalid-action' }
  | { readonly kind: 'missing-results' }
  | { readonly kind: 'missing-digests' }
  | { readonly kind: 'missing-skipped' }
  | { readonly kind: 'invalid-skipped'; readonly index: number }
  | { readonly kind: 'invalid-unchanged' }

/** Return the first missing or malformed group-availability report field, if any. */
export function groupAvailabilityReportShapeProblem(value: unknown): GroupAvailabilityReportShapeProblem | undefined {
  if (!isRecord(value)) return { kind: 'not-object' }
  if (typeof value['group'] !== 'string') return { kind: 'missing-group' }
  const action = value['action']
  if (action !== 'open' && action !== 'close') return { kind: 'invalid-action' }
  if (!Array.isArray(value['results'])) return { kind: 'missing-results' }
  if (!Array.isArray(value['digests'])) return { kind: 'missing-digests' }
  if (!Array.isArray(value['skipped'])) return { kind: 'missing-skipped' }
  for (const [index, raw] of value['skipped'].entries()) {
    if (!isRecord(raw) || typeof raw['name'] !== 'string' || (raw['reason'] !== 'built-in' && raw['reason'] !== 'missing-path')) {
      return { kind: 'invalid-skipped', index }
    }
  }
  if (value['unchanged'] !== undefined && value['unchanged'] !== true) return { kind: 'invalid-unchanged' }
  return undefined
}

/** Full report-shape predicate for group-availability reports. */
export function isGroupAvailabilityReport(value: unknown): value is GroupAvailabilityWriteReport {
  return groupAvailabilityReportShapeProblem(value) === undefined
}
