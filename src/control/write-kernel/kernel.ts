/**
 * The per-core write kernel (#292 / #306): one facade per control core owning
 * the single in-process Promise-chain write lock, write-scope invalidation and
 * the authoritative post-write digest read. Resource adapters, legacy
 * compatibility writes and converted group writes all coordinate through this
 * one instance; no module-level lock singleton exists.
 */
import { join, resolve, sep } from 'node:path'

import type { ControlFileSystem } from '../../catalog/index.ts'
import type { AgentRegistry, AliasRegistry, WriteReportDigest } from '../../contract/index.ts'
import { errorMessage } from '../client-contract/client-errors.ts'

import {
  planRegistryMemberEdits,
  planResourceEdits,
  planResourceEditsInternal,
  readRegistryResourceWriteReadSet,
  readResourceWriteReadSet,
  resourceDigestTargets,
  validateResourceWriteRequest,
  type ResourceReadDependencies,
  type UnchangedWriteFile,
  type WriteBaseDigest,
  type WriteScopeSnapshot,
} from './resource-writes.ts'
import { commitPlan } from './writes.ts'
import {
  commitDigestTargets,
  computeWriteDigests,
  digestEntryOfAuthority,
  WriteDigestError,
  type WriteDigestTarget,
} from './write-digests.ts'
import type { RegistryEdit } from './registry-edit-contract.ts'
import type {
  ResourceApplyResult,
  ResourceWriteAuthority,
  ResourceWriteRequest,
  ResourceWriteRepresentation,
  WriteFailureCode,
  WritePlan,
  WriteRejection,
  WriteReport,
  WriteResourceTarget,
  WriteResult,
} from './write-contract.ts'

/** Call options accepted by kernel operations; only `cwd` selects scope. */
export interface WriteCallOptions {
  readonly cwd?: string | null | undefined
}

/** External dependencies injected by the control core; no lock/invalidation injection. */
export interface WriteKernelDependencies {
  readonly agentRegistry: AgentRegistry
  readonly aliasRegistry: AliasRegistry
  readonly fileSystem: ControlFileSystem
  /** Resolve one call's workspace scope (cwd + walked project root). */
  readonly resolveScope: (options: WriteCallOptions | undefined) => Promise<WriteScopeSnapshot>
  readonly resolveDshHome: () => string
  readonly resolveAgentsHome?: (() => string) | undefined
  /** Injectable plan-base digest; defaults to the catalog canonical-JSON BLAKE3 token. */
  readonly writeBaseDigest?: WriteBaseDigest | undefined
  /**
   * Authoritative post-write read seam (#293 / #307): returns raw definitions
   * (with same-generation diagnostics counts for agents) after invalidation.
   */
  readonly readResourceAuthority: (
    target: WriteResourceTarget,
    scope: WriteScopeSnapshot,
    identity?: { readonly providerId: string; readonly origin: string } | undefined,
  ) => Promise<ResourceWriteAuthority>
  /** Thin representation projection seam; the projection module stays outside the kernel. */
  readonly projectResourceRepresentation: (authority: ResourceWriteAuthority) => ResourceWriteRepresentation
}

/** Registry member planning request (multi-member group expansion, #266). */
export interface RegistryMemberPlanInput {
  readonly kind: 'model' | 'alias'
  readonly name: string
  readonly edits: readonly RegistryEdit[]
  readonly allowUnknownResource?: boolean | undefined
  readonly includeBase?: boolean | undefined
  readonly baseDigest?: WriteBaseDigest | undefined
  /** Pre-resolved scope shared with the caller holding the lock; absent resolves from options. */
  readonly scope?: WriteScopeSnapshot | undefined
}

/** Pure-ish registry member plan plus net-zero targets; carrying base only when asked. */
export interface RegistryMemberPlanOutcome {
  readonly plan: WritePlan
  readonly unchanged: readonly UnchangedWriteFile[]
}

/**
 * Public kernel facade held by exactly one control core. Methods that write
 * (`applyResource`, `commitPrepared`, `applyRegistryResourceEdit`) acquire the
 * single lock themselves; `planRegistryMembers`, `commitPlannedFiles` and the
 * invalidation primitives are non-locking building blocks for callers that
 * already hold `runExclusive` (parent group writes), so no second lock or
 * re-entrant deadlock can exist.
 */
export interface WriteKernel {
  /** Pure resource plan with independent read-set base; never takes the write lock. */
  planResource(request: ResourceWriteRequest, options?: WriteCallOptions): Promise<WritePlan>
  /** Apply one resource request under the lock (stale-plan / plan-rejected / report). */
  applyResource(request: ResourceWriteRequest, options?: WriteCallOptions): Promise<ResourceApplyResult>
  /** Commit one prepared document plan under the lock; full report with digests. */
  commitPrepared(plan: WritePlan, options?: WriteCallOptions): Promise<WriteReport>
  /** Apply one registry edit under the lock; full report without legacy projection. */
  applyRegistryResourceEdit(edit: RegistryEdit, options?: WriteCallOptions): Promise<WriteReport>
  /** The single Promise-chain write lock owned by this kernel instance. */
  runExclusive<Value>(action: () => Promise<Value>): Promise<Value>
  /** Clear registry caches for one resolved scope key (projectRoot or user-global). */
  invalidateScope(scope: WriteScopeSnapshot): void
  /** Clear the registry caches affected by writes to `files` under `scope` (cascade). */
  invalidateWriteScope(scope: WriteScopeSnapshot, files: readonly string[]): void
  /** Clear every registry cache (provider / HMR / legacy `/invalidate`). */
  invalidateAll(): void
  /** Plan a multi-member registry edit batch without taking the lock. */
  planRegistryMembers(input: RegistryMemberPlanInput, options?: WriteCallOptions): Promise<RegistryMemberPlanOutcome>
  /** Commit planned entries + unchanged rows without taking the lock (caller holds `runExclusive`). */
  commitPlannedFiles(plan: WritePlan, unchanged: readonly UnchangedWriteFile[]): Promise<readonly WriteResult[]>
}

/** Model/alias kind of one registry edit for the single-edit adapter. */
function registryResourceTargetOf(edit: RegistryEdit): { readonly kind: 'model' | 'alias'; readonly name: string } {
  if (edit.kind === 'remapAlias' || edit.kind === 'deleteAlias' || edit.kind === 'addAlias') {
    return { kind: 'alias', name: edit.alias }
  }
  return { kind: 'model', name: edit.modelName }
}

/** One full-report rejection row (legacy projection strips editIndices/file). */
function rejectionResultRow(rejection: WriteRejection): WriteResult {
  return {
    ok: false,
    file: rejection.file,
    code: rejection.code as WriteFailureCode,
    message: rejection.message,
    ...(rejection.messageKey === undefined ? {} : { messageKey: rejection.messageKey }),
    ...(rejection.params === undefined ? {} : { params: rejection.params }),
    editIndices: [rejection.editIndex],
  }
}

/** Whether `file` is `root` itself or lies underneath it (native absolute paths). */
function pathInsideRoot(root: string, file: string): boolean {
  const rootPath = resolve(root)
  const target = resolve(file)
  if (target === rootPath) return true
  return target.startsWith(rootPath.endsWith(sep) ? rootPath : `${rootPath}${sep}`)
}

/** Whether a resource request is a real deletion (model/alias DELETE semantics). */
function resourceRequestIsDelete(request: ResourceWriteRequest): boolean {
  if (request.resource.kind === 'model') {
    return (request.edits as readonly RegistryEdit[]).some((edit) => edit.kind === 'deleteModel')
  }
  if (request.resource.kind === 'alias') {
    return (request.edits as readonly RegistryEdit[]).some((edit) => edit.kind === 'deleteAlias')
  }
  return false
}

/** The single scope key affected by a write, or `undefined` when it may cascade. */
function writtenScopeKeyOf(
  scope: WriteScopeSnapshot,
  files: readonly string[],
  dshHome: string,
  agentsHome: string | undefined,
): string | undefined {
  if (scope.projectRoot === null || files.length === 0) return undefined
  const projectRoot = scope.projectRoot
  const userRoots = [join(dshHome, 'agents')]
  if (agentsHome !== undefined) userRoots.push(join(agentsHome, 'agents'))
  const projectRoots = [join(projectRoot, '.dsh', 'agents'), join(projectRoot, '.agents', 'agents')]
  for (const file of files) {
    if (userRoots.some((root) => pathInsideRoot(root, file))) return undefined
    if (!projectRoots.some((root) => pathInsideRoot(root, file))) return undefined
  }
  return projectRoot
}

/** Construct the one kernel instance owned by a control core. */
export function createWriteKernel(dependencies: WriteKernelDependencies): WriteKernel {
  const resolveScope = async (options: WriteCallOptions | undefined): Promise<WriteScopeSnapshot> =>
    await dependencies.resolveScope(options)
  const resourceReadDependencies: ResourceReadDependencies = {
    agentRegistry: dependencies.agentRegistry,
    aliasRegistry: dependencies.aliasRegistry,
    fileSystem: dependencies.fileSystem,
    resolveDshHome: dependencies.resolveDshHome,
  }

  /** Single in-process write critical section (#227): serializes all write paths. */
  let writeTail: Promise<void> = Promise.resolve()
  const runExclusive = async <Value>(action: () => Promise<Value>): Promise<Value> => {
    const previous = writeTail
    let release: () => void = () => {}
    writeTail = new Promise<void>((resolveTail) => { release = resolveTail })
    await previous
    try {
      return await action()
    } finally {
      release()
    }
  }

  /** Clear one registry cache key, or everything when no key is supplied. */
  const invalidateRegistries = (scopeKey?: string): void => {
    if (scopeKey === undefined) {
      dependencies.agentRegistry.invalidate()
      dependencies.aliasRegistry.invalidate()
      return
    }
    dependencies.agentRegistry.invalidate(scopeKey)
    dependencies.aliasRegistry.invalidate(scopeKey)
  }

  const invalidateScope = (scope: WriteScopeSnapshot): void => {
    invalidateRegistries(scope.projectRoot ?? '')
  }

  const invalidateWriteScope = (scope: WriteScopeSnapshot, files: readonly string[]): void => {
    invalidateRegistries(writtenScopeKeyOf(
      scope,
      files,
      dependencies.resolveDshHome(),
      dependencies.resolveAgentsHome?.(),
    ))
  }

  /**
   * Authoritative post-write digest orchestration (#249 / #256) for the legacy
   * prepared-document and registry-edit paths. Only a successful write enters
   * a new generation: invalidate the affected scopes, then read back each
   * successful target once from the catalog. Failures stay data rows; a
   * read/digest failure throws `WriteDigestError`.
   */
  const attachWriteDigests = async (
    rows: readonly WriteResult[],
    targetsOf: () => readonly WriteDigestTarget[],
    options: WriteCallOptions | undefined,
  ): Promise<WriteReport> => {
    if (!rows.some((row) => row.ok)) return { results: rows, digests: [] }
    const scope = await resolveScope(options)
    invalidateWriteScope(scope, rows.filter((row) => row.ok).map((row) => row.file))
    const targets = targetsOf()
    if (targets.length === 0) return { results: rows, digests: [] }
    const digests = await computeWriteDigests({
      agentRegistry: dependencies.agentRegistry,
      aliasRegistry: dependencies.aliasRegistry,
      projectRoot: scope.projectRoot ?? undefined,
    }, targets)
    return { results: rows, digests }
  }

  /**
   * Same-source post-write read for resource writes (#293 / #307): invalidation,
   * one authoritative read, then digests and thin representation derived from
   * that read. Write-stage failures still fold through the full report; any
   * post-write read/digest/projection failure throws `WriteDigestError` (mapped
   * to 500 internal) and never returns a partial report or resource.
   */
  const attachResourceRead = async (
    rows: readonly WriteResult[],
    request: ResourceWriteRequest,
    digestTargetsOf: () => readonly WriteDigestTarget[],
    options: WriteCallOptions | undefined,
  ): Promise<{ readonly report: WriteReport; readonly resource?: ResourceWriteRepresentation }> => {
    if (rows.some((row) => !row.ok)) {
      return { report: await attachWriteDigests(rows, digestTargetsOf, options) }
    }
    const scope = await resolveScope(options)
    if (rows.length > 0) {
      invalidateWriteScope(scope, rows.map((row) => row.file).filter((file): file is string => file !== undefined))
    }
    if (resourceRequestIsDelete(request)) {
      if (rows.length === 0) return { report: { results: rows, digests: [] } }
      const targets = digestTargetsOf()
      if (targets.length === 0) return { report: { results: rows, digests: [] } }
      const digests = await computeWriteDigests({
        agentRegistry: dependencies.agentRegistry,
        aliasRegistry: dependencies.aliasRegistry,
        projectRoot: scope.projectRoot ?? undefined,
      }, targets)
      return { report: { results: rows, digests } }
    }
    let authority: ResourceWriteAuthority
    try {
      authority = await dependencies.readResourceAuthority(request.resource, scope, request.identity)
    } catch (error) {
      throw error instanceof WriteDigestError
        ? error
        : new WriteDigestError(errorMessage(error), { cause: error })
    }
    const targets = rows.length === 0 ? [] : digestTargetsOf()
    let digests: readonly WriteReportDigest[] = []
    if (targets.length > 0) {
      try {
        digests = targets.map((target) => digestEntryOfAuthority(target, authority))
      } catch (error) {
        throw error instanceof WriteDigestError
          ? error
          : new WriteDigestError(errorMessage(error), { cause: error })
      }
    }
    let resource: ResourceWriteRepresentation
    try {
      resource = dependencies.projectResourceRepresentation(authority)
    } catch (error) {
      throw new WriteDigestError(`post-write resource projection failed: ${errorMessage(error)}`, { cause: error })
    }
    return { report: { results: rows, digests }, resource }
  }

  /** Execute one planned resource write: changed entries + net-zero unchanged rows. */
  const commitResourceRows = async (
    plan: WritePlan,
    unchanged: readonly UnchangedWriteFile[],
  ): Promise<readonly WriteResult[]> => {
    const rows: WriteResult[] = []
    if (plan.entries.length > 0) {
      const committed = await commitPlan({ entries: plan.entries, rejections: [] }, dependencies.fileSystem)
      rows.push(...committed.results)
    }
    for (const target of unchanged) {
      rows.push({ ok: true, file: target.file, unchanged: true, editIndices: target.editIndices })
    }
    return rows
  }

  return {
    async planResource(request, options) {
      validateResourceWriteRequest(request)
      const scope = await resolveScope(options)
      const readSet = await readResourceWriteReadSet(resourceReadDependencies, request.resource, scope, request.identity)
      return planResourceEdits(readSet, request.edits, { baseDigest: dependencies.writeBaseDigest })
    },

    async applyResource(request, options): Promise<ResourceApplyResult> {
      return await runExclusive(async (): Promise<ResourceApplyResult> => {
        validateResourceWriteRequest(request)
        const scope = await resolveScope(options)
        const readSet = await readResourceWriteReadSet(resourceReadDependencies, request.resource, scope, request.identity)
        const { plan, unchanged } = planResourceEditsInternal(readSet, request.edits, {
          baseDigest: dependencies.writeBaseDigest,
        })
        if (request.base !== undefined && request.base !== plan.base) return { kind: 'stale-plan' }
        if (plan.rejections.length > 0) return { kind: 'plan-rejected', rejections: plan.rejections }
        const rows = await commitResourceRows(plan, unchanged)
        const outcome = await attachResourceRead(
          rows,
          request,
          () => resourceDigestTargets(readSet, request.edits),
          options,
        )
        return {
          kind: 'report',
          report: outcome.report,
          ...(outcome.resource === undefined ? {} : { resource: outcome.resource }),
        }
      })
    },

    async commitPrepared(plan, options) {
      return await runExclusive(async () => {
        const committed = await commitPlan(plan, dependencies.fileSystem)
        return await attachWriteDigests(
          committed.results,
          () => commitDigestTargets(plan.entries, committed.results),
          options,
        )
      })
    },

    async applyRegistryResourceEdit(edit, options) {
      return await runExclusive(async () => {
        const scope = await resolveScope(options)
        const target = registryResourceTargetOf(edit)
        const readSet = await readRegistryResourceWriteReadSet(
          resourceReadDependencies,
          target.kind,
          target.name,
          scope,
        )
        const { plan, unchanged } = planResourceEditsInternal(readSet, [edit], {
          baseDigest: dependencies.writeBaseDigest,
          allowUnknownResource: true,
          includeBase: false,
        })
        if (plan.rejections.length > 0) {
          const rows = plan.rejections.map(rejectionResultRow)
          return await attachWriteDigests(rows, () => [], options)
        }
        const rows = await commitResourceRows(plan, unchanged)
        return await attachWriteDigests(rows, () => resourceDigestTargets(readSet, [edit]), options)
      })
    },

    runExclusive,
    invalidateScope,
    invalidateWriteScope,
    invalidateAll() {
      invalidateRegistries()
    },

    async planRegistryMembers(input, options) {
      const scope = input.scope ?? await resolveScope(options)
      const readSet = await readRegistryResourceWriteReadSet(
        resourceReadDependencies,
        input.kind,
        input.name,
        scope,
      )
      const outcome = planRegistryMemberEdits(readSet, input.edits, {
        allowUnknownResource: input.allowUnknownResource ?? true,
        includeBase: input.includeBase ?? false,
        baseDigest: input.baseDigest ?? dependencies.writeBaseDigest,
      })
      return { plan: outcome.plan, unchanged: outcome.unchanged }
    },

    async commitPlannedFiles(plan, unchanged) {
      return await commitResourceRows(plan, unchanged)
    },
  }
}
