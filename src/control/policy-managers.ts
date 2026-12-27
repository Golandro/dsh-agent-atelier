/**
 * Policy manager registry, resource ownership derivation and managed group
 * selection routing (#262; decisions #232 / #233 / #234).
 *
 * The registry is a plain-object atelier service (effect-scoped registration,
 * stable unique ids, explicit capabilities, no method probing). Ownership is
 * derived on read: host tags stay host-owned, provider references resolve to
 * the referenced registered manager only while version, hard-gate capability,
 * resource kind and scope all agree, otherwise the resource is `unlinked` and
 * every write is refused without fallback to the built-in generic manager or a
 * local copy. Batch resolution rejects duplicate resource keys and conflicting
 * owners with diagnostics instead of picking a winner.
 */
import {
  GENERIC_MANAGER_ID,
  MANAGEMENT_API_VERSION,
  POLICY_MANAGER_REQUIRED_CAPABILITIES,
} from '../contract/index.ts'
import { normalizeSelectionRecord, resolveGroupSelection } from './group-selection.ts'

import type {
  GroupSelectionDefaultMode,
  GroupSelectionRecord,
  GroupSelectionResolution,
  GroupSelectionState,
  GroupSelectionWriteResult,
  ManagementDiagnostic,
  PolicyManager,
  PolicyManagerCapabilities,
  PolicyManagerContext,
  PolicyManagerControl,
  PolicyManagerOperation,
  PolicyManagerOutcome,
  PolicyManagerRef,
  PolicyManagerResult,
  PolicyManagers,
  ResourceDeclaration,
  ResourceIdentity,
  ResourceOwnershipEntry,
  ResourceOwnershipIndex,
  ResourceOwnershipResolution,
  ResourceOwner,
  UnlinkedCause,
} from '../contract/index.ts'

/** Options of {@link createPolicyManagers}. */
export interface CreatePolicyManagersOptions {
  /** Registry-level internal forced-effective switch; never a selection mode. */
  readonly allIn?: boolean | undefined
}

/** Input of {@link PolicyManagement.readGroupSelection}. */
export interface GroupSelectionRouteBase {
  readonly groupKey: string
  readonly scope: ResourceIdentity['scope']
  readonly owner?: ResourceOwner | undefined
  readonly context: PolicyManagerContext
}

/** Read route input: ownership plus the effective members E of the group. */
export interface GroupSelectionRouteReadInput extends GroupSelectionRouteBase {
  readonly effectiveMembers: readonly string[]
}

/** Apply route input: target manager layer and the canonical selection record. */
export interface GroupSelectionRouteApplyInput extends GroupSelectionRouteBase {
  readonly layer: string
  readonly selection: GroupSelectionRecord
}

/** Delete route input: explicit orphan-record cleanup target. */
export interface GroupSelectionRouteDeleteInput extends GroupSelectionRouteBase {
  readonly layer: string
}

/** Unlink route input: one target entry plus the effective members E. */
export interface GroupSelectionRouteUnlinkInput extends GroupSelectionRouteBase {
  readonly layer: string
  readonly entry: string
  readonly effectiveMembers: readonly string[]
}

/** Managed group selection routing over one policy manager registry. */
export interface PolicyManagement {
  readonly managers: PolicyManagers
  readonly genericManager: PolicyManager
  readonly allIn: boolean
  resolveOwnership(declaration: ResourceDeclaration): ResourceOwnershipResolution
  resolveOwnerships(declarations: readonly ResourceDeclaration[]): ResourceOwnershipIndex
  readGroupSelection(input: GroupSelectionRouteReadInput): Promise<GroupSelectionResolution>
  applyGroupSelection(input: GroupSelectionRouteApplyInput): Promise<PolicyManagerResult<GroupSelectionWriteResult>>
  deleteGroupSelection(input: GroupSelectionRouteDeleteInput): Promise<PolicyManagerResult<GroupSelectionWriteResult>>
  unlinkGroupSelection(input: GroupSelectionRouteUnlinkInput): Promise<PolicyManagerResult<GroupSelectionWriteResult>>
}

const OUTCOMES: ReadonlySet<string> = new Set([
  'ok',
  'capability-missing',
  'unlinked',
  'host-owned',
  'read-only',
  'unavailable',
  'corrupt',
  'not-found',
  'invalid-input',
  'failure',
  'unknown',
] satisfies readonly PolicyManagerOutcome[])

/** Create the plain-object policy manager registry service plus the implicit generic manager. */
export function createPolicyManagers(
  genericManager: PolicyManager,
  options: CreatePolicyManagersOptions = {},
): PolicyManagers {
  const registered: PolicyManager[] = []
  const listeners = new Set<() => void>()
  const notify = (): void => {
    for (const listener of [...listeners]) listener()
  }

  return {
    apiVersion: MANAGEMENT_API_VERSION,
    genericManager,
    allIn: options.allIn === true,
    registerPolicyManager(create) {
      const controller = new AbortController()
      const control: PolicyManagerControl = { signal: controller.signal, invalidate: notify }
      let manager: PolicyManager
      try {
        manager = create(control)
      } catch (error) {
        controller.abort()
        throw error
      }
      if (manager === null || typeof manager !== 'object' || typeof manager.id !== 'string' || manager.id === '') {
        controller.abort()
        throw new Error('policy manager registration requires a non-empty string id')
      }
      if (manager.id === GENERIC_MANAGER_ID || registered.some((existing) => existing.id === manager.id)) {
        controller.abort()
        throw new Error(`policy manager id "${manager.id}" is already taken`)
      }
      registered.push(manager)
      notify()
      return () => {
        const index = registered.indexOf(manager)
        if (index >= 0) registered.splice(index, 1)
        controller.abort()
        notify()
      }
    },
    listPolicyManagers: () => [...registered],
    onChange(listener) {
      listeners.add(listener)
      return () => {
        listeners.delete(listener)
      }
    },
  }
}

function unlinkedResolution(
  declaration: ResourceDeclaration,
  cause: UnlinkedCause,
  manager: PolicyManager | undefined,
  managerId: string | undefined,
): ResourceOwnershipResolution {
  const diagnostics: ManagementDiagnostic[] = [{
    code: 'unlinked-owner',
    resource: declaration.resource,
    unlinkedCause: cause,
    ...(managerId === undefined ? {} : { managerId }),
  }]
  return {
    resource: declaration.resource,
    state: 'unlinked',
    ...(manager === undefined ? {} : { manager }),
    ...(managerId === undefined ? {} : { managerId }),
    ...(declaration.owner === undefined ? {} : { owner: declaration.owner }),
    unlinkedCause: cause,
    diagnostics,
  }
}

function managerCovers(
  manager: PolicyManager,
  resource: ResourceIdentity,
): { readonly ok: true } | { readonly ok: false; readonly cause: UnlinkedCause } {
  if (manager.apiVersion !== MANAGEMENT_API_VERSION) return { ok: false, cause: 'api-version-mismatch' }
  if (manager.capabilities?.manageConfig !== true) return { ok: false, cause: 'capability-missing' }
  if (!Array.isArray(manager.resources) || !manager.resources.includes(resource.kind)) {
    return { ok: false, cause: 'resource-not-declared' }
  }
  if (!Array.isArray(manager.scopes) || !manager.scopes.includes(resource.scope)) {
    return { ok: false, cause: 'scope-not-declared' }
  }
  return { ok: true }
}

function linkedResolution(
  declaration: ResourceDeclaration,
  manager: PolicyManager,
): ResourceOwnershipResolution {
  return {
    resource: declaration.resource,
    state: 'linked',
    manager,
    managerId: manager.id,
    ...(declaration.owner === undefined ? {} : { owner: declaration.owner }),
    diagnostics: [],
  }
}

/**
 * Resolve one resource declaration's read-time ownership. `managers === undefined`
 * represents an unavailable registry (every owner reference becomes unlinked with
 * cause `registry-unavailable`). No method on a manager is probed; only the
 * declared id, version, capability bits, resources and scopes are read.
 */
export function resolveResourceOwnership(
  declaration: ResourceDeclaration,
  managers: PolicyManagers | undefined,
): ResourceOwnershipResolution {
  const { resource, owner } = declaration
  if (owner !== undefined && owner.ownerKind === 'host') {
    return {
      resource,
      state: 'host',
      owner,
      hostState: owner.state ?? 'host-owned',
      diagnostics: [],
    }
  }
  if (owner !== undefined) {
    const ref: PolicyManagerRef = owner.ref
    if (managers === undefined) return unlinkedResolution(declaration, 'registry-unavailable', undefined, ref.id)
    if (ref.apiVersion !== MANAGEMENT_API_VERSION) return unlinkedResolution(declaration, 'api-version-mismatch', undefined, ref.id)
    let list: readonly PolicyManager[]
    try {
      list = managers.listPolicyManagers()
    } catch {
      return unlinkedResolution(declaration, 'registry-unavailable', undefined, ref.id)
    }
    const manager = list.find((candidate) => candidate.id === ref.id)
    if (manager === undefined) return unlinkedResolution(declaration, 'manager-unregistered', undefined, ref.id)
    const verdict = managerCovers(manager, resource)
    if (!verdict.ok) return unlinkedResolution(declaration, verdict.cause, manager, ref.id)
    return linkedResolution(declaration, manager)
  }
  // No owner tag: non-host resources belong to the implicit generic manager.
  if (resource.scope === 'host') {
    return { resource, state: 'host', hostState: 'host-owned', diagnostics: [] }
  }
  if (managers === undefined) return unlinkedResolution(declaration, 'registry-unavailable', undefined, undefined)
  const generic = managers.genericManager
  if (generic === undefined) return unlinkedResolution(declaration, 'registry-unavailable', undefined, undefined)
  const verdict = managerCovers(generic, resource)
  if (!verdict.ok) return unlinkedResolution(declaration, verdict.cause, generic, generic.id)
  return linkedResolution(declaration, generic)
}

function identityKey(resource: ResourceIdentity): string {
  return `${resource.kind}\u0000${resource.scope}\u0000${resource.key}`
}

function ownerSignature(owner: ResourceOwner | undefined): string {
  if (owner === undefined) return 'none'
  if (owner.ownerKind === 'host') return `host:${owner.state ?? 'host-owned'}`
  return `provider:${owner.ref.id}:${owner.ref.apiVersion}`
}

/**
 * Resolve a batch of resource declarations: duplicate identities (same kind /
 * scope / key) are rejected with `duplicate-resource-key` when owners agree and
 * `owner-conflict` when they differ; no declaration in a duplicated group wins.
 */
export function resolveResourceOwnerships(
  declarations: readonly ResourceDeclaration[],
  managers: PolicyManagers | undefined,
): ResourceOwnershipIndex {
  const groups = new Map<string, number[]>()
  const diagnostics: ManagementDiagnostic[] = []
  declarations.forEach((declaration, index) => {
    const key = identityKey(declaration.resource)
    const bucket = groups.get(key)
    if (bucket === undefined) groups.set(key, [index])
    else bucket.push(index)
  })
  const rejected = new Map<number, boolean>()
  for (const indices of groups.values()) {
    if (indices.length <= 1) continue
    const first = declarations[indices[0] ?? 0]
    if (first === undefined) continue
    const signatures = new Set(indices.map((index) => ownerSignature(declarations[index]?.owner)))
    if (signatures.size > 1) {
      for (const index of indices) {
        rejected.set(index, true)
        const declaration = declarations[index]
        if (declaration === undefined) continue
        diagnostics.push({
          code: 'owner-conflict',
          resource: declaration.resource,
          ...(declaration.owner === undefined ? {} : { conflictOwner: declaration.owner }),
        })
      }
    } else {
      for (const index of indices) rejected.set(index, true)
      diagnostics.push({ code: 'duplicate-resource-key', resource: first.resource })
    }
  }
  const entries: ResourceOwnershipEntry[] = declarations.map((declaration, index) => {
    if (rejected.get(index) === true) return { declaration, accepted: false }
    return {
      declaration,
      accepted: true,
      resolution: resolveResourceOwnership(declaration, managers),
    }
  })
  return { entries, diagnostics }
}

function missingCapabilities(
  manager: PolicyManager,
  operation: PolicyManagerOperation,
): readonly (keyof PolicyManagerCapabilities)[] {
  const required = POLICY_MANAGER_REQUIRED_CAPABILITIES[operation]
  const capabilities = manager.capabilities
  return required.filter((capability) => capabilities?.[capability] !== true)
}

function isOutcome(value: unknown): value is PolicyManagerOutcome {
  return typeof value === 'string' && OUTCOMES.has(value)
}

function managerDefaultMode(manager: PolicyManager): GroupSelectionDefaultMode {
  return manager.defaultSelectionMode === 'none' ? 'none' : 'all'
}

function diagnosticForOutcome(
  outcome: PolicyManagerOutcome,
  managerId: string,
  operation: PolicyManagerOperation,
  resource: ResourceIdentity,
): ManagementDiagnostic {
  const code = outcome === 'capability-missing'
    ? 'capability-missing'
    : outcome === 'read-only'
      ? 'read-only-layer'
      : outcome === 'unavailable'
        ? 'unavailable-layer'
        : outcome === 'unknown'
          ? 'unknown-result'
          : outcome === 'corrupt'
            ? 'corrupt-group-state'
            : 'manager-failure'
  return { code, managerId, operation, resource }
}

function failedResolution(
  groupKey: string,
  effectiveMembers: readonly string[],
  allIn: boolean,
  managerId: string | undefined,
  diagnostics: readonly ManagementDiagnostic[],
): GroupSelectionResolution {
  return {
    groupKey,
    status: 'failed',
    configured: false,
    active: [],
    effectiveMembers: [...effectiveMembers],
    activeMembers: allIn ? [...effectiveMembers] : [],
    staleActive: [],
    orphan: false,
    ...(managerId === undefined ? {} : { managerId }),
    allIn,
    diagnostics,
  }
}

/** Create the managed routing face over one policy manager registry. */
export function createPolicyManagement(managers: PolicyManagers): PolicyManagement {
  const allIn = managers.allIn === true

  function declarationOf(base: GroupSelectionRouteBase): ResourceDeclaration {
    return {
      resource: { kind: 'model-prompt-group-selection', key: base.groupKey, scope: base.scope },
      ...(base.owner === undefined ? {} : { owner: base.owner }),
    }
  }

  async function routeWrite(
    base: GroupSelectionRouteBase,
    operation: Exclude<PolicyManagerOperation, 'read'>,
    invoke: (manager: PolicyManager) => Promise<PolicyManagerResult<GroupSelectionWriteResult>>,
  ): Promise<PolicyManagerResult<GroupSelectionWriteResult>> {
    const declaration = declarationOf(base)
    const ownership = resolveResourceOwnership(declaration, managers)
    if (ownership.state === 'host') {
      return {
        outcome: 'host-owned',
        diagnostics: [{ code: 'host-resource', resource: declaration.resource }],
      }
    }
    if (ownership.state === 'unlinked') {
      return { outcome: 'unlinked', diagnostics: ownership.diagnostics }
    }
    const manager = ownership.manager
    if (manager === undefined) {
      return {
        outcome: 'unlinked',
        diagnostics: [{ code: 'unlinked-owner', resource: declaration.resource, unlinkedCause: 'registry-unavailable' }],
      }
    }
    const missing = missingCapabilities(manager, operation)
    if (missing.length > 0) {
      return {
        outcome: 'capability-missing',
        diagnostics: [{ code: 'capability-missing', resource: declaration.resource, managerId: manager.id, operation }],
      }
    }
    let result: PolicyManagerResult<GroupSelectionWriteResult>
    try {
      result = await invoke(manager)
    } catch {
      return {
        outcome: 'failure',
        diagnostics: [{ code: 'manager-failure', resource: declaration.resource, managerId: manager.id, operation }],
      }
    }
    if (result === null || typeof result !== 'object' || !isOutcome(result.outcome)) {
      return {
        outcome: 'unknown',
        diagnostics: [{ code: 'unknown-result', resource: declaration.resource, managerId: manager.id, operation }],
      }
    }
    return result
  }

  return {
    managers,
    genericManager: managers.genericManager,
    allIn,
    resolveOwnership: (declaration) => resolveResourceOwnership(declaration, managers),
    resolveOwnerships: (declarations) => resolveResourceOwnerships(declarations, managers),
    async readGroupSelection(input: GroupSelectionRouteReadInput): Promise<GroupSelectionResolution> {
      const declaration = declarationOf(input)
      const ownership = resolveResourceOwnership(declaration, managers)
      if (ownership.state === 'host') {
        return resolveGroupSelection({
          groupKey: input.groupKey,
          effectiveMembers: input.effectiveMembers,
          state: { kind: 'host' },
          defaultMode: 'all',
          allIn,
        })
      }
      if (ownership.state === 'unlinked' || ownership.manager === undefined) {
        const ref = ownership.owner?.ownerKind === 'provider' ? ownership.owner.ref : undefined
        const state: GroupSelectionState = {
          kind: 'unlinked',
          owner: ref,
          unlinkedCause: ownership.unlinkedCause ?? 'registry-unavailable',
          diagnostics: ownership.diagnostics,
        }
        return resolveGroupSelection({
          groupKey: input.groupKey,
          effectiveMembers: input.effectiveMembers,
          state,
          defaultMode: 'all',
          ...(ref === undefined ? {} : { managerId: ref.id }),
          allIn,
        })
      }
      const manager = ownership.manager
      const missing = missingCapabilities(manager, 'read')
      if (missing.length > 0) {
        return failedResolution(input.groupKey, input.effectiveMembers, allIn, manager.id, [
          { code: 'capability-missing', resource: declaration.resource, managerId: manager.id, operation: 'read' },
        ])
      }
      let result: PolicyManagerResult<GroupSelectionState>
      try {
        result = await manager.readGroupSelection({ groupKey: input.groupKey, context: input.context })
      } catch {
        return failedResolution(input.groupKey, input.effectiveMembers, allIn, manager.id, [
          { code: 'manager-failure', resource: declaration.resource, managerId: manager.id, operation: 'read' },
        ])
      }
      if (result === null || typeof result !== 'object' || !isOutcome(result.outcome)) {
        return failedResolution(input.groupKey, input.effectiveMembers, allIn, manager.id, [
          { code: 'unknown-result', resource: declaration.resource, managerId: manager.id, operation: 'read' },
        ])
      }
      if (result.outcome === 'ok') {
        const state = result.value
        if (state !== undefined && typeof state === 'object' && 'kind' in state) {
          return resolveGroupSelection({
            groupKey: input.groupKey,
            effectiveMembers: input.effectiveMembers,
            state,
            defaultMode: managerDefaultMode(manager),
            managerId: manager.id,
            allIn,
          })
        }
        return failedResolution(input.groupKey, input.effectiveMembers, allIn, manager.id, [
          { code: 'unknown-result', resource: declaration.resource, managerId: manager.id, operation: 'read' },
        ])
      }
      if (result.outcome === 'corrupt') {
        const state: GroupSelectionState = {
          kind: 'corrupt',
          diagnostics: result.diagnostics ?? [],
        }
        return resolveGroupSelection({
          groupKey: input.groupKey,
          effectiveMembers: input.effectiveMembers,
          state,
          defaultMode: managerDefaultMode(manager),
          managerId: manager.id,
          allIn,
        })
      }
      return failedResolution(input.groupKey, input.effectiveMembers, allIn, manager.id, [
        diagnosticForOutcome(result.outcome, manager.id, 'read', declaration.resource),
      ])
    },
    applyGroupSelection: (input) => routeWrite(input, 'apply', (manager) =>
      manager.applyGroupSelection({
        groupKey: input.groupKey,
        layer: input.layer,
        selection: normalizeSelectionRecord(input.selection),
        context: input.context,
      })),
    deleteGroupSelection: (input) => routeWrite(input, 'delete', (manager) =>
      manager.deleteGroupSelection({
        groupKey: input.groupKey,
        layer: input.layer,
        context: input.context,
      })),
    unlinkGroupSelection: (input) => routeWrite(input, 'unlink', (manager) =>
      manager.unlinkGroupSelection({
        groupKey: input.groupKey,
        layer: input.layer,
        entry: input.entry,
        effectiveMembers: input.effectiveMembers,
        context: input.context,
      })),
  }
}
