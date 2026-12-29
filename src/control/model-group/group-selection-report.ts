/**
 * Group-selection reports, manager-result interpretation and post-write
 * report assembly (#265 / #296 / #309).
 */
import { currentSelectionOf } from './group-selection-write.ts'
import { groupSelectionResourceOf, managerOperationOf } from './group-protocol.ts'

import type {
  GroupSelectionResolution,
  GroupSelectionWriteResult,
  ManagementDiagnostic,
  PolicyManagerOutcome,
  PolicyManagerResult,
} from '../../contract/index.ts'
import type { WriteResult } from '../write-kernel/index.ts'
import type { GroupSelectionWriteReport } from './group-write-contract.ts'
import type { GroupSelectionWriteContext } from './group-selection-context.ts'
import type { GroupSelectionOperationKind } from './group-operation.ts'
import type { NormalizedGroupSelectionRequest } from './group-selection-write.ts'

/** Inputs of one group-selection write report assembled from a manager answer. */
export interface GroupSelectionReportInput {
  readonly localManager: boolean
  readonly group: string
  readonly layer: string
  readonly operation: GroupSelectionOperationKind
  readonly outcome: PolicyManagerOutcome
  readonly managerId?: string | undefined
  readonly changed: boolean
  readonly writeState: GroupSelectionWriteReport['writeState']
  readonly path?: string | undefined
  readonly diagnostics: readonly ManagementDiagnostic[]
  readonly selection?: GroupSelectionResolution | undefined
  readonly effectiveMembers?: readonly string[] | undefined
  readonly message?: string | undefined
  readonly unchanged?: boolean | undefined
}

/** Build one group-selection report from a manager result (local rows only when a real path exists). */
export function groupSelectionReportOf(input: GroupSelectionReportInput): GroupSelectionWriteReport {
  const results: WriteResult[] = []
  const localPath = input.localManager
    ? input.path ?? (input.outcome === 'ok'
      ? undefined
      : input.diagnostics.find((diagnostic) => typeof diagnostic.path === 'string')?.path)
    : undefined
  if (localPath !== undefined && input.outcome === 'ok') {
    results.push({
      ok: true,
      file: localPath,
      ...(input.changed ? {} : { unchanged: true as const }),
    })
  } else if (localPath !== undefined) {
    const code: Extract<WriteResult, { ok: false }>['code'] = input.outcome === 'read-only'
      ? 'read-only'
      : input.outcome === 'not-found'
        ? 'not-found'
        : input.outcome === 'corrupt' || input.outcome === 'invalid-input'
          ? 'invalid-content'
          : 'io-error'
    const messageKey: Extract<WriteResult, { ok: false }>['messageKey'] = input.outcome === 'read-only'
      ? 'diagnostic.write.readOnly.notUserEditable'
      : input.outcome === 'not-found'
        ? 'diagnostic.write.notFound.groupStateMissing'
        : input.outcome === 'corrupt' || input.outcome === 'invalid-input'
          ? 'diagnostic.write.corruptGroupState'
          : 'diagnostic.write.managerFailure'
    results.push({
      ok: false,
      file: localPath,
      code,
      message: input.message ?? String(input.outcome),
      messageKey,
    })
  }
  const selection = input.selection === undefined || input.operation === 'deleteGroupState'
    ? undefined
    : currentSelectionOf(input.selection)
  return {
    kind: 'report',
    group: input.group,
    layer: input.layer,
    operation: input.operation,
    outcome: input.outcome,
    ...(input.managerId === undefined ? {} : { managerId: input.managerId }),
    ...(input.message === undefined ? {} : { message: input.message }),
    changed: input.changed,
    writeState: input.writeState,
    diagnostics: input.diagnostics,
    results,
    digests: [],
    ...(selection === undefined ? {} : { selection }),
    ...(input.effectiveMembers === undefined ? {} : { effectiveMembers: input.effectiveMembers }),
    ...(input.selection === undefined ? {} : { resolution: input.selection }),
    ...(localPath === undefined ? {} : { path: localPath }),
    ...(input.unchanged === true ? { unchanged: true as const } : {}),
  }
}

/** Report for an unchanged group-selection plan that never invokes the manager. */
export function groupSelectionPlanUnchangedReportOf(built: GroupSelectionWriteContext): GroupSelectionWriteReport {
  const managerId = built.manager?.id ?? built.ownership?.managerId
  return groupSelectionReportOf({
    localManager: built.localManager,
    group: built.normalized.group,
    layer: built.normalized.layer,
    operation: built.normalized.operation,
    outcome: 'ok',
    ...(managerId === undefined ? {} : { managerId }),
    changed: false,
    writeState: 'unchanged',
    ...(built.layer?.path === undefined ? {} : { path: built.layer.path }),
    diagnostics: [],
    ...(built.resolution === undefined ? {} : { selection: built.resolution }),
    effectiveMembers: built.plan.effectiveMembers,
    unchanged: true,
  })
}

/** Input of the domain interpretation of one policy-manager write result. */
export interface GroupSelectionManagerResultInput {
  readonly result: PolicyManagerResult<GroupSelectionWriteResult>
  readonly normalized: NormalizedGroupSelectionRequest
  readonly localManager: boolean
  readonly managerId?: string | undefined
  readonly resourceScope: 'project' | 'user'
  readonly effectiveMembers: readonly string[]
  readonly hasTargetSelection: boolean
  readonly resolution?: GroupSelectionResolution | undefined
  /** Target layer path known before the manager call (also invalidated on any manager invocation). */
  readonly layerPath?: string | undefined
}

/** Either an already-final dataized report, or the changed facts needed for post-write read. */
export type GroupSelectionManagerInterpretation =
  | {
      readonly kind: 'report'
      readonly report: GroupSelectionWriteReport
      readonly affectedPaths: readonly string[]
    }
  | {
      readonly kind: 'changed'
      readonly path?: string | undefined
      readonly diagnostics: readonly ManagementDiagnostic[]
      readonly affectedPaths: readonly string[]
    }

/**
 * Interpret one manager write result: malformed ok values become unknown-result
 * diagnostics, non-ok outcomes build the report from the manager answer, and a
 * real change returns the facts the core uses for the authoritative post-write
 * read / report. Never throws.
 */
export function interpretGroupSelectionManagerResult(input: GroupSelectionManagerResultInput): GroupSelectionManagerInterpretation {
  const {
    result,
    normalized,
    localManager,
    managerId,
    resourceScope,
    effectiveMembers,
    hasTargetSelection,
    resolution,
    layerPath,
  } = input
  const affectedPaths = new Set<string>()
  if (layerPath !== undefined) affectedPaths.add(layerPath)
  const rawValue: unknown = result.value
  if (typeof rawValue === 'object' && rawValue !== null && typeof (rawValue as { path?: unknown }).path === 'string') {
    affectedPaths.add((rawValue as { path: string }).path)
  }
  const affected = [...affectedPaths]
  let outcome = result.outcome
  const diagnostics = [...(result.diagnostics ?? [])]
  let value: GroupSelectionWriteResult | undefined = result.value
  if (outcome === 'ok' && (typeof value !== 'object' || value === null || typeof value.changed !== 'boolean')) {
    outcome = 'unknown'
    value = undefined
    diagnostics.push({
      code: 'unknown-result',
      resource: groupSelectionResourceOf(normalized.group, resourceScope),
      ...(managerId === undefined ? {} : { managerId }),
      operation: managerOperationOf(normalized.operation),
    })
  }
  if (outcome !== 'ok' || value === undefined) {
    const writeState = outcome === 'failure' || outcome === 'unknown' ? 'unknown' : 'not-written'
    const failurePath = value !== undefined && typeof value === 'object' && value !== null && typeof value.path === 'string'
      ? value.path
      : undefined
    const report = groupSelectionReportOf({
      localManager,
      group: normalized.group,
      layer: normalized.layer,
      operation: normalized.operation,
      outcome,
      ...(managerId === undefined ? {} : { managerId }),
      changed: false,
      writeState,
      ...(failurePath === undefined ? {} : { path: failurePath }),
      diagnostics,
    })
    return { kind: 'report', report, affectedPaths: affected }
  }
  if (value.changed !== true) {
    const path = value.path
    const report = groupSelectionReportOf({
      localManager,
      group: normalized.group,
      layer: normalized.layer,
      operation: normalized.operation,
      outcome: 'ok',
      ...(managerId === undefined ? {} : { managerId }),
      changed: false,
      writeState: 'unchanged',
      ...(path === undefined ? {} : { path }),
      diagnostics,
      ...(hasTargetSelection && resolution !== undefined ? { selection: resolution } : {}),
      effectiveMembers,
      unchanged: true,
    })
    return { kind: 'report', report, affectedPaths: affected }
  }
  return {
    kind: 'changed',
    ...(value.path === undefined ? {} : { path: value.path }),
    diagnostics,
    affectedPaths: affected,
  }
}

/** Validate the one authoritative post-write resolution (throws on contract violation). */
export function requireAuthoritativeGroupSelectionResolution(resolution: GroupSelectionResolution): void {
  if (resolution.status !== 'resolved') {
    throw new Error('authoritative read returned status "' + resolution.status + '"')
  }
  if (resolution.diagnostics.some((diagnostic) => diagnostic.code === 'unavailable-layer')) {
    throw new Error('authoritative read reported an unavailable layer')
  }
}

/** Build the changed report after the core's authoritative post-write read. */
export function groupSelectionWrittenReportOf(input: {
  readonly built: GroupSelectionWriteContext
  readonly resolution: GroupSelectionResolution
  readonly effectiveMembers: readonly string[]
  readonly managerId?: string | undefined
  readonly path?: string | undefined
  readonly diagnostics: readonly ManagementDiagnostic[]
}): GroupSelectionWriteReport {
  const { built, resolution, effectiveMembers, managerId, path, diagnostics } = input
  return groupSelectionReportOf({
    localManager: built.localManager,
    group: built.normalized.group,
    layer: built.normalized.layer,
    operation: built.normalized.operation,
    outcome: 'ok',
    ...(managerId === undefined ? {} : { managerId }),
    changed: true,
    writeState: 'written',
    ...(path === undefined ? {} : { path }),
    diagnostics,
    selection: resolution,
    effectiveMembers,
  })
}
