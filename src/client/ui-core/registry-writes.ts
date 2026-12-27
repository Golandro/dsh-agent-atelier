/**
 * The single client-side registry write channel (#257 frontend switch).
 *
 * Every registry mutation the panel performs goes through this module; it now
 * drives the canonical single-entity resource write face (`planModelWrite` /
 * `applyModelWrite` and `planAliasWrite` / `applyAliasWrite`) instead of the
 * legacy `/registry` / `applyRegistryEdit` member: each edit is planned for
 * its model or alias resource, applied with the plan base, and folded back
 * into the UI's existing per-edit result rows. One post-write read-back runs
 * after a batch with at least one successful row. The write is abortable and
 * write failures stay data (only abort rejects).
 */
import { ControlClientError, errorMessage, isAbortError, throwIfAborted } from '../../control/client-errors.ts'

import type { RegistryEdit, ResourceWritePort, WriteFailureCode, WritePlan, WriteRejection } from '../../control/index.ts'
import type { RegistryWriteFailureCode, RegistryWriteOutcome, RegistryWriteRow } from '../../dsh/client/chunk-contracts.ts'

/** One batch's scope and cancellation. */
export interface RegistryWriteCallOptions {
  /** Workspace whose project layer the edits target; absent means user-global. */
  readonly cwd?: string | undefined
  /** Cancels the whole batch, including its post-write read-back. */
  readonly signal: AbortSignal
}

/** The canonical resource write operations plus the one post-write reload. */
export interface RegistryWriteDependencies {
  readonly planModelWrite: ResourceWritePort['planModelWrite']
  readonly applyModelWrite: ResourceWritePort['applyModelWrite']
  readonly planAliasWrite: ResourceWritePort['planAliasWrite']
  readonly applyAliasWrite: ResourceWritePort['applyAliasWrite']
  /**
   * The one post-write read-back. The page binds it to the invalidate:false
   * branch of its single reload and advances the page `refreshKey` only when
   * it resolves.
   */
  reloadAfterWrite(options: {
    readonly cwd?: string | undefined
    readonly signal: AbortSignal
  }): Promise<void>
}

/** One writer instance is one write channel with one in-flight batch. */
export interface RegistryWriter {
  /** Run edits serially; write failures become outcome rows, abort rejects. */
  run(edits: readonly RegistryEdit[], options: RegistryWriteCallOptions): Promise<RegistryWriteOutcome>
  /** Whether a batch is currently in flight (the page mirrors this for its busy prop). */
  isBusy(): boolean
}

/** A second submission's answer: the writer sent nothing. */
export const REGISTRY_WRITE_BUSY: RegistryWriteOutcome = {
  status: 'busy',
  rows: [],
  changedCount: 0,
}

/** Create the registry write channel over the resource write face and the page reload. */
export function createRegistryWriter(dependencies: RegistryWriteDependencies): RegistryWriter {
  let inFlight = false

  return {
    isBusy: () => inFlight,
    async run(edits, options) {
      if (inFlight) return REGISTRY_WRITE_BUSY

      inFlight = true
      try {
        throwIfAborted(options.signal)
        if (edits.length === 0) return { status: 'ok', rows: [], changedCount: 0 }

        const rows: RegistryWriteRow[] = []
        let changedCount = 0
        for (const [editIndex, edit] of edits.entries()) {
          throwIfAborted(options.signal)
          const editRows = await applyOne(dependencies, edit, editIndex, options)
          rows.push(...editRows)
          changedCount += editRows.filter((row) => row.ok).length
        }

        if (changedCount === 0) return { status: 'failed', rows, changedCount: 0 }
        throwIfAborted(options.signal)
        return await reloadAndCollect(dependencies, rows, changedCount, changedCount === rows.length, options)
      } finally {
        inFlight = false
      }
    },
  }
}

/** One edit's target resource: model or alias name from the edit itself. */
function targetOfEdit(edit: RegistryEdit): { readonly kind: 'model' | 'alias'; readonly name: string } {
  switch (edit.kind) {
    case 'setAvailable':
    case 'setSysPrompt':
    case 'setModelGroup':
    case 'addModel':
    case 'deleteModel':
      return { kind: 'model', name: edit.modelName }
    case 'remapAlias':
    case 'addAlias':
    case 'deleteAlias':
      return { kind: 'alias', name: edit.alias }
  }
}

/** Plan one edit, surface its rejections as rows, otherwise apply it with the plan base. */
async function applyOne(
  dependencies: RegistryWriteDependencies,
  edit: RegistryEdit,
  editIndex: number,
  options: RegistryWriteCallOptions,
): Promise<readonly RegistryWriteRow[]> {
  const target = targetOfEdit(edit)
  const call = { cwd: options.cwd, signal: options.signal }
  try {
    const plan: WritePlan = target.kind === 'model'
      ? await dependencies.planModelWrite(target.name, [edit], call)
      : await dependencies.planAliasWrite(target.name, [edit], call)
    throwIfAborted(options.signal)
    if (plan.rejections.length > 0) {
      return plan.rejections.map((rejection) => rowFromRejection(rejection, editIndex))
    }
    const writeOptions = plan.base === undefined ? call : { ...call, base: plan.base }
    const outcome = target.kind === 'model'
      ? await dependencies.applyModelWrite(target.name, [edit], writeOptions)
      : await dependencies.applyAliasWrite(target.name, [edit], writeOptions)
    const file = (outcome.resource as { readonly path?: string } | undefined)?.path ?? plan.entries[0]?.file ?? ''
    return [{ ok: true, editIndex, file, ...(outcome.unchanged ? { unchanged: true as const } : {}) }]
  } catch (error) {
    if (isAbortError(error)) throw error
    return await failureRows(error, editIndex)
  }
}

/** The one post-write read-back; a failure is data, an abort is not. */
async function reloadAndCollect(
  dependencies: RegistryWriteDependencies,
  rows: readonly RegistryWriteRow[],
  changedCount: number,
  allEditsSucceeded: boolean,
  options: RegistryWriteCallOptions,
): Promise<RegistryWriteOutcome> {
  const status = allEditsSucceeded ? 'ok' : 'partial'
  try {
    await dependencies.reloadAfterWrite({
      cwd: options.cwd,
      signal: options.signal,
    })
    return { status, rows, changedCount }
  } catch (error) {
    if (isAbortError(error)) throw error
    return { status, rows, changedCount, reloadError: errorMessage(error) }
  }
}

function rowFromRejection(rejection: WriteRejection, editIndex: number): RegistryWriteRow {
  return {
    ok: false,
    editIndex,
    file: rejection.file,
    code: rejection.code as WriteFailureCode,
    message: rejection.message,
    ...(rejection.messageKey === undefined ? {} : { messageKey: rejection.messageKey }),
    ...(rejection.params === undefined ? {} : { params: rejection.params }),
  }
}

/** Map one non-2xx resource write failure into UI result rows. */
async function failureRows(error: unknown, editIndex: number): Promise<readonly RegistryWriteRow[]> {
  if (error instanceof ControlClientError) {
    if (error.rejections !== undefined) {
      return error.rejections.map((rejection) => rowFromRejection(rejection, editIndex))
    }
    if (error.report !== undefined) {
      const failures = reportFailures(error.report, editIndex)
      if (failures.length > 0) return failures
    }
    return [{
      ok: false,
      editIndex,
      file: undefined,
      code: codeForStatus(error.status),
      message: error.message,
    }]
  }
  return [{
    ok: false,
    editIndex,
    file: undefined,
    code: 'network',
    message: errorMessage(error),
  }]
}

/** Only failed report rows survive a non-2xx; a non-2xx cannot have written ok rows. */
function reportFailures(report: NonNullable<ControlClientError['report']>, editIndex: number): readonly RegistryWriteRow[] {
  return report.results
    .map((result) => rowFromResult(result, editIndex))
    .filter((row) => !row.ok)
}

function rowFromResult(result: NonNullable<ControlClientError['report']>['results'][number], editIndex: number): RegistryWriteRow {
  if (result.ok) return { ok: true, editIndex, file: result.file }
  return {
    ok: false,
    editIndex,
    file: result.file,
    code: result.code,
    message: result.message,
    ...(result.messageKey === undefined ? {} : { messageKey: result.messageKey }),
    ...(result.params === undefined ? {} : { params: result.params }),
  }
}

/**
 * The only status-to-code fallback the UI vocabulary has. 400 is the request
 * envelope (never a report row), 403/413/415 are protocol misuse a first-party
 * client cannot produce; all three mean "the edit was refused before landing".
 */
function codeForStatus(status: number): RegistryWriteFailureCode {
  switch (status) {
    case 404:
      return 'not-found'
    case 409:
      return 'conflict'
    case 400:
    case 403:
    case 413:
    case 415:
      return 'invalid-edit'
    default:
      return 'io-error'
  }
}
