/**
 * The client-facing control port (ticket 12): the operations a settings page
 * consumes, projected as edits-in / reports-out instead of the host-side
 * `plan(doc, edits)` / `commit(plan)` pair a server holds.
 *
 * The port declaration itself lives in the browser-safe pure-type leaf
 * `client-contract/call-contract.ts` since #302; this module keeps the
 * memory adapter implementation and its construction options.
 *
 * Three adapters implement this one interface — the in-memory adapter over the
 * control core (tests, demos), the browser HTTP adapter and the RPC adapter —
 * so ticket 13's adapter contract suite can run the same spec against all
 * three. Error behaviour is part of the interface: failed commits and registry
 * edits reject with
 * {@link ControlClientError} carrying the wire status and the per-file report,
 * and an aborted call rejects with an `AbortError`.
 */
import type { ControlCore } from './core.ts'
import { planDirtyEdits } from './legacy-writes.ts'
import {
  composeError,
  ControlClientError,
  groupAvailabilityResultOrThrow,
  groupSelectionResultOrThrow,
  InvalidWriteRequestError,
  isAbortError,
  reportOrThrow,
  resourceWriteError,
  throwIfAborted,
  writeInternalError,
} from './client-contract/client-errors.ts'
import { resolveCallCwd } from './client-contract/call-scope.ts'
import {
  groupSelectionAcceptedFrameOf,
  groupSelectionCommittedFrameOf,
  groupSelectionMetaOf,
  groupSelectionStateFrameOf,
} from './client-contract/group-selection-client.ts'
import { normalizeEndpointCwd } from './endpoint.ts'
import { normalizeGroupSelectionRequest } from './group-selection-write.ts'
import {
  ResultValidationError,
  validateAgentResource,
  validateAliasResource,
  validateModelResource,
} from './client-contract/result-validation.ts'
import {
  resourceWriteMethodOf,
  resourceWriteOutcomeOf,
  resourceWriteUnchanged,
  type ResourceWriteMethod,
  type ResourceWriteOutcome,
} from './client-contract/resource-write-port.ts'

import type { AliasDefinition, PromptPreviewView } from '../contract/index.ts'
import type { ControlClientWithCapabilities, GroupSelectionApplyOptions } from './client-contract/index.ts'
import type {
  AgentResource,
  ModelResource,
} from './client-contract/read-resources.ts'
import type { ControlClientOptions } from './client-contract/call-contract.ts'
import type { DocumentEdit } from './document/types.ts'
import type {
  GroupSelectionRequest,
  GroupSelectionWriteReport,
} from './group-write-contract.ts'
import type { RegistryEdit, ResourceApplyResult, ResourceWriteRepresentation, WritePlan, WriteReport } from './write-kernel/index.ts'
import type { AgentDetailPayload } from './document/index.ts'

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
  readonly preview?: MemoryPreviewHandler | undefined
}

/** Injected memory preview read face; the strict identity is optional so existing stubs stay assignable. */
export type MemoryPreviewHandler = (
  agentName: string,
  options?: ControlClientOptions,
  identity?: { readonly providerId: string; readonly origin: string },
) => Promise<PromptPreviewView>

/** Message shared with the HTTP/RPC faces for a stale resource write plan base. */
const STALE_PLAN_MESSAGE = 'the write plan base does not match the current read set'

/** The in-memory adapter: the control core behind the client port. */
export function createMemoryControlClient(core: ControlCore, options: MemoryControlClientOptions = {}): ControlClientWithCapabilities {
  // The port's absent `cwd` means user-global (ticket 37) — the same thing the
  // HTTP adapter gets by omitting the field, so both adapters agree.
  const scopeOf = (call: ControlClientOptions | undefined) => ({ cwd: normalizeEndpointCwd(resolveCallCwd(call, options) ?? null) })
  // Injected host read face (ticket 85); absent is honest, see MemoryControlClientOptions.
  const injectedPreview = options.preview
  const groupSelectionScopeOf = (
    request: GroupSelectionRequest,
    call: ControlClientOptions | GroupSelectionApplyOptions | undefined,
  ) => ({ cwd: normalizeEndpointCwd(resolveCallCwd(call, options, request) ?? null) })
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
    const meta = groupSelectionMetaOf(normalized)
    const wantsStream = optionsArg?.mode === 'stream' || request.mode === 'stream'
    if (wantsStream) {
      optionsArg?.onFrame?.(groupSelectionAcceptedFrameOf({ cwd: scope.cwd, meta, base: normalized.base }))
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
        optionsArg?.onFrame?.(groupSelectionStateFrameOf({
          cwd: scope.cwd,
          meta,
          result: { kind: 'error', code: mapped.code, message: mapped.message },
          error: { code: mapped.code, message: mapped.message },
        }))
      }
      throw mapped
    }
    if (wantsStream && result.kind === 'report' && result.report.changed) {
      optionsArg?.onFrame?.(groupSelectionCommittedFrameOf({ cwd: scope.cwd, meta, report: result.report }))
    }
    if (wantsStream) {
      optionsArg?.onFrame?.(groupSelectionStateFrameOf({ cwd: scope.cwd, meta, result }))
    }
    return groupSelectionResultOrThrow(result)
  }

  const resourceWriteRequest = (
    kind: 'agent' | 'model' | 'alias',
    name: string,
    edits: readonly (DocumentEdit | RegistryEdit)[],
    writeOptions: { readonly cwd?: string | undefined; readonly base?: string | undefined } | undefined,
    identity?: { readonly providerId: string; readonly origin: string },
  ) => ({
    resource: { kind, name },
    edits,
    ...(writeOptions?.base === undefined ? {} : { base: writeOptions.base }),
    ...(identity === undefined ? {} : { identity }),
  })

  const applyResourceWrite = async (
    kind: 'agent' | 'model' | 'alias',
    name: string,
    edits: readonly (DocumentEdit | RegistryEdit)[],
    writeOptions: { readonly cwd?: string | undefined; readonly signal?: AbortSignal | undefined; readonly base?: string | undefined } | undefined,
    identity?: { readonly providerId: string; readonly origin: string },
  ): Promise<{
    readonly method: ResourceWriteMethod
    readonly report: WriteReport
    readonly unchanged: boolean
    readonly resource?: ResourceWriteRepresentation | undefined
  }> => {
    throwIfAborted(writeOptions?.signal)
    const method = resourceWriteMethodOf(kind, edits)
    let result: ResourceApplyResult
    try {
      result = await core.applyResourcePlan(
        resourceWriteRequest(kind, name, edits, writeOptions, identity),
        scopeOf(writeOptions),
      )
    } catch (error) {
      if (isAbortError(error)) throw error
      throw resourceWriteError(error)
    }
    throwIfAborted(writeOptions?.signal)
    if (result.kind === 'stale-plan') throw new ControlClientError(409, 'stale-plan', STALE_PLAN_MESSAGE)
    if (result.kind === 'plan-rejected') {
      const first = result.rejections[0]
      throw new ControlClientError(400, 'edit-rejected', first?.message ?? 'edit rejected', { rejections: result.rejections })
    }
    let report: WriteReport
    try {
      report = reportOrThrow(result.report)
    } catch (error) {
      throw resourceWriteError(error)
    }
    return {
      method,
      report,
      unchanged: resourceWriteUnchanged(report),
      ...(result.resource === undefined ? {} : { resource: result.resource }),
    }
  }

  const resourceOutcomeOf = <Resource>(
    applied: {
      readonly method: ResourceWriteMethod
      readonly report: WriteReport
      readonly unchanged: boolean
      readonly resource?: ResourceWriteRepresentation | undefined
    },
    validate: (value: unknown, subject?: string) => Resource,
    subject: string,
  ): ResourceWriteOutcome<Resource> => {
    if (applied.method === 'DELETE') {
      if (applied.resource !== undefined) {
        throw new ControlClientError(500, 'internal', `${subject} DELETE must not carry a resource representation`)
      }
      return resourceWriteOutcomeOf<Resource>(204, undefined, false)
    }
    if (applied.resource === undefined) {
      throw new ControlClientError(500, 'internal', `${subject} is missing its resource representation`)
    }
    let resource: Resource
    try {
      resource = validate(applied.resource, `${subject}.resource`)
    } catch (error) {
      if (error instanceof ResultValidationError) {
        throw new ControlClientError(500, 'internal', error.message)
      }
      throw error
    }
    const status: 200 | 201 = applied.method === 'POST' ? 201 : 200
    return resourceWriteOutcomeOf<Resource>(status, resource, applied.unchanged)
  }

  const planResourceWrite = async (
    kind: 'agent' | 'model' | 'alias',
    name: string,
    edits: readonly (DocumentEdit | RegistryEdit)[],
    writeOptions: { readonly cwd?: string | undefined; readonly signal?: AbortSignal | undefined } | undefined,
    identity?: { readonly providerId: string; readonly origin: string },
  ): Promise<WritePlan> => {
    throwIfAborted(writeOptions?.signal)
    try {
      const plan = await core.planResource(
        resourceWriteRequest(kind, name, edits, undefined, identity),
        scopeOf(writeOptions),
      )
      throwIfAborted(writeOptions?.signal)
      return plan
    } catch (error) {
      if (isAbortError(error)) throw error
      throw resourceWriteError(error)
    }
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

    async readAgentDetail(target, options): Promise<AgentDetailPayload> {
      throwIfAborted(options?.signal)
      try {
        return await core.agentDetail(target.providerId, target.origin, target.agentName, scopeOf(options))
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

    async readAgentChainReport(target, options) {
      throwIfAborted(options?.signal)
      try {
        return await core.chainReport(target.agentName, {
          ...scopeOf(options),
          identity: { providerId: target.providerId, origin: target.origin },
        })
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

    async planAgentWrite(target, edits, options) {
      return await planResourceWrite('agent', target.agentName, edits, options, {
        providerId: target.providerId,
        origin: target.origin,
      })
    },

    async applyAgentWrite(target, edits, options) {
      const applied = await applyResourceWrite('agent', target.agentName, edits, options, {
        providerId: target.providerId,
        origin: target.origin,
      })
      throwIfAborted(options?.signal)
      return resourceOutcomeOf<AgentResource>(applied, validateAgentResource, 'applyAgentWrite')
    },

    async planModelWrite(modelName, edits, options) {
      return await planResourceWrite('model', modelName, edits, options)
    },

    async applyModelWrite(modelName, edits, options) {
      const applied = await applyResourceWrite('model', modelName, edits, options)
      throwIfAborted(options?.signal)
      return resourceOutcomeOf<ModelResource>(applied, validateModelResource, 'applyModelWrite')
    },

    async planAliasWrite(alias, edits, options) {
      return await planResourceWrite('alias', alias, edits, options)
    },

    async applyAliasWrite(alias, edits, options) {
      const applied = await applyResourceWrite('alias', alias, edits, options)
      throwIfAborted(options?.signal)
      return resourceOutcomeOf<AliasDefinition>(applied, validateAliasResource, 'applyAliasWrite')
    },

    async invalidate(options) {
      throwIfAborted(options?.signal)
      await core.invalidate(scopeOf(options))
    },

    async promptPreview(agentName, options) {
      throwIfAborted(options?.signal)
      return await previewOf(agentName, options)
    },

    async readAgentPromptPreview(target, options) {
      throwIfAborted(options?.signal)
      if (injectedPreview === undefined) return await previewOf(target.agentName, options)
      try {
        await core.assertAgentIdentity(target.providerId, target.origin, target.agentName, scopeOf(options))
      } catch (error) {
        throw composeError(error)
      }
      return await previewOf(target.agentName, options, { providerId: target.providerId, origin: target.origin })
    },

    async registryView(query, options) {
      throwIfAborted(options?.signal)
      return await core.registryView(query, scopeOf(options))
    },

    async promptLineage(options) {
      throwIfAborted(options?.signal)
      return await core.promptLineage(scopeOf(options))
    },

    async listAgents(options) {
      throwIfAborted(options?.signal)
      return await core.listAgents(scopeOf(options))
    },

    async readFindings(options) {
      throwIfAborted(options?.signal)
      return await core.findings(scopeOf(options))
    },

    async readAssemblies(options) {
      throwIfAborted(options?.signal)
      return await core.assemblies(scopeOf(options))
    },

    async readModels(options) {
      throwIfAborted(options?.signal)
      return await core.listModels(scopeOf(options))
    },

    async readAliases(options) {
      throwIfAborted(options?.signal)
      return await core.listAliases(scopeOf(options))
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

    async applyGroupAvailability(request, optionsArg) {
      throwIfAborted(optionsArg?.signal)
      const scope = { cwd: normalizeEndpointCwd(resolveCallCwd(optionsArg, options, request) ?? null) }
      let result: Awaited<ReturnType<ControlCore['applyGroupAvailability']>>
      try {
        result = await core.applyGroupAvailability(request, { cwd: scope.cwd, signal: optionsArg?.signal })
      } catch (error) {
        if (isAbortError(error)) throw error
        if (error instanceof InvalidWriteRequestError) {
          throw new ControlClientError(400, 'invalid-request', error.message)
        }
        throw writeInternalError(error)
      }
      return groupAvailabilityResultOrThrow(result)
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

  async function previewOf(
    agentName: string,
    options?: ControlClientOptions,
    identity?: { readonly providerId: string; readonly origin: string },
  ): Promise<PromptPreviewView> {
    const handler = injectedPreview
    if (handler === undefined) {
      throw new ControlClientError(
        503,
        'unavailable',
        'this in-memory control client has no host preview read face: a preview means running a real assemble(), which the pure control core cannot do',
      )
    }
    return await handler(agentName, { cwd: scopeOf(options).cwd ?? undefined, signal: options?.signal }, identity)
  }
}
