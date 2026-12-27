/**
 * The client-facing control port (ticket 12): the operations a settings page
 * consumes, projected as edits-in / reports-out instead of the host-side
 * `plan(doc, edits)` / `commit(plan)` pair a server holds.
 *
 * Three adapters implement this one interface — the in-memory adapter over the
 * control core (tests, demos), the browser HTTP adapter and the RPC adapter —
 * so ticket 13's adapter contract suite can run the same spec against all
 * three. Error behaviour is part of the interface: failed commits and registry
 * edits reject with
 * {@link ControlClientError} carrying the wire status and the per-file report,
 * and an aborted call rejects with an `AbortError`.
 */
import { planDirtyEdits, type ControlCore } from './core.ts'
import {
  composeError,
  ControlClientError,
  errorMessage,
  groupSelectionResultError,
  groupSelectionResultOrThrow,
  InvalidWriteRequestError,
  isAbortError,
  reportOrThrow,
  throwIfAborted,
} from './client-errors.ts'
import { normalizeEndpointCwd } from './endpoint.ts'
import { normalizeGroupSelectionRequest } from './group-selection-write.ts'

import type { AgentChainReport } from './session.ts'
import type { PromptPreviewView } from '../contract/index.ts'
import type { PromptPreviewPort } from './preview.ts'
import type { ReadTokenCapableControlClient } from './read-token-port.ts'
import type { GroupSelectionApplyOptions, GroupSelectionCapableControlClient } from './group-selection-port.ts'
import type {
  ComposedAgentDocument,
  ControlSnapshot,
  DocumentEdit,
  GroupSelectionOperationKind,
  GroupSelectionRequest,
  GroupSelectionStreamFrame,
  GroupSelectionWriteReport,
  RegistryEdit,
  WritePlan,
  WriteReport,
} from './types.ts'

/** Per-call options shared by both control client adapters. */
export interface ControlClientOptions {
  /** Workspace root the host should scan; the host default applies when omitted. */
  readonly cwd?: string | undefined
  /** Cancels an in-flight call (switching agents, closing the page, etc.). */
  readonly signal?: AbortSignal | undefined
}

/** The operations a settings view needs; implemented by memory and HTTP. */
export interface ControlClient {
  snapshot(options?: ControlClientOptions): Promise<ControlSnapshot>
  compose(agentName: string, options?: ControlClientOptions): Promise<ComposedAgentDocument>
  /** One agent's resolution report (ticket 58); a chain that ran out is data, never a 404. */
  chainReport(agentName: string, options?: ControlClientOptions): Promise<AgentChainReport>
  /**
   * Preview: the plan (including per-edit rejections) is data, never a write.
   * The target documents are chosen solely by `edits[].agentName`, through the
   * same shared `planDirtyEdits` projection `commit` uses (edits may span
   * agents); an edit for an unknown agent comes back as a `WritePlan.rejections`
   * entry, never as a 404 rejection.
   *
   * `agentName` is a compatibility placeholder retained for the frozen member
   * signature: adapters ignore it and it is slated for removal.
   */
  plan(agentName: string, edits: readonly DocumentEdit[], options?: ControlClientOptions): Promise<WritePlan>
  /** Commit dirty edits; rejects with `edit-rejected` when the plan refuses any edit. */
  commit(edits: readonly DocumentEdit[], options?: ControlClientOptions): Promise<WriteReport>
  applyRegistryEdit(edit: RegistryEdit, options?: ControlClientOptions): Promise<WriteReport>
  invalidate(options?: ControlClientOptions): Promise<void>
}

/**
 * Construction options of the in-memory adapter; mirrors the HTTP adapter's
 * `cwd` default so the adapter contract suite can configure both the same way.
 */
export interface MemoryControlClientOptions {
  /** Workspace root used when a call names none; absent means user-global. */
  readonly cwd?: string | undefined
  /**
   * The host preview read face (ticket 85), injected because this adapter has no
   * host behind it: a preview means running a real `assemble()`, which the pure
   * control core cannot do. Absent is honest — the method then refuses with the
   * same 503 'unavailable' the wire answers when no read face is mounted.
   */
  readonly preview?: PromptPreviewPort['promptPreview'] | undefined
}

/** A post-write digest failure is an explicit internal client error, never a partial report. */
function writeInternalError(error: unknown): ControlClientError {
  if (error instanceof ControlClientError) return error
  return new ControlClientError(500, 'internal', errorMessage(error))
}

/** The in-memory adapter: the control core behind the client port. */
export function createMemoryControlClient(core: ControlCore, options: MemoryControlClientOptions = {}): ReadTokenCapableControlClient & GroupSelectionCapableControlClient {
  // The port's absent `cwd` means user-global (ticket 37) — the same thing the
  // HTTP adapter gets by omitting the field, so both adapters agree.
  const scopeOf = (call: ControlClientOptions | undefined) => ({ cwd: normalizeEndpointCwd(call?.cwd ?? options.cwd ?? null) })
  // Injected host read face (ticket 85); absent is honest, see MemoryControlClientOptions.
  const injectedPreview = options.preview
  const groupSelectionScopeOf = (
    request: GroupSelectionRequest,
    call: ControlClientOptions | GroupSelectionApplyOptions | undefined,
  ) => ({ cwd: normalizeEndpointCwd(call?.cwd ?? options.cwd ?? request.cwd ?? null) })
  const groupSelectionMeta = (normalized: ReturnType<typeof normalizeGroupSelectionRequest>): {
    readonly group: string
    readonly layer: string
    readonly operation: GroupSelectionOperationKind
    readonly entry?: string
  } => ({
    group: normalized.group,
    layer: normalized.layer,
    operation: normalized.operation,
    ...(normalized.entry === undefined ? {} : { entry: normalized.entry }),
  })
  const groupSelectionFrames = async (
    request: GroupSelectionRequest,
    optionsArg: GroupSelectionApplyOptions | undefined,
  ): Promise<GroupSelectionWriteReport> => {
    throwIfAborted(optionsArg?.signal)
    let normalized: ReturnType<typeof normalizeGroupSelectionRequest>
    try {
      normalized = normalizeGroupSelectionRequest(request)
    } catch (error) {
      if (error instanceof InvalidWriteRequestError) throw new ControlClientError(400, 'invalid-request', error.message)
      throw error
    }
    const scope = groupSelectionScopeOf(request, optionsArg)
    const meta = groupSelectionMeta(normalized)
    const wantsStream = optionsArg?.mode === 'stream' || request.mode === 'stream'
    if (wantsStream) {
      optionsArg?.onFrame?.({
        kind: 'accepted',
        cwd: scope.cwd,
        ...meta,
        ...(normalized.entry === undefined ? {} : { entry: normalized.entry }),
        ...(normalized.base === undefined ? {} : { base: normalized.base }),
      })
    }
    let result: Awaited<ReturnType<ControlCore['applyGroupSelection']>>
    try {
      result = await core.applyGroupSelection(request, { cwd: scope.cwd, signal: optionsArg?.signal })
    } catch (error) {
      if (isAbortError(error)) throw error
      const mapped = error instanceof InvalidWriteRequestError
        ? new ControlClientError(400, 'invalid-request', error.message)
        : writeInternalError(error)
      if (wantsStream) {
        optionsArg?.onFrame?.({
          kind: 'state',
          cwd: scope.cwd,
          ...meta,
          result: { kind: 'error', code: mapped.code, message: mapped.message },
          error: { code: mapped.code, message: mapped.message },
        })
      }
      throw mapped
    }
    if (wantsStream && result.kind === 'report' && result.report.changed) {
      optionsArg?.onFrame?.({
        kind: 'committed',
        cwd: scope.cwd,
        ...meta,
        report: result.report,
      })
    }
    const report = result.kind === 'report' ? result.report : undefined
    if (wantsStream) {
      const failure = groupSelectionResultError(result)
      const error = failure === undefined ? undefined : { code: failure.code, message: failure.message }
      const frame: GroupSelectionStreamFrame = {
        kind: 'state',
        cwd: scope.cwd,
        ...meta,
        result,
        ...(report === undefined ? {} : { report }),
        ...(report?.selection === undefined ? {} : { selection: report.selection }),
        ...(report?.resolution === undefined ? {} : { resolution: report.resolution }),
        ...(report?.unchanged === undefined ? {} : { unchanged: true }),
        ...(error === undefined ? {} : { error }),
      }
      optionsArg?.onFrame?.(frame)
    }
    return groupSelectionResultOrThrow(result)
  }

  return {
    async snapshot(options) {
      throwIfAborted(options?.signal)
      return await core.snapshot(scopeOf(options))
    },

    async compose(agentName, options) {
      throwIfAborted(options?.signal)
      try {
        return await core.compose(agentName, scopeOf(options))
      } catch (error) {
        throw composeError(error)
      }
    },

    async chainReport(agentName, options) {
      throwIfAborted(options?.signal)
      try {
        return await core.chainReport(agentName, scopeOf(options))
      } catch (error) {
        throw composeError(error)
      }
    },

    async plan(_agentName, edits, options) {
      throwIfAborted(options?.signal)
      const plan = await planDirtyEdits(core, edits, scopeOf(options))
      throwIfAborted(options?.signal)
      return plan
    },

    async commit(edits, options) {
      throwIfAborted(options?.signal)
      const plan = await planDirtyEdits(core, edits, scopeOf(options))
      throwIfAborted(options?.signal)
      if (plan.rejections.length > 0) {
        const first = plan.rejections[0]
        throw new ControlClientError(400, 'edit-rejected', first?.message ?? 'edit rejected', { rejections: plan.rejections })
      }
      let report: WriteReport
      try {
        report = await core.commit(plan, scopeOf(options))
      } catch (error) {
        throw writeInternalError(error)
      }
      return reportOrThrow(report)
    },

    async applyRegistryEdit(edit, options) {
      throwIfAborted(options?.signal)
      let report: WriteReport
      try {
        report = await core.applyRegistryEdit(edit, scopeOf(options))
      } catch (error) {
        throw writeInternalError(error)
      }
      return reportOrThrow(report)
    },

    async invalidate(options) {
      throwIfAborted(options?.signal)
      core.invalidate()
    },

    async promptPreview(agentName, options) {
      throwIfAborted(options?.signal)
      return await previewOf(agentName, options)
    },

    async registryView(query, options) {
      throwIfAborted(options?.signal)
      return await core.registryView(query, scopeOf(options))
    },

    async promptLineage(options) {
      throwIfAborted(options?.signal)
      return await core.promptLineage(scopeOf(options))
    },

    async readSnapshot(options) {
      throwIfAborted(options?.signal)
      const scope = scopeOf(options)
      const read = await core.readState(scope)
      return { kind: 'fresh', value: read.value, token: read.token }
    },

    async readRegistryView(query, options) {
      throwIfAborted(options?.signal)
      const scope = scopeOf(options)
      const read = await core.readRegistryView(query, scope)
      return { kind: 'fresh', value: read.value, token: read.token }
    },

    async readPromptLineage(options) {
      throwIfAborted(options?.signal)
      const scope = scopeOf(options)
      const read = await core.readPromptLineage(scope)
      return { kind: 'fresh', value: read.value, token: read.token }
    },

    async planGroupSelection(request, optionsArg) {
      throwIfAborted(optionsArg?.signal)
      const scope = groupSelectionScopeOf(request, optionsArg)
      try {
        return await core.planGroupSelection(request, { cwd: scope.cwd, signal: optionsArg?.signal })
      } catch (error) {
        if (isAbortError(error)) throw error
        if (error instanceof InvalidWriteRequestError) {
          throw new ControlClientError(400, 'invalid-request', error.message)
        }
        throw writeInternalError(error)
      }
    },

    async applyGroupSelection(request, optionsArg) {
      return await groupSelectionFrames(request, optionsArg)
    },
  }

  async function previewOf(agentName: string, options?: ControlClientOptions): Promise<PromptPreviewView> {
    const handler = injectedPreview
    if (handler === undefined) {
      throw new ControlClientError(
        503,
        'unavailable',
        'this in-memory control client has no host preview read face: a preview means running a real assemble(), which the pure control core cannot do',
      )
    }
    return await handler(agentName, { cwd: scopeOf(options).cwd ?? undefined, signal: options?.signal })
  }
}
